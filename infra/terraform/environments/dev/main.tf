# =================================================================================================
# HabitLoop - AWS deployment (dev environment)
#
#   Internet --HTTPS--> CloudFront --+--> S3 (static assets, OAC)
#                                    +--> ALB (public subnets) --> ECS Fargate services (app subnets)
#                                                                    |--> RDS PostgreSQL (data subnets)
#                                                                    |--> DynamoDB, SQS, EventBridge
#   EventBridge --> SQS queues (consumers) / Lambda partner-event-processor / CloudWatch Logs
#
# Module wiring only - the resources live in ../../modules/*. The ECS services themselves are in
# services.tf, driven by the catalogue in locals.tf.
# =================================================================================================

# -------------------------------------------------------------------------------------------------
# Networking: three-tier VPC, NACLs, gateway endpoints, flow logs
# -------------------------------------------------------------------------------------------------
module "network" {
  source = "../../modules/network"

  name_prefix             = local.name_prefix
  vpc_cidr                = var.vpc_cidr
  availability_zones      = var.availability_zones
  public_subnet_cidrs     = var.public_subnet_cidrs
  app_subnet_cidrs        = var.app_subnet_cidrs
  data_subnet_cidrs       = var.data_subnet_cidrs
  single_nat_gateway      = var.single_nat_gateway
  service_port_from       = min([for s in local.services : s.port]...)
  service_port_to         = max([for s in local.services : s.port]...)
  flow_log_retention_days = var.flow_log_retention_days
}

module "security" {
  source = "../../modules/security"

  name_prefix       = local.name_prefix
  vpc_id            = module.network.vpc_id
  app_subnet_cidrs  = module.network.app_subnet_cidrs
  service_ports     = [for s in local.services : s.port]
  alb_ingress_ports = var.alb_ingress_ports != null ? var.alb_ingress_ports : (local.alb_https_enabled ? [443] : [80])
}

module "vpc_endpoints" {
  source = "../../modules/vpc-endpoints"

  name_prefix       = local.name_prefix
  enabled           = var.enable_interface_endpoints
  vpc_id            = module.network.vpc_id
  subnet_ids        = module.network.app_subnet_ids
  security_group_id = module.security.endpoints_security_group_id
}

# -------------------------------------------------------------------------------------------------
# Container registries (phase 1 of deploy.sh targets this module first)
# -------------------------------------------------------------------------------------------------
module "ecr" {
  source = "../../modules/ecr"

  repository_prefix        = var.project
  repository_names         = local.ecr_repositories
  lambda_pull_repositories = ["partner-event-processor"]
  force_delete             = var.ecr_force_delete
}

# -------------------------------------------------------------------------------------------------
# Secrets Manager: JWT key, internal token, encryption key, per-service DB users, origin secret
# -------------------------------------------------------------------------------------------------
module "secrets" {
  source = "../../modules/secrets"

  secret_prefix           = local.secret_prefix
  db_users                = local.db_users
  recovery_window_in_days = var.secret_recovery_window_days
}

# -------------------------------------------------------------------------------------------------
# Data: RDS PostgreSQL + DynamoDB
# -------------------------------------------------------------------------------------------------
module "data" {
  source = "../../modules/data"

  name_prefix                  = local.name_prefix
  data_subnet_ids              = module.network.data_subnet_ids
  rds_security_group_id        = module.security.rds_security_group_id
  engine_version               = var.db_engine_version
  instance_class               = var.db_instance_class
  allocated_storage            = var.db_allocated_storage
  multi_az                     = var.db_multi_az
  backup_retention_days        = var.db_backup_retention_days
  deletion_protection          = var.db_deletion_protection
  skip_final_snapshot          = var.db_skip_final_snapshot
  performance_insights_enabled = var.db_performance_insights_enabled
  dynamodb_tables              = local.dynamodb_tables
  dynamodb_deletion_protection = var.dynamodb_deletion_protection
}

# -------------------------------------------------------------------------------------------------
# Messaging: EventBridge bus + rules generated from infra/events/rules.json, SQS queues + DLQs
# -------------------------------------------------------------------------------------------------
module "messaging" {
  source = "../../modules/messaging"

  name_prefix        = local.name_prefix
  event_bus_name     = var.event_bus_name
  rules_file         = local.rules_file
  log_retention_days = var.log_retention_days

  # Lambda targets of rules.json: function name used in the file => deployed function.
  lambda_function_arns = {
    "partner-event-processor" = module.lambda.function_arn
  }
}

module "lambda" {
  source = "../../modules/lambda"

  function_name        = "${local.name_prefix}-partner-event-processor"
  image_uri            = "${module.ecr.repository_urls["partner-event-processor"]}:${var.image_tag}"
  processor_version    = var.image_tag
  event_bus_name       = module.messaging.event_bus_name
  event_bus_arn        = module.messaging.event_bus_arn
  dlq_arn              = module.messaging.standalone_dlq_arns["partner-event-processor-dlq"]
  reserved_concurrency = var.lambda_reserved_concurrency
  log_retention_days   = var.log_retention_days
}

# -------------------------------------------------------------------------------------------------
# Edge: ALB (public subnets) + S3/CloudFront
# -------------------------------------------------------------------------------------------------
module "alb" {
  source = "../../modules/alb"

  name_prefix              = local.name_prefix
  subnet_ids               = module.network.public_subnet_ids
  security_group_id        = module.security.alb_security_group_id
  deletion_protection      = var.alb_deletion_protection
  enable_https             = local.alb_https_enabled
  certificate_arn          = var.alb_certificate_arn
  create_certificate       = local.alb_auto_certificate
  origin_domain_name       = var.alb_origin_domain_name
  route53_zone_id          = var.route53_zone_id
  create_origin_dns_record = var.alb_origin_domain_name != "" && var.route53_zone_id != ""
  access_logs_enabled      = var.alb_access_logs_enabled
}

module "frontend" {
  source = "../../modules/frontend"

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  name_prefix            = local.name_prefix
  alb_origin_domain_name = module.alb.origin_domain_name
  alb_origin_https       = local.alb_https_enabled
  origin_verify_value    = module.secrets.origin_verify_value
  domain_name            = var.domain_name
  certificate_arn        = var.cloudfront_certificate_arn
  create_certificate     = var.domain_name != "" && var.route53_zone_id != "" && var.cloudfront_certificate_arn == ""
  create_dns_records     = var.domain_name != "" && var.route53_zone_id != ""
  route53_zone_id        = var.route53_zone_id
  price_class            = var.cloudfront_price_class
}

# -------------------------------------------------------------------------------------------------
# Compute: ECS cluster (services are instantiated in services.tf) + db-bootstrap task
# -------------------------------------------------------------------------------------------------
module "ecs_cluster" {
  source = "../../modules/ecs-cluster"

  cluster_name        = "${local.name_prefix}-cluster"
  enable_fargate_spot = var.enable_fargate_spot
}

module "db_bootstrap" {
  source = "../../modules/db-bootstrap"

  project            = var.project
  name_prefix        = local.name_prefix
  cluster_name       = module.ecs_cluster.cluster_name
  init_script_path   = local.init_script
  rds_address        = module.data.rds_address
  rds_port           = module.data.rds_port
  master_username    = module.data.rds_master_username
  master_secret_arn  = module.data.rds_master_secret_arn
  db_secret_arns     = module.secrets.db_secret_arns
  subnet_ids         = module.network.app_subnet_ids
  security_group_id  = module.security.app_security_group_id
  log_retention_days = var.log_retention_days
}

# -------------------------------------------------------------------------------------------------
# Observability: SNS, alarms, dashboard
# -------------------------------------------------------------------------------------------------
module "observability" {
  source = "../../modules/observability"

  name_prefix = local.name_prefix
  alarm_email = var.alarm_email

  cluster_name = module.ecs_cluster.cluster_name
  cluster_arn  = module.ecs_cluster.cluster_arn
  services = {
    for name, m in module.service : name => {
      target_group_arn_suffix = m.target_group_arn_suffix
      desired_count           = var.desired_count
      log_group_name          = m.log_group_name
    }
  }
  consumer_services = [for name, s in local.services : name if s.queue != ""]
  alb_arn_suffix    = module.alb.alb_arn_suffix

  queues = {
    for q, name in module.messaging.queue_names : q => {
      queue_name = name
      dlq_name   = module.messaging.dlq_names[q]
    }
  }
  standalone_dlq_names = module.messaging.standalone_dlq_names

  event_bus_name       = module.messaging.event_bus_name
  lambda_function_name = module.lambda.function_name
  rds_identifier       = module.data.rds_identifier
  dynamodb_table_names = module.data.dynamodb_table_names

  cloudfront_distribution_id = module.frontend.distribution_id
}

# -------------------------------------------------------------------------------------------------
# Optional: GitHub Actions OIDC deploy role
# -------------------------------------------------------------------------------------------------
module "github_oidc" {
  source = "../../modules/iam-github-oidc"
  count  = var.create_github_oidc_role ? 1 : 0

  name_prefix                 = local.name_prefix
  github_repository           = var.github_repository
  create_oidc_provider        = var.create_github_oidc_provider
  ecr_repository_arns         = values(module.ecr.repository_arns)
  ecs_cluster_name            = module.ecs_cluster.cluster_name
  frontend_bucket_arn         = module.frontend.bucket_arn
  cloudfront_distribution_arn = module.frontend.distribution_arn
  state_bucket_name           = var.terraform_state_bucket
  secret_prefix               = local.secret_prefix
}

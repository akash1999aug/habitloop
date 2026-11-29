# =================================================================================================
# ECS services - one module instance per entry of local.services (see locals.tf)
#
# This file turns the catalogue into the exact environment variables (ConfigMap equivalent), secrets,
# task-role statements and ALB rules of every service. Service-to-service URLs use the Service
# Connect aliases (http://<service>:<port>), identical to docker compose.
# =================================================================================================

locals {
  # Public URL of the site (custom domain or https://dxxxx.cloudfront.net).
  public_url = module.frontend.public_url

  # http://user-service:3001 ... (Service Connect client aliases)
  url = { for name, s in local.services : name => "http://${name}:${s.port}" }

  # Shared by every NestJS service.
  nest_env = {
    NODE_ENV        = "production"
    SERVICE_VERSION = var.image_tag
    LOG_LEVEL       = "info"
    AWS_REGION      = var.aws_region
    EVENT_BUS_NAME  = module.messaging.event_bus_name
    JWKS_URL        = "${local.url["user-service"]}/.well-known/jwks.json"
    JWT_ISSUER      = "habitloop-user-service"
    JWT_AUDIENCE    = "habitloop"
    # CloudFront + ALB append to X-Forwarded-For: trust exactly these 2 hops so req.ip is the real client
    TRUST_PROXY_HOPS = "2"
    SWAGGER_ENABLED  = tostring(var.enable_api_docs)
  }

  # Postgres services: connection settings (user / password come from Secrets Manager below).
  db_env = {
    for name, s in local.services : name => {
      for k, v in {
        DB_HOST = module.data.rds_address
        DB_PORT = "5432"
        DB_NAME = s.db_name
        DB_SSL  = "true"
      } : k => v if s.db_name != ""
    }
  }

  # Queue consumers: their own queue, long polling.
  consumer_env = {
    for name, s in local.services : name => {
      for k, v in {
        SQS_QUEUE_URL         = lookup(module.messaging.queue_urls, s.queue, "")
        SQS_WAIT_TIME_SECONDS = "20"
      } : k => v if s.queue != ""
    }
  }

  # Final environment per service.
  service_env = {
    "web" = {
      NODE_ENV                   = "production"
      PORT                       = "3000"
      ORIGIN                     = local.public_url
      USER_SERVICE_URL           = local.url["user-service"]
      ACTIVITY_SERVICE_URL       = local.url["activity-service"]
      CHALLENGE_SERVICE_URL      = local.url["challenge-service"]
      INTEGRATION_SERVICE_URL    = local.url["integration-service"]
      ANALYTICS_SERVICE_URL      = local.url["analytics-service"]
      RECOMMENDATION_SERVICE_URL = local.url["recommendation-service"]
      JWT_ISSUER                 = "habitloop-user-service"
      JWT_AUDIENCE               = "habitloop"
      COOKIE_SECURE              = "true"
      DEMO_TOOLS                 = tostring(var.enable_demo_tools)
      # adapter-node: client address = 2nd entry from the right of X-Forwarded-For (CloudFront, ALB)
      ADDRESS_HEADER = "X-Forwarded-For"
      XFF_DEPTH      = "2"
    }

    "user-service" = merge(local.nest_env, local.db_env["user-service"], {
      PORT                      = "3001"
      ACCESS_TOKEN_TTL_SECONDS  = "900"
      REFRESH_TOKEN_TTL_SECONDS = "604800"
    })

    "activity-service" = merge(local.nest_env, local.db_env["activity-service"], local.consumer_env["activity-service"], {
      PORT = "3002"
    })

    "challenge-service" = merge(local.nest_env, local.db_env["challenge-service"], local.consumer_env["challenge-service"], {
      PORT                 = "3003"
      ACTIVITY_SERVICE_URL = local.url["activity-service"]
      USER_SERVICE_URL     = local.url["user-service"]
    })

    "integration-service" = merge(local.nest_env, local.db_env["integration-service"], local.consumer_env["integration-service"], {
      PORT                 = "3004"
      ACTIVITY_SERVICE_URL = local.url["activity-service"]
      SELF_BASE_URL        = "http://127.0.0.1:3004"
      PUBLIC_BASE_URL      = local.public_url
    })

    "analytics-service" = merge(local.nest_env, local.consumer_env["analytics-service"], {
      PORT                   = "3005"
      DYNAMODB_TABLE         = local.dynamodb_tables["analytics"]
      DYNAMODB_CREATE_TABLES = "false" # tables are managed by Terraform
      STREAM_POLL_MS         = "2000"
    })

    "recommendation-service" = merge(local.nest_env, local.consumer_env["recommendation-service"], {
      PORT                   = "3006"
      DYNAMODB_TABLE         = local.dynamodb_tables["recommendations"]
      DYNAMODB_CREATE_TABLES = "false"
      ACTIVITY_SERVICE_URL   = local.url["activity-service"]
      ANALYTICS_SERVICE_URL  = local.url["analytics-service"]
    })
  }

  # Secrets (injected by ECS from Secrets Manager; the task execution role may read only these).
  service_secrets = {
    for name, s in local.services : name => merge(
      # every NestJS service
      { for k, v in { INTERNAL_API_TOKEN = { arn = module.secrets.internal_api_token_secret_arn, key = null } } : k => v if s.nest },
      # Postgres services: their own database user (secret JSON keys username / password)
      { for k, v in {
        DB_USER     = { arn = lookup(module.secrets.db_secret_arns, s.db_user, ""), key = "username" }
        DB_PASSWORD = { arn = lookup(module.secrets.db_secret_arns, s.db_user, ""), key = "password" }
      } : k => v if s.db_user != "" },
      # user-service signs the JWTs
      { for k, v in { JWT_PRIVATE_KEY = { arn = module.secrets.jwt_private_key_secret_arn, key = null } } : k => v if name == "user-service" },
      # integration-service encrypts webhook secrets at rest
      { for k, v in { INTEGRATION_ENCRYPTION_KEY = { arn = module.secrets.integration_encryption_key_secret_arn, key = null } } : k => v if name == "integration-service" },
    )
  }

  # Least-privilege statements of every TASK role (the application's own AWS permissions).
  task_statements = {
    for name, s in local.services : name => concat(
      # publishers: events:PutEvents on the one bus
      [for _ in [1] : {
        sid       = "PublishIntegrationEvents"
        actions   = ["events:PutEvents"]
        resources = [module.messaging.event_bus_arn]
      } if s.publishes],
      # consumers: receive / delete / extend visibility on their OWN queue only
      [for q in [lookup(module.messaging.queue_arns, s.queue, "")] : {
        sid = "ConsumeOwnQueue"
        actions = [
          "sqs:ReceiveMessage",
          "sqs:DeleteMessage",
          "sqs:ChangeMessageVisibility",
          "sqs:GetQueueAttributes",
        ]
        resources = [q]
      } if s.queue != ""],
      # DynamoDB services: item-level access on their OWN table (and its indexes)
      [for t in [lookup(module.data.dynamodb_table_arns, s.table, "")] : {
        sid = "AccessOwnTable"
        actions = [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:BatchGetItem",
          "dynamodb:DescribeTable",
        ]
        resources = [t, "${t}/index/*"]
      } if s.table != ""],
    )
  }
}

module "service" {
  source   = "../../modules/ecs-service"
  for_each = local.services

  project      = var.project
  name_prefix  = local.name_prefix
  service_name = each.key

  # placement
  cluster_name                  = module.ecs_cluster.cluster_name
  cluster_arn                   = module.ecs_cluster.cluster_arn
  vpc_id                        = module.network.vpc_id
  subnet_ids                    = module.network.app_subnet_ids
  security_group_ids            = [module.security.app_security_group_id]
  capacity_provider_strategy    = module.ecs_cluster.capacity_provider_strategy
  service_connect_namespace_arn = module.ecs_cluster.namespace_arn

  # container
  image              = "${module.ecr.repository_urls[each.key]}:${var.image_tag}"
  ecr_repository_arn = module.ecr.repository_arns[each.key]
  container_port     = each.value.port
  cpu                = coalesce(try(var.service_resource_overrides[each.key].cpu, null), each.value.cpu)
  memory             = coalesce(try(var.service_resource_overrides[each.key].memory, null), each.value.memory)
  cpu_architecture   = var.cpu_architecture
  environment        = local.service_env[each.key]
  secrets            = local.service_secrets[each.key]

  task_policy_statements = local.task_statements[each.key]
  log_retention_days     = var.log_retention_days

  # load balancer: path rule on the shared listener, only for requests that carry the origin secret
  listener_arn           = module.alb.forward_listener_arn
  listener_rule_priority = each.value.priority
  path_patterns          = each.value.paths
  origin_verify_value    = module.secrets.origin_verify_value

  # scaling
  desired_count         = var.desired_count
  min_capacity          = var.autoscaling_min_capacity
  max_capacity          = var.autoscaling_max_capacity
  queue_name            = each.value.scale_on_queue ? module.messaging.queue_names[each.value.queue] : null
  wait_for_steady_state = var.ecs_wait_for_steady_state
}

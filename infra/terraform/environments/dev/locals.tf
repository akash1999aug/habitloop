# =================================================================================================
# Service catalogue - the single table that drives ECR repositories, ECS services, ALB routing,
# IAM statements, queue consumers and alarms. Ports match docs/design/service-specifications.md 1.1.
#
#   port            container port (also the Service Connect alias port)
#   cpu / memory    Fargate sizing (web is bigger because it renders pages)
#   paths           ALB path patterns (CloudFront -> ALB), lowest priority number wins
#   db_name/db_user Postgres database + secret key of the database-per-service layout ("" = none)
#   queue           consumer SQS queue (logical name from rules.json, "" = none)
#   table           DynamoDB table (logical key of the data module, "" = none)
#   publishes       calls events:PutEvents
#   scale_on_queue  adds the SQS queue-depth step-scaling policy
#   nest            NestJS service (gets the shared NestJS environment + INTERNAL_API_TOKEN)
# =================================================================================================
locals {
  name_prefix   = "${var.project}-${var.environment}"
  secret_prefix = "${var.project}/${var.environment}"

  # Single source of truth shared with the local EventBridge emulator / docker compose.
  rules_file  = "${path.root}/../../../events/rules.json"
  init_script = "${path.root}/../../../local/postgres/init-databases.sh"

  services = {
    "web" = {
      port           = 3000
      cpu            = 512
      memory         = 1024
      paths          = ["/*"]
      priority       = 1000 # catch-all: must stay the LAST rule
      db_name        = ""
      db_user        = ""
      queue          = ""
      table          = ""
      publishes      = false
      scale_on_queue = false
      nest           = false
    }
    "user-service" = {
      port           = 3001
      cpu            = 256
      memory         = 512
      paths          = ["/api/auth*", "/api/users*", "/api/tenants*"]
      priority       = 10
      db_name        = "user_db"
      db_user        = "user"
      queue          = ""
      table          = ""
      publishes      = true
      scale_on_queue = false
      nest           = true
    }
    "activity-service" = {
      port           = 3002
      cpu            = 256
      memory         = 512
      paths          = ["/api/activities*"]
      priority       = 20
      db_name        = "activity_db"
      db_user        = "activity"
      queue          = "activity-service-queue"
      table          = ""
      publishes      = true
      scale_on_queue = false
      nest           = true
    }
    "challenge-service" = {
      port           = 3003
      cpu            = 256
      memory         = 512
      paths          = ["/api/challenges*"]
      priority       = 30
      db_name        = "challenge_db"
      db_user        = "challenge"
      queue          = "challenge-service-queue"
      table          = ""
      publishes      = true
      scale_on_queue = false
      nest           = true
    }
    "integration-service" = {
      port           = 3004
      cpu            = 256
      memory         = 512
      paths          = ["/api/integrations*"]
      priority       = 40
      db_name        = "integration_db"
      db_user        = "integration"
      queue          = "integration-service-queue"
      table          = ""
      publishes      = true
      scale_on_queue = false
      nest           = true
    }
    "analytics-service" = {
      port           = 3005
      cpu            = 256
      memory         = 512
      paths          = ["/api/analytics*"]
      priority       = 50
      db_name        = ""
      db_user        = ""
      queue          = "analytics-service-queue"
      table          = "analytics"
      publishes      = true
      scale_on_queue = true
      nest           = true
    }
    "recommendation-service" = {
      port           = 3006
      cpu            = 256
      memory         = 512
      paths          = ["/api/recommendations*"]
      priority       = 60
      db_name        = ""
      db_user        = ""
      queue          = "recommendation-service-queue"
      table          = "recommendations"
      publishes      = true
      scale_on_queue = true
      nest           = true
    }
  }

  # Container images: one ECR repository per service + the Lambda.
  ecr_repositories = concat(keys(local.services), ["partner-event-processor"])

  # DynamoDB tables (logical key => name).
  dynamodb_tables = {
    analytics       = "${local.name_prefix}-analytics"
    recommendations = "${local.name_prefix}-recommendations"
  }

  # Distinct database roles (service key of the secrets module => PostgreSQL role).
  db_users = {
    user        = "user_svc"
    activity    = "activity_svc"
    challenge   = "challenge_svc"
    integration = "integration_svc"
  }

  # HTTPS between CloudFront and the ALB needs a certificate whose host name CloudFront can verify.
  alb_auto_certificate = var.alb_origin_domain_name != "" && var.route53_zone_id != "" && var.alb_certificate_arn == ""
  alb_https_enabled    = var.alb_certificate_arn != "" || local.alb_auto_certificate
}

# =================================================================================================
# Input variables of the dev environment. Copy terraform.tfvars.example to terraform.tfvars.
# =================================================================================================

# ----- general --------------------------------------------------------------------------------------
variable "project" {
  description = "Project name (resource name prefix, ECR namespace, log group path)."
  type        = string
  default     = "habitloop"
}

variable "environment" {
  description = "Environment name (dev, stage, prod)."
  type        = string
  default     = "dev"
}

variable "aws_region" {
  description = "AWS region of the stack."
  type        = string
  default     = "us-east-1"
}

variable "extra_tags" {
  description = "Additional tags applied to every resource."
  type        = map(string)
  default     = {}
}

variable "image_tag" {
  description = "Tag of the container images to deploy (git short SHA set by infra/scripts/deploy.sh and the deploy workflow). ECR tags are immutable, so every deployment needs a new tag."
  type        = string
}

# ----- network --------------------------------------------------------------------------------------
variable "vpc_cidr" {
  description = "VPC CIDR."
  type        = string
  default     = "10.20.0.0/16"
}

variable "availability_zones" {
  description = "Availability zones (empty = first two available in the region)."
  type        = list(string)
  default     = []
}

variable "public_subnet_cidrs" {
  description = "Public subnets (ALB, NAT)."
  type        = list(string)
  default     = ["10.20.0.0/24", "10.20.1.0/24"]
}

variable "app_subnet_cidrs" {
  description = "Application subnets (ECS tasks)."
  type        = list(string)
  default     = ["10.20.10.0/24", "10.20.11.0/24"]
}

variable "data_subnet_cidrs" {
  description = "Data subnets (RDS)."
  type        = list(string)
  default     = ["10.20.20.0/24", "10.20.21.0/24"]
}

variable "single_nat_gateway" {
  description = "One shared NAT gateway (cheap) instead of one per AZ (highly available)."
  type        = bool
  default     = true
}

variable "enable_interface_endpoints" {
  description = "Create PrivateLink interface endpoints (ecr.api, ecr.dkr, logs, secretsmanager, sqs, events, sts). ~USD 0.01/h per endpoint per AZ."
  type        = bool
  default     = false
}

variable "flow_log_retention_days" {
  description = "Retention of the VPC flow logs."
  type        = number
  default     = 14
}

# ----- edge: ALB, CloudFront, domain ----------------------------------------------------------------
variable "alb_ingress_ports" {
  description = "Ports opened on the ALB security group for the CloudFront prefix list (null = 80 without an ALB certificate, 443 with one). The prefix list counts ~55 rules, so the default quota of 60 allows one port; request a quota increase to use [80, 443]."
  type        = list(number)
  default     = null
}

variable "alb_deletion_protection" {
  description = "Deletion protection of the ALB."
  type        = bool
  default     = false
}

variable "alb_access_logs_enabled" {
  description = "Write ALB access logs to S3."
  type        = bool
  default     = false
}

variable "alb_origin_domain_name" {
  description = "Hostname that points to the ALB and is covered by its certificate (e.g. origin.example.com). CloudFront uses it as the HTTPS origin. Required together with a certificate."
  type        = string
  default     = ""
}

variable "alb_certificate_arn" {
  description = "Existing regional ACM certificate for alb_origin_domain_name. Leave empty to let Terraform create one (needs route53_zone_id) or to run the ALB on HTTP only."
  type        = string
  default     = ""

  validation {
    condition     = var.alb_certificate_arn == "" || var.alb_origin_domain_name != ""
    error_message = "alb_origin_domain_name must be set when alb_certificate_arn is provided (CloudFront validates the ALB certificate against that host name)."
  }
}

variable "domain_name" {
  description = "Custom domain of the site (e.g. habitloop.example.com). Empty = use the generated *.cloudfront.net domain. Needs route53_zone_id (Terraform issues the certificate) or cloudfront_certificate_arn."
  type        = string
  default     = ""

  validation {
    condition     = var.domain_name == "" || var.route53_zone_id != "" || var.cloudfront_certificate_arn != ""
    error_message = "domain_name requires route53_zone_id (certificate is created and DNS-validated automatically) or an existing cloudfront_certificate_arn (us-east-1)."
  }
}

variable "route53_zone_id" {
  description = "Public Route 53 hosted zone that contains domain_name / alb_origin_domain_name. When set, certificates are DNS-validated and the alias records are created automatically."
  type        = string
  default     = ""
}

variable "cloudfront_certificate_arn" {
  description = "Existing ACM certificate (must be in us-east-1) for domain_name. Empty = create one when route53_zone_id is set."
  type        = string
  default     = ""
}

variable "cloudfront_price_class" {
  description = "PriceClass_100 (US, Canada, Europe), PriceClass_200 or PriceClass_All."
  type        = string
  default     = "PriceClass_100"
}

# ----- ECS ------------------------------------------------------------------------------------------
variable "desired_count" {
  description = "Initial number of tasks per service."
  type        = number
  default     = 1
}

variable "autoscaling_min_capacity" {
  description = "Auto scaling minimum tasks per service."
  type        = number
  default     = 1
}

variable "autoscaling_max_capacity" {
  description = "Auto scaling maximum tasks per service."
  type        = number
  default     = 4
}

variable "enable_fargate_spot" {
  description = "Run ~75% of the tasks on FARGATE_SPOT (cheaper, interruptible)."
  type        = bool
  default     = false
}

variable "cpu_architecture" {
  description = "X86_64 or ARM64 - must match the platform the images were built for."
  type        = string
  default     = "X86_64"
}

variable "service_resource_overrides" {
  description = "Per-service Fargate sizing overrides, e.g. { \"user-service\" = { cpu = 512, memory = 1024 } }."
  type = map(object({
    cpu    = optional(number)
    memory = optional(number)
  }))
  default = {}
}

variable "ecs_wait_for_steady_state" {
  description = "Make terraform apply wait for every service to become stable."
  type        = bool
  default     = false
}

variable "log_retention_days" {
  description = "CloudWatch Logs retention of the ECS services, Lambda and event audit log group."
  type        = number
  default     = 14
}

variable "enable_demo_tools" {
  description = "DEMO_TOOLS flag of the web app (history backfill helpers). Disable in production."
  type        = bool
  default     = true
}

variable "enable_api_docs" {
  description = "Serve the Swagger UI / OpenAPI JSON of every service (/api/<service>/docs) through CloudFront. Disable in production."
  type        = bool
  default     = true
}

# ----- data & messaging -----------------------------------------------------------------------------
variable "db_engine_version" {
  description = "PostgreSQL engine version (bare major = latest minor)."
  type        = string
  default     = "17"
}

variable "db_instance_class" {
  description = "RDS instance class."
  type        = string
  default     = "db.t4g.micro"
}

variable "db_allocated_storage" {
  description = "RDS gp3 storage in GiB."
  type        = number
  default     = 20
}

variable "db_multi_az" {
  description = "RDS Multi-AZ standby."
  type        = bool
  default     = false
}

variable "db_backup_retention_days" {
  description = "RDS automated backup retention."
  type        = number
  default     = 7
}

variable "db_deletion_protection" {
  description = "RDS deletion protection (set true in production)."
  type        = bool
  default     = false
}

variable "db_skip_final_snapshot" {
  description = "Skip the final RDS snapshot on destroy (set false in production)."
  type        = bool
  default     = true
}

variable "db_performance_insights_enabled" {
  description = "RDS Performance Insights."
  type        = bool
  default     = false
}

variable "dynamodb_deletion_protection" {
  description = "DynamoDB deletion protection (set true in production)."
  type        = bool
  default     = false
}

variable "event_bus_name" {
  description = "Custom EventBridge bus name. Keep it equal to busName in infra/events/rules.json; override only when several environments share one account/region."
  type        = string
  default     = "habitloop-events"
}

variable "lambda_reserved_concurrency" {
  description = "Reserved concurrency of partner-event-processor (-1 = unreserved). New accounts have a low account limit, so reserve only when it is raised."
  type        = number
  default     = -1
}

variable "secret_recovery_window_days" {
  description = "Recovery window of deleted secrets (0 = immediate delete, convenient for dev; use 7-30 in production)."
  type        = number
  default     = 0
}

variable "ecr_force_delete" {
  description = "Allow terraform destroy to delete ECR repositories that still contain images."
  type        = bool
  default     = true
}

# ----- observability --------------------------------------------------------------------------------
variable "alarm_email" {
  description = "E-mail address that receives alarm notifications (empty = none). Confirm the SNS subscription mail."
  type        = string
  default     = ""
}

# ----- CI/CD (optional) -----------------------------------------------------------------------------
variable "create_github_oidc_role" {
  description = "Create the IAM role that GitHub Actions assumes through OIDC."
  type        = bool
  default     = false
}

variable "create_github_oidc_provider" {
  description = "Create the GitHub OIDC identity provider (false if the account already has one)."
  type        = bool
  default     = true
}

variable "github_repository" {
  description = "GitHub repository (owner/name) allowed to assume the deploy role."
  type        = string
  default     = "akash1999aug/habitloop"
}

variable "terraform_state_bucket" {
  description = "Name of the Terraform state bucket (needed to scope the deploy role's state access)."
  type        = string
  default     = ""

  validation {
    condition     = var.terraform_state_bucket != "" || !var.create_github_oidc_role
    error_message = "terraform_state_bucket must be set when create_github_oidc_role is true."
  }
}

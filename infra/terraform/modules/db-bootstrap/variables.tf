variable "project" {
  description = "Project name (log group path /ecs/<project>/db-bootstrap)."
  type        = string
}

variable "name_prefix" {
  description = "Prefix for resource names, e.g. \"habitloop-dev\"."
  type        = string
}

variable "cluster_name" {
  description = "ECS cluster in which the one-off task is run (only used to build the run-task command)."
  type        = string
}

variable "image" {
  description = "Container image providing psql."
  type        = string
  default     = "public.ecr.aws/docker/library/postgres:17-alpine"
}

variable "init_script_path" {
  description = "Path of infra/local/postgres/init-databases.sh (the same script docker compose uses locally)."
  type        = string
}

variable "rds_address" {
  description = "RDS hostname (PGHOST)."
  type        = string
}

variable "rds_port" {
  description = "RDS port (PGPORT)."
  type        = number
  default     = 5432
}

variable "master_username" {
  description = "RDS master user (POSTGRES_USER)."
  type        = string
}

variable "master_secret_arn" {
  description = "RDS-managed master secret (JSON with username/password); its password becomes PGPASSWORD."
  type        = string
}

variable "db_secret_arns" {
  description = "Per-service DB credential secrets keyed by user / activity / challenge / integration."
  type        = map(string)
}

variable "subnet_ids" {
  description = "Application subnets the one-off task runs in."
  type        = list(string)
}

variable "security_group_id" {
  description = "Security group of the task (must be allowed by rds-sg on 5432, i.e. the shared app SG)."
  type        = string
}

variable "log_retention_days" {
  description = "Retention of the db-bootstrap log group."
  type        = number
  default     = 14
}

variable "tags" {
  description = "Extra tags."
  type        = map(string)
  default     = {}
}

variable "name_prefix" {
  description = "Prefix for resource names."
  type        = string
}

variable "data_subnet_ids" {
  description = "Isolated data subnets for the DB subnet group."
  type        = list(string)
}

variable "rds_security_group_id" {
  description = "Security group of the database (5432 from the ECS tasks only)."
  type        = string
}

variable "engine_version" {
  description = "PostgreSQL engine version. A bare major version (\"17\") lets RDS pick the latest minor release."
  type        = string
  default     = "17"
}

variable "instance_class" {
  description = "RDS instance class."
  type        = string
  default     = "db.t4g.micro"
}

variable "allocated_storage" {
  description = "Initial gp3 storage in GiB."
  type        = number
  default     = 20
}

variable "max_allocated_storage" {
  description = "Storage autoscaling ceiling in GiB (0 disables autoscaling)."
  type        = number
  default     = 100
}

variable "master_username" {
  description = "Master (admin) user. Its password is generated and stored by RDS in Secrets Manager."
  type        = string
  default     = "habitloop_admin"
}

variable "multi_az" {
  description = "Synchronous standby in a second AZ (doubles the RDS cost)."
  type        = bool
  default     = false
}

variable "backup_retention_days" {
  description = "Automated backup retention (days)."
  type        = number
  default     = 7
}

variable "deletion_protection" {
  description = "Protect the instance from deletion (set true for production)."
  type        = bool
  default     = false
}

variable "skip_final_snapshot" {
  description = "Skip the final snapshot on destroy (true for dev, false for production)."
  type        = bool
  default     = true
}

variable "performance_insights_enabled" {
  description = "Enable RDS Performance Insights (not supported on every small instance class)."
  type        = bool
  default     = false
}

variable "log_min_duration_statement_ms" {
  description = "Statements slower than this many milliseconds are logged."
  type        = number
  default     = 500
}

variable "apply_immediately" {
  description = "Apply modifications immediately instead of in the next maintenance window."
  type        = bool
  default     = true
}

variable "dynamodb_tables" {
  description = "DynamoDB tables to create: logical key (analytics / recommendations) => table name."
  type        = map(string)
}

variable "dynamodb_deletion_protection" {
  description = "Deletion protection for the DynamoDB tables."
  type        = bool
  default     = false
}

variable "tags" {
  description = "Extra tags."
  type        = map(string)
  default     = {}
}

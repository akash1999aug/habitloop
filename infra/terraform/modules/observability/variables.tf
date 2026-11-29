variable "name_prefix" {
  description = "Prefix for alarm / topic / dashboard names, e.g. \"habitloop-dev\"."
  type        = string
}

variable "alarm_email" {
  description = "E-mail address subscribed to the alarm topic (\"\" = no subscription; confirm the subscription mail afterwards)."
  type        = string
  default     = ""
}

# ----- what to observe ------------------------------------------------------------------------------
variable "cluster_name" {
  description = "ECS cluster name."
  type        = string
}

variable "cluster_arn" {
  description = "ECS cluster ARN (filter of the task-stopped event rule)."
  type        = string
}

variable "services" {
  description = "ECS services behind the ALB: name => target group ARN suffix + desired count."
  type = map(object({
    target_group_arn_suffix = string
    desired_count           = number
    log_group_name          = string
  }))
}

variable "consumer_services" {
  description = "Services that consume SQS queues (EventProcessingFailures alarm)."
  type        = list(string)
}

variable "alb_arn_suffix" {
  description = "ALB ARN suffix (dimension LoadBalancer)."
  type        = string
}

variable "queues" {
  description = "Consumer queues: logical name => { queue_name, dlq_name } (full SQS names)."
  type = map(object({
    queue_name = string
    dlq_name   = string
  }))
}

variable "standalone_dlq_names" {
  description = "Stand-alone DLQs: key => full SQS queue name (e.g. the Lambda on-failure queue)."
  type        = map(string)
  default     = {}
}

variable "event_bus_name" {
  description = "Custom EventBridge bus name."
  type        = string
}

variable "lambda_function_name" {
  description = "partner-event-processor function name."
  type        = string
}

variable "rds_identifier" {
  description = "RDS instance identifier."
  type        = string
}

variable "dynamodb_table_names" {
  description = "DynamoDB tables: logical name => table name."
  type        = map(string)
}

variable "cloudfront_distribution_id" {
  description = "CloudFront distribution id (edge widgets on the dashboard; CloudFront metrics live in us-east-1)."
  type        = string
}

# ----- thresholds -----------------------------------------------------------------------------------
variable "alb_5xx_threshold" {
  description = "Target 5XX responses per minute that raise the API-failure alarm."
  type        = number
  default     = 5
}

variable "alb_latency_p95_seconds" {
  description = "p95 TargetResponseTime (seconds) that raises the latency alarm."
  type        = number
  default     = 1.5
}

variable "queue_depth_threshold" {
  description = "Visible messages in a consumer queue that raise the queue-depth alarm."
  type        = number
  default     = 100
}

variable "queue_age_threshold_seconds" {
  description = "Age (seconds) of the oldest message that raises the alarm."
  type        = number
  default     = 300
}

variable "lambda_duration_p95_ms" {
  description = "p95 Lambda duration (ms) that raises the alarm (timeout is 15 s)."
  type        = number
  default     = 10000
}

variable "rds_cpu_threshold" {
  description = "RDS CPUUtilization (%) alarm threshold."
  type        = number
  default     = 80
}

variable "rds_free_storage_bytes" {
  description = "RDS FreeStorageSpace (bytes) below which the alarm fires."
  type        = number
  default     = 2147483648 # 2 GiB
}

variable "rds_connections_threshold" {
  description = "RDS DatabaseConnections alarm threshold (db.t4g.micro allows ~110)."
  type        = number
  default     = 80
}

variable "auth_failure_threshold" {
  description = "Authentication failures (all services, 5 minutes) that count as a spike."
  type        = number
  default     = 10
}

variable "tags" {
  description = "Extra tags."
  type        = map(string)
  default     = {}
}

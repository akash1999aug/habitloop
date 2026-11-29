variable "name_prefix" {
  description = "Prefix for SQS queue names, e.g. \"habitloop-dev\"."
  type        = string
}

variable "event_bus_name" {
  description = "Name of the custom EventBridge bus. Must equal busName in infra/events/rules.json so local and AWS routing match."
  type        = string
  default     = "habitloop-events"
}

variable "rules_file" {
  description = "Path to infra/events/rules.json (single source of truth for routing)."
  type        = string
}

variable "lambda_function_arns" {
  description = "Lambda targets: function name used in rules.json => function ARN."
  type        = map(string)
  default     = {}
}

variable "standalone_dlq_names" {
  description = "Additional dead-letter queues that are not attached to a consumer queue (name without prefix)."
  type        = list(string)
  default     = ["partner-event-processor-dlq"]
}

variable "archive_retention_days" {
  description = "Retention of the EventBridge archive used for replay."
  type        = number
  default     = 7
}

variable "visibility_timeout_seconds" {
  description = "Visibility timeout of the consumer queues (must exceed the handler duration)."
  type        = number
  default     = 60
}

variable "max_receive_count" {
  description = "Receive attempts before a message is moved to the DLQ."
  type        = number
  default     = 5
}

variable "queue_retention_seconds" {
  description = "Retention of messages in the consumer queues (default 4 days)."
  type        = number
  default     = 345600
}

variable "dlq_retention_seconds" {
  description = "Retention of messages in dead-letter queues (default 14 days, the SQS maximum)."
  type        = number
  default     = 1209600
}

variable "log_retention_days" {
  description = "Retention of the /aws/events/* audit log group."
  type        = number
  default     = 30
}

variable "tags" {
  description = "Extra tags."
  type        = map(string)
  default     = {}
}

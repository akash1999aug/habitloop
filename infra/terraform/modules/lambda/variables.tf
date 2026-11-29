variable "function_name" {
  description = "Lambda function name."
  type        = string
}

variable "image_uri" {
  description = "Full image URI including tag, e.g. <acct>.dkr.ecr.<region>.amazonaws.com/habitloop/partner-event-processor:<sha>."
  type        = string
}

variable "processor_version" {
  description = "Value of the PROCESSOR_VERSION environment variable (the image tag)."
  type        = string
}

variable "event_bus_name" {
  description = "EVENT_BUS_NAME environment variable: bus the function publishes normalised events to."
  type        = string
}

variable "event_bus_arn" {
  description = "ARN of that bus (events:PutEvents is granted on this ARN only)."
  type        = string
}

variable "dlq_arn" {
  description = "ARN of the SQS queue used as the on-failure destination (sqs:SendMessage is granted on it only)."
  type        = string
}

variable "memory_size" {
  description = "Memory in MB."
  type        = number
  default     = 256
}

variable "timeout" {
  description = "Timeout in seconds."
  type        = number
  default     = 15
}

variable "architecture" {
  description = "Instruction set of the container image (the CI images are built for x86_64)."
  type        = string
  default     = "x86_64"
}

variable "reserved_concurrency" {
  description = "Reserved concurrent executions (-1 = no reservation). Use a small number to protect downstream systems."
  type        = number
  default     = -1
}

variable "maximum_event_age_seconds" {
  description = "How long Lambda keeps an event queued for retries before it goes to the on-failure destination."
  type        = number
  default     = 3600
}

variable "extra_environment" {
  description = "Additional environment variables."
  type        = map(string)
  default     = {}
}

variable "log_retention_days" {
  description = "CloudWatch Logs retention."
  type        = number
  default     = 14
}

variable "tags" {
  description = "Extra tags."
  type        = map(string)
  default     = {}
}

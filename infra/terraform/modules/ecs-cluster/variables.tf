variable "cluster_name" {
  description = "ECS cluster name."
  type        = string
}

variable "namespace_name" {
  description = "Service Connect (Cloud Map HTTP) namespace."
  type        = string
  default     = "habitloop.local"
}

variable "container_insights" {
  description = "Container Insights mode: enhanced | enabled | disabled."
  type        = string
  default     = "enhanced"

  validation {
    condition     = contains(["enhanced", "enabled", "disabled"], var.container_insights)
    error_message = "container_insights must be one of: enhanced, enabled, disabled."
  }
}

variable "enable_fargate_spot" {
  description = "Also register the FARGATE_SPOT capacity provider and use it for ~75% of tasks (interruptible, ~70% cheaper)."
  type        = bool
  default     = false
}

variable "tags" {
  description = "Extra tags."
  type        = map(string)
  default     = {}
}

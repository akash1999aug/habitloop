# ----- identity -------------------------------------------------------------------------------------
variable "project" {
  description = "Project name, used in the log group path /ecs/<project>/<service>."
  type        = string
}

variable "name_prefix" {
  description = "Prefix for IAM role and target group names, e.g. \"habitloop-dev\"."
  type        = string
}

variable "service_name" {
  description = "ECS service / container / Service Connect DNS name, e.g. \"user-service\"."
  type        = string
}

# ----- placement ------------------------------------------------------------------------------------
variable "cluster_name" {
  description = "ECS cluster name."
  type        = string
}

variable "cluster_arn" {
  description = "ECS cluster ARN."
  type        = string
}

variable "vpc_id" {
  description = "VPC of the target group."
  type        = string
}

variable "subnet_ids" {
  description = "Subnets of the tasks (application tier)."
  type        = list(string)
}

variable "security_group_ids" {
  description = "Security groups of the tasks."
  type        = list(string)
}

variable "capacity_provider_strategy" {
  description = "Capacity provider strategy of the service."
  type = list(object({
    capacity_provider = string
    weight            = number
    base              = number
  }))
  default = [{ capacity_provider = "FARGATE", weight = 1, base = 1 }]
}

variable "service_connect_namespace_arn" {
  description = "ARN of the Service Connect namespace."
  type        = string
}

# ----- container ------------------------------------------------------------------------------------
variable "image" {
  description = "Container image including tag."
  type        = string
}

variable "ecr_repository_arn" {
  description = "ARN of the ECR repository holding the image (the execution role may pull from it only)."
  type        = string
}

variable "container_port" {
  description = "Port the application listens on (also the Service Connect client alias port)."
  type        = number
}

variable "cpu" {
  description = "Fargate task CPU units."
  type        = number
  default     = 256
}

variable "memory" {
  description = "Fargate task memory in MiB."
  type        = number
  default     = 512
}

variable "cpu_architecture" {
  description = "X86_64 or ARM64 (must match the image build)."
  type        = string
  default     = "X86_64"
}

variable "environment" {
  description = "Plain environment variables (the ConfigMap equivalent)."
  type        = map(string)
  default     = {}
}

variable "secrets" {
  description = "Secrets injected at container start: ENV_NAME => { arn, key }. key (optional) selects a JSON field of the secret."
  type = map(object({
    arn = string
    key = optional(string)
  }))
  default = {}
}

variable "task_policy_statements" {
  description = "Least-privilege statements of the TASK role (what the application itself may call)."
  type = list(object({
    sid       = string
    actions   = list(string)
    resources = list(string)
  }))
  default = []
}

variable "health_check_path" {
  description = "HTTP path used by the ALB target group and the container health check."
  type        = string
  default     = "/health"
}

variable "health_check_grace_period_seconds" {
  description = "Time ECS ignores failing ALB health checks after a task starts (NestJS apps run migrations on boot)."
  type        = number
  default     = 90
}

variable "log_retention_days" {
  description = "CloudWatch Logs retention of the service log group."
  type        = number
  default     = 14
}

# ----- load balancer --------------------------------------------------------------------------------
variable "listener_arn" {
  description = "ALB listener that receives the forwarding rule."
  type        = string
}

variable "listener_rule_priority" {
  description = "Unique priority of the listener rule (lower = evaluated first)."
  type        = number
}

variable "path_patterns" {
  description = "Path patterns routed to this service (max 5 per rule, 3 wildcards counted together with the header condition)."
  type        = list(string)
}

variable "origin_verify_header_name" {
  description = "Header CloudFront adds to every origin request."
  type        = string
  default     = "X-Origin-Verify"
}

variable "origin_verify_value" {
  description = "Expected value of the origin verify header; requests without it never match a forwarding rule."
  type        = string
  sensitive   = true
}

# ----- deployment & scaling -------------------------------------------------------------------------
variable "desired_count" {
  description = "Initial desired task count (afterwards managed by Application Auto Scaling)."
  type        = number
  default     = 1
}

variable "min_capacity" {
  description = "Auto scaling minimum."
  type        = number
  default     = 1
}

variable "max_capacity" {
  description = "Auto scaling maximum."
  type        = number
  default     = 4
}

variable "cpu_target_utilization" {
  description = "Target tracking: average CPU utilisation (%)."
  type        = number
  default     = 60
}

variable "memory_target_utilization" {
  description = "Target tracking: average memory utilisation (%)."
  type        = number
  default     = 75
}

variable "scale_in_cooldown" {
  description = "Seconds to wait after a scale-in before another one."
  type        = number
  default     = 300
}

variable "scale_out_cooldown" {
  description = "Seconds to wait after a scale-out before another one."
  type        = number
  default     = 60
}

variable "queue_name" {
  description = "SQS queue whose depth drives an additional step-scaling policy (null = none). Used by the queue consumers analytics / recommendation."
  type        = string
  default     = null
}

variable "queue_depth_threshold" {
  description = "Scale out when ApproximateNumberOfMessagesVisible exceeds this value."
  type        = number
  default     = 100
}

variable "wait_for_steady_state" {
  description = "Make terraform apply wait until the service is stable (slower, but fails fast)."
  type        = bool
  default     = false
}

variable "tags" {
  description = "Extra tags."
  type        = map(string)
  default     = {}
}

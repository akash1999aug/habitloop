variable "name_prefix" {
  description = "Prefix for resource names, e.g. \"habitloop-dev\"."
  type        = string
}

variable "subnet_ids" {
  description = "Public subnets (one per AZ) that host the ALB nodes."
  type        = list(string)
}

variable "security_group_id" {
  description = "alb-sg (ingress only from the CloudFront origin-facing prefix list)."
  type        = string
}

variable "idle_timeout" {
  description = "Idle connection timeout in seconds (long enough for the SSE endpoints)."
  type        = number
  default     = 120
}

variable "deletion_protection" {
  description = "Protect the ALB from deletion."
  type        = bool
  default     = false
}

variable "enable_https" {
  description = "Create the HTTPS (443) listener and make port 80 redirect to it. Requires certificate_arn or create_certificate."
  type        = bool
  default     = false
}

variable "certificate_arn" {
  description = "Existing regional ACM certificate for the HTTPS listener (\"\" = none)."
  type        = string
  default     = ""
}

variable "create_certificate" {
  description = "Create and DNS-validate a regional ACM certificate for origin_domain_name in the Route 53 zone."
  type        = bool
  default     = false
}

variable "origin_domain_name" {
  description = "Hostname CloudFront uses to reach the ALB over HTTPS (must be covered by the certificate), e.g. origin.example.com."
  type        = string
  default     = ""
}

variable "route53_zone_id" {
  description = "Route 53 hosted zone for the validation / origin records (\"\" = records are managed by hand)."
  type        = string
  default     = ""
}

variable "create_origin_dns_record" {
  description = "Create an alias record origin_domain_name -> ALB in route53_zone_id."
  type        = bool
  default     = false
}

variable "ssl_policy" {
  description = "TLS policy of the HTTPS listener."
  type        = string
  default     = "ELBSecurityPolicy-TLS13-1-2-2021-06"
}

variable "access_logs_enabled" {
  description = "Write ALB access logs to a dedicated S3 bucket."
  type        = bool
  default     = false
}

variable "access_logs_retention_days" {
  description = "Days after which access log objects expire."
  type        = number
  default     = 30
}

variable "tags" {
  description = "Extra tags."
  type        = map(string)
  default     = {}
}

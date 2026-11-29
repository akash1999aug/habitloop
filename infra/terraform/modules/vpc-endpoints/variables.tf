variable "name_prefix" {
  description = "Prefix for resource names."
  type        = string
}

variable "enabled" {
  description = "Create the interface endpoints (costs money - see the README cost notes)."
  type        = bool
  default     = false
}

variable "vpc_id" {
  description = "VPC id."
  type        = string
}

variable "subnet_ids" {
  description = "Subnets (application tier) that receive the endpoint network interfaces."
  type        = list(string)
}

variable "security_group_id" {
  description = "Security group of the endpoints (443 from the app subnets)."
  type        = string
}

variable "services" {
  description = "Interface endpoint service suffixes. Gateway endpoints (s3, dynamodb) are created by the network module."
  type        = list(string)
  default     = ["ecr.api", "ecr.dkr", "logs", "secretsmanager", "sqs", "events", "sts"]
}

variable "tags" {
  description = "Extra tags."
  type        = map(string)
  default     = {}
}

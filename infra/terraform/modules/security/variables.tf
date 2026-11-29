variable "name_prefix" {
  description = "Prefix for resource names."
  type        = string
}

variable "vpc_id" {
  description = "VPC the security groups live in."
  type        = string
}

variable "app_subnet_cidrs" {
  description = "CIDR blocks of the application subnets (allowed to reach the interface endpoints on 443)."
  type        = list(string)
}

variable "service_ports" {
  description = "Ports the ECS services listen on (web 3000 ... recommendation-service 3006)."
  type        = list(number)
}

variable "alb_ingress_ports" {
  description = "Listener ports opened on the ALB security group for the CloudFront prefix list (see the quota note in main.tf)."
  type        = list(number)
  default     = [80]
}

variable "database_port" {
  description = "PostgreSQL port."
  type        = number
  default     = 5432
}

variable "tags" {
  description = "Extra tags."
  type        = map(string)
  default     = {}
}

variable "name_prefix" {
  description = "Prefix for every resource name, e.g. \"habitloop-dev\"."
  type        = string
}

variable "vpc_cidr" {
  description = "CIDR block of the VPC."
  type        = string
  default     = "10.20.0.0/16"
}

variable "availability_zones" {
  description = "Availability zones to use. Leave empty to take the first N available zones of the region (N = number of public subnets)."
  type        = list(string)
  default     = []
}

variable "public_subnet_cidrs" {
  description = "Public tier (ALB + NAT gateways): one CIDR per AZ."
  type        = list(string)
  default     = ["10.20.0.0/24", "10.20.1.0/24"]
}

variable "app_subnet_cidrs" {
  description = "Application tier (ECS Fargate tasks, VPC interface endpoints): one CIDR per AZ."
  type        = list(string)
  default     = ["10.20.10.0/24", "10.20.11.0/24"]
}

variable "data_subnet_cidrs" {
  description = "Data tier (RDS): one CIDR per AZ. These subnets have no route to the internet at all."
  type        = list(string)
  default     = ["10.20.20.0/24", "10.20.21.0/24"]
}

variable "single_nat_gateway" {
  description = "true = one shared NAT gateway (cheap, single point of failure); false = one NAT gateway per AZ (highly available)."
  type        = bool
  default     = true
}

variable "service_port_from" {
  description = "First port of the contiguous range used by the HabitLoop services (web 3000 ... recommendation-service 3006)."
  type        = number
  default     = 3000
}

variable "service_port_to" {
  description = "Last port of the service port range."
  type        = number
  default     = 3006
}

variable "database_port" {
  description = "PostgreSQL port that the data tier accepts from the application tier."
  type        = number
  default     = 5432
}

variable "flow_log_retention_days" {
  description = "Retention of the VPC flow log group in CloudWatch Logs."
  type        = number
  default     = 14
}

variable "tags" {
  description = "Extra tags merged into every resource."
  type        = map(string)
  default     = {}
}

check "subnet_counts_match" {
  assert {
    condition     = length(var.public_subnet_cidrs) == length(var.app_subnet_cidrs) && length(var.app_subnet_cidrs) == length(var.data_subnet_cidrs)
    error_message = "public_subnet_cidrs, app_subnet_cidrs and data_subnet_cidrs must contain the same number of entries (one per availability zone)."
  }
}

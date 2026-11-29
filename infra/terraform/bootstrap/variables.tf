variable "project" {
  description = "Project name (bucket name prefix)."
  type        = string
  default     = "habitloop"
}

variable "aws_region" {
  description = "Region of the state bucket (use the same region as the environment)."
  type        = string
  default     = "us-east-1"
}

variable "bucket_name" {
  description = "Explicit bucket name (null = <project>-tfstate-<account id>-<region>, globally unique)."
  type        = string
  default     = null
}

variable "kms_key_arn" {
  description = "Customer-managed KMS key for state encryption (null = SSE-S3 / AES256)."
  type        = string
  default     = null
}

variable "force_destroy" {
  description = "Allow `terraform destroy` to delete the bucket together with all state versions."
  type        = bool
  default     = false
}

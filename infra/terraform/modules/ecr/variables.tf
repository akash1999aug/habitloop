variable "repository_prefix" {
  description = "Namespace of the repositories, e.g. \"habitloop\" -> habitloop/user-service."
  type        = string
}

variable "repository_names" {
  description = "Repository names (without prefix)."
  type        = list(string)
}

variable "lambda_pull_repositories" {
  description = "Subset of repository_names that hold Lambda container images (get a Lambda pull policy)."
  type        = list(string)
  default     = []
}

variable "image_retention_count" {
  description = "Number of most recent images to keep per repository."
  type        = number
  default     = 20
}

variable "untagged_expire_days" {
  description = "Days after which untagged images expire."
  type        = number
  default     = 7
}

variable "kms_key_arn" {
  description = "Optional customer-managed KMS key for repository encryption (null = AES256)."
  type        = string
  default     = null
}

variable "force_delete" {
  description = "Delete repositories even if they still contain images (convenient for dev teardown)."
  type        = bool
  default     = true
}

variable "tags" {
  description = "Extra tags."
  type        = map(string)
  default     = {}
}

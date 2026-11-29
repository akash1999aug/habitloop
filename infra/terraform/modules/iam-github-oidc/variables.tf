variable "name_prefix" {
  description = "Prefix of the role / policy names and of the ECS / Lambda / IAM resources the role may touch, e.g. \"habitloop-dev\"."
  type        = string
}

variable "github_repository" {
  description = "GitHub repository (owner/name) whose workflows may assume the role."
  type        = string
  default     = "akash1999aug/habitloop"
}

variable "allowed_refs" {
  description = "Git refs allowed to assume the role (matches the OIDC `sub` claim repo:<repo>:ref:<ref>)."
  type        = list(string)
  default     = ["refs/heads/main"]
}

variable "allowed_environments" {
  description = "GitHub Environments allowed to assume the role (repo:<repo>:environment:<name>)."
  type        = list(string)
  default     = []
}

variable "create_oidc_provider" {
  description = "Create the GitHub OIDC identity provider. Set false when the AWS account already has one (only one per URL is allowed)."
  type        = bool
  default     = true
}

variable "ecr_repository_arns" {
  description = "ECR repositories the role may push images to."
  type        = list(string)
}

variable "ecs_cluster_name" {
  description = "ECS cluster the role may deploy to."
  type        = string
}

variable "frontend_bucket_arn" {
  description = "Static asset bucket the role may sync to."
  type        = string
}

variable "cloudfront_distribution_arn" {
  description = "CloudFront distribution the role may invalidate."
  type        = string
}

variable "state_bucket_name" {
  description = "Terraform state bucket (the role needs read/write for state + lock files)."
  type        = string
}

variable "secret_prefix" {
  description = "Path prefix of the project's Secrets Manager secrets (terraform refresh reads them), e.g. habitloop/dev."
  type        = string
}

variable "attach_read_only_access" {
  description = "Attach the AWS managed ReadOnlyAccess policy so `terraform plan/apply` can refresh the whole stack. The write permissions stay limited to the deploy actions above."
  type        = bool
  default     = true
}

variable "additional_policy_arns" {
  description = "Extra managed policies (e.g. an admin policy if the pipeline should also apply infrastructure changes)."
  type        = list(string)
  default     = []
}

variable "tags" {
  description = "Extra tags."
  type        = map(string)
  default     = {}
}

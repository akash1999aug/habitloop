output "repository_urls" {
  description = "Repository URL per image name (without prefix), e.g. 123456789012.dkr.ecr.us-east-1.amazonaws.com/habitloop/user-service."
  value       = { for k, r in aws_ecr_repository.this : k => r.repository_url }
}

output "repository_arns" {
  description = "Repository ARN per image name."
  value       = { for k, r in aws_ecr_repository.this : k => r.arn }
}

output "repository_names" {
  description = "Full repository name per image name (with prefix)."
  value       = { for k, r in aws_ecr_repository.this : k => r.name }
}

output "registry_id" {
  description = "AWS account id that owns the registry."
  value       = data.aws_caller_identity.current.account_id
}

output "role_arn" {
  description = "ARN of the deploy role - store it in the GitHub secret AWS_DEPLOY_ROLE_ARN."
  value       = aws_iam_role.deploy.arn
}

output "oidc_provider_arn" {
  description = "ARN of the GitHub OIDC provider."
  value       = local.oidc_provider_arn
}

output "trusted_subjects" {
  description = "OIDC subject patterns allowed to assume the role."
  value       = local.subjects
}

output "jwt_private_key_secret_arn" {
  description = "ARN of the JWT private key secret (plain PEM string)."
  value       = aws_secretsmanager_secret.jwt_private_key.arn
}

output "internal_api_token_secret_arn" {
  description = "ARN of the internal API token secret (plain string)."
  value       = aws_secretsmanager_secret.internal_api_token.arn
}

output "integration_encryption_key_secret_arn" {
  description = "ARN of the integration encryption key secret (plain base64 string)."
  value       = aws_secretsmanager_secret.integration_encryption_key.arn
}

output "db_secret_arns" {
  description = "ARN of each database credential secret (JSON {username,password}) keyed by service (user, activity, ...)."
  value       = { for k, s in aws_secretsmanager_secret.db : k => s.arn }
}

output "origin_verify_secret_arn" {
  description = "ARN of the CloudFront origin-verify secret."
  value       = aws_secretsmanager_secret.origin_verify.arn
}

output "origin_verify_value" {
  description = "Value of the X-Origin-Verify header (sensitive; used for the CloudFront origin header and the ALB listener rules)."
  value       = random_password.origin_verify.result
  sensitive   = true
}

output "secret_arns" {
  description = "All secret ARNs (for IAM policies / README)."
  value = concat(
    [
      aws_secretsmanager_secret.jwt_private_key.arn,
      aws_secretsmanager_secret.internal_api_token.arn,
      aws_secretsmanager_secret.integration_encryption_key.arn,
      aws_secretsmanager_secret.origin_verify.arn,
    ],
    [for s in aws_secretsmanager_secret.db : s.arn],
  )
}

output "alb_security_group_id" {
  description = "Security group of the public ALB."
  value       = aws_security_group.alb.id
}

output "app_security_group_id" {
  description = "Shared security group of all ECS tasks (also the RDS client SG)."
  value       = aws_security_group.app.id
}

output "rds_security_group_id" {
  description = "Security group of the RDS instance."
  value       = aws_security_group.rds.id
}

output "endpoints_security_group_id" {
  description = "Security group of the interface VPC endpoints."
  value       = aws_security_group.endpoints.id
}

output "cloudfront_prefix_list_id" {
  description = "Id of the CloudFront origin-facing managed prefix list."
  value       = data.aws_ec2_managed_prefix_list.cloudfront.id
}

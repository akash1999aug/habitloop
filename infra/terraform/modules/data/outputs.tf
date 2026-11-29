output "rds_address" {
  description = "RDS hostname (no port) - used as DB_HOST."
  value       = aws_db_instance.this.address
}

output "rds_endpoint" {
  description = "RDS endpoint as host:port."
  value       = aws_db_instance.this.endpoint
}

output "rds_port" {
  description = "RDS port."
  value       = aws_db_instance.this.port
}

output "rds_identifier" {
  description = "RDS instance identifier (CloudWatch dimension DBInstanceIdentifier)."
  value       = aws_db_instance.this.identifier
}

output "rds_arn" {
  description = "RDS instance ARN."
  value       = aws_db_instance.this.arn
}

output "rds_master_username" {
  description = "Master user name."
  value       = aws_db_instance.this.username
}

output "rds_master_secret_arn" {
  description = "ARN of the Secrets Manager secret (JSON {username,password}) that RDS manages for the master user."
  value       = aws_db_instance.this.master_user_secret[0].secret_arn
}

output "dynamodb_table_names" {
  description = "DynamoDB table names keyed by logical name (analytics / recommendations)."
  value       = { for k, t in aws_dynamodb_table.this : k => t.name }
}

output "dynamodb_table_arns" {
  description = "DynamoDB table ARNs keyed by logical name."
  value       = { for k, t in aws_dynamodb_table.this : k => t.arn }
}

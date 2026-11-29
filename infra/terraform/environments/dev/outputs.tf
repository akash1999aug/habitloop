output "app_url" {
  description = "Public HTTPS URL of HabitLoop (custom domain when configured, otherwise the CloudFront domain)."
  value       = module.frontend.public_url
}

output "cloudfront_domain_name" {
  description = "Default CloudFront domain name."
  value       = module.frontend.distribution_domain_name
}

output "cloudfront_distribution_id" {
  description = "CloudFront distribution id (used by deploy.sh for cache invalidations)."
  value       = module.frontend.distribution_id
}

output "frontend_bucket" {
  description = "S3 bucket that holds the SvelteKit static assets (aws s3 sync target)."
  value       = module.frontend.bucket_name
}

output "alb_dns_name" {
  description = "DNS name of the public ALB (reachable only through CloudFront)."
  value       = module.alb.dns_name
}

output "aws_region" {
  description = "Region of the stack."
  value       = var.aws_region
}

output "ecr_registry" {
  description = "ECR registry host used for docker login."
  value       = "${module.ecr.registry_id}.dkr.ecr.${var.aws_region}.amazonaws.com"
}

output "ecr_repository_urls" {
  description = "ECR repository URL per image."
  value       = module.ecr.repository_urls
}

output "ecr_repository_names" {
  description = "Full ECR repository name per image (with namespace)."
  value       = module.ecr.repository_names
}

output "ecs_cluster_name" {
  description = "ECS cluster name."
  value       = module.ecs_cluster.cluster_name
}

output "ecs_service_names" {
  description = "ECS service names."
  value       = [for m in module.service : m.service_name]
}

output "rds_endpoint" {
  description = "RDS PostgreSQL endpoint (host:port, reachable only from the ECS tasks)."
  value       = module.data.rds_endpoint
}

output "rds_master_secret_arn" {
  description = "Secrets Manager secret with the RDS-managed master credentials."
  value       = module.data.rds_master_secret_arn
}

output "dynamodb_tables" {
  description = "DynamoDB table names."
  value       = module.data.dynamodb_table_names
}

output "queue_urls" {
  description = "SQS consumer queue URLs."
  value       = module.messaging.queue_urls
}

output "dlq_urls_hint" {
  description = "Names of all dead-letter queues."
  value       = merge(module.messaging.dlq_names, module.messaging.standalone_dlq_names)
}

output "event_bus_name" {
  description = "EventBridge custom bus name."
  value       = module.messaging.event_bus_name
}

output "lambda_function_name" {
  description = "partner-event-processor Lambda function name."
  value       = module.lambda.function_name
}

output "db_bootstrap_run_task_command" {
  description = "Run once after the first apply (creates databases and roles on RDS)."
  value       = module.db_bootstrap.run_task_command
}

output "db_bootstrap_task_definition" {
  description = "Task definition family of the db-bootstrap task."
  value       = module.db_bootstrap.task_definition_family
}

output "app_subnet_ids" {
  description = "Application subnets (used by the db-bootstrap run-task command)."
  value       = module.network.app_subnet_ids
}

output "app_security_group_id" {
  description = "Security group of the ECS tasks."
  value       = module.security.app_security_group_id
}

output "dashboard_url" {
  description = "CloudWatch dashboard."
  value       = module.observability.dashboard_url
}

output "sns_topic_arn" {
  description = "SNS topic of the alarms."
  value       = module.observability.sns_topic_arn
}

output "alarm_names" {
  description = "All CloudWatch alarms of the stack."
  value       = module.observability.alarm_names
}

output "github_deploy_role_arn" {
  description = "IAM role for GitHub Actions (secret AWS_DEPLOY_ROLE_ARN); null unless create_github_oidc_role = true."
  value       = var.create_github_oidc_role ? module.github_oidc[0].role_arn : null
}

output "service_environment" {
  description = "Plain environment variables (ConfigMap equivalent) injected into every ECS service."
  value       = local.service_env
}

output "service_secret_names" {
  description = "Names of the environment variables that ECS resolves from Secrets Manager, per service."
  value       = { for name, s in local.service_secrets : name => sort(keys(s)) }
}

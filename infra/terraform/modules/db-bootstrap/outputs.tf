output "task_definition_family" {
  description = "Task definition family of the bootstrap task."
  value       = aws_ecs_task_definition.this.family
}

output "task_definition_arn" {
  description = "Task definition ARN (current revision)."
  value       = aws_ecs_task_definition.this.arn
}

output "log_group_name" {
  description = "Log group of the bootstrap task."
  value       = aws_cloudwatch_log_group.this.name
}

output "run_task_command" {
  description = "Ready-to-run command that executes the bootstrap task once inside the VPC."
  value = join(" ", [
    "aws ecs run-task",
    "--region ${local.region}",
    "--cluster ${var.cluster_name}",
    "--task-definition ${aws_ecs_task_definition.this.family}",
    "--launch-type FARGATE --platform-version LATEST --count 1",
    "--started-by db-bootstrap",
    "--network-configuration 'awsvpcConfiguration={subnets=[${join(",", var.subnet_ids)}],securityGroups=[${var.security_group_id}],assignPublicIp=DISABLED}'",
  ])
}

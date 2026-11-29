output "cluster_name" {
  description = "ECS cluster name."
  value       = aws_ecs_cluster.this.name
}

output "cluster_arn" {
  description = "ECS cluster ARN."
  value       = aws_ecs_cluster.this.arn
}

output "namespace_arn" {
  description = "Service Connect namespace ARN."
  value       = aws_service_discovery_http_namespace.this.arn
}

output "namespace_name" {
  description = "Service Connect namespace name."
  value       = aws_service_discovery_http_namespace.this.name
}

output "capacity_provider_strategy" {
  description = "Default capacity provider strategy for services (list of {capacity_provider, weight, base})."
  value = concat(
    [{ capacity_provider = "FARGATE", weight = 1, base = 1 }],
    var.enable_fargate_spot ? [{ capacity_provider = "FARGATE_SPOT", weight = 3, base = 0 }] : [],
  )

  depends_on = [aws_ecs_cluster_capacity_providers.this]
}

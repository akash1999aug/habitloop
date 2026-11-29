# =================================================================================================
# ECS cluster module
#
#   * Fargate capacity providers (FARGATE, optionally FARGATE_SPOT for cheaper dev/test capacity)
#   * Container Insights "enhanced": per-task / per-container metrics (CPU, memory, restarts) that
#     feed the dashboard and the RunningTaskCount alarms
#   * Service Connect namespace "habitloop.local" (a Cloud Map HTTP namespace): services call each
#     other as http://<service>:<port> - exactly like docker-compose service names - with client-side
#     load balancing, retries and connection metrics provided by the Service Connect proxy.
# =================================================================================================

resource "aws_service_discovery_http_namespace" "this" {
  name        = var.namespace_name
  description = "Service Connect namespace for ${var.cluster_name}"

  tags = var.tags
}

resource "aws_ecs_cluster" "this" {
  name = var.cluster_name

  setting {
    name  = "containerInsights"
    value = var.container_insights
  }

  # Services in this cluster join the namespace by default.
  service_connect_defaults {
    namespace = aws_service_discovery_http_namespace.this.arn
  }

  tags = var.tags
}

resource "aws_ecs_cluster_capacity_providers" "this" {
  cluster_name       = aws_ecs_cluster.this.name
  capacity_providers = var.enable_fargate_spot ? ["FARGATE", "FARGATE_SPOT"] : ["FARGATE"]

  # Default strategy for services that do not set their own: always keep one task on regular
  # FARGATE (base = 1), spread the rest 1:3 over FARGATE / FARGATE_SPOT when spot is enabled.
  default_capacity_provider_strategy {
    capacity_provider = "FARGATE"
    base              = 1
    weight            = 1
  }

  dynamic "default_capacity_provider_strategy" {
    for_each = var.enable_fargate_spot ? [1] : []

    content {
      capacity_provider = "FARGATE_SPOT"
      weight            = 3
    }
  }
}

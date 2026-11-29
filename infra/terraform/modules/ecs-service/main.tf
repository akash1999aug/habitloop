# =================================================================================================
# ecs-service module - one Fargate service behind the shared ALB
#
# Creates everything a single microservice needs:
#   log group + metric filters | execution role + task role (least privilege) | task definition |
#   target group + ALB listener rule | ECS service (Service Connect, circuit breaker) |
#   Application Auto Scaling (CPU, memory and - for queue consumers - SQS queue depth)
# =================================================================================================

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  region         = data.aws_region.current.region
  account_id     = data.aws_caller_identity.current.account_id
  log_group_name = "/ecs/${var.project}/${var.service_name}"

  # Target group names are limited to 32 characters: "habitloop-dev-recommendation" instead of "...-service".
  target_group_name = substr("${var.name_prefix}-${trimsuffix(var.service_name, "-service")}", 0, 32)

  # Secrets: "ENV_NAME" => valueFrom ("<arn>" or "<arn>:<json key>::").
  secret_value_from = {
    for name, s in var.secrets : name => s.key == null ? s.arn : "${s.arn}:${s.key}::"
  }
  secret_arns = distinct([for s in var.secrets : s.arn])

  scaling_resource_id = "service/${var.cluster_name}/${var.service_name}"

  # CloudWatch Logs metric filters on the JSON application logs (namespace HabitLoop, dimension Service).
  # Log lines look like {"level":"error","service":"user-service","event":"auth.login_failed",...}.
  metric_filters = {
    AuthFailures = {
      pattern = "{ ($.event = \"auth.login_failed\") || ($.event = \"auth.invalid_token\") || ($.event = \"auth.refresh_failed\") || ($.event = \"auth.internal_token_rejected\") }"
    }
    EventProcessingFailures = {
      pattern = "{ $.event = \"event.processing_failed\" }"
    }
    EventPublishFailures = {
      pattern = "{ $.event = \"event.publish_failed\" }"
    }
    WebhookSignatureFailures = {
      pattern = "{ $.event = \"integration.webhook_signature_invalid\" }"
    }
    UpstreamErrors = {
      pattern = "{ ($.event = \"upstream.error\") || ($.event = \"upstream.unavailable\") }"
    }
    ServiceErrors = {
      pattern = "{ $.level = \"error\" }"
    }
  }
}

# -------------------------------------------------------------------------------------------------
# Logging: /ecs/<project>/<service> + metric filters
# -------------------------------------------------------------------------------------------------
resource "aws_cloudwatch_log_group" "this" {
  name              = local.log_group_name
  retention_in_days = var.log_retention_days

  tags = var.tags
}

resource "aws_cloudwatch_log_metric_filter" "this" {
  for_each = local.metric_filters

  name           = "${var.service_name}-${each.key}"
  log_group_name = aws_cloudwatch_log_group.this.name
  pattern        = each.value.pattern

  metric_transformation {
    name      = each.key
    namespace = "HabitLoop"
    value     = "1"
    unit      = "Count"
    # The dimension value is a JSON selector evaluated per log line: every service writes
    # "service": "<its name>", so the metric is automatically split per service.
    dimensions = {
      Service = "$.service"
    }
  }
}

# -------------------------------------------------------------------------------------------------
# IAM 1/2 - task EXECUTION role: used by the ECS agent (not by the application) to start the task.
# Scoped to: this service's image repository, this service's log group, this service's secrets.
# -------------------------------------------------------------------------------------------------
data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }

    # Confused-deputy protection: only ECS tasks of this account may assume the role.
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account_id]
    }
  }
}

data "aws_iam_policy_document" "execution" {
  statement {
    sid       = "EcrAuthToken"
    effect    = "Allow"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"] # this action does not support resource-level permissions
  }

  statement {
    sid    = "PullOwnImage"
    effect = "Allow"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:GetDownloadUrlForLayer",
      "ecr:BatchGetImage",
    ]
    resources = [var.ecr_repository_arn]
  }

  statement {
    sid       = "WriteOwnLogs"
    effect    = "Allow"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.this.arn}:*"]
  }

  dynamic "statement" {
    for_each = length(local.secret_arns) > 0 ? [1] : []

    content {
      sid       = "ReadOwnSecretsOnly"
      effect    = "Allow"
      actions   = ["secretsmanager:GetSecretValue"]
      resources = local.secret_arns
    }
  }
}

resource "aws_iam_role" "execution" {
  name               = "${var.name_prefix}-${var.service_name}-exec"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json

  tags = var.tags
}

resource "aws_iam_role_policy" "execution" {
  name   = "least-privilege-execution"
  role   = aws_iam_role.execution.id
  policy = data.aws_iam_policy_document.execution.json
}

# -------------------------------------------------------------------------------------------------
# IAM 2/2 - TASK role: the identity of the running application (AWS SDK credentials inside the
# container). Statements are supplied by the caller so each service gets exactly what it needs.
# -------------------------------------------------------------------------------------------------
resource "aws_iam_role" "task" {
  name               = "${var.name_prefix}-${var.service_name}-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json

  tags = var.tags
}

data "aws_iam_policy_document" "task" {
  count = length(var.task_policy_statements) > 0 ? 1 : 0

  dynamic "statement" {
    for_each = var.task_policy_statements

    content {
      sid       = statement.value.sid
      effect    = "Allow"
      actions   = statement.value.actions
      resources = statement.value.resources
    }
  }
}

resource "aws_iam_role_policy" "task" {
  count = length(var.task_policy_statements) > 0 ? 1 : 0

  name   = "least-privilege-task"
  role   = aws_iam_role.task.id
  policy = data.aws_iam_policy_document.task[0].json
}

# -------------------------------------------------------------------------------------------------
# Task definition
# -------------------------------------------------------------------------------------------------
resource "aws_ecs_task_definition" "this" {
  family                   = "${var.name_prefix}-${var.service_name}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = tostring(var.cpu)
  memory                   = tostring(var.memory)
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = var.cpu_architecture
  }

  container_definitions = jsonencode([
    {
      name      = var.service_name
      image     = var.image
      essential = true

      # Named port mapping: Service Connect refers to it ("http") and publishes the alias
      # <service_name>:<container_port> inside the namespace.
      portMappings = [
        {
          name          = "http"
          containerPort = var.container_port
          hostPort      = var.container_port
          protocol      = "tcp"
          appProtocol   = "http"
        }
      ]

      # ConfigMap equivalent: plain configuration as environment variables ...
      environment = [for k in sort(keys(var.environment)) : { name = k, value = var.environment[k] }]
      # ... and Secrets Manager values resolved by ECS at start-up.
      secrets = [for k in sort(keys(local.secret_value_from)) : { name = k, valueFrom = local.secret_value_from[k] }]

      readonlyRootFilesystem = false
      stopTimeout            = 30

      linuxParameters = {
        initProcessEnabled = true # tini as PID 1: forwards SIGTERM, reaps zombies
      }

      # Container health check (the images ship an equivalent HEALTHCHECK; ECS ignores Dockerfile ones).
      healthCheck = {
        command     = ["CMD", "node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'${var.health_check_path}').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
        interval    = 15
        timeout     = 5
        retries     = 3
        startPeriod = 30
      }

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          "awslogs-group"         = aws_cloudwatch_log_group.this.name
          "awslogs-region"        = local.region
          "awslogs-stream-prefix" = var.service_name
          "mode"                  = "non-blocking" # never block the app if CloudWatch is slow
          "max-buffer-size"       = "25m"
        }
      }
    }
  ])

  tags = var.tags
}

# -------------------------------------------------------------------------------------------------
# Load balancing: target group (IP targets for awsvpc) + path-based listener rule on the shared ALB
# -------------------------------------------------------------------------------------------------
resource "aws_lb_target_group" "this" {
  name                 = local.target_group_name
  vpc_id               = var.vpc_id
  target_type          = "ip"
  protocol             = "HTTP"
  port                 = var.container_port
  deregistration_delay = 30 # in-flight requests finish within 30 s; faster rollouts

  health_check {
    enabled             = true
    path                = var.health_check_path
    protocol            = "HTTP"
    matcher             = "200-299"
    interval            = 15
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }

  tags = merge(var.tags, { Name = local.target_group_name })
}

# A request is only forwarded when it comes through CloudFront (header X-Origin-Verify == secret)
# AND matches one of the service's path patterns. Everything else falls through to the listener's
# default action: fixed 403 response.
resource "aws_lb_listener_rule" "this" {
  listener_arn = var.listener_arn
  priority     = var.listener_rule_priority

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.this.arn
  }

  condition {
    path_pattern {
      values = var.path_patterns
    }
  }

  condition {
    http_header {
      http_header_name = var.origin_verify_header_name
      values           = [var.origin_verify_value]
    }
  }

  tags = var.tags
}

# -------------------------------------------------------------------------------------------------
# ECS service
# -------------------------------------------------------------------------------------------------
resource "aws_ecs_service" "this" {
  name            = var.service_name
  cluster         = var.cluster_arn
  task_definition = aws_ecs_task_definition.this.arn
  desired_count   = var.desired_count

  platform_version        = "LATEST"
  propagate_tags          = "SERVICE"
  enable_ecs_managed_tags = true
  wait_for_steady_state   = var.wait_for_steady_state

  # Rolling deployment that never drops below the current capacity.
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  health_check_grace_period_seconds  = var.health_check_grace_period_seconds

  dynamic "capacity_provider_strategy" {
    for_each = var.capacity_provider_strategy

    content {
      capacity_provider = capacity_provider_strategy.value.capacity_provider
      weight            = capacity_provider_strategy.value.weight
      base              = capacity_provider_strategy.value.base
    }
  }

  # A deployment whose tasks keep failing is stopped and rolled back automatically.
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets          = var.subnet_ids
    security_groups  = var.security_group_ids
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.this.arn
    container_name   = var.service_name
    container_port   = var.container_port
  }

  # Service Connect: registers <service>:<port> in the habitloop.local namespace and injects the
  # proxy that resolves the other services' names. discovery_name must be unique per service because
  # every port mapping is called "http".
  service_connect_configuration {
    enabled   = true
    namespace = var.service_connect_namespace_arn

    service {
      port_name      = "http"
      discovery_name = var.service_name

      client_alias {
        port     = var.container_port
        dns_name = var.service_name
      }
    }

    log_configuration {
      log_driver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.this.name
        "awslogs-region"        = local.region
        "awslogs-stream-prefix" = "service-connect"
      }
    }
  }

  tags = var.tags

  # Auto scaling owns desired_count after creation.
  lifecycle {
    ignore_changes = [desired_count]
  }

  depends_on = [
    aws_lb_listener_rule.this,
    aws_iam_role_policy.execution,
  ]
}

# =================================================================================================
# Application Auto Scaling
# =================================================================================================
resource "aws_appautoscaling_target" "this" {
  service_namespace  = "ecs"
  scalable_dimension = "ecs:service:DesiredCount"
  resource_id        = local.scaling_resource_id
  min_capacity       = var.min_capacity
  max_capacity       = var.max_capacity

  depends_on = [aws_ecs_service.this]
}

resource "aws_appautoscaling_policy" "cpu" {
  name               = "${var.service_name}-cpu-target-tracking"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.this.service_namespace
  scalable_dimension = aws_appautoscaling_target.this.scalable_dimension
  resource_id        = aws_appautoscaling_target.this.resource_id

  target_tracking_scaling_policy_configuration {
    target_value       = var.cpu_target_utilization
    scale_in_cooldown  = var.scale_in_cooldown
    scale_out_cooldown = var.scale_out_cooldown

    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
  }
}

resource "aws_appautoscaling_policy" "memory" {
  name               = "${var.service_name}-memory-target-tracking"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.this.service_namespace
  scalable_dimension = aws_appautoscaling_target.this.scalable_dimension
  resource_id        = aws_appautoscaling_target.this.resource_id

  target_tracking_scaling_policy_configuration {
    target_value       = var.memory_target_utilization
    scale_in_cooldown  = var.scale_in_cooldown
    scale_out_cooldown = var.scale_out_cooldown

    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageMemoryUtilization"
    }
  }
}

# ---- queue-depth scaling (queue consumers only) -------------------------------------------------
# CPU does not reflect backlog when a consumer is I/O bound, so analytics / recommendation also scale
# OUT on the depth of their SQS queue: a CloudWatch alarm on ApproximateNumberOfMessagesVisible >
# threshold triggers this step policy (+1 task up to 4x the threshold above, +2 beyond). Scale-in is
# left to the CPU / memory target-tracking policies once the queue drains.
resource "aws_appautoscaling_policy" "queue_depth" {
  count = var.queue_name == null ? 0 : 1

  name               = "${var.service_name}-queue-depth-step-scaling"
  policy_type        = "StepScaling"
  service_namespace  = aws_appautoscaling_target.this.service_namespace
  scalable_dimension = aws_appautoscaling_target.this.scalable_dimension
  resource_id        = aws_appautoscaling_target.this.resource_id

  step_scaling_policy_configuration {
    adjustment_type         = "ChangeInCapacity"
    cooldown                = 120
    metric_aggregation_type = "Maximum"

    # Bounds are relative to the alarm threshold (default 100): 100-500 messages => +1, > 500 => +2.
    step_adjustment {
      metric_interval_lower_bound = 0
      metric_interval_upper_bound = 400
      scaling_adjustment          = 1
    }

    step_adjustment {
      metric_interval_lower_bound = 400
      scaling_adjustment          = 2
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "queue_depth_scale_out" {
  count = var.queue_name == null ? 0 : 1

  alarm_name          = "${var.name_prefix}-${var.service_name}-queue-depth-scale-out"
  alarm_description   = "Scaling trigger: SQS backlog of ${var.queue_name} exceeds ${var.queue_depth_threshold} messages"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 2
  threshold           = var.queue_depth_threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  dimensions = {
    QueueName = var.queue_name
  }

  alarm_actions = [aws_appautoscaling_policy.queue_depth[0].arn]

  tags = var.tags
}

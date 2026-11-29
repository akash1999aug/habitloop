# =================================================================================================
# CloudWatch alarms - all of them notify the SNS topic (ALARM and OK transitions)
#
# Naming: <name_prefix>-<area>-<what>. Missing data is treated as "not breaching" unless the absence
# of data itself is the failure (no running tasks).
# =================================================================================================

locals {
  actions = [local.alarm_topic]

  # DynamoDB: ThrottledRequests is published per Operation, so the alarm sums the relevant operations.
  dynamodb_operations = ["GetItem", "PutItem", "UpdateItem", "DeleteItem", "Query", "BatchGetItem", "BatchWriteItem"]

  # Every DLQ of the system: the five consumer DLQs plus the Lambda on-failure queue.
  all_dlqs = merge(
    { for k, q in var.queues : trimsuffix(k, "-queue") => q.dlq_name },
    { for k, name in var.standalone_dlq_names : trimsuffix(k, "-dlq") => name },
  )
}

# =================================================================================================
# API: failures and latency (Application Load Balancer)
# =================================================================================================
resource "aws_cloudwatch_metric_alarm" "alb_target_5xx" {
  alarm_name          = "${var.name_prefix}-api-5xx-errors"
  alarm_description   = "API failures: targets behind the ALB returned more than ${var.alb_5xx_threshold} 5XX responses per minute"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "HTTPCode_Target_5XX_Count"
  statistic           = "Sum"
  period              = 60
  evaluation_periods  = 3
  datapoints_to_alarm = 2
  threshold           = var.alb_5xx_threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  dimensions = {
    LoadBalancer = var.alb_arn_suffix
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

resource "aws_cloudwatch_metric_alarm" "alb_latency_p95" {
  alarm_name          = "${var.name_prefix}-api-latency-p95"
  alarm_description   = "Latency: p95 target response time above ${var.alb_latency_p95_seconds}s"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "TargetResponseTime"
  extended_statistic  = "p95"
  period              = 60
  evaluation_periods  = 5
  datapoints_to_alarm = 3
  threshold           = var.alb_latency_p95_seconds
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  dimensions = {
    LoadBalancer = var.alb_arn_suffix
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

resource "aws_cloudwatch_metric_alarm" "unhealthy_hosts" {
  for_each = var.services

  alarm_name          = "${var.name_prefix}-${each.key}-unhealthy-targets"
  alarm_description   = "At least one ${each.key} target failed the ALB health check"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "UnHealthyHostCount"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 3
  datapoints_to_alarm = 2
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  dimensions = {
    LoadBalancer = var.alb_arn_suffix
    TargetGroup  = each.value.target_group_arn_suffix
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

# =================================================================================================
# ECS: running task count (Container Insights metrics)
# =================================================================================================

# Fewer tasks running than ECS wants (crash loop, failed placement, capacity shortage) for 5 minutes.
resource "aws_cloudwatch_metric_alarm" "ecs_running_below_desired" {
  for_each = var.services

  alarm_name          = "${var.name_prefix}-${each.key}-running-below-desired"
  alarm_description   = "${each.key}: RunningTaskCount < DesiredTaskCount for 5 minutes (service restarts / crash loop)"
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  evaluation_periods  = 5
  datapoints_to_alarm = 5
  treat_missing_data  = "notBreaching"

  metric_query {
    id = "running"

    metric {
      namespace   = "ECS/ContainerInsights"
      metric_name = "RunningTaskCount"
      period      = 60
      stat        = "Minimum"

      dimensions = {
        ClusterName = var.cluster_name
        ServiceName = each.key
      }
    }
  }

  metric_query {
    id = "desired"

    metric {
      namespace   = "ECS/ContainerInsights"
      metric_name = "DesiredTaskCount"
      period      = 60
      stat        = "Maximum"

      dimensions = {
        ClusterName = var.cluster_name
        ServiceName = each.key
      }
    }
  }

  metric_query {
    id          = "below"
    expression  = "IF(running < desired, 1, 0)"
    label       = "RunningTaskCount below desired"
    return_data = true
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

# Outage: no task of the service is running at all.
resource "aws_cloudwatch_metric_alarm" "ecs_no_running_tasks" {
  for_each = var.services

  alarm_name          = "${var.name_prefix}-${each.key}-no-running-tasks"
  alarm_description   = "${each.key}: RunningTaskCount < 1 - the service is down"
  namespace           = "ECS/ContainerInsights"
  metric_name         = "RunningTaskCount"
  statistic           = "Minimum"
  period              = 60
  evaluation_periods  = 2
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching" # a service without tasks stops publishing the metric

  dimensions = {
    ClusterName = var.cluster_name
    ServiceName = each.key
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

# =================================================================================================
# Messaging: queue depth, age of the oldest message, dead-letter queues
# =================================================================================================
resource "aws_cloudwatch_metric_alarm" "queue_depth" {
  for_each = var.queues

  alarm_name          = "${var.name_prefix}-${each.key}-depth"
  alarm_description   = "Queue depth: more than ${var.queue_depth_threshold} messages waiting in ${each.value.queue_name} (consumer too slow or down)"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 5
  datapoints_to_alarm = 3
  threshold           = var.queue_depth_threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  dimensions = {
    QueueName = each.value.queue_name
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

resource "aws_cloudwatch_metric_alarm" "queue_age" {
  for_each = var.queues

  alarm_name          = "${var.name_prefix}-${each.key}-oldest-message-age"
  alarm_description   = "Oldest message in ${each.value.queue_name} is older than ${var.queue_age_threshold_seconds}s"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateAgeOfOldestMessage"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 5
  datapoints_to_alarm = 3
  threshold           = var.queue_age_threshold_seconds
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  dimensions = {
    QueueName = each.value.queue_name
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

# Any message in any DLQ means an event exhausted its retries - investigate and redrive.
resource "aws_cloudwatch_metric_alarm" "dlq_not_empty" {
  for_each = local.all_dlqs

  alarm_name          = "${var.name_prefix}-${each.key}-dlq-not-empty"
  alarm_description   = "Dead-letter queue ${each.value} contains messages"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  dimensions = {
    QueueName = each.value
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

# =================================================================================================
# Lambda: partner-event-processor
# =================================================================================================
resource "aws_cloudwatch_metric_alarm" "lambda_errors" {
  alarm_name          = "${var.name_prefix}-lambda-errors"
  alarm_description   = "partner-event-processor reported invocation errors"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  dimensions = {
    FunctionName = var.lambda_function_name
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

resource "aws_cloudwatch_metric_alarm" "lambda_throttles" {
  alarm_name          = "${var.name_prefix}-lambda-throttles"
  alarm_description   = "partner-event-processor invocations were throttled"
  namespace           = "AWS/Lambda"
  metric_name         = "Throttles"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  dimensions = {
    FunctionName = var.lambda_function_name
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

resource "aws_cloudwatch_metric_alarm" "lambda_duration_p95" {
  alarm_name          = "${var.name_prefix}-lambda-duration-p95"
  alarm_description   = "partner-event-processor p95 duration above ${var.lambda_duration_p95_ms} ms (timeout is 15 s)"
  namespace           = "AWS/Lambda"
  metric_name         = "Duration"
  extended_statistic  = "p95"
  period              = 300
  evaluation_periods  = 3
  datapoints_to_alarm = 2
  threshold           = var.lambda_duration_p95_ms
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  dimensions = {
    FunctionName = var.lambda_function_name
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

# =================================================================================================
# Data stores: RDS and DynamoDB
# =================================================================================================
resource "aws_cloudwatch_metric_alarm" "rds_cpu" {
  alarm_name          = "${var.name_prefix}-rds-cpu"
  alarm_description   = "RDS CPUUtilization above ${var.rds_cpu_threshold}%"
  namespace           = "AWS/RDS"
  metric_name         = "CPUUtilization"
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  threshold           = var.rds_cpu_threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  dimensions = {
    DBInstanceIdentifier = var.rds_identifier
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

resource "aws_cloudwatch_metric_alarm" "rds_free_storage" {
  alarm_name          = "${var.name_prefix}-rds-free-storage"
  alarm_description   = "RDS FreeStorageSpace below ${var.rds_free_storage_bytes} bytes"
  namespace           = "AWS/RDS"
  metric_name         = "FreeStorageSpace"
  statistic           = "Minimum"
  period              = 300
  evaluation_periods  = 1
  threshold           = var.rds_free_storage_bytes
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "notBreaching"

  dimensions = {
    DBInstanceIdentifier = var.rds_identifier
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

resource "aws_cloudwatch_metric_alarm" "rds_connections" {
  alarm_name          = "${var.name_prefix}-rds-connections"
  alarm_description   = "RDS DatabaseConnections above ${var.rds_connections_threshold} (pool exhaustion / connection leak)"
  namespace           = "AWS/RDS"
  metric_name         = "DatabaseConnections"
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 2
  threshold           = var.rds_connections_threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  dimensions = {
    DBInstanceIdentifier = var.rds_identifier
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

# ThrottledRequests is emitted per table AND per operation -> metric math adds the operations up.
resource "aws_cloudwatch_metric_alarm" "dynamodb_throttled" {
  for_each = var.dynamodb_table_names

  alarm_name          = "${var.name_prefix}-dynamodb-${each.key}-throttled-requests"
  alarm_description   = "DynamoDB table ${each.value}: throttled requests (on-demand capacity limits reached)"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  evaluation_periods  = 1
  treat_missing_data  = "notBreaching"

  dynamic "metric_query" {
    for_each = toset(local.dynamodb_operations)

    content {
      id          = "op_${lower(metric_query.value)}"
      return_data = false

      metric {
        namespace   = "AWS/DynamoDB"
        metric_name = "ThrottledRequests"
        period      = 300
        stat        = "Sum"

        dimensions = {
          TableName = each.value
          Operation = metric_query.value
        }
      }
    }
  }

  metric_query {
    id          = "throttled"
    expression  = "SUM(METRICS())"
    label       = "ThrottledRequests (all operations)"
    return_data = true
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

# =================================================================================================
# Security & application signals (log metric filters, namespace HabitLoop, dimension Service)
# =================================================================================================

# Spike of failed logins / invalid tokens / rejected internal tokens across all services.
resource "aws_cloudwatch_metric_alarm" "auth_failures" {
  alarm_name          = "${var.name_prefix}-auth-failures-spike"
  alarm_description   = "Authentication issues: at least ${var.auth_failure_threshold} login / token / internal-token failures in 5 minutes (possible credential stuffing or misconfiguration)"
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = var.auth_failure_threshold
  evaluation_periods  = 1
  treat_missing_data  = "notBreaching"

  dynamic "metric_query" {
    for_each = toset(keys(var.services))

    content {
      id          = "m_${replace(metric_query.value, "-", "_")}"
      return_data = false

      metric {
        namespace   = "HabitLoop"
        metric_name = "AuthFailures"
        period      = 300
        stat        = "Sum"

        dimensions = {
          Service = metric_query.value
        }
      }
    }
  }

  metric_query {
    id          = "total"
    expression  = "SUM(METRICS())"
    label       = "AuthFailures (all services)"
    return_data = true
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

# Any queue message that a consumer failed to process (it will be retried and, after 5 attempts, dead-lettered).
resource "aws_cloudwatch_metric_alarm" "event_processing_failures" {
  alarm_name          = "${var.name_prefix}-event-processing-failures"
  alarm_description   = "A queue consumer logged event.processing_failed"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  evaluation_periods  = 1
  treat_missing_data  = "notBreaching"

  dynamic "metric_query" {
    for_each = toset(var.consumer_services)

    content {
      id          = "m_${replace(metric_query.value, "-", "_")}"
      return_data = false

      metric {
        namespace   = "HabitLoop"
        metric_name = "EventProcessingFailures"
        period      = 300
        stat        = "Sum"

        dimensions = {
          Service = metric_query.value
        }
      }
    }
  }

  metric_query {
    id          = "total"
    expression  = "SUM(METRICS())"
    label       = "EventProcessingFailures (all consumers)"
    return_data = true
  }

  alarm_actions = local.actions
  ok_actions    = local.actions
  tags          = var.tags
}

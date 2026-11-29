# =================================================================================================
# One CloudWatch dashboard for the whole platform. Sections (top to bottom):
#   API | ECS | Messaging | Data | Security & application | recent errors (Logs Insights)
# The grid is 24 columns wide; y positions are fixed so the sections never overlap.
# =================================================================================================

locals {
  service_names = sort(keys(var.services))
  queue_names   = [for k in sort(keys(var.queues)) : var.queues[k].queue_name]
  dlq_names     = [for k in sort(keys(local.all_dlqs)) : local.all_dlqs[k]]
  table_names   = [for k in sort(keys(var.dynamodb_table_names)) : var.dynamodb_table_names[k]]
  log_groups    = [for s in local.service_names : var.services[s].log_group_name]

  # Shared defaults of every metric widget.
  widget_base = {
    view    = "timeSeries"
    stacked = false
    region  = local.region
    period  = 300
  }

  # A full-width section title.
  headers = {
    api       = "## API (CloudFront + Application Load Balancer)"
    ecs       = "## Compute (ECS Fargate)"
    messaging = "## Messaging (EventBridge, SQS, Lambda)"
    data      = "## Data (RDS PostgreSQL, DynamoDB)"
    security  = "## Security and application signals (log metric filters)"
    logs      = "## Recent errors (Logs Insights)"
  }

  # Convenience: SEARCH() over the custom HabitLoop metrics, one line per service.
  habitloop_search = {
    for m in ["AuthFailures", "WebhookSignatureFailures", "EventProcessingFailures", "EventPublishFailures", "ServiceErrors", "UpstreamErrors"] :
    m => { expression = "SEARCH('{HabitLoop,Service} MetricName=\"${m}\"', 'Sum', 300)", label = "", id = "s_${lower(m)}" }
  }

  dashboard_widgets = concat(
    # ------------------------------------------------------------------------------------------------ API
    [
      { type = "text", x = 0, y = 0, width = 24, height = 1, properties = { markdown = local.headers.api } },
      {
        type = "metric", x = 0, y = 1, width = 6, height = 6
        properties = merge(local.widget_base, {
          title = "Requests and errors"
          stat  = "Sum"
          metrics = [
            ["AWS/ApplicationELB", "RequestCount", "LoadBalancer", var.alb_arn_suffix, { label = "Requests" }],
            ["AWS/ApplicationELB", "HTTPCode_Target_4XX_Count", "LoadBalancer", var.alb_arn_suffix, { label = "Target 4XX" }],
            ["AWS/ApplicationELB", "HTTPCode_Target_5XX_Count", "LoadBalancer", var.alb_arn_suffix, { label = "Target 5XX" }],
            ["AWS/ApplicationELB", "HTTPCode_ELB_5XX_Count", "LoadBalancer", var.alb_arn_suffix, { label = "ALB 5XX" }],
          ]
        })
      },
      {
        type = "metric", x = 6, y = 1, width = 6, height = 6
        properties = merge(local.widget_base, {
          title  = "Latency (TargetResponseTime, seconds)"
          period = 60
          metrics = [
            ["AWS/ApplicationELB", "TargetResponseTime", "LoadBalancer", var.alb_arn_suffix, { stat = "p50", label = "p50" }],
            ["AWS/ApplicationELB", "TargetResponseTime", "LoadBalancer", var.alb_arn_suffix, { stat = "p95", label = "p95" }],
            ["AWS/ApplicationELB", "TargetResponseTime", "LoadBalancer", var.alb_arn_suffix, { stat = "p99", label = "p99" }],
          ]
        })
      },
      {
        type = "metric", x = 12, y = 1, width = 6, height = 6
        properties = merge(local.widget_base, {
          title  = "Unhealthy targets per service"
          stat   = "Maximum"
          period = 60
          metrics = [
            for s in local.service_names :
            ["AWS/ApplicationELB", "UnHealthyHostCount", "LoadBalancer", var.alb_arn_suffix, "TargetGroup", var.services[s].target_group_arn_suffix, { label = s }]
          ]
        })
      },
      {
        type = "metric", x = 18, y = 1, width = 6, height = 6
        properties = merge(local.widget_base, {
          title  = "CloudFront edge (us-east-1 metrics)"
          region = "us-east-1"
          stat   = "Sum"
          metrics = [
            ["AWS/CloudFront", "Requests", "DistributionId", var.cloudfront_distribution_id, "Region", "Global", { label = "Requests" }],
            ["AWS/CloudFront", "5xxErrorRate", "DistributionId", var.cloudfront_distribution_id, "Region", "Global", { label = "5xx error rate %", stat = "Average", yAxis = "right" }],
            ["AWS/CloudFront", "4xxErrorRate", "DistributionId", var.cloudfront_distribution_id, "Region", "Global", { label = "4xx error rate %", stat = "Average", yAxis = "right" }],
          ]
        })
      },
    ],
    # ------------------------------------------------------------------------------------------------ ECS
    [
      { type = "text", x = 0, y = 7, width = 24, height = 1, properties = { markdown = local.headers.ecs } },
      {
        type = "metric", x = 0, y = 8, width = 8, height = 6
        properties = merge(local.widget_base, {
          title = "CPU utilisation per service (%)"
          stat  = "Average"
          metrics = [
            for s in local.service_names :
            ["AWS/ECS", "CPUUtilization", "ClusterName", var.cluster_name, "ServiceName", s, { label = s }]
          ]
        })
      },
      {
        type = "metric", x = 8, y = 8, width = 8, height = 6
        properties = merge(local.widget_base, {
          title = "Memory utilisation per service (%)"
          stat  = "Average"
          metrics = [
            for s in local.service_names :
            ["AWS/ECS", "MemoryUtilization", "ClusterName", var.cluster_name, "ServiceName", s, { label = s }]
          ]
        })
      },
      {
        type = "metric", x = 16, y = 8, width = 8, height = 6
        properties = merge(local.widget_base, {
          title  = "Running tasks per service (Container Insights)"
          stat   = "Average"
          period = 60
          metrics = [
            for s in local.service_names :
            ["ECS/ContainerInsights", "RunningTaskCount", "ClusterName", var.cluster_name, "ServiceName", s, { label = s }]
          ]
        })
      },
    ],
    # ------------------------------------------------------------------------------------------ Messaging
    [
      { type = "text", x = 0, y = 14, width = 24, height = 1, properties = { markdown = local.headers.messaging } },
      {
        type = "metric", x = 0, y = 15, width = 8, height = 6
        properties = merge(local.widget_base, {
          title  = "Queue depth (visible messages)"
          stat   = "Maximum"
          period = 60
          metrics = [
            for q in local.queue_names :
            ["AWS/SQS", "ApproximateNumberOfMessagesVisible", "QueueName", q, { label = q }]
          ]
        })
      },
      {
        type = "metric", x = 8, y = 15, width = 8, height = 6
        properties = merge(local.widget_base, {
          title  = "Dead-letter queues (visible messages)"
          stat   = "Maximum"
          period = 60
          metrics = [
            for q in local.dlq_names :
            ["AWS/SQS", "ApproximateNumberOfMessagesVisible", "QueueName", q, { label = q }]
          ]
        })
      },
      {
        type = "metric", x = 16, y = 15, width = 8, height = 6
        properties = merge(local.widget_base, {
          title = "EventBridge rule invocations / failures"
          # Rule metrics are listed by rule; both dimension layouts are searched so the widget works
          # for rules on the custom bus regardless of how CloudWatch keys them.
          metrics = [
            [{ expression = "SEARCH('{AWS/Events,RuleName} MetricName=\"Invocations\"', 'Sum', 300)", label = "", id = "ev1" }],
            [{ expression = "SEARCH('{AWS/Events,EventBusName,RuleName} MetricName=\"Invocations\"', 'Sum', 300)", label = "", id = "ev2" }],
            [{ expression = "SEARCH('{AWS/Events,RuleName} MetricName=\"FailedInvocations\"', 'Sum', 300)", label = "", id = "ev3" }],
            [{ expression = "SEARCH('{AWS/Events,EventBusName,RuleName} MetricName=\"FailedInvocations\"', 'Sum', 300)", label = "", id = "ev4" }],
          ]
        })
      },
      {
        type = "metric", x = 0, y = 21, width = 8, height = 6
        properties = merge(local.widget_base, {
          title = "Lambda partner-event-processor: invocations / errors / throttles"
          stat  = "Sum"
          metrics = [
            ["AWS/Lambda", "Invocations", "FunctionName", var.lambda_function_name, { label = "Invocations" }],
            ["AWS/Lambda", "Errors", "FunctionName", var.lambda_function_name, { label = "Errors" }],
            ["AWS/Lambda", "Throttles", "FunctionName", var.lambda_function_name, { label = "Throttles" }],
          ]
        })
      },
      {
        type = "metric", x = 8, y = 21, width = 8, height = 6
        properties = merge(local.widget_base, {
          title = "Lambda duration (ms)"
          metrics = [
            ["AWS/Lambda", "Duration", "FunctionName", var.lambda_function_name, { stat = "p50", label = "p50" }],
            ["AWS/Lambda", "Duration", "FunctionName", var.lambda_function_name, { stat = "p95", label = "p95" }],
            ["AWS/Lambda", "Duration", "FunctionName", var.lambda_function_name, { stat = "Maximum", label = "max" }],
          ]
        })
      },
      {
        type = "metric", x = 16, y = 21, width = 8, height = 6
        properties = merge(local.widget_base, {
          title  = "Age of the oldest queued message (s)"
          stat   = "Maximum"
          period = 60
          metrics = [
            for q in local.queue_names :
            ["AWS/SQS", "ApproximateAgeOfOldestMessage", "QueueName", q, { label = q }]
          ]
        })
      },
    ],
    # ---------------------------------------------------------------------------------------------- Data
    [
      { type = "text", x = 0, y = 27, width = 24, height = 1, properties = { markdown = local.headers.data } },
      {
        type = "metric", x = 0, y = 28, width = 6, height = 6
        properties = merge(local.widget_base, {
          title = "RDS CPU (%) and connections"
          metrics = [
            ["AWS/RDS", "CPUUtilization", "DBInstanceIdentifier", var.rds_identifier, { stat = "Average", label = "CPU %" }],
            ["AWS/RDS", "DatabaseConnections", "DBInstanceIdentifier", var.rds_identifier, { stat = "Maximum", label = "Connections", yAxis = "right" }],
          ]
        })
      },
      {
        type = "metric", x = 6, y = 28, width = 6, height = 6
        properties = merge(local.widget_base, {
          title = "RDS free storage and memory (bytes)"
          metrics = [
            ["AWS/RDS", "FreeStorageSpace", "DBInstanceIdentifier", var.rds_identifier, { stat = "Minimum", label = "Free storage" }],
            ["AWS/RDS", "FreeableMemory", "DBInstanceIdentifier", var.rds_identifier, { stat = "Minimum", label = "Freeable memory" }],
          ]
        })
      },
      {
        type = "metric", x = 12, y = 28, width = 6, height = 6
        properties = merge(local.widget_base, {
          title = "DynamoDB consumed capacity (RCU / WCU)"
          stat  = "Sum"
          metrics = flatten([
            for t in local.table_names : [
              ["AWS/DynamoDB", "ConsumedReadCapacityUnits", "TableName", t, { label = "${t} RCU" }],
              ["AWS/DynamoDB", "ConsumedWriteCapacityUnits", "TableName", t, { label = "${t} WCU" }],
            ]
          ])
        })
      },
      {
        type = "metric", x = 18, y = 28, width = 6, height = 6
        properties = merge(local.widget_base, {
          title = "DynamoDB throttle events"
          stat  = "Sum"
          metrics = flatten([
            for t in local.table_names : [
              ["AWS/DynamoDB", "ReadThrottleEvents", "TableName", t, { label = "${t} read throttles" }],
              ["AWS/DynamoDB", "WriteThrottleEvents", "TableName", t, { label = "${t} write throttles" }],
            ]
          ])
        })
      },
    ],
    # ------------------------------------------------------------------------------ Security & application
    [
      { type = "text", x = 0, y = 34, width = 24, height = 1, properties = { markdown = local.headers.security } },
      {
        type = "metric", x = 0, y = 35, width = 6, height = 6
        properties = merge(local.widget_base, {
          title   = "AuthFailures (login / token / refresh / internal token)"
          stacked = true
          metrics = [[local.habitloop_search["AuthFailures"]]]
        })
      },
      {
        type = "metric", x = 6, y = 35, width = 6, height = 6
        properties = merge(local.widget_base, {
          title   = "WebhookSignatureFailures"
          stacked = true
          metrics = [[local.habitloop_search["WebhookSignatureFailures"]]]
        })
      },
      {
        type = "metric", x = 12, y = 35, width = 6, height = 6
        properties = merge(local.widget_base, {
          title = "EventProcessingFailures / EventPublishFailures"
          metrics = [
            [local.habitloop_search["EventProcessingFailures"]],
            [local.habitloop_search["EventPublishFailures"]],
          ]
        })
      },
      {
        type = "metric", x = 18, y = 35, width = 6, height = 6
        properties = merge(local.widget_base, {
          title = "ServiceErrors (level=error) / UpstreamErrors"
          metrics = [
            [local.habitloop_search["ServiceErrors"]],
            [local.habitloop_search["UpstreamErrors"]],
          ]
        })
      },
    ],
    # ---------------------------------------------------------------------------------------------- Logs
    [
      { type = "text", x = 0, y = 41, width = 24, height = 1, properties = { markdown = local.headers.logs } },
      {
        type = "log", x = 0, y = 42, width = 24, height = 8
        properties = {
          title  = "Latest errors of all services"
          region = local.region
          view   = "table"
          query = join(" | ", concat(
            [for lg in local.log_groups : "SOURCE '${lg}'"],
            [
              "fields @timestamp, service, event, msg, requestId",
              "filter level = \"error\"",
              "sort @timestamp desc",
              "limit 50",
            ],
          ))
        }
      },
    ],
  )
}

resource "aws_cloudwatch_dashboard" "this" {
  dashboard_name = "${var.name_prefix}-overview"
  dashboard_body = jsonencode({ widgets = local.dashboard_widgets })
}

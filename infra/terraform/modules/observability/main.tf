# =================================================================================================
# Observability module - Amazon CloudWatch (alarms, dashboard) + Amazon SNS
#
#   main.tf       SNS alarm topic, "ECS task stopped" event rule (service restarts)
#   alarms.tf     every CloudWatch alarm (latency, API failures, auth, queue depth, DLQ, Lambda, RDS, ...)
#   dashboard.tf  the single overview dashboard
#
# Log based metrics (namespace HabitLoop, dimension Service) are created next to each service's log
# group by the ecs-service module; this module only consumes them.
# =================================================================================================

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  region      = data.aws_region.current.region
  alarm_topic = aws_sns_topic.alarms.arn
}

# -------------------------------------------------------------------------------------------------
# SNS topic that every alarm notifies
# -------------------------------------------------------------------------------------------------
# The topic is not encrypted with the AWS-managed key on purpose: CloudWatch alarms and EventBridge can
# only publish to topics whose KMS key policy allows them, which the AWS-managed key cannot do.
resource "aws_sns_topic" "alarms" {
  name         = "${var.name_prefix}-alarms"
  display_name = "HabitLoop alarms"

  tags = var.tags
}

resource "aws_sns_topic_subscription" "email" {
  count = var.alarm_email == "" ? 0 : 1

  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

data "aws_iam_policy_document" "alarm_topic" {
  statement {
    sid       = "AllowCloudWatchAlarms"
    effect    = "Allow"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alarms.arn]

    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }

  statement {
    sid       = "AllowTaskStoppedRule"
    effect    = "Allow"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alarms.arn]

    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }

    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = [aws_cloudwatch_event_rule.ecs_task_stopped.arn]
    }
  }
}

resource "aws_sns_topic_policy" "alarms" {
  arn    = aws_sns_topic.alarms.arn
  policy = data.aws_iam_policy_document.alarm_topic.json
}

# -------------------------------------------------------------------------------------------------
# Service restarts: every ECS task of a *service* of this cluster that reaches STOPPED (crash, failed
# health check, OOM kill, deployment replacement) is pushed to SNS with the stop reason.
# The rule lives on the DEFAULT event bus because AWS emits ECS events there.
# One-off tasks (db-bootstrap, group "family:...") are excluded by the "service:" prefix filter.
# -------------------------------------------------------------------------------------------------
resource "aws_cloudwatch_event_rule" "ecs_task_stopped" {
  name        = "${var.name_prefix}-ecs-task-stopped"
  description = "ECS service task stopped (restart / crash / failed deployment)"

  event_pattern = jsonencode({
    source        = ["aws.ecs"]
    "detail-type" = ["ECS Task State Change"]
    detail = {
      clusterArn = [var.cluster_arn]
      lastStatus = ["STOPPED"]
      group      = [{ prefix = "service:" }]
    }
  })

  tags = var.tags
}

resource "aws_cloudwatch_event_target" "ecs_task_stopped" {
  rule      = aws_cloudwatch_event_rule.ecs_task_stopped.name
  target_id = "sns-alarms"
  arn       = aws_sns_topic.alarms.arn

  input_transformer {
    input_paths = {
      group  = "$.detail.group"
      reason = "$.detail.stoppedReason"
      code   = "$.detail.stopCode"
      task   = "$.detail.taskArn"
      time   = "$.time"
    }
    input_template = "\"ECS task stopped (<group>) at <time>. stopCode=<code>, reason=<reason>, task=<task>\""
  }

  depends_on = [aws_sns_topic_policy.alarms]
}

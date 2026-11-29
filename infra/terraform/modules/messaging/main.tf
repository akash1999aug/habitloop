# =================================================================================================
# Messaging module - Amazon EventBridge (custom bus) + Amazon SQS (queues + DLQs)
#
# The routing table is NOT written by hand here: it is generated from infra/events/rules.json, the
# same file that drives the local EventBridge emulator (tools/eventbridge-local). Local development
# and AWS can therefore never drift apart.
#
#   rules.json  --jsondecode-->  rules        => aws_cloudwatch_event_rule
#                                targets      => aws_cloudwatch_event_target (sqs | lambda | cloudwatch-logs)
#                                sqs targets  => aws_sqs_queue (+ DLQ, redrive, queue policy)
# =================================================================================================

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  config = jsondecode(file(var.rules_file))

  # rule name => attributes we need (kept homogeneous so for_each is happy with the type).
  rules = {
    for r in local.config.rules : r.name => {
      description = try(r.description, "")
      pattern     = jsonencode(r.eventPattern)
    }
  }

  # "<rule>/<target id>" => flattened target. Target ids repeat across rules (unique per rule only),
  # hence the composite key.
  targets = merge([
    for r in local.config.rules : {
      for t in r.targets : "${r.name}/${t.id}" => {
        rule      = r.name
        id        = t.id
        type      = t.type
        queue     = try(t.queue, null)
        function  = try(t.function, null)
        log_group = try(t.logGroup, null)
      }
    }
  ]...)

  # Consumer queues = every queue that is referenced by an sqs target.
  queue_names     = toset([for t in local.targets : t.queue if t.type == "sqs"])
  log_group_names = toset([for t in local.targets : t.log_group if t.type == "cloudwatch-logs"])
  lambda_targets  = { for k, t in local.targets : k => t if t.type == "lambda" }

  # Logical name ("activity-service-queue") => full AWS name ("habitloop-dev-activity-service-queue").
  queue_full_names = { for q in local.queue_names : q => "${var.name_prefix}-${q}" }
  dlq_full_names   = { for q in local.queue_names : q => "${var.name_prefix}-${trimsuffix(q, "-queue")}-dlq" }
}

# -------------------------------------------------------------------------------------------------
# Custom event bus + archive (replay)
# -------------------------------------------------------------------------------------------------
resource "aws_cloudwatch_event_bus" "this" {
  name        = var.event_bus_name
  description = "HabitLoop integration events (source habitloop.*)"

  tags = var.tags
}

# Every event on the bus is archived so it can be replayed after an incident / consumer bug.
resource "aws_cloudwatch_event_archive" "this" {
  name             = "${var.event_bus_name}-archive"
  description      = "All HabitLoop events, replayable from the EventBridge console"
  event_source_arn = aws_cloudwatch_event_bus.this.arn
  retention_days   = var.archive_retention_days
}

# -------------------------------------------------------------------------------------------------
# SQS: one consumer queue per service + dead-letter queue (maxReceiveCount 5, visibility 60 s)
# -------------------------------------------------------------------------------------------------
resource "aws_sqs_queue" "dlq" {
  for_each = local.dlq_full_names

  name                      = each.value
  message_retention_seconds = var.dlq_retention_seconds # 14 days: time to investigate and redrive
  sqs_managed_sse_enabled   = true                      # SSE-SQS (EventBridge cannot write to queues using the AWS-managed KMS key)

  tags = merge(var.tags, { Name = each.value })
}

resource "aws_sqs_queue" "this" {
  for_each = local.queue_full_names

  name                       = each.value
  visibility_timeout_seconds = var.visibility_timeout_seconds
  message_retention_seconds  = var.queue_retention_seconds
  receive_wait_time_seconds  = 20 # long polling by default
  sqs_managed_sse_enabled    = true

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq[each.key].arn
    maxReceiveCount     = var.max_receive_count
  })

  tags = merge(var.tags, { Name = each.value })
}

# Only the matching main queue may use a DLQ as its dead-letter target.
resource "aws_sqs_queue_redrive_allow_policy" "dlq" {
  for_each = local.queue_full_names

  queue_url = aws_sqs_queue.dlq[each.key].id

  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.this[each.key].arn]
  })
}

# Stand-alone DLQs (e.g. the Lambda on-failure destination).
resource "aws_sqs_queue" "standalone_dlq" {
  for_each = toset(var.standalone_dlq_names)

  name                      = "${var.name_prefix}-${each.key}"
  message_retention_seconds = var.dlq_retention_seconds
  sqs_managed_sse_enabled   = true

  tags = merge(var.tags, { Name = "${var.name_prefix}-${each.key}" })
}

# -------------------------------------------------------------------------------------------------
# Rules + targets generated from rules.json
# -------------------------------------------------------------------------------------------------
resource "aws_cloudwatch_event_rule" "this" {
  for_each = local.rules

  name           = each.key
  description    = each.value.description
  event_bus_name = aws_cloudwatch_event_bus.this.name
  event_pattern  = each.value.pattern
  state          = "ENABLED"

  tags = var.tags
}

resource "aws_cloudwatch_event_target" "this" {
  for_each = local.targets

  rule           = aws_cloudwatch_event_rule.this[each.value.rule].name
  event_bus_name = aws_cloudwatch_event_bus.this.name
  target_id      = each.value.id

  arn = (
    each.value.type == "sqs" ? aws_sqs_queue.this[each.value.queue].arn :
    each.value.type == "lambda" ? var.lambda_function_arns[each.value.function] :
    aws_cloudwatch_log_group.events[each.value.log_group].arn
  )

  depends_on = [
    aws_sqs_queue_policy.this,
    aws_lambda_permission.events,
    aws_cloudwatch_log_resource_policy.events,
  ]
}

# -------------------------------------------------------------------------------------------------
# Permissions that let EventBridge deliver to each target type
# -------------------------------------------------------------------------------------------------

# SQS: events.amazonaws.com may SendMessage, but only on behalf of the rules that target this queue.
data "aws_iam_policy_document" "queue" {
  for_each = local.queue_full_names

  statement {
    sid       = "AllowEventBridgeRules"
    effect    = "Allow"
    actions   = ["sqs:SendMessage"]
    resources = [aws_sqs_queue.this[each.key].arn]

    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }

    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = distinct([for t in local.targets : aws_cloudwatch_event_rule.this[t.rule].arn if t.queue == each.key])
    }
  }
}

resource "aws_sqs_queue_policy" "this" {
  for_each = local.queue_full_names

  queue_url = aws_sqs_queue.this[each.key].id
  policy    = data.aws_iam_policy_document.queue[each.key].json
}

# Lambda: one invoke permission per rule -> function pair.
resource "aws_lambda_permission" "events" {
  for_each = local.lambda_targets

  statement_id  = "AllowEventBridge-${each.value.rule}"
  action        = "lambda:InvokeFunction"
  function_name = var.lambda_function_arns[each.value.function]
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.this[each.value.rule].arn
}

# CloudWatch Logs: audit trail of every HabitLoop event (AWS only). EventBridge needs a *resource
# policy* on the log group (log groups have no other way to trust a service principal).
resource "aws_cloudwatch_log_group" "events" {
  for_each = local.log_group_names

  name              = each.key
  retention_in_days = var.log_retention_days

  tags = var.tags
}

data "aws_iam_policy_document" "events_logs" {
  statement {
    sid    = "AllowEventBridgeToWriteLogs"
    effect = "Allow"
    actions = [
      "logs:CreateLogStream",
      "logs:PutLogEvents",
    ]
    resources = ["arn:aws:logs:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:log-group:/aws/events/*:*"]

    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com", "delivery.logs.amazonaws.com"]
    }
  }
}

resource "aws_cloudwatch_log_resource_policy" "events" {
  policy_name     = "${var.name_prefix}-eventbridge-to-cloudwatch-logs"
  policy_document = data.aws_iam_policy_document.events_logs.json
}

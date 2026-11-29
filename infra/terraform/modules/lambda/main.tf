# =================================================================================================
# Lambda module - partner-event-processor (container image from ECR)
#
# Flow: integration-service webhook -> EventBridge "PartnerEventReceived" -> THIS function
#       -> validates + normalises the provider payload -> EventBridge "PartnerEventNormalized" /
#       "PartnerEventRejected" -> SQS (activity-service, integration-service).
#
# EventBridge invokes the function ASYNCHRONOUSLY, so Lambda itself retries failed invocations
# (maximum_retry_attempts = 2) and finally sends the event to the on-failure destination, the SQS
# queue partner-event-processor-dlq, where it waits 14 days for inspection / redrive.
# =================================================================================================

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  function_name = var.function_name
  log_group_arn = "arn:aws:logs:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:log-group:/aws/lambda/${local.function_name}"
}

# Log group is created explicitly so retention is managed (and the group is destroyed with the function).
resource "aws_cloudwatch_log_group" "this" {
  name              = "/aws/lambda/${local.function_name}"
  retention_in_days = var.log_retention_days

  tags = var.tags
}

# -------------------------------------------------------------------------------------------------
# Execution role - least privilege: write its own logs, publish to ONE bus, send to ONE queue, X-Ray.
# -------------------------------------------------------------------------------------------------
data "aws_iam_policy_document" "assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

data "aws_iam_policy_document" "permissions" {
  statement {
    sid       = "WriteOwnLogs"
    effect    = "Allow"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${local.log_group_arn}:*"]
  }

  statement {
    sid       = "PublishNormalisedEvents"
    effect    = "Allow"
    actions   = ["events:PutEvents"]
    resources = [var.event_bus_arn]
  }

  statement {
    sid       = "OnFailureDestination"
    effect    = "Allow"
    actions   = ["sqs:SendMessage"]
    resources = [var.dlq_arn]
  }

  # X-Ray's PutTraceSegments / PutTelemetryRecords do not support resource-level permissions.
  statement {
    sid       = "XRayTracing"
    effect    = "Allow"
    actions   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
    resources = ["*"]
  }
}

resource "aws_iam_role" "this" {
  name               = "${local.function_name}-role"
  assume_role_policy = data.aws_iam_policy_document.assume.json

  tags = var.tags
}

resource "aws_iam_role_policy" "this" {
  name   = "least-privilege"
  role   = aws_iam_role.this.id
  policy = data.aws_iam_policy_document.permissions.json
}

# -------------------------------------------------------------------------------------------------
# Function
# -------------------------------------------------------------------------------------------------
resource "aws_lambda_function" "this" {
  function_name = local.function_name
  description   = "Validates and normalises partner/wearable events (HabitLoop)"
  role          = aws_iam_role.this.arn

  package_type  = "Image"
  image_uri     = var.image_uri
  architectures = [var.architecture]

  memory_size                    = var.memory_size
  timeout                        = var.timeout
  reserved_concurrent_executions = var.reserved_concurrency

  # Active tracing: every invocation produces an X-Ray trace (EventBridge -> Lambda -> PutEvents).
  tracing_config {
    mode = "Active"
  }

  environment {
    variables = merge(
      {
        EVENT_BUS_NAME    = var.event_bus_name
        PROCESSOR_VERSION = var.processor_version
      },
      var.extra_environment,
    )
  }

  logging_config {
    log_format = "JSON"
    log_group  = aws_cloudwatch_log_group.this.name
  }

  tags = var.tags

  depends_on = [
    aws_iam_role_policy.this,
    aws_cloudwatch_log_group.this,
  ]
}

# Async invocation settings: 2 retries, then the on-failure destination.
resource "aws_lambda_function_event_invoke_config" "this" {
  function_name = aws_lambda_function.this.function_name

  maximum_retry_attempts       = 2
  maximum_event_age_in_seconds = var.maximum_event_age_seconds

  destination_config {
    on_failure {
      destination = var.dlq_arn
    }
  }

  # The role must be allowed to send to the DLQ before Lambda validates the destination.
  depends_on = [aws_iam_role_policy.this]
}

# =================================================================================================
# db-bootstrap module - one-off ECS Fargate task that creates the database-per-service layout on RDS
#
# RDS lives in isolated subnets with no public endpoint, so nobody can run psql from a laptop. The
# task runs INSIDE the VPC (app subnets, shared app security group = allowed client of rds-sg),
# connects as the RDS master user (password injected from the RDS-managed secret) and executes the
# very same script docker compose uses locally (infra/local/postgres/init-databases.sh):
#   one login role + one database per service, roles NOSUPERUSER NOBYPASSRLS so Row-Level Security
#   policies are always enforced. A small prelude (prelude.sh) adds the RDS-specific role grants.
#
# The task definition is only registered by Terraform; it is started on demand with the
# `aws ecs run-task` command exposed as the db_bootstrap_run_task_command output (also run by
# infra/scripts/deploy.sh). The script is idempotent: re-running it re-applies the passwords.
# =================================================================================================

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  region = data.aws_region.current.region

  # prelude (RDS role grants) + the unchanged local init script, executed by one `sh -c`.
  script = "${file("${path.module}/prelude.sh")}\n${file(var.init_script_path)}"

  secret_arns = concat([var.master_secret_arn], values(var.db_secret_arns))
}

resource "aws_cloudwatch_log_group" "this" {
  name              = "/ecs/${var.project}/db-bootstrap"
  retention_in_days = var.log_retention_days

  tags = var.tags
}

# Execution role: pull nothing from private ECR (public image), write its logs, read exactly the
# five secrets it needs. There is no task role - the container calls no AWS API.
data "aws_iam_policy_document" "assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

data "aws_iam_policy_document" "execution" {
  statement {
    sid       = "WriteOwnLogs"
    effect    = "Allow"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.this.arn}:*"]
  }

  statement {
    sid       = "ReadBootstrapSecrets"
    effect    = "Allow"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = local.secret_arns
  }
}

resource "aws_iam_role" "execution" {
  name               = "${var.name_prefix}-db-bootstrap-exec"
  assume_role_policy = data.aws_iam_policy_document.assume.json

  tags = var.tags
}

resource "aws_iam_role_policy" "execution" {
  name   = "least-privilege-execution"
  role   = aws_iam_role.execution.id
  policy = data.aws_iam_policy_document.execution.json
}

resource "aws_ecs_task_definition" "this" {
  family                   = "${var.name_prefix}-db-bootstrap"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = "256"
  memory                   = "512"
  execution_role_arn       = aws_iam_role.execution.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "db-bootstrap"
      image     = var.image
      essential = true

      # The postgres image would normally start a server; run the script instead.
      entryPoint = ["sh", "-c"]
      command    = [local.script]

      environment = [
        { name = "PGHOST", value = var.rds_address },
        { name = "PGPORT", value = tostring(var.rds_port) },
        { name = "PGSSLMODE", value = "require" }, # rds.force_ssl=1 rejects plain-text connections
        { name = "PGCONNECT_TIMEOUT", value = "15" },
        { name = "POSTGRES_USER", value = var.master_username },
      ]

      secrets = [
        { name = "PGPASSWORD", valueFrom = "${var.master_secret_arn}:password::" },
        { name = "USER_DB_PASSWORD", valueFrom = "${var.db_secret_arns["user"]}:password::" },
        { name = "ACTIVITY_DB_PASSWORD", valueFrom = "${var.db_secret_arns["activity"]}:password::" },
        { name = "CHALLENGE_DB_PASSWORD", valueFrom = "${var.db_secret_arns["challenge"]}:password::" },
        { name = "INTEGRATION_DB_PASSWORD", valueFrom = "${var.db_secret_arns["integration"]}:password::" },
      ]

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          "awslogs-group"         = aws_cloudwatch_log_group.this.name
          "awslogs-region"        = local.region
          "awslogs-stream-prefix" = "db-bootstrap"
        }
      }
    }
  ])

  tags = var.tags

  depends_on = [aws_iam_role_policy.execution]
}

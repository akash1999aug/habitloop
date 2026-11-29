# =================================================================================================
# Data module
#
#   Amazon RDS for PostgreSQL : transactional data of user / activity / challenge / integration
#                               services (database-per-service on ONE instance, see db-bootstrap).
#   Amazon DynamoDB           : event-driven / high-throughput workloads - the analytics aggregates and
#                               the recommendations (single-table design: PK + SK strings, TTL "ttl").
#
# The RDS instance lives in the isolated data subnets, is not publicly accessible, enforces TLS
# (rds.force_ssl) and encrypts storage. The master password is generated and stored by RDS itself in
# Secrets Manager (manage_master_user_password) - it never appears in Terraform state.
# =================================================================================================

locals {
  identifier   = "${var.name_prefix}-postgres"
  major_engine = split(".", var.engine_version)[0]
}

# -------------------------------------------------------------------------------------------------
# RDS PostgreSQL
# -------------------------------------------------------------------------------------------------
resource "aws_db_subnet_group" "this" {
  name        = "${local.identifier}-subnets"
  description = "HabitLoop data tier (isolated subnets, no internet route)"
  subnet_ids  = var.data_subnet_ids

  tags = merge(var.tags, { Name = "${local.identifier}-subnets" })
}

resource "aws_db_parameter_group" "this" {
  name_prefix = "${local.identifier}-"
  family      = "postgres${local.major_engine}"
  description = "HabitLoop PostgreSQL: TLS required, slow-query logging"

  # Reject any connection that does not use TLS (clients set DB_SSL=true / PGSSLMODE=require).
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }

  # Log every statement slower than N ms to the postgresql log (exported to CloudWatch Logs).
  parameter {
    name  = "log_min_duration_statement"
    value = tostring(var.log_min_duration_statement_ms)
  }

  parameter {
    name  = "log_lock_waits"
    value = "1"
  }

  tags = var.tags

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_db_instance" "this" {
  identifier     = local.identifier
  engine         = "postgres"
  engine_version = var.engine_version
  instance_class = var.instance_class

  # Storage: gp3, encrypted at rest (default aws/rds KMS key), storage autoscaling up to max_allocated_storage.
  storage_type          = "gp3"
  allocated_storage     = var.allocated_storage
  max_allocated_storage = var.max_allocated_storage
  storage_encrypted     = true

  # Master credentials are generated and rotated-capable in Secrets Manager by RDS.
  username                    = var.master_username
  manage_master_user_password = true

  # Networking: data subnets only, reachable solely through rds-sg (5432 from the ECS tasks).
  db_subnet_group_name   = aws_db_subnet_group.this.name
  vpc_security_group_ids = [var.rds_security_group_id]
  publicly_accessible    = false
  port                   = 5432
  multi_az               = var.multi_az

  parameter_group_name = aws_db_parameter_group.this.name

  # Backups & maintenance.
  backup_retention_period    = var.backup_retention_days
  backup_window              = "03:00-04:00"
  maintenance_window         = "sun:04:30-sun:05:30"
  copy_tags_to_snapshot      = true
  auto_minor_version_upgrade = true
  apply_immediately          = var.apply_immediately

  # Safety nets (override for production).
  deletion_protection       = var.deletion_protection
  skip_final_snapshot       = var.skip_final_snapshot
  final_snapshot_identifier = var.skip_final_snapshot ? null : "${local.identifier}-final-snapshot"

  # Observability.
  enabled_cloudwatch_logs_exports = ["postgresql", "upgrade"]
  performance_insights_enabled    = var.performance_insights_enabled
  monitoring_interval             = 0 # set a value + monitoring_role_arn to enable Enhanced Monitoring

  tags = merge(var.tags, { Name = local.identifier })
}

# -------------------------------------------------------------------------------------------------
# DynamoDB tables (on-demand capacity: no capacity planning, scales to zero cost when idle)
# -------------------------------------------------------------------------------------------------
resource "aws_dynamodb_table" "this" {
  for_each = var.dynamodb_tables

  name         = each.value
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "PK"
  range_key    = "SK"

  attribute {
    name = "PK"
    type = "S"
  }

  attribute {
    name = "SK"
    type = "S"
  }

  # Items such as processed-event markers carry an epoch-seconds `ttl` attribute and expire automatically.
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }

  # Server-side encryption with the AWS managed key (aws/dynamodb).
  server_side_encryption {
    enabled = true
  }

  deletion_protection_enabled = var.dynamodb_deletion_protection

  tags = merge(var.tags, { Name = each.value })
}

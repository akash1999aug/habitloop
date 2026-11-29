# =================================================================================================
# Security module - stateful, instance-level firewalls (security groups)
#
#   internet -> CloudFront -> [alb-sg] -> [app-sg: ECS tasks] -> [rds-sg: PostgreSQL]
#                                                  \-> [endpoints-sg: interface VPC endpoints]
#
# Each hop only accepts traffic from the previous hop's security group (not from CIDR ranges), so
# nothing but CloudFront can ever reach the ALB and nothing but the ECS tasks can reach the database.
# The subnet-level NACLs in the `network` module are the second, stateless layer.
# =================================================================================================

# AWS-managed prefix list that contains the IP ranges CloudFront uses to contact origins.
data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

locals {
  service_ports     = toset([for p in var.service_ports : tostring(p)])
  alb_ingress_ports = toset([for p in var.alb_ingress_ports : tostring(p)])
  app_subnet_cidrs  = { for i, cidr in var.app_subnet_cidrs : tostring(i) => cidr }
}

# -------------------------------------------------------------------------------------------------
# ALB security group
# -------------------------------------------------------------------------------------------------
resource "aws_security_group" "alb" {
  name        = "${var.name_prefix}-alb-sg"
  description = "Public ALB: only CloudFront origin-facing IPs may connect"
  vpc_id      = var.vpc_id

  tags = merge(var.tags, { Name = "${var.name_prefix}-alb-sg" })
}

# NOTE (quota): the CloudFront prefix list counts as ~55 entries towards the default quota of 60 rules
# per security group, so by default only ONE port is opened here (80 without a certificate, 443 with
# one - see var.alb_ingress_ports in the root module). Request a quota increase to open both.
resource "aws_vpc_security_group_ingress_rule" "alb_from_cloudfront" {
  for_each = local.alb_ingress_ports

  security_group_id = aws_security_group.alb.id
  description       = "CloudFront origin-facing prefix list -> ALB :${each.key}"
  prefix_list_id    = data.aws_ec2_managed_prefix_list.cloudfront.id
  ip_protocol       = "tcp"
  from_port         = tonumber(each.key)
  to_port           = tonumber(each.key)
}

# The ALB may only talk to the ECS tasks, and only on the service ports.
resource "aws_vpc_security_group_egress_rule" "alb_to_app" {
  for_each = local.service_ports

  security_group_id            = aws_security_group.alb.id
  description                  = "ALB -> ECS tasks :${each.key}"
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "tcp"
  from_port                    = tonumber(each.key)
  to_port                      = tonumber(each.key)
}

# -------------------------------------------------------------------------------------------------
# Shared application security group (all ECS tasks + the db-bootstrap task)
# -------------------------------------------------------------------------------------------------
resource "aws_security_group" "app" {
  name        = "${var.name_prefix}-app-sg"
  description = "ECS Fargate tasks: accept the ALB on the service ports and each other (Service Connect)"
  vpc_id      = var.vpc_id

  tags = merge(var.tags, { Name = "${var.name_prefix}-app-sg" })
}

resource "aws_vpc_security_group_ingress_rule" "app_from_alb" {
  for_each = local.service_ports

  security_group_id            = aws_security_group.app.id
  description                  = "ALB -> task :${each.key}"
  referenced_security_group_id = aws_security_group.alb.id
  ip_protocol                  = "tcp"
  from_port                    = tonumber(each.key)
  to_port                      = tonumber(each.key)
}

# Service Connect / service-to-service calls (http://user-service:3001 ...) stay inside this SG.
resource "aws_vpc_security_group_ingress_rule" "app_from_self" {
  security_group_id            = aws_security_group.app.id
  description                  = "Task <-> task (Service Connect, JWKS, internal APIs)"
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "-1"
}

# Egress is open: tasks need HTTPS to AWS APIs (EventBridge, SQS, DynamoDB, Secrets Manager, ECR) and
# 5432 to RDS. The NACLs of the app tier narrow this to 443 + 5432 + intra-VPC traffic.
resource "aws_vpc_security_group_egress_rule" "app_all" {
  security_group_id = aws_security_group.app.id
  description       = "All outbound (narrowed by the app-tier NACL)"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
}

# -------------------------------------------------------------------------------------------------
# RDS security group - PostgreSQL only from the ECS tasks. No egress rules at all.
# -------------------------------------------------------------------------------------------------
resource "aws_security_group" "rds" {
  name        = "${var.name_prefix}-rds-sg"
  description = "RDS PostgreSQL: 5432 from the ECS tasks only"
  vpc_id      = var.vpc_id

  tags = merge(var.tags, { Name = "${var.name_prefix}-rds-sg" })
}

resource "aws_vpc_security_group_ingress_rule" "rds_from_app" {
  security_group_id            = aws_security_group.rds.id
  description                  = "ECS tasks -> PostgreSQL"
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "tcp"
  from_port                    = var.database_port
  to_port                      = var.database_port
}

# -------------------------------------------------------------------------------------------------
# Interface VPC endpoint security group - HTTPS from the app subnets only.
# -------------------------------------------------------------------------------------------------
resource "aws_security_group" "endpoints" {
  name        = "${var.name_prefix}-endpoints-sg"
  description = "Interface VPC endpoints: HTTPS from the application subnets"
  vpc_id      = var.vpc_id

  tags = merge(var.tags, { Name = "${var.name_prefix}-endpoints-sg" })
}

resource "aws_vpc_security_group_ingress_rule" "endpoints_from_app_subnets" {
  for_each = local.app_subnet_cidrs

  security_group_id = aws_security_group.endpoints.id
  description       = "HTTPS from app subnet ${each.value}"
  cidr_ipv4         = each.value
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

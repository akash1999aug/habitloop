# =================================================================================================
# Network module - three-tier VPC (public / application / data)
#
#   public tier : Application Load Balancer + NAT gateway(s). The only tier with a route to the IGW.
#   app tier    : ECS Fargate tasks. Outbound internet only through the NAT gateway (or VPC endpoints).
#   data tier   : RDS PostgreSQL. NO route to the internet (and no NAT) - the route table only has
#                 the implicit "local" route.
#
# Defence in depth: every tier has its own route table AND its own network ACL, on top of the
# security groups created in the `security` module.
# =================================================================================================

data "aws_availability_zones" "available" {
  state = "available"

  # Skip Local Zones / Wavelength zones - they are not valid for Fargate / RDS subnets.
  filter {
    name   = "opt-in-status"
    values = ["opt-in-not-required"]
  }
}

data "aws_region" "current" {}

locals {
  az_count = length(var.public_subnet_cidrs)
  azs      = length(var.availability_zones) > 0 ? var.availability_zones : slice(data.aws_availability_zones.available.names, 0, local.az_count)

  nat_count = var.single_nat_gateway ? 1 : local.az_count
  anywhere  = "0.0.0.0/0"

  # Ephemeral (dynamic) port range used by the *client* side of a TCP connection.
  ephemeral_from = 1024
  ephemeral_to   = 65535
}

# -------------------------------------------------------------------------------------------------
# VPC + internet gateway
# -------------------------------------------------------------------------------------------------
resource "aws_vpc" "this" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = merge(var.tags, { Name = "${var.name_prefix}-vpc" })
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id

  tags = merge(var.tags, { Name = "${var.name_prefix}-igw" })
}

# Lock down the default security group of the VPC: nothing may use it (no rules at all).
resource "aws_default_security_group" "this" {
  vpc_id = aws_vpc.this.id

  tags = merge(var.tags, { Name = "${var.name_prefix}-default-sg-unused" })
}

# -------------------------------------------------------------------------------------------------
# Subnets (one per tier per AZ)
# -------------------------------------------------------------------------------------------------
resource "aws_subnet" "public" {
  count = local.az_count

  vpc_id                  = aws_vpc.this.id
  cidr_block              = var.public_subnet_cidrs[count.index]
  availability_zone       = local.azs[count.index]
  map_public_ip_on_launch = false # ALB / NAT gateway get their addresses explicitly

  tags = merge(var.tags, { Name = "${var.name_prefix}-public-${local.azs[count.index]}", Tier = "public" })
}

resource "aws_subnet" "app" {
  count = local.az_count

  vpc_id            = aws_vpc.this.id
  cidr_block        = var.app_subnet_cidrs[count.index]
  availability_zone = local.azs[count.index]

  tags = merge(var.tags, { Name = "${var.name_prefix}-app-${local.azs[count.index]}", Tier = "app" })
}

resource "aws_subnet" "data" {
  count = local.az_count

  vpc_id            = aws_vpc.this.id
  cidr_block        = var.data_subnet_cidrs[count.index]
  availability_zone = local.azs[count.index]

  tags = merge(var.tags, { Name = "${var.name_prefix}-data-${local.azs[count.index]}", Tier = "data" })
}

# -------------------------------------------------------------------------------------------------
# NAT gateway(s) - give the *app* tier outbound-only internet access (ECR public images, partner
# calls, AWS APIs when interface endpoints are disabled). Data subnets never route through them.
# -------------------------------------------------------------------------------------------------
resource "aws_eip" "nat" {
  count = local.nat_count

  domain = "vpc"

  tags = merge(var.tags, { Name = "${var.name_prefix}-nat-eip-${count.index}" })

  depends_on = [aws_internet_gateway.this]
}

resource "aws_nat_gateway" "this" {
  count = local.nat_count

  allocation_id = aws_eip.nat[count.index].id
  subnet_id     = aws_subnet.public[count.index].id

  tags = merge(var.tags, { Name = "${var.name_prefix}-nat-${count.index}" })

  depends_on = [aws_internet_gateway.this]
}

# -------------------------------------------------------------------------------------------------
# Route tables - one per tier (the app tier gets one per AZ so each AZ uses "its" NAT gateway)
# -------------------------------------------------------------------------------------------------
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id

  tags = merge(var.tags, { Name = "${var.name_prefix}-public-rt" })
}

resource "aws_route" "public_internet" {
  route_table_id         = aws_route_table.public.id
  destination_cidr_block = local.anywhere
  gateway_id             = aws_internet_gateway.this.id
}

resource "aws_route_table_association" "public" {
  count = local.az_count

  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table" "app" {
  count = local.az_count

  vpc_id = aws_vpc.this.id

  tags = merge(var.tags, { Name = "${var.name_prefix}-app-rt-${local.azs[count.index]}" })
}

resource "aws_route" "app_nat" {
  count = local.az_count

  route_table_id         = aws_route_table.app[count.index].id
  destination_cidr_block = local.anywhere
  nat_gateway_id         = aws_nat_gateway.this[var.single_nat_gateway ? 0 : count.index].id
}

resource "aws_route_table_association" "app" {
  count = local.az_count

  subnet_id      = aws_subnet.app[count.index].id
  route_table_id = aws_route_table.app[count.index].id
}

# Data tier: deliberately NO routes besides the implicit local route => no internet, in or out.
resource "aws_route_table" "data" {
  vpc_id = aws_vpc.this.id

  tags = merge(var.tags, { Name = "${var.name_prefix}-data-rt-isolated" })
}

resource "aws_route_table_association" "data" {
  count = local.az_count

  subnet_id      = aws_subnet.data[count.index].id
  route_table_id = aws_route_table.data.id
}

# -------------------------------------------------------------------------------------------------
# Gateway VPC endpoints (free): S3 (ECR image layers, frontend assets) and DynamoDB are reached
# privately from the app tier without going through the NAT gateway (saves NAT data-processing cost).
# -------------------------------------------------------------------------------------------------
resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.this.id
  service_name      = "com.amazonaws.${data.aws_region.current.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = aws_route_table.app[*].id

  tags = merge(var.tags, { Name = "${var.name_prefix}-vpce-s3" })
}

resource "aws_vpc_endpoint" "dynamodb" {
  vpc_id            = aws_vpc.this.id
  service_name      = "com.amazonaws.${data.aws_region.current.region}.dynamodb"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = aws_route_table.app[*].id

  tags = merge(var.tags, { Name = "${var.name_prefix}-vpce-dynamodb" })
}

# =================================================================================================
# Network ACLs - stateless subnet-level firewall, one per tier.
#
# NACLs are STATELESS: unlike security groups, return traffic is NOT automatically allowed. Every
# TCP conversation therefore needs an inbound rule for the server port on the receiving side AND an
# outbound rule for the ephemeral port range (1024-65535) on the same side (or the mirror pair on
# the other side). The comments below spell out which flow each rule pair belongs to.
# Anything not matched by an allow rule hits the implicit "* deny all" rule (number 32767).
# =================================================================================================

locals {
  # ---- public tier ---------------------------------------------------------------------------
  public_nacl_rules = merge(
    {
      # Viewers (CloudFront) -> ALB. The security group narrows this to CloudFront's prefix list.
      in_http  = { egress = false, number = 100, cidr = local.anywhere, from = 80, to = 80 }
      in_https = { egress = false, number = 110, cidr = local.anywhere, from = 443, to = 443 }
      # Return traffic for connections the NAT gateway opened towards the internet (80/443) and for
      # ALB -> app-tier health checks / requests (the targets reply from 3000-3006 to an ephemeral port).
      in_ephemeral = { egress = false, number = 120, cidr = local.anywhere, from = local.ephemeral_from, to = local.ephemeral_to }

      # NAT gateway -> internet (HTTP/HTTPS only).
      out_http  = { egress = true, number = 110, cidr = local.anywhere, from = 80, to = 80 }
      out_https = { egress = true, number = 120, cidr = local.anywhere, from = 443, to = 443 }
      # Responses to internet clients (ephemeral port of the caller) and NAT -> app-tier return traffic.
      out_ephemeral = { egress = true, number = 130, cidr = local.anywhere, from = local.ephemeral_from, to = local.ephemeral_to }
    },
    # ALB -> ECS tasks on the service ports. (Already covered by out_ephemeral because 3000-3006 is inside
    # 1024-65535; kept explicit so the intent survives if the ephemeral range is ever narrowed.)
    { for i, cidr in var.app_subnet_cidrs : "out_app_${i}" => { egress = true, number = 100 + i, cidr = cidr, from = var.service_port_from, to = var.service_port_to } },
  )

  # ---- application tier ----------------------------------------------------------------------
  app_nacl_rules = merge(
    # ALB (public subnets) -> tasks on the service ports.
    { for i, cidr in var.public_subnet_cidrs : "in_alb_${i}" => { egress = false, number = 100 + i, cidr = cidr, from = var.service_port_from, to = var.service_port_to } },
    # Task <-> task traffic (Service Connect, JWKS lookups, internal calls) and interface-endpoint ENIs
    # living in the same subnets: any TCP port inside the app tier.
    { for i, cidr in var.app_subnet_cidrs : "in_intra_${i}" => { egress = false, number = 110 + i, cidr = cidr, from = 0, to = 65535 } },
    # Return traffic of task -> RDS (5432) connections: RDS replies to the task's ephemeral port.
    { for i, cidr in var.data_subnet_cidrs : "in_db_return_${i}" => { egress = false, number = 120 + i, cidr = cidr, from = local.ephemeral_from, to = local.ephemeral_to } },
    # Return traffic of task -> internet / AWS API connections (via NAT gateway or gateway endpoints).
    { in_internet_return = { egress = false, number = 130, cidr = local.anywhere, from = local.ephemeral_from, to = local.ephemeral_to } },

    # Task -> HTTPS (AWS APIs, ECR, partner endpoints) through the NAT gateway / VPC endpoints.
    { out_https = { egress = true, number = 100, cidr = local.anywhere, from = 443, to = 443 } },
    # Task -> ALB replies (ephemeral port of the ALB node / health checker).
    { for i, cidr in var.public_subnet_cidrs : "out_alb_return_${i}" => { egress = true, number = 110 + i, cidr = cidr, from = local.ephemeral_from, to = local.ephemeral_to } },
    # Task -> RDS PostgreSQL.
    { for i, cidr in var.data_subnet_cidrs : "out_db_${i}" => { egress = true, number = 120 + i, cidr = cidr, from = var.database_port, to = var.database_port } },
    # Task -> task (client side and server replies).
    { for i, cidr in var.app_subnet_cidrs : "out_intra_${i}" => { egress = true, number = 130 + i, cidr = cidr, from = 0, to = 65535 } },
  )

  # ---- data tier -----------------------------------------------------------------------------
  data_nacl_rules = merge(
    # Only the app tier may talk PostgreSQL to the database subnets ...
    { for i, cidr in var.app_subnet_cidrs : "in_db_${i}" => { egress = false, number = 100 + i, cidr = cidr, from = var.database_port, to = var.database_port } },
    # ... and the database may only answer back to the app tier's ephemeral ports. No other outbound
    # destination exists: the data tier cannot initiate anything towards the internet.
    { for i, cidr in var.app_subnet_cidrs : "out_db_return_${i}" => { egress = true, number = 100 + i, cidr = cidr, from = local.ephemeral_from, to = local.ephemeral_to } },
  )
}

resource "aws_network_acl" "public" {
  vpc_id     = aws_vpc.this.id
  subnet_ids = aws_subnet.public[*].id

  tags = merge(var.tags, { Name = "${var.name_prefix}-public-nacl", Tier = "public" })
}

resource "aws_network_acl_rule" "public" {
  for_each = local.public_nacl_rules

  network_acl_id = aws_network_acl.public.id
  egress         = each.value.egress
  rule_number    = each.value.number
  rule_action    = "allow"
  protocol       = "tcp"
  cidr_block     = each.value.cidr
  from_port      = each.value.from
  to_port        = each.value.to
}

resource "aws_network_acl" "app" {
  vpc_id     = aws_vpc.this.id
  subnet_ids = aws_subnet.app[*].id

  tags = merge(var.tags, { Name = "${var.name_prefix}-app-nacl", Tier = "app" })
}

resource "aws_network_acl_rule" "app" {
  for_each = local.app_nacl_rules

  network_acl_id = aws_network_acl.app.id
  egress         = each.value.egress
  rule_number    = each.value.number
  rule_action    = "allow"
  protocol       = "tcp"
  cidr_block     = each.value.cidr
  from_port      = each.value.from
  to_port        = each.value.to
}

resource "aws_network_acl" "data" {
  vpc_id     = aws_vpc.this.id
  subnet_ids = aws_subnet.data[*].id

  tags = merge(var.tags, { Name = "${var.name_prefix}-data-nacl", Tier = "data" })
}

resource "aws_network_acl_rule" "data" {
  for_each = local.data_nacl_rules

  network_acl_id = aws_network_acl.data.id
  egress         = each.value.egress
  rule_number    = each.value.number
  rule_action    = "allow"
  protocol       = "tcp"
  cidr_block     = each.value.cidr
  from_port      = each.value.from
  to_port        = each.value.to
}

# =================================================================================================
# VPC flow logs -> CloudWatch Logs (network-level audit trail; also feeds the security dashboards)
# =================================================================================================
resource "aws_cloudwatch_log_group" "flow_logs" {
  name              = "/vpc/${var.name_prefix}/flow-logs"
  retention_in_days = var.flow_log_retention_days

  tags = var.tags
}

data "aws_iam_policy_document" "flow_logs_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["vpc-flow-logs.amazonaws.com"]
    }
  }
}

data "aws_iam_policy_document" "flow_logs" {
  statement {
    sid    = "WriteFlowLogs"
    effect = "Allow"
    actions = [
      "logs:CreateLogStream",
      "logs:PutLogEvents",
      "logs:DescribeLogStreams",
    ]
    resources = ["${aws_cloudwatch_log_group.flow_logs.arn}:*"]
  }
}

resource "aws_iam_role" "flow_logs" {
  name               = "${var.name_prefix}-vpc-flow-logs"
  assume_role_policy = data.aws_iam_policy_document.flow_logs_assume.json

  tags = var.tags
}

resource "aws_iam_role_policy" "flow_logs" {
  name   = "write-flow-logs"
  role   = aws_iam_role.flow_logs.id
  policy = data.aws_iam_policy_document.flow_logs.json
}

resource "aws_flow_log" "vpc" {
  vpc_id                   = aws_vpc.this.id
  traffic_type             = "ALL"
  log_destination_type     = "cloud-watch-logs"
  log_destination          = aws_cloudwatch_log_group.flow_logs.arn
  iam_role_arn             = aws_iam_role.flow_logs.arn
  max_aggregation_interval = 60

  tags = merge(var.tags, { Name = "${var.name_prefix}-vpc-flow-log" })
}

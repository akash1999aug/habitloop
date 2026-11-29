# =================================================================================================
# Interface VPC endpoints (AWS PrivateLink) for the application tier.
#
# With these enabled, ECS tasks reach ECR, CloudWatch Logs, Secrets Manager, SQS, EventBridge and
# STS entirely inside the VPC (no NAT traffic, no internet exposure of API calls). They cost
# ~USD 0.01/hour per endpoint per AZ, so they are OFF by default (var.enable_interface_endpoints).
# S3 and DynamoDB use free *gateway* endpoints that live in the `network` module.
# =================================================================================================

data "aws_region" "current" {}

locals {
  # Short service names -> com.amazonaws.<region>.<name>
  services = var.enabled ? toset(var.services) : toset([])
}

resource "aws_vpc_endpoint" "interface" {
  for_each = local.services

  vpc_id              = var.vpc_id
  service_name        = "com.amazonaws.${data.aws_region.current.region}.${each.key}"
  vpc_endpoint_type   = "Interface"
  subnet_ids          = var.subnet_ids
  security_group_ids  = [var.security_group_id]
  private_dns_enabled = true # the SDK default hostnames resolve to the endpoint ENIs

  tags = merge(var.tags, { Name = "${var.name_prefix}-vpce-${replace(each.key, ".", "-")}" })
}

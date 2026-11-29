output "vpc_id" {
  description = "VPC id."
  value       = aws_vpc.this.id
}

output "vpc_cidr" {
  description = "VPC CIDR block."
  value       = aws_vpc.this.cidr_block
}

output "availability_zones" {
  description = "Availability zones in use (index-aligned with the subnet lists)."
  value       = local.azs
}

output "public_subnet_ids" {
  description = "Public subnets (ALB, NAT)."
  value       = aws_subnet.public[*].id
}

output "app_subnet_ids" {
  description = "Application subnets (ECS tasks, interface endpoints)."
  value       = aws_subnet.app[*].id
}

output "data_subnet_ids" {
  description = "Data subnets (RDS)."
  value       = aws_subnet.data[*].id
}

output "public_subnet_cidrs" {
  description = "CIDR blocks of the public subnets."
  value       = aws_subnet.public[*].cidr_block
}

output "app_subnet_cidrs" {
  description = "CIDR blocks of the application subnets."
  value       = aws_subnet.app[*].cidr_block
}

output "data_subnet_cidrs" {
  description = "CIDR blocks of the data subnets."
  value       = aws_subnet.data[*].cidr_block
}

output "nat_gateway_ids" {
  description = "NAT gateway ids (one when single_nat_gateway = true)."
  value       = aws_nat_gateway.this[*].id
}

output "public_route_table_id" {
  description = "Route table of the public tier."
  value       = aws_route_table.public.id
}

output "app_route_table_ids" {
  description = "Route tables of the application tier (one per AZ)."
  value       = aws_route_table.app[*].id
}

output "data_route_table_id" {
  description = "Route table of the data tier (no internet route)."
  value       = aws_route_table.data.id
}

output "network_acl_ids" {
  description = "Network ACL ids per tier."
  value = {
    public = aws_network_acl.public.id
    app    = aws_network_acl.app.id
    data   = aws_network_acl.data.id
  }
}

output "flow_log_group_name" {
  description = "CloudWatch log group receiving the VPC flow logs."
  value       = aws_cloudwatch_log_group.flow_logs.name
}

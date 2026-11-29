output "endpoint_ids" {
  description = "Interface endpoint ids keyed by service suffix (empty when disabled)."
  value       = { for k, v in aws_vpc_endpoint.interface : k => v.id }
}

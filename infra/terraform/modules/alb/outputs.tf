output "alb_arn" {
  description = "ALB ARN."
  value       = aws_lb.this.arn
}

output "alb_arn_suffix" {
  description = "ALB ARN suffix (CloudWatch dimension LoadBalancer)."
  value       = aws_lb.this.arn_suffix
}

output "dns_name" {
  description = "Public DNS name of the ALB."
  value       = aws_lb.this.dns_name
}

output "zone_id" {
  description = "Route 53 zone id of the ALB (for alias records)."
  value       = aws_lb.this.zone_id
}

output "forward_listener_arn" {
  description = "Listener that carries the service forwarding rules (HTTPS when enabled, otherwise HTTP)."
  value       = var.enable_https ? aws_lb_listener.https[0].arn : aws_lb_listener.http.arn
}

output "http_listener_arn" {
  description = "Port 80 listener."
  value       = aws_lb_listener.http.arn
}

output "https_enabled" {
  description = "Whether the HTTPS listener exists."
  value       = var.enable_https
}

output "origin_domain_name" {
  description = "Domain name CloudFront must use as the origin: the custom origin hostname with HTTPS, the ALB DNS name otherwise."
  value       = var.enable_https ? var.origin_domain_name : aws_lb.this.dns_name
}

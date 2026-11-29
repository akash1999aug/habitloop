output "event_bus_name" {
  description = "Name of the custom event bus."
  value       = aws_cloudwatch_event_bus.this.name
}

output "event_bus_arn" {
  description = "ARN of the custom event bus."
  value       = aws_cloudwatch_event_bus.this.arn
}

output "archive_arn" {
  description = "ARN of the replay archive."
  value       = aws_cloudwatch_event_archive.this.arn
}

output "queue_urls" {
  description = "Consumer queue URL keyed by logical queue name (e.g. activity-service-queue)."
  value       = { for k, q in aws_sqs_queue.this : k => q.url }
}

output "queue_arns" {
  description = "Consumer queue ARN keyed by logical queue name."
  value       = { for k, q in aws_sqs_queue.this : k => q.arn }
}

output "queue_names" {
  description = "Full AWS queue name (CloudWatch dimension QueueName) keyed by logical queue name."
  value       = { for k, q in aws_sqs_queue.this : k => q.name }
}

output "dlq_arns" {
  description = "Dead-letter queue ARN keyed by logical consumer queue name."
  value       = { for k, q in aws_sqs_queue.dlq : k => q.arn }
}

output "dlq_names" {
  description = "Full dead-letter queue name keyed by logical consumer queue name."
  value       = { for k, q in aws_sqs_queue.dlq : k => q.name }
}

output "standalone_dlq_arns" {
  description = "ARN of the stand-alone DLQs keyed by name without prefix (e.g. partner-event-processor-dlq)."
  value       = { for k, q in aws_sqs_queue.standalone_dlq : k => q.arn }
}

output "standalone_dlq_urls" {
  description = "URL of the stand-alone DLQs keyed by name without prefix."
  value       = { for k, q in aws_sqs_queue.standalone_dlq : k => q.url }
}

output "standalone_dlq_names" {
  description = "Full queue name of the stand-alone DLQs keyed by name without prefix."
  value       = { for k, q in aws_sqs_queue.standalone_dlq : k => q.name }
}

output "rule_arns" {
  description = "EventBridge rule ARN keyed by rule name."
  value       = { for k, r in aws_cloudwatch_event_rule.this : k => r.arn }
}

output "rule_names" {
  description = "EventBridge rule names (CloudWatch dimension RuleName)."
  value       = keys(aws_cloudwatch_event_rule.this)
}

output "events_log_group_names" {
  description = "CloudWatch log groups that receive events through cloudwatch-logs targets."
  value       = [for g in aws_cloudwatch_log_group.events : g.name]
}

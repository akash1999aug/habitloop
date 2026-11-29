output "distribution_id" {
  description = "CloudFront distribution id (cache invalidations)."
  value       = aws_cloudfront_distribution.this.id
}

output "distribution_arn" {
  description = "CloudFront distribution ARN."
  value       = aws_cloudfront_distribution.this.arn
}

output "distribution_domain_name" {
  description = "Default *.cloudfront.net domain name."
  value       = aws_cloudfront_distribution.this.domain_name
}

output "public_url" {
  description = "Public HTTPS URL of the application (custom domain when configured)."
  value       = "https://${var.domain_name != "" ? var.domain_name : aws_cloudfront_distribution.this.domain_name}"
}

output "bucket_name" {
  description = "S3 bucket holding the static client assets."
  value       = aws_s3_bucket.assets.bucket
}

output "bucket_arn" {
  description = "ARN of the static asset bucket."
  value       = aws_s3_bucket.assets.arn
}

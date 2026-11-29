# =================================================================================================
# Frontend module - Amazon S3 + Amazon CloudFront (global edge distribution)
#
#   viewers --HTTPS--> CloudFront --+-- /_app/immutable/*, /favicon.svg, /robots.txt --> S3 (OAC, private)
#                                   +-- /api/*                                        --> ALB -> microservices
#                                   +-- everything else (SSR pages, form actions, /stream SSE) --> ALB -> web
#
# The SvelteKit app runs server-side on ECS (form actions + SSE need a server). Its fingerprinted static
# client assets (immutable, cached for a year) are offloaded to S3 and cached at the edge worldwide.
# The ALB origin is protected by the X-Origin-Verify secret header, the S3 origin by Origin Access
# Control: the bucket has no public access and only THIS distribution may read it.
# =================================================================================================

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

# AWS managed policies (looked up by name so no ids are hard-coded).
data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "caching_disabled" {
  name = "Managed-CachingDisabled"
}

data "aws_cloudfront_origin_request_policy" "all_viewer_except_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

locals {
  bucket_name     = "${var.name_prefix}-web-assets-${data.aws_caller_identity.current.account_id}-${data.aws_region.current.region}"
  use_custom_cert = var.domain_name != ""
  certificate_arn = local.use_custom_cert ? (var.certificate_arn != "" ? var.certificate_arn : aws_acm_certificate_validation.cloudfront[0].certificate_arn) : null
  aliases         = local.use_custom_cert ? [var.domain_name] : []

  s3_origin_id  = "s3-static-assets"
  alb_origin_id = "alb-backend"

  # Every dynamic request must reach the origin untouched: all HTTP methods, no caching, and every
  # viewer header / cookie / query string except Host (the ALB has no use for the CloudFront host name).
  dynamic_behavior = {
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    target_origin_id         = local.alb_origin_id
    cache_policy_id          = data.aws_cloudfront_cache_policy.caching_disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
  }

  static_paths = ["/_app/immutable/*", "/favicon.svg", "/robots.txt"]
}

# -------------------------------------------------------------------------------------------------
# S3 bucket for the static assets (private, versioned, encrypted)
# -------------------------------------------------------------------------------------------------
resource "aws_s3_bucket" "assets" {
  bucket        = local.bucket_name
  force_destroy = var.force_destroy # assets are rebuilt by the deploy script, so dev teardown may delete them

  tags = merge(var.tags, { Name = local.bucket_name })
}

resource "aws_s3_bucket_public_access_block" "assets" {
  bucket                  = aws_s3_bucket.assets.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "assets" {
  bucket = aws_s3_bucket.assets.id

  rule {
    object_ownership = "BucketOwnerEnforced" # ACLs disabled
  }
}

resource "aws_s3_bucket_versioning" "assets" {
  bucket = aws_s3_bucket.assets.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "assets" {
  bucket = aws_s3_bucket.assets.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "assets" {
  bucket = aws_s3_bucket.assets.id

  rule {
    id     = "expire-old-versions"
    status = "Enabled"

    filter {}

    # Old SvelteKit builds are kept for 30 days (rollback window), then removed.
    noncurrent_version_expiration {
      noncurrent_days = 30
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }

  depends_on = [aws_s3_bucket_versioning.assets]
}

# Only this distribution (via Origin Access Control, SigV4) may read objects; plain HTTP is denied.
data "aws_iam_policy_document" "assets" {
  statement {
    sid       = "AllowCloudFrontOACRead"
    effect    = "Allow"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.assets.arn}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.this.arn]
    }
  }

  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.assets.arn, "${aws_s3_bucket.assets.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "assets" {
  bucket = aws_s3_bucket.assets.id
  policy = data.aws_iam_policy_document.assets.json

  depends_on = [aws_s3_bucket_public_access_block.assets]
}

# -------------------------------------------------------------------------------------------------
# Optional custom domain: ACM certificate (must live in us-east-1 for CloudFront) + Route 53 records
# -------------------------------------------------------------------------------------------------
resource "aws_acm_certificate" "cloudfront" {
  count    = var.create_certificate ? 1 : 0
  provider = aws.us_east_1

  domain_name       = var.domain_name
  validation_method = "DNS"

  tags = var.tags

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "certificate_validation" {
  count = var.create_certificate ? 1 : 0

  zone_id         = var.route53_zone_id
  name            = tolist(aws_acm_certificate.cloudfront[0].domain_validation_options)[0].resource_record_name
  type            = tolist(aws_acm_certificate.cloudfront[0].domain_validation_options)[0].resource_record_type
  records         = [tolist(aws_acm_certificate.cloudfront[0].domain_validation_options)[0].resource_record_value]
  ttl             = 60
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "cloudfront" {
  count    = var.create_certificate ? 1 : 0
  provider = aws.us_east_1

  certificate_arn         = aws_acm_certificate.cloudfront[0].arn
  validation_record_fqdns = [aws_route53_record.certificate_validation[0].fqdn]
}

resource "aws_route53_record" "alias_a" {
  count = var.create_dns_records ? 1 : 0

  zone_id = var.route53_zone_id
  name    = var.domain_name
  type    = "A"

  alias {
    name                   = aws_cloudfront_distribution.this.domain_name
    zone_id                = aws_cloudfront_distribution.this.hosted_zone_id
    evaluate_target_health = false
  }
}

resource "aws_route53_record" "alias_aaaa" {
  count = var.create_dns_records ? 1 : 0

  zone_id = var.route53_zone_id
  name    = var.domain_name
  type    = "AAAA"

  alias {
    name                   = aws_cloudfront_distribution.this.domain_name
    zone_id                = aws_cloudfront_distribution.this.hosted_zone_id
    evaluate_target_health = false
  }
}

# -------------------------------------------------------------------------------------------------
# Origin access control + security response headers
# -------------------------------------------------------------------------------------------------
resource "aws_cloudfront_origin_access_control" "assets" {
  name                              = "${var.name_prefix}-assets-oac"
  description                       = "SigV4 access of CloudFront to the private static asset bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_response_headers_policy" "security" {
  name    = "${var.name_prefix}-security-headers"
  comment = "HSTS, nosniff, clickjacking and referrer protection on every response"

  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 63072000 # 2 years
      include_subdomains         = true
      preload                    = true
      override                   = true
    }

    content_type_options {
      override = true
    }

    frame_options {
      frame_option = "DENY"
      override     = true
    }

    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }

    xss_protection {
      mode_block = true
      protection = true
      override   = true
    }

    # A Content-Security-Policy is intentionally not forced here: SvelteKit emits inline hydration
    # scripts, so a CSP is best configured in the app (kit.csp) where nonces are available.
  }
}

# -------------------------------------------------------------------------------------------------
# CloudFront distribution
# -------------------------------------------------------------------------------------------------
resource "aws_cloudfront_distribution" "this" {
  enabled         = true
  is_ipv6_enabled = true
  http_version    = "http2and3"
  price_class     = var.price_class
  comment         = "${var.name_prefix} web app (S3 static assets + ALB backend)"
  aliases         = local.aliases

  # ---- origin 1: S3 (private, Origin Access Control) ------------------------------------------
  origin {
    origin_id                = local.s3_origin_id
    domain_name              = aws_s3_bucket.assets.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.assets.id
  }

  # ---- origin 2: the ALB (custom origin) ------------------------------------------------------
  origin {
    origin_id   = local.alb_origin_id
    domain_name = var.alb_origin_domain_name

    custom_origin_config {
      http_port                = 80
      https_port               = 443
      origin_protocol_policy   = var.alb_origin_https ? "https-only" : "http-only"
      origin_ssl_protocols     = ["TLSv1.2"]
      origin_read_timeout      = 60
      origin_keepalive_timeout = 5
    }

    # The ALB listener rules only forward requests that carry this header.
    custom_header {
      name  = "X-Origin-Verify"
      value = var.origin_verify_value
    }
  }

  # ---- behaviours (most specific first) -------------------------------------------------------
  dynamic "ordered_cache_behavior" {
    for_each = local.static_paths

    content {
      path_pattern               = ordered_cache_behavior.value
      target_origin_id           = local.s3_origin_id
      allowed_methods            = ["GET", "HEAD", "OPTIONS"]
      cached_methods             = ["GET", "HEAD"]
      cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
      response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id
      viewer_protocol_policy     = "redirect-to-https"
      compress                   = true
    }
  }

  # /api/* -> ALB -> the owning microservice (path rules on the ALB).
  ordered_cache_behavior {
    path_pattern               = "/api/*"
    target_origin_id           = local.dynamic_behavior.target_origin_id
    allowed_methods            = local.dynamic_behavior.allowed_methods
    cached_methods             = local.dynamic_behavior.cached_methods
    cache_policy_id            = local.dynamic_behavior.cache_policy_id
    origin_request_policy_id   = local.dynamic_behavior.origin_request_policy_id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id
    viewer_protocol_policy     = "redirect-to-https"
    compress                   = false
  }

  # Default: server-rendered pages, SvelteKit form actions and the /stream SSE endpoint -> ALB -> web.
  default_cache_behavior {
    target_origin_id           = local.dynamic_behavior.target_origin_id
    allowed_methods            = local.dynamic_behavior.allowed_methods
    cached_methods             = local.dynamic_behavior.cached_methods
    cache_policy_id            = local.dynamic_behavior.cache_policy_id
    origin_request_policy_id   = local.dynamic_behavior.origin_request_policy_id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id
    viewer_protocol_policy     = "redirect-to-https"
    compress                   = false # text/event-stream must not be buffered by compression
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  # Default *.cloudfront.net certificate (TLS 1.0+ is forced by AWS for it), or the ACM certificate
  # with a TLS 1.2 minimum when a custom domain is configured.
  dynamic "viewer_certificate" {
    for_each = local.use_custom_cert ? [] : [1]

    content {
      cloudfront_default_certificate = true
    }
  }

  dynamic "viewer_certificate" {
    for_each = local.use_custom_cert ? [1] : []

    content {
      acm_certificate_arn      = local.certificate_arn
      ssl_support_method       = "sni-only"
      minimum_protocol_version = "TLSv1.2_2021"
    }
  }

  tags = merge(var.tags, { Name = "${var.name_prefix}-cdn" })
}

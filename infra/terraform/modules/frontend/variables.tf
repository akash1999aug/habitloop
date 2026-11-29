variable "name_prefix" {
  description = "Prefix for resource names, e.g. \"habitloop-dev\"."
  type        = string
}

variable "alb_origin_domain_name" {
  description = "Domain name CloudFront uses to reach the ALB (ALB DNS name, or the custom origin hostname when the ALB has a certificate)."
  type        = string
}

variable "alb_origin_https" {
  description = "true = CloudFront connects to the ALB with HTTPS only (ALB has a certificate); false = HTTP only."
  type        = bool
  default     = false
}

variable "origin_verify_value" {
  description = "Value of the X-Origin-Verify custom header sent to the ALB."
  type        = string
  sensitive   = true
}

variable "domain_name" {
  description = "Custom domain of the site (\"\" = use the *.cloudfront.net name)."
  type        = string
  default     = ""
}

variable "certificate_arn" {
  description = "Existing ACM certificate in us-east-1 for domain_name (\"\" = create one when create_certificate is true)."
  type        = string
  default     = ""
}

variable "create_certificate" {
  description = "Create and DNS-validate an ACM certificate in us-east-1 (needs domain_name and route53_zone_id)."
  type        = bool
  default     = false
}

variable "create_dns_records" {
  description = "Create the A/AAAA alias records domain_name -> CloudFront in route53_zone_id."
  type        = bool
  default     = false
}

variable "route53_zone_id" {
  description = "Route 53 hosted zone of the domain (\"\" = DNS is managed by hand)."
  type        = string
  default     = ""
}

variable "price_class" {
  description = "CloudFront price class: PriceClass_100 (NA+EU), PriceClass_200, PriceClass_All."
  type        = string
  default     = "PriceClass_100"
}

variable "force_destroy" {
  description = "Allow destroying the asset bucket while it still contains objects."
  type        = bool
  default     = true
}

variable "tags" {
  description = "Extra tags."
  type        = map(string)
  default     = {}
}

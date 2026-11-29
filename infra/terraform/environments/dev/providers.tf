locals {
  default_tags = merge(
    {
      Project     = var.project
      Environment = var.environment
      ManagedBy   = "terraform"
      Repository  = "habitloop"
    },
    var.extra_tags,
  )
}

# Primary provider: everything except the CloudFront certificate.
provider "aws" {
  region = var.aws_region

  default_tags {
    tags = local.default_tags
  }
}

# CloudFront only accepts ACM certificates issued in us-east-1, whatever region the stack runs in.
# The alias is used by the frontend module (certificate for var.domain_name) and nothing else.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = local.default_tags
  }
}

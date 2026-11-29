terraform {
  required_version = ">= 1.9"

  required_providers {
    aws = {
      source                = "hashicorp/aws"
      version               = "~> 6.74"
      configuration_aliases = [aws.us_east_1] # CloudFront only accepts ACM certificates from us-east-1
    }
  }
}

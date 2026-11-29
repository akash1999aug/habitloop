# Offline plan test (no AWS credentials needed): every provider is mocked, so Terraform evaluates the
# whole dependency graph - module wiring, for_each over infra/events/rules.json, cycles, conditionals -
# exactly like a real `terraform plan`, without calling AWS.
#
#   terraform init -backend=false && terraform test
#
# This is the strongest validation available before a first real apply.

mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = {
      names = ["us-east-1a", "us-east-1b", "us-east-1c"]
    }
  }

  mock_data "aws_region" {
    defaults = {
      name   = "us-east-1"
      region = "us-east-1"
    }
  }

  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }

  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  # RDS publishes the managed master secret in a computed list block.
  mock_resource "aws_db_instance" {
    defaults = {
      master_user_secret = [{
        kms_key_id    = "alias/aws/secretsmanager"
        secret_arn    = "arn:aws:secretsmanager:us-east-1:123456789012:secret:rds!db-mock"
        secret_status = "active"
      }]
    }
  }
}

mock_provider "aws" {
  alias = "us_east_1"
}

mock_provider "random" {}

mock_provider "tls" {}

variables {
  image_tag = "test"
}

# ---- default stack: CloudFront default domain, ALB over HTTP ---------------------------------------
run "default_stack" {
  command = plan

  assert {
    condition     = length(module.service) == 7
    error_message = "Expected 7 ECS services (web + 6 microservices)."
  }

  assert {
    condition     = length(module.messaging.rule_names) == 11
    error_message = "The EventBridge rules must be generated from infra/events/rules.json (11 rules)."
  }

  assert {
    condition     = length(module.messaging.queue_names) == 5
    error_message = "Expected 5 consumer queues derived from the sqs targets of rules.json."
  }

  assert {
    condition     = length(module.ecr.repository_urls) == 8
    error_message = "Expected 8 ECR repositories."
  }

  assert {
    condition     = length(module.network.app_subnet_ids) == 2 && length(module.network.data_subnet_ids) == 2 && length(module.network.public_subnet_ids) == 2
    error_message = "Expected two subnets per tier."
  }
}

# ---- custom domain + end-to-end HTTPS + interface endpoints + GitHub OIDC ---------------------------
run "https_domain_stack" {
  command = plan

  variables {
    domain_name                = "habitloop.example.com"
    route53_zone_id            = "Z0123456789ABCDEFGHIJ"
    alb_origin_domain_name     = "origin.habitloop.example.com"
    enable_interface_endpoints = true
    single_nat_gateway         = false
    alb_access_logs_enabled    = true
    create_github_oidc_role    = true
    terraform_state_bucket     = "habitloop-tfstate-123456789012-us-east-1"
    enable_fargate_spot        = true
    alarm_email                = "ops@example.com"
  }

  assert {
    condition     = length(module.vpc_endpoints.endpoint_ids) == 7
    error_message = "Seven interface endpoints expected when enabled."
  }

  assert {
    condition     = module.alb.https_enabled
    error_message = "The ALB must terminate HTTPS when an origin domain and a Route 53 zone are configured."
  }
}

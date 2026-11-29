# Conformance test of the ECS service configuration against docs/design/service-specifications.md
# (environment variables, Secrets Manager references, Service Connect URLs). Runs offline with mocked
# providers:  terraform test

mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = {
      names = ["us-east-1a", "us-east-1b"]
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

  mock_resource "aws_db_instance" {
    defaults = {
      master_user_secret = [{
        kms_key_id    = "alias/aws/secretsmanager"
        secret_arn    = "arn:aws:secretsmanager:us-east-1:123456789012:secret:rds-db-mock"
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

run "service_configuration" {
  command = plan

  # ---- user-service: Postgres + JWT signing ------------------------------------------------------
  assert {
    condition = (
      output.service_environment["user-service"]["PORT"] == "3001" &&
      output.service_environment["user-service"]["DB_NAME"] == "user_db" &&
      output.service_environment["user-service"]["DB_PORT"] == "5432" &&
      output.service_environment["user-service"]["DB_SSL"] == "true" &&
      output.service_environment["user-service"]["ACCESS_TOKEN_TTL_SECONDS"] == "900" &&
      output.service_environment["user-service"]["REFRESH_TOKEN_TTL_SECONDS"] == "604800" &&
      output.service_environment["user-service"]["JWKS_URL"] == "http://user-service:3001/.well-known/jwks.json" &&
      output.service_environment["user-service"]["JWT_ISSUER"] == "habitloop-user-service" &&
      output.service_environment["user-service"]["JWT_AUDIENCE"] == "habitloop" &&
      output.service_environment["user-service"]["NODE_ENV"] == "production" &&
      output.service_environment["user-service"]["SERVICE_VERSION"] == "test" &&
      output.service_environment["user-service"]["LOG_LEVEL"] == "info" &&
      output.service_environment["user-service"]["TRUST_PROXY_HOPS"] == "2" &&
      output.service_environment["user-service"]["SWAGGER_ENABLED"] == "true"
    )
    error_message = "user-service environment does not match the specification."
  }

  assert {
    condition     = toset(output.service_secret_names["user-service"]) == toset(["DB_PASSWORD", "DB_USER", "INTERNAL_API_TOKEN", "JWT_PRIVATE_KEY"])
    error_message = "user-service must receive DB_USER, DB_PASSWORD, INTERNAL_API_TOKEN and JWT_PRIVATE_KEY from Secrets Manager."
  }

  # ---- activity / challenge: Postgres + SQS consumer ---------------------------------------------
  assert {
    condition = (
      output.service_environment["activity-service"]["DB_NAME"] == "activity_db" &&
      output.service_environment["activity-service"]["SQS_WAIT_TIME_SECONDS"] == "20" &&
      output.service_environment["challenge-service"]["DB_NAME"] == "challenge_db" &&
      output.service_environment["challenge-service"]["ACTIVITY_SERVICE_URL"] == "http://activity-service:3002" &&
      output.service_environment["challenge-service"]["USER_SERVICE_URL"] == "http://user-service:3001"
    )
    error_message = "activity-/challenge-service environment does not match the specification."
  }

  # ---- integration-service ----------------------------------------------------------------------
  assert {
    condition = (
      output.service_environment["integration-service"]["DB_NAME"] == "integration_db" &&
      output.service_environment["integration-service"]["SELF_BASE_URL"] == "http://127.0.0.1:3004" &&
      output.service_environment["integration-service"]["ACTIVITY_SERVICE_URL"] == "http://activity-service:3002" &&
      contains(output.service_secret_names["integration-service"], "INTEGRATION_ENCRYPTION_KEY")
    )
    error_message = "integration-service needs SELF_BASE_URL, ACTIVITY_SERVICE_URL and INTEGRATION_ENCRYPTION_KEY."
  }

  # ---- analytics-service (DynamoDB consumer, no Postgres) ----------------------------------------
  assert {
    condition = (
      output.service_environment["analytics-service"]["PORT"] == "3005" &&
      output.service_environment["analytics-service"]["DYNAMODB_CREATE_TABLES"] == "false" &&
      output.service_environment["analytics-service"]["STREAM_POLL_MS"] == "2000" &&
      output.service_environment["analytics-service"]["SQS_WAIT_TIME_SECONDS"] == "20" &&
      !contains(keys(output.service_environment["analytics-service"]), "DB_HOST") &&
      toset(output.service_secret_names["analytics-service"]) == toset(["INTERNAL_API_TOKEN"])
    )
    error_message = "analytics-service environment does not match the specification."
  }

  # ---- recommendation-service -------------------------------------------------------------------
  assert {
    condition = (
      output.service_environment["recommendation-service"]["PORT"] == "3006" &&
      output.service_environment["recommendation-service"]["DYNAMODB_CREATE_TABLES"] == "false" &&
      output.service_environment["recommendation-service"]["ANALYTICS_SERVICE_URL"] == "http://analytics-service:3005" &&
      output.service_environment["recommendation-service"]["ACTIVITY_SERVICE_URL"] == "http://activity-service:3002"
    )
    error_message = "recommendation-service must call its peers through the Service Connect names."
  }

  # ---- web --------------------------------------------------------------------------------------
  assert {
    condition = (
      output.service_environment["web"]["PORT"] == "3000" &&
      output.service_environment["web"]["COOKIE_SECURE"] == "true" &&
      output.service_environment["web"]["XFF_DEPTH"] == "2" &&
      output.service_environment["web"]["DEMO_TOOLS"] == "true" &&
      output.service_environment["web"]["USER_SERVICE_URL"] == "http://user-service:3001" &&
      output.service_environment["web"]["CHALLENGE_SERVICE_URL"] == "http://challenge-service:3003" &&
      output.service_environment["web"]["INTEGRATION_SERVICE_URL"] == "http://integration-service:3004" &&
      output.service_environment["web"]["RECOMMENDATION_SERVICE_URL"] == "http://recommendation-service:3006" &&
      length(output.service_secret_names["web"]) == 0
    )
    error_message = "web environment does not match the specification (no secrets expected)."
  }
}

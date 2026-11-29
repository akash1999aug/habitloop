# =================================================================================================
# Secrets module - AWS Secrets Manager
#
# Every credential of the platform is generated here and stored in Secrets Manager. ECS injects the
# values into the containers at start-up (task definition `secrets` -> valueFrom), so they never
# appear in the task definition, in Git or in CI logs.
#
#   <prefix>/jwt-private-key                RSA-2048 key, PKCS#8 PEM (user-service signs access tokens)
#   <prefix>/internal-api-token             shared x-internal-token for /internal/* service calls
#   <prefix>/integration-encryption-key     32 random bytes, base64 (AES-256-GCM for webhook secrets)
#   <prefix>/db/<role>                      one JSON {username,password} per database role
#   <prefix>/cloudfront-origin-verify       value of the X-Origin-Verify header CloudFront adds
#
# IMPORTANT - state: values are created by the `random` and `tls` providers, therefore they are
# stored in the Terraform state file. The state bucket created by infra/terraform/bootstrap is
# private, versioned and encrypted, and only the deploy role / admins may read it. (For stricter
# setups generate the secrets out-of-band and import them as data sources instead.)
#
# ROTATION (generate a new value, then redeploy the consumers):
#   terraform apply -replace='module.secrets.random_password.internal_api_token'       # redeploy ALL services together
#   terraform apply -replace='module.secrets.tls_private_key.jwt'                      # redeploy user-service (+ restart others to refresh JWKS)
#   terraform apply -replace='module.secrets.random_password.db["activity"]'           # then re-run db-bootstrap (ALTER ROLE) and redeploy the service
#   terraform apply -replace='module.secrets.random_password.origin_verify'            # CloudFront and ALB rules update in the same apply
#   Do NOT rotate integration-encryption-key without re-encrypting stored webhook secrets.
# Force a redeploy with: aws ecs update-service --cluster <cluster> --service <svc> --force-new-deployment
# =================================================================================================

locals {
  # Secrets Manager names allow letters, digits and /_+=.@- only.
  names = {
    jwt_private_key          = "${var.secret_prefix}/jwt-private-key"
    internal_api_token       = "${var.secret_prefix}/internal-api-token"
    integration_encryption   = "${var.secret_prefix}/integration-encryption-key"
    cloudfront_origin_verify = "${var.secret_prefix}/cloudfront-origin-verify"
  }
}

# -------------------------------------------------------------------------------------------------
# JWT signing key (user-service publishes the public half at /.well-known/jwks.json)
# -------------------------------------------------------------------------------------------------
resource "tls_private_key" "jwt" {
  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "aws_secretsmanager_secret" "jwt_private_key" {
  name                    = local.names.jwt_private_key
  description             = "RS256 private key used by user-service to sign access tokens (PKCS#8 PEM)"
  recovery_window_in_days = var.recovery_window_in_days

  tags = var.tags
}

resource "aws_secretsmanager_secret_version" "jwt_private_key" {
  secret_id     = aws_secretsmanager_secret.jwt_private_key.id
  secret_string = tls_private_key.jwt.private_key_pem_pkcs8
}

# -------------------------------------------------------------------------------------------------
# Shared internal API token (x-internal-token) - alphanumeric so it is safe in headers / env vars
# -------------------------------------------------------------------------------------------------
resource "random_password" "internal_api_token" {
  length  = 48
  special = false
}

resource "aws_secretsmanager_secret" "internal_api_token" {
  name                    = local.names.internal_api_token
  description             = "Shared token for service-to-service /internal/* calls (x-internal-token)"
  recovery_window_in_days = var.recovery_window_in_days

  tags = var.tags
}

resource "aws_secretsmanager_secret_version" "internal_api_token" {
  secret_id     = aws_secretsmanager_secret.internal_api_token.id
  secret_string = random_password.internal_api_token.result
}

# -------------------------------------------------------------------------------------------------
# AES-256-GCM key for webhook secrets at rest (integration-service): 32 random bytes, base64
# -------------------------------------------------------------------------------------------------
resource "random_id" "integration_encryption_key" {
  byte_length = 32
}

resource "aws_secretsmanager_secret" "integration_encryption_key" {
  name                    = local.names.integration_encryption
  description             = "AES-256-GCM key (base64) protecting partner webhook secrets in integration_db"
  recovery_window_in_days = var.recovery_window_in_days

  tags = var.tags
}

resource "aws_secretsmanager_secret_version" "integration_encryption_key" {
  secret_id     = aws_secretsmanager_secret.integration_encryption_key.id
  secret_string = random_id.integration_encryption_key.b64_std
}

# -------------------------------------------------------------------------------------------------
# Per-service database credentials (database-per-service, one login role each)
# The db-bootstrap ECS task creates the roles with exactly these passwords.
# -------------------------------------------------------------------------------------------------
resource "random_password" "db" {
  for_each = var.db_users

  length  = 32
  special = false
}

resource "aws_secretsmanager_secret" "db" {
  for_each = var.db_users

  name                    = "${var.secret_prefix}/db/${each.value}"
  description             = "PostgreSQL credentials of the ${each.key}-service (role ${each.value})"
  recovery_window_in_days = var.recovery_window_in_days

  tags = var.tags
}

resource "aws_secretsmanager_secret_version" "db" {
  for_each = var.db_users

  secret_id = aws_secretsmanager_secret.db[each.key].id
  secret_string = jsonencode({
    username = each.value
    password = random_password.db[each.key].result
  })
}

# -------------------------------------------------------------------------------------------------
# CloudFront -> ALB origin verification header. The ALB only forwards requests that carry
# X-Origin-Verify: <this value>, so even someone who finds the ALB DNS name (and passes the
# prefix-list security group, i.e. another CloudFront distribution) cannot reach the services.
# -------------------------------------------------------------------------------------------------
resource "random_password" "origin_verify" {
  length  = 40
  special = false
}

resource "aws_secretsmanager_secret" "origin_verify" {
  name                    = local.names.cloudfront_origin_verify
  description             = "Value of the X-Origin-Verify header that CloudFront sends to the ALB"
  recovery_window_in_days = var.recovery_window_in_days

  tags = var.tags
}

resource "aws_secretsmanager_secret_version" "origin_verify" {
  secret_id     = aws_secretsmanager_secret.origin_verify.id
  secret_string = random_password.origin_verify.result
}

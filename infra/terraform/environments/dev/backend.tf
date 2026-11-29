# Remote state in S3 (bucket created by infra/terraform/bootstrap). The configuration is PARTIAL on
# purpose: bucket / key / region differ per account, so they are supplied at init time:
#
#   terraform init -backend-config=backend.hcl        (copy backend.hcl.example -> backend.hcl first)
#
# CI / validation without AWS access uses `terraform init -backend=false`.
terraform {
  backend "s3" {}
}

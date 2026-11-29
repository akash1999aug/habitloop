#!/usr/bin/env bash
# Tear down the whole HabitLoop AWS stack (everything created by environments/dev).
#
#   infra/scripts/destroy.sh            # asks for confirmation
#   infra/scripts/destroy.sh --yes      # non-interactive
#
# What happens:
#   * the S3 asset bucket and the ECR repositories are emptied automatically (force_destroy / force_delete)
#   * RDS is deleted WITHOUT a final snapshot when db_skip_final_snapshot = true (the dev default), and
#     refuses to be deleted while db_deletion_protection = true (set it to false and apply first)
#   * secrets are deleted immediately when secret_recovery_window_days = 0 (the dev default)
#   * CloudFront deletion takes ~10-15 minutes
# The Terraform STATE bucket (infra/terraform/bootstrap) is NOT touched; delete it separately with
#   terraform -chdir=infra/terraform/bootstrap destroy        (after setting force_destroy = true)
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: infra/scripts/destroy.sh [options]

Options:
  --env-dir DIR     Terraform root module (default: infra/terraform/environments/dev)
  --var-file FILE   Extra -var-file (terraform.tfvars of the env dir is loaded automatically)
  --yes             Skip the confirmation prompt
  -h, --help        Show this help
EOF
}

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_DIR="${REPO_ROOT}/infra/terraform/environments/dev"
VAR_FILE=""
ASSUME_YES=0

while [ $# -gt 0 ]; do
  case "$1" in
    --env-dir) ENV_DIR="$(cd "$2" && pwd)"; shift 2 ;;
    --var-file) VAR_FILE="$2"; shift 2 ;;
    --yes) ASSUME_YES=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

command -v terraform >/dev/null 2>&1 || { echo "missing required tool: terraform" >&2; exit 1; }
[ -f "${ENV_DIR}/backend.hcl" ] || { echo "missing ${ENV_DIR}/backend.hcl" >&2; exit 1; }

tf() { terraform -chdir="$ENV_DIR" "$@"; }

# terraform.tfvars of the env dir is loaded automatically. image_tag is a required variable but
# irrelevant for destroy.
TF_VARS=()
if [ -n "$VAR_FILE" ]; then
  TF_VARS+=(-var-file "$(cd "$(dirname "$VAR_FILE")" && pwd)/$(basename "$VAR_FILE")")
fi
TF_VARS+=(-var "image_tag=destroy")

tf init -input=false -backend-config=backend.hcl

echo "This will DESTROY the HabitLoop stack defined in ${ENV_DIR}:"
tf output -raw app_url 2>/dev/null && echo || true
if [ "$ASSUME_YES" -ne 1 ]; then
  read -r -p "Type 'destroy' to continue: " answer
  [ "$answer" = "destroy" ] || { echo "aborted"; exit 1; }
fi

tf destroy -input=false -auto-approve "${TF_VARS[@]}"
echo "==> stack destroyed"

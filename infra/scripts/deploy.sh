#!/usr/bin/env bash
# Two-phase deployment of HabitLoop to AWS.
#
#   1. terraform apply -target=module.ecr      -> private image repositories exist
#   2. push-images.sh                          -> docker build + push of all 8 images (tag = git short SHA)
#   3. terraform apply -var image_tag=<tag>    -> the rest: VPC, RDS, ECS services, ALB, CloudFront, ...
#   4. db-bootstrap ECS task                   -> databases + roles on RDS (idempotent), waits for it
#   5. aws ecs update-service --force-new-deployment (all services) + wait until stable
#   6. build the SvelteKit assets, aws s3 sync (long cache for _app/immutable/*), CloudFront invalidation
#   7. smoke test
#
# Why two terraform phases? ECS services and the Lambda function need their images to exist in ECR, and
# ECR repositories are created by Terraform itself.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: infra/scripts/deploy.sh [options]

Options:
  --tag TAG            Image tag (default: $IMAGE_TAG, else git short SHA)
  --env-dir DIR        Terraform root module (default: infra/terraform/environments/dev)
  --var-file FILE      Extra -var-file for terraform (terraform.tfvars of the env dir is loaded automatically)
  --auto-approve       Do not ask for confirmation before terraform apply
  --skip-images        Do not build / push images (the tag must already exist in ECR)
  --skip-bootstrap     Do not run the db-bootstrap task
  --skip-assets        Do not build / upload the SvelteKit static assets
  -h, --help           Show this help

Environment: AWS_REGION / AWS_PROFILE select the account and region. Keep AWS_REGION equal to the
aws_region variable of the stack (default us-east-1) - the script reads the region from the Terraform
outputs once they exist and from AWS_REGION before that.

Prerequisites: aws CLI v2 (credentials), terraform >= 1.10, docker, node + npm, git, curl.
First time only: create the state bucket (infra/terraform/bootstrap) and copy
environments/dev/backend.hcl.example to backend.hcl.
EOF
}

TAG="${IMAGE_TAG:-}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_DIR="${REPO_ROOT}/infra/terraform/environments/dev"
VAR_FILE=""
AUTO_APPROVE=""
SKIP_IMAGES=0
SKIP_BOOTSTRAP=0
SKIP_ASSETS=0

while [ $# -gt 0 ]; do
  case "$1" in
    --tag) TAG="$2"; shift 2 ;;
    --env-dir) ENV_DIR="$(cd "$2" && pwd)"; shift 2 ;;
    --var-file) VAR_FILE="$2"; shift 2 ;;
    --auto-approve) AUTO_APPROVE="-auto-approve"; shift ;;
    --skip-images) SKIP_IMAGES=1; shift ;;
    --skip-bootstrap) SKIP_BOOTSTRAP=1; shift ;;
    --skip-assets) SKIP_ASSETS=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

for tool in aws terraform git curl; do
  command -v "$tool" >/dev/null 2>&1 || { echo "missing required tool: $tool" >&2; exit 1; }
done
[ "$SKIP_IMAGES" -eq 1 ] || command -v docker >/dev/null 2>&1 || { echo "missing required tool: docker" >&2; exit 1; }
[ "$SKIP_ASSETS" -eq 1 ] || command -v npm >/dev/null 2>&1 || { echo "missing required tool: npm" >&2; exit 1; }

cd "$REPO_ROOT"

# ---- image tag (immutable ECR tags: never reuse a tag for different content) -----------------------
if [ -z "$TAG" ]; then
  TAG="$(git rev-parse --short=8 HEAD)"
  [ -z "$(git status --porcelain)" ] || TAG="${TAG}-dirty-$(date +%Y%m%d%H%M%S)"
fi
export IMAGE_TAG="$TAG"
echo "==> deploying image tag: ${TAG}"

# ---- terraform plumbing ----------------------------------------------------------------------------
tf() { terraform -chdir="$ENV_DIR" "$@"; }

# terraform.tfvars of the env dir is loaded automatically. An explicit --var-file comes next and the
# image tag LAST, so nothing in a var file can override the tag that was just pushed.
TF_VARS=()
if [ -n "$VAR_FILE" ]; then
  TF_VARS+=(-var-file "$(cd "$(dirname "$VAR_FILE")" && pwd)/$(basename "$VAR_FILE")")
fi
TF_VARS+=(-var "image_tag=${TAG}")

if [ ! -f "${ENV_DIR}/backend.hcl" ]; then
  echo "missing ${ENV_DIR}/backend.hcl - copy backend.hcl.example and fill in the state bucket" >&2
  exit 1
fi
echo "==> terraform init"
tf init -input=false -backend-config=backend.hcl

# ---- phase 1: ECR repositories ---------------------------------------------------------------------
echo "==> phase 1: terraform apply -target=module.ecr"
tf apply -input=false ${AUTO_APPROVE} -target=module.ecr "${TF_VARS[@]}"

AWS_REGION="$(tf output -raw aws_region 2>/dev/null || echo "${AWS_REGION:-${AWS_DEFAULT_REGION:-us-east-1}}")"
export AWS_REGION AWS_DEFAULT_REGION="$AWS_REGION"

# ---- build + push images ---------------------------------------------------------------------------
if [ "$SKIP_IMAGES" -eq 0 ]; then
  echo "==> building and pushing images"
  "${REPO_ROOT}/infra/scripts/push-images.sh"
else
  echo "==> --skip-images: assuming ${TAG} already exists in every repository"
fi

# ---- phase 2: everything else ----------------------------------------------------------------------
echo "==> phase 2: terraform apply (full stack)"
tf apply -input=false ${AUTO_APPROVE} "${TF_VARS[@]}"

CLUSTER="$(tf output -raw ecs_cluster_name)"
BUCKET="$(tf output -raw frontend_bucket)"
DISTRIBUTION_ID="$(tf output -raw cloudfront_distribution_id)"
APP_URL="$(tf output -raw app_url)"
SERVICES="$(tf output -json ecs_service_names | tr -d '[]" \n' | tr ',' ' ')"

# ---- database bootstrap (databases + least-privilege roles on RDS) ---------------------------------
if [ "$SKIP_BOOTSTRAP" -eq 0 ]; then
  echo "==> running the db-bootstrap task"
  RUN_TASK_CMD="$(tf output -raw db_bootstrap_run_task_command)"
  TASK_ARN="$(eval "${RUN_TASK_CMD} --query 'tasks[0].taskArn' --output text")"
  echo "    task: ${TASK_ARN}"
  aws ecs wait tasks-stopped --cluster "$CLUSTER" --tasks "$TASK_ARN"
  EXIT_CODE="$(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$TASK_ARN" \
    --query 'tasks[0].containers[0].exitCode' --output text)"
  if [ "$EXIT_CODE" != "0" ]; then
    echo "db-bootstrap failed (exit code ${EXIT_CODE}). Logs: aws logs tail /ecs/habitloop/db-bootstrap --since 15m" >&2
    exit 1
  fi
  echo "    db-bootstrap finished successfully"
fi

# ---- roll the services (they could not reach their databases before the bootstrap) -----------------
echo "==> forcing a new deployment of: ${SERVICES}"
for service in $SERVICES; do
  aws ecs update-service --cluster "$CLUSTER" --service "$service" --force-new-deployment \
    --query 'service.serviceName' --output text >/dev/null
  echo "    ${service}: new deployment started"
done
echo "==> waiting for the services to become stable (up to ~10 minutes)"
# shellcheck disable=SC2086
aws ecs wait services-stable --cluster "$CLUSTER" --services $SERVICES

# ---- static assets ---------------------------------------------------------------------------------
if [ "$SKIP_ASSETS" -eq 0 ]; then
  echo "==> building the SvelteKit app"
  npm ci
  npm run build -w @habitloop/contracts -w @habitloop/ui -w @habitloop/web

  CLIENT_DIR="${REPO_ROOT}/frontend/web/build/client"
  [ -d "$CLIENT_DIR" ] || { echo "missing ${CLIENT_DIR} - did the web build succeed?" >&2; exit 1; }

  echo "==> uploading static assets to s3://${BUCKET}"
  # Fingerprinted files never change: cache for a year. Old builds stay (browsers with an old page may still need them).
  if [ -d "${CLIENT_DIR}/_app/immutable" ]; then
    aws s3 sync "${CLIENT_DIR}/_app/immutable" "s3://${BUCKET}/_app/immutable" \
      --cache-control "public,max-age=31536000,immutable" --only-show-errors
  fi
  # Everything else (favicon, robots.txt, _app/version.json): short cache, remove stale files.
  aws s3 sync "$CLIENT_DIR" "s3://${BUCKET}/" \
    --exclude "_app/immutable/*" --delete \
    --cache-control "public,max-age=300" --only-show-errors

  echo "==> invalidating the CloudFront cache"
  aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION_ID" --paths "/*" \
    --query 'Invalidation.Id' --output text
fi

# ---- smoke test ------------------------------------------------------------------------------------
echo "==> smoke test: ${APP_URL}"
for path in "/" "/onboarding"; do
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 "${APP_URL}${path}" || true)"
  echo "    GET ${path} -> HTTP ${code}"
done

cat <<EOF

HabitLoop is deployed.
  App:        ${APP_URL}
  Dashboard:  $(tf output -raw dashboard_url)
  Image tag:  ${TAG}
EOF

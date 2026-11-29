#!/usr/bin/env bash
# Build the 8 HabitLoop container images from the repository root and push them to Amazon ECR.
#
#   infra/scripts/push-images.sh                 # tag = git short SHA (or $IMAGE_TAG)
#   IMAGE_TAG=v1.2.0 infra/scripts/push-images.sh
#   IMAGES="user-service web" infra/scripts/push-images.sh      # subset
#
# Prerequisites: docker (BuildKit), aws CLI v2 with credentials, the ECR repositories must exist
# (deploy.sh creates them first with `terraform apply -target=module.ecr`).
#
# ECR tags are IMMUTABLE: an image whose tag already exists in the repository is skipped, so the
# script is safe to re-run with the same tag.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: push-images.sh [-h|--help]

Environment variables:
  IMAGE_TAG     Image tag (default: git short SHA; "-dirty-<timestamp>" is appended when the working
                tree has uncommitted changes so that an immutable tag is never reused for other content)
  AWS_REGION    Region of the registry (default: AWS_DEFAULT_REGION or us-east-1)
  ECR_PREFIX    ECR namespace (default: habitloop -> habitloop/user-service)
  IMAGES        Space separated subset of images to build (default: all 8)
  PLATFORM      Target platform (default: linux/amd64 - matches the X86_64 Fargate / Lambda settings)

Images -> Dockerfile (build context is always the repository root):
  user-service, activity-service, challenge-service,
  integration-service, analytics-service, recommendation-service   services/<name>/Dockerfile
  web                                                              frontend/web/Dockerfile
  partner-event-processor                                          lambdas/partner-event-processor/Dockerfile
EOF
}

case "${1:-}" in
  -h | --help) usage; exit 0 ;;
esac

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

AWS_REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-us-east-1}}"
ECR_PREFIX="${ECR_PREFIX:-habitloop}"
PLATFORM="${PLATFORM:-linux/amd64}"
ALL_IMAGES="user-service activity-service challenge-service integration-service analytics-service recommendation-service web partner-event-processor"
IMAGES="${IMAGES:-$ALL_IMAGES}"

dockerfile_for() {
  case "$1" in
    user-service | activity-service | challenge-service | integration-service | analytics-service | recommendation-service)
      echo "services/$1/Dockerfile" ;;
    web) echo "frontend/web/Dockerfile" ;;
    partner-event-processor) echo "lambdas/partner-event-processor/Dockerfile" ;;
    *) echo "unknown image: $1" >&2; return 1 ;;
  esac
}

# ---- tag -------------------------------------------------------------------------------------------
if [ -z "${IMAGE_TAG:-}" ]; then
  IMAGE_TAG="$(git rev-parse --short=8 HEAD)"
  if [ -n "$(git status --porcelain)" ]; then
    IMAGE_TAG="${IMAGE_TAG}-dirty-$(date +%Y%m%d%H%M%S)"
  fi
fi
echo "==> image tag: ${IMAGE_TAG}"

# ---- registry login --------------------------------------------------------------------------------
ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
REGISTRY="${ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"
echo "==> logging in to ${REGISTRY}"
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$REGISTRY"

# ---- build + push ----------------------------------------------------------------------------------
for image in $IMAGES; do
  dockerfile="$(dockerfile_for "$image")"
  repository="${ECR_PREFIX}/${image}"
  uri="${REGISTRY}/${repository}:${IMAGE_TAG}"

  if aws ecr describe-images --region "$AWS_REGION" --repository-name "$repository" \
    --image-ids "imageTag=${IMAGE_TAG}" >/dev/null 2>&1; then
    echo "==> ${repository}:${IMAGE_TAG} already exists (immutable tag) - skipping"
    continue
  fi

  echo "==> building ${image} (${dockerfile})"
  # --provenance=false: a plain single-platform manifest (Lambda rejects OCI image indexes / attestations).
  docker build \
    --platform "$PLATFORM" \
    --provenance=false \
    -f "$dockerfile" \
    -t "$uri" \
    .

  echo "==> pushing ${uri}"
  docker push "$uri"
done

echo "==> done: tag ${IMAGE_TAG}"

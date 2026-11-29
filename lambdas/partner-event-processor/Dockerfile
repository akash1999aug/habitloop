# partner-event-processor Lambda container image (pushed to ECR in AWS, run on the Lambda Runtime
# Interface Emulator locally).
#
# Build context = repository root:
#   docker build -f lambdas/partner-event-processor/Dockerfile -t habitloop/partner-event-processor .

# ---- build: install only this workspace's dependencies, compile, bundle with esbuild --------------
FROM node:24-alpine AS build
WORKDIR /repo

# Manifests first so the dependency layer is cached until a package.json / the lockfile changes.
# Workspaces that are not part of this build are simply absent; `npm ci` ignores them.
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY lambdas/partner-event-processor/package.json lambdas/partner-event-processor/
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline --fetch-retries=5 --fetch-retry-maxtimeout=120000 --workspace @habitloop/partner-event-processor --include-workspace-root=false

COPY packages/contracts packages/contracts
COPY lambdas/partner-event-processor lambdas/partner-event-processor
# contracts must be built first: the Lambda imports its compiled output (typecheck + bundle).
RUN npm run build -w @habitloop/contracts \
 && npm run build -w @habitloop/partner-event-processor

# ---- runtime: AWS Lambda Node.js 24 base image + the single self-contained bundle ----------------
FROM public.ecr.aws/lambda/nodejs:24
COPY --from=build /repo/lambdas/partner-event-processor/dist/handler.mjs ${LAMBDA_TASK_ROOT}/handler.mjs
CMD ["handler.handler"]

# syntax=docker/dockerfile:1.7
# HabitLoop integration-service image. Build context = repository root:
#   docker build -f services/integration-service/Dockerfile -t habitloop/integration-service .
ARG NODE_IMAGE=node:24-alpine

# ---------------------------------------------------------------------------------------------
# Workspace manifests only (keeps the npm layers cacheable)
# ---------------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS manifests
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/common/package.json packages/common/
COPY packages/ui/package.json packages/ui/
COPY services/user-service/package.json services/user-service/
COPY services/activity-service/package.json services/activity-service/
COPY services/challenge-service/package.json services/challenge-service/
COPY services/integration-service/package.json services/integration-service/
COPY services/analytics-service/package.json services/analytics-service/
COPY services/recommendation-service/package.json services/recommendation-service/
COPY lambdas/partner-event-processor/package.json lambdas/partner-event-processor/
COPY tools/eventbridge-local/package.json tools/eventbridge-local/
COPY tools/seed/package.json tools/seed/
COPY frontend/web/package.json frontend/web/

# ---------------------------------------------------------------------------------------------
# Production dependencies of this service only
# ---------------------------------------------------------------------------------------------
FROM manifests AS prod-deps
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline --fetch-retries=5 --fetch-retry-maxtimeout=120000 --omit=dev --workspace @habitloop/integration-service --include-workspace-root=false --no-audit --no-fund

# ---------------------------------------------------------------------------------------------
# Compile shared packages + service
# ---------------------------------------------------------------------------------------------
FROM manifests AS build
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline --fetch-retries=5 --fetch-retry-maxtimeout=120000 --workspace @habitloop/contracts --workspace @habitloop/common --workspace @habitloop/integration-service \
      --include-workspace-root=false --no-audit --no-fund
COPY packages/contracts packages/contracts
COPY packages/common packages/common
COPY services/integration-service services/integration-service
RUN npm run build --workspace @habitloop/contracts --workspace @habitloop/common --workspace @habitloop/integration-service

# ---------------------------------------------------------------------------------------------
# Runtime image (non-root, no build tooling, no sources)
# ---------------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=3004 \
    NODE_OPTIONS=--enable-source-maps
WORKDIR /app
COPY --from=prod-deps --chown=node:node /repo/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=build --chown=node:node /repo/packages/contracts/dist ./packages/contracts/dist
COPY --from=build --chown=node:node /repo/packages/common/package.json ./packages/common/package.json
COPY --from=build --chown=node:node /repo/packages/common/dist ./packages/common/dist
COPY --from=build --chown=node:node /repo/services/integration-service/package.json ./services/integration-service/package.json
COPY --from=build --chown=node:node /repo/services/integration-service/dist ./services/integration-service/dist
USER node
EXPOSE 3004
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "services/integration-service/dist/main.js"]

# Local Amazon EventBridge emulator (docker-compose service `eventbridge`, port 4010).
#
# Build context = repository root:
#   docker build -f tools/eventbridge-local/Dockerfile -t habitloop/eventbridge-local .
#
# The routing rules are NOT baked in: mount infra/events/rules.json at /config/rules.json (read-only).

# ---- deps: production dependencies only ------------------------------------------------------------
FROM node:24-alpine AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY tools/eventbridge-local/package.json tools/eventbridge-local/
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline --fetch-retries=5 --fetch-retry-maxtimeout=120000 --workspace @habitloop/eventbridge-local --include-workspace-root=false --omit=dev

# ---- build: full install (TypeScript) + compile -----------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY tools/eventbridge-local/package.json tools/eventbridge-local/
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline --fetch-retries=5 --fetch-retry-maxtimeout=120000 --workspace @habitloop/eventbridge-local --include-workspace-root=false
COPY tools/eventbridge-local tools/eventbridge-local
RUN npm run build -w @habitloop/eventbridge-local

# ---- runtime ---------------------------------------------------------------------------------------
FROM node:24-alpine
ENV NODE_ENV=production \
    PORT=4010 \
    RULES_FILE=/config/rules.json
WORKDIR /repo/tools/eventbridge-local
COPY --from=deps /repo/node_modules /repo/node_modules
COPY --from=build /repo/tools/eventbridge-local/package.json ./package.json
COPY --from=build /repo/tools/eventbridge-local/dist ./dist
USER node
EXPOSE 4010
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=5 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/health" || exit 1
CMD ["node", "dist/server.js"]

# syntax=docker/dockerfile:1.7
# HabitLoop web (SvelteKit SSR + form actions, adapter-node). Build context = repository root:
#   docker build -f frontend/web/Dockerfile -t habitloop/web .
# The hashed client assets (build/client/_app/immutable) are also synced to S3/CloudFront by the deploy pipeline.
ARG NODE_IMAGE=node:24-alpine

FROM ${NODE_IMAGE} AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/ui/package.json packages/ui/
COPY frontend/web/package.json frontend/web/
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline --fetch-retries=5 --fetch-retry-maxtimeout=120000 --workspace @habitloop/contracts --workspace @habitloop/ui --workspace @habitloop/web \
      --include-workspace-root=false --no-audit --no-fund
COPY packages/contracts packages/contracts
COPY packages/ui packages/ui
COPY frontend/web frontend/web
RUN npm run build --workspace @habitloop/contracts --workspace @habitloop/ui --workspace @habitloop/web

# Runtime: adapter-node bundles every dependency, so only the build output is needed.
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /repo/frontend/web/package.json ./package.json
COPY --from=build --chown=node:node /repo/frontend/web/build ./build
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=15s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "build"]

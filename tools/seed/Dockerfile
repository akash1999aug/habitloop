# syntax=docker/dockerfile:1.7
# One-off demo data loader:  docker compose --profile seed run --rm seed
ARG NODE_IMAGE=node:24-alpine

FROM ${NODE_IMAGE} AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY tools/seed/package.json tools/seed/
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline --fetch-retries=5 --fetch-retry-maxtimeout=120000 --workspace @habitloop/contracts --workspace @habitloop/seed --include-workspace-root=false --no-audit --no-fund
COPY packages/contracts packages/contracts
COPY tools/seed tools/seed
RUN npm run build --workspace @habitloop/contracts --workspace @habitloop/seed

FROM ${NODE_IMAGE}
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /repo/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=build /repo/packages/contracts/dist ./packages/contracts/dist
COPY --from=build /repo/tools/seed/package.json ./tools/seed/package.json
COPY --from=build /repo/tools/seed/dist ./tools/seed/dist
RUN mkdir -p node_modules/@habitloop && ln -s ../../packages/contracts node_modules/@habitloop/contracts
USER node
CMD ["node", "tools/seed/dist/seed.js"]

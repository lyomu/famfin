# FamFin production images. One file, four targets: api, worker, web, migrate.
#   docker build -f infra/Dockerfile --target api    -t famfin-api:<tag> .
#   docker build -f infra/Dockerfile --target worker  -t famfin-worker:<tag> .
#   docker build -f infra/Dockerfile --target web     -t famfin-web:<tag> .
#   docker build -f infra/Dockerfile --target migrate -t famfin-migrate:<tag> .
# Base images are pinned by digest (resolved 2026-12-15); refresh deliberately, not by re-pulling a tag. The deployment
# repo pins the built images by digest too. Nothing here carries
# secrets: all configuration is read from the process environment at run time.

ARG NODE_IMAGE=node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
ARG NODE_RUNTIME_IMAGE=node:22-alpine@sha256:2dcba0c1231f6aeb65339ab6c76a46f4c1e5f697de5a48243abdcbf50edbc498
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.27-alpine@sha256:65e3e85dbaed8ba248841d9d58a899b6197106c23cb0ff1a132b7bfe0547e4c0

# ---- full install + build (api, worker, web, packages) ----
FROM ${NODE_IMAGE} AS build
ENV CI=true
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/mail/package.json packages/mail/
RUN pnpm install --frozen-lockfile
COPY apps apps
COPY packages packages
RUN pnpm -r build

# ---- production dependencies only, for api + worker ----
FROM ${NODE_IMAGE} AS prod-deps
ENV CI=true
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/mail/package.json packages/mail/
# @prisma/client lists the prisma CLI and typescript as optional peers and the lockfile resolves them, which pulls the CLI,
# Prisma Studio, engines, pglite, effect, react and typescript (~300 MB) into a --prod install. The generated client with
# the pg adapter needs none of them at run time, so they are removed here. The image start-up check catches a wrong prune.
RUN pnpm install --frozen-lockfile --prod --filter "@famfin/api..." --filter "@famfin/worker..." --store-dir /pnpm-store \
 && rm -rf /pnpm-store \
 && cd node_modules/.pnpm \
 && rm -rf prisma@* @prisma+studio-core@* @prisma+engines@* @prisma+config@* @prisma+dev@* @electric-sql+pglite@* \
           typescript@* effect@* react@* react-dom@* \
 && cd /app && find . -xtype l -delete 2>/dev/null || true \
 && find node_modules/.pnpm/@prisma+client*/node_modules/@prisma/client/runtime -type f \
      \( -name '*mysql*' -o -name '*sqlite*' -o -name '*sqlserver*' -o -name '*cockroachdb*' \) -delete

# ---- shared runtime layout for api and worker ----
FROM ${NODE_RUNTIME_IMAGE} AS runtime-base
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/package.json ./package.json
COPY --from=prod-deps /app/packages ./packages
COPY --from=build /app/packages/config/dist ./packages/config/dist
COPY --from=build /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=build /app/packages/db/dist ./packages/db/dist
COPY --from=build /app/packages/mail/dist ./packages/mail/dist
USER 10001:10001

FROM runtime-base AS api
COPY --from=prod-deps /app/apps/api ./apps/api
COPY --from=build /app/apps/api/dist ./apps/api/dist
WORKDIR /app/apps/api
EXPOSE 3000
CMD ["node", "dist/main.js"]

FROM runtime-base AS worker
COPY --from=prod-deps /app/apps/worker ./apps/worker
COPY --from=build /app/apps/worker/dist ./apps/worker/dist
WORKDIR /app/apps/worker
CMD ["node", "dist/main.js"]

# ---- static web ----
FROM ${NGINX_IMAGE} AS web
COPY infra/docker/web-nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080

# ---- one-shot migration job: `prisma migrate deploy` with the owner/migration role, never the runtime role ----
# Only the db package and the Prisma CLI: no apps, no build output.
FROM ${NODE_RUNTIME_IMAGE} AS migrate
ENV CI=true NODE_ENV=production
RUN apk add --no-cache openssl \
 && corepack enable && corepack prepare pnpm@9.15.9 --activate
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/db/package.json packages/db/
# A filtered install still installs the repo root's dev tools (eslint, playwright, prettier, ...); `migrate deploy` needs
# none of them. The Prisma CLI loads Studio and friends at start-up, so those must stay. The pnpm store (a second copy
# of every package) is deleted in the same layer.
RUN pnpm install --frozen-lockfile --prod=false --filter "@famfin/db" --store-dir /pnpm-store \
 && rm -rf /pnpm-store node_modules/@eslint node_modules/@eslint-community node_modules/@playwright \
           node_modules/@typescript-eslint node_modules/@types node_modules/eslint* node_modules/globals \
           node_modules/pg node_modules/playwright-core node_modules/prettier node_modules/typescript* \
 && cd node_modules/.pnpm \
 && rm -rf @eslint* @playwright* @typescript-eslint* eslint* playwright* prettier@* typescript-eslint@* \
 && cd /app && find . -xtype l -delete 2>/dev/null || true
COPY packages/db/prisma packages/db/prisma
COPY packages/db/prisma.config.ts packages/db/
RUN chown -R node:node /app/packages/db
WORKDIR /app/packages/db
USER node
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

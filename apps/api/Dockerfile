# syntax=docker/dockerfile:1.7

# ---------------------------------------------------------------------------
# API image — multi-stage.
#
# The build stage needs the whole monorepo (the API compiles against
# `@analytics/shared`), but the runtime stage must not ship TypeScript sources,
# dev dependencies, or a compiler. Splitting them is what keeps the final image
# to the runtime closure rather than the build closure.
# ---------------------------------------------------------------------------

# Pinned to a major, on Alpine: the API has no native dependencies that need glibc,
# and Alpine is roughly a fifth the size of the Debian variant.
FROM node:22-alpine AS base
# `dumb-init` reaps zombies and forwards signals. Without an init, PID 1 is Node,
# which does not forward SIGTERM to children — so graceful shutdown never runs and
# the orchestrator resorts to SIGKILL.
RUN apk add --no-cache dumb-init
WORKDIR /repo

# ---------------------------------------------------------------------------
# deps — install once, cached on lockfile content alone
# ---------------------------------------------------------------------------
FROM base AS deps
# Only the manifests are copied first. Source changes then do not invalidate this
# layer, so a code-only rebuild skips the install entirely.
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
# `npm ci` installs exactly the lockfile — a build must never silently resolve a
# different version than was tested.
RUN npm ci --ignore-scripts

# ---------------------------------------------------------------------------
# build — compile shared, then the API
# ---------------------------------------------------------------------------
FROM base AS build
COPY --from=deps /repo/node_modules ./node_modules
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
# Shared first: the API's declaration resolution depends on its emitted output.
RUN npm run build --workspace @analytics/shared \
 && npm run build --workspace @analytics/api

# ---------------------------------------------------------------------------
# prod-deps — the runtime closure only
# ---------------------------------------------------------------------------
FROM base AS prod-deps
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
# `--omit=dev` drops TypeScript, Vitest, and the type packages — the bulk of the
# dependency tree, none of which is needed to run compiled JavaScript.
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# ---------------------------------------------------------------------------
# runtime
# ---------------------------------------------------------------------------
FROM base AS runtime
ENV NODE_ENV=production
# Caps the heap below the container limit. Without it Node sizes the heap from the
# host's total memory and gets OOM-killed by the cgroup instead of running GC.
ENV NODE_OPTIONS=--max-old-space-size=768

COPY --from=prod-deps /repo/node_modules ./node_modules
COPY --from=build /repo/packages/shared/dist ./packages/shared/dist
COPY --from=build /repo/packages/shared/package.json ./packages/shared/
COPY --from=build /repo/apps/api/dist ./apps/api/dist
COPY --from=build /repo/apps/api/package.json ./apps/api/

# `node` is a non-root user Alpine's Node image already provides. Running as root
# means a container escape starts with root on the host namespace.
USER node

EXPOSE 4000

# Uses the API's own health endpoint, which reports MongoDB reachability — so the
# check fails when the service is genuinely unable to serve, not merely when the
# port is open.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "apps/api/dist/main.js"]

# syntax=docker/dockerfile:1.7

# ---------------------------------------------------------------------------
# Web image — multi-stage, Next.js standalone output.
#
# `output: 'standalone'` makes Next trace the exact module graph the server needs
# and emit a self-contained bundle. Copying that instead of `node_modules` takes the
# runtime image from hundreds of megabytes to tens.
# ---------------------------------------------------------------------------

FROM node:22-alpine AS base
RUN apk add --no-cache dumb-init
WORKDIR /repo

FROM base AS deps
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
RUN npm ci --ignore-scripts

FROM base AS build
COPY --from=deps /repo/node_modules ./node_modules
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/web ./apps/web

# NEXT_PUBLIC_* values are inlined into the client bundle at build time, not read at
# runtime, so they must be present here. That also means an image built for one
# environment cannot be promoted to another without a rebuild — which is why these
# are build args rather than runtime env.
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ARG NEXT_PUBLIC_SOCKET_URL=http://localhost:4000
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_SOCKET_URL=$NEXT_PUBLIC_SOCKET_URL
ENV NEXT_TELEMETRY_DISABLED=1

RUN npm run build --workspace @analytics/shared \
 && npm run build --workspace @analytics/web

FROM base AS runtime
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# The standalone bundle carries its own minimal node_modules, traced from actual
# imports. `static` and `public` are not part of the trace and must be copied
# alongside it or every asset 404s.
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
# Path reflects the monorepo layout the standalone output preserves.
CMD ["node", "apps/web/server.js"]

# syntax=docker/dockerfile:1
#
# HOPE Club ERP — staff portal. Build from the REPOSITORY ROOT:
#
#   docker build -f front-end/Dockerfile -t hope-erp/portal .
#
# Runs Next.js' standalone server as a non-root user. Configuration is read at run time
# (API_INTERNAL_URL, PORTAL_ORIGIN, STORAGE_PUBLIC_HOST, MAP_TILE_URL). The public release ID is baked in.
# Base images are pinned by digest: see the note in backend/Dockerfile.
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
ARG RUNTIME_IMAGE=gcr.io/distroless/nodejs24-debian12:nonroot@sha256:14d42e2511532589a7c7e01a753667a74fcc96266e137e8125006b87b0c32d0a

FROM ${NODE_IMAGE} AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY backend/package.json backend/
COPY front-end/package.json front-end/
RUN npm ci --ignore-scripts --workspace front-end --workspace packages/shared --include-workspace-root
COPY packages/shared packages/shared
COPY front-end front-end
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_OUTPUT=standalone
RUN npm run build --workspace front-end

FROM ${RUNTIME_IMAGE} AS portal
WORKDIR /app
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
# Keep idle connections from Caddy open longer than Caddy does (Node's default is 5 s): otherwise
# Caddy can reuse a connection the portal has just closed and the visitor gets a 502. Same as the API.
ENV KEEP_ALIVE_TIMEOUT=65000
# The standalone output mirrors the monorepo layout: the server is front-end/server.js.
COPY --from=build /repo/front-end/.next/standalone ./
COPY --from=build /repo/front-end/.next/static ./front-end/.next/static
COPY --from=build /repo/front-end/public ./front-end/public
USER nonroot
EXPOSE 3000
CMD ["front-end/server.js"]

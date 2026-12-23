# syntax=docker/dockerfile:1
#
# HOPE Club ERP — backend images. Build from the REPOSITORY ROOT:
#
#   docker build -f backend/Dockerfile --target api     -t hope-erp/api     .
#   docker build -f backend/Dockerfile --target worker  -t hope-erp/worker  .
#   docker build -f backend/Dockerfile --target migrate -t hope-erp/migrate .
#
# All three run as a non-root user and carry no compiler, package manager cache or dev tooling.
# Base images are pinned by digest (security assessment SEC-009): a rebuild of a release uses the
# same bases. To update one: `docker buildx imagetools inspect <image>:<tag>`, review, replace
# the digest here and in front-end/Dockerfile. The tag is kept beside it for readers only.
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
ARG RUNTIME_IMAGE=gcr.io/distroless/nodejs24-debian12:nonroot@sha256:14d42e2511532589a7c7e01a753667a74fcc96266e137e8125006b87b0c32d0a
# Must match the `playwright` version in backend/package.json: it ships the matching Chromium.
ARG PLAYWRIGHT_IMAGE=mcr.microsoft.com/playwright:v1.65.1-noble@sha256:1507cbfc550a63a6b7396791ca4f00df17beb56342d2447b3f106c306f525579

# ---------- build: bundle TypeScript to dist/ --------------------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY backend/package.json backend/
COPY front-end/package.json front-end/
RUN npm ci --ignore-scripts --workspace backend --workspace packages/shared --include-workspace-root
COPY packages/shared packages/shared
COPY backend backend
RUN npm run build --workspace backend

# ---------- deps: production node_modules only ------------------------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY backend/package.json backend/
COPY front-end/package.json front-end/
RUN npm ci --omit=dev --ignore-scripts --workspace backend && npm cache clean --force

# ---------- api --------------------------------------------------------------
FROM ${RUNTIME_IMAGE} AS api
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY --from=deps  /repo/node_modules ./node_modules
COPY --from=build /repo/backend/package.json ./package.json
COPY --from=build /repo/backend/dist ./dist
USER nonroot
EXPOSE 8080
CMD ["dist/server.js"]

# ---------- migrate: one-shot job, run as hope_migrator before a release ------
FROM ${RUNTIME_IMAGE} AS migrate
WORKDIR /app
ENV NODE_ENV=production HOPE_DB_DIR=/app/db
COPY --from=deps  /repo/node_modules ./node_modules
COPY --from=build /repo/backend/package.json ./package.json
COPY --from=build /repo/backend/dist ./dist
COPY hope-erp/db ./db
USER nonroot
CMD ["dist/migrate.js"]

# ---------- worker: needs a browser for PDFs, so it uses the Playwright image --
FROM ${PLAYWRIGHT_IMAGE} AS worker
WORKDIR /app
ENV NODE_ENV=production
# Converts vendors' phone videos (backend/src/lib/video.ts). Playwright's own FFmpeg only knows VP8.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --from=deps  /repo/node_modules ./node_modules
COPY --from=build /repo/backend/package.json ./package.json
COPY --from=build /repo/backend/dist ./dist
# The Playwright image ships this unprivileged user.
USER pwuser
CMD ["node", "dist/worker.js"]

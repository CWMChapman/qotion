# syntax=docker/dockerfile:1
# Multi-stage build. No secrets as ARG or ENV: runtime config comes from compose env / .env at run time.

# Base pinned by digest; update on purpose (docs/ops/runbook.md "Image digests").
FROM node:26-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS build
WORKDIR /repo
COPY . .
# The server is only bundled here: its type check covers tests that need fixtures kept out of the image (CI runs it).
# Node 26 images ship no corepack: install the pnpm version that package.json pins.
RUN npm install -g "$(node -p "require('./package.json').packageManager")" \
 && pnpm install --frozen-lockfile \
 && pnpm --filter @tn/web build \
 && pnpm --filter @tn/server exec node build.ts \
 && pnpm deploy --filter @tn/server --prod /out \
 && node scripts/third-party-notices.ts /out/THIRD_PARTY_NOTICES.txt

FROM node:26-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS runtime
ENV WEB_DIST_DIR=/app/web NODE_ENV=production
WORKDIR /app
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /repo/apps/server/dist ./dist
COPY --from=build /repo/apps/web/dist ./web
COPY LICENSE ./
COPY --from=build /out/THIRD_PARTY_NOTICES.txt ./
# Writes .env for people who run the published image without the source or Node (docs/ops/install.md).
COPY .env.example ./setup/.env.example
COPY scripts/setup-env.ts ./setup/scripts/setup-env.ts
# Writable data dir for the appdata volume; owned by the unprivileged node user.
RUN mkdir -p /app/.data/files && chown -R node:node /app/.data
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]

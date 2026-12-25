FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS dependencies
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-fund

FROM dependencies AS development
COPY . .

FROM dependencies AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 DATA_DIR=/app/data
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# `docker compose exec dashboard node scripts/createOwner.mjs` creates the first owner;
# scripts/backupData.mjs copies the data folder (README, Back up the data).
COPY --from=build --chown=node:node /app/scripts/createOwner.mjs ./scripts/createOwner.mjs
COPY --from=build --chown=node:node /app/scripts/backupData.mjs ./scripts/backupData.mjs
COPY --from=build --chown=node:node /app/src/server/accounts/accountDb.mjs ./src/server/accounts/accountDb.mjs
COPY --from=build --chown=node:node /app/src/server/accounts/accountPg.mjs ./src/server/accounts/accountPg.mjs
COPY --from=build --chown=node:node /app/src/server/workspaceDb.mjs ./src/server/workspaceDb.mjs
COPY --from=build --chown=node:node /app/src/server/workspacePg.mjs ./src/server/workspacePg.mjs
COPY --from=build --chown=node:node /app/src/server/postgres.mjs ./src/server/postgres.mjs
COPY --from=build --chown=node:node /app/src/server/dataDir.mjs ./src/server/dataDir.mjs
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 3000
CMD ["node", "server.js"]

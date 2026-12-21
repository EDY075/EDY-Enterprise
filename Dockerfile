FROM node:24-bookworm-slim AS base
WORKDIR /app
COPY package*.json ./
FROM base AS build
RUN npm ci --no-audit --no-fund
COPY tsconfig.json index.html *.ts ./
COPY public public
COPY src src
COPY server server
RUN npm run build

FROM base AS runtime
ENV NODE_ENV=production EDY_HOST=0.0.0.0 PORT=3276
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && mkdir -p /app/data && chown node:node /app/data
COPY --from=build /app/dist dist
COPY server server
COPY src/gap.ts src/
COPY shared.ts seed.ts ./
COPY infra/*.mjs infra/
USER node
EXPOSE 3276
HEALTHCHECK --interval=15s --timeout=6s --start-period=30s --retries=4 CMD ["node","infra/health.mjs"]
CMD ["node","server/start.ts"]

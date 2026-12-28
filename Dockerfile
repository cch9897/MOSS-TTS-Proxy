# syntax=docker/dockerfile:1

# ---------- Stage 1: Builder ----------
FROM --platform=$BUILDPLATFORM node:24-alpine AS builder

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10 --activate

# Install dependencies first for better layer caching
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile || pnpm install

# Copy source and build both Web Dashboard (dist/public) and Server (dist/server/index.js)
COPY tsconfig.json tsconfig.web.json vite.config.ts ./
COPY server ./server
COPY shared ./shared
COPY web ./web
RUN pnpm run build

# ---------- Stage 2: Runner ----------
FROM node:24-alpine AS runner

LABEL org.opencontainers.image.source="https://github.com/cch9897/MOSS-TTS-Proxy" \
      org.opencontainers.image.description="All-in-one MOSS-TTS intranet reverse proxy, usage analytics dashboard, and voice synthesis playground"

WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    DATABASE_PATH=/app/data/moss-proxy.db

RUN corepack enable && corepack prepare pnpm@10 --activate

# Install production dependencies only
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile || pnpm install --prod

# Copy build artifacts
COPY --from=builder /app/dist/server ./dist/server
COPY --from=builder /app/dist/public ./dist/public

# Persistent SQLite data directory
RUN mkdir -p /app/data

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8787/health > /dev/null || exit 1

CMD ["node", "dist/server/index.js"]

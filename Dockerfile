# ---------- Stage 1: Build workspace packages ----------
FROM node:24-slim AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/backend/package.json ./packages/backend/
COPY packages/frontend/package.json ./packages/frontend/
COPY packages/desktop/package.json ./packages/desktop/

RUN npm ci --ignore-scripts

COPY packages/shared ./packages/shared
COPY packages/backend ./packages/backend
COPY packages/frontend ./packages/frontend

RUN npm run build:web

# ---------- Stage 2: Production runtime ----------
FROM node:24-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    CARDIUM_RUNTIME=docker \
    HOST=0.0.0.0 \
    PORT=4180 \
    DB_PATH=/app/data/cardium.db \
    STATIC_DIR=/app/packages/frontend/dist

COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/backend/package.json ./packages/backend/
COPY packages/frontend/package.json ./packages/frontend/
COPY packages/desktop/package.json ./packages/desktop/

RUN npm ci --omit=dev --workspace=@cardium/shared --workspace=@cardium/backend --ignore-scripts

COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/backend/dist ./packages/backend/dist
COPY --from=builder /app/packages/frontend/dist ./packages/frontend/dist

RUN mkdir -p /app/data && chown -R node:node /app/data
USER node

EXPOSE 4180
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4180)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "packages/backend/dist/cli.js"]

# 1. Pantallas (React)
FROM node:22-bookworm-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# 2. Servidor (Node + Express)
FROM node:22-bookworm-slim AS api
WORKDIR /api
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY backend/ ./
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

# 3. Lo que se ejecuta. Parte de la imagen de PostgreSQL porque trae pg_dump
#    de la misma versión que la base: lo usa el botón "Descargar copia".
FROM postgres:18-bookworm
COPY --from=api /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=api /api/package.json ./
COPY --from=api /api/node_modules ./node_modules
COPY --from=api /api/dist ./dist
COPY backend/migrations ./migrations
COPY --from=web /web/dist ./public
ENV NODE_ENV=production PORT=3000 STATIC_DIR=/app/public
USER postgres
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT []
CMD ["node", "dist/server.js"]

FROM node:24-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:24-alpine AS packages
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY package.json ./
COPY --from=packages /app/node_modules ./node_modules
COPY server ./server
# Szukanie pieśni i dobieranie nabożeństw z kalendarza jest wspólne dla aplikacji i MCP.
COPY src/lib ./src/lib
COPY db ./db
COPY --from=builder /app/dist ./dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server/main.ts"]
# Na końcu, bo zmienia się w każdym buildzie i unieważnia wszystko po sobie.
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION

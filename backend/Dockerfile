# syntax=docker/dockerfile:1

FROM node:20-alpine AS builder

RUN apk add --no-cache openssl

WORKDIR /app

COPY package*.json ./
RUN npm ci --legacy-peer-deps

COPY prisma ./prisma
RUN npx prisma generate

COPY tsconfig.json ./
COPY src ./src
RUN npm run build


FROM node:20-alpine AS deps

RUN apk add --no-cache openssl

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev --legacy-peer-deps

COPY prisma ./prisma
RUN npx prisma generate


FROM node:20-alpine AS production

RUN apk add --no-cache openssl wget curl netcat-openbsd bind-tools

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001

WORKDIR /app

COPY --chown=node:node --from=deps    /app/node_modules ./node_modules
COPY --chown=node:node --from=deps    /app/package.json ./package.json
COPY --chown=node:node --from=builder /app/dist         ./dist
COPY --chown=node:node --from=builder /app/prisma       ./prisma

COPY --chmod=0755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh && \
    chmod 0755 /usr/local/bin/docker-entrypoint.sh && \
    sh -n /usr/local/bin/docker-entrypoint.sh && \
    mkdir -p /app/uploads && \
    chown node:node /app /app/uploads

USER node

EXPOSE 3001

HEALTHCHECK --interval=15s --timeout=10s --start-period=60s --retries=5 \
    CMD wget -qO- http://127.0.0.1:3001/health/ready >/dev/null || exit 1

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "dist/main.js"]

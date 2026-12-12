# syntax=docker/dockerfile:1

FROM node:20-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build


FROM nginxinc/nginx-unprivileged:1.27-alpine AS production

# imagem unprivileged roda como usuário nginx (não-root), escuta 8080.
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/templates/default.conf.template

USER root
RUN apk add --no-cache wget curl bind-tools netcat-openbsd gettext && \
    sed -i 's/\r$//' /etc/nginx/templates/default.conf.template
USER nginx

ENV BACKEND_HOST=backend
ENV BACKEND_PORT=3001
ENV NGINX_PORT=8080
ENV NGINX_ENVSUBST_FILTER=^(BACKEND_|NGINX_)

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=5 \
    CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

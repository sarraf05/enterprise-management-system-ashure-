# ASHURE React + Vite Frontend — Multi-Stage Nginx Production Dockerfile
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json ./
COPY frontend/package.json frontend/
RUN npm ci --workspace=ashure-frontend || npm install --workspace=ashure-frontend

COPY frontend/ frontend/
ARG VITE_API_URL=/api
ENV VITE_API_URL=${VITE_API_URL}
RUN npm run build --workspace=ashure-frontend

FROM nginx:1.27-alpine AS runtime
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html

# Prepare writable dirs for non-root execution on unprivileged port 8080
RUN chown -R nginx:nginx /usr/share/nginx/html /var/cache/nginx /var/log/nginx /etc/nginx/conf.d \
 && touch /var/run/nginx.pid && chown nginx:nginx /var/run/nginx.pid

USER nginx
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/ > /dev/null || exit 1

CMD ["nginx", "-g", "daemon off;"]

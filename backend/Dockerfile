FROM node:22-bookworm-slim

WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev
COPY backend/ ./
COPY frontend/ /app/frontend/
COPY shared/ /app/shared/

ARG UPLOAD_DIR=/app/uploads
RUN install -d -m 0700 -o node -g node "$UPLOAD_DIR"
ENV NODE_ENV=production
USER node

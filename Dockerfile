# Image unique (interface + API). Lecture des factures : Tesseract (français) et Poppler (PDF) inclus.
FROM node:22-alpine AS ui
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci --include=dev
COPY frontend ./
RUN npm run build  # écrit dans /app/backend/public

FROM node:22-alpine
RUN apk add --no-cache tesseract-ocr tesseract-ocr-data-fra poppler-utils
ENV NODE_ENV=production OCR_LANGUES=fra UPLOAD_DIR=/app/uploads
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev
COPY backend ./
COPY --from=ui /app/backend/public ./public
RUN mkdir -p /app/uploads && chown node:node /app/uploads
EXPOSE 3000
USER node
CMD ["node", "src/server.js"]

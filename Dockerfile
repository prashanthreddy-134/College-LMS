# BCE LMS API. Runs as the unprivileged "node" user; the database lives on a volume.
FROM node:22-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
    clamav clamav-freshclam poppler-utils unzip tesseract-ocr tesseract-ocr-eng \
    python3 libreoffice-writer libreoffice-impress \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    PYTHONDONTWRITEBYTECODE=1 \
    HOST=0.0.0.0 \
    PORT=3000 \
    DB_FILE=/data/lms.db
COPY package.json ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY vendor ./vendor
RUN mkdir -p /data /var/lib/clamav /tmp && chown -R node:node /data /var/lib/clamav /tmp
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["sh", "scripts/start.sh"]

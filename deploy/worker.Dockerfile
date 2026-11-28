FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
# Build and non-root runtime must resolve the same preinstalled package manager.
ENV COREPACK_HOME=/opt/corepack
RUN corepack enable && corepack prepare pnpm@9.14.4 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/mobile/package.json apps/mobile/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/ai/package.json packages/ai/package.json
COPY packages/ui/package.json packages/ui/package.json
RUN pnpm install --frozen-lockfile
COPY . .

FROM dependencies AS worker
RUN pnpm --filter @wibez/api typecheck
ENV NODE_ENV=production
ENV OCR_CACHE_DIR=/app/.ocr-cache
# Tesseract may cache its public language data in the working directory.
RUN mkdir -p /app/.ocr-cache && chown node:node /app/.ocr-cache
WORKDIR /app/.ocr-cache
USER node
CMD ["pnpm", "--dir", "/app", "--filter", "@wibez/api", "start:worker"]

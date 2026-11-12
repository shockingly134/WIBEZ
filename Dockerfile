FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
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

FROM dependencies AS api
RUN pnpm --filter @wibez/api typecheck
ENV NODE_ENV=production
USER node
CMD ["pnpm", "--filter", "@wibez/api", "start"]

FROM dependencies AS worker
RUN pnpm --filter @wibez/api typecheck
ENV NODE_ENV=production
ENV OCR_CACHE_DIR=/app/.ocr-cache
# Tesseract may cache its public language data in the working directory.
RUN mkdir -p /app/.ocr-cache && chown node:node /app/.ocr-cache
WORKDIR /app/.ocr-cache
USER node
CMD ["pnpm", "--dir", "/app", "--filter", "@wibez/api", "start:worker"]

FROM dependencies AS web
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
RUN pnpm --filter @wibez/web build
ENV NODE_ENV=production
RUN chown -R node:node /app/apps/web/.next
USER node
CMD ["pnpm", "--filter", "@wibez/web", "start"]

FROM dependencies AS mobile
ARG EXPO_PUBLIC_API_URL
ARG EXPO_PUBLIC_FIREBASE_API_KEY
ARG EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN
ARG EXPO_PUBLIC_FIREBASE_PROJECT_ID
ARG EXPO_PUBLIC_FIREBASE_APP_ID
ENV EXPO_PUBLIC_API_URL=$EXPO_PUBLIC_API_URL EXPO_PUBLIC_ALLOW_DEV_AUTH=false EXPO_PUBLIC_FIREBASE_API_KEY=$EXPO_PUBLIC_FIREBASE_API_KEY EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN=$EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN EXPO_PUBLIC_FIREBASE_PROJECT_ID=$EXPO_PUBLIC_FIREBASE_PROJECT_ID EXPO_PUBLIC_FIREBASE_APP_ID=$EXPO_PUBLIC_FIREBASE_APP_ID
RUN pnpm --filter @wibez/mobile build:web
ENV NODE_ENV=production
USER node
CMD ["node", "scripts/serve-mobile.mjs"]

# Default builds start the API. Railway services use deploy/<service>.Dockerfile.
FROM api AS production

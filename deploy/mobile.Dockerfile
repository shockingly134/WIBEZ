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

FROM dependencies AS mobile
ARG EXPO_PUBLIC_API_URL
# Public browser configuration only. Authentication still uses the shared
# firebasePublicConfig; these AI settings never relabel its credentials.
ARG EXPO_PUBLIC_AI_FIREBASE_API_KEY
ARG EXPO_PUBLIC_AI_FIREBASE_PROJECT_ID
ARG EXPO_PUBLIC_AI_FIREBASE_APP_ID
ARG EXPO_PUBLIC_AI_RECAPTCHA_SITE_KEY
ARG EXPO_PUBLIC_RECAPTCHA_SITE_KEY
ARG EXPO_PUBLIC_APPCHECK_PROVIDER
ARG EXPO_PUBLIC_APPCHECK_LIMITED_USE=false
ARG EXPO_PUBLIC_AI_BACKEND
ARG EXPO_PUBLIC_AUTH_WEB_URL
ARG EXPO_PUBLIC_INVITE_BASE_URL
ARG EXPO_PUBLIC_PLANNING_LIMITS_ENABLED=false
ENV EXPO_PUBLIC_API_URL=$EXPO_PUBLIC_API_URL \
    EXPO_PUBLIC_ALLOW_DEV_AUTH=false \
    EXPO_PUBLIC_APPCHECK_DEBUG=false \
    EXPO_PUBLIC_AI_FIREBASE_API_KEY=$EXPO_PUBLIC_AI_FIREBASE_API_KEY \
    EXPO_PUBLIC_AI_FIREBASE_PROJECT_ID=$EXPO_PUBLIC_AI_FIREBASE_PROJECT_ID \
    EXPO_PUBLIC_AI_FIREBASE_APP_ID=$EXPO_PUBLIC_AI_FIREBASE_APP_ID \
    EXPO_PUBLIC_AI_RECAPTCHA_SITE_KEY=$EXPO_PUBLIC_AI_RECAPTCHA_SITE_KEY \
    EXPO_PUBLIC_RECAPTCHA_SITE_KEY=$EXPO_PUBLIC_RECAPTCHA_SITE_KEY \
    EXPO_PUBLIC_APPCHECK_PROVIDER=$EXPO_PUBLIC_APPCHECK_PROVIDER \
    EXPO_PUBLIC_APPCHECK_LIMITED_USE=$EXPO_PUBLIC_APPCHECK_LIMITED_USE \
    EXPO_PUBLIC_AI_BACKEND=$EXPO_PUBLIC_AI_BACKEND \
    EXPO_PUBLIC_AUTH_WEB_URL=$EXPO_PUBLIC_AUTH_WEB_URL \
    EXPO_PUBLIC_INVITE_BASE_URL=$EXPO_PUBLIC_INVITE_BASE_URL \
    EXPO_PUBLIC_PLANNING_LIMITS_ENABLED=$EXPO_PUBLIC_PLANNING_LIMITS_ENABLED
RUN pnpm --filter @wibez/mobile build:web
ENV NODE_ENV=production
USER node
CMD ["node", "scripts/serve-mobile.mjs"]

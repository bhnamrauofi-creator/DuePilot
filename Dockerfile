# DuePilot production image (multi-stage, Next.js standalone output).
# Uses Node.js 26.15.1 (Active LTS, Lithium) to match the V7 runtime requirement.
# Liara's NextJS platform currently offers Node 20, 22, and 24 only, so the
# Docker platform is the deployment target for Active LTS.

FROM node:26.15.1-alpine AS builder

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

# Needed by some npm packages on Alpine.
RUN apk add --no-cache libc6-compat

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build

FROM node:26.15.1-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN apk add --no-cache libc6-compat

# Only the traced runtime bundle, static assets, migrations, and migration script are copied.
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/scripts ./scripts
COPY --from=builder --chown=node:node /app/drizzle ./drizzle
# scripts/migrate.mjs imports drizzle-orm at runtime. Next.js bundles it for the app,
# so the standalone trace does not include the migrator files.
COPY --from=builder --chown=node:node /app/node_modules/drizzle-orm ./node_modules/drizzle-orm

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" || exit 1

# Apply pending SQL migrations, then exec the standalone Next.js server so SIGTERM reaches it.
CMD ["sh", "-c", "node scripts/migrate.mjs && exec node server.js"]

# DuePilot production image.
# Uses Node.js 26.15.1 (Active LTS, Lithium) to match the V7 runtime requirement.
# Liara's NextJS platform currently offers Node 20, 22, and 24 only, so the
# Docker platform is the deployment target for Active LTS.
FROM node:26.15.1-alpine

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

# Needed by some npm packages on Alpine.
RUN apk add --no-cache libc6-compat

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" || exit 1

# The start script applies pending SQL migrations, then starts Next.js.
CMD ["npm", "run", "start"]

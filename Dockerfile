# syntax=docker/dockerfile:1

# --- Stage 1: Build TypeScript ---
FROM node:22-alpine AS builder
WORKDIR /app

# Copy lockfile & manifest first so npm ci layer is cached when only app code changes
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# --- Stage 2: Production runtime (Cloud Run optimized) ---
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

# Give node user ownership of /app upfront so we never need `RUN chown -R node:node /app`
# (which previously duplicated the entire ~745 MB public/releases directory into a second layer)
RUN chown node:node /app
USER node

# Install only production dependencies in a cached layer owned by node
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# Copy large, rarely-changing desktop release binaries in their own cached layer
COPY --chown=node:node public/releases ./public/releases

# Copy compiled server and web static assets last (small, changes most frequently)
COPY --chown=node:node --from=builder /app/dist ./dist
COPY --chown=node:node public/assets ./public/assets
COPY --chown=node:node public/*.html public/*.js public/*.css ./public/

EXPOSE 8080

CMD ["node", "dist/index.js"]

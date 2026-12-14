# Production Multi-Stage Dockerfile — RestaurantOS API (NestJS + Prisma)
FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json turbo.json tsconfig.base.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/admin/package.json ./apps/admin/package.json
COPY services/api/package.json ./services/api/package.json
COPY packages ./packages
COPY services/api ./services/api
RUN npm ci
RUN npm --workspace=@restaurant-os/database run generate
RUN npm run build -- --filter=@restaurant-os/api...

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000
RUN addgroup -S restaurantos && adduser -S restaurantos -G restaurantos
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/services/api/dist ./services/api/dist
COPY --from=builder /app/services/api/package.json ./services/api/package.json
USER restaurantos
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD sh -c 'wget -qO- http://127.0.0.1:${PORT:-4000}/api/v1/health/live || exit 1'
CMD ["node", "services/api/dist/main.js"]

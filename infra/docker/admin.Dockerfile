# Production Multi-Stage Dockerfile — RestaurantOS SaaS Super Admin Portal (Next.js 15)
FROM node:22-alpine AS builder
WORKDIR /app
ARG NEXT_PUBLIC_API_URL=https://restaurantos-api-staging.onrender.com
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
COPY package.json package-lock.json turbo.json tsconfig.base.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/admin/package.json ./apps/admin/package.json
COPY services/api/package.json ./services/api/package.json
COPY packages ./packages
COPY apps/admin ./apps/admin
RUN npm ci
RUN npm run build -- --filter=@restaurant-os/admin...

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
RUN addgroup -S restaurantos && adduser -S restaurantos -G restaurantos
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/apps/admin/.next ./apps/admin/.next
COPY --from=builder /app/apps/admin/package.json ./apps/admin/package.json
COPY --from=builder /app/apps/admin/next.config.ts ./apps/admin/next.config.ts
USER restaurantos
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD sh -c 'wget -qO- http://127.0.0.1:${PORT:-3001}/ || exit 1'
CMD ["sh", "-c", "cd apps/admin && ../../node_modules/.bin/next start -H 0.0.0.0 -p ${PORT:-3001}"]

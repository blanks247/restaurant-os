# Production Multi-Stage Dockerfile — RestaurantOS SaaS Super Admin Portal (Next.js 15)
FROM node:22-alpine AS builder
WORKDIR /app
ARG NEXT_PUBLIC_API_URL=https://api.restaurantos.in
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
COPY package.json package-lock.json turbo.json ./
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
COPY --from=builder /app/apps/admin/.next ./apps/admin/.next
COPY --from=builder /app/apps/admin/package.json ./apps/admin/package.json
USER restaurantos
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3001/ || exit 1
CMD ["npm", "--prefix", "apps/admin", "run", "start"]

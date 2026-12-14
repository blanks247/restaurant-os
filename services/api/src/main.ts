import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";
import type { NextFunction, Request, Response } from "express";
import { AppModule } from "./app.module";
import { RedisIoAdapter } from "./redis/redis-io.adapter";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();

  // Disable X-Powered-By & attach production HTTP security headers
  const httpAdapter = app.getHttpAdapter();
  const instance = httpAdapter.getInstance();
  if (typeof instance?.disable === "function") {
    instance.disable("x-powered-by");
  }

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (process.env.NODE_ENV === "production") {
      res.setHeader(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains",
      );
    }
    next();
  });

  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Horizontal scaling: attach Redis Socket.IO adapter when REDIS_URL is configured
  const redisUrl = process.env.REDIS_URL?.trim();
  if (redisUrl) {
    const redisIoAdapter = new RedisIoAdapter(app, redisUrl);
    const connected = await redisIoAdapter.connectToRedis();
    if (connected) {
      app.useWebSocketAdapter(redisIoAdapter);
      console.log("RestaurantOS WebSocket: Redis horizontal adapter connected");
    } else {
      console.warn(
        "RestaurantOS WebSocket: REDIS_URL unreachable; falling back to single-instance adapter",
      );
    }
  }

  const extraOrigins = (process.env.CORS_ORIGIN ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  // Reject any accidental wildcard origin when credentials: true is enabled
  const allowedOrigins = Array.from(
    new Set([
      process.env.WEB_APP_URL ?? "http://localhost:3000",
      process.env.ADMIN_APP_URL ?? "http://localhost:3001",
      ...extraOrigins,
    ]),
  ).filter((origin) => origin !== "*" && /^https?:\/\//i.test(origin));

  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Outlet-Id",
      "X-CSRF-Token",
      "Idempotency-Key",
      "Accept-Language",
    ],
  });

  const port = Number(process.env.PORT ?? process.env.API_PORT ?? 4000);
  await app.listen(port);
  console.log(`RestaurantOS API listening on port ${port}`);
}

bootstrap();

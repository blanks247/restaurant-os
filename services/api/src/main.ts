import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.enableCors({
    origin: [
      process.env.WEB_APP_URL ?? "http://localhost:3000",
      process.env.ADMIN_APP_URL ?? "http://localhost:3001",
    ],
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

  const port = Number(process.env.API_PORT ?? 4000);
  await app.listen(port);
  console.log(`RestaurantOS API listening on port ${port}`);
}

bootstrap();

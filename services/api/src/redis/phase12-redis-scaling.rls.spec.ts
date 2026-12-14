import { createServer } from "node:http";
import { createAdapter } from "@socket.io/redis-adapter";
import Redis from "ioredis";
import { Server as SocketIOServer } from "socket.io";
import { io as ioClient } from "socket.io-client";
import { afterAll, describe, expect, it } from "vitest";
import { RedisService } from "./redis.service";

/**
 * Phase 12 Redis Horizontal Scaling & Multi-Instance KDS Sync Test:
 * - Verifies RedisService health check & distributed sliding-window rate limiting
 * - When live Redis 7 is reachable (always active in GitHub Actions CI via redis:7-alpine),
 *   spins up TWO independent Socket.IO server instances backed by @socket.io/redis-adapter,
 *   connects a KDS client to Instance B, emits a kot.created event on Instance A, and verifies
 *   real-time cross-instance delivery via Redis Pub/Sub.
 */
describe("Phase 12: Redis Horizontal Scaling & Multi-Instance Socket.IO KDS Sync", () => {
  const redisService = new RedisService();

  afterAll(async () => {
    await redisService.onModuleDestroy();
  });

  it("1. Reports Redis health & enforces distributed rate limiting (live when Redis is reachable)", async () => {
    const health = await redisService.ping();
    expect(["UP", "DOWN", "NOT_CONFIGURED"]).toContain(health.status);

    if (health.status === "UP") {
      const key = `p12-test-${Date.now()}`;
      const r1 = await redisService.checkDistributedRateLimit(key, 2, 30);
      const r2 = await redisService.checkDistributedRateLimit(key, 2, 30);
      const r3 = await redisService.checkDistributedRateLimit(key, 2, 30);
      expect(r1.allowed).toBe(true);
      expect(r2.allowed).toBe(true);
      expect(r3.allowed).toBe(false);
      expect(r3.count).toBe(3);
    } else {
      // Graceful degradation when REDIS_URL is absent/unreachable in local dev
      const fallback = await redisService.checkDistributedRateLimit("dev-key", 5, 30);
      expect(fallback.allowed).toBe(true);
    }
  });

  it("2. Propagates KDS events across TWO independent Socket.IO API instances via Redis Pub/Sub", async () => {
    const health = await redisService.ping();
    const redisUrl = process.env.REDIS_URL?.trim();
    if (health.status !== "UP" || !redisUrl) {
      // Skips only on local hosts without Redis running; ALWAYS executes live on GitHub Actions CI
      expect(health.status).not.toBe("UP");
      return;
    }

    const pubA = new Redis(redisUrl);
    const subA = pubA.duplicate();
    const pubB = new Redis(redisUrl);
    const subB = pubB.duplicate();

    const httpA = createServer();
    const httpB = createServer();
    const ioA = new SocketIOServer(httpA, { cors: { origin: "*" } });
    const ioB = new SocketIOServer(httpB, { cors: { origin: "*" } });

    ioA.adapter(createAdapter(pubA, subA));
    ioB.adapter(createAdapter(pubB, subB));

    const room = `tenant:t1:outlet:o1`;
    ioB.on("connection", (socket) => {
      void socket.join(room);
    });

    await new Promise<void>((resolve) => httpA.listen(0, resolve));
    await new Promise<void>((resolve) => httpB.listen(0, resolve));
    const portB = (httpB.address() as { port: number }).port;

    const kdsClientOnB = ioClient(`http://127.0.0.1:${portB}`, {
      transports: ["websocket"],
    });

    try {
      await new Promise<void>((resolve, reject) => {
        kdsClientOnB.once("connect", () => resolve());
        kdsClientOnB.once("connect_error", reject);
      });

      // Allow Redis subscription to settle
      await new Promise((r) => setTimeout(r, 150));

      const received = new Promise<{ kotNumber: string; instance: string }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Cross-instance KDS event timed out")), 4000);
        kdsClientOnB.once("kot.created", (payload) => {
          clearTimeout(timer);
          resolve(payload as { kotNumber: string; instance: string });
        });
      });

      // Emit from Instance A -> must be delivered to client connected on Instance B!
      ioA.to(room).emit("kot.created", { kotNumber: "KOT-REDIS-99", instance: "API-A" });

      const evt = await received;
      expect(evt.kotNumber).toBe("KOT-REDIS-99");
      expect(evt.instance).toBe("API-A");
    } finally {
      kdsClientOnB.disconnect();
      await ioA.close();
      await ioB.close();
      httpA.close();
      httpB.close();
      await Promise.allSettled([pubA.quit(), subA.quit(), pubB.quit(), subB.quit()]);
    }
  });
});

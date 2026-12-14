import { INestApplicationContext } from "@nestjs/common";
import { IoAdapter } from "@nestjs/platform-socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import Redis from "ioredis";
import type { ServerOptions } from "socket.io";

/**
 * Horizontally scalable Socket.IO WebSocket adapter backed by Redis Pub/Sub.
 * Ensures KDS KOT updates and 86'd availability broadcasts synchronize seamlessly
 * across multiple API instances behind an AWS ALB.
 */
export class RedisIoAdapter extends IoAdapter {
  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;

  constructor(
    app: INestApplicationContext,
    private readonly redisUrl?: string,
  ) {
    super(app);
  }

  async connectToRedis(): Promise<boolean> {
    if (!this.redisUrl) return false;
    try {
      this.pubClient = new Redis(this.redisUrl, {
        maxRetriesPerRequest: 2,
        retryStrategy: (times) => Math.min(times * 250, 3000),
      });
      this.subClient = this.pubClient.duplicate();

      this.pubClient.on("error", () => {});
      this.subClient.on("error", () => {});

      await Promise.all([this.pubClient.ping(), this.subClient.ping()]);
      this.adapterConstructor = createAdapter(this.pubClient, this.subClient);
      return true;
    } catch {
      await this.close();
      return false;
    }
  }

  override createIOServer(port: number, options?: ServerOptions) {
    const server = super.createIOServer(port, options);
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }

  async close(): Promise<void> {
    await Promise.allSettled([
      this.pubClient?.quit(),
      this.subClient?.quit(),
    ]);
    this.pubClient = null;
    this.subClient = null;
    this.adapterConstructor = null;
  }
}

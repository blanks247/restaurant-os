import Dexie, { type Table } from "dexie";
import type {
  OfflineSyncEvent,
  OfflineSyncEventType,
  OfflineSyncStatus,
} from "@restaurant-os/types";

export type OutboxItemStatus = "PENDING" | "SYNCING" | "SYNCED" | "FAILED" | "CONFLICT";

export interface OutboxRecord<TPayload = Record<string, unknown>>
  extends OfflineSyncEvent<TPayload> {
  status: OutboxItemStatus;
  retryCount: number;
  nextRetryAt: number;
  lastError?: string;
  syncedAt?: number;
}

const FORBIDDEN_OFFLINE_KEYS = new Set([
  "cardnumber",
  "cvv",
  "cvc",
  "cardexpiry",
  "pan",
  "password",
  "passwordhash",
  "pin",
  "pinhash",
  "accesstoken",
  "refreshtoken",
  "authorization",
  "secret",
]);

/**
 * Prevents payment credentials, card details, passwords, PINs, or auth tokens
 * from ever being persisted into browser IndexedDB.
 */
export function assertNoSensitiveOfflinePayload(value: unknown, path = "payload"): void {
  if (Array.isArray(value)) {
    value.forEach((item, idx) =>
      assertNoSensitiveOfflinePayload(item, `${path}[${idx}]`),
    );
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_OFFLINE_KEYS.has(key.toLowerCase())) {
        throw new Error(
          `Security violation: forbidden sensitive field "${path}.${key}" cannot be stored in offline storage.`,
        );
      }
      assertNoSensitiveOfflinePayload(val, `${path}.${key}`);
    }
  }
}

/**
 * Generates a RFC 9562 time-ordered UUIDv7 string using Web Crypto or Node Crypto.
 */
export function generateUuidV7(nowMs: number = Date.now()): string {
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto !== "undefined" && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  // 48-bit big-endian Unix timestamp in milliseconds
  bytes[0] = (nowMs / 2 ** 40) & 0xff;
  bytes[1] = (nowMs / 2 ** 32) & 0xff;
  bytes[2] = (nowMs / 2 ** 24) & 0xff;
  bytes[3] = (nowMs / 2 ** 16) & 0xff;
  bytes[4] = (nowMs / 2 ** 8) & 0xff;
  bytes[5] = nowMs & 0xff;

  // Version 7 & RFC 4122 variant
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface OutboxStorageAdapter {
  getByKey(idempotencyKey: string): Promise<OutboxRecord | undefined>;
  put(record: OutboxRecord): Promise<void>;
  listAll(): Promise<OutboxRecord[]>;
  deleteByKey(idempotencyKey: string): Promise<void>;
  clearCatalogCache(): Promise<void>;
}

class RestaurantOsDexieDb extends Dexie {
  outbox!: Table<OutboxRecord, string>;
  catalogCache!: Table<{ key: string; updatedAt: number; data: unknown }, string>;

  constructor(dbName = "restaurantos_pos_offline_v1") {
    super(dbName);
    this.version(1).stores({
      outbox: "idempotencyKey, status, nextRetryAt, outletId, clientTimestamp",
      catalogCache: "key, updatedAt",
    });
  }
}

export class DexieOutboxAdapter implements OutboxStorageAdapter {
  private readonly db: RestaurantOsDexieDb;

  constructor(dbName?: string) {
    this.db = new RestaurantOsDexieDb(dbName);
  }

  async getByKey(idempotencyKey: string): Promise<OutboxRecord | undefined> {
    return this.db.outbox.get(idempotencyKey);
  }

  async put(record: OutboxRecord): Promise<void> {
    await this.db.outbox.put(record);
  }

  async listAll(): Promise<OutboxRecord[]> {
    return this.db.outbox.orderBy("clientTimestamp").toArray();
  }

  async deleteByKey(idempotencyKey: string): Promise<void> {
    await this.db.outbox.delete(idempotencyKey);
  }

  async clearCatalogCache(): Promise<void> {
    await this.db.catalogCache.clear();
  }
}

export interface SyncPushResultItem {
  idempotencyKey: string;
  status: OfflineSyncStatus;
  error?: string;
}

export type SyncTransportFn = (
  events: OfflineSyncEvent[],
) => Promise<SyncPushResultItem[]>;

/**
 * Reliable offline outbox manager:
 * - Blocks sensitive credentials from local storage
 * - Guarantees unique UUIDv7 idempotency keys & duplicate prevention
 * - Preserves failed transactions with exponential backoff retry
 * - Protects unsynced revenue transactions during logout cleanup
 */
export class OfflineOutboxManager {
  constructor(private readonly storage: OutboxStorageAdapter) {}

  async enqueue<TPayload extends Record<string, unknown>>(params: {
    idempotencyKey?: string;
    terminalCode: string;
    outletId: string;
    eventType: OfflineSyncEventType;
    payload: TPayload;
    nowMs?: number;
  }): Promise<OutboxRecord<TPayload>> {
    assertNoSensitiveOfflinePayload(params.payload);

    const key = params.idempotencyKey ?? generateUuidV7(params.nowMs);
    const existing = await this.storage.getByKey(key);
    if (existing) {
      return existing as OutboxRecord<TPayload>;
    }

    const record: OutboxRecord<TPayload> = {
      idempotencyKey: key,
      terminalCode: params.terminalCode,
      outletId: params.outletId,
      eventType: params.eventType,
      clientTimestamp: new Date(params.nowMs ?? Date.now()).toISOString(),
      payload: params.payload,
      status: "PENDING",
      retryCount: 0,
      nextRetryAt: 0,
    };

    await this.storage.put(record);
    return record;
  }

  async getPendingCount(): Promise<number> {
    const all = await this.storage.listAll();
    return all.filter((r) => r.status === "PENDING" || r.status === "FAILED").length;
  }

  async syncDueEvents(
    transport: SyncTransportFn,
    nowMs: number = Date.now(),
  ): Promise<{ synced: number; failed: number; conflicts: number }> {
    const all = await this.storage.listAll();
    const due = all
      .filter(
        (r) =>
          (r.status === "PENDING" || r.status === "FAILED") &&
          r.nextRetryAt <= nowMs,
      )
      .sort((a, b) => a.clientTimestamp.localeCompare(b.clientTimestamp));

    if (due.length === 0) {
      return { synced: 0, failed: 0, conflicts: 0 };
    }

    for (const item of due) {
      await this.storage.put({ ...item, status: "SYNCING" });
    }

    try {
      const results = await transport(
        due.map(({ idempotencyKey, terminalCode, outletId, eventType, clientTimestamp, payload }) => ({
          idempotencyKey,
          terminalCode,
          outletId,
          eventType,
          clientTimestamp,
          payload,
        })),
      );

      const resultByKey = new Map(results.map((r) => [r.idempotencyKey, r]));
      let synced = 0;
      let failed = 0;
      let conflicts = 0;

      for (const item of due) {
        const res = resultByKey.get(item.idempotencyKey);
        if (!res) {
          const retryCount = item.retryCount + 1;
          await this.storage.put({
            ...item,
            status: "FAILED",
            retryCount,
            nextRetryAt: nowMs + Math.min(300_000, 2000 * 2 ** (retryCount - 1)),
            lastError: "Missing sync acknowledgement from server",
          });
          failed++;
        } else if (res.status === "APPLIED" || res.status === "DUPLICATE_IGNORED") {
          await this.storage.put({
            ...item,
            status: "SYNCED",
            syncedAt: nowMs,
            lastError: undefined,
          });
          synced++;
        } else if (res.status === "CONFLICT_FLAGGED") {
          await this.storage.put({
            ...item,
            status: "CONFLICT",
            lastError: res.error ?? "Conflict flagged by server",
          });
          conflicts++;
        } else {
          const retryCount = item.retryCount + 1;
          await this.storage.put({
            ...item,
            status: "FAILED",
            retryCount,
            nextRetryAt: nowMs + Math.min(300_000, 2000 * 2 ** (retryCount - 1)),
            lastError: res.error ?? "Rejected by server",
          });
          failed++;
        }
      }

      return { synced, failed, conflicts };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Network error";
      for (const item of due) {
        const retryCount = item.retryCount + 1;
        await this.storage.put({
          ...item,
          status: "FAILED",
          retryCount,
          nextRetryAt: nowMs + Math.min(300_000, 2000 * 2 ** (retryCount - 1)),
          lastError: message,
        });
      }
      return { synced: 0, failed: due.length, conflicts: 0 };
    }
  }

  /**
   * Retention policy: prunes already-synced records older than `retentionDays` (default 7 days).
   */
  async pruneSyncedRecords(retentionDays = 7, nowMs: number = Date.now()): Promise<number> {
    const cutoff = nowMs - retentionDays * 86400_000;
    const all = await this.storage.listAll();
    let pruned = 0;
    for (const item of all) {
      if (item.status === "SYNCED" && (item.syncedAt ?? 0) < cutoff) {
        await this.storage.deleteByKey(item.idempotencyKey);
        pruned++;
      }
    }
    return pruned;
  }

  /**
   * Logout cleanup policy:
   * Always clears cached menu/catalog data, but NEVER silently deletes unsynced bills.
   */
  async cleanupOnLogout(): Promise<{ clearedCatalog: boolean; unsyncedRemaining: number }> {
    await this.storage.clearCatalogCache();
    const all = await this.storage.listAll();
    let unsyncedRemaining = 0;
    for (const item of all) {
      if (item.status === "SYNCED") {
        await this.storage.deleteByKey(item.idempotencyKey);
      } else {
        unsyncedRemaining++;
      }
    }
    return { clearedCatalog: true, unsyncedRemaining };
  }
}

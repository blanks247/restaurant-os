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
  serverInvoiceNumber?: string;
  serverOrderId?: string;
  syncedAt?: number;
}

export interface CachedCatalogRecord<TCatalog = unknown> {
  key: string;
  outletId: string;
  etag: string;
  updatedAt: number;
  data: TCatalog;
}

export interface DraftCartRecord<TCart = unknown> {
  key: string;
  outletId: string;
  updatedAt: number;
  data: TCart;
}

export interface TerminalMetaRecord {
  key: string;
  terminalCode: string;
  lastOfflineSeq: number;
  updatedAt: number;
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
 * Generates an RFC 9562 time-ordered UUIDv7 string using Web Crypto or Node Crypto.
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

  bytes[0] = (nowMs / 2 ** 40) & 0xff;
  bytes[1] = (nowMs / 2 ** 32) & 0xff;
  bytes[2] = (nowMs / 2 ** 24) & 0xff;
  bytes[3] = (nowMs / 2 ** 16) & 0xff;
  bytes[4] = (nowMs / 2 ** 8) & 0xff;
  bytes[5] = nowMs & 0xff;

  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function generateTerminalCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(4);
  if (typeof globalThis.crypto !== "undefined" && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 4; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const suffix = Array.from(bytes, (b) => chars[b % chars.length]).join("");
  return `T-${suffix}`;
}

export interface OutboxStorageAdapter {
  getByKey(idempotencyKey: string): Promise<OutboxRecord | undefined>;
  put(record: OutboxRecord): Promise<void>;
  listAll(): Promise<OutboxRecord[]>;
  deleteByKey(idempotencyKey: string): Promise<void>;
  clearCatalogCache(): Promise<void>;
  getCatalog?<TCatalog>(outletId: string): Promise<CachedCatalogRecord<TCatalog> | undefined>;
  putCatalog?<TCatalog>(record: CachedCatalogRecord<TCatalog>): Promise<void>;
  getDraftCart?<TCart>(outletId: string): Promise<DraftCartRecord<TCart> | undefined>;
  putDraftCart?<TCart>(record: DraftCartRecord<TCart>): Promise<void>;
  clearDraftCart?(outletId: string): Promise<void>;
  getTerminalMeta?(): Promise<TerminalMetaRecord | undefined>;
  putTerminalMeta?(meta: TerminalMetaRecord): Promise<void>;
}

class RestaurantOsDexieDb extends Dexie {
  outbox!: Table<OutboxRecord, string>;
  catalogCache!: Table<CachedCatalogRecord, string>;
  draftCarts!: Table<DraftCartRecord, string>;
  terminalMeta!: Table<TerminalMetaRecord, string>;

  constructor(dbName = "restaurantos_pos_offline_v1") {
    super(dbName);
    this.version(1).stores({
      outbox: "idempotencyKey, status, nextRetryAt, outletId, clientTimestamp",
      catalogCache: "key, updatedAt",
    });
    this.version(2).stores({
      outbox: "idempotencyKey, status, nextRetryAt, outletId, clientTimestamp",
      catalogCache: "key, outletId, updatedAt",
      draftCarts: "key, outletId, updatedAt",
      terminalMeta: "key",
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

  async getCatalog<TCatalog>(
    outletId: string,
  ): Promise<CachedCatalogRecord<TCatalog> | undefined> {
    return (await this.db.catalogCache.get(`catalog:${outletId}`)) as
      | CachedCatalogRecord<TCatalog>
      | undefined;
  }

  async putCatalog<TCatalog>(record: CachedCatalogRecord<TCatalog>): Promise<void> {
    await this.db.catalogCache.put(record);
  }

  async getDraftCart<TCart>(
    outletId: string,
  ): Promise<DraftCartRecord<TCart> | undefined> {
    return (await this.db.draftCarts.get(`cart:${outletId}`)) as
      | DraftCartRecord<TCart>
      | undefined;
  }

  async putDraftCart<TCart>(record: DraftCartRecord<TCart>): Promise<void> {
    await this.db.draftCarts.put(record);
  }

  async clearDraftCart(outletId: string): Promise<void> {
    await this.db.draftCarts.delete(`cart:${outletId}`);
  }

  async getTerminalMeta(): Promise<TerminalMetaRecord | undefined> {
    return this.db.terminalMeta.get("default");
  }

  async putTerminalMeta(meta: TerminalMetaRecord): Promise<void> {
    await this.db.terminalMeta.put(meta);
  }
}

export interface SyncPushResultItem {
  idempotencyKey: string;
  status: OfflineSyncStatus;
  serverInvoiceNumber?: string;
  serverOrderId?: string;
  error?: string;
}

export type SyncTransportFn = (
  events: OfflineSyncEvent[],
) => Promise<SyncPushResultItem[]>;

/**
 * Reliable offline POS persistence & outbox manager:
 * - Blocks sensitive credentials from local storage
 * - Persists outlet catalog snapshots (with ETag) & crash-safe draft carts
 * - Allocates collision-free terminal-prefixed offline bill references (e.g., T-K8M2-OFF-0001)
 * - Guarantees unique UUIDv7 idempotency keys & duplicate prevention
 * - Preserves failed transactions with exponential backoff retry
 */
export class OfflineOutboxManager {
  constructor(private readonly storage: OutboxStorageAdapter) {}

  async getOrCreateTerminalCode(): Promise<string> {
    if (!this.storage.getTerminalMeta || !this.storage.putTerminalMeta) {
      return generateTerminalCode();
    }
    const existing = await this.storage.getTerminalMeta();
    if (existing) return existing.terminalCode;

    const terminalCode = generateTerminalCode();
    await this.storage.putTerminalMeta({
      key: "default",
      terminalCode,
      lastOfflineSeq: 0,
      updatedAt: Date.now(),
    });
    return terminalCode;
  }

  async allocateOfflineRef(): Promise<{ terminalCode: string; offlineRef: string }> {
    const terminalCode = await this.getOrCreateTerminalCode();
    let nextSeq = 1;
    if (this.storage.getTerminalMeta && this.storage.putTerminalMeta) {
      const meta = await this.storage.getTerminalMeta();
      nextSeq = (meta?.lastOfflineSeq ?? 0) + 1;
      await this.storage.putTerminalMeta({
        key: "default",
        terminalCode,
        lastOfflineSeq: nextSeq,
        updatedAt: Date.now(),
      });
    }
    const offlineRef = `${terminalCode}-OFF-${String(nextSeq).padStart(4, "0")}`;
    return { terminalCode, offlineRef };
  }

  async saveCatalogSnapshot<TCatalog>(
    outletId: string,
    etag: string,
    data: TCatalog,
  ): Promise<void> {
    if (!this.storage.putCatalog) return;
    await this.storage.putCatalog({
      key: `catalog:${outletId}`,
      outletId,
      etag,
      updatedAt: Date.now(),
      data,
    });
  }

  async loadCatalogSnapshot<TCatalog>(
    outletId: string,
  ): Promise<CachedCatalogRecord<TCatalog> | undefined> {
    if (!this.storage.getCatalog) return undefined;
    return this.storage.getCatalog<TCatalog>(outletId);
  }

  async saveDraftCart<TCart>(outletId: string, data: TCart): Promise<void> {
    assertNoSensitiveOfflinePayload(data, "draftCart");
    if (!this.storage.putDraftCart) return;
    await this.storage.putDraftCart({
      key: `cart:${outletId}`,
      outletId,
      updatedAt: Date.now(),
      data,
    });
  }

  async loadDraftCart<TCart>(
    outletId: string,
  ): Promise<DraftCartRecord<TCart> | undefined> {
    if (!this.storage.getDraftCart) return undefined;
    return this.storage.getDraftCart<TCart>(outletId);
  }

  async clearDraftCart(outletId: string): Promise<void> {
    if (!this.storage.clearDraftCart) return;
    await this.storage.clearDraftCart(outletId);
  }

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

  async listOutbox(): Promise<OutboxRecord[]> {
    return this.storage.listAll();
  }

  async getPendingCount(): Promise<number> {
    const all = await this.storage.listAll();
    return all.filter((r) => r.status === "PENDING" || r.status === "FAILED").length;
  }

  async resetFailedBackoff(): Promise<void> {
    const all = await this.storage.listAll();
    for (const item of all) {
      if (item.status === "FAILED") {
        await this.storage.put({ ...item, nextRetryAt: 0 });
      }
    }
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
        due.map(
          ({
            idempotencyKey,
            terminalCode,
            outletId,
            eventType,
            clientTimestamp,
            payload,
          }) => ({
            idempotencyKey,
            terminalCode,
            outletId,
            eventType,
            clientTimestamp,
            payload,
          }),
        ),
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
            serverInvoiceNumber: res.serverInvoiceNumber,
            serverOrderId: res.serverOrderId,
            lastError: undefined,
          });
          synced++;
        } else if (res.status === "CONFLICT_FLAGGED") {
          await this.storage.put({
            ...item,
            status: "CONFLICT",
            syncedAt: nowMs,
            serverInvoiceNumber: res.serverInvoiceNumber,
            serverOrderId: res.serverOrderId,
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

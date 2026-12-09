import { describe, expect, it } from "vitest";
import {
  OfflineOutboxManager,
  assertNoSensitiveOfflinePayload,
  generateUuidV7,
  type CachedCatalogRecord,
  type DraftCartRecord,
  type OutboxRecord,
  type OutboxStorageAdapter,
  type TerminalMetaRecord,
} from "./index";

class InMemoryOutboxAdapter implements OutboxStorageAdapter {
  public records = new Map<string, OutboxRecord>();
  public catalogs = new Map<string, CachedCatalogRecord>();
  public carts = new Map<string, DraftCartRecord>();
  public terminalMeta?: TerminalMetaRecord;
  public catalogCleared = false;

  async getByKey(key: string) {
    return this.records.get(key);
  }
  async put(record: OutboxRecord) {
    this.records.set(record.idempotencyKey, record);
  }
  async listAll() {
    return Array.from(this.records.values());
  }
  async deleteByKey(key: string) {
    this.records.delete(key);
  }
  async clearCatalogCache() {
    this.catalogs.clear();
    this.catalogCleared = true;
  }
  async getCatalog<TCatalog>(outletId: string) {
    return this.catalogs.get(`catalog:${outletId}`) as CachedCatalogRecord<TCatalog> | undefined;
  }
  async putCatalog<TCatalog>(record: CachedCatalogRecord<TCatalog>) {
    this.catalogs.set(record.key, record);
  }
  async getDraftCart<TCart>(outletId: string) {
    return this.carts.get(`cart:${outletId}`) as DraftCartRecord<TCart> | undefined;
  }
  async putDraftCart<TCart>(record: DraftCartRecord<TCart>) {
    this.carts.set(record.key, record);
  }
  async clearDraftCart(outletId: string) {
    this.carts.delete(`cart:${outletId}`);
  }
  async getTerminalMeta() {
    return this.terminalMeta;
  }
  async putTerminalMeta(meta: TerminalMetaRecord) {
    this.terminalMeta = meta;
  }
}

describe("Offline Outbox Security, Deduplication & Sync Reliability", () => {
  it("blocks payment card details, CVV, passwords, PINs, and tokens from offline storage", () => {
    expect(() =>
      assertNoSensitiveOfflinePayload({ amount: 250, cardNumber: "4111-1111" }),
    ).toThrow(/Security violation/);
    expect(() =>
      assertNoSensitiveOfflinePayload({ nested: { cvv: "123" } }),
    ).toThrow(/Security violation/);
    expect(() =>
      assertNoSensitiveOfflinePayload({ accessToken: "eyJ..." }),
    ).toThrow(/Security violation/);
    expect(() =>
      assertNoSensitiveOfflinePayload({ orderNumber: "T1-OFF-001", totalPaise: 47250 }),
    ).not.toThrow();
  });

  it("generates unique chronological UUIDv7 keys and prevents duplicate enqueueing", async () => {
    const adapter = new InMemoryOutboxAdapter();
    const outbox = new OfflineOutboxManager(adapter);

    const k1 = generateUuidV7(1700000001000);
    const k2 = generateUuidV7(1700000002000);
    expect(k1).not.toBe(k2);
    expect(k1 < k2).toBe(true);

    const first = await outbox.enqueue({
      idempotencyKey: k1,
      terminalCode: "T1",
      outletId: "out-1",
      eventType: "ORDER_CREATED",
      payload: { offlineRef: "T1-OFF-0001", totalPaise: 47250 },
    });
    const duplicate = await outbox.enqueue({
      idempotencyKey: k1,
      terminalCode: "T1",
      outletId: "out-1",
      eventType: "ORDER_CREATED",
      payload: { offlineRef: "T1-OFF-0001", totalPaise: 47250 },
    });

    expect(duplicate.idempotencyKey).toBe(first.idempotencyKey);
    expect(adapter.records.size).toBe(1);
  });

  it("preserves transactions on network failure with exponential backoff and succeeds on retry", async () => {
    const adapter = new InMemoryOutboxAdapter();
    const outbox = new OfflineOutboxManager(adapter);

    const rec = await outbox.enqueue({
      terminalCode: "T1",
      outletId: "out-1",
      eventType: "PAYMENT_CAPTURED",
      payload: { offlineRef: "T1-OFF-0002", method: "CASH", amountPaise: 25000 },
      nowMs: 10_000,
    });

    // 1. Network drops during sync — transaction MUST NOT be lost
    const failRes = await outbox.syncDueEvents(async () => {
      throw new Error("ECONNRESET");
    }, 10_000);

    expect(failRes).toEqual({ synced: 0, failed: 1, conflicts: 0 });
    const afterFail = await adapter.getByKey(rec.idempotencyKey);
    expect(afterFail?.status).toBe("FAILED");
    expect(afterFail?.retryCount).toBe(1);
    expect(afterFail?.nextRetryAt).toBe(12_000); // 2s backoff

    // 2. Before backoff elapses, nothing is retried prematurely
    const tooEarly = await outbox.syncDueEvents(async () => [], 11_000);
    expect(tooEarly).toEqual({ synced: 0, failed: 0, conflicts: 0 });

    // 3. After backoff elapses, connectivity is back -> sync succeeds
    const okRes = await outbox.syncDueEvents(
      async (events) =>
        events.map((e) => ({
          idempotencyKey: e.idempotencyKey,
          status: "APPLIED",
        })),
      13_000,
    );
    expect(okRes).toEqual({ synced: 1, failed: 0, conflicts: 0 });
    expect(await outbox.getPendingCount()).toBe(0);
  });

  it("clears synced records and catalog cache on logout without deleting unsynced bills", async () => {
    const adapter = new InMemoryOutboxAdapter();
    const outbox = new OfflineOutboxManager(adapter);

    await outbox.enqueue({
      terminalCode: "T1",
      outletId: "out-1",
      eventType: "ORDER_CREATED",
      payload: { offlineRef: "T1-OFF-0003" },
    });

    const summary = await outbox.cleanupOnLogout();
    expect(summary.clearedCatalog).toBe(true);
    expect(summary.unsyncedRemaining).toBe(1);
    expect(adapter.catalogCleared).toBe(true);
  });

  it("handles 55 offline bills across a network disconnect and syncs all chronologically with zero loss", async () => {
    const adapter = new InMemoryOutboxAdapter();
    const outbox = new OfflineOutboxManager(adapter);

    const refs = new Set<string>();
    for (let i = 0; i < 55; i++) {
      const { terminalCode, offlineRef } = await outbox.allocateOfflineRef();
      refs.add(offlineRef);
      await outbox.enqueue({
        terminalCode,
        outletId: "out-1",
        eventType: "OFFLINE_BILL_COMPLETED",
        payload: { offlineRef, totalPaise: 18900 },
        nowMs: 1_700_000_000_000 + i * 1000,
      });
    }

    expect(refs.size).toBe(55);
    expect(await outbox.getPendingCount()).toBe(55);

    // Simulated disconnect
    const fail = await outbox.syncDueEvents(async () => {
      throw new Error("OFFLINE_NO_ROUTE");
    }, 1_700_000_100_000);
    expect(fail).toEqual({ synced: 0, failed: 55, conflicts: 0 });
    expect(await outbox.getPendingCount()).toBe(55);

    // Connectivity returns after backoff
    const seenOrder: string[] = [];
    const ok = await outbox.syncDueEvents(async (events) => {
      return events.map((e, idx) => {
        seenOrder.push(String(e.payload.offlineRef));
        return {
          idempotencyKey: e.idempotencyKey,
          status: "APPLIED",
          serverInvoiceNumber: `INV/OUT-01/2026-27/${String(idx + 1).padStart(5, "0")}`,
        };
      });
    }, 1_700_000_105_000);

    expect(ok).toEqual({ synced: 55, failed: 0, conflicts: 0 });
    expect(await outbox.getPendingCount()).toBe(0);
    expect(seenOrder[0]).toMatch(/-OFF-0001$/);
    expect(seenOrder[54]).toMatch(/-OFF-0055$/);
  });

  it("recovers catalog, draft cart, terminal sequence, and unsynced bills after browser restart/crash", async () => {
    const persistentStorage = new InMemoryOutboxAdapter();

    // Session 1 (before browser crash)
    const session1 = new OfflineOutboxManager(persistentStorage);
    await session1.saveCatalogSnapshot("out-1", '"etag-v1"', {
      products: [{ id: "p1", name: "Cold Coffee" }],
    });
    await session1.saveDraftCart("out-1", {
      items: [{ productId: "p1", quantity: 2 }],
    });
    const ref1 = await session1.allocateOfflineRef();
    await session1.enqueue({
      terminalCode: ref1.terminalCode,
      outletId: "out-1",
      eventType: "OFFLINE_BILL_COMPLETED",
      payload: { offlineRef: ref1.offlineRef },
    });

    // Session 2 (after browser crash & reload)
    const session2 = new OfflineOutboxManager(persistentStorage);
    const restoredCatalog = await session2.loadCatalogSnapshot<{ products: unknown[] }>("out-1");
    const restoredCart = await session2.loadDraftCart<{ items: unknown[] }>("out-1");
    const ref2 = await session2.allocateOfflineRef();

    expect(restoredCatalog?.etag).toBe('"etag-v1"');
    expect(restoredCart?.data.items).toHaveLength(1);
    expect(ref2.terminalCode).toBe(ref1.terminalCode);
    expect(ref2.offlineRef).toMatch(/-OFF-0002$/);
    expect(await session2.getPendingCount()).toBe(1);
  });
});

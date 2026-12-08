import { describe, expect, it } from "vitest";
import {
  OfflineOutboxManager,
  assertNoSensitiveOfflinePayload,
  generateUuidV7,
  type OutboxRecord,
  type OutboxStorageAdapter,
} from "./index";

class InMemoryOutboxAdapter implements OutboxStorageAdapter {
  public records = new Map<string, OutboxRecord>();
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
    this.catalogCleared = true;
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
});

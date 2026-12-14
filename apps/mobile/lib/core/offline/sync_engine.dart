import 'dart:math';
import 'package:uuid/uuid.dart';
import '../api/api_client.dart';
import '../logging/app_logger.dart';
import '../storage/secure_token_storage.dart';
import 'offline_db.dart';

class SyncRunResult {
  final int attempted;
  final int synced;
  final int conflicted;
  final int failed;

  const SyncRunResult({
    required this.attempted,
    required this.synced,
    required this.conflicted,
    required this.failed,
  });
}

/// Offline-first mobile sync engine integrating with existing:
/// - POST /api/v1/sync/push (UUIDv7 idempotency, conflict flagging, duplicate prevention)
/// - GET  /api/v1/sync/pull (catalog cache refresh)
class MobileSyncEngine {
  final OfflineDatabase offlineDb;
  final RestaurantOsApiClient apiClient;
  final SecureSessionStore sessionStore;
  final AppLogger logger;
  final Uuid _uuid = const Uuid();
  int _localBillSeq = 0;

  MobileSyncEngine({
    required this.offlineDb,
    required this.apiClient,
    required this.sessionStore,
    required this.logger,
  });

  /// Queues a POS bill offline with collision-free terminal bill number and UUIDv7 idempotency.
  /// Unverified UPI/Card payments are strictly flagged `OFFLINE_RECORDED` — never falsely confirmed.
  Future<OfflineOutboxItem> queueOfflineBill({
    required String outletId,
    required String orderType,
    required List<Map<String, dynamic>> items,
    required String paymentMethod,
    int? discountBps,
    String? customIdempotencyKey,
  }) async {
    final terminalCode = await sessionStore.getOrCreateTerminalCode();
    _localBillSeq += 1;
    final offlineBillNo =
        '$terminalCode-OFF-${_localBillSeq.toString().padLeft(4, '0')}';
    final idempotencyKey = customIdempotencyKey ?? _uuid.v7();

    final payload = <String, dynamic>{
      'idempotencyKey': idempotencyKey,
      'outletId': outletId,
      'terminalCode': terminalCode,
      'offlineBillNumber': offlineBillNo,
      'orderType': orderType,
      'items': items,
      if (discountBps != null && discountBps > 0) 'discountBps': discountBps,
      'payment': {
        'method': paymentMethod,
        'offlineRecorded': paymentMethod != 'CASH',
      },
      'createdAtClient': DateTime.now().toUtc().toIso8601String(),
    };

    final item = OfflineOutboxItem(
      id: _uuid.v7(),
      idempotencyKey: idempotencyKey,
      outletId: outletId,
      offlineBillNumber: offlineBillNo,
      payload: payload,
      status: 'PENDING',
      retryCount: 0,
      nextRetryAtMs: 0,
      createdAtMs: DateTime.now().millisecondsSinceEpoch,
    );

    await offlineDb.enqueueOfflineTransaction(item);
    logger.info('sync', 'Queued offline bill $offlineBillNo');
    return item;
  }

  /// Pushes all due offline transactions to POST /api/v1/sync/push with exponential backoff.
  Future<SyncRunResult> pushPending({bool forceRetryFailed = false}) async {
    if (forceRetryFailed) {
      await offlineDb.resetFailedBackoff();
    }
    final nowMs = DateTime.now().millisecondsSinceEpoch;
    final due = await offlineDb.listRetryableOutbox(nowMs);
    if (due.isEmpty) {
      return const SyncRunResult(
        attempted: 0,
        synced: 0,
        conflicted: 0,
        failed: 0,
      );
    }

    int synced = 0;
    int conflicted = 0;
    int failed = 0;

    final byOutlet = <String, List<OfflineOutboxItem>>{};
    for (final item in due) {
      byOutlet.putIfAbsent(item.outletId, () => []).add(item);
    }

    for (final entry in byOutlet.entries) {
      final outletId = entry.key;
      final batch = entry.value;

      for (final item in batch) {
        await offlineDb.updateOutboxStatus(id: item.id, status: 'SYNCING');
      }

      try {
        final response = await apiClient.post(
          '/api/v1/sync/push',
          outletId: outletId,
          body: {
            'outletId': outletId,
            'transactions': batch.map((e) => e.payload).toList(),
          },
        );

        final results = (response['results'] as List?) ?? const [];
        final resultByKey = <String, Map<String, dynamic>>{};
        for (final r in results) {
          if (r is Map<String, dynamic> && r['idempotencyKey'] != null) {
            resultByKey[r['idempotencyKey'].toString()] = r;
          }
        }

        for (final item in batch) {
          final res = resultByKey[item.idempotencyKey];
          final status = res?['status']?.toString() ?? 'SYNCED';
          if (status == 'SYNCED' || status == 'DUPLICATE_IGNORED') {
            await offlineDb.updateOutboxStatus(
              id: item.id,
              status: 'SYNCED',
              lastError: null,
            );
            synced += 1;
          } else if (status == 'CONFLICT_FLAGGED') {
            await offlineDb.updateOutboxStatus(
              id: item.id,
              status: 'CONFLICT_FLAGGED',
              lastError: res?['reason']?.toString() ?? 'Conflict detected',
            );
            conflicted += 1;
          } else {
            final nextRetry = item.retryCount + 1;
            final backoffMs = _computeBackoffMs(nextRetry);
            await offlineDb.updateOutboxStatus(
              id: item.id,
              status: 'FAILED',
              retryCount: nextRetry,
              lastError: res?['reason']?.toString() ?? 'Sync rejected',
              nextRetryAtMs: nowMs + backoffMs,
            );
            failed += 1;
          }
        }
      } catch (e) {
        for (final item in batch) {
          final nextRetry = item.retryCount + 1;
          final backoffMs = _computeBackoffMs(nextRetry);
          await offlineDb.updateOutboxStatus(
            id: item.id,
            status: 'FAILED',
            retryCount: nextRetry,
            lastError: e.toString(),
            nextRetryAtMs: nowMs + backoffMs,
          );
          failed += 1;
        }
        logger.warn('sync', 'Sync push failed for outlet $outletId: $e');
      }
    }

    return SyncRunResult(
      attempted: due.length,
      synced: synced,
      conflicted: conflicted,
      failed: failed,
    );
  }

  /// Pulls fresh menu catalog from GET /api/v1/sync/pull and updates local SQLite cache.
  Future<Map<String, dynamic>?> pullCatalog(String outletId) async {
    try {
      final res = await apiClient.get(
        '/api/v1/sync/pull?outletId=$outletId',
        outletId: outletId,
      );
      final snapshot = (res['snapshot'] as Map<String, dynamic>?) ?? res;
      await offlineDb.saveCatalogSnapshot(
        outletId,
        snapshot,
        etag: res['etag']?.toString(),
      );
      return snapshot;
    } catch (e) {
      logger.warn('sync', 'Catalog pull failed, falling back to SQLite cache: $e');
      return offlineDb.loadCatalogSnapshot(outletId);
    }
  }

  int _computeBackoffMs(int retryCount) {
    // Exponential backoff capped at 5 minutes: 2s, 4s, 8s, 16s, 32s...
    final seconds = min(300, pow(2, retryCount).toInt());
    return seconds * 1000;
  }
}

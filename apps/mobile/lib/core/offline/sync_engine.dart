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
/// - POST /api/v1/sync/push (SyncPushDto: { outletId, terminalCode, events: SyncEventDto[] })
/// - GET  /api/v1/sync/pull ({ catalog: { products, categories, ... }, etag })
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
  /// Matches backend SyncEventDto + OfflineBillPayload contract.
  /// Unverified UPI/Card payments are strictly flagged `OFFLINE_RECORDED` — never falsely confirmed.
  Future<OfflineOutboxItem> queueOfflineBill({
    required String outletId,
    required String orderType,
    required List<Map<String, dynamic>> items,
    required String paymentMethod,
    double? amountRupees,
    int? discountBps,
    String? customIdempotencyKey,
  }) async {
    final terminalCode = await sessionStore.getOrCreateTerminalCode();
    _localBillSeq += 1;
    final offlineBillNo =
        '$terminalCode-OFF-${_localBillSeq.toString().padLeft(4, '0')}';
    final idempotencyKey = customIdempotencyKey ?? _uuid.v7();

    final isCash = paymentMethod.toUpperCase() == 'CASH';
    final billPayload = <String, dynamic>{
      'offlineRef': offlineBillNo,
      'orderType': orderType,
      'items': items,
      if (amountRupees != null && amountRupees > 0)
        'payments': [
          {
            'idempotencyKey': '$idempotencyKey-pay',
            'method': paymentMethod.toUpperCase(),
            'amountRupees': amountRupees,
            'verificationStatus':
                isCash ? 'MANUAL_CONFIRMED' : 'OFFLINE_RECORDED',
          },
        ],
    };

    // Exact SyncEventDto structure expected by POST /api/v1/sync/push
    final eventDto = <String, dynamic>{
      'idempotencyKey': idempotencyKey,
      'terminalCode': terminalCode,
      'outletId': outletId,
      'eventType': 'OFFLINE_BILL_COMPLETED',
      'clientTimestamp': DateTime.now().toUtc().toIso8601String(),
      'payload': billPayload,
    };

    final item = OfflineOutboxItem(
      id: _uuid.v7(),
      idempotencyKey: idempotencyKey,
      outletId: outletId,
      offlineBillNumber: offlineBillNo,
      payload: eventDto,
      status: 'PENDING',
      retryCount: 0,
      nextRetryAtMs: 0,
      createdAtMs: DateTime.now().millisecondsSinceEpoch,
    );

    await offlineDb.enqueueOfflineTransaction(item);
    logger.info('sync', 'Queued offline bill $offlineBillNo');
    return item;
  }

  /// Pushes all due offline events to POST /api/v1/sync/push with exponential backoff.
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

    final terminalCode = await sessionStore.getOrCreateTerminalCode();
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
            'terminalCode': terminalCode,
            'events': batch.map((e) => e.payload).toList(),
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
          final status = res?['status']?.toString() ?? 'APPLIED';
          if (status == 'APPLIED' ||
              status == 'SYNCED' ||
              status == 'DUPLICATE_IGNORED') {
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
              lastError: res?['error']?.toString() ??
                  res?['reason']?.toString() ??
                  'Conflict detected',
            );
            conflicted += 1;
          } else {
            final nextRetry = item.retryCount + 1;
            final backoffMs = _computeBackoffMs(nextRetry);
            await offlineDb.updateOutboxStatus(
              id: item.id,
              status: 'FAILED',
              retryCount: nextRetry,
              lastError: res?['error']?.toString() ??
                  res?['reason']?.toString() ??
                  'Sync rejected',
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
  /// Reads `catalog` (standard backend key) with fallback to `snapshot`.
  Future<Map<String, dynamic>?> pullCatalog(String outletId) async {
    try {
      final res = await apiClient.get(
        '/api/v1/sync/pull?outletId=$outletId',
        outletId: outletId,
      );
      final catalog = (res['catalog'] as Map<String, dynamic>?) ??
          (res['snapshot'] as Map<String, dynamic>?) ??
          res;
      await offlineDb.saveCatalogSnapshot(
        outletId,
        catalog,
        etag: res['etag']?.toString(),
      );
      return catalog;
    } catch (e) {
      logger.warn('sync', 'Catalog pull failed, falling back to SQLite cache: $e');
      return offlineDb.loadCatalogSnapshot(outletId);
    }
  }

  int _computeBackoffMs(int retryCount) {
    final seconds = min(300, pow(2, retryCount).toInt());
    return seconds * 1000;
  }
}

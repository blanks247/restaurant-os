import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:path/path.dart' as p;
import 'package:restaurant_os_mobile/core/api/api_client.dart';
import 'package:restaurant_os_mobile/core/config/app_config.dart';
import 'package:restaurant_os_mobile/core/logging/app_logger.dart';
import 'package:restaurant_os_mobile/core/offline/offline_db.dart';
import 'package:restaurant_os_mobile/core/offline/sync_engine.dart';
import 'package:restaurant_os_mobile/core/storage/secure_token_storage.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  setUpAll(() {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
  });

  group('SQLite Offline Persistence & Idempotent Sync Engine', () {
    test('persists catalog & draft cart across app restart and preserves unsynced bills on logout', () async {
      final tempDir = await Directory.systemTemp.createTemp('ros_mobile_db_');
      final dbPath = p.join(tempDir.path, 'restart_test.db');

      final db1 = OfflineDatabase(customPath: dbPath);
      await db1.saveCatalogSnapshot('outlet-1', {
        'products': [
          {
            'id': 'prod-1',
            'nameI18n': {'en-IN': 'Cold Coffee', 'te-IN': 'కోల్డ్ కాఫీ'},
            'basePricePaise': 12000,
          },
        ],
      });
      await db1.saveDraftCart('outlet-1', {
        'orderType': 'TAKEAWAY',
        'items': [
          {'productId': 'prod-1', 'quantity': 2, 'unitPricePaise': 12000},
        ],
      });
      await db1.enqueueOfflineTransaction(
        OfflineOutboxItem(
          id: 'tx-1',
          idempotencyKey: 'idemp-restart-1',
          outletId: 'outlet-1',
          offlineBillNumber: 'M-ABCD-OFF-0001',
          payload: const {'offlineBillNumber': 'M-ABCD-OFF-0001'},
          status: 'PENDING',
          retryCount: 0,
          nextRetryAtMs: 0,
          createdAtMs: DateTime.now().millisecondsSinceEpoch,
        ),
      );
      // Duplicate idempotencyKey must be ignored
      final dupAdded = await db1.enqueueOfflineTransaction(
        OfflineOutboxItem(
          id: 'tx-2',
          idempotencyKey: 'idemp-restart-1',
          outletId: 'outlet-1',
          offlineBillNumber: 'M-ABCD-OFF-0001',
          payload: const {'offlineBillNumber': 'M-ABCD-OFF-0001'},
          status: 'PENDING',
          retryCount: 0,
          nextRetryAtMs: 0,
          createdAtMs: DateTime.now().millisecondsSinceEpoch,
        ),
      );
      expect(dupAdded, isFalse);

      // Simulate app crash / restart by closing & reopening SQLite file
      await db1.close();

      final db2 = OfflineDatabase(customPath: dbPath);
      final restoredCatalog = await db2.loadCatalogSnapshot('outlet-1');
      final restoredCart = await db2.loadDraftCart('outlet-1');
      final outbox = await db2.listOutbox();

      expect((restoredCatalog?['products'] as List).length, 1);
      expect(restoredCart?['orderType'], 'TAKEAWAY');
      expect(outbox.length, 1);
      expect(outbox.first.offlineBillNumber, 'M-ABCD-OFF-0001');

      // Logout cleanup must wipe catalog & draft cart but NEVER discard unsynced bills
      await db2.clearNonFinancialCacheOnLogout();
      expect(await db2.loadCatalogSnapshot('outlet-1'), isNull);
      expect(await db2.loadDraftCart('outlet-1'), isNull);
      expect((await db2.listOutbox()).length, 1);

      await db2.close();
      await tempDir.delete(recursive: true);
    });

    test('pushes offline bills to /api/v1/sync/push with conflict handling & exponential backoff retry', () async {
      final db = OfflineDatabase(customPath: inMemoryDatabasePath);
      final sessionStore = SecureSessionStore(InMemorySecureStorage());
      await sessionStore.saveSession(
        const SessionSnapshot(
          accessToken: 'jwt-valid',
          userId: 'u-1',
          tenantId: 't-1',
          roleCode: 'CASHIER',
          fullName: 'Ravi',
          permissions: ['POS_ORDER_CREATE', 'POS_BILL_GENERATE'],
          isAllOutlets: false,
          allowedOutletIds: ['outlet-1'],
          preferredLocale: 'en-IN',
          activeOutletId: 'outlet-1',
        ),
      );

      bool simulateOffline = true;
      final mockHttp = MockClient((http.Request req) async {
        if (simulateOffline) {
          throw const SocketException('No internet');
        }
        final body = jsonDecode(req.body) as Map<String, dynamic>;
        expect(body['outletId'], 'outlet-1');
        expect((body['terminalCode'] as String).length, greaterThanOrEqualTo(2));
        final events = (body['events'] as List).cast<Map<String, dynamic>>();
        expect(events.first['eventType'], 'OFFLINE_BILL_COMPLETED');
        return http.Response(
          jsonEncode({
            'data': {
              'terminalCode': body['terminalCode'],
              'results': [
                {'idempotencyKey': events[0]['idempotencyKey'], 'status': 'APPLIED'},
                {
                  'idempotencyKey': events[1]['idempotencyKey'],
                  'status': 'CONFLICT_FLAGGED',
                  'error': 'Price mismatch',
                },
              ],
            },
          }),
          200,
        );
      });

      final apiClient = RestaurantOsApiClient(
        config: const AppConfig(
          apiBaseUrl: 'http://localhost:4000',
          appEnv: 'test',
          sentryDsn: '',
        ),
        sessionStore: sessionStore,
        logger: AppLogger(),
        httpClient: mockHttp,
      );

      final engine = MobileSyncEngine(
        offlineDb: db,
        apiClient: apiClient,
        sessionStore: sessionStore,
        logger: AppLogger(),
      );

      final b1 = await engine.queueOfflineBill(
        outletId: 'outlet-1',
        orderType: 'TAKEAWAY',
        items: const [{'productId': 'p-1', 'quantity': 1}],
        paymentMethod: 'CASH',
        amountRupees: 120.0,
      );
      final b2 = await engine.queueOfflineBill(
        outletId: 'outlet-1',
        orderType: 'TAKEAWAY',
        items: const [{'productId': 'p-2', 'quantity': 1}],
        paymentMethod: 'UPI',
        amountRupees: 150.0,
      );
      final p1Pay = ((b1.payload['payload'] as Map)['payments'] as List).first as Map;
      final p2Pay = ((b2.payload['payload'] as Map)['payments'] as List).first as Map;
      expect(p1Pay['verificationStatus'], 'MANUAL_CONFIRMED');
      expect(p2Pay['verificationStatus'], 'OFFLINE_RECORDED');

      // 1. Network offline -> marked FAILED with backoff
      final failRes = await engine.pushPending();
      expect(failRes.failed, 2);
      expect(failRes.synced, 0);

      // 2. Network restored -> forced retry syncs b1 and flags b2 conflict explicitly
      simulateOffline = false;
      final okRes = await engine.pushPending(forceRetryFailed: true);
      expect(okRes.synced, 1);
      expect(okRes.conflicted, 1);
      expect(okRes.failed, 0);

      final syncedRows = await db.listOutbox(statusFilter: 'SYNCED');
      final conflictRows = await db.listOutbox(statusFilter: 'CONFLICT_FLAGGED');
      expect(syncedRows.length, 1);
      expect(conflictRows.length, 1);
      expect(conflictRows.first.lastError, 'Price mismatch');

      await db.close();
    });
  });
}

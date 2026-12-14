import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:restaurant_os_mobile/core/api/api_client.dart';
import 'package:restaurant_os_mobile/core/config/app_config.dart';
import 'package:restaurant_os_mobile/core/logging/app_logger.dart';
import 'package:restaurant_os_mobile/core/notifications/notification_service.dart';
import 'package:restaurant_os_mobile/core/offline/offline_db.dart';
import 'package:restaurant_os_mobile/core/offline/sync_engine.dart';
import 'package:restaurant_os_mobile/core/printer/printer_bridge.dart';
import 'package:restaurant_os_mobile/core/storage/secure_token_storage.dart';
import 'package:restaurant_os_mobile/state/app_state.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  setUpAll(() {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
  });

  group('Auth Token Refresh, RBAC Tab Isolation & Notification Deep Links', () {
    test('automatically rotates access token on 401 and retries request', () async {
      final storage = InMemorySecureStorage();
      final sessionStore = SecureSessionStore(storage);
      await sessionStore.saveSession(
        const SessionSnapshot(
          accessToken: 'expired-jwt',
          refreshToken: 'valid-refresh',
          userId: 'u-1',
          tenantId: 't-1',
          roleCode: 'OWNER',
          fullName: 'Ramesh',
          permissions: ['*'],
          isAllOutlets: true,
          allowedOutletIds: ['outlet-1'],
          preferredLocale: 'en-IN',
          activeOutletId: 'outlet-1',
        ),
      );

      int overviewCalls = 0;
      final mockHttp = MockClient((http.Request req) async {
        if (req.url.path == '/api/v1/auth/refresh') {
          return http.Response(
            jsonEncode({'accessToken': 'fresh-jwt', 'refreshToken': 'fresh-refresh'}),
            200,
          );
        }
        if (req.url.path == '/api/v1/analytics/overview') {
          overviewCalls += 1;
          expect(req.headers['X-Outlet-Id'], 'outlet-1');
          if (req.headers['Authorization'] == 'Bearer expired-jwt') {
            return http.Response(jsonEncode({'message': 'Expired'}), 401);
          }
          expect(req.headers['Authorization'], 'Bearer fresh-jwt');
          return http.Response(jsonEncode({'kpis': {'billCount': 5}}), 200);
        }
        return http.Response('{}', 404);
      });

      final client = RestaurantOsApiClient(
        config: const AppConfig(
          apiBaseUrl: 'http://localhost:4000',
          appEnv: 'test',
          sentryDsn: '',
        ),
        sessionStore: sessionStore,
        logger: AppLogger(),
        httpClient: mockHttp,
      );

      final res = await client.get('/api/v1/analytics/overview');
      expect(overviewCalls, 2);
      expect((res['kpis'] as Map)['billCount'], 5);

      final updatedSession = await sessionStore.loadSession();
      expect(updatedSession?.accessToken, 'fresh-jwt');
      expect(updatedSession?.refreshToken, 'fresh-refresh');
    });

    test('enforces strict role-based tab visibility (Cashier vs Kitchen vs Owner)', () async {
      Future<List<MobileTabId>> tabsForPermissions(List<String> perms) async {
        final store = SecureSessionStore(InMemorySecureStorage());
        await store.saveSession(
          SessionSnapshot(
            accessToken: 'tok',
            userId: 'u',
            tenantId: 't',
            roleCode: 'ROLE',
            fullName: 'User',
            permissions: perms,
            isAllOutlets: false,
            allowedOutletIds: const ['o-1'],
            preferredLocale: 'en-IN',
            activeOutletId: 'o-1',
          ),
        );
        final db = OfflineDatabase(customPath: inMemoryDatabasePath);
        final logger = AppLogger();
        final api = RestaurantOsApiClient(
          config: const AppConfig(
            apiBaseUrl: 'http://localhost:4000',
            appEnv: 'test',
            sentryDsn: '',
          ),
          sessionStore: store,
          logger: logger,
        );
        final state = AppState(
          apiClient: api,
          sessionStore: store,
          offlineDb: db,
          syncEngine: MobileSyncEngine(
            offlineDb: db,
            apiClient: api,
            sessionStore: store,
            logger: logger,
          ),
          printQueue: PrintJobQueueService(
            offlineDb: db,
            transport: CompositeEscPosTransport(),
            logger: logger,
          ),
          notificationService: MobileNotificationService(
            apiClient: api,
            sessionStore: store,
            logger: logger,
          ),
          logger: logger,
        );
        await state.bootstrap();
        await db.close();
        return state.authorizedTabs;
      }

      // Kitchen Staff must ONLY see Kitchen, Printers, Settings (NO Dashboard, NO POS, NO AI)
      final kitchenTabs = await tabsForPermissions(['kds.view']);
      expect(kitchenTabs, containsAll([MobileTabId.kds, MobileTabId.printers, MobileTabId.settings]));
      expect(kitchenTabs, isNot(contains(MobileTabId.dashboard)));
      expect(kitchenTabs, isNot(contains(MobileTabId.pos)));
      expect(kitchenTabs, isNot(contains(MobileTabId.ai)));

      // Cashier must see POS & Printers & Settings (NO Owner Dashboard, NO Inventory, NO AI)
      final cashierTabs = await tabsForPermissions(['pos.order.create', 'pos.bill.finalize']);
      expect(cashierTabs, containsAll([MobileTabId.pos, MobileTabId.printers, MobileTabId.settings]));
      expect(cashierTabs, isNot(contains(MobileTabId.dashboard)));
      expect(cashierTabs, isNot(contains(MobileTabId.inventory)));

      // Owner (*) sees all workflows
      final ownerTabs = await tabsForPermissions(['*']);
      expect(ownerTabs.length, 7);
    });

    test('resolves notification deep-link routes accurately', () {
      expect(MobileNotificationService.resolveDeepLinkRoute('NEW_ORDER'), 'pos');
      expect(MobileNotificationService.resolveDeepLinkRoute('KOT_UPDATE'), 'kds');
      expect(MobileNotificationService.resolveDeepLinkRoute('LOW_STOCK'), 'inventory');
      expect(MobileNotificationService.resolveDeepLinkRoute('HEALTH_ALERT'), 'dashboard');
    });
  });
}

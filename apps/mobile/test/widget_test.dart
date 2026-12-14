import 'package:flutter_test/flutter_test.dart';
import 'package:restaurant_os_mobile/core/api/api_client.dart';
import 'package:restaurant_os_mobile/core/config/app_config.dart';
import 'package:restaurant_os_mobile/core/i18n/app_localizations.dart';
import 'package:restaurant_os_mobile/core/logging/app_logger.dart';
import 'package:restaurant_os_mobile/core/notifications/notification_service.dart';
import 'package:restaurant_os_mobile/core/offline/offline_db.dart';
import 'package:restaurant_os_mobile/core/offline/sync_engine.dart';
import 'package:restaurant_os_mobile/core/printer/printer_bridge.dart';
import 'package:restaurant_os_mobile/core/storage/secure_token_storage.dart';
import 'package:restaurant_os_mobile/main.dart';
import 'package:restaurant_os_mobile/state/app_state.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  setUpAll(() {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
  });

  AppState buildTestAppState() {
    final store = SecureSessionStore(InMemorySecureStorage());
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
    return AppState(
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
  }

  testWidgets('LoginScreen renders cleanly and switches EN -> HI -> TE', (tester) async {
    final state = buildTestAppState();
    await tester.pumpWidget(RestaurantOsMobileApp(appState: state));

    expect(find.text('Sign In'), findsOneWidget);

    state.setLocale(AppLocale.hiIn);
    await tester.pumpAndSettle();
    expect(find.text('साइन इन करें'), findsOneWidget);

    state.setLocale(AppLocale.teIn);
    await tester.pumpAndSettle();
    expect(find.text('సైన్ ఇన్ చేయండి'), findsOneWidget);
  });

  testWidgets('Switching language preserves active POS cart items without data loss', (tester) async {
    final state = buildTestAppState();
    state.addToCart(
      MobileCartItem(
        productId: 'p-1',
        nameI18n: const {
          'en-IN': 'Filter Coffee',
          'hi-IN': 'फ़िल्टर कॉफ़ी',
          'te-IN': 'ఫిల్టర్ కాఫీ',
        },
        unitPricePaise: 8000,
        quantity: 2,
      ),
    );

    expect(state.cart.length, 1);
    expect(state.estimatedSubtotalPaise, 16000);

    state.setLocale(AppLocale.teIn);
    expect(state.cart.length, 1);
    expect(state.cart.first.quantity, 2);
    expect(state.cart.first.localizedName(state.locale), 'ఫిల్టర్ కాఫీ');

    state.setLocale(AppLocale.hiIn);
    expect(state.cart.first.localizedName(state.locale), 'फ़िल्टर कॉफ़ी');
    expect(state.estimatedSubtotalPaise, 16000);
  });
}

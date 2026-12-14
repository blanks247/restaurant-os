import 'package:flutter/material.dart';
import 'core/api/api_client.dart';
import 'core/config/app_config.dart';
import 'core/logging/app_logger.dart';
import 'core/notifications/notification_service.dart';
import 'core/offline/offline_db.dart';
import 'core/offline/sync_engine.dart';
import 'core/printer/printer_bridge.dart';
import 'core/storage/secure_token_storage.dart';
import 'features/auth/login_screen.dart';
import 'features/shell/role_shell.dart';
import 'state/app_state.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();

  final config = AppConfig.fromEnvironment();
  final logger = AppLogger();
  final sessionStore = SecureSessionStore(FlutterKeyValueSecureStorage());
  final offlineDb = OfflineDatabase();
  final apiClient = RestaurantOsApiClient(
    config: config,
    sessionStore: sessionStore,
    logger: logger,
  );
  final syncEngine = MobileSyncEngine(
    offlineDb: offlineDb,
    apiClient: apiClient,
    sessionStore: sessionStore,
    logger: logger,
  );
  final printQueue = PrintJobQueueService(
    offlineDb: offlineDb,
    transport: CompositeEscPosTransport(),
    apiClient: apiClient,
    logger: logger,
  );
  final notificationService = MobileNotificationService(
    apiClient: apiClient,
    sessionStore: sessionStore,
    logger: logger,
  );

  final appState = AppState(
    apiClient: apiClient,
    sessionStore: sessionStore,
    offlineDb: offlineDb,
    syncEngine: syncEngine,
    printQueue: printQueue,
    notificationService: notificationService,
    logger: logger,
  );

  await appState.bootstrap();
  runApp(RestaurantOsMobileApp(appState: appState));
}

class RestaurantOsMobileApp extends StatelessWidget {
  final AppState appState;

  const RestaurantOsMobileApp({super.key, required this.appState});

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: appState,
      builder: (context, _) {
        return MaterialApp(
          title: appState.l10n.t('app.name'),
          debugShowCheckedModeBanner: false,
          theme: ThemeData(
            colorScheme: ColorScheme.fromSeed(
              seedColor: const Color(0xFFEA580C),
            ),
            useMaterial3: true,
          ),
          home: appState.isAuthenticated
              ? RoleShell(appState: appState)
              : LoginScreen(appState: appState),
        );
      },
    );
  }
}

import 'dart:io';
import '../api/api_client.dart';
import '../logging/app_logger.dart';
import '../storage/secure_token_storage.dart';

class NotificationPreferences {
  final bool newOrders;
  final bool kitchenUpdates;
  final bool lowStockAlerts;
  final bool businessAlerts;

  const NotificationPreferences({
    this.newOrders = true,
    this.kitchenUpdates = true,
    this.lowStockAlerts = true,
    this.businessAlerts = true,
  });

  Map<String, bool> toJson() => {
        'newOrders': newOrders,
        'kitchenUpdates': kitchenUpdates,
        'lowStockAlerts': lowStockAlerts,
        'businessAlerts': businessAlerts,
      };
}

/// Manages FCM device token registration, notification preferences, deep-link routing,
/// and logout revocation via /api/v1/mobile/devices/*.
class MobileNotificationService {
  final RestaurantOsApiClient apiClient;
  final SecureSessionStore sessionStore;
  final AppLogger logger;

  String? _registeredDeviceId;
  String providerMode = 'SANDBOX_LOG';

  MobileNotificationService({
    required this.apiClient,
    required this.sessionStore,
    required this.logger,
  });

  String? get registeredDeviceId => _registeredDeviceId;

  Future<void> registerOrRefreshToken({
    required String fcmToken,
    required String deviceName,
    String? outletId,
    NotificationPreferences preferences = const NotificationPreferences(),
  }) async {
    final platform = Platform.isIOS ? 'IOS' : 'ANDROID';
    try {
      final status = await apiClient.get('/api/v1/mobile/notifications/status');
      providerMode = status['mode']?.toString() ?? 'SANDBOX_LOG';

      final res = await apiClient.post(
        '/api/v1/mobile/devices/register',
        outletId: outletId,
        body: {
          'platform': platform,
          'deviceName': deviceName,
          'fcmToken': fcmToken,
          if (outletId != null && outletId.isNotEmpty) 'outletId': outletId,
          'enabledTopics': preferences.toJson(),
        },
      );
      _registeredDeviceId = res['id']?.toString();
      await sessionStore.saveFcmToken(fcmToken);
    } catch (e) {
      logger.warn('notifications', 'Device token registration deferred: $e');
    }
  }

  Future<void> updatePreferences(NotificationPreferences prefs) async {
    if (_registeredDeviceId == null) return;
    await apiClient.patch(
      '/api/v1/mobile/devices/$_registeredDeviceId/preferences',
      body: {'enabledTopics': prefs.toJson()},
    );
  }

  Future<void> revokeOnLogout() async {
    final token = await sessionStore.loadFcmToken();
    if (token != null && token.isNotEmpty) {
      try {
        await apiClient.post(
          '/api/v1/mobile/devices/revoke',
          body: {'fcmToken': token},
        );
      } catch (e) {
        logger.warn('notifications', 'Best-effort device revocation failed: $e');
      }
      await sessionStore.clearFcmToken();
    }
    _registeredDeviceId = null;
  }

  /// Maps notification deep-link types to mobile navigation tab keys.
  static String resolveDeepLinkRoute(String notificationType) {
    return switch (notificationType) {
      'NEW_ORDER' => 'pos',
      'KOT_UPDATE' => 'kds',
      'LOW_STOCK' => 'inventory',
      'HEALTH_ALERT' => 'dashboard',
      _ => 'dashboard',
    };
  }
}

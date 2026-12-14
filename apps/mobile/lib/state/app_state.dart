import 'package:flutter/foundation.dart';
import '../core/api/api_client.dart';
import '../core/i18n/app_localizations.dart';
import '../core/logging/app_logger.dart';
import '../core/notifications/notification_service.dart';
import '../core/offline/offline_db.dart';
import '../core/offline/sync_engine.dart';
import '../core/printer/printer_bridge.dart';
import '../core/storage/secure_token_storage.dart';

class MobileCartItem {
  final String productId;
  final Map<String, String> nameI18n;
  final int unitPricePaise;
  final String? variantId;
  final String? variantName;
  int quantity;

  MobileCartItem({
    required this.productId,
    required this.nameI18n,
    required this.unitPricePaise,
    this.variantId,
    this.variantName,
    this.quantity = 1,
  });

  String localizedName(AppLocale locale) =>
      nameI18n[locale.code] ??
      nameI18n['en-IN'] ??
      (nameI18n.values.isNotEmpty ? nameI18n.values.first : productId);

  Map<String, dynamic> toJson() => {
        'productId': productId,
        'nameI18n': nameI18n,
        'unitPricePaise': unitPricePaise,
        'variantId': variantId,
        'variantName': variantName,
        'quantity': quantity,
      };

  factory MobileCartItem.fromJson(Map<String, dynamic> json) => MobileCartItem(
        productId: json['productId'] as String,
        nameI18n: Map<String, String>.from(
          (json['nameI18n'] as Map?) ?? const {'en-IN': 'Item'},
        ),
        unitPricePaise: (json['unitPricePaise'] as num?)?.toInt() ?? 0,
        variantId: json['variantId'] as String?,
        variantName: json['variantName'] as String?,
        quantity: (json['quantity'] as num?)?.toInt() ?? 1,
      );
}

enum MobileTabId {
  dashboard,
  pos,
  kds,
  inventory,
  ai,
  printers,
  settings,
}

class AppState extends ChangeNotifier {
  final RestaurantOsApiClient apiClient;
  final SecureSessionStore sessionStore;
  final OfflineDatabase offlineDb;
  final MobileSyncEngine syncEngine;
  final PrintJobQueueService printQueue;
  final MobileNotificationService notificationService;
  final AppLogger logger;

  SessionSnapshot? _session;
  AppLocale _locale = AppLocale.enIn;
  bool _isOnline = true;
  bool _isSyncing = false;
  int _pendingOutboxCount = 0;
  String _orderType = 'DINE_IN';
  final List<MobileCartItem> _cart = <MobileCartItem>[];
  NotificationPreferences _notificationPrefs = const NotificationPreferences();

  AppState({
    required this.apiClient,
    required this.sessionStore,
    required this.offlineDb,
    required this.syncEngine,
    required this.printQueue,
    required this.notificationService,
    required this.logger,
  }) {
    apiClient.onSessionExpired = () {
      _session = null;
      notifyListeners();
    };
  }

  SessionSnapshot? get session => _session;
  bool get isAuthenticated => _session != null && _session!.accessToken.isNotEmpty;
  AppLocale get locale => _locale;
  AppLocalizations get l10n => AppLocalizations(_locale);
  bool get isOnline => _isOnline;
  bool get isSyncing => _isSyncing;
  int get pendingOutboxCount => _pendingOutboxCount;
  String get orderType => _orderType;
  List<MobileCartItem> get cart => List.unmodifiable(_cart);
  NotificationPreferences get notificationPrefs => _notificationPrefs;

  String get activeOutletId => _session?.activeOutletId ?? '';

  /// Strictly derives visible mobile tabs from server-issued RBAC permissions.
  List<MobileTabId> get authorizedTabs {
    final s = _session;
    if (s == null) return const [];
    final tabs = <MobileTabId>[];
    if (s.hasPermission('finance.reports.read')) {
      tabs.add(MobileTabId.dashboard);
    }
    if (s.hasPermission('pos.order.create') ||
        s.hasPermission('pos.bill.finalize')) {
      tabs.add(MobileTabId.pos);
    }
    if (s.hasPermission('kds.view')) {
      tabs.add(MobileTabId.kds);
    }
    if (s.hasPermission('inventory.read') ||
        s.hasPermission('inventory.write')) {
      tabs.add(MobileTabId.inventory);
    }
    if (s.hasPermission('finance.reports.read')) {
      tabs.add(MobileTabId.ai);
    }
    if (s.hasPermission('pos.order.create') ||
        s.hasPermission('pos.bill.finalize') ||
        s.hasPermission('kds.view')) {
      tabs.add(MobileTabId.printers);
    }
    tabs.add(MobileTabId.settings);
    return tabs;
  }

  Future<void> bootstrap() async {
    final saved = await sessionStore.loadSession();
    if (saved != null) {
      _session = saved;
      _locale = AppLocale.fromCode(saved.preferredLocale);
      await _restoreDraftCart();
      await refreshOutboxCount();
    }
    notifyListeners();
  }

  Future<void> login(String email, String password) async {
    final res = await apiClient.login(email: email, password: password);
    final user = (res['user'] as Map<String, dynamic>?) ?? {};
    final allowedOutlets =
        List<String>.from((user['allowedOutletIds'] as List?) ?? const []);
    String activeOutlet = allowedOutlets.isNotEmpty ? allowedOutlets.first : '';

    final snapshot = SessionSnapshot(
      accessToken: res['accessToken'] as String? ?? '',
      refreshToken: res['refreshToken'] as String?,
      userId: user['userId']?.toString() ?? user['id']?.toString() ?? '',
      tenantId: user['tenantId']?.toString() ?? '',
      roleCode: user['roleCode']?.toString() ?? 'STAFF',
      fullName: user['fullName']?.toString() ?? email,
      permissions: List<String>.from((user['permissions'] as List?) ?? const []),
      isAllOutlets: user['isAllOutlets'] == true,
      allowedOutletIds: allowedOutlets,
      preferredLocale: user['preferredLocale']?.toString() ?? _locale.code,
      activeOutletId: activeOutlet,
    );

    await sessionStore.saveSession(snapshot);
    _session = snapshot;
    _locale = AppLocale.fromCode(snapshot.preferredLocale);

    // Resolve outlet if all-outlets owner has no allowedOutletIds cached yet
    if (activeOutlet.isEmpty) {
      try {
        final outletsRes = await apiClient.get('/api/v1/outlets');
        final outlets = (outletsRes['outlets'] as List?) ?? const [];
        if (outlets.isNotEmpty && outlets.first is Map) {
          activeOutlet = (outlets.first as Map)['id']?.toString() ?? '';
          if (activeOutlet.isNotEmpty) {
            await setActiveOutlet(activeOutlet);
          }
        }
      } catch (e) {
        logger.warn('auth', 'Could not fetch default outlet on login: $e');
      }
    }

    await _restoreDraftCart();
    await refreshOutboxCount();
    notifyListeners();
  }

  Future<void> logout() async {
    await notificationService.revokeOnLogout();
    await apiClient.logout();
    await offlineDb.clearNonFinancialCacheOnLogout();
    _cart.clear();
    _session = null;
    notifyListeners();
  }

  /// Language switching NEVER clears unsaved cart or draft state.
  void setLocale(AppLocale next) {
    if (_locale == next) return;
    _locale = next;
    notifyListeners();
  }

  Future<void> setActiveOutlet(String outletId) async {
    final s = _session;
    if (s == null || outletId.isEmpty) return;
    if (!s.isAllOutlets && !s.allowedOutletIds.contains(outletId)) {
      return;
    }
    _session = SessionSnapshot(
      accessToken: s.accessToken,
      refreshToken: s.refreshToken,
      userId: s.userId,
      tenantId: s.tenantId,
      roleCode: s.roleCode,
      fullName: s.fullName,
      permissions: s.permissions,
      isAllOutlets: s.isAllOutlets,
      allowedOutletIds: s.allowedOutletIds,
      preferredLocale: _locale.code,
      activeOutletId: outletId,
    );
    await sessionStore.saveSession(_session!);
    await _restoreDraftCart();
    notifyListeners();
  }

  void setOnlineStatus(bool online) {
    if (_isOnline == online) return;
    _isOnline = online;
    notifyListeners();
  }

  void setOrderType(String next) {
    _orderType = next;
    _persistDraftCart();
    notifyListeners();
  }

  void addToCart(MobileCartItem item) {
    final idx = _cart.indexWhere(
      (c) => c.productId == item.productId && c.variantId == item.variantId,
    );
    if (idx >= 0) {
      _cart[idx].quantity += item.quantity;
    } else {
      _cart.add(item);
    }
    _persistDraftCart();
    notifyListeners();
  }

  void updateCartQty(int index, int delta) {
    if (index < 0 || index >= _cart.length) return;
    _cart[index].quantity += delta;
    if (_cart[index].quantity <= 0) {
      _cart.removeAt(index);
    }
    _persistDraftCart();
    notifyListeners();
  }

  Future<void> clearCart() async {
    _cart.clear();
    if (activeOutletId.isNotEmpty) {
      await offlineDb.clearDraftCart(activeOutletId);
    }
    notifyListeners();
  }

  int get estimatedSubtotalPaise => _cart.fold<int>(
        0,
        (sum, item) => sum + (item.unitPricePaise * item.quantity),
      );

  Future<void> _persistDraftCart() async {
    if (activeOutletId.isEmpty) return;
    await offlineDb.saveDraftCart(activeOutletId, {
      'orderType': _orderType,
      'items': _cart.map((e) => e.toJson()).toList(),
    });
  }

  Future<void> _restoreDraftCart() async {
    if (activeOutletId.isEmpty) return;
    final draft = await offlineDb.loadDraftCart(activeOutletId);
    _cart.clear();
    if (draft != null) {
      _orderType = draft['orderType']?.toString() ?? 'DINE_IN';
      final items = (draft['items'] as List?) ?? const [];
      for (final raw in items) {
        if (raw is Map<String, dynamic>) {
          _cart.add(MobileCartItem.fromJson(raw));
        }
      }
    }
  }

  Future<void> refreshOutboxCount() async {
    final all = await offlineDb.listOutbox();
    _pendingOutboxCount = all
        .where((e) => e.status == 'PENDING' || e.status == 'FAILED')
        .length;
    notifyListeners();
  }

  Future<SyncRunResult> syncNow({bool forceRetry = true}) async {
    _isSyncing = true;
    notifyListeners();
    try {
      final result = await syncEngine.pushPending(forceRetryFailed: forceRetry);
      await refreshOutboxCount();
      return result;
    } finally {
      _isSyncing = false;
      notifyListeners();
    }
  }

  Future<void> updateNotificationPreferences(NotificationPreferences next) async {
    _notificationPrefs = next;
    notifyListeners();
    try {
      await notificationService.updatePreferences(next);
    } catch (e) {
      logger.warn('notifications', 'Preference update deferred: $e');
    }
  }
}

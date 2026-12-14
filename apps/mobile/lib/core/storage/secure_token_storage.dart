import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Abstraction over hardware-backed encrypted storage (Android Keystore / iOS Keychain)
/// so automated unit/widget tests can swap in an in-memory store safely.
abstract class KeyValueSecureStorage {
  Future<void> write(String key, String value);
  Future<String?> read(String key);
  Future<void> delete(String key);
  Future<void> deleteAll();
}

class FlutterKeyValueSecureStorage implements KeyValueSecureStorage {
  final FlutterSecureStorage _storage;

  FlutterKeyValueSecureStorage([FlutterSecureStorage? storage])
      : _storage = storage ??
            const FlutterSecureStorage(
              aOptions: AndroidOptions(encryptedSharedPreferences: true),
              iOptions: IOSOptions(
                accessibility: KeychainAccessibility.first_unlock_this_device,
              ),
            );

  @override
  Future<void> write(String key, String value) =>
      _storage.write(key: key, value: value);

  @override
  Future<String?> read(String key) => _storage.read(key: key);

  @override
  Future<void> delete(String key) => _storage.delete(key: key);

  @override
  Future<void> deleteAll() => _storage.deleteAll();
}

class InMemorySecureStorage implements KeyValueSecureStorage {
  final Map<String, String> _map = <String, String>{};

  @override
  Future<void> write(String key, String value) async => _map[key] = value;

  @override
  Future<String?> read(String key) async => _map[key];

  @override
  Future<void> delete(String key) async => _map.remove(key);

  @override
  Future<void> deleteAll() async => _map.clear();
}

class SessionSnapshot {
  final String accessToken;
  final String? refreshToken;
  final String userId;
  final String tenantId;
  final String roleCode;
  final String fullName;
  final List<String> permissions;
  final bool isAllOutlets;
  final List<String> allowedOutletIds;
  final String preferredLocale;
  final String activeOutletId;

  const SessionSnapshot({
    required this.accessToken,
    this.refreshToken,
    required this.userId,
    required this.tenantId,
    required this.roleCode,
    required this.fullName,
    required this.permissions,
    required this.isAllOutlets,
    required this.allowedOutletIds,
    required this.preferredLocale,
    required this.activeOutletId,
  });

  bool hasPermission(String permission) {
    return permissions.contains('*') || permissions.contains(permission);
  }

  Map<String, dynamic> toJson() => {
        'accessToken': accessToken,
        'refreshToken': refreshToken,
        'userId': userId,
        'tenantId': tenantId,
        'roleCode': roleCode,
        'fullName': fullName,
        'permissions': permissions,
        'isAllOutlets': isAllOutlets,
        'allowedOutletIds': allowedOutletIds,
        'preferredLocale': preferredLocale,
        'activeOutletId': activeOutletId,
      };

  factory SessionSnapshot.fromJson(Map<String, dynamic> json) {
    return SessionSnapshot(
      accessToken: json['accessToken'] as String? ?? '',
      refreshToken: json['refreshToken'] as String?,
      userId: json['userId'] as String? ?? '',
      tenantId: json['tenantId'] as String? ?? '',
      roleCode: json['roleCode'] as String? ?? 'STAFF',
      fullName: json['fullName'] as String? ?? '',
      permissions: List<String>.from(json['permissions'] as List? ?? const []),
      isAllOutlets: json['isAllOutlets'] as bool? ?? false,
      allowedOutletIds:
          List<String>.from(json['allowedOutletIds'] as List? ?? const []),
      preferredLocale: json['preferredLocale'] as String? ?? 'en-IN',
      activeOutletId: json['activeOutletId'] as String? ?? '',
    );
  }
}

class SecureSessionStore {
  static const _sessionKey = 'restaurantos.session.v1';
  static const _terminalCodeKey = 'restaurantos.terminal_code.v1';
  static const _fcmTokenKey = 'restaurantos.fcm_token.v1';

  final KeyValueSecureStorage storage;

  SecureSessionStore(this.storage);

  Future<void> saveSession(SessionSnapshot session) async {
    await storage.write(_sessionKey, jsonEncode(session.toJson()));
  }

  Future<SessionSnapshot?> loadSession() async {
    final raw = await storage.read(_sessionKey);
    if (raw == null || raw.isEmpty) return null;
    try {
      return SessionSnapshot.fromJson(
        jsonDecode(raw) as Map<String, dynamic>,
      );
    } catch (_) {
      await storage.delete(_sessionKey);
      return null;
    }
  }

  Future<void> clearSession() async {
    await storage.delete(_sessionKey);
  }

  Future<String> getOrCreateTerminalCode() async {
    final existing = await storage.read(_terminalCodeKey);
    if (existing != null && existing.isNotEmpty) return existing;
    final code =
        'M-${DateTime.now().millisecondsSinceEpoch.toRadixString(36).toUpperCase().substring(2, 6)}';
    await storage.write(_terminalCodeKey, code);
    return code;
  }

  Future<void> saveFcmToken(String token) => storage.write(_fcmTokenKey, token);
  Future<String?> loadFcmToken() => storage.read(_fcmTokenKey);
  Future<void> clearFcmToken() => storage.delete(_fcmTokenKey);
}

import 'dart:async';
import 'dart:convert';
import 'package:http/http.dart' as http;
import '../config/app_config.dart';
import '../logging/app_logger.dart';
import '../storage/secure_token_storage.dart';

class ApiException implements Exception {
  final int statusCode;
  final String message;
  final String? code;

  const ApiException({
    required this.statusCode,
    required this.message,
    this.code,
  });

  bool get isUnauthorized => statusCode == 401;
  bool get isForbidden => statusCode == 403;
  bool get isNetworkError => statusCode == 0;

  @override
  String toString() => 'ApiException($statusCode, $code): $message';
}

/// Centralized HTTP API client for RestaurantOS Backend.
/// - Attaches Bearer JWT + X-Outlet-Id (never sends client-trusted tenantId)
/// - Automatically attempts refresh-token rotation once on 401
/// - Supports Idempotency-Key headers for financial/order/print mutations
class RestaurantOsApiClient {
  final AppConfig config;
  final SecureSessionStore sessionStore;
  final AppLogger logger;
  final http.Client httpClient;
  void Function()? onSessionExpired;

  RestaurantOsApiClient({
    required this.config,
    required this.sessionStore,
    required this.logger,
    http.Client? httpClient,
    this.onSessionExpired,
  }) : httpClient = httpClient ?? http.Client();

  Future<Map<String, dynamic>> login({
    required String email,
    required String password,
  }) async {
    final data = await _rawRequest(
      method: 'POST',
      path: '/api/v1/auth/login',
      body: {'email': email.trim(), 'password': password},
      authenticated: false,
    );
    return data;
  }

  Future<void> logout() async {
    try {
      await _rawRequest(
        method: 'POST',
        path: '/api/v1/auth/logout',
        authenticated: true,
      );
    } catch (e) {
      logger.warn('api', 'Best-effort server logout failed: $e');
    } finally {
      await sessionStore.clearSession();
    }
  }

  Future<Map<String, dynamic>> get(
    String path, {
    String? outletId,
  }) =>
      _requestWithRefresh(method: 'GET', path: path, outletId: outletId);

  Future<Map<String, dynamic>> post(
    String path, {
    Map<String, dynamic>? body,
    String? outletId,
    String? idempotencyKey,
  }) =>
      _requestWithRefresh(
        method: 'POST',
        path: path,
        body: body,
        outletId: outletId,
        idempotencyKey: idempotencyKey,
      );

  Future<Map<String, dynamic>> patch(
    String path, {
    Map<String, dynamic>? body,
    String? outletId,
    String? idempotencyKey,
  }) =>
      _requestWithRefresh(
        method: 'PATCH',
        path: path,
        body: body,
        outletId: outletId,
        idempotencyKey: idempotencyKey,
      );

  Future<Map<String, dynamic>> _requestWithRefresh({
    required String method,
    required String path,
    Map<String, dynamic>? body,
    String? outletId,
    String? idempotencyKey,
  }) async {
    try {
      return await _rawRequest(
        method: method,
        path: path,
        body: body,
        outletId: outletId,
        idempotencyKey: idempotencyKey,
        authenticated: true,
      );
    } on ApiException catch (e) {
      if (!e.isUnauthorized) rethrow;
      final refreshed = await _attemptRefresh();
      if (!refreshed) {
        await sessionStore.clearSession();
        onSessionExpired?.call();
        rethrow;
      }
      return _rawRequest(
        method: method,
        path: path,
        body: body,
        outletId: outletId,
        idempotencyKey: idempotencyKey,
        authenticated: true,
      );
    }
  }

  Future<bool> _attemptRefresh() async {
    final current = await sessionStore.loadSession();
    if (current == null ||
        current.refreshToken == null ||
        current.refreshToken!.isEmpty) {
      return false;
    }
    try {
      final res = await _rawRequest(
        method: 'POST',
        path: '/api/v1/auth/refresh',
        body: {'refreshToken': current.refreshToken},
        authenticated: false,
      );
      final newAccess = res['accessToken'] as String?;
      if (newAccess == null || newAccess.isEmpty) return false;
      final updated = SessionSnapshot(
        accessToken: newAccess,
        refreshToken: (res['refreshToken'] as String?) ?? current.refreshToken,
        userId: current.userId,
        tenantId: current.tenantId,
        roleCode: current.roleCode,
        fullName: current.fullName,
        permissions: current.permissions,
        isAllOutlets: current.isAllOutlets,
        allowedOutletIds: current.allowedOutletIds,
        preferredLocale: current.preferredLocale,
        activeOutletId: current.activeOutletId,
      );
      await sessionStore.saveSession(updated);
      return true;
    } catch (_) {
      return false;
    }
  }

  Future<Map<String, dynamic>> _rawRequest({
    required String method,
    required String path,
    Map<String, dynamic>? body,
    String? outletId,
    String? idempotencyKey,
    required bool authenticated,
  }) async {
    final uri = Uri.parse('${config.apiBaseUrl}$path');
    final headers = <String, String>{
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    };

    if (authenticated) {
      final session = await sessionStore.loadSession();
      if (session != null && session.accessToken.isNotEmpty) {
        headers['Authorization'] = 'Bearer ${session.accessToken}';
      }
      final effectiveOutlet = outletId ?? session?.activeOutletId;
      if (effectiveOutlet != null && effectiveOutlet.isNotEmpty) {
        headers['X-Outlet-Id'] = effectiveOutlet;
      }
    }

    if (idempotencyKey != null && idempotencyKey.isNotEmpty) {
      headers['Idempotency-Key'] = idempotencyKey;
    }

    http.Response response;
    try {
      final future = switch (method) {
        'GET' => httpClient.get(uri, headers: headers),
        'POST' => httpClient.post(
            uri,
            headers: headers,
            body: body != null ? jsonEncode(body) : null,
          ),
        'PATCH' => httpClient.patch(
            uri,
            headers: headers,
            body: body != null ? jsonEncode(body) : null,
          ),
        _ => throw UnsupportedError('Unsupported HTTP method: $method'),
      };
      response = await future.timeout(config.requestTimeout);
    } on TimeoutException {
      throw const ApiException(
        statusCode: 0,
        code: 'NETWORK_TIMEOUT',
        message: 'Network timeout. Operating in offline mode if supported.',
      );
    } catch (e) {
      throw ApiException(
        statusCode: 0,
        code: 'NETWORK_ERROR',
        message: 'Network unreachable: $e',
      );
    }

    Map<String, dynamic> decoded = <String, dynamic>{};
    if (response.body.isNotEmpty) {
      try {
        final raw = jsonDecode(response.body);
        if (raw is Map<String, dynamic>) {
          decoded = raw;
        } else {
          decoded = {'data': raw};
        }
      } catch (_) {
        decoded = {'raw': response.body};
      }
    }

    if (response.statusCode >= 200 && response.statusCode < 300) {
      // Unwrap standard RestaurantOS `{ data: { ... } }` envelope while keeping
      // non-enveloped responses (e.g. `/health/ready`, list responses) intact.
      if (decoded.length == 1 && decoded['data'] is Map<String, dynamic>) {
        return decoded['data'] as Map<String, dynamic>;
      }
      return decoded;
    }

    final errorObj = decoded['error'];
    final msg = (errorObj is Map ? errorObj['message']?.toString() : null) ??
        decoded['message']?.toString() ??
        'Request failed (${response.statusCode})';
    final code = (errorObj is Map ? errorObj['code']?.toString() : null) ??
        decoded['code']?.toString();
    throw ApiException(
      statusCode: response.statusCode,
      code: code,
      message: msg,
    );
  }
}

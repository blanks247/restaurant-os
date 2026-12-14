import 'dart:convert';
import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';

class OfflineOutboxItem {
  final String id;
  final String idempotencyKey;
  final String outletId;
  final String offlineBillNumber;
  final Map<String, dynamic> payload;
  final String status; // PENDING, SYNCING, SYNCED, FAILED, CONFLICT_FLAGGED
  final int retryCount;
  final String? lastError;
  final int nextRetryAtMs;
  final int createdAtMs;

  const OfflineOutboxItem({
    required this.id,
    required this.idempotencyKey,
    required this.outletId,
    required this.offlineBillNumber,
    required this.payload,
    required this.status,
    required this.retryCount,
    this.lastError,
    required this.nextRetryAtMs,
    required this.createdAtMs,
  });

  factory OfflineOutboxItem.fromRow(Map<String, Object?> row) {
    return OfflineOutboxItem(
      id: row['id'] as String,
      idempotencyKey: row['idempotency_key'] as String,
      outletId: row['outlet_id'] as String,
      offlineBillNumber: row['offline_bill_number'] as String,
      payload: jsonDecode(row['payload_json'] as String) as Map<String, dynamic>,
      status: row['status'] as String,
      retryCount: row['retry_count'] as int,
      lastError: row['last_error'] as String?,
      nextRetryAtMs: row['next_retry_at_ms'] as int,
      createdAtMs: row['created_at_ms'] as int,
    );
  }
}

class LocalPrinterConfig {
  final String id;
  final String name;
  final String transport; // LAN_TCP | BLUETOOTH | USB
  final String address; // IP for LAN_TCP, MAC/UUID for BT, device path for USB
  final int port; // 9100 default for LAN_TCP
  final int paperWidthMm; // 58 | 80
  final bool isDefaultReceipt;
  final bool isDefaultKot;

  const LocalPrinterConfig({
    required this.id,
    required this.name,
    required this.transport,
    required this.address,
    this.port = 9100,
    this.paperWidthMm = 80,
    this.isDefaultReceipt = false,
    this.isDefaultKot = false,
  });

  Map<String, Object?> toRow() => {
        'id': id,
        'name': name,
        'transport': transport,
        'address': address,
        'port': port,
        'paper_width_mm': paperWidthMm,
        'is_default_receipt': isDefaultReceipt ? 1 : 0,
        'is_default_kot': isDefaultKot ? 1 : 0,
      };

  factory LocalPrinterConfig.fromRow(Map<String, Object?> row) {
    return LocalPrinterConfig(
      id: row['id'] as String,
      name: row['name'] as String,
      transport: row['transport'] as String,
      address: row['address'] as String,
      port: row['port'] as int,
      paperWidthMm: row['paper_width_mm'] as int,
      isDefaultReceipt: (row['is_default_receipt'] as int) == 1,
      isDefaultKot: (row['is_default_kot'] as int) == 1,
    );
  }
}

class LocalPrintJobRecord {
  final String id;
  final String idempotencyKey;
  final String printerId;
  final String printerName;
  final String transport;
  final String jobType; // RECEIPT | KOT | TEST
  final int paperWidthMm;
  final String? referenceId;
  final bool isReprint;
  final String? reprintReason;
  final String status; // QUEUED | SENT | COMPLETED | FAILED
  final int attemptCount;
  final String? errorMessage;
  final String? serverJobId;
  final int createdAtMs;

  const LocalPrintJobRecord({
    required this.id,
    required this.idempotencyKey,
    required this.printerId,
    required this.printerName,
    required this.transport,
    required this.jobType,
    required this.paperWidthMm,
    this.referenceId,
    this.isReprint = false,
    this.reprintReason,
    required this.status,
    required this.attemptCount,
    this.errorMessage,
    this.serverJobId,
    required this.createdAtMs,
  });

  factory LocalPrintJobRecord.fromRow(Map<String, Object?> row) {
    return LocalPrintJobRecord(
      id: row['id'] as String,
      idempotencyKey: row['idempotency_key'] as String,
      printerId: row['printer_id'] as String,
      printerName: row['printer_name'] as String,
      transport: row['transport'] as String,
      jobType: row['job_type'] as String,
      paperWidthMm: row['paper_width_mm'] as int,
      referenceId: row['reference_id'] as String?,
      isReprint: (row['is_reprint'] as int) == 1,
      reprintReason: row['reprint_reason'] as String?,
      status: row['status'] as String,
      attemptCount: row['attempt_count'] as int,
      errorMessage: row['error_message'] as String?,
      serverJobId: row['server_job_id'] as String?,
      createdAtMs: row['created_at_ms'] as int,
    );
  }
}

/// Real SQLite offline database for RestaurantOS Mobile.
/// Stores catalog snapshots, crash-safe draft carts, idempotent offline outbox,
/// printer configurations, and local print job history.
/// Never stores card numbers, CVVs, or payment gateway secrets.
class OfflineDatabase {
  Database? _db;
  final String? customPath;

  OfflineDatabase({this.customPath});

  Future<Database> get db async {
    if (_db != null && _db!.isOpen) return _db!;
    final dbPath = customPath ??
        p.join(await getDatabasesPath(), 'restaurantos_mobile_v1.db');
    _db = await openDatabase(
      dbPath,
      version: 1,
      onCreate: (Database database, int version) async {
        await database.execute('''
          CREATE TABLE catalog_cache (
            outlet_id TEXT PRIMARY KEY,
            etag TEXT,
            snapshot_json TEXT NOT NULL,
            updated_at_ms INTEGER NOT NULL
          );
        ''');
        await database.execute('''
          CREATE TABLE draft_carts (
            outlet_id TEXT PRIMARY KEY,
            cart_json TEXT NOT NULL,
            updated_at_ms INTEGER NOT NULL
          );
        ''');
        await database.execute('''
          CREATE TABLE offline_outbox (
            id TEXT PRIMARY KEY,
            idempotency_key TEXT UNIQUE NOT NULL,
            outlet_id TEXT NOT NULL,
            offline_bill_number TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            status TEXT NOT NULL,
            retry_count INTEGER NOT NULL DEFAULT 0,
            last_error TEXT,
            next_retry_at_ms INTEGER NOT NULL DEFAULT 0,
            created_at_ms INTEGER NOT NULL
          );
        ''');
        await database.execute('''
          CREATE TABLE printer_configs (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            transport TEXT NOT NULL,
            address TEXT NOT NULL,
            port INTEGER NOT NULL DEFAULT 9100,
            paper_width_mm INTEGER NOT NULL DEFAULT 80,
            is_default_receipt INTEGER NOT NULL DEFAULT 0,
            is_default_kot INTEGER NOT NULL DEFAULT 0
          );
        ''');
        await database.execute('''
          CREATE TABLE local_print_jobs (
            id TEXT PRIMARY KEY,
            idempotency_key TEXT UNIQUE NOT NULL,
            printer_id TEXT NOT NULL,
            printer_name TEXT NOT NULL,
            transport TEXT NOT NULL,
            job_type TEXT NOT NULL,
            paper_width_mm INTEGER NOT NULL,
            reference_id TEXT,
            is_reprint INTEGER NOT NULL DEFAULT 0,
            reprint_reason TEXT,
            status TEXT NOT NULL,
            attempt_count INTEGER NOT NULL DEFAULT 1,
            error_message TEXT,
            server_job_id TEXT,
            created_at_ms INTEGER NOT NULL
          );
        ''');
      },
    );
    return _db!;
  }

  Future<void> close() async {
    if (_db != null && _db!.isOpen) {
      await _db!.close();
      _db = null;
    }
  }

  // ---- Catalog Cache ----
  Future<void> saveCatalogSnapshot(
    String outletId,
    Map<String, dynamic> snapshot, {
    String? etag,
  }) async {
    final database = await db;
    await database.insert(
      'catalog_cache',
      {
        'outlet_id': outletId,
        'etag': etag,
        'snapshot_json': jsonEncode(snapshot),
        'updated_at_ms': DateTime.now().millisecondsSinceEpoch,
      },
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  Future<Map<String, dynamic>?> loadCatalogSnapshot(String outletId) async {
    final database = await db;
    final rows = await database.query(
      'catalog_cache',
      where: 'outlet_id = ?',
      whereArgs: [outletId],
      limit: 1,
    );
    if (rows.isEmpty) return null;
    return jsonDecode(rows.first['snapshot_json'] as String)
        as Map<String, dynamic>;
  }

  // ---- Crash-Safe Draft Carts ----
  Future<void> saveDraftCart(String outletId, Map<String, dynamic> cart) async {
    final database = await db;
    await database.insert(
      'draft_carts',
      {
        'outlet_id': outletId,
        'cart_json': jsonEncode(cart),
        'updated_at_ms': DateTime.now().millisecondsSinceEpoch,
      },
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  Future<Map<String, dynamic>?> loadDraftCart(String outletId) async {
    final database = await db;
    final rows = await database.query(
      'draft_carts',
      where: 'outlet_id = ?',
      whereArgs: [outletId],
      limit: 1,
    );
    if (rows.isEmpty) return null;
    return jsonDecode(rows.first['cart_json'] as String)
        as Map<String, dynamic>;
  }

  Future<void> clearDraftCart(String outletId) async {
    final database = await db;
    await database.delete(
      'draft_carts',
      where: 'outlet_id = ?',
      whereArgs: [outletId],
    );
  }

  // ---- Offline Outbox (Idempotent Queue) ----
  Future<bool> enqueueOfflineTransaction(OfflineOutboxItem item) async {
    final database = await db;
    final existing = await database.query(
      'offline_outbox',
      where: 'idempotency_key = ?',
      whereArgs: [item.idempotencyKey],
      limit: 1,
    );
    if (existing.isNotEmpty) return false; // Duplicate prevented

    await database.insert('offline_outbox', {
      'id': item.id,
      'idempotency_key': item.idempotencyKey,
      'outlet_id': item.outletId,
      'offline_bill_number': item.offlineBillNumber,
      'payload_json': jsonEncode(item.payload),
      'status': item.status,
      'retry_count': item.retryCount,
      'last_error': item.lastError,
      'next_retry_at_ms': item.nextRetryAtMs,
      'created_at_ms': item.createdAtMs,
    });
    return true;
  }

  Future<List<OfflineOutboxItem>> listOutbox({String? statusFilter}) async {
    final database = await db;
    final rows = await database.query(
      'offline_outbox',
      where: statusFilter != null ? 'status = ?' : null,
      whereArgs: statusFilter != null ? [statusFilter] : null,
      orderBy: 'created_at_ms ASC',
    );
    return rows.map(OfflineOutboxItem.fromRow).toList();
  }

  Future<List<OfflineOutboxItem>> listRetryableOutbox(int nowMs) async {
    final database = await db;
    final rows = await database.query(
      'offline_outbox',
      where: "(status = 'PENDING' OR status = 'FAILED') AND next_retry_at_ms <= ?",
      whereArgs: [nowMs],
      orderBy: 'created_at_ms ASC',
    );
    return rows.map(OfflineOutboxItem.fromRow).toList();
  }

  Future<void> updateOutboxStatus({
    required String id,
    required String status,
    int? retryCount,
    String? lastError,
    int? nextRetryAtMs,
  }) async {
    final database = await db;
    final values = <String, Object?>{'status': status};
    if (retryCount != null) values['retry_count'] = retryCount;
    if (lastError != null || status == 'SYNCED') values['last_error'] = lastError;
    if (nextRetryAtMs != null) values['next_retry_at_ms'] = nextRetryAtMs;
    await database.update(
      'offline_outbox',
      values,
      where: 'id = ?',
      whereArgs: [id],
    );
  }

  Future<void> resetFailedBackoff() async {
    final database = await db;
    await database.update(
      'offline_outbox',
      {'next_retry_at_ms': 0},
      where: "status = 'FAILED'",
    );
  }

  // ---- Printer Configs ----
  Future<void> savePrinterConfig(LocalPrinterConfig cfg) async {
    final database = await db;
    await database.insert(
      'printer_configs',
      cfg.toRow(),
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  Future<List<LocalPrinterConfig>> listPrinterConfigs() async {
    final database = await db;
    final rows = await database.query('printer_configs', orderBy: 'name ASC');
    return rows.map(LocalPrinterConfig.fromRow).toList();
  }

  Future<void> deletePrinterConfig(String id) async {
    final database = await db;
    await database.delete('printer_configs', where: 'id = ?', whereArgs: [id]);
  }

  // ---- Local Print Jobs ----
  Future<bool> insertPrintJob(LocalPrintJobRecord job) async {
    final database = await db;
    final existing = await database.query(
      'local_print_jobs',
      where: 'idempotency_key = ?',
      whereArgs: [job.idempotencyKey],
      limit: 1,
    );
    if (existing.isNotEmpty) return false;

    await database.insert('local_print_jobs', {
      'id': job.id,
      'idempotency_key': job.idempotencyKey,
      'printer_id': job.printerId,
      'printer_name': job.printerName,
      'transport': job.transport,
      'job_type': job.jobType,
      'paper_width_mm': job.paperWidthMm,
      'reference_id': job.referenceId,
      'is_reprint': job.isReprint ? 1 : 0,
      'reprint_reason': job.reprintReason,
      'status': job.status,
      'attempt_count': job.attemptCount,
      'error_message': job.errorMessage,
      'server_job_id': job.serverJobId,
      'created_at_ms': job.createdAtMs,
    });
    return true;
  }

  Future<void> updatePrintJob({
    required String id,
    required String status,
    required int attemptCount,
    String? errorMessage,
    String? serverJobId,
  }) async {
    final database = await db;
    final map = <String, Object?>{
      'status': status,
      'attempt_count': attemptCount,
      'error_message': errorMessage,
    };
    if (serverJobId != null) map['server_job_id'] = serverJobId;
    await database.update(
      'local_print_jobs',
      map,
      where: 'id = ?',
      whereArgs: [id],
    );
  }

  Future<List<LocalPrintJobRecord>> listPrintJobs() async {
    final database = await db;
    final rows = await database.query(
      'local_print_jobs',
      orderBy: 'created_at_ms DESC',
      limit: 50,
    );
    return rows.map(LocalPrintJobRecord.fromRow).toList();
  }

  /// Safe logout cleanup: wipes catalog & drafts, preserves unsynced offline bills
  /// so financial transactions are never silently lost.
  Future<void> clearNonFinancialCacheOnLogout() async {
    final database = await db;
    await database.delete('catalog_cache');
    await database.delete('draft_carts');
  }
}

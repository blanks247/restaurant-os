import 'dart:async';
import 'dart:io';
import 'package:flutter/services.dart';
import 'package:uuid/uuid.dart';
import '../api/api_client.dart';
import '../logging/app_logger.dart';
import '../offline/offline_db.dart';

class PrinterException implements Exception {
  final String code;
  final String message;

  const PrinterException(this.code, this.message);

  @override
  String toString() => 'PrinterException($code): $message';
}

/// Transport interface for sending raw ESC/POS byte streams to thermal printers.
abstract class EscPosTransport {
  Future<void> sendBytes(LocalPrinterConfig printer, Uint8List bytes);
  Future<bool> testConnection(LocalPrinterConfig printer);
}

/// Real LAN / Wi-Fi raw TCP Socket (port 9100) ESC/POS transport.
/// Works natively on Android, iOS, macOS, Linux, and Windows.
class LanTcpEscPosTransport implements EscPosTransport {
  final Duration timeout;

  const LanTcpEscPosTransport({this.timeout = const Duration(seconds: 5)});

  @override
  Future<void> sendBytes(LocalPrinterConfig printer, Uint8List bytes) async {
    Socket? socket;
    try {
      socket = await Socket.connect(
        printer.address,
        printer.port,
        timeout: timeout,
      );
      socket.add(bytes);
      await socket.flush();
    } on SocketException catch (e) {
      throw PrinterException(
        'LAN_CONNECTION_FAILED',
        'Could not reach LAN printer ${printer.address}:${printer.port} (${e.message})',
      );
    } on TimeoutException {
      throw PrinterException(
        'LAN_TIMEOUT',
        'Connection timed out for ${printer.address}:${printer.port}',
      );
    } finally {
      await socket?.close();
    }
  }

  @override
  Future<bool> testConnection(LocalPrinterConfig printer) async {
    Socket? socket;
    try {
      socket = await Socket.connect(
        printer.address,
        printer.port,
        timeout: timeout,
      );
      return true;
    } catch (_) {
      return false;
    } finally {
      await socket?.close();
    }
  }
}

/// Platform-channel bridge for native Android/iOS Bluetooth & Android USB-OTG ESC/POS printers.
/// Explicitly rejects unsupported combinations (e.g., raw USB-OTG on iOS without MFi).
class PlatformChannelEscPosTransport implements EscPosTransport {
  static const MethodChannel _channel = MethodChannel('com.restaurantos/printer');

  @override
  Future<void> sendBytes(LocalPrinterConfig printer, Uint8List bytes) async {
    if (printer.transport == 'USB' && Platform.isIOS) {
      throw const PrinterException(
        'IOS_USB_UNSUPPORTED',
        'Raw USB-OTG ESC/POS printing is not supported on iOS. Use a LAN/Wi-Fi (TCP 9100) or MFi Bluetooth printer.',
      );
    }
    try {
      final ok = await _channel.invokeMethod<bool>('sendBytes', {
        'transport': printer.transport,
        'address': printer.address,
        'bytes': bytes,
      });
      if (ok != true) {
        throw const PrinterException(
          'NATIVE_PRINT_FAILED',
          'Native printer bridge returned failure.',
        );
      }
    } on MissingPluginException {
      throw PrinterException(
        'NATIVE_BRIDGE_UNAVAILABLE',
        '${printer.transport} native printer plugin is not bound on this device/host. Use LAN/Wi-Fi (TCP 9100) or run on a provisioned Android/iOS build.',
      );
    } on PlatformException catch (e) {
      throw PrinterException(
        e.code,
        e.message ?? 'Native printer error',
      );
    }
  }

  @override
  Future<bool> testConnection(LocalPrinterConfig printer) async {
    if (printer.transport == 'USB' && Platform.isIOS) return false;
    try {
      final ok = await _channel.invokeMethod<bool>('testConnection', {
        'transport': printer.transport,
        'address': printer.address,
      });
      return ok == true;
    } catch (_) {
      return false;
    }
  }
}

/// Composite router dispatching LAN_TCP to Socket and BLUETOOTH/USB to PlatformChannel.
class CompositeEscPosTransport implements EscPosTransport {
  final EscPosTransport lanTransport;
  final EscPosTransport nativeTransport;

  CompositeEscPosTransport({
    EscPosTransport? lanTransport,
    EscPosTransport? nativeTransport,
  })  : lanTransport = lanTransport ?? const LanTcpEscPosTransport(),
        nativeTransport = nativeTransport ?? PlatformChannelEscPosTransport();

  @override
  Future<void> sendBytes(LocalPrinterConfig printer, Uint8List bytes) {
    if (printer.transport == 'LAN_TCP') {
      return lanTransport.sendBytes(printer, bytes);
    }
    return nativeTransport.sendBytes(printer, bytes);
  }

  @override
  Future<bool> testConnection(LocalPrinterConfig printer) {
    if (printer.transport == 'LAN_TCP') {
      return lanTransport.testConnection(printer);
    }
    return nativeTransport.testConnection(printer);
  }
}

class PrintJobOutcome {
  final LocalPrintJobRecord job;
  final bool deduplicated;
  final bool succeeded;

  const PrintJobOutcome({
    required this.job,
    required this.deduplicated,
    required this.succeeded,
  });
}

/// Reliable ESC/POS print job queue with:
/// - Idempotency key deduplication (prevents accidental double-printing)
/// - Honest status tracking (QUEUED -> COMPLETED only after real transport write succeeds; otherwise FAILED)
/// - Authorized reprint enforcement (requires reprintReason)
/// - Best-effort backend audit logging to POST/PATCH /api/v1/mobile/print-jobs
class PrintJobQueueService {
  final OfflineDatabase offlineDb;
  final EscPosTransport transport;
  final RestaurantOsApiClient? apiClient;
  final AppLogger logger;
  final Uuid _uuid = const Uuid();

  PrintJobQueueService({
    required this.offlineDb,
    required this.transport,
    this.apiClient,
    required this.logger,
  });

  Future<PrintJobOutcome> executePrintJob({
    required String outletId,
    required LocalPrinterConfig printer,
    required String jobType, // RECEIPT | KOT | TEST
    required Uint8List escPosBytes,
    required String idempotencyKey,
    String? referenceId,
    bool isReprint = false,
    String? reprintReason,
  }) async {
    if (isReprint && (reprintReason == null || reprintReason.trim().length < 3)) {
      throw const PrinterException(
        'REPRINT_REASON_REQUIRED',
        'A reprint reason (minimum 3 characters) is required.',
      );
    }

    // Check idempotency: never silently double-print a completed job
    final existingJobs = await offlineDb.listPrintJobs();
    for (final existing in existingJobs) {
      if (existing.idempotencyKey == idempotencyKey) {
        if (existing.status == 'COMPLETED') {
          return PrintJobOutcome(
            job: existing,
            deduplicated: true,
            succeeded: true,
          );
        }
        // Retry a previously failed job cleanly
        return _dispatchExisting(existing, outletId, printer, escPosBytes);
      }
    }

    final localJob = LocalPrintJobRecord(
      id: _uuid.v7(),
      idempotencyKey: idempotencyKey,
      printerId: printer.id,
      printerName: printer.name,
      transport: printer.transport,
      jobType: jobType,
      paperWidthMm: printer.paperWidthMm,
      referenceId: referenceId,
      isReprint: isReprint,
      reprintReason: reprintReason?.trim(),
      status: 'QUEUED',
      attemptCount: 0,
      createdAtMs: DateTime.now().millisecondsSinceEpoch,
    );

    await offlineDb.insertPrintJob(localJob);
    return _dispatchExisting(localJob, outletId, printer, escPosBytes);
  }

  Future<PrintJobOutcome> _dispatchExisting(
    LocalPrintJobRecord job,
    String outletId,
    LocalPrinterConfig printer,
    Uint8List escPosBytes,
  ) async {
    String? serverJobId = job.serverJobId;
    if (apiClient != null && serverJobId == null) {
      try {
        final created = await apiClient!.post(
          '/api/v1/mobile/print-jobs',
          outletId: outletId,
          idempotencyKey: job.idempotencyKey,
          body: {
            'outletId': outletId,
            'printerName': printer.name,
            'transport': printer.transport,
            'jobType': job.jobType,
            'paperWidthMm': printer.paperWidthMm,
            if (job.referenceId != null) 'referenceId': job.referenceId,
            'idempotencyKey': job.idempotencyKey,
            'isReprint': job.isReprint,
            if (job.reprintReason != null) 'reprintReason': job.reprintReason,
          },
        );
        final serverJob = created['job'] as Map<String, dynamic>?;
        serverJobId = serverJob?['id']?.toString();
      } catch (e) {
        logger.warn('printer', 'Offline or audit sync deferred for print job: $e');
      }
    }

    final nextAttempt = job.attemptCount + 1;
    try {
      await transport.sendBytes(printer, escPosBytes);
      await offlineDb.updatePrintJob(
        id: job.id,
        status: 'COMPLETED',
        attemptCount: nextAttempt,
        errorMessage: null,
        serverJobId: serverJobId,
      );
      await _syncServerStatus(
        outletId: outletId,
        serverJobId: serverJobId,
        status: 'COMPLETED',
        attemptCount: nextAttempt,
      );

      final updated = LocalPrintJobRecord(
        id: job.id,
        idempotencyKey: job.idempotencyKey,
        printerId: job.printerId,
        printerName: job.printerName,
        transport: job.transport,
        jobType: job.jobType,
        paperWidthMm: job.paperWidthMm,
        referenceId: job.referenceId,
        isReprint: job.isReprint,
        reprintReason: job.reprintReason,
        status: 'COMPLETED',
        attemptCount: nextAttempt,
        serverJobId: serverJobId,
        createdAtMs: job.createdAtMs,
      );
      return PrintJobOutcome(job: updated, deduplicated: false, succeeded: true);
    } catch (e) {
      final errMsg = e.toString();
      await offlineDb.updatePrintJob(
        id: job.id,
        status: 'FAILED',
        attemptCount: nextAttempt,
        errorMessage: errMsg,
        serverJobId: serverJobId,
      );
      await _syncServerStatus(
        outletId: outletId,
        serverJobId: serverJobId,
        status: 'FAILED',
        attemptCount: nextAttempt,
        errorMessage: errMsg,
      );
      final failed = LocalPrintJobRecord(
        id: job.id,
        idempotencyKey: job.idempotencyKey,
        printerId: job.printerId,
        printerName: job.printerName,
        transport: job.transport,
        jobType: job.jobType,
        paperWidthMm: job.paperWidthMm,
        referenceId: job.referenceId,
        isReprint: job.isReprint,
        reprintReason: job.reprintReason,
        status: 'FAILED',
        attemptCount: nextAttempt,
        errorMessage: errMsg,
        serverJobId: serverJobId,
        createdAtMs: job.createdAtMs,
      );
      return PrintJobOutcome(job: failed, deduplicated: false, succeeded: false);
    }
  }

  Future<void> _syncServerStatus({
    required String outletId,
    required String? serverJobId,
    required String status,
    required int attemptCount,
    String? errorMessage,
  }) async {
    if (apiClient == null || serverJobId == null) return;
    try {
      await apiClient!.patch(
        '/api/v1/mobile/print-jobs/$serverJobId/status',
        outletId: outletId,
        body: {
          'status': status,
          'attemptCount': attemptCount,
          if (errorMessage != null) 'errorMessage': errorMessage,
        },
      );
    } catch (e) {
      logger.warn('printer', 'Failed to update remote print job status: $e');
    }
  }
}

import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:restaurant_os_mobile/core/logging/app_logger.dart';
import 'package:restaurant_os_mobile/core/offline/offline_db.dart';
import 'package:restaurant_os_mobile/core/printer/escpos_encoder.dart';
import 'package:restaurant_os_mobile/core/printer/printer_bridge.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  setUpAll(() {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
  });

  group('ESC/POS Encoder (58mm & 80mm)', () {
    test('encodes 80mm GST customer receipt with ESC/POS init, bold, and cut', () {
      const encoder = EscPosEncoder(paperWidthMm: 80);
      expect(encoder.charsPerLine, 48);

      final bytes = encoder.encodeReceipt(
        ReceiptPrintPayload(
          restaurantName: 'CHAPTER Cafe',
          outletName: 'Gudivada Main',
          gstin: '37AABCU9603R1ZM',
          billNumber: 'GVD-2026-0001',
          printedAt: DateTime(2026, 12, 14, 15, 30),
          orderType: 'DINE_IN',
          items: const [
            ReceiptLineItem(
              name: 'Crispy Chicken Burger',
              quantity: 2,
              lineTotalPaise: 36000,
              notes: 'Extra spicy',
            ),
          ],
          subtotalPaise: 36000,
          discountPaise: 0,
          taxPaise: 1800,
          grandTotalPaise: 37800,
          paymentSummary: 'UPI (Confirmed)',
          isReprint: true,
        ),
      );

      // Must start with ESC @ (0x1B, 0x40) and end with GS V 0 (paper cut)
      expect(bytes.sublist(0, 2), equals([0x1B, 0x40]));
      expect(bytes.sublist(bytes.length - 3), equals([0x1D, 0x56, 0x00]));

      final decoded = utf8.decode(bytes, allowMalformed: true);
      expect(decoded, contains('CHAPTER CAFE'));
      expect(decoded, contains('GSTIN: 37AABCU9603R1ZM'));
      expect(decoded, contains('DUPLICATE / REPRINT'));
      expect(decoded, contains('378.00'));
    });

    test('encodes 58mm KOT ticket with 32-column width and rush banner', () {
      const encoder = EscPosEncoder(paperWidthMm: 58);
      expect(encoder.charsPerLine, 32);

      final bytes = encoder.encodeKot(
        KotPrintPayload(
          outletName: 'Gudivada Main',
          kotNumber: 'KOT-042',
          stationName: 'Hot Grill',
          orderType: 'DINE_IN',
          tableLabel: 'T-04',
          isRush: true,
          createdAt: DateTime(2026, 12, 14, 15, 35),
          items: const [
            ReceiptLineItem(
              name: 'Paneer Tikka Sandwich',
              quantity: 1,
              lineTotalPaise: 0,
              notes: 'No onion',
            ),
          ],
        ),
      );

      final decoded = utf8.decode(bytes, allowMalformed: true);
      expect(decoded, contains('KOT #KOT-042'));
      expect(decoded, contains('RUSH PRIORITY'));
      expect(decoded, contains('Table: T-04'));
      expect(decoded, contains('No onion'));
    });
  });

  group('LAN TCP 9100 Simulated Printer & PrintJobQueueService', () {
    test('prints over real TCP socket, prevents duplicate print, handles disconnect & retry', () async {
      final db = OfflineDatabase(customPath: inMemoryDatabasePath);
      final logger = AppLogger();
      final transport = const LanTcpEscPosTransport(timeout: Duration(seconds: 2));
      final queue = PrintJobQueueService(
        offlineDb: db,
        transport: transport,
        logger: logger,
      );

      // Start a real local TCP simulated ESC/POS printer server
      final server = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      final receivedChunks = <int>[];
      final sub = server.listen((Socket client) {
        client.listen((data) => receivedChunks.addAll(data));
      });

      final printer = LocalPrinterConfig(
        id: 'p-lan-1',
        name: 'Simulated Counter 80mm',
        transport: 'LAN_TCP',
        address: InternetAddress.loopbackIPv4.address,
        port: server.port,
        paperWidthMm: 80,
      );
      await db.savePrinterConfig(printer);

      expect(await transport.testConnection(printer), isTrue);

      final bytes = const EscPosEncoder(paperWidthMm: 80)
          .encodeTestPage(printer.name);

      // 1. Successful real TCP print
      final first = await queue.executePrintJob(
        outletId: 'outlet-1',
        printer: printer,
        jobType: 'TEST',
        escPosBytes: bytes,
        idempotencyKey: 'job-idemp-001',
      );
      expect(first.succeeded, isTrue);
      expect(first.deduplicated, isFalse);
      expect(first.job.status, 'COMPLETED');
      expect(first.job.attemptCount, 1);

      await Future<void>.delayed(const Duration(milliseconds: 80));
      expect(receivedChunks.length, greaterThanOrEqualTo(bytes.length));

      // 2. Duplicate retry with same idempotencyKey must NOT double-print
      final prevLen = receivedChunks.length;
      final dup = await queue.executePrintJob(
        outletId: 'outlet-1',
        printer: printer,
        jobType: 'TEST',
        escPosBytes: bytes,
        idempotencyKey: 'job-idemp-001',
      );
      expect(dup.deduplicated, isTrue);
      expect(dup.succeeded, isTrue);
      expect(receivedChunks.length, equals(prevLen));

      // 3. Reprint without mandatory reason must throw PrinterException
      expect(
        () => queue.executePrintJob(
          outletId: 'outlet-1',
          printer: printer,
          jobType: 'RECEIPT',
          escPosBytes: bytes,
          idempotencyKey: 'job-reprint-bad',
          isReprint: true,
        ),
        throwsA(isA<PrinterException>()),
      );

      // 4. Disconnect simulated printer -> must record FAILED (never falsely COMPLETED)
      await sub.cancel();
      await server.close();

      final failed = await queue.executePrintJob(
        outletId: 'outlet-1',
        printer: printer,
        jobType: 'RECEIPT',
        escPosBytes: bytes,
        idempotencyKey: 'job-disconnect-001',
      );
      expect(failed.succeeded, isFalse);
      expect(failed.job.status, 'FAILED');
      expect(failed.job.errorMessage, isNotNull);

      // 5. Reconnect simulated printer on same port -> retry succeeds cleanly
      final restarted = await ServerSocket.bind(
        InternetAddress.loopbackIPv4,
        printer.port,
      );
      final restartedSub = restarted.listen((client) {
        client.listen((_) {});
      });
      final retried = await queue.executePrintJob(
        outletId: 'outlet-1',
        printer: printer,
        jobType: 'RECEIPT',
        escPosBytes: bytes,
        idempotencyKey: 'job-disconnect-001',
      );
      expect(retried.succeeded, isTrue);
      expect(retried.job.status, 'COMPLETED');
      expect(retried.job.attemptCount, 2);

      await restartedSub.cancel();
      await restarted.close();
      await db.close();
    });
  });
}

import 'dart:convert';
import 'dart:typed_data';

class ReceiptLineItem {
  final String name;
  final int quantity;
  final int lineTotalPaise;
  final String? notes;

  const ReceiptLineItem({
    required this.name,
    required this.quantity,
    required this.lineTotalPaise,
    this.notes,
  });
}

class ReceiptPrintPayload {
  final String restaurantName;
  final String outletName;
  final String? gstin;
  final String billNumber;
  final DateTime printedAt;
  final String orderType;
  final List<ReceiptLineItem> items;
  final int subtotalPaise;
  final int discountPaise;
  final int taxPaise;
  final int grandTotalPaise;
  final String paymentSummary;
  final bool isReprint;

  const ReceiptPrintPayload({
    required this.restaurantName,
    required this.outletName,
    this.gstin,
    required this.billNumber,
    required this.printedAt,
    required this.orderType,
    required this.items,
    required this.subtotalPaise,
    required this.discountPaise,
    required this.taxPaise,
    required this.grandTotalPaise,
    required this.paymentSummary,
    this.isReprint = false,
  });
}

class KotPrintPayload {
  final String outletName;
  final String kotNumber;
  final String stationName;
  final String orderType;
  final String? tableLabel;
  final bool isRush;
  final bool isReprint;
  final DateTime createdAt;
  final List<ReceiptLineItem> items;

  const KotPrintPayload({
    required this.outletName,
    required this.kotNumber,
    required this.stationName,
    required this.orderType,
    this.tableLabel,
    this.isRush = false,
    this.isReprint = false,
    required this.createdAt,
    required this.items,
  });
}

/// Pure Dart ESC/POS thermal printer byte-stream encoder.
/// Supports both 58mm (32 characters/line) and 80mm (48 characters/line) thermal rolls.
class EscPosEncoder {
  static const List<int> cmdInit = [0x1B, 0x40]; // ESC @
  static const List<int> cmdAlignLeft = [0x1B, 0x61, 0x00];
  static const List<int> cmdAlignCenter = [0x1B, 0x61, 0x01];
  static const List<int> cmdAlignRight = [0x1B, 0x61, 0x02];
  static const List<int> cmdBoldOn = [0x1B, 0x45, 0x01];
  static const List<int> cmdBoldOff = [0x1B, 0x45, 0x00];
  static const List<int> cmdDoubleSizeOn = [0x1D, 0x21, 0x11];
  static const List<int> cmdDoubleSizeOff = [0x1D, 0x21, 0x00];
  static const List<int> cmdFeedAndCut = [0x1B, 0x64, 0x03, 0x1D, 0x56, 0x00];

  final int paperWidthMm;

  const EscPosEncoder({this.paperWidthMm = 80});

  int get charsPerLine => paperWidthMm <= 58 ? 32 : 48;

  Uint8List encodeReceipt(ReceiptPrintPayload p) {
    final buf = BytesBuilder();
    buf.add(cmdInit);

    // Header
    buf.add(cmdAlignCenter);
    buf.add(cmdBoldOn);
    _writeLine(buf, p.restaurantName.toUpperCase());
    buf.add(cmdBoldOff);
    _writeLine(buf, p.outletName);
    if (p.gstin != null && p.gstin!.isNotEmpty) {
      _writeLine(buf, 'GSTIN: ${p.gstin}');
    }
    if (p.isReprint) {
      buf.add(cmdBoldOn);
      _writeLine(buf, '*** DUPLICATE / REPRINT ***');
      buf.add(cmdBoldOff);
    }

    buf.add(cmdAlignLeft);
    _writeLine(buf, '-' * charsPerLine);
    _writeLeftRight(buf, 'Bill: ${p.billNumber}', p.orderType);
    _writeLine(
      buf,
      'Date: ${p.printedAt.toLocal().toIso8601String().substring(0, 16).replaceAll('T', ' ')}',
    );
    _writeLine(buf, '-' * charsPerLine);

    // Items
    for (final item in p.items) {
      final left = '${item.quantity}x ${item.name}';
      final right = _paiseStr(item.lineTotalPaise);
      _writeLeftRight(buf, left, right);
      if (item.notes != null && item.notes!.isNotEmpty) {
        _writeLine(buf, '  * ${item.notes}');
      }
    }

    _writeLine(buf, '-' * charsPerLine);
    _writeLeftRight(buf, 'Subtotal', _paiseStr(p.subtotalPaise));
    if (p.discountPaise > 0) {
      _writeLeftRight(buf, 'Discount', '-${_paiseStr(p.discountPaise)}');
    }
    _writeLeftRight(buf, 'GST / Tax', _paiseStr(p.taxPaise));
    _writeLine(buf, '=' * charsPerLine);

    buf.add(cmdBoldOn);
    _writeLeftRight(buf, 'GRAND TOTAL', 'Rs.${_paiseStr(p.grandTotalPaise)}');
    buf.add(cmdBoldOff);
    _writeLine(buf, '=' * charsPerLine);
    _writeLine(buf, 'Payment: ${p.paymentSummary}');

    buf.add(cmdAlignCenter);
    _writeLine(buf, 'Thank you! Powered by RestaurantOS');
    buf.add(cmdFeedAndCut);
    return buf.toBytes();
  }

  Uint8List encodeKot(KotPrintPayload k) {
    final buf = BytesBuilder();
    buf.add(cmdInit);

    buf.add(cmdAlignCenter);
    buf.add(cmdBoldOn);
    buf.add(cmdDoubleSizeOn);
    _writeLine(buf, 'KOT #${k.kotNumber}');
    buf.add(cmdDoubleSizeOff);
    if (k.isRush) {
      _writeLine(buf, '*** RUSH PRIORITY ***');
    }
    if (k.isReprint) {
      _writeLine(buf, '*** REPRINT KOT ***');
    }
    buf.add(cmdBoldOff);

    buf.add(cmdAlignLeft);
    _writeLine(buf, '=' * charsPerLine);
    _writeLeftRight(buf, 'Station: ${k.stationName}', k.orderType);
    if (k.tableLabel != null && k.tableLabel!.isNotEmpty) {
      _writeLine(buf, 'Table: ${k.tableLabel}');
    }
    _writeLine(
      buf,
      'Time: ${k.createdAt.toLocal().toIso8601String().substring(11, 16)}',
    );
    _writeLine(buf, '-' * charsPerLine);

    buf.add(cmdBoldOn);
    for (final item in k.items) {
      _writeLine(buf, '${item.quantity} x ${item.name}');
      if (item.notes != null && item.notes!.isNotEmpty) {
        _writeLine(buf, '   NOTE: ${item.notes}');
      }
    }
    buf.add(cmdBoldOff);
    _writeLine(buf, '=' * charsPerLine);
    buf.add(cmdFeedAndCut);
    return buf.toBytes();
  }

  Uint8List encodeTestPage(String printerName) {
    final buf = BytesBuilder();
    buf.add(cmdInit);
    buf.add(cmdAlignCenter);
    buf.add(cmdBoldOn);
    _writeLine(buf, 'RESTAURANTOS PRINTER TEST');
    buf.add(cmdBoldOff);
    _writeLine(buf, 'Printer: $printerName');
    _writeLine(buf, 'Paper Width: ${paperWidthMm}mm ($charsPerLine cols)');
    _writeLine(buf, '-' * charsPerLine);
    _writeLine(buf, 'ESC/POS Connection OK');
    buf.add(cmdFeedAndCut);
    return buf.toBytes();
  }

  void _writeLine(BytesBuilder buf, String text) {
    final safe = _sanitizeAscii(text);
    final truncated =
        safe.length > charsPerLine ? safe.substring(0, charsPerLine) : safe;
    buf.add(utf8.encode('$truncated\n'));
  }

  void _writeLeftRight(BytesBuilder buf, String left, String right) {
    final l = _sanitizeAscii(left);
    final r = _sanitizeAscii(right);
    final maxLeft = charsPerLine - r.length - 1;
    final trimmedLeft =
        maxLeft > 0 && l.length > maxLeft ? l.substring(0, maxLeft) : l;
    final spaces = charsPerLine - trimmedLeft.length - r.length;
    final pad = spaces > 0 ? ' ' * spaces : ' ';
    buf.add(utf8.encode('$trimmedLeft$pad$r\n'));
  }

  String _paiseStr(int paise) => (paise / 100.0).toStringAsFixed(2);

  String _sanitizeAscii(String input) {
    return input.replaceAll('₹', 'Rs.').replaceAll(RegExp(r'[^\x20-\x7E]'), '?');
  }
}

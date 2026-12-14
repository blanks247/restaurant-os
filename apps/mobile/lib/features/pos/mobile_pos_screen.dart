import 'package:flutter/material.dart';
import 'package:uuid/uuid.dart';
import '../../core/printer/escpos_encoder.dart';
import '../../state/app_state.dart';

class MobilePosScreen extends StatefulWidget {
  final AppState appState;

  const MobilePosScreen({super.key, required this.appState});

  @override
  State<MobilePosScreen> createState() => _MobilePosScreenState();
}

class _MobilePosScreenState extends State<MobilePosScreen> {
  final _searchCtrl = TextEditingController();
  final Uuid _uuid = const Uuid();
  List<Map<String, dynamic>> _products = const [];
  bool _loading = true;
  bool _submitting = false;
  String _paymentMethod = 'CASH';
  String? _banner;

  @override
  void initState() {
    super.initState();
    _loadCatalog();
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadCatalog() async {
    setState(() => _loading = true);
    final oid = widget.appState.activeOutletId;
    if (oid.isEmpty) {
      setState(() => _loading = false);
      return;
    }
    final snapshot = await widget.appState.syncEngine.pullCatalog(oid);
    final prods = (snapshot?['products'] as List?) ?? const [];
    setState(() {
      _products = prods.whereType<Map<String, dynamic>>().toList();
      _loading = false;
    });
  }

  Future<void> _checkout() async {
    final state = widget.appState;
    final l10n = state.l10n;
    if (state.cart.isEmpty) return;

    setState(() {
      _submitting = true;
      _banner = null;
    });

    final itemsPayload = state.cart
        .map(
          (c) => {
            'productId': c.productId,
            if (c.variantId != null) 'variantId': c.variantId,
            'quantity': c.quantity,
          },
        )
        .toList();

    try {
      if (!state.isOnline) {
        await state.syncEngine.queueOfflineBill(
          outletId: state.activeOutletId,
          orderType: state.orderType,
          items: itemsPayload,
          paymentMethod: _paymentMethod,
          amountRupees: state.estimatedSubtotalPaise / 100.0,
        );
        await state.clearCart();
        await state.refreshOutboxCount();
        setState(() => _banner = l10n.t('pos.offlineSaved'));
        return;
      }

      // Online authoritative backend flow: Create Order -> Finalize Bill -> Capture Payment
      final orderRes = await state.apiClient.post(
        '/api/v1/orders',
        outletId: state.activeOutletId,
        idempotencyKey: _uuid.v7(),
        body: {
          'outletId': state.activeOutletId,
          'orderType': state.orderType,
          'idempotencyKey': _uuid.v7(),
          'items': itemsPayload,
        },
      );
      final order = (orderRes['order'] as Map<String, dynamic>?) ?? {};
      final orderId = order['id']?.toString() ?? '';

      final billRes = await state.apiClient.post(
        '/api/v1/orders/$orderId/finalize-bill',
        outletId: state.activeOutletId,
        body: {},
      );
      final bill = (billRes['bill'] as Map<String, dynamic>?) ?? {};
      final billId = bill['id']?.toString() ?? '';
      final grandTotalRupees = (bill['grandTotalRupees'] as num?)?.toDouble() ??
          (state.estimatedSubtotalPaise / 100.0);

      await state.apiClient.post(
        '/api/v1/bills/$billId/payments',
        outletId: state.activeOutletId,
        idempotencyKey: _uuid.v7(),
        body: {
          'method': _paymentMethod,
          'amountRupees': grandTotalRupees,
          'idempotencyKey': _uuid.v7(),
        },
      );

      // Optional auto-print to default receipt printer if configured
      await _tryPrintReceipt(bill, state.cart);

      await state.clearCart();
      setState(() => _banner = l10n.t('pos.billFinalized'));
    } catch (e) {
      // Fallback to offline queue cleanly on network drop
      await state.syncEngine.queueOfflineBill(
        outletId: state.activeOutletId,
        orderType: state.orderType,
        items: itemsPayload,
        paymentMethod: _paymentMethod,
        amountRupees: state.estimatedSubtotalPaise / 100.0,
      );
      state.setOnlineStatus(false);
      await state.clearCart();
      await state.refreshOutboxCount();
      setState(() => _banner = l10n.t('pos.offlineSaved'));
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _tryPrintReceipt(
    Map<String, dynamic> bill,
    List<MobileCartItem> items,
  ) async {
    final printers = await widget.appState.offlineDb.listPrinterConfigs();
    final target = printers.where((p) => p.isDefaultReceipt).firstOrNull;
    if (target == null) return;

    final encoder = EscPosEncoder(paperWidthMm: target.paperWidthMm);
    final bytes = encoder.encodeReceipt(
      ReceiptPrintPayload(
        restaurantName: 'RestaurantOS',
        outletName: widget.appState.activeOutletId,
        billNumber: bill['invoiceNumber']?.toString() ?? 'INV',
        printedAt: DateTime.now(),
        orderType: widget.appState.orderType,
        items: items
            .map(
              (c) => ReceiptLineItem(
                name: c.localizedName(widget.appState.locale),
                quantity: c.quantity,
                lineTotalPaise: c.unitPricePaise * c.quantity,
              ),
            )
            .toList(),
        subtotalPaise: (bill['subtotalPaise'] as num?)?.toInt() ??
            widget.appState.estimatedSubtotalPaise,
        discountPaise: (bill['discountPaise'] as num?)?.toInt() ?? 0,
        taxPaise: (bill['taxPaise'] as num?)?.toInt() ?? 0,
        grandTotalPaise: (bill['grandTotalPaise'] as num?)?.toInt() ??
            widget.appState.estimatedSubtotalPaise,
        paymentSummary: _paymentMethod,
      ),
    );

    await widget.appState.printQueue.executePrintJob(
      outletId: widget.appState.activeOutletId,
      printer: target,
      jobType: 'RECEIPT',
      escPosBytes: bytes,
      idempotencyKey: 'rcpt-${bill['id'] ?? _uuid.v7()}',
      referenceId: bill['invoiceNumber']?.toString(),
    );
  }

  @override
  Widget build(BuildContext context) {
    final state = widget.appState;
    final l10n = state.l10n;
    final query = _searchCtrl.text.trim().toLowerCase();

    final filtered = _products.where((p) {
      if (query.isEmpty) return true;
      final nameMap = (p['nameI18n'] as Map?) ?? {};
      return nameMap.values.any(
        (v) => v.toString().toLowerCase().contains(query),
      );
    }).toList();

    return Column(
      children: [
        if (_banner != null)
          Container(
            width: double.infinity,
            color: const Color(0xFFECFDF5),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            child: Text(
              _banner!,
              style: const TextStyle(color: Color(0xFF065F46), fontSize: 13),
            ),
          ),
        if (!state.isOnline)
          Container(
            width: double.infinity,
            color: const Color(0xFFFEF3C7),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            child: Text(
              l10n.t('pos.offlineUnsupported'),
              style: const TextStyle(color: Color(0xFF92400E), fontSize: 12),
            ),
          ),
        Padding(
          padding: const EdgeInsets.all(10),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _searchCtrl,
                  onChanged: (_) => setState(() {}),
                  decoration: InputDecoration(
                    prefixIcon: const Icon(Icons.search),
                    hintText: l10n.t('pos.searchMenu'),
                    border: const OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              DropdownButton<String>(
                value: state.orderType,
                items: [
                  DropdownMenuItem(value: 'DINE_IN', child: Text(l10n.t('pos.dineIn'))),
                  DropdownMenuItem(value: 'TAKEAWAY', child: Text(l10n.t('pos.takeaway'))),
                  DropdownMenuItem(value: 'DELIVERY', child: Text(l10n.t('pos.delivery'))),
                  DropdownMenuItem(value: 'PICKUP', child: Text(l10n.t('pos.pickup'))),
                ],
                onChanged: (v) {
                  if (v != null) state.setOrderType(v);
                },
              ),
            ],
          ),
        ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : GridView.builder(
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                  gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 2,
                    childAspectRatio: 1.5,
                    crossAxisSpacing: 8,
                    mainAxisSpacing: 8,
                  ),
                  itemCount: filtered.length,
                  itemBuilder: (_, idx) {
                    final p = filtered[idx];
                    final nameMap = Map<String, String>.from(
                      (p['nameI18n'] as Map?) ?? const {'en-IN': 'Item'},
                    );
                    final pricePaise =
                        (p['basePricePaise'] as num?)?.toInt() ?? 0;
                    final displayName = nameMap[state.locale.code] ??
                        nameMap['en-IN'] ??
                        'Item';
                    return Card(
                      child: InkWell(
                        onTap: () => state.addToCart(
                          MobileCartItem(
                            productId: p['id'].toString(),
                            nameI18n: nameMap,
                            unitPricePaise: pricePaise,
                          ),
                        ),
                        child: Padding(
                          padding: const EdgeInsets.all(10),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Text(
                                displayName,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(fontWeight: FontWeight.w600),
                              ),
                              Text(
                                l10n.formatPaise(pricePaise),
                                style: const TextStyle(
                                  color: Color(0xFFEA580C),
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    );
                  },
                ),
        ),
        // Bottom Cart & Checkout Bar
        Container(
          decoration: const BoxDecoration(
            color: Colors.white,
            border: Border(top: BorderSide(color: Color(0xFFE2E8F0))),
          ),
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    '${l10n.t('pos.cart')} (${state.cart.fold<int>(0, (s, c) => s + c.quantity)})',
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                  Text(
                    l10n.formatPaise(state.estimatedSubtotalPaise),
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.bold,
                      color: Color(0xFFEA580C),
                    ),
                  ),
                ],
              ),
              Text(
                l10n.t('pos.serverTotalNote'),
                style: const TextStyle(fontSize: 11, color: Colors.black54),
              ),
              const SizedBox(height: 8),
              Row(
                children: [
                  ChoiceChip(
                    label: Text(l10n.t('pos.payCash')),
                    selected: _paymentMethod == 'CASH',
                    onSelected: (_) => setState(() => _paymentMethod = 'CASH'),
                  ),
                  const SizedBox(width: 6),
                  ChoiceChip(
                    label: Text(l10n.t('pos.payUpi')),
                    selected: _paymentMethod == 'UPI',
                    onSelected: (_) => setState(() => _paymentMethod = 'UPI'),
                  ),
                  const SizedBox(width: 6),
                  ChoiceChip(
                    label: Text(l10n.t('pos.payCard')),
                    selected: _paymentMethod == 'CARD',
                    onSelected: (_) => setState(() => _paymentMethod = 'CARD'),
                  ),
                  const Spacer(),
                  FilledButton(
                    style: FilledButton.styleFrom(
                      backgroundColor: const Color(0xFFEA580C),
                    ),
                    onPressed:
                        state.cart.isEmpty || _submitting ? null : _checkout,
                    child: Text(
                      state.isOnline
                          ? l10n.t('pos.finalizeAndPay')
                          : l10n.t('pos.queueOfflineBill'),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }
}

import 'package:flutter/material.dart';
import 'package:uuid/uuid.dart';
import '../../core/printer/escpos_encoder.dart';
import '../../state/app_state.dart';

class KdsScreen extends StatefulWidget {
  final AppState appState;

  const KdsScreen({super.key, required this.appState});

  @override
  State<KdsScreen> createState() => _KdsScreenState();
}

class _KdsScreenState extends State<KdsScreen> {
  final Uuid _uuid = const Uuid();
  List<Map<String, dynamic>> _kots = const [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loadKots();
  }

  Future<void> _loadKots() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final oid = widget.appState.activeOutletId;
    try {
      final res = await widget.appState.apiClient
          .get('/api/v1/kds/kots?outletId=$oid', outletId: oid);
      setState(() {
        _kots = List<Map<String, dynamic>>.from(
          (res['kots'] as List?) ?? const [],
        );
      });
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _advanceStatus(String kotId, String nextStatus) async {
    try {
      await widget.appState.apiClient.patch(
        '/api/v1/kds/kots/$kotId/status',
        outletId: widget.appState.activeOutletId,
        idempotencyKey: _uuid.v7(),
        body: {'status': nextStatus, 'idempotencyKey': _uuid.v7()},
      );
      await _loadKots();
    } catch (e) {
      setState(() => _error = e.toString());
    }
  }

  Future<void> _printKot(Map<String, dynamic> kot) async {
    final printers = await widget.appState.offlineDb.listPrinterConfigs();
    final target = printers.where((p) => p.isDefaultKot).firstOrNull ??
        printers.firstOrNull;
    if (target == null) return;

    final encoder = EscPosEncoder(paperWidthMm: target.paperWidthMm);
    final items = ((kot['items'] as List?) ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(
          (i) => ReceiptLineItem(
            name: i['productName']?.toString() ?? 'Item',
            quantity: (i['quantity'] as num?)?.toInt() ?? 1,
            lineTotalPaise: 0,
            notes: i['notes']?.toString(),
          ),
        )
        .toList();

    final bytes = encoder.encodeKot(
      KotPrintPayload(
        outletName: widget.appState.activeOutletId,
        kotNumber: kot['kotNumber']?.toString() ?? 'KOT',
        stationName: kot['stationName']?.toString() ?? 'Kitchen',
        orderType: kot['orderType']?.toString() ?? 'DINE_IN',
        isRush: kot['isPriority'] == true,
        createdAt: DateTime.now(),
        items: items,
      ),
    );

    await widget.appState.printQueue.executePrintJob(
      outletId: widget.appState.activeOutletId,
      printer: target,
      jobType: 'KOT',
      escPosBytes: bytes,
      idempotencyKey: 'kot-${kot['id']}-${DateTime.now().millisecondsSinceEpoch}',
      referenceId: kot['kotNumber']?.toString(),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = widget.appState.l10n;
    if (_loading) return const Center(child: CircularProgressIndicator());

    return RefreshIndicator(
      onRefresh: _loadKots,
      child: _kots.isEmpty
          ? ListView(
              children: [
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.all(12),
                    child: Text(_error!, style: const TextStyle(color: Colors.red)),
                  ),
                const SizedBox(height: 80),
                Center(child: Text(l10n.t('kds.empty'))),
              ],
            )
          : ListView.builder(
              padding: const EdgeInsets.all(12),
              itemCount: _kots.length,
              itemBuilder: (_, idx) {
                final k = _kots[idx];
                final status = k['status']?.toString() ?? 'NEW';
                final nextAction = switch (status) {
                  'NEW' => ('ACCEPTED', l10n.t('kds.accept')),
                  'ACCEPTED' => ('PREPARING', l10n.t('kds.prepare')),
                  'PREPARING' => ('READY', l10n.t('kds.ready')),
                  'READY' => ('SERVED', l10n.t('kds.served')),
                  _ => null,
                };
                return Card(
                  margin: const EdgeInsets.only(bottom: 10),
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Text(
                              'KOT #${k['kotNumber'] ?? ''}',
                              style: const TextStyle(
                                fontWeight: FontWeight.bold,
                                fontSize: 16,
                              ),
                            ),
                            Chip(label: Text(status)),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Row(
                          children: [
                            if (nextAction != null)
                              FilledButton(
                                onPressed: () => _advanceStatus(
                                  k['id'].toString(),
                                  nextAction.$1,
                                ),
                                child: Text(nextAction.$2),
                              ),
                            const SizedBox(width: 8),
                            OutlinedButton.icon(
                              onPressed: () => _printKot(k),
                              icon: const Icon(Icons.print, size: 16),
                              label: Text(l10n.t('kds.printKot')),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
    );
  }
}

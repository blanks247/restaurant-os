import 'package:flutter/material.dart';
import '../../state/app_state.dart';

class InventoryScreen extends StatefulWidget {
  final AppState appState;

  const InventoryScreen({super.key, required this.appState});

  @override
  State<InventoryScreen> createState() => _InventoryScreenState();
}

class _InventoryScreenState extends State<InventoryScreen> {
  List<Map<String, dynamic>> _items = const [];
  List<Map<String, dynamic>> _reorders = const [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final oid = widget.appState.activeOutletId;
    try {
      final results = await Future.wait([
        widget.appState.apiClient
            .get('/api/v1/inventory/items?outletId=$oid', outletId: oid),
        widget.appState.apiClient.get(
          '/api/v1/procurement/reorder-suggestions?outletId=$oid',
          outletId: oid,
        ),
      ]);
      setState(() {
        _items = List<Map<String, dynamic>>.from(
          (results[0]['items'] as List?) ?? const [],
        );
        _reorders = List<Map<String, dynamic>>.from(
          (results[1]['suggestions'] as List?) ?? const [],
        );
      });
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = widget.appState.l10n;
    if (_loading) return const Center(child: CircularProgressIndicator());

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          if (_error != null)
            Text(_error!, style: const TextStyle(color: Colors.red)),
          Text(
            '${l10n.t('inv.reorder')} (${_reorders.length})',
            style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15),
          ),
          const SizedBox(height: 8),
          for (final r in _reorders)
            Card(
              color: const Color(0xFFFFF7ED),
              child: ListTile(
                title: Text(r['itemName']?.toString() ?? 'Ingredient'),
                subtitle: Text(r['reason']?.toString() ?? ''),
                trailing: Text(
                  r['recommendedQtyDisplay']?.toString() ?? '',
                  style: const TextStyle(fontWeight: FontWeight.bold),
                ),
              ),
            ),
          const SizedBox(height: 16),
          Text(
            '${l10n.t('inv.allItems')} (${_items.length})',
            style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15),
          ),
          const SizedBox(height: 8),
          if (_items.isEmpty)
            Text(l10n.t('inv.empty'))
          else
            for (final item in _items)
              Card(
                child: ListTile(
                  title: Text(item['sku']?.toString() ?? item['id'].toString()),
                  subtitle: Text(item['category']?.toString() ?? ''),
                  trailing: Text(
                    item['isLowStock'] == true ? l10n.t('inv.lowStock') : 'OK',
                    style: TextStyle(
                      color: item['isLowStock'] == true
                          ? Colors.red
                          : Colors.green,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ),
              ),
        ],
      ),
    );
  }
}

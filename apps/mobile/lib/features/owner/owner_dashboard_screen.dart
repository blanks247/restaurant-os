import 'package:flutter/material.dart';
import '../../state/app_state.dart';

class OwnerDashboardScreen extends StatefulWidget {
  final AppState appState;

  const OwnerDashboardScreen({super.key, required this.appState});

  @override
  State<OwnerDashboardScreen> createState() => _OwnerDashboardScreenState();
}

class _OwnerDashboardScreenState extends State<OwnerDashboardScreen> {
  bool _loading = true;
  String? _error;
  int _revenuePaise = 0;
  int _billCount = 0;
  String _healthLabel = '—';
  int _lowStockCount = 0;
  List<Map<String, dynamic>> _outlets = const [];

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
            .get('/api/v1/analytics/overview?outletId=$oid', outletId: oid),
        widget.appState.apiClient
            .get('/api/v1/bi/health-score?outletId=$oid', outletId: oid),
        widget.appState.apiClient
            .get('/api/v1/analytics/outlets', outletId: oid),
      ]);

      final ov = results[0];
      final kpis = (ov['kpis'] as Map<String, dynamic>?) ?? {};
      final health = results[1];
      final outletsRes = results[2];

      setState(() {
        _revenuePaise =
            int.tryParse(kpis['grandTotalPaise']?.toString() ?? '0') ?? 0;
        _billCount = (kpis['billCount'] as num?)?.toInt() ?? 0;
        _healthLabel = health['status'] == 'COMPUTED'
            ? '${health['overallScore']}/100 (${health['grade']})'
            : (health['status']?.toString() ?? 'N/A');
        _lowStockCount = (ov['lowStockCount'] as num?)?.toInt() ?? 0;
        _outlets = List<Map<String, dynamic>>.from(
          (outletsRes['outlets'] as List?) ?? const [],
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
    if (_loading) {
      return const Center(child: CircularProgressIndicator());
    }
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_error != null)
            Card(
              color: const Color(0xFFFEF2F2),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Text(_error!, style: const TextStyle(color: Colors.red)),
              ),
            ),
          Text(
            l10n.t('owner.salesOverview'),
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
          ),
          const SizedBox(height: 12),
          GridView.count(
            crossAxisCount: 2,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            crossAxisSpacing: 12,
            mainAxisSpacing: 12,
            childAspectRatio: 1.5,
            children: [
              _kpiCard(l10n.t('owner.totalRevenue'), l10n.formatPaise(_revenuePaise)),
              _kpiCard(l10n.t('owner.ordersCount'), '$_billCount'),
              _kpiCard(l10n.t('owner.healthScore'), _healthLabel),
              _kpiCard(l10n.t('owner.lowStockAlerts'), '$_lowStockCount'),
            ],
          ),
          const SizedBox(height: 20),
          Text(
            l10n.t('owner.outletPerformance'),
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
          ),
          const SizedBox(height: 8),
          for (final o in _outlets)
            Card(
              child: ListTile(
                title: Text(o['outletName']?.toString() ?? 'Outlet'),
                subtitle: Text('${o['billCount'] ?? 0} bills'),
                trailing: Text(
                  l10n.formatPaise(
                    int.tryParse(o['grandTotalPaise']?.toString() ?? '0') ?? 0,
                  ),
                  style: const TextStyle(fontWeight: FontWeight.bold),
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _kpiCard(String label, String value) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text(label, style: const TextStyle(fontSize: 12, color: Colors.black54)),
            const SizedBox(height: 6),
            Text(
              value,
              style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
              overflow: TextOverflow.ellipsis,
            ),
          ],
        ),
      ),
    );
  }
}

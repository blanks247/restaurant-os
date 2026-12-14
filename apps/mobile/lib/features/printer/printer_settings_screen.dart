import 'package:flutter/material.dart';
import 'package:uuid/uuid.dart';
import '../../core/offline/offline_db.dart';
import '../../core/printer/escpos_encoder.dart';
import '../../state/app_state.dart';

class PrinterSettingsScreen extends StatefulWidget {
  final AppState appState;

  const PrinterSettingsScreen({super.key, required this.appState});

  @override
  State<PrinterSettingsScreen> createState() => _PrinterSettingsScreenState();
}

class _PrinterSettingsScreenState extends State<PrinterSettingsScreen> {
  final _nameCtrl = TextEditingController(text: 'Counter 80mm LAN');
  final _hostCtrl = TextEditingController(text: '192.168.1.100');
  final _portCtrl = TextEditingController(text: '9100');
  final Uuid _uuid = const Uuid();

  String _transport = 'LAN_TCP';
  int _paperWidth = 80;
  List<LocalPrinterConfig> _printers = const [];
  List<LocalPrintJobRecord> _jobs = const [];
  String? _statusMsg;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _hostCtrl.dispose();
    _portCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final p = await widget.appState.offlineDb.listPrinterConfigs();
    final j = await widget.appState.offlineDb.listPrintJobs();
    if (!mounted) return;
    setState(() {
      _printers = p;
      _jobs = j;
    });
  }

  Future<void> _addPrinter() async {
    final cfg = LocalPrinterConfig(
      id: _uuid.v7(),
      name: _nameCtrl.text.trim(),
      transport: _transport,
      address: _hostCtrl.text.trim(),
      port: int.tryParse(_portCtrl.text.trim()) ?? 9100,
      paperWidthMm: _paperWidth,
      isDefaultReceipt: _printers.isEmpty,
      isDefaultKot: _printers.isEmpty,
    );
    await widget.appState.offlineDb.savePrinterConfig(cfg);
    await _load();
  }

  Future<void> _testPrint(LocalPrinterConfig printer) async {
    final encoder = EscPosEncoder(paperWidthMm: printer.paperWidthMm);
    final bytes = encoder.encodeTestPage(printer.name);
    final outcome = await widget.appState.printQueue.executePrintJob(
      outletId: widget.appState.activeOutletId.isNotEmpty
          ? widget.appState.activeOutletId
          : 'local-outlet',
      printer: printer,
      jobType: 'TEST',
      escPosBytes: bytes,
      idempotencyKey: 'test-${printer.id}-${DateTime.now().millisecondsSinceEpoch}',
    );
    setState(() {
      _statusMsg = outcome.succeeded
          ? 'Test page sent to ${printer.name}'
          : 'Print failed: ${outcome.job.errorMessage}';
    });
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = widget.appState.l10n;
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        if (_statusMsg != null)
          Card(
            color: const Color(0xFFF1F5F9),
            child: Padding(
              padding: const EdgeInsets.all(10),
              child: Text(_statusMsg!),
            ),
          ),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  l10n.t('printer.addPrinter'),
                  style: const TextStyle(fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _nameCtrl,
                  decoration: InputDecoration(
                    labelText: l10n.t('printer.name'),
                    isDense: true,
                    border: const OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: DropdownButtonFormField<String>(
                        initialValue: _transport,
                        decoration: InputDecoration(
                          labelText: l10n.t('printer.transport'),
                          isDense: true,
                          border: const OutlineInputBorder(),
                        ),
                        items: [
                          DropdownMenuItem(
                            value: 'LAN_TCP',
                            child: Text(l10n.t('printer.lanTcp')),
                          ),
                          DropdownMenuItem(
                            value: 'BLUETOOTH',
                            child: Text(l10n.t('printer.bluetooth')),
                          ),
                          DropdownMenuItem(
                            value: 'USB',
                            child: Text(l10n.t('printer.usb')),
                          ),
                        ],
                        onChanged: (v) {
                          if (v != null) setState(() => _transport = v);
                        },
                      ),
                    ),
                    const SizedBox(width: 8),
                    DropdownButton<int>(
                      value: _paperWidth,
                      items: const [
                        DropdownMenuItem(value: 58, child: Text('58mm')),
                        DropdownMenuItem(value: 80, child: Text('80mm')),
                      ],
                      onChanged: (v) {
                        if (v != null) setState(() => _paperWidth = v);
                      },
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      flex: 2,
                      child: TextField(
                        controller: _hostCtrl,
                        decoration: InputDecoration(
                          labelText: l10n.t('printer.host'),
                          isDense: true,
                          border: const OutlineInputBorder(),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: TextField(
                        controller: _portCtrl,
                        keyboardType: TextInputType.number,
                        decoration: InputDecoration(
                          labelText: l10n.t('printer.port'),
                          isDense: true,
                          border: const OutlineInputBorder(),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                FilledButton(
                  onPressed: _addPrinter,
                  child: Text(l10n.t('common.save')),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        if (_printers.isEmpty)
          Text(l10n.t('printer.noPrinters'))
        else
          for (final p in _printers)
            Card(
              child: ListTile(
                title: Text('${p.name} (${p.paperWidthMm}mm)'),
                subtitle: Text('${p.transport} · ${p.address}:${p.port}'),
                trailing: OutlinedButton(
                  onPressed: () => _testPrint(p),
                  child: Text(l10n.t('printer.testPrint')),
                ),
              ),
            ),
        const SizedBox(height: 16),
        Text(
          l10n.t('printer.printHistory'),
          style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15),
        ),
        for (final j in _jobs)
          Card(
            child: ListTile(
              title: Text('${j.jobType} · ${j.printerName}'),
              subtitle: Text(
                '${j.status} (attempts: ${j.attemptCount})${j.errorMessage != null ? ' · ${j.errorMessage}' : ''}',
              ),
            ),
          ),
      ],
    );
  }
}

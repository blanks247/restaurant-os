import 'package:flutter/material.dart';
import '../../state/app_state.dart';

class AiAssistantScreen extends StatefulWidget {
  final AppState appState;

  const AiAssistantScreen({super.key, required this.appState});

  @override
  State<AiAssistantScreen> createState() => _AiAssistantScreenState();
}

class _AiAssistantScreenState extends State<AiAssistantScreen> {
  final _ctrl = TextEditingController();
  final List<Map<String, dynamic>> _messages = <Map<String, dynamic>>[];
  String? _conversationId;
  bool _asking = false;

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  Future<void> _ask(String question) async {
    final trimmed = question.trim();
    if (trimmed.isEmpty) return;
    setState(() {
      _asking = true;
      _messages.add({'role': 'USER', 'content': trimmed});
    });
    _ctrl.clear();

    try {
      final res = await widget.appState.apiClient.post(
        '/api/v1/ai-assistant/ask',
        outletId: widget.appState.activeOutletId,
        body: {
          'question': trimmed,
          if (_conversationId != null) 'conversationId': _conversationId,
          if (widget.appState.activeOutletId.isNotEmpty)
            'outletId': widget.appState.activeOutletId,
          'locale': widget.appState.locale.code,
        },
      );
      _conversationId = res['conversationId']?.toString();
      setState(() {
        _messages.add({
          'role': 'ASSISTANT',
          'content': res['answer']?.toString() ?? '',
          'tools': List<String>.from((res['toolsInvoked'] as List?) ?? const []),
        });
      });
    } catch (e) {
      setState(() {
        _messages.add({'role': 'ASSISTANT', 'content': 'Error: $e'});
      });
    } finally {
      if (mounted) setState(() => _asking = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = widget.appState.l10n;
    final quickPrompts = [
      l10n.t('ai.quickRevenue'),
      l10n.t('ai.quickProducts'),
      l10n.t('ai.quickReorder'),
      l10n.t('ai.quickForecast'),
    ];

    return Column(
      children: [
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.all(12),
          child: Row(
            children: quickPrompts
                .map(
                  (q) => Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ActionChip(
                      label: Text(q, style: const TextStyle(fontSize: 12)),
                      onPressed: _asking ? null : () => _ask(q),
                    ),
                  ),
                )
                .toList(),
          ),
        ),
        Expanded(
          child: ListView.builder(
            padding: const EdgeInsets.all(12),
            itemCount: _messages.length,
            itemBuilder: (_, idx) {
              final m = _messages[idx];
              final isUser = m['role'] == 'USER';
              final tools = (m['tools'] as List<String>?) ?? const [];
              return Align(
                alignment: isUser ? Alignment.centerRight : Alignment.centerLeft,
                child: Container(
                  margin: const EdgeInsets.only(bottom: 10),
                  padding: const EdgeInsets.all(12),
                  constraints: const BoxConstraints(maxWidth: 320),
                  decoration: BoxDecoration(
                    color: isUser
                        ? const Color(0xFFFFEDD5)
                        : const Color(0xFFF1F5F9),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(m['content']?.toString() ?? ''),
                      if (tools.isNotEmpty) ...[
                        const SizedBox(height: 6),
                        Text(
                          'Tools: ${tools.join(', ')}',
                          style: const TextStyle(
                            fontSize: 10,
                            color: Colors.black54,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              );
            },
          ),
        ),
        Padding(
          padding: const EdgeInsets.all(12),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _ctrl,
                  decoration: InputDecoration(
                    hintText: l10n.t('ai.placeholder'),
                    border: const OutlineInputBorder(),
                    isDense: true,
                  ),
                  onSubmitted: _ask,
                ),
              ),
              const SizedBox(width: 8),
              FilledButton(
                onPressed: _asking ? null : () => _ask(_ctrl.text),
                child: Text(l10n.t('ai.ask')),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

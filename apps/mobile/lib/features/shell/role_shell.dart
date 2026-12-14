import 'package:flutter/material.dart';
import '../../core/i18n/app_localizations.dart';
import '../../state/app_state.dart';
import '../inventory/inventory_screen.dart';
import '../kitchen/kds_screen.dart';
import '../owner/ai_assistant_screen.dart';
import '../owner/owner_dashboard_screen.dart';
import '../pos/mobile_pos_screen.dart';
import '../printer/printer_settings_screen.dart';
import '../settings/settings_screen.dart';

class RoleShell extends StatefulWidget {
  final AppState appState;

  const RoleShell({super.key, required this.appState});

  @override
  State<RoleShell> createState() => _RoleShellState();
}

class _RoleShellState extends State<RoleShell> {
  int _selectedIndex = 0;

  String _tabTitle(AppLocalizations l10n, MobileTabId tab) {
    return switch (tab) {
      MobileTabId.dashboard => l10n.t('nav.dashboard'),
      MobileTabId.pos => l10n.t('nav.pos'),
      MobileTabId.kds => l10n.t('nav.kds'),
      MobileTabId.inventory => l10n.t('nav.inventory'),
      MobileTabId.ai => l10n.t('nav.ai'),
      MobileTabId.printers => l10n.t('nav.printers'),
      MobileTabId.settings => l10n.t('nav.settings'),
    };
  }

  IconData _tabIcon(MobileTabId tab) {
    return switch (tab) {
      MobileTabId.dashboard => Icons.dashboard_outlined,
      MobileTabId.pos => Icons.point_of_sale_outlined,
      MobileTabId.kds => Icons.kitchen_outlined,
      MobileTabId.inventory => Icons.inventory_2_outlined,
      MobileTabId.ai => Icons.auto_awesome_outlined,
      MobileTabId.printers => Icons.print_outlined,
      MobileTabId.settings => Icons.settings_outlined,
    };
  }

  Widget _buildScreen(MobileTabId tab) {
    return switch (tab) {
      MobileTabId.dashboard => OwnerDashboardScreen(appState: widget.appState),
      MobileTabId.pos => MobilePosScreen(appState: widget.appState),
      MobileTabId.kds => KdsScreen(appState: widget.appState),
      MobileTabId.inventory => InventoryScreen(appState: widget.appState),
      MobileTabId.ai => AiAssistantScreen(appState: widget.appState),
      MobileTabId.printers => PrinterSettingsScreen(appState: widget.appState),
      MobileTabId.settings => SettingsScreen(appState: widget.appState),
    };
  }

  @override
  Widget build(BuildContext context) {
    final state = widget.appState;
    final l10n = state.l10n;
    final tabs = state.authorizedTabs;
    if (tabs.isEmpty) {
      return Scaffold(
        body: Center(child: Text(l10n.t('status.noPermission'))),
      );
    }

    final safeIdx = _selectedIndex.clamp(0, tabs.length - 1);
    final currentTab = tabs[safeIdx];

    return Scaffold(
      appBar: AppBar(
        title: Text(_tabTitle(l10n, currentTab)),
        actions: [
          // Online / Offline & Pending Sync badge
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 6),
            child: Chip(
              visualDensity: VisualDensity.compact,
              backgroundColor: state.isOnline
                  ? const Color(0xFFECFDF5)
                  : const Color(0xFFFEF3C7),
              label: Text(
                state.pendingOutboxCount > 0
                    ? '${l10n.t('status.pendingSync')}: ${state.pendingOutboxCount}'
                    : (state.isOnline
                        ? l10n.t('status.online')
                        : l10n.t('status.offline')),
                style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600),
              ),
            ),
          ),
          // Language Switcher (preserves unsaved cart/draft state)
          PopupMenuButton<AppLocale>(
            icon: const Icon(Icons.translate),
            onSelected: state.setLocale,
            itemBuilder: (_) => AppLocale.values
                .map(
                  (loc) => PopupMenuItem(
                    value: loc,
                    child: Text(loc.nativeName),
                  ),
                )
                .toList(),
          ),
        ],
      ),
      drawer: Drawer(
        child: ListView(
          children: [
            DrawerHeader(
              decoration: const BoxDecoration(color: Color(0xFFEA580C)),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  Text(
                    l10n.t('app.name'),
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 20,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '${state.session?.fullName ?? ''} (${state.session?.roleCode ?? ''})',
                    style: const TextStyle(color: Colors.white70, fontSize: 13),
                  ),
                ],
              ),
            ),
            for (int i = 0; i < tabs.length; i++)
              ListTile(
                leading: Icon(_tabIcon(tabs[i])),
                title: Text(_tabTitle(l10n, tabs[i])),
                selected: i == safeIdx,
                onTap: () {
                  setState(() => _selectedIndex = i);
                  Navigator.of(context).pop();
                },
              ),
            const Divider(),
            ListTile(
              leading: const Icon(Icons.logout, color: Colors.red),
              title: Text(l10n.t('auth.logout')),
              onTap: () async {
                Navigator.of(context).pop();
                await state.logout();
              },
            ),
          ],
        ),
      ),
      body: _buildScreen(currentTab),
      bottomNavigationBar: tabs.length >= 2
          ? NavigationBar(
              selectedIndex: safeIdx < 4 ? safeIdx : 0,
              onDestinationSelected: (idx) {
                if (idx < tabs.length) {
                  setState(() => _selectedIndex = idx);
                }
              },
              destinations: tabs
                  .take(4)
                  .map(
                    (tab) => NavigationDestination(
                      icon: Icon(_tabIcon(tab)),
                      label: _tabTitle(l10n, tab),
                    ),
                  )
                  .toList(),
            )
          : null,
    );
  }
}

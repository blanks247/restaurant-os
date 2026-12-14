import 'package:flutter/material.dart';
import '../../core/i18n/app_localizations.dart';
import '../../core/notifications/notification_service.dart';
import '../../state/app_state.dart';

class SettingsScreen extends StatelessWidget {
  final AppState appState;

  const SettingsScreen({super.key, required this.appState});

  @override
  Widget build(BuildContext context) {
    final l10n = appState.l10n;
    final prefs = appState.notificationPrefs;

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Card(
          child: ListTile(
            title: Text(l10n.t('settings.language')),
            trailing: DropdownButton<AppLocale>(
              value: appState.locale,
              underline: const SizedBox.shrink(),
              items: AppLocale.values
                  .map(
                    (loc) => DropdownMenuItem(
                      value: loc,
                      child: Text(loc.nativeName),
                    ),
                  )
                  .toList(),
              onChanged: (loc) {
                if (loc != null) appState.setLocale(loc);
              },
            ),
          ),
        ),
        const SizedBox(height: 10),
        Card(
          child: ListTile(
            title: Text(l10n.t('settings.offlineQueue')),
            subtitle: Text(
              appState.pendingOutboxCount == 0
                  ? l10n.t('status.synced')
                  : '${l10n.t('status.pendingSync')}: ${appState.pendingOutboxCount}',
            ),
            trailing: FilledButton(
              onPressed: appState.isSyncing ? null : () => appState.syncNow(),
              child: Text(
                appState.isSyncing
                    ? l10n.t('status.syncing')
                    : l10n.t('status.syncNow'),
              ),
            ),
          ),
        ),
        const SizedBox(height: 10),
        Card(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
                child: Text(
                  '${l10n.t('settings.notifications')} (${appState.notificationService.providerMode})',
                  style: const TextStyle(fontWeight: FontWeight.bold),
                ),
              ),
              SwitchListTile(
                title: Text(l10n.t('settings.topicNewOrders')),
                value: prefs.newOrders,
                onChanged: (v) => appState.updateNotificationPreferences(
                  NotificationPreferences(
                    newOrders: v,
                    kitchenUpdates: prefs.kitchenUpdates,
                    lowStockAlerts: prefs.lowStockAlerts,
                    businessAlerts: prefs.businessAlerts,
                  ),
                ),
              ),
              SwitchListTile(
                title: Text(l10n.t('settings.topicKitchen')),
                value: prefs.kitchenUpdates,
                onChanged: (v) => appState.updateNotificationPreferences(
                  NotificationPreferences(
                    newOrders: prefs.newOrders,
                    kitchenUpdates: v,
                    lowStockAlerts: prefs.lowStockAlerts,
                    businessAlerts: prefs.businessAlerts,
                  ),
                ),
              ),
              SwitchListTile(
                title: Text(l10n.t('settings.topicLowStock')),
                value: prefs.lowStockAlerts,
                onChanged: (v) => appState.updateNotificationPreferences(
                  NotificationPreferences(
                    newOrders: prefs.newOrders,
                    kitchenUpdates: prefs.kitchenUpdates,
                    lowStockAlerts: v,
                    businessAlerts: prefs.businessAlerts,
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        OutlinedButton.icon(
          style: OutlinedButton.styleFrom(foregroundColor: Colors.red),
          onPressed: () => appState.logout(),
          icon: const Icon(Icons.logout),
          label: Text(l10n.t('auth.logout')),
        ),
      ],
    );
  }
}

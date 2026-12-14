import 'package:flutter_test/flutter_test.dart';
import 'package:restaurant_os_mobile/core/i18n/app_localizations.dart';

void main() {
  group('AppLocalizations EN / HI / TE parity', () {
    test('en-IN, hi-IN, and te-IN have identical non-empty key sets', () {
      final enKeys = AppLocalizations.translations[AppLocale.enIn]!.keys.toSet();
      final hiKeys = AppLocalizations.translations[AppLocale.hiIn]!.keys.toSet();
      final teKeys = AppLocalizations.translations[AppLocale.teIn]!.keys.toSet();

      expect(hiKeys, equals(enKeys), reason: 'hi-IN keys must match en-IN');
      expect(teKeys, equals(enKeys), reason: 'te-IN keys must match en-IN');

      for (final locale in AppLocale.values) {
        final map = AppLocalizations.translations[locale]!;
        for (final entry in map.entries) {
          expect(
            entry.value.trim().isNotEmpty,
            isTrue,
            reason: 'Empty translation for ${locale.code}:${entry.key}',
          );
        }
      }
    });

    test('formats paise into Indian Rupee currency string', () {
      const l10n = AppLocalizations(AppLocale.enIn);
      expect(l10n.formatPaise(18900), contains('189.00'));
      expect(l10n.formatPaise(18900), contains('₹'));
      expect(l10n.formatPaise(1250050), contains('12,500.50'));
    });

    test('resolves locale codes safely with en-IN fallback', () {
      expect(AppLocale.fromCode('hi-IN'), AppLocale.hiIn);
      expect(AppLocale.fromCode('te-IN'), AppLocale.teIn);
      expect(AppLocale.fromCode('unknown'), AppLocale.enIn);
    });
  });
}

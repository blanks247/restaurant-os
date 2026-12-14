/// Environment-based configuration for RestaurantOS Mobile.
/// Pass overrides at build/run time using `--dart-define`:
///   flutter run --dart-define=API_BASE_URL=https://api.restaurantos.in --dart-define=APP_ENV=production
class AppConfig {
  final String apiBaseUrl;
  final String appEnv;
  final String sentryDsn;
  final Duration requestTimeout;

  const AppConfig({
    required this.apiBaseUrl,
    required this.appEnv,
    required this.sentryDsn,
    this.requestTimeout = const Duration(seconds: 15),
  });

  factory AppConfig.fromEnvironment() {
    return const AppConfig(
      apiBaseUrl: String.fromEnvironment(
        'API_BASE_URL',
        defaultValue: 'http://10.0.2.2:4000',
      ),
      appEnv: String.fromEnvironment(
        'APP_ENV',
        defaultValue: 'development',
      ),
      sentryDsn: String.fromEnvironment(
        'SENTRY_DSN',
        defaultValue: '',
      ),
    );
  }

  bool get isProduction => appEnv == 'production';
}

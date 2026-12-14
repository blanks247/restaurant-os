import 'dart:developer' as dev;

enum LogLevel { info, warn, error }

class LogEntry {
  final DateTime timestamp;
  final LogLevel level;
  final String tag;
  final String message;
  final Map<String, dynamic>? context;

  LogEntry({
    required this.timestamp,
    required this.level,
    required this.tag,
    required this.message,
    this.context,
  });
}

/// Pluggable crash-reporting sink (e.g. Sentry / Firebase Crashlytics in Phase 12).
abstract class CrashReporter {
  void recordError(Object error, StackTrace? stack, {String? reason});
}

class NoopCrashReporter implements CrashReporter {
  @override
  void recordError(Object error, StackTrace? stack, {String? reason}) {}
}

class AppLogger {
  final CrashReporter crashReporter;
  final List<LogEntry> _recentLogs = <LogEntry>[];

  AppLogger({CrashReporter? crashReporter})
      : crashReporter = crashReporter ?? NoopCrashReporter();

  List<LogEntry> get recentLogs => List<LogEntry>.unmodifiable(_recentLogs);

  void info(String tag, String message, [Map<String, dynamic>? context]) {
    _append(LogLevel.info, tag, message, context);
  }

  void warn(String tag, String message, [Map<String, dynamic>? context]) {
    _append(LogLevel.warn, tag, message, context);
  }

  void error(
    String tag,
    String message, {
    Object? err,
    StackTrace? stack,
    Map<String, dynamic>? context,
  }) {
    _append(LogLevel.error, tag, message, context);
    if (err != null) {
      crashReporter.recordError(err, stack, reason: '[$tag] $message');
    }
  }

  void _append(
    LogLevel level,
    String tag,
    String message,
    Map<String, dynamic>? context,
  ) {
    final entry = LogEntry(
      timestamp: DateTime.now().toUtc(),
      level: level,
      tag: tag,
      message: message,
      context: context,
    );
    _recentLogs.add(entry);
    if (_recentLogs.length > 200) {
      _recentLogs.removeAt(0);
    }
    dev.log(
      '[${level.name.toUpperCase()}][$tag] $message ${context ?? ''}',
      name: 'RestaurantOS',
    );
  }
}

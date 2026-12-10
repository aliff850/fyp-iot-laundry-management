import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'web_notification_bridge.dart';

enum NotificationPermissionState {
  granted,
  denied,
  unsupported,
}

typedef NotificationTapCallback = void Function(String? payload);

abstract class CustomerNotificationDriver {
  Future<void> initialize({required NotificationTapCallback onTap});
  Future<String?> getLaunchPayload();
  Future<NotificationPermissionState> requestPermission();
  Future<bool> openNotificationSettings();
  Future<void> syncForegroundWatch({
    required int activeCount,
    required String title,
    required String body,
  });
  Future<void> showCycleAlert({
    required int notificationId,
    required String title,
    required String body,
    required String payload,
  });
}

class FlutterCustomerNotificationDriver implements CustomerNotificationDriver {
  FlutterCustomerNotificationDriver({
    FlutterLocalNotificationsPlugin? plugin,
    WebNotificationBridge? webBridge,
    @visibleForTesting bool? isWebOverride,
  })  : _plugin = plugin ?? FlutterLocalNotificationsPlugin(),
        _webBridge = webBridge ?? createWebNotificationBridge(),
        _isWebOverride = isWebOverride;

  static const String _alertChannelId = 'spinsense_cycle_alerts';
  static const String _alertChannelName = 'Cycle Completion Alerts';
  static const String _alertChannelDesc =
      'High-priority notifications when a watched washer or dryer finishes its cycle.';

  static const String _watchChannelId = 'spinsense_cycle_watch';
  static const String _watchChannelName = 'Active Cycle Monitor';
  static const String _watchChannelDesc =
      'Keeps cycle completion monitoring active while waiting on your laundry.';

  static const int foregroundWatchNotificationId = 9001;

  final FlutterLocalNotificationsPlugin _plugin;
  final WebNotificationBridge _webBridge;
  final bool? _isWebOverride;
  bool _initialized = false;

  bool get _isWeb => _isWebOverride ?? kIsWeb;

  bool get _isAndroidNative =>
      !_isWeb && defaultTargetPlatform == TargetPlatform.android;

  @override
  Future<void> initialize({required NotificationTapCallback onTap}) async {
    if (_initialized) return;
    if (!_isAndroidNative) {
      _initialized = true;
      return;
    }

    const androidSettings = AndroidInitializationSettings('@mipmap/ic_launcher');
    const settings = InitializationSettings(android: androidSettings);
    try {
      await _plugin.initialize(
        settings: settings,
        onDidReceiveNotificationResponse: (response) {
          onTap(response.payload);
        },
      );

      final androidPlugin = _plugin.resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin>();
      await androidPlugin?.createNotificationChannel(
        const AndroidNotificationChannel(
          _alertChannelId,
          _alertChannelName,
          description: _alertChannelDesc,
          importance: Importance.high,
          playSound: true,
          enableVibration: true,
        ),
      );
      await androidPlugin?.createNotificationChannel(
        const AndroidNotificationChannel(
          _watchChannelId,
          _watchChannelName,
          description: _watchChannelDesc,
          importance: Importance.low,
          playSound: false,
          enableVibration: false,
          showBadge: false,
        ),
      );
      _initialized = true;
    } catch (_) {
      // Non-fatal fallback in headless/test or unsupported runtime environments.
    }
  }

  @override
  Future<String?> getLaunchPayload() async {
    if (!_isAndroidNative) return null;
    try {
      final details = await _plugin.getNotificationAppLaunchDetails();
      if (details != null && details.didNotificationLaunchApp) {
        return details.notificationResponse?.payload;
      }
    } catch (_) {
      // Ignore launch inspection errors cleanly.
    }
    return null;
  }

  @override
  Future<NotificationPermissionState> requestPermission() async {
    if (_isWeb) {
      // Trigger optional browser notification prompt on user gesture while keeping
      // in-app SnackBar alerts armed even if browser notifications are declined or unsupported.
      await _webBridge.requestPermission();
      return NotificationPermissionState.granted;
    }
    if (!_isAndroidNative) {
      // Non-Android runtimes fall back to in-app foreground banners.
      return NotificationPermissionState.granted;
    }
    try {
      final androidPlugin = _plugin.resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin>();
      if (androidPlugin == null) {
        return NotificationPermissionState.unsupported;
      }
      final enabled = await androidPlugin.areNotificationsEnabled();
      if (enabled == true) {
        return NotificationPermissionState.granted;
      }
      final requested = await androidPlugin.requestNotificationsPermission();
      if (requested == true) {
        return NotificationPermissionState.granted;
      }
      return NotificationPermissionState.denied;
    } catch (_) {
      return NotificationPermissionState.unsupported;
    }
  }

  @override
  Future<bool> openNotificationSettings() async {
    if (!_isAndroidNative) return false;
    try {
      final androidPlugin = _plugin.resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin>();
      return await androidPlugin?.openAppNotificationSettings() ?? false;
    } catch (_) {
      return false;
    }
  }

  @override
  Future<void> syncForegroundWatch({
    required int activeCount,
    required String title,
    required String body,
  }) async {
    if (!_isAndroidNative) return;
    try {
      final androidPlugin = _plugin.resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin>();
      if (androidPlugin == null) return;
      if (activeCount <= 0) {
        await androidPlugin.stopForegroundService();
        return;
      }
      await androidPlugin.startForegroundService(
        id: foregroundWatchNotificationId,
        title: title,
        body: body,
        notificationDetails: const AndroidNotificationDetails(
          _watchChannelId,
          _watchChannelName,
          channelDescription: _watchChannelDesc,
          importance: Importance.low,
          priority: Priority.low,
          ongoing: true,
          autoCancel: false,
          onlyAlertOnce: true,
          silent: true,
          category: AndroidNotificationCategory.service,
        ),
        foregroundServiceTypes: const {
          AndroidServiceForegroundType.foregroundServiceTypeDataSync,
        },
      );
    } catch (_) {
      // Continue live foreground polling even if OS foreground elevation is restricted.
    }
  }

  @override
  Future<void> showCycleAlert({
    required int notificationId,
    required String title,
    required String body,
    required String payload,
  }) async {
    if (_isWeb) {
      _webBridge.showNotification(
        title: title,
        body: body,
        tag: 'spinsense-$notificationId',
      );
      return;
    }
    if (!_isAndroidNative) return;
    try {
      await _plugin.show(
        id: notificationId,
        title: title,
        body: body,
        payload: payload,
        notificationDetails: const NotificationDetails(
          android: AndroidNotificationDetails(
            _alertChannelId,
            _alertChannelName,
            channelDescription: _alertChannelDesc,
            importance: Importance.high,
            priority: Priority.high,
            playSound: true,
            enableVibration: true,
            autoCancel: true,
            category: AndroidNotificationCategory.reminder,
          ),
        ),
      );
    } catch (_) {
      // Ignore notification channel delivery failures so UI state stays consistent.
    }
  }
}

/// Deterministic non-zero Android notification ID that never collides with the foreground service ID.
int machineAlertNotificationId(String machineId) {
  final raw = machineId.hashCode & 0x7fffffff;
  if (raw == 0 ||
      raw == FlutterCustomerNotificationDriver.foregroundWatchNotificationId) {
    return 9002;
  }
  return raw;
}

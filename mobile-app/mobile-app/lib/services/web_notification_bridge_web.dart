import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'package:web/web.dart' as web;
import 'web_notification_bridge_interface.dart';

class _BrowserWebNotificationBridge implements WebNotificationBridge {
  const _BrowserWebNotificationBridge();

  @override
  bool get isSupported {
    try {
      return globalContext.has('Notification');
    } catch (_) {
      return false;
    }
  }

  @override
  Future<bool> requestPermission() async {
    if (!isSupported) return false;
    try {
      final current = web.Notification.permission;
      if (current == 'granted') return true;
      if (current == 'denied') return false;
      final result = await web.Notification.requestPermission().toDart;
      return result.toDart == 'granted';
    } catch (_) {
      return false;
    }
  }

  @override
  void showNotification({
    required String title,
    required String body,
    String? tag,
  }) {
    if (!isSupported) return;
    try {
      if (web.Notification.permission != 'granted') return;
      final options = tag != null && tag.isNotEmpty
          ? web.NotificationOptions(body: body, tag: tag)
          : web.NotificationOptions(body: body);
      web.Notification(title, options);
    } catch (_) {
      // Fall back silently to the in-app SnackBar banner if browser notification construction fails.
    }
  }
}

WebNotificationBridge createWebNotificationBridge() =>
    const _BrowserWebNotificationBridge();

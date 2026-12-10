import 'web_notification_bridge_interface.dart';

class _StubWebNotificationBridge implements WebNotificationBridge {
  const _StubWebNotificationBridge();

  @override
  bool get isSupported => false;

  @override
  Future<bool> requestPermission() async => false;

  @override
  void showNotification({
    required String title,
    required String body,
    String? tag,
  }) {}
}

WebNotificationBridge createWebNotificationBridge() =>
    const _StubWebNotificationBridge();

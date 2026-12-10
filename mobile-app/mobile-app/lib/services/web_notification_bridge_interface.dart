abstract class WebNotificationBridge {
  bool get isSupported;
  Future<bool> requestPermission();
  void showNotification({
    required String title,
    required String body,
    String? tag,
  });
}

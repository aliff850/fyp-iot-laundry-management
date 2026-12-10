import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mobile_app/models/public_models.dart';
import 'package:mobile_app/services/cycle_watch_coordinator.dart';
import 'package:mobile_app/services/local_notification_service.dart';
import 'package:mobile_app/services/public_api_service.dart';
import 'package:mobile_app/services/web_notification_bridge.dart';

class _FakeWebNotificationBridge implements WebNotificationBridge {
  int permissionRequests = 0;
  bool permissionResult = false;
  final List<({String title, String body, String? tag})> shown = [];

  @override
  bool get isSupported => true;

  @override
  Future<bool> requestPermission() async {
    permissionRequests += 1;
    return permissionResult;
  }

  @override
  void showNotification({
    required String title,
    required String body,
    String? tag,
  }) {
    shown.add((title: title, body: body, tag: tag));
  }
}

class _FakeNotificationDriver implements CustomerNotificationDriver {
  NotificationPermissionState permissionToReturn =
      NotificationPermissionState.granted;
  String? launchPayload;
  NotificationTapCallback? tapCallback;

  final List<int> foregroundCounts = [];
  final List<({int id, String title, String body, String payload})> shownAlerts =
      [];
  bool openedSettings = false;

  @override
  Future<void> initialize({required NotificationTapCallback onTap}) async {
    tapCallback = onTap;
  }

  @override
  Future<String?> getLaunchPayload() async => launchPayload;

  @override
  Future<NotificationPermissionState> requestPermission() async =>
      permissionToReturn;

  @override
  Future<bool> openNotificationSettings() async {
    openedSettings = true;
    return true;
  }

  @override
  Future<void> syncForegroundWatch({
    required int activeCount,
    required String title,
    required String body,
  }) async {
    foregroundCounts.add(activeCount);
  }

  @override
  Future<void> showCycleAlert({
    required int notificationId,
    required String title,
    required String body,
    required String payload,
  }) async {
    shownAlerts.add((
      id: notificationId,
      title: title,
      body: body,
      payload: payload,
    ));
  }
}

PublicMachine _machine({
  String id = 'm-w1',
  String label = 'Washer #01',
  String availability = 'in_use',
  int? remainingSeconds = 90,
}) {
  return PublicMachine.fromJson({
    'machine_id': id,
    'source_id': id,
    'label': label,
    'device_type': 'washer',
    'capacity_kg': 14,
    'capabilities': {'supports_wash': true, 'supports_dry': false},
    'availability': availability,
    'remaining_seconds_estimate': remainingSeconds,
    'source_kind': 'simulated',
    'freshness': 'fresh',
  });
}

PublicBranchAvailabilityResponse _branchPayload({
  String branchId = 'b-1',
  String serviceStatus = 'open',
  required List<Map<String, dynamic>> machines,
}) {
  return PublicBranchAvailabilityResponse.fromJson({
    'branch': {
      'branch_id': branchId,
      'name': 'Glenmarie Branch',
      'organization_id': 'org-1',
      'organization_name': 'SpinCo',
      'timezone': 'Asia/Kuala_Lumpur',
      'service_status': serviceStatus,
      'hours_status': serviceStatus == 'closed'
          ? 'closed_by_operator'
          : 'open_regular_hours',
    },
    'summary': {},
    'machines': machines,
  });
}

void main() {
  test('armWatch requires inUse availability and granted notification permission', () async {
    final driver = _FakeNotificationDriver();
    final storage = InMemoryWatchStorage();
    final coordinator = CycleWatchCoordinator(
      apiService: PublicApiService(
        baseUrl: 'https://x.test',
        client: MockClient((_) async => http.Response('{}', 200)),
      ),
      notifications: driver,
      storage: storage,
    );
    addTearDown(coordinator.dispose);

    final idleRes = await coordinator.armWatch(
      branchId: 'b-1',
      branchName: 'Glenmarie Branch',
      machine: _machine(availability: 'available', remainingSeconds: null),
    );
    expect(idleRes, ArmWatchResult.notInUse);
    expect(coordinator.activeWatches, isEmpty);

    driver.permissionToReturn = NotificationPermissionState.denied;
    final deniedRes = await coordinator.armWatch(
      branchId: 'b-1',
      branchName: 'Glenmarie Branch',
      machine: _machine(availability: 'in_use'),
    );
    expect(deniedRes, ArmWatchResult.permissionDenied);
    expect(coordinator.activeWatches, isEmpty);
    expect(driver.foregroundCounts, isEmpty);

    driver.permissionToReturn = NotificationPermissionState.granted;
    final okRes = await coordinator.armWatch(
      branchId: 'b-1',
      branchName: 'Glenmarie Branch',
      machine: _machine(availability: 'in_use'),
    );
    expect(okRes, ArmWatchResult.armed);
    expect(coordinator.isWatching('m-w1'), isTrue);
    expect(driver.foregroundCounts.last, 1);

    await coordinator.cancelWatch('m-w1');
    expect(coordinator.isWatching('m-w1'), isFalse);
    expect(driver.foregroundCounts.last, 0);
  });

  test('CA-03: waits for authoritative available state before firing finish notification and handles interruptions', () async {
    final driver = _FakeNotificationDriver();
    final storage = InMemoryWatchStorage();
    final coordinator = CycleWatchCoordinator(
      apiService: PublicApiService(
        baseUrl: 'https://x.test',
        client: MockClient((_) async => http.Response('{}', 200)),
      ),
      notifications: driver,
      storage: storage,
    );
    addTearDown(coordinator.dispose);

    final events = <CycleAlertEvent>[];
    coordinator.foregroundAlerts.listen(events.add);

    await coordinator.armWatch(
      branchId: 'b-1',
      branchName: 'Glenmarie Branch',
      machine: _machine(id: 'm-w1', label: 'Washer #01', availability: 'in_use', remainingSeconds: 0),
    );
    await coordinator.armWatch(
      branchId: 'b-1',
      branchName: 'Glenmarie Branch',
      machine: _machine(id: 'm-d1', label: 'Dryer #01', availability: 'in_use', remainingSeconds: 200),
    );

    // Adaptive polling: branch has a watch with <= 120s remaining -> fast 5s cadence
    expect(coordinator.pollIntervalForBranch('b-1'), const Duration(seconds: 5));

    // Zero countdown while still in_use MUST NOT trigger finish alert (CA-03).
    await coordinator.processBranchAvailability(
      _branchPayload(
        machines: [
          {
            'machine_id': 'm-w1',
            'source_id': 'm-w1',
            'label': 'Washer #01',
            'device_type': 'washer',
            'availability': 'in_use',
            'remaining_seconds_estimate': 0,
            'freshness': 'fresh',
          },
          {
            'machine_id': 'm-d1',
            'source_id': 'm-d1',
            'label': 'Dryer #01',
            'device_type': 'dryer',
            'availability': 'in_use',
            'remaining_seconds_estimate': 180,
            'freshness': 'fresh',
          },
        ],
      ),
    );
    expect(driver.shownAlerts, isEmpty);
    expect(coordinator.activeWatches, hasLength(2));

    // Washer finishes (available), Dryer still running -> Washer triggers, Dryer stays (>120s -> 15s cadence)
    await coordinator.processBranchAvailability(
      _branchPayload(
        machines: [
          {
            'machine_id': 'm-w1',
            'source_id': 'm-w1',
            'label': 'Washer #01',
            'device_type': 'washer',
            'availability': 'available',
            'freshness': 'fresh',
          },
          {
            'machine_id': 'm-d1',
            'source_id': 'm-d1',
            'label': 'Dryer #01',
            'device_type': 'dryer',
            'availability': 'in_use',
            'remaining_seconds_estimate': 170,
            'freshness': 'fresh',
          },
        ],
      ),
    );
    await Future<void>.delayed(Duration.zero);

    expect(driver.shownAlerts, hasLength(1));
    expect(driver.shownAlerts.first.title, 'Cycle finished — Washer #01');
    expect(jsonDecode(driver.shownAlerts.first.payload)['branch_id'], 'b-1');
    expect(coordinator.isWatching('m-w1'), isFalse);
    expect(coordinator.isWatching('m-d1'), isTrue);
    expect(coordinator.pollIntervalForBranch('b-1'), const Duration(seconds: 15));
    expect(events.single.kind, CycleAlertKind.finished);

    // Dryer faults (out_of_service) -> interrupted alert and foreground service stops (0 watches)
    await coordinator.processBranchAvailability(
      _branchPayload(
        machines: [
          {
            'machine_id': 'm-d1',
            'source_id': 'm-d1',
            'label': 'Dryer #01',
            'device_type': 'dryer',
            'availability': 'out_of_service',
            'freshness': 'fresh',
          },
        ],
      ),
    );
    await Future<void>.delayed(Duration.zero);

    expect(driver.shownAlerts, hasLength(2));
    expect(driver.shownAlerts.last.title, 'Cycle interrupted — Dryer #01');
    expect(driver.foregroundCounts.last, 0);
    expect(coordinator.activeWatches, isEmpty);
  });

  test('restores persisted watches on initialize and handles notification tap navigation', () async {
    final driver = _FakeNotificationDriver()
      ..launchPayload = jsonEncode({'branch_id': 'b-99', 'machine_id': 'm-1'});
    final storage = InMemoryWatchStorage();
    await storage.saveWatches([
      WatchedMachine(
        branchId: 'b-99',
        branchName: 'Persisted Branch',
        machineId: 'm-1',
        machineLabel: 'Washer #99',
        deviceType: 'washer',
        armedAt: DateTime.now().toUtc().subtract(const Duration(minutes: 3)),
        lastRemainingSeconds: 300,
      ),
    ]);

    String? navigatedBranchId;
    var branchPollCount = 0;
    final coordinator = CycleWatchCoordinator(
      apiService: PublicApiService(
        baseUrl: 'https://x.test',
        client: MockClient((req) async {
          branchPollCount += 1;
          return http.Response(
            jsonEncode({
              'branch': {
                'branch_id': 'b-99',
                'name': 'Persisted Branch',
                'organization_id': 'org-1',
                'organization_name': 'SpinCo',
                'timezone': 'Asia/Kuala_Lumpur',
                'service_status': 'open',
                'hours_status': 'open_regular_hours',
              },
              'summary': {},
              'machines': [
                {
                  'machine_id': 'm-1',
                  'source_id': 'm-1',
                  'label': 'Washer #99',
                  'device_type': 'washer',
                  'availability': 'in_use',
                  'remaining_seconds_estimate': 280,
                  'freshness': 'fresh',
                },
              ],
            }),
            200,
          );
        }),
      ),
      notifications: driver,
      storage: storage,
      onNotificationNavigate: (id) => navigatedBranchId = id,
    );
    addTearDown(coordinator.dispose);

    await coordinator.initialize();
    await Future<void>.delayed(Duration.zero);

    expect(navigatedBranchId, 'b-99');
    expect(coordinator.isWatching('m-1'), isTrue);
    expect(branchPollCount, greaterThanOrEqualTo(1));
  });

  test('FlutterCustomerNotificationDriver routes Web permissions and alerts through WebNotificationBridge without blocking on denial', () async {
    final webBridge = _FakeWebNotificationBridge()..permissionResult = false;
    final driver = FlutterCustomerNotificationDriver(
      webBridge: webBridge,
      isWebOverride: true,
    );

    await driver.initialize(onTap: (_) {});
    final perm = await driver.requestPermission();
    expect(perm, NotificationPermissionState.granted);
    expect(webBridge.permissionRequests, 1);

    await driver.showCycleAlert(
      notificationId: 42,
      title: 'Cycle finished — Washer #01',
      body: 'Your machine is ready.',
      payload: '{"branch_id":"b-1"}',
    );
    expect(webBridge.shown, hasLength(1));
    expect(webBridge.shown.first.title, 'Cycle finished — Washer #01');
    expect(webBridge.shown.first.tag, 'spinsense-42');
    expect(await driver.openNotificationSettings(), isFalse);
  });
}

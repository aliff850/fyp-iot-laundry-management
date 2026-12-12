import 'dart:async';
import 'dart:convert';
import 'package:flutter/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../models/public_models.dart';
import 'local_notification_service.dart';
import 'public_api_service.dart';

enum ArmWatchResult {
  armed,
  notInUse,
  permissionDenied,
}

enum CycleAlertKind {
  finished,
  interrupted,
}

@immutable
class CycleAlertEvent {
  const CycleAlertEvent({
    required this.branchId,
    required this.branchName,
    required this.machineId,
    required this.machineLabel,
    required this.kind,
    required this.title,
    required this.body,
  });

  final String branchId;
  final String branchName;
  final String machineId;
  final String machineLabel;
  final CycleAlertKind kind;
  final String title;
  final String body;
}

@immutable
class WatchedMachine {
  const WatchedMachine({
    required this.branchId,
    required this.branchName,
    required this.machineId,
    required this.machineLabel,
    required this.deviceType,
    required this.armedAt,
    this.lastRemainingSeconds,
  });

  final String branchId;
  final String branchName;
  final String machineId;
  final String machineLabel;
  final String deviceType;
  final DateTime armedAt;
  final int? lastRemainingSeconds;

  WatchedMachine copyWith({
    int? Function()? lastRemainingSeconds,
  }) {
    return WatchedMachine(
      branchId: branchId,
      branchName: branchName,
      machineId: machineId,
      machineLabel: machineLabel,
      deviceType: deviceType,
      armedAt: armedAt,
      lastRemainingSeconds: lastRemainingSeconds != null
          ? lastRemainingSeconds()
          : this.lastRemainingSeconds,
    );
  }

  Map<String, dynamic> toJson() => {
        'branch_id': branchId,
        'branch_name': branchName,
        'machine_id': machineId,
        'machine_label': machineLabel,
        'device_type': deviceType,
        'armed_at': armedAt.toUtc().toIso8601String(),
        'last_remaining_seconds': lastRemainingSeconds,
      };

  static WatchedMachine? fromJson(Map<String, dynamic> json) {
    final branchId = (json['branch_id'] ?? '').toString().trim();
    final machineId = (json['machine_id'] ?? '').toString().trim();
    if (branchId.isEmpty || machineId.isEmpty) return null;
    final armedRaw = (json['armed_at'] ?? '').toString().trim();
    final armedAt = DateTime.tryParse(armedRaw)?.toUtc() ?? DateTime.now().toUtc();
    final rem = json['last_remaining_seconds'];
    return WatchedMachine(
      branchId: branchId,
      branchName: (json['branch_name'] ?? 'Branch').toString(),
      machineId: machineId,
      machineLabel: (json['machine_label'] ?? 'Machine').toString(),
      deviceType: (json['device_type'] ?? 'washer').toString(),
      armedAt: armedAt,
      lastRemainingSeconds: rem is num ? rem.toInt() : null,
    );
  }
}

abstract class WatchStorage {
  Future<List<WatchedMachine>> loadWatches();
  Future<void> saveWatches(List<WatchedMachine> watches);
}

class InMemoryWatchStorage implements WatchStorage {
  List<WatchedMachine> _items = const [];

  @override
  Future<List<WatchedMachine>> loadWatches() async => List.unmodifiable(_items);

  @override
  Future<void> saveWatches(List<WatchedMachine> watches) async {
    _items = List<WatchedMachine>.from(watches);
  }
}

class SharedPreferencesWatchStorage implements WatchStorage {
  static const String _storageKey = 'spinsense.active_cycle_watches.v1';

  @override
  Future<List<WatchedMachine>> loadWatches() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_storageKey);
      if (raw == null || raw.trim().isEmpty) return const [];
      final decoded = jsonDecode(raw);
      if (decoded is! List) return const [];
      return decoded
          .whereType<Map>()
          .map((item) => WatchedMachine.fromJson(Map<String, dynamic>.from(item)))
          .whereType<WatchedMachine>()
          .toList();
    } catch (_) {
      return const [];
    }
  }

  @override
  Future<void> saveWatches(List<WatchedMachine> watches) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (watches.isEmpty) {
        await prefs.remove(_storageKey);
        return;
      }
      final encoded = jsonEncode(watches.map((w) => w.toJson()).toList());
      await prefs.setString(_storageKey, encoded);
    } catch (_) {
      // Ignore storage persistence failures so active memory watch continues.
    }
  }
}

class CycleWatchCoordinator extends ChangeNotifier with WidgetsBindingObserver {
  CycleWatchCoordinator({
    required PublicApiService apiService,
    CustomerNotificationDriver? notifications,
    WatchStorage? storage,
    DateTime Function()? nowUtc,
    void Function(String branchId)? onNotificationNavigate,
    Duration fastPollInterval = const Duration(seconds: 5),
    Duration normalPollInterval = const Duration(seconds: 15),
    Duration maxWatchAge = const Duration(hours: 4),
  })  : _apiService = apiService,
        _notifications = notifications ?? FlutterCustomerNotificationDriver(),
        _storage = storage ?? SharedPreferencesWatchStorage(),
        _nowUtc = nowUtc ?? (() => DateTime.now().toUtc()),
        _onNotificationNavigate = onNotificationNavigate,
        _fastPollInterval = fastPollInterval,
        _normalPollInterval = normalPollInterval,
        _maxWatchAge = maxWatchAge;

  final PublicApiService _apiService;
  final CustomerNotificationDriver _notifications;
  final WatchStorage _storage;
  final DateTime Function() _nowUtc;
  final void Function(String branchId)? _onNotificationNavigate;
  final Duration _fastPollInterval;
  final Duration _normalPollInterval;
  final Duration _maxWatchAge;

  final Map<String, WatchedMachine> _watches = {};
  final Map<String, Timer> _branchTimers = {};
  final Set<String> _inFlightBranches = {};
  final Map<String, PublicBranchAvailabilityResponse> _latestAvailabilityByBranch = {};
  final StreamController<CycleAlertEvent> _alertStream =
      StreamController<CycleAlertEvent>.broadcast();

  bool _initialized = false;
  bool _disposed = false;
  bool _observerAttached = false;

  Stream<CycleAlertEvent> get foregroundAlerts => _alertStream.stream;
  List<WatchedMachine> get activeWatches => List.unmodifiable(_watches.values);
  bool isWatching(String machineId) => _watches.containsKey(machineId);

  PublicBranchAvailabilityResponse? latestBranchAvailability(String branchId) =>
      _latestAvailabilityByBranch[branchId];

  Future<void> initialize() async {
    if (_initialized || _disposed) return;
    _initialized = true;

    try {
      WidgetsBinding.instance.addObserver(this);
      _observerAttached = true;
    } catch (_) {
      // Unit tests without WidgetsBinding skip lifecycle observer cleanly.
    }

    await _notifications.initialize(onTap: _handleNotificationPayload);
    final launchPayload = await _notifications.getLaunchPayload();
    if (launchPayload != null) {
      _handleNotificationPayload(launchPayload);
    }

    final saved = await _storage.loadWatches();
    if (_disposed) return;

    final now = _nowUtc();
    var pruned = false;
    for (final item in saved) {
      if (now.difference(item.armedAt) <= _maxWatchAge) {
        _watches[item.machineId] = item;
      } else {
        pruned = true;
      }
    }
    if (pruned) {
      await _storage.saveWatches(_watches.values.toList());
    }

    await _syncForegroundService();
    for (final branchId in _watchedBranchIds) {
      _scheduleBranchTimer(branchId);
      unawaited(pollBranch(branchId));
    }
    if (_watches.isNotEmpty) {
      notifyListeners();
    }
  }

  void _handleNotificationPayload(String? rawPayload) {
    if (rawPayload == null || rawPayload.trim().isEmpty) return;
    try {
      final decoded = jsonDecode(rawPayload);
      if (decoded is Map && decoded['branch_id'] != null) {
        final branchId = decoded['branch_id'].toString().trim();
        if (branchId.isNotEmpty) {
          _onNotificationNavigate?.call(branchId);
        }
      }
    } catch (_) {
      // Ignore malformed payloads cleanly.
    }
  }

  Set<String> get _watchedBranchIds =>
      _watches.values.map((w) => w.branchId).toSet();

  Future<ArmWatchResult> armWatch({
    required String branchId,
    required String branchName,
    required PublicMachine machine,
  }) async {
    if (machine.availability != PublicMachineAvailabilityStatus.inUse) {
      return ArmWatchResult.notInUse;
    }

    await _notifications.initialize(onTap: _handleNotificationPayload);
    final perm = await _notifications.requestPermission();
    if (perm == NotificationPermissionState.denied) {
      return ArmWatchResult.permissionDenied;
    }

    final watch = WatchedMachine(
      branchId: branchId,
      branchName: branchName,
      machineId: machine.machineId,
      machineLabel: machine.label,
      deviceType: machine.deviceType,
      armedAt: _nowUtc(),
      lastRemainingSeconds: machine.remainingSecondsEstimate,
    );
    _watches[machine.machineId] = watch;

    await _storage.saveWatches(_watches.values.toList());
    await _syncForegroundService();
    _scheduleBranchTimer(branchId);
    notifyListeners();
    return ArmWatchResult.armed;
  }

  Future<void> cancelWatch(String machineId) async {
    final removed = _watches.remove(machineId);
    if (removed == null) return;

    if (!_watchedBranchIds.contains(removed.branchId)) {
      _branchTimers.remove(removed.branchId)?.cancel();
    }
    await _storage.saveWatches(_watches.values.toList());
    await _syncForegroundService();
    notifyListeners();
  }

  Future<bool> openNotificationSettings() =>
      _notifications.openNotificationSettings();

  Duration pollIntervalForBranch(String branchId) {
    final branchWatches =
        _watches.values.where((w) => w.branchId == branchId).toList();
    if (branchWatches.isEmpty) return _normalPollInterval;
    final needsFast = branchWatches.any(
      (w) => w.lastRemainingSeconds == null || w.lastRemainingSeconds! <= 120,
    );
    return needsFast ? _fastPollInterval : _normalPollInterval;
  }

  void _scheduleBranchTimer(String branchId) {
    _branchTimers.remove(branchId)?.cancel();
    if (_disposed || !_watchedBranchIds.contains(branchId)) return;

    final delay = pollIntervalForBranch(branchId);
    _branchTimers[branchId] = Timer(delay, () {
      if (_disposed || !_watchedBranchIds.contains(branchId)) return;
      unawaited(pollBranch(branchId));
    });
  }

  Future<void> pollBranch(String branchId) async {
    if (_disposed || !_watchedBranchIds.contains(branchId)) return;
    if (_inFlightBranches.contains(branchId)) return;

    _inFlightBranches.add(branchId);
    try {
      final response = await _apiService.fetchBranchAvailability(branchId);
      if (!_disposed) {
        await processBranchAvailability(response);
      }
    } catch (_) {
      // Transient API/network failure keeps existing watch armed until next retry.
    } finally {
      _inFlightBranches.remove(branchId);
      if (!_disposed && _watchedBranchIds.contains(branchId)) {
        _scheduleBranchTimer(branchId);
      }
    }
  }

  /// Evaluates fresh server availability against active watches (`CA-03` compliant).
  Future<void> processBranchAvailability(
    PublicBranchAvailabilityResponse response,
  ) async {
    final branchId = response.branch.branchId;
    _latestAvailabilityByBranch[branchId] = response;

    final branchWatches =
        _watches.values.where((w) => w.branchId == branchId).toList();
    if (branchWatches.isEmpty) {
      notifyListeners();
      return;
    }

    final now = _nowUtc();
    final machinesById = <String, PublicMachine>{
      for (final m in response.machines) m.machineId: m,
    };
    final machinesBySourceId = <String, PublicMachine>{
      for (final m in response.machines) m.sourceId: m,
    };

    var watchesChanged = false;
    final pendingAlerts = <CycleAlertEvent>[];

    if (response.branch.isClosedByOperator) {
      for (final watch in branchWatches) {
        _watches.remove(watch.machineId);
        watchesChanged = true;
        pendingAlerts.add(
          CycleAlertEvent(
            branchId: branchId,
            branchName: response.branch.name,
            machineId: watch.machineId,
            machineLabel: watch.machineLabel,
            kind: CycleAlertKind.interrupted,
            title: 'Cycle interrupted — ${watch.machineLabel}',
            body:
                '${watch.machineLabel} at ${response.branch.name} stopped because the branch closed.',
          ),
        );
      }
    } else {
      for (final watch in branchWatches) {
        if (now.difference(watch.armedAt) > _maxWatchAge) {
          _watches.remove(watch.machineId);
          watchesChanged = true;
          continue;
        }

        final latest = machinesById[watch.machineId] ??
            machinesBySourceId[watch.machineId];
        if (latest == null) {
          _watches.remove(watch.machineId);
          watchesChanged = true;
          continue;
        }

        switch (latest.availability) {
          case PublicMachineAvailabilityStatus.available:
            _watches.remove(watch.machineId);
            watchesChanged = true;
            pendingAlerts.add(
              CycleAlertEvent(
                branchId: branchId,
                branchName: response.branch.name,
                machineId: watch.machineId,
                machineLabel: latest.label,
                kind: CycleAlertKind.finished,
                title: 'Cycle finished — ${latest.label}',
                body:
                    '${latest.label} at ${response.branch.name} is ready for pickup.',
              ),
            );
            break;

          case PublicMachineAvailabilityStatus.outOfService:
          case PublicMachineAvailabilityStatus.maintenance:
            _watches.remove(watch.machineId);
            watchesChanged = true;
            pendingAlerts.add(
              CycleAlertEvent(
                branchId: branchId,
                branchName: response.branch.name,
                machineId: watch.machineId,
                machineLabel: latest.label,
                kind: CycleAlertKind.interrupted,
                title: 'Cycle interrupted — ${latest.label}',
                body:
                    '${latest.label} at ${response.branch.name} is ${latest.availability.displayLabel.toLowerCase()}. Check the machine.',
              ),
            );
            break;

          case PublicMachineAvailabilityStatus.inUse:
          case PublicMachineAvailabilityStatus.unknown:
            // CA-03: remain armed during countdown 0 or transient offline blips.
            if (watch.lastRemainingSeconds != latest.remainingSecondsEstimate) {
              _watches[watch.machineId] = watch.copyWith(
                lastRemainingSeconds: () => latest.remainingSecondsEstimate,
              );
              watchesChanged = true;
            }
            break;
        }
      }
    }

    if (watchesChanged) {
      if (!_watchedBranchIds.contains(branchId)) {
        _branchTimers.remove(branchId)?.cancel();
      }
      await _storage.saveWatches(_watches.values.toList());
      await _syncForegroundService();
    }

    for (final alert in pendingAlerts) {
      await _notifications.showCycleAlert(
        notificationId: machineAlertNotificationId(alert.machineId),
        title: alert.title,
        body: alert.body,
        payload: jsonEncode({
          'branch_id': alert.branchId,
          'machine_id': alert.machineId,
        }),
      );
      if (!_disposed) {
        _alertStream.add(alert);
      }
    }

    notifyListeners();
  }

  Future<void> _syncForegroundService() async {
    final count = _watches.length;
    if (count == 0) {
      await _notifications.syncForegroundWatch(
        activeCount: 0,
        title: '',
        body: '',
      );
      return;
    }

    final first = _watches.values.first;
    final title = count == 1
        ? 'Watching ${first.machineLabel}'
        : 'Watching $count active machines';
    final body = count == 1
        ? '${first.branchName} • Notifies when cycle finishes'
        : 'SpinSense will notify you as each cycle finishes';

    await _notifications.syncForegroundWatch(
      activeCount: count,
      title: title,
      body: body,
    );
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && !_disposed) {
      for (final branchId in _watchedBranchIds) {
        unawaited(pollBranch(branchId));
      }
    }
  }

  @override
  void dispose() {
    _disposed = true;
    for (final timer in _branchTimers.values) {
      timer.cancel();
    }
    _branchTimers.clear();
    if (_observerAttached) {
      try {
        WidgetsBinding.instance.removeObserver(this);
      } catch (_) {
        // Ignore teardown issues in tests.
      }
      _observerAttached = false;
    }
    unawaited(_alertStream.close());
    super.dispose();
  }
}

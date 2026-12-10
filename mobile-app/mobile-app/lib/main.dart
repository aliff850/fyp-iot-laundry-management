import 'dart:async';
import 'package:flutter/material.dart';
import 'screens/branch_detail_screen.dart';
import 'screens/discovery_screen.dart';
import 'services/cycle_watch_coordinator.dart';
import 'services/public_api_service.dart';
import 'theme/spinsense_theme.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const SpinSenseApp());
}

class SpinSenseApp extends StatefulWidget {
  const SpinSenseApp({
    super.key,
    this.apiService,
    this.watchCoordinator,
  });

  final PublicApiService? apiService;
  final CycleWatchCoordinator? watchCoordinator;

  @override
  State<SpinSenseApp> createState() => _SpinSenseAppState();
}

class _SpinSenseAppState extends State<SpinSenseApp> {
  final GlobalKey<NavigatorState> _navigatorKey = GlobalKey<NavigatorState>();
  final GlobalKey<ScaffoldMessengerState> _messengerKey =
      GlobalKey<ScaffoldMessengerState>();

  late final PublicApiService _apiService;
  late final CycleWatchCoordinator _watchCoordinator;
  late final bool _ownsCoordinator;
  StreamSubscription<CycleAlertEvent>? _alertSubscription;

  @override
  void initState() {
    super.initState();
    _apiService = widget.apiService ?? PublicApiService();
    _ownsCoordinator = widget.watchCoordinator == null;
    _watchCoordinator = widget.watchCoordinator ??
        CycleWatchCoordinator(
          apiService: _apiService,
          onNotificationNavigate: _openBranchFromNotification,
        );
    _alertSubscription =
        _watchCoordinator.foregroundAlerts.listen(_showForegroundAlert);
    unawaited(_watchCoordinator.initialize());
  }

  @override
  void dispose() {
    _alertSubscription?.cancel();
    if (_ownsCoordinator) {
      _watchCoordinator.dispose();
    }
    super.dispose();
  }

  void _openBranchFromNotification(String branchId) {
    final nav = _navigatorKey.currentState;
    if (nav == null) return;
    nav.push(
      MaterialPageRoute(
        builder: (_) => BranchDetailScreen(
          apiService: _apiService,
          branchId: branchId,
          watchCoordinator: _watchCoordinator,
        ),
      ),
    );
  }

  void _showForegroundAlert(CycleAlertEvent event) {
    final messenger = _messengerKey.currentState;
    if (messenger == null) return;
    final accentColor = event.kind == CycleAlertKind.finished
        ? SpinSenseColors.positive
        : SpinSenseColors.warning;
    messenger.showSnackBar(
      SnackBar(
        backgroundColor: SpinSenseColors.raised,
        behavior: SnackBarBehavior.floating,
        duration: const Duration(seconds: 6),
        content: Row(
          children: [
            Icon(
              event.kind == CycleAlertKind.finished
                  ? Icons.notifications_active_rounded
                  : Icons.warning_amber_rounded,
              color: accentColor,
              size: 20,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                '${event.title}: ${event.body}',
                style: const TextStyle(color: SpinSenseColors.ink),
              ),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'SpinSense',
      debugShowCheckedModeBanner: false,
      navigatorKey: _navigatorKey,
      scaffoldMessengerKey: _messengerKey,
      theme: SpinSenseTheme.darkTheme,
      home: DiscoveryScreen(
        apiService: _apiService,
        watchCoordinator: _watchCoordinator,
      ),
    );
  }
}

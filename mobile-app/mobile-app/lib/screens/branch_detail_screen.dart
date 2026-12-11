import 'dart:async';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../models/public_models.dart';
import '../services/cycle_watch_coordinator.dart';
import '../services/location_service.dart';
import '../services/public_api_service.dart';
import '../theme/spinsense_theme.dart';
import '../widgets/branch_banner_image.dart';
import '../widgets/branch_images_gallery.dart';
import '../widgets/organization_logo_badge.dart';
import '../widgets/peak_demand_hours_card.dart';
import '../widgets/public_machine_card.dart';
import '../widgets/public_machine_sheet.dart';
import '../widgets/status_badge.dart';
import '../widgets/weekly_hours_card.dart';
import 'report_problem_screen.dart';

typedef UrlLaunchHandler = Future<bool> Function(Uri uri);

/// Builds a `https://wa.me/<digits>` link from local or international phone text.
@visibleForTesting
Uri? buildWhatsAppUri(String rawPhone) {
  final trimmed = rawPhone.trim();
  if (trimmed.isEmpty) return null;
  var digits = trimmed.replaceAll(RegExp(r'\D'), '');
  if (!trimmed.startsWith('+') && digits.startsWith('00') && digits.length > 2) {
    digits = digits.substring(2);
  } else if (!trimmed.startsWith('+') && digits.startsWith('0') && digits.length > 1) {
    digits = '60${digits.substring(1)}';
  }
  if (digits.length < 6) return null;
  return Uri.parse('https://wa.me/$digits');
}

class BranchDetailScreen extends StatefulWidget {
  const BranchDetailScreen({
    super.key,
    required this.apiService,
    required this.branchId,
    this.initialSummary,
    this.distanceKm,
    this.launchExternalUrl,
    this.watchCoordinator,
    this.pollInterval = const Duration(seconds: 8),
  });

  final PublicApiService apiService;
  final String branchId;
  final PublicBranchSummary? initialSummary;
  final double? distanceKm;
  final UrlLaunchHandler? launchExternalUrl;
  final CycleWatchCoordinator? watchCoordinator;
  final Duration? pollInterval;

  @override
  State<BranchDetailScreen> createState() => _BranchDetailScreenState();
}

class _BranchDetailScreenState extends State<BranchDetailScreen>
    with WidgetsBindingObserver {
  final ValueNotifier<PublicBranchAvailabilityResponse?> _liveDataNotifier =
      ValueNotifier<PublicBranchAvailabilityResponse?>(null);

  PublicBranchAvailabilityResponse? _data;
  bool _isLoading = true;
  bool _isRefreshingSilently = false;
  bool _isForeground = true;
  bool _watchUpdatedDuringTick = false;
  Timer? _pollTimer;
  String? _errorMessage;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    widget.watchCoordinator?.addListener(_handleWatchCoordinatorChanged);
    _load();
    _startPolling();
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    widget.watchCoordinator?.removeListener(_handleWatchCoordinatorChanged);
    _liveDataNotifier.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final nextForeground = state == AppLifecycleState.resumed;
    if (_isForeground == nextForeground) return;
    _isForeground = nextForeground;
    if (_isForeground) {
      unawaited(_silentRefresh());
    }
  }

  void _startPolling() {
    final interval = widget.pollInterval;
    if (interval == null || interval <= Duration.zero) return;
    _pollTimer = Timer.periodic(interval, (_) {
      unawaited(_silentRefresh());
    });
  }

  void _handleWatchCoordinatorChanged() {
    if (!mounted) return;
    final polled =
        widget.watchCoordinator?.latestBranchAvailability(widget.branchId);
    if (polled != null && !_isLoading) {
      _watchUpdatedDuringTick = true;
      _liveDataNotifier.value = polled;
      setState(() {
        _data = polled;
      });
    }
  }

  Future<void> _load() async {
    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });
    try {
      final result = await widget.apiService.fetchBranchAvailability(widget.branchId);
      if (!mounted) return;
      _watchUpdatedDuringTick = false;
      _liveDataNotifier.value = result;
      setState(() {
        _data = result;
        _isLoading = false;
      });
      if (widget.watchCoordinator != null) {
        unawaited(widget.watchCoordinator!.processBranchAvailability(result));
      }
    } on PublicApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _isLoading = false;
        _errorMessage = e.message;
      });
    }
  }

  Future<void> _silentRefresh() async {
    if (!mounted || !_isForeground || _isLoading || _isRefreshingSilently) {
      return;
    }
    if (!TickerMode.valuesOf(context).enabled) return;

    if (_watchUpdatedDuringTick) {
      // Skip redundant fetch if CycleWatchCoordinator just refreshed this branch.
      _watchUpdatedDuringTick = false;
      return;
    }

    _isRefreshingSilently = true;
    try {
      final result = await widget.apiService.fetchBranchAvailability(widget.branchId);
      if (!mounted) return;
      _liveDataNotifier.value = result;
      setState(() {
        _data = result;
        _errorMessage = null;
      });
      if (widget.watchCoordinator != null) {
        unawaited(widget.watchCoordinator!.processBranchAvailability(result));
      }
    } on PublicApiException {
      // Preserve last known state silently during transient background refresh errors.
    } finally {
      _isRefreshingSilently = false;
    }
  }

  Future<void> _launchUri(Uri uri, String failureText) async {
    final handler = widget.launchExternalUrl;
    var launched = false;
    try {
      if (handler != null) {
        launched = await handler(uri);
      } else {
        launched = await launchUrl(uri, mode: LaunchMode.externalApplication);
      }
    } catch (_) {
      launched = false;
    }

    if (!launched && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(failureText)),
      );
    }
  }

  Future<void> _openDirections(PublicBranchDetail branch) async {
    if (!branch.hasCoordinates) return;
    final lat = branch.latitude!;
    final lng = branch.longitude!;
    final label = Uri.encodeComponent(branch.name);
    final geoUri = Uri.parse('geo:$lat,$lng?q=$lat,$lng($label)');

    if (widget.launchExternalUrl != null) {
      await _launchUri(geoUri, 'No maps application available to open directions.');
      return;
    }

    final canGeo = await canLaunchUrl(geoUri);
    if (canGeo) {
      await _launchUri(geoUri, 'Could not open maps application.');
      return;
    }

    final webMapUri = Uri.parse(
      'https://www.openstreetmap.org/?mlat=$lat&mlon=$lng#map=17/$lat/$lng',
    );
    await _launchUri(webMapUri, 'Unable to open external directions.');
  }

  Future<void> _openWhatsApp(String phone) async {
    final waUri = buildWhatsAppUri(phone);
    if (waUri == null) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Invalid contact number for WhatsApp.')),
        );
      }
      return;
    }
    await _launchUri(waUri, 'Unable to open WhatsApp.');
  }

  void _openReportScreen(PublicBranchDetail branch, PublicMachine machine) {
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => ReportProblemScreen(
          apiService: widget.apiService,
          branchId: branch.branchId,
          branchName: branch.name,
          organizationName: branch.organizationName,
          machineId: machine.machineId,
          machineLabel: machine.label,
        ),
      ),
    );
  }

  void _inspectMachine(PublicBranchDetail branch, PublicMachine machine) {
    showPublicMachineSheet(
      context: context,
      machine: machine,
      branchId: branch.branchId,
      branchName: branch.name,
      watchCoordinator: widget.watchCoordinator,
      branchAvailabilityListenable: _liveDataNotifier,
      onReportProblem: () => _openReportScreen(branch, machine),
    );
  }

  @override
  Widget build(BuildContext context) {
    final titleText = _data?.branch.name ?? widget.initialSummary?.name ?? 'Branch';

    return Scaffold(
      appBar: AppBar(
        title: Text(titleText, overflow: TextOverflow.ellipsis),
        actions: [
          IconButton(
            onPressed: _load,
            tooltip: 'Refresh machine availability',
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: SafeArea(
        child: _buildBody(context),
      ),
    );
  }

  Widget _buildBody(BuildContext context) {
    if (_isLoading && _data == null) {
      return const Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            CircularProgressIndicator(color: SpinSenseColors.accent),
            SizedBox(height: 14),
            Text(
              'Loading branch availability...',
              style: TextStyle(color: SpinSenseColors.muted),
            ),
          ],
        ),
      );
    }

    if (_errorMessage != null && _data == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Card(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Icon(
                    Icons.error_outline_rounded,
                    color: SpinSenseColors.negative,
                    size: 32,
                  ),
                  const SizedBox(height: 12),
                  Text(
                    _errorMessage!,
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: SpinSenseColors.ink),
                  ),
                  const SizedBox(height: 16),
                  ElevatedButton(
                    onPressed: _load,
                    child: const Text('Retry'),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    final payload = _data!;
    final branch = payload.branch;
    final washers = payload.washers;
    final dryers = payload.dryers;
    final combined = payload.washerDryers;

    return RefreshIndicator(
      onRefresh: _load,
      color: SpinSenseColors.accent,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_errorMessage != null) ...[
            Card(
              color: SpinSenseColors.raised,
              shape: RoundedRectangleBorder(
                borderRadius: SpinSenseRadii.cardBorder,
                side: const BorderSide(color: SpinSenseColors.negative),
              ),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Row(
                  children: [
                    const Icon(
                      Icons.warning_amber_rounded,
                      color: SpinSenseColors.negative,
                      size: 20,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        'Refresh failed: $_errorMessage Showing previously loaded status.',
                        style: const TextStyle(fontSize: 13),
                      ),
                    ),
                    TextButton(onPressed: _load, child: const Text('Retry')),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 14),
          ],
          if (branch.isClosedByOperator) ...[
            Card(
              color: SpinSenseColors.raised,
              shape: RoundedRectangleBorder(
                borderRadius: SpinSenseRadii.cardBorder,
                side: const BorderSide(color: SpinSenseColors.negative),
              ),
              child: const Padding(
                padding: EdgeInsets.all(14),
                child: Row(
                  children: [
                    Icon(
                      Icons.block_outlined,
                      color: SpinSenseColors.negative,
                      size: 22,
                    ),
                    SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        'Temporarily closed by operator. Machines are marked unavailable regardless of prior status.',
                        style: TextStyle(color: SpinSenseColors.ink, fontSize: 13),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 14),
          ],
          _BranchIdentityCard(
            branch: branch,
            fallbackCoverImageUrl: widget.initialSummary?.coverImageUrl,
            distanceKm: widget.distanceKm,
            onBannerTap: branch.images.isNotEmpty
                ? () => showBranchImagesViewer(
                      context: context,
                      branchName: branch.name,
                      images: branch.images,
                    )
                : null,
            onDirections: branch.hasCoordinates ? () => _openDirections(branch) : null,
            onWhatsApp: branch.contactPhone != null &&
                    buildWhatsAppUri(branch.contactPhone!) != null
                ? () => _openWhatsApp(branch.contactPhone!)
                : null,
          ),
          const SizedBox(height: 14),
          WeeklyHoursCard(
            hoursStatus: branch.hoursStatus,
            timezone: branch.timezone,
            openingHoursText: branch.openingHours,
            weeklyHours: branch.weeklyHours,
          ),
          const SizedBox(height: 14),
          PeakDemandHoursCard(
            peakHours: payload.peakHours,
          ),
          const SizedBox(height: 14),
          BranchImagesGallery(
            branchName: branch.name,
            images: branch.images,
          ),
          const SizedBox(height: 20),
          if (payload.machines.isEmpty)
            const Card(
              child: Padding(
                padding: EdgeInsets.all(20),
                child: Text(
                  'No public machines are published at this branch yet.',
                  style: TextStyle(color: SpinSenseColors.muted),
                ),
              ),
            )
          else ...[
            if (washers.isNotEmpty) ...[
              _MachineCategorySection(
                title: 'Washers',
                availableCount: payload.summary.washersAvailable,
                totalCount: payload.summary.washersTotal,
                machines: washers,
                isWatching: (m) =>
                    widget.watchCoordinator?.isWatching(m.machineId) ?? false,
                onInspect: (m) => _inspectMachine(branch, m),
              ),
              const SizedBox(height: 20),
            ],
            if (dryers.isNotEmpty) ...[
              _MachineCategorySection(
                title: 'Dryers',
                availableCount: payload.summary.dryersAvailable,
                totalCount: payload.summary.dryersTotal,
                machines: dryers,
                isWatching: (m) =>
                    widget.watchCoordinator?.isWatching(m.machineId) ?? false,
                onInspect: (m) => _inspectMachine(branch, m),
              ),
              const SizedBox(height: 20),
            ],
            if (combined.isNotEmpty) ...[
              _MachineCategorySection(
                title: 'Washer/Dryers',
                availableCount: payload.summary.washerDryersAvailable,
                totalCount: payload.summary.washerDryersTotal,
                machines: combined,
                isWatching: (m) =>
                    widget.watchCoordinator?.isWatching(m.machineId) ?? false,
                onInspect: (m) => _inspectMachine(branch, m),
              ),
              const SizedBox(height: 20),
            ],
          ],
        ],
      ),
    );
  }
}

class _BranchIdentityCard extends StatelessWidget {
  const _BranchIdentityCard({
    required this.branch,
    this.fallbackCoverImageUrl,
    this.distanceKm,
    this.onBannerTap,
    this.onDirections,
    this.onWhatsApp,
  });

  final PublicBranchDetail branch;
  final String? fallbackCoverImageUrl;
  final double? distanceKm;
  final VoidCallback? onBannerTap;
  final VoidCallback? onDirections;
  final VoidCallback? onWhatsApp;

  @override
  Widget build(BuildContext context) {
    final fullAddress = branch.fullAddressDisplay;
    final bannerUrl = branch.coverImage?.imageUrl ?? fallbackCoverImageUrl;

    return Card(
      clipBehavior: Clip.antiAlias,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (bannerUrl != null && bannerUrl.trim().isNotEmpty)
            BranchBannerImage(
              imageUrl: bannerUrl,
              height: 176,
              semanticLabel: '${branch.name} header photo',
              onTap: onBannerTap,
            ),
          Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                OrganizationLogoBadge(
                  organizationName: branch.organizationName,
                  logoUrl: branch.organizationLogoUrl,
                  size: 48,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        branch.name,
                        style: Theme.of(context).textTheme.titleLarge,
                      ),
                      const SizedBox(height: 2),
                      Text(
                        branch.organizationName,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                              color: SpinSenseColors.muted,
                            ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            if (fullAddress.isNotEmpty) ...[
              const SizedBox(height: 12),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Icon(
                    Icons.place_outlined,
                    size: 16,
                    color: SpinSenseColors.muted,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      fullAddress,
                      style: const TextStyle(
                        color: SpinSenseColors.muted,
                        fontSize: 13,
                      ),
                    ),
                  ),
                ],
              ),
            ],
            if (distanceKm != null) ...[
              const SizedBox(height: 10),
              StatusBadge(
                label: '${formatDistanceKm(distanceKm!)} away',
                icon: Icons.near_me_outlined,
                foreground: SpinSenseColors.ink,
                background: SpinSenseColors.navy,
                border: SpinSenseColors.control,
              ),
            ],
            const SizedBox(height: 14),
            _HeaderActionButtons(
              onDirections: onDirections,
              onWhatsApp: onWhatsApp,
              phoneLabel: branch.contactPhone,
            ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _HeaderActionButtons extends StatelessWidget {
  const _HeaderActionButtons({
    required this.onDirections,
    required this.onWhatsApp,
    required this.phoneLabel,
  });

  final VoidCallback? onDirections;
  final VoidCallback? onWhatsApp;
  final String? phoneLabel;

  @override
  Widget build(BuildContext context) {
    final directionsButton = ElevatedButton.icon(
      style: ElevatedButton.styleFrom(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      ),
      onPressed: onDirections,
      icon: const Icon(Icons.directions_outlined, size: 18),
      label: Text(
        onDirections != null ? 'Directions' : 'Coordinates unavailable',
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
    );

    if (onWhatsApp == null || phoneLabel == null || phoneLabel!.trim().isEmpty) {
      return SizedBox(width: double.infinity, child: directionsButton);
    }

    final whatsAppButton = OutlinedButton.icon(
      style: OutlinedButton.styleFrom(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      ),
      onPressed: onWhatsApp,
      icon: const Icon(Icons.chat_outlined, size: 18),
      label: Text(
        phoneLabel!,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
    );

    return LayoutBuilder(
      builder: (context, constraints) {
        if (constraints.maxWidth >= 300) {
          return SizedBox(
            width: double.infinity,
            child: Row(
              children: [
                Expanded(child: directionsButton),
                const SizedBox(width: 10),
                Expanded(child: whatsAppButton),
              ],
            ),
          );
        }
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            directionsButton,
            const SizedBox(height: 10),
            whatsAppButton,
          ],
        );
      },
    );
  }
}

class _MachineCategorySection extends StatelessWidget {
  const _MachineCategorySection({
    required this.title,
    required this.availableCount,
    required this.totalCount,
    required this.machines,
    required this.isWatching,
    required this.onInspect,
  });

  final String title;
  final int availableCount;
  final int totalCount;
  final List<PublicMachine> machines;
  final bool Function(PublicMachine) isWatching;
  final ValueChanged<PublicMachine> onInspect;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: double.infinity,
          child: Wrap(
            spacing: 8,
            runSpacing: 4,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(
                title,
                style: Theme.of(context).textTheme.titleMedium,
              ),
              Text(
                '$availableCount of $totalCount available',
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: availableCount > 0
                      ? SpinSenseColors.positive
                      : SpinSenseColors.muted,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),
        LayoutBuilder(
          builder: (context, constraints) {
            final cols = constraints.maxWidth >= 960
                ? 3
                : (constraints.maxWidth >= 600 ? 2 : 1);
            if (cols == 1) {
              return Column(
                children: [
                  for (var i = 0; i < machines.length; i++) ...[
                    if (i > 0) const SizedBox(height: 10),
                    PublicMachineCard(
                      machine: machines[i],
                      isWatching: isWatching(machines[i]),
                      onInspect: () => onInspect(machines[i]),
                    ),
                  ],
                ],
              );
            }

            final itemWidth =
                (constraints.maxWidth - (12 * (cols - 1))) / cols;
            return Wrap(
              spacing: 12,
              runSpacing: 12,
              children: machines
                  .map(
                    (m) => SizedBox(
                      width: itemWidth,
                      child: PublicMachineCard(
                        machine: m,
                        isWatching: isWatching(m),
                        onInspect: () => onInspect(m),
                      ),
                    ),
                  )
                  .toList(),
            );
          },
        ),
      ],
    );
  }
}

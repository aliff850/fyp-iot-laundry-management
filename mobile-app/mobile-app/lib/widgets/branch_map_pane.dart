import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';
import '../config/app_config.dart';
import '../models/public_models.dart';
import '../services/location_service.dart';
import '../theme/spinsense_theme.dart';
import 'branch_banner_image.dart';
import 'organization_logo_badge.dart';
import 'status_badge.dart';

/// Selects the camera bounding points for the user's location and closest branches.
///
/// Frames the customer's coordinates together with up to 3 closest branches
/// inside a bounded local neighborhood (`min(25 km, max(closest * 2.5, 5 km))`)
/// so distant outlier branches do not pull the zoom out across regions. When
/// even the closest branch is over 100 km away (e.g. remote testing), falls
/// back to the closest local cluster instead of zooming out globally.
@visibleForTesting
List<LatLng> buildNearMeCameraPoints(
  List<PublicBranchSummary> mappable,
  CustomerCoordinates customer,
) {
  final userPoint = LatLng(customer.latitude, customer.longitude);
  final validBranches = mappable.where((b) => b.hasCoordinates).toList();
  if (validBranches.isEmpty) return [userPoint];

  final ranked = validBranches
      .map(
        (b) => (
          branch: b,
          km: haversineDistanceKm(
            customer.latitude,
            customer.longitude,
            b.latitude!,
            b.longitude!,
          ),
        ),
      )
      .toList()
    ..sort((a, b) => a.km.compareTo(b.km));

  final closestKm = ranked.first.km;
  if (closestKm > 100.0) {
    final anchor = ranked.first.branch;
    return ranked
        .where(
          (entry) =>
              haversineDistanceKm(
                anchor.latitude!,
                anchor.longitude!,
                entry.branch.latitude!,
                entry.branch.longitude!,
              ) <=
              25.0,
        )
        .take(3)
        .map((e) => LatLng(e.branch.latitude!, e.branch.longitude!))
        .toList();
  }

  final maxClusterKm = math.min(25.0, math.max(closestKm * 2.5, 5.0));
  final nearby = <LatLng>[];
  for (final entry in ranked) {
    if (nearby.isEmpty || (entry.km <= maxClusterKm && nearby.length < 3)) {
      nearby.add(LatLng(entry.branch.latitude!, entry.branch.longitude!));
    } else {
      break;
    }
  }
  return [userPoint, ...nearby];
}

class BranchMapPane extends StatefulWidget {
  const BranchMapPane({
    super.key,
    required this.branches,
    required this.onSelectBranch,
    required this.onOpenBranch,
    this.selectedBranchId,
    this.customerCoordinates,
    this.nearMeFocusEpoch = 0,
    this.fitAllEpoch = 0,
    this.mapController,
    this.tileProvider,
    this.onSwitchToList,
    this.hasActiveFilters = false,
    this.onClearFilters,
    this.isLoading = false,
    this.onClearSelection,
  });

  final List<PublicBranchSummary> branches;
  final String? selectedBranchId;
  final CustomerCoordinates? customerCoordinates;
  final int nearMeFocusEpoch;
  final int fitAllEpoch;
  final MapController? mapController;
  final TileProvider? tileProvider;
  final ValueChanged<PublicBranchSummary> onSelectBranch;
  final ValueChanged<PublicBranchSummary> onOpenBranch;
  final VoidCallback? onSwitchToList;
  final bool hasActiveFilters;
  final VoidCallback? onClearFilters;
  final bool isLoading;
  final VoidCallback? onClearSelection;

  @override
  State<BranchMapPane> createState() => _BranchMapPaneState();
}

class _BranchMapPaneState extends State<BranchMapPane> {
  static const LatLng _defaultCenter = LatLng(3.1390, 101.6869); // Klang Valley fallback
  static const int _fallbackErrorThreshold = 3;

  late final MapController _controller;
  http.Client? _ownedHttpClient;
  NetworkTileProvider? _ownedTileProvider;

  bool _tileLoadFailed = false;
  bool _loadedAnyTile = false;
  bool _usingFallback = false;
  int _primaryErrorCount = 0;
  bool _mapReady = false;
  bool _hasFittedOnce = false;
  bool _pendingNearMeFit = false;
  bool _pendingFitAll = false;

  @override
  void initState() {
    super.initState();
    _controller = widget.mapController ?? MapController();
    if (widget.tileProvider == null) {
      final client = http.Client();
      _ownedHttpClient = client;
      _ownedTileProvider = NetworkTileProvider(
        httpClient: client,
        silenceExceptions: true,
      );
    }
  }

  @override
  void didUpdateWidget(covariant BranchMapPane oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.nearMeFocusEpoch != oldWidget.nearMeFocusEpoch &&
        widget.nearMeFocusEpoch > 0 &&
        widget.customerCoordinates != null) {
      _hasFittedOnce = true;
      _pendingFitAll = false;
      if (_mapReady) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _fitNearMeCluster();
        });
      } else {
        _pendingNearMeFit = true;
      }
      return;
    }

    if (widget.fitAllEpoch != oldWidget.fitAllEpoch && widget.fitAllEpoch > 0) {
      _pendingNearMeFit = false;
      if (_mapReady && _mappableBranches.isNotEmpty) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _fitAllPins();
        });
      } else if (_mappableBranches.isNotEmpty) {
        _pendingFitAll = true;
      }
      return;
    }

    if (_mapReady && !_hasFittedOnce && _mappableBranches.isNotEmpty) {
      _hasFittedOnce = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        if (widget.customerCoordinates != null && widget.nearMeFocusEpoch > 0) {
          _fitNearMeCluster();
        } else {
          _fitAllPins();
        }
      });
    }
  }

  @override
  void dispose() {
    _ownedTileProvider?.dispose();
    _ownedHttpClient?.close();
    super.dispose();
  }

  String get _activeTileUrl =>
      _usingFallback ? AppConfig.osmFallbackTileUrlTemplate : AppConfig.osmTileUrlTemplate;

  bool get _hasDistinctFallback {
    final fallback = AppConfig.osmFallbackTileUrlTemplate.trim();
    return fallback.isNotEmpty && fallback != AppConfig.osmTileUrlTemplate.trim();
  }

  bool get _isCartoAttribution => _activeTileUrl.contains('cartocdn.com');

  List<PublicBranchSummary> get _mappableBranches =>
      widget.branches.where((b) => b.hasCoordinates).toList();

  PublicBranchSummary? get _selectedBranch {
    if (widget.selectedBranchId == null) return null;
    for (final branch in _mappableBranches) {
      if (branch.branchId == widget.selectedBranchId) {
        return branch;
      }
    }
    return null;
  }

  List<LatLng> _collectFitPoints(List<PublicBranchSummary> mappable) {
    final points = mappable
        .map((b) => LatLng(b.latitude!, b.longitude!))
        .toList();
    if (widget.customerCoordinates != null) {
      points.add(
        LatLng(
          widget.customerCoordinates!.latitude,
          widget.customerCoordinates!.longitude,
        ),
      );
    }
    return points;
  }

  bool _hasDistinctBounds(List<LatLng> points) {
    if (points.length < 2) return false;
    final first = points.first;
    return points.any(
      (p) =>
          (p.latitude - first.latitude).abs() > 1e-6 ||
          (p.longitude - first.longitude).abs() > 1e-6,
    );
  }

  void _fitAllPins() {
    final points = _collectFitPoints(_mappableBranches);
    if (points.isEmpty) return;

    if (!_hasDistinctBounds(points)) {
      _controller.move(points.first, 14);
      return;
    }

    _controller.fitCamera(
      CameraFit.coordinates(
        coordinates: points,
        padding: const EdgeInsets.fromLTRB(48, 64, 48, 120),
        maxZoom: 15,
      ),
    );
  }

  void _fitNearMeCluster() {
    final customer = widget.customerCoordinates;
    if (customer == null) {
      _fitAllPins();
      return;
    }
    final points = buildNearMeCameraPoints(_mappableBranches, customer);
    if (points.isEmpty) return;

    if (!_hasDistinctBounds(points)) {
      _controller.move(points.first, 15);
      return;
    }

    _controller.fitCamera(
      CameraFit.coordinates(
        coordinates: points,
        padding: const EdgeInsets.fromLTRB(48, 76, 48, 96),
        maxZoom: 15,
      ),
    );
  }

  void _markTileLoaded() {
    if (_loadedAnyTile) return;
    _loadedAnyTile = true;
  }

  void _markTileError() {
    if (_tileLoadFailed || !mounted) return;
    if (!_loadedAnyTile && !_usingFallback && _hasDistinctFallback) {
      _primaryErrorCount += 1;
      if (_primaryErrorCount < _fallbackErrorThreshold) {
        return;
      }
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && !_loadedAnyTile && !_usingFallback) {
          setState(() {
            _usingFallback = true;
          });
        }
      });
      return;
    }

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && !_tileLoadFailed) {
        setState(() => _tileLoadFailed = true);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    if (widget.isLoading && widget.branches.isEmpty) {
      return Container(
        color: SpinSenseColors.canvas,
        alignment: Alignment.center,
        child: const Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            CircularProgressIndicator(color: SpinSenseColors.accent),
            SizedBox(height: 12),
            Text(
              'Loading map...',
              style: TextStyle(color: SpinSenseColors.muted, fontSize: 13),
            ),
          ],
        ),
      );
    }

    final mappable = _mappableBranches;
    final selected = _selectedBranch;
    final isNearMeInitial =
        widget.customerCoordinates != null && widget.nearMeFocusEpoch > 0;
    final fitPoints = isNearMeInitial
        ? buildNearMeCameraPoints(mappable, widget.customerCoordinates!)
        : _collectFitPoints(mappable);
    final useDistinctBounds = _hasDistinctBounds(fitPoints);
    final initialCenter = fitPoints.isNotEmpty ? fitPoints.first : _defaultCenter;
    final initialCameraFit = useDistinctBounds
        ? CameraFit.coordinates(
            coordinates: fitPoints,
            padding: isNearMeInitial
                ? const EdgeInsets.fromLTRB(48, 76, 48, 96)
                : const EdgeInsets.fromLTRB(48, 64, 48, 120),
            maxZoom: 15,
          )
        : null;
    final activeUrl = _activeTileUrl;
    final activeSubdomains = activeUrl.contains('{s}')
        ? const ['a', 'b', 'c', 'd']
        : const <String>[];
    final effectiveTileProvider = widget.tileProvider ?? _ownedTileProvider;

    final markers = <Marker>[
      if (widget.customerCoordinates != null)
        Marker(
          point: LatLng(
            widget.customerCoordinates!.latitude,
            widget.customerCoordinates!.longitude,
          ),
          width: 24,
          height: 24,
          child: Semantics(
            label: 'Your current location',
            child: Container(
              decoration: BoxDecoration(
                color: SpinSenseColors.positive,
                shape: BoxShape.circle,
                border: Border.all(color: SpinSenseColors.surface, width: 3),
              ),
            ),
          ),
        ),
      ...mappable.map((branch) {
        final isSelected = branch.branchId == widget.selectedBranchId;
        return Marker(
          point: LatLng(branch.latitude!, branch.longitude!),
          width: 48,
          height: 48,
          child: Semantics(
            button: true,
            label: '${branch.organizationName} ${branch.name} marker',
            child: InkWell(
              onTap: () {
                if (isSelected) {
                  widget.onClearSelection?.call();
                } else {
                  widget.onSelectBranch(branch);
                }
              },
              borderRadius: SpinSenseRadii.cardBorder,
              child: Center(
                child: OrganizationLogoBadge(
                  organizationName: branch.organizationName,
                  logoUrl: branch.organizationLogoUrl,
                  size: isSelected ? 42 : 36,
                  highlighted: isSelected,
                ),
              ),
            ),
          ),
        );
      }),
    ];

    return Container(
      color: SpinSenseColors.surface,
      child: Stack(
        children: [
          FlutterMap(
            mapController: _controller,
            options: MapOptions(
              initialCenter: initialCenter,
              initialZoom: isNearMeInitial
                  ? 15
                  : (fitPoints.length == 1 ? 14 : 11),
              initialCameraFit: initialCameraFit,
              backgroundColor: SpinSenseColors.canvas,
              interactionOptions: const InteractionOptions(
                flags: InteractiveFlag.all & ~InteractiveFlag.rotate,
              ),
              onTap: (_, _) {
                if (widget.selectedBranchId != null) {
                  widget.onClearSelection?.call();
                }
              },
              onMapReady: () {
                _mapReady = true;
                if (!_hasFittedOnce &&
                    (mappable.isNotEmpty ||
                        widget.customerCoordinates != null)) {
                  _hasFittedOnce = true;
                }
                if (_pendingNearMeFit) {
                  _pendingNearMeFit = false;
                  WidgetsBinding.instance.addPostFrameCallback((_) {
                    if (mounted) _fitNearMeCluster();
                  });
                } else if (_pendingFitAll) {
                  _pendingFitAll = false;
                  WidgetsBinding.instance.addPostFrameCallback((_) {
                    if (mounted) _fitAllPins();
                  });
                }
              },
            ),
            children: [
              TileLayer(
                key: ValueKey<String>(activeUrl),
                urlTemplate: activeUrl,
                subdomains: activeSubdomains,
                maxZoom: 19,
                maxNativeZoom: 19,
                panBuffer: 0,
                keepBuffer: 2,
                retinaMode: false,
                tileDisplay: const TileDisplay.fadeIn(
                  duration: Duration(milliseconds: 120),
                ),
                userAgentPackageName: AppConfig.osmTileUserAgentPackageName,
                tileProvider: effectiveTileProvider,
                tileBuilder: (context, tileWidget, tile) {
                  if (!_loadedAnyTile &&
                      !tile.loadError &&
                      tile.loadFinishedAt != null) {
                    _markTileLoaded();
                  }
                  return tileWidget;
                },
                errorTileCallback: (_, _, _) => _markTileError(),
              ),
              MarkerLayer(markers: markers),
            ],
          ),
          Positioned(
            left: 8,
            right: 8,
            bottom: 8,
            child: SafeArea(
              top: false,
              child: Align(
                alignment: Alignment.bottomRight,
                child: Material(
                  color: SpinSenseColors.surface.withValues(alpha: 0.92),
                  borderRadius: BorderRadius.circular(4),
                  child: InkWell(
                    onTap: () {
                      launchUrl(
                        Uri.parse('https://www.openstreetmap.org/copyright'),
                        mode: LaunchMode.externalApplication,
                      );
                    },
                    borderRadius: BorderRadius.circular(4),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                      child: Text(
                        _isCartoAttribution
                            ? '© OpenStreetMap contributors · © CARTO'
                            : '© OpenStreetMap contributors',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 11,
                          color: SpinSenseColors.muted,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
          if (mappable.isNotEmpty || widget.customerCoordinates != null)
            Positioned(
              top: 12,
              right: 12,
              child: SafeArea(
                bottom: false,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    if (mappable.isNotEmpty)
                      Tooltip(
                        message: 'Fit all branches on map',
                        child: ElevatedButton.icon(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: SpinSenseColors.navy,
                            foregroundColor: SpinSenseColors.ink,
                            side: const BorderSide(color: SpinSenseColors.control),
                            padding: const EdgeInsets.symmetric(horizontal: 12),
                          ),
                          onPressed: _fitAllPins,
                          icon: const Icon(Icons.fit_screen_outlined, size: 18),
                          label: const Text('Fit pins'),
                        ),
                      ),
                    if (widget.customerCoordinates != null) ...[
                      if (mappable.isNotEmpty) const SizedBox(height: 8),
                      Tooltip(
                        message: 'Zoom to nearest branches',
                        child: ElevatedButton(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: SpinSenseColors.navy,
                            foregroundColor: SpinSenseColors.positive,
                            side: const BorderSide(color: SpinSenseColors.control),
                            minimumSize: const Size(44, 44),
                            fixedSize: const Size(44, 44),
                            padding: EdgeInsets.zero,
                            shape: const CircleBorder(),
                          ),
                          onPressed: _fitNearMeCluster,
                          child: const Icon(Icons.my_location_rounded, size: 20),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          if (_tileLoadFailed)
            Positioned(
              top: 12,
              left: 12,
              right: (mappable.isNotEmpty || widget.customerCoordinates != null)
                  ? 124
                  : 12,
              child: SafeArea(
                bottom: false,
                child: Card(
                  color: SpinSenseColors.raised,
                  shape: RoundedRectangleBorder(
                    borderRadius: SpinSenseRadii.cardBorder,
                    side: const BorderSide(color: SpinSenseColors.warning),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'Map tiles failed to load. You can still browse all branches from the list.',
                          style: TextStyle(
                            color: SpinSenseColors.ink,
                            fontSize: 12,
                          ),
                        ),
                        if (widget.onSwitchToList != null) ...[
                          const SizedBox(height: 8),
                          OutlinedButton(
                            onPressed: widget.onSwitchToList,
                            child: const Text('View list'),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ),
          if (widget.branches.isEmpty)
            Positioned(
              top: 12,
              left: 12,
              right: 12,
              child: SafeArea(
                bottom: false,
                child: Card(
                  color: SpinSenseColors.raised,
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Row(
                      children: [
                        const Icon(
                          Icons.store_mall_directory_outlined,
                          size: 18,
                          color: SpinSenseColors.muted,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            widget.hasActiveFilters
                                ? 'No branches match the current search or filters.'
                                : 'No laundromat branches are published right now.',
                            style: const TextStyle(
                              color: SpinSenseColors.ink,
                              fontSize: 12,
                            ),
                          ),
                        ),
                        if (widget.hasActiveFilters && widget.onClearFilters != null)
                          TextButton(
                            onPressed: widget.onClearFilters,
                            child: const Text('Clear filters'),
                          )
                        else if (widget.onSwitchToList != null)
                          TextButton(
                            onPressed: widget.onSwitchToList,
                            child: const Text('View list'),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            )
          else if (mappable.isEmpty)
            Positioned(
              top: 12,
              left: 12,
              right: 12,
              child: SafeArea(
                bottom: false,
                child: Card(
                  color: SpinSenseColors.raised,
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Row(
                      children: [
                        const Icon(
                          Icons.location_off_outlined,
                          size: 18,
                          color: SpinSenseColors.muted,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            'None of the ${widget.branches.length} loaded branches have map coordinates yet.',
                            style: const TextStyle(
                              color: SpinSenseColors.muted,
                              fontSize: 12,
                            ),
                          ),
                        ),
                        if (widget.onSwitchToList != null) ...[
                          const SizedBox(width: 8),
                          TextButton(
                            onPressed: widget.onSwitchToList,
                            child: const Text('List'),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ),
          if (selected != null)
            Positioned(
              left: 12,
              right: 12,
              bottom: 36,
              child: SafeArea(
                top: false,
                child: Card(
                  clipBehavior: Clip.antiAlias,
                  color: SpinSenseColors.surface,
                  shape: RoundedRectangleBorder(
                    borderRadius: SpinSenseRadii.cardBorder,
                    side: const BorderSide(color: SpinSenseColors.accent, width: 1.5),
                  ),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (selected.hasCoverImage)
                        BranchBannerImage(
                          imageUrl: selected.coverImageUrl!,
                          height: 96,
                          semanticLabel: '${selected.name} photo',
                        ),
                      Padding(
                        padding: const EdgeInsets.all(12),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                OrganizationLogoBadge(
                                  organizationName: selected.organizationName,
                                  logoUrl: selected.organizationLogoUrl,
                                  size: 36,
                                  highlighted: true,
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        selected.name,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: Theme.of(context).textTheme.titleMedium,
                                      ),
                                      Text(
                                        selected.organizationName,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: Theme.of(context).textTheme.bodySmall,
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(width: 8),
                                ElevatedButton(
                                  onPressed: () => widget.onOpenBranch(selected),
                                  child: const Text('View branch'),
                                ),
                              ],
                            ),
                            const SizedBox(height: 8),
                            Wrap(
                              spacing: 8,
                              runSpacing: 6,
                              children: [
                                StatusBadge.fromHoursStatus(selected.hoursStatus),
                                StatusBadge(
                                  label:
                                      '${selected.availability.totalAvailable}/${selected.availability.totalMachines} free',
                                  icon: Icons.local_laundry_service_outlined,
                                  foreground: selected.availability.totalAvailable > 0
                                      ? SpinSenseColors.positive
                                      : SpinSenseColors.muted,
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import '../models/public_models.dart';
import '../services/cycle_watch_coordinator.dart';
import '../theme/spinsense_theme.dart';
import 'status_badge.dart';

Future<void> showPublicMachineSheet({
  required BuildContext context,
  required PublicMachine machine,
  required VoidCallback onReportProblem,
  String? branchId,
  String? branchName,
  CycleWatchCoordinator? watchCoordinator,
  ValueListenable<PublicBranchAvailabilityResponse?>? branchAvailabilityListenable,
  @visibleForTesting bool? isWebOverride,
}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (ctx) => PublicMachineSheetBody(
      machine: machine,
      branchId: branchId,
      branchName: branchName,
      watchCoordinator: watchCoordinator,
      branchAvailabilityListenable: branchAvailabilityListenable,
      isWebOverride: isWebOverride,
      onReportProblem: () {
        Navigator.of(ctx).pop();
        onReportProblem();
      },
    ),
  );
}

class PublicMachineSheetBody extends StatelessWidget {
  const PublicMachineSheetBody({
    super.key,
    required this.machine,
    required this.onReportProblem,
    this.branchId,
    this.branchName,
    this.watchCoordinator,
    this.branchAvailabilityListenable,
    this.isWebOverride,
  });

  final PublicMachine machine;
  final VoidCallback onReportProblem;
  final String? branchId;
  final String? branchName;
  final CycleWatchCoordinator? watchCoordinator;
  final ValueListenable<PublicBranchAvailabilityResponse?>?
      branchAvailabilityListenable;
  @visibleForTesting
  final bool? isWebOverride;

  String _deviceCategoryLabelFor(PublicMachine m) {
    switch (m.deviceType) {
      case 'dryer':
        return 'Dryer';
      case 'washer_dryer':
        return 'Combined Washer/Dryer';
      default:
        return 'Washer';
    }
  }

  PublicMachine _resolveLiveMachine() {
    final fromNotifier = branchAvailabilityListenable?.value;
    if (fromNotifier != null) {
      for (final m in fromNotifier.machines) {
        if (m.machineId == machine.machineId || m.sourceId == machine.sourceId) {
          return m;
        }
      }
    }
    if (watchCoordinator != null && branchId != null) {
      final fromWatch = watchCoordinator!.latestBranchAvailability(branchId!);
      if (fromWatch != null) {
        for (final m in fromWatch.machines) {
          if (m.machineId == machine.machineId ||
              m.sourceId == machine.sourceId) {
            return m;
          }
        }
      }
    }
    return machine;
  }

  @override
  Widget build(BuildContext context) {
    final List<Listenable> listenables = [
      ?branchAvailabilityListenable,
      ?watchCoordinator,
    ];
    if (listenables.isEmpty) {
      return _buildSheetContent(context, machine);
    }
    return ListenableBuilder(
      listenable: Listenable.merge(listenables),
      builder: (context, _) {
        final liveMachine = _resolveLiveMachine();
        return _buildSheetContent(context, liveMachine);
      },
    );
  }

  Widget _buildSheetContent(BuildContext context, PublicMachine liveMachine) {
    final countdown = liveMachine.formattedCountdownEstimate;
    final reasonLabel = liveMachine.availabilityReasonLabel;

    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      liveMachine.label,
                      style: Theme.of(context).textTheme.titleLarge,
                    ),
                    const SizedBox(height: 4),
                    Text(
                      _deviceCategoryLabelFor(liveMachine),
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                            color: SpinSenseColors.muted,
                          ),
                    ),
                  ],
                ),
              ),
              IconButton(
                onPressed: () => Navigator.of(context).pop(),
                tooltip: 'Close machine details',
                icon: const Icon(Icons.close_rounded),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              StatusBadge.fromMachineStatus(liveMachine.availability),
              if (liveMachine.deviceType == 'washer_dryer')
                const StatusBadge(
                  label: 'Single combined unit (Wash + Dry)',
                  icon: Icons.sync_alt_rounded,
                  foreground: SpinSenseColors.ink,
                ),
            ],
          ),
          if (countdown != null) ...[
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: SpinSenseColors.raised,
                borderRadius: SpinSenseRadii.cardBorder,
                border: Border.all(color: SpinSenseColors.warning),
              ),
              child: Text(
                countdown,
                style: const TextStyle(
                  color: SpinSenseColors.ink,
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
          if (reasonLabel != null) ...[
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: SpinSenseColors.raised,
                borderRadius: SpinSenseRadii.cardBorder,
                border: const Border.fromBorderSide(
                  BorderSide(color: SpinSenseColors.control),
                ),
              ),
              child: Text(
                reasonLabel,
                style: const TextStyle(color: SpinSenseColors.muted, fontSize: 13),
              ),
            ),
          ],
          const SizedBox(height: 16),
          const Divider(),
          const SizedBox(height: 12),
          _DetailRow(
            label: 'Capacity',
            value: liveMachine.capacityKg != null
                ? '${liveMachine.capacityKg!.toStringAsFixed(liveMachine.capacityKg! % 1 == 0 ? 0 : 1)} kg'
                : 'Unspecified',
          ),
          const SizedBox(height: 8),
          _DetailRow(
            label: 'Price',
            value: liveMachine.formattedHeadlinePrice ?? 'Price unavailable',
          ),
          if (liveMachine.programs.isNotEmpty) ...[
            const SizedBox(height: 16),
            Text(
              'Configured programs',
              style: Theme.of(context).textTheme.titleMedium,
            ),
            const SizedBox(height: 8),
            Container(
              decoration: BoxDecoration(
                color: SpinSenseColors.raised,
                borderRadius: SpinSenseRadii.cardBorder,
                border: Border.all(color: SpinSenseColors.rule),
              ),
              child: Column(
                children: [
                  for (var i = 0; i < liveMachine.programs.length; i++) ...[
                    if (i > 0) const Divider(),
                    Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 10,
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              liveMachine.programs[i].name,
                              style: const TextStyle(
                                color: SpinSenseColors.ink,
                                fontSize: 13,
                              ),
                            ),
                          ),
                          if (liveMachine.programs[i].durationSeconds != null) ...[
                            Text(
                              '${(liveMachine.programs[i].durationSeconds! / 60).round()} min',
                              style: const TextStyle(
                                color: SpinSenseColors.muted,
                                fontSize: 12,
                                fontFeatures: [FontFeature.tabularFigures()],
                              ),
                            ),
                            const SizedBox(width: 12),
                          ],
                          Text(
                            liveMachine.programs[i].priceMyr != null
                                ? '${liveMachine.priceCurrency ?? 'MYR'} ${liveMachine.programs[i].priceMyr!.toStringAsFixed(2)}'
                                : '—',
                            style: const TextStyle(
                              color: SpinSenseColors.ink,
                              fontWeight: FontWeight.w600,
                              fontSize: 13,
                              fontFeatures: [FontFeature.tabularFigures()],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
          const SizedBox(height: 12),
          Text(
            'Availability and rates are informational only. Pay directly at the machine.',
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: SpinSenseColors.faint,
                ),
          ),
          const SizedBox(height: 18),
          _NotifyWhenFinishedSection(
            machine: liveMachine,
            branchId: branchId,
            branchName: branchName,
            watchCoordinator: watchCoordinator,
            isWebOverride: isWebOverride,
          ),
          const SizedBox(height: 10),
          OutlinedButton.icon(
            onPressed: onReportProblem,
            icon: const Icon(Icons.flag_outlined, size: 18),
            label: const Text('Report problem'),
          ),
        ],
      ),
    );
  }
}

class _NotifyWhenFinishedSection extends StatefulWidget {
  const _NotifyWhenFinishedSection({
    required this.machine,
    required this.branchId,
    required this.branchName,
    required this.watchCoordinator,
    this.isWebOverride,
  });

  final PublicMachine machine;
  final String? branchId;
  final String? branchName;
  final CycleWatchCoordinator? watchCoordinator;
  final bool? isWebOverride;

  @override
  State<_NotifyWhenFinishedSection> createState() =>
      _NotifyWhenFinishedSectionState();
}

class _NotifyWhenFinishedSectionState extends State<_NotifyWhenFinishedSection> {
  bool _busy = false;
  bool _permissionDenied = false;

  String? _ineligibleMessage(PublicMachineAvailabilityStatus status) {
    switch (status) {
      case PublicMachineAvailabilityStatus.available:
        return 'Start your cycle at the machine, then tap Notify me when finished.';
      case PublicMachineAvailabilityStatus.outOfService:
      case PublicMachineAvailabilityStatus.maintenance:
        return 'Finish alerts are unavailable while this machine is under service or out of service.';
      case PublicMachineAvailabilityStatus.unknown:
        return 'Finish alerts are unavailable while this machine is offline.';
      case PublicMachineAvailabilityStatus.inUse:
        return null;
    }
  }

  Future<void> _onToggleWatch(
    CycleWatchCoordinator coordinator, {
    required bool currentlyWatching,
    required PublicMachine liveMachine,
  }) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _permissionDenied = false;
    });

    if (currentlyWatching) {
      await coordinator.cancelWatch(liveMachine.machineId);
      if (!mounted) return;
      setState(() => _busy = false);
      return;
    }

    final targetBranchId = widget.branchId?.trim() ?? '';
    if (targetBranchId.isEmpty) {
      if (mounted) setState(() => _busy = false);
      return;
    }

    final res = await coordinator.armWatch(
      branchId: targetBranchId,
      branchName: widget.branchName?.trim().isNotEmpty == true
          ? widget.branchName!.trim()
          : 'Branch',
      machine: liveMachine,
    );
    if (!mounted) return;
    setState(() {
      _busy = false;
      _permissionDenied = res == ArmWatchResult.permissionDenied;
    });
  }

  PublicMachine _resolveLatestMachine(CycleWatchCoordinator? coordinator) {
    final branchId = widget.branchId;
    if (coordinator == null || branchId == null) return widget.machine;
    final latestBranch = coordinator.latestBranchAvailability(branchId);
    if (latestBranch == null) return widget.machine;
    for (final m in latestBranch.machines) {
      if (m.machineId == widget.machine.machineId ||
          m.sourceId == widget.machine.sourceId) {
        return m;
      }
    }
    return widget.machine;
  }

  @override
  Widget build(BuildContext context) {
    final coordinator = widget.watchCoordinator;
    if (coordinator == null) {
      final hint = _ineligibleMessage(widget.machine.availability);
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ElevatedButton.icon(
            onPressed: null,
            icon: const Icon(Icons.notifications_none_outlined, size: 18),
            label: const Text('Notify me when finished'),
          ),
          if (hint != null) ...[
            const SizedBox(height: 8),
            Text(
              hint,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: SpinSenseColors.muted,
                  ),
            ),
          ],
        ],
      );
    }

    return ListenableBuilder(
      listenable: coordinator,
      builder: (context, _) {
        final liveMachine = _resolveLatestMachine(coordinator);
        final isWatching = coordinator.isWatching(liveMachine.machineId);
        final isInUse =
            liveMachine.availability == PublicMachineAvailabilityStatus.inUse;
        final canArm = isInUse &&
            widget.branchId != null &&
            widget.branchId!.trim().isNotEmpty;
        final hint = isWatching ? null : _ineligibleMessage(liveMachine.availability);

        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (isWatching) ...[
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: SpinSenseColors.navy.withValues(alpha: 0.45),
                  borderRadius: SpinSenseRadii.cardBorder,
                  border: Border.all(color: SpinSenseColors.accent),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Icon(
                      Icons.notifications_active_rounded,
                      color: SpinSenseColors.positive,
                      size: 18,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            'Finish alert active — we will notify you as soon as this cycle finishes.',
                            style: TextStyle(
                              color: SpinSenseColors.ink,
                              fontSize: 12,
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                          if (widget.isWebOverride ?? kIsWeb) ...[
                            const SizedBox(height: 6),
                            const Text(
                              'Keep this browser tab open for live completion alerts (native lock-screen alerts require the Android app).',
                              style: TextStyle(
                                color: SpinSenseColors.muted,
                                fontSize: 11,
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 10),
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  side: const BorderSide(color: SpinSenseColors.warning),
                  foregroundColor: SpinSenseColors.ink,
                ),
                onPressed: _busy
                    ? null
                    : () => _onToggleWatch(
                          coordinator,
                          currentlyWatching: true,
                          liveMachine: liveMachine,
                        ),
                icon: const Icon(
                  Icons.notifications_off_outlined,
                  size: 18,
                  color: SpinSenseColors.warning,
                ),
                label: Text(_busy ? 'Updating...' : 'Cancel finish alert'),
              ),
            ] else ...[
              ElevatedButton.icon(
                onPressed: (!_busy && canArm)
                    ? () => _onToggleWatch(
                          coordinator,
                          currentlyWatching: false,
                          liveMachine: liveMachine,
                        )
                    : null,
                icon: Icon(
                  isInUse
                      ? Icons.notifications_active_outlined
                      : Icons.notifications_none_outlined,
                  size: 18,
                ),
                label: Text(
                  _busy ? 'Setting alert...' : 'Notify me when finished',
                ),
              ),
              if (hint != null) ...[
                const SizedBox(height: 8),
                Text(
                  hint,
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: SpinSenseColors.muted,
                      ),
                ),
              ],
            ],
            if (_permissionDenied) ...[
              const SizedBox(height: 10),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: SpinSenseColors.raised,
                  borderRadius: SpinSenseRadii.cardBorder,
                  border: Border.all(color: SpinSenseColors.warning),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Text(
                      'Notifications are blocked. Allow SpinSense notifications in Android settings to receive cycle finish alerts.',
                      style: TextStyle(
                        color: SpinSenseColors.ink,
                        fontSize: 12,
                      ),
                    ),
                    const SizedBox(height: 8),
                    OutlinedButton.icon(
                      onPressed: () => coordinator.openNotificationSettings(),
                      icon: const Icon(Icons.settings_outlined, size: 16),
                      label: const Text('Open notification settings'),
                    ),
                  ],
                ),
              ),
            ],
          ],
        );
      },
    );
  }
}

class _DetailRow extends StatelessWidget {
  const _DetailRow({
    required this.label,
    required this.value,
  });

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(
          label,
          style: const TextStyle(color: SpinSenseColors.muted, fontSize: 13),
        ),
        const SizedBox(width: 12),
        Flexible(
          child: Text(
            value,
            textAlign: TextAlign.right,
            style: const TextStyle(
              color: SpinSenseColors.ink,
              fontSize: 13,
              fontWeight: FontWeight.w600,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
        ),
      ],
    );
  }
}

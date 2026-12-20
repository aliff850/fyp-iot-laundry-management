"use client";

import React, { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Flame,
  ImageOff,
  Pencil,
  Repeat,
  Scale,
  Trash2,
  Upload,
  X,
  WashingMachine,
  Wind,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import {
  refreshRemoteMachineCommands,
  removeMachineImage,
  requestRemoteMachineCommand,
  saveMachineImage,
  saveMachineLabel,
  type MaintenanceScheduleItem,
  type RemoteMachine,
  type RemoteMachineCommand,
} from "@/app/branches/[branchId]/machines/actions";
import { saveLpgNodeLabel } from "@/app/branches/[branchId]/lpg/actions";
import {
  formatDateLabel,
  getMachineStatusBadge,
  programDisplayName,
  type MachineModalTab,
} from "@/components/workspace/machines/MachineCard";
import { formatScheduleDateLabel } from "@/components/workspace/machines/MaintenanceScheduleModal";
import {
  ProgramEditorModal,
  type ProgramDraftPayload,
} from "@/components/workspace/machines/ProgramEditorModal";
import { getTodayMytIsoDate } from "@/components/workspace/machines/ScheduleMaintenanceModal";
import { MachineCountdownTimer } from "@/components/workspace/machines/MachineCountdownTimer";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import {
  MachineStatisticsChart,
  type ChartDataset,
  type ChartTokenName,
} from "@/components/workspace/machines/MachineStatisticsChart";
import {
  VENDOR_GROUP_SPECS,
  VENDOR_PARAMETER_GROUPS,
  VENDOR_PARAMETER_REFERENCE,
  type VendorGroupKey,
} from "@/components/workspace/machines/vendorParameters";
import {
  Button,
  ConfirmDialog,
  type ConfirmDialogDetail,
  type ConfirmDialogTone,
  Input,
  LinkButton,
  Select,
} from "@/components/ui";
import {
  TimeframeSelect,
  type TimeframeOption,
} from "@/components/workspace/common/TimeframeSelect";
import { LpgBuzzerSettingsSection } from "@/components/workspace/lpg/LpgBuzzerSettingsSection";
import type { LpgMaintenanceOption } from "@/components/workspace/common/ServiceAndIncidentModal";
import type {
  LpgAlertSettings,
  LpgStatisticsPayload,
  LpgStatisticsPeriod,
  SafetyNodeDevice,
} from "@/lib/auth/business";

export interface MachineStatisticsSummary {
  completed_cycles: number;
  running_seconds: number;
  estimated_revenue_myr: string;
  stopped: number;
  faulted: number;
  interrupted: number;
}

export interface MachineStatisticsSeriesRow {
  timestamp: string;
  cycles: number;
  stopped: number;
  running_seconds: number;
  revenue_myr: string;
}

export interface MachineStatisticsEvent {
  cycle_id: string;
  program_id: string;
  outcome: string;
  running_seconds: number;
  price_myr: string;
  local_date: string;
  finished_at: string;
}

export interface MachineStatisticsPayload {
  source_id: string;
  period: "day" | "week" | "biweek" | "month" | "all";
  summary: MachineStatisticsSummary;
  series: MachineStatisticsSeriesRow[];
  events: MachineStatisticsEvent[];
}

export interface MachineDetailModalProps {
  machine: RemoteMachine | null;
  branchId: string;
  branchOpen: boolean;
  role: "owner" | "branch_manager" | "machine_maintenance";
  defaultTechnicianName?: string;
  serviceError?: string | null;
  initialTab?: MachineModalTab;
  schedules?: MaintenanceScheduleItem[];
  onFetchStatistics?: (
    sourceId: string,
    period: "day" | "week" | "biweek" | "month" | "all",
  ) => Promise<MachineStatisticsPayload | null>;
  onOpenServiceModal?: (machine: RemoteMachine) => void;
  onClose: () => void;
  onCommandSent?: () => void;
}

const TAB_DEFS: { key: MachineModalTab; label: string }[] = [
  { key: "diagnostics", label: "State & Diagnostics" },
  { key: "statistics", label: "Statistics & Revenue" },
  { key: "programs", label: "Programs Catalog" },
  { key: "parameters", label: "Parameters" },
];

const COMMAND_ACTIONS = [
  "start",
  "pause",
  "resume",
  "stop",
] as const;

type HistoryPeriod = "today" | "week" | "biweek" | "month" | "all";
type StatsMetric = "cycles" | "running" | "revenue";
type StatsPeriod = "day" | "week" | "biweek" | "month" | "all";

type PendingMachineConfirm =
  | { kind: "start"; programId: string }
  | {
      kind: "command";
      action: "pause" | "resume" | "stop" | "clear_fault";
      args: Record<string, unknown>;
    }
  | { kind: "delete_program"; programId: string; programLabel: string };

const CHART_PALETTE: ChartTokenName[] = [
  "accent",
  "positive",
  "warning",
  "navy-selected",
  "muted",
  "control",
];

function machineStatusTileTheme(
  status: "RUNNING" | "IDLE" | "PAUSED" | "ERROR" | "MAINTENANCE" | "OFFLINE",
): {
  cardClass: string;
  valueClass: string;
  dotClass: string;
} {
  switch (status) {
    case "RUNNING":
      return {
        cardClass: "border-positive/40 bg-positive/10",
        valueClass: "text-positive",
        dotClass: "bg-positive",
      };
    case "IDLE":
      return {
        cardClass: "border-idle/40 bg-idle/10",
        valueClass: "text-idle",
        dotClass: "bg-idle",
      };
    case "PAUSED":
      return {
        cardClass: "border-control/50 bg-navy-selected/50",
        valueClass: "text-ink",
        dotClass: "bg-control",
      };
    case "MAINTENANCE":
      return {
        cardClass: "border-warning/40 bg-warning/10",
        valueClass: "text-warning",
        dotClass: "bg-warning",
      };
    case "ERROR":
      return {
        cardClass: "border-negative/40 bg-negative/10",
        valueClass: "text-negative",
        dotClass: "bg-negative",
      };
    default:
      return {
        cardClass: "border-line bg-raised/40",
        valueClass: "text-muted",
        dotClass: "bg-muted",
      };
  }
}

function remainingEstimateTileTheme(
  status: "RUNNING" | "IDLE" | "PAUSED" | "ERROR" | "MAINTENANCE" | "OFFLINE",
): {
  cardClass: string;
  valueClass: string;
} {
  if (status === "RUNNING") {
    return {
      cardClass: "border-positive/40 bg-positive/10",
      valueClass: "text-positive",
    };
  }
  if (status === "PAUSED") {
    return {
      cardClass: "border-control/50 bg-navy-selected/50",
      valueClass: "text-ink",
    };
  }
  return {
    cardClass: "border-line bg-raised/40",
    valueClass: "text-muted",
  };
}

function filterCommandsByPeriod(
  commands: RemoteMachineCommand[],
  period: HistoryPeriod,
): RemoteMachineCommand[] {
  if (period === "all") return commands;
  const now = new Date();
  let cutoffMs = 0;
  if (period === "today") {
    const startOfDay = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    );
    cutoffMs = startOfDay.getTime();
  } else if (period === "week") {
    cutoffMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  } else if (period === "biweek") {
    cutoffMs = now.getTime() - 14 * 24 * 60 * 60 * 1000;
  } else {
    cutoffMs = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  }
  return commands.filter((cmd) => {
    const t = new Date(cmd.issued_at).getTime();
    return Number.isFinite(t) && t >= cutoffMs;
  });
}

function generateCustomProgramId(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `p_${hex}`;
}

interface EditableDeviceTitleProps {
  titleId: string;
  sourceId: string;
  label: string;
  toastPrefix: string;
  successSubject: string;
  badge?: React.ReactNode;
  onSave: (cleanedLabel: string) => Promise<
    | { ok: true; value: { source_id: string; label: string } }
    | { ok: false; message: string }
  >;
  onSaved?: (savedLabel: string) => void;
}

function EditableDeviceTitle({
  titleId,
  sourceId,
  label,
  toastPrefix,
  successSubject,
  badge,
  onSave,
  onSaved,
}: EditableDeviceTitleProps) {
  const { notify } = useActionToast();
  const [labelOverride, setLabelOverride] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState(false);
  const [draftLabel, setDraftLabel] = useState(label);
  const [savingLabel, setSavingLabel] = useState(false);

  const displayedLabel = labelOverride ?? label;

  const handleStartEditLabel = () => {
    setDraftLabel(displayedLabel);
    setEditingLabel(true);
  };

  const handleCancelEditLabel = () => {
    if (savingLabel) return;
    setDraftLabel(displayedLabel);
    setEditingLabel(false);
  };

  const handleSaveLabel = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (savingLabel) return;
    const cleaned = draftLabel.trim().replace(/\s+/g, " ");
    if (!cleaned) {
      notify({
        kind: "error",
        title: "Invalid device name",
        message: "Device name cannot be blank.",
      });
      return;
    }
    if (cleaned === displayedLabel) {
      setEditingLabel(false);
      return;
    }

    const toastId = `${toastPrefix}-${sourceId}`;
    setSavingLabel(true);
    notify({
      id: toastId,
      kind: "info",
      title: "Saving device name",
      message: `Updating name to ${cleaned}…`,
    });
    try {
      const res = await onSave(cleaned);
      if (!res.ok) {
        notify({
          id: toastId,
          kind: "error",
          title: "Rename failed",
          message: res.message,
        });
        return;
      }
      setLabelOverride(res.value.label);
      setDraftLabel(res.value.label);
      setEditingLabel(false);
      notify({
        id: toastId,
        kind: "success",
        title: "Device name updated",
        message: `Renamed ${successSubject} to ${res.value.label}.`,
      });
      onSaved?.(res.value.label);
    } catch {
      notify({
        id: toastId,
        kind: "error",
        title: "Rename failed",
        message: "Could not save the device name.",
      });
    } finally {
      setSavingLabel(false);
    }
  };

  if (editingLabel) {
    return (
      <form
        onSubmit={handleSaveLabel}
        className="flex flex-col gap-2 sm:flex-row sm:items-center"
      >
        <Input
          value={draftLabel}
          onChange={(e) => setDraftLabel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              handleCancelEditLabel();
            }
          }}
          maxLength={120}
          disabled={savingLabel}
          autoFocus
          aria-label="Device name"
          className="min-w-0 w-full flex-1 sm:max-w-md px-2.5 py-1 text-xl font-bold leading-tight tracking-tight text-ink"
        />
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={savingLabel}
          >
            {savingLabel ? "Saving..." : "Save"}
          </Button>
          <Button
            type="button"
            variant="subtle"
            size="sm"
            disabled={savingLabel}
            onClick={handleCancelEditLabel}
          >
            Cancel
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <h2
        id={titleId}
        className="truncate text-xl font-bold leading-tight tracking-tight text-ink"
      >
        {displayedLabel}
      </h2>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={handleStartEditLabel}
        aria-label="Edit device name"
        title="Edit device name"
      >
        <Pencil className="size-4 text-muted" aria-hidden="true" />
      </Button>
      {badge}
    </div>
  );
}

export function MachineDetailModal({
  machine,
  branchId,
  branchOpen,
  role,
  serviceError,
  initialTab = "diagnostics",
  schedules = [],
  onFetchStatistics,
  onOpenServiceModal,
  onClose,
  onCommandSent,
}: MachineDetailModalProps) {
  const { notify } = useActionToast();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const postCommandTimersRef = useRef<number[]>([]);
  const [tab, setTab] = useState<MachineModalTab>(initialTab);
  const [imageOverride, setImageOverride] = useState<string | null | undefined>(undefined);
  const [imageBusy, setImageBusy] = useState(false);
  const [selectedStartProgram, setSelectedStartProgram] = useState("");
  const [commands, setCommands] = useState<RemoteMachineCommand[]>([]);
  const [commandsLoaded, setCommandsLoaded] = useState(false);
  const [commandsError, setCommandsError] = useState(false);
  const [historyPeriod, setHistoryPeriod] = useState<HistoryPeriod>("week");
  const [historyPage, setHistoryPage] = useState(1);
  const [pendingConfirm, setPendingConfirm] =
    useState<PendingMachineConfirm | null>(null);
  const [isPending, startTransition] = useTransition();

  // Statistics tab state
  const [statsMetric, setStatsMetric] = useState<StatsMetric>("cycles");
  const [statsPeriod, setStatsPeriod] = useState<StatsPeriod>("day");
  const [statsData, setStatsData] = useState<MachineStatisticsPayload | null>(null);
  const [statsState, setStatsState] = useState<"idle" | "loading" | "ready" | "unavailable">("idle");

  // Programs Catalog editor state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingProgramId, setEditingProgramId] = useState<string | null>(null);
  const [creatingProgram, setCreatingProgram] = useState(false);
  const [savingProgram, setSavingProgram] = useState(false);

  // Parameters tab state
  const [activeParamGroup, setActiveParamGroup] = useState<VendorGroupKey>("machine");

  const machineId = machine?.source_id ?? null;

  useEffect(() => {
    const node = dialogRef.current;
    if (!machineId) {
      if (node?.open) node.close();
      return;
    }
    if (node && !node.open) {
      node.showModal();
    }
  }, [machineId]);

  useEffect(() => {
    if (!machineId) return;
    let active = true;
    async function loadCommands() {
      if (!machineId) return;
      const history = await refreshRemoteMachineCommands(branchId, machineId);
      if (!active) return;
      setCommandsLoaded(true);
      if (history.ok) {
        setCommands(history.value);
        setCommandsError(false);
      } else {
        setCommandsError(true);
      }
    }
    loadCommands();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        loadCommands();
      }
    }, 4000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [branchId, machineId]);

  useEffect(() => {
    return () => {
      for (const timerId of postCommandTimersRef.current) {
        window.clearTimeout(timerId);
      }
      postCommandTimersRef.current = [];
    };
  }, []);

  const loadStatistics = async (period: StatsPeriod) => {
    if (!machine) return;
    if (!onFetchStatistics) {
      setStatsData(null);
      setStatsState("unavailable");
      return;
    }
    setStatsState("loading");
    try {
      const payload = await onFetchStatistics(machine.source_id, period);
      if (!payload) {
        setStatsData(null);
        setStatsState("unavailable");
      } else {
        setStatsData(payload);
        setStatsState("ready");
      }
    } catch {
      setStatsData(null);
      setStatsState("unavailable");
    }
  };

  const handleTabSelect = (nextTab: MachineModalTab) => {
    setTab(nextTab);
    if (nextTab === "statistics") {
      loadStatistics(statsPeriod);
    }
  };

  const handleClose = () => {
    setPendingConfirm(null);
    setCommands([]);
    onClose();
  };

  const isFresh = machine?.freshness === "fresh";
  const badge = machine ? getMachineStatusBadge(machine) : null;
  const effectiveStatus = badge?.effectiveStatus ?? "OFFLINE";
  const isOperator = role !== "machine_maintenance";
  const canTestMachine =
    role === "owner" ||
    role === "branch_manager" ||
    role === "machine_maintenance";
  const testEnabled =
    Boolean(machine) &&
    branchOpen &&
    !serviceError &&
    canTestMachine &&
    machine?.source === "simulated";
  const enabled = testEnabled && isOperator;

  const canControl = testEnabled && isFresh && !isPending;

  const programsMap = useMemo(
    () => machine?.data?.programs ?? {},
    [machine?.data?.programs],
  );
  const availablePrograms = useMemo(
    () =>
      Object.entries(programsMap).filter(
        ([, val]) => val && typeof val === "object",
      ),
    [programsMap],
  );

  const settings = machine?.data?.settings ?? {};
  const isWasher = machine ? machine.type !== "dryer" : true;
  const requiredSettings =
    machine?.type === "dryer"
      ? ["program_id", "price_myr", "duration_seconds", "target_temperature_c"]
      : [
        "program_id",
        "price_myr",
        "duration_seconds",
        "target_temperature_c",
        "water_level",
        "spin_rpm",
      ];
  const canEditSettings =
    enabled &&
    isFresh &&
    effectiveStatus === "IDLE" &&
    requiredSettings.every((key) => settings[key] != null);

  // Filtered and paginated commands
  const filteredCommands = useMemo(
    () => filterCommandsByPeriod(commands, historyPeriod),
    [commands, historyPeriod],
  );
  const pageSize = 5;
  const totalPages = Math.max(1, Math.ceil(filteredCommands.length / pageSize));
  const clampedPage = Math.min(historyPage, totalPages);
  const pagedCommands = filteredCommands.slice(
    (clampedPage - 1) * pageSize,
    clampedPage * pageSize,
  );

  const executeCommand = (
    action: "start" | "pause" | "resume" | "stop" | "clear_fault",
    args: Record<string, unknown> = {},
  ) => {
    if (!machine || !canControl) return;
    const toastId = `machine-modal-cmd-${machine.source_id}`;
    const actionLabel = action.replaceAll("_", " ");
    notify({
      id: toastId,
      kind: "info",
      title: `Sending ${actionLabel}`,
      message: `Dispatching command to ${machine.label}...`,
    });
    startTransition(async () => {
      const requestId = crypto.randomUUID();
      const result = await requestRemoteMachineCommand(
        branchId,
        machine.source_id,
        requestId,
        action,
        args,
      );
      if (!result.ok) {
        notify({
          id: toastId,
          kind: "error",
          title: `Failed to ${actionLabel}`,
          message: result.message,
        });
        return;
      }
      notify({
        id: toastId,
        kind: "success",
        title: `Command ${result.value.status}`,
        message: `${actionLabel.toUpperCase()} sent to ${machine.label}.`,
      });
      const history = await refreshRemoteMachineCommands(branchId, machine.source_id);
      if (history.ok) setCommands(history.value);
      onCommandSent?.();
      if (action === "start" || action === "stop" || action === "pause" || action === "resume") {
        const t1 = window.setTimeout(() => onCommandSent?.(), 800);
        const t2 = window.setTimeout(() => onCommandSent?.(), 1800);
        postCommandTimersRef.current.push(t1, t2);
      }
    });
  };

  const sendCommand = (
    action: "start" | "pause" | "resume" | "stop" | "clear_fault",
    args: Record<string, unknown> = {},
  ) => {
    if (!machine || !canControl) return;
    if (action === "start") {
      setPendingConfirm({ kind: "start", programId: selectedStartProgram });
      return;
    }
    setPendingConfirm({ kind: "command", action, args });
  };

  const openProgramForm = (id: string | null) => {
    setCreatingProgram(!id);
    setEditingProgramId(id || generateCustomProgramId());
    setEditorOpen(true);
  };

  const handleSaveProgram = async (draft: ProgramDraftPayload) => {
    if (!machine || !editingProgramId) return;
    const args: Record<string, unknown> = {
      program_id: draft.program_id,
      ...(draft.create ? { create: true } : {}),
      name: draft.name,
      price_myr: draft.price_myr,
      duration_seconds: draft.duration_seconds,
      target_temperature_c: draft.target_temperature_c,
      ...(machine.type === "dryer"
        ? {}
        : {
          water_level: draft.water_level ?? "medium",
          spin_rpm: draft.spin_rpm ?? 0,
        }),
    };

    const toastId = `machine-program-${machine.source_id}`;
    setSavingProgram(true);
    notify({
      id: toastId,
      kind: "info",
      title: "Saving program",
      message: `Sending updated settings to ${machine.label}...`,
    });
    try {
      const requestId = crypto.randomUUID();
      const submitted = await requestRemoteMachineCommand(
        branchId,
        machine.source_id,
        requestId,
        "set_settings",
        args,
      );
      if (!submitted.ok) {
        notify({
          id: toastId,
          kind: "error",
          title: "Program save rejected",
          message: submitted.message || "Failed to queue program request.",
        });
        setSavingProgram(false);
        return;
      }
      for (let attempt = 0; attempt < 15; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (!dialogRef.current?.open) return;
        const history = await refreshRemoteMachineCommands(
          branchId,
          machine.source_id,
        );
        if (!history.ok) continue;
        setCommands(history.value);
        const record = history.value.find(
          (item) => item.command_id === submitted.value.command_id,
        );
        if (!record || ["queued", "dispatched"].includes(record.status)) {
          continue;
        }
        if (record.status !== "succeeded") {
          notify({
            id: toastId,
            kind: "error",
            title: `Program ${record.status}`,
            message: record.reason || "Machine did not apply program settings.",
          });
          setSavingProgram(record.status === "unknown");
          return;
        }
        onCommandSent?.();
        notify({
          id: toastId,
          kind: "success",
          title: "Program saved",
          message: `${machine.label} confirmed updated program settings.`,
        });
        setEditorOpen(false);
        setSavingProgram(false);
        return;
      }
      notify({
        id: toastId,
        kind: "error",
        title: "Program status unknown",
        message: "Check command history before trying again.",
      });
    } catch {
      notify({
        id: toastId,
        kind: "error",
        title: "Program save failed",
        message: "Could not save program.",
      });
    } finally {
      setSavingProgram(false);
    }
  };

  const executeDeleteProgram = async (
    programId: string,
    programLabel: string,
  ) => {
    if (!machine || !/^p_[a-f0-9]{12}$/.test(programId) || savingProgram) return;

    const toastId = `machine-program-delete-${machine.source_id}`;
    setSavingProgram(true);
    notify({
      id: toastId,
      kind: "info",
      title: "Deleting program",
      message: `Removing ${programLabel} from ${machine.label}...`,
    });
    try {
      const requestId = crypto.randomUUID();
      const submitted = await requestRemoteMachineCommand(
        branchId,
        machine.source_id,
        requestId,
        "delete_program",
        { program_id: programId },
      );
      if (!submitted.ok) {
        notify({
          id: toastId,
          kind: "error",
          title: "Program delete rejected",
          message: submitted.message || "Failed to queue delete request.",
        });
        setSavingProgram(false);
        return;
      }
      for (let attempt = 0; attempt < 15; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (!dialogRef.current?.open) return;
        const history = await refreshRemoteMachineCommands(
          branchId,
          machine.source_id,
        );
        if (!history.ok) continue;
        setCommands(history.value);
        const record = history.value.find(
          (item) => item.command_id === submitted.value.command_id,
        );
        if (!record || ["queued", "dispatched"].includes(record.status)) {
          continue;
        }
        if (record.status !== "succeeded") {
          notify({
            id: toastId,
            kind: "error",
            title: `Delete ${record.status}`,
            message: record.reason || "Machine did not delete custom program.",
          });
          setSavingProgram(record.status === "unknown");
          return;
        }
        if (editingProgramId === programId) {
          setEditorOpen(false);
        }
        onCommandSent?.();
        notify({
          id: toastId,
          kind: "success",
          title: "Program deleted",
          message: `${programLabel} removed from ${machine.label}.`,
        });
        setSavingProgram(false);
        return;
      }
      notify({
        id: toastId,
        kind: "error",
        title: "Delete status unknown",
        message: "Check command history before trying again.",
      });
    } catch {
      notify({
        id: toastId,
        kind: "error",
        title: "Program delete failed",
        message: "Could not delete custom program.",
      });
    } finally {
      setSavingProgram(false);
    }
  };

  const handleDeleteProgram = (programId: string, programLabel: string) => {
    if (!machine || !/^p_[a-f0-9]{12}$/.test(programId) || savingProgram) return;
    setPendingConfirm({
      kind: "delete_program",
      programId,
      programLabel,
    });
  };

  if (!machine || !badge) {
    return <dialog ref={dialogRef} className="hidden" />;
  }

  const capacityBadge =
    typeof machine.capacity_kg === "number" && Number.isFinite(machine.capacity_kg)
      ? `${machine.capacity_kg.toFixed(1)} kg`
      : "Capacity unavailable";
  const remainingSecs =
    isFresh && typeof machine.data?.remaining_seconds === "number"
      ? machine.data.remaining_seconds
      : null;
  const activeProgramDuration =
    typeof settings.duration_seconds === "number"
      ? settings.duration_seconds
      : selectedStartProgram &&
          typeof programsMap[selectedStartProgram]?.duration_seconds === "number"
        ? Number(programsMap[selectedStartProgram]?.duration_seconds)
        : null;
  const countdownInitialSeconds =
    remainingSecs ??
    (effectiveStatus === "RUNNING" ? activeProgramDuration : null);
  const countdownKey = `${machine.source_id}:${
    effectiveStatus === "RUNNING" || effectiveStatus === "PAUSED" ? "active" : "inactive"
  }:${countdownInitialSeconds !== null ? "has" : "none"}`;
  const statusTheme = machineStatusTileTheme(effectiveStatus);
  const estimateTheme = remainingEstimateTileTheme(effectiveStatus);
  const activeIncidentsCount =
    typeof machine.active_incidents_count === "number"
      ? machine.active_incidents_count
      : machine.active_incident
        ? 1
        : 0;

  const selectedProgramRecord =
    editingProgramId && !creatingProgram
      ? programsMap[editingProgramId]
      : undefined;

  const statsChartData = (() => {
    if (!statsData || !statsData.series.length) return null;
    const labels = statsData.series.map((row) => row.timestamp);
    if (statsMetric === "cycles") {
      const completedPrograms = Array.from(
        new Set(
          statsData.events
            .filter((ev) => ev.outcome === "completed")
            .map((ev) => ev.program_id),
        ),
      );
      const datasets: ChartDataset[] = completedPrograms.map((id, index) => ({
        label: programDisplayName(id, programsMap[id]),
        data: statsData.series.map(
          (row) =>
            statsData.events.filter(
              (ev) =>
                ev.outcome === "completed" &&
                ev.program_id === id &&
                ev.local_date === row.timestamp,
            ).length,
        ),
        token: CHART_PALETTE[index % CHART_PALETTE.length],
      }));
      return {
        title: "Completed cycles by period",
        type: "bar" as const,
        stacked: true,
        unit: "cycles",
        precision: 0,
        labels,
        datasets,
      };
    }
    if (statsMetric === "running") {
      return {
        title: "Actual running minutes by period",
        type: "line" as const,
        stacked: false,
        unit: "min",
        precision: 1,
        labels,
        datasets: [
          {
            label: "Running minutes",
            data: statsData.series.map(
              (row) => Number(row.running_seconds) / 60,
            ),
            token: "positive" as ChartTokenName,
          },
        ],
      };
    }
    return {
      title: "Estimated revenue by period",
      type: "line" as const,
      stacked: false,
      unit: "MYR",
      precision: 1,
      labels,
      datasets: [
        {
          label: "Estimated revenue (RM)",
          data: statsData.series.map((row) => Number(row.revenue_myr)),
          token: "accent" as ChartTokenName,
        },
      ],
    };
  })();

  return (
    <dialog
      ref={dialogRef}
      onCancel={(event) => {
        if (pendingConfirm) {
          event.preventDefault();
          setPendingConfirm(null);
        } else if (editorOpen) {
          event.preventDefault();
          if (!savingProgram) setEditorOpen(false);
        }
      }}
      onClick={(event) => {
        if (
          event.target === dialogRef.current &&
          !pendingConfirm &&
          !editorOpen &&
          !savingProgram
        ) {
          dialogRef.current.close();
        }
      }}
      onClose={handleClose}
      aria-labelledby={`parameters-title-${machine.source_id}`}
      className="fixed inset-0 z-50 m-auto hidden h-11/12 w-11/12 max-w-none flex-col overflow-hidden rounded-xl border border-line bg-surface p-4 text-ink shadow-2xl backdrop:bg-canvas/80 open:flex sm:p-6"
    >
      {/* 1. Modal Header */}
      <div className="flex shrink-0 items-start justify-between gap-4 border-b border-rule pb-4">
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-line bg-raised/60">
            {isWasher ? (
              <WashingMachine className="size-6 text-muted" aria-hidden="true" />
            ) : (
              <Wind className="size-6 text-muted" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <EditableDeviceTitle
              titleId={`parameters-title-${machine.source_id}`}
              sourceId={machine.source_id}
              label={machine.label}
              toastPrefix="machine-rename"
              successSubject="machine"
              onSave={(cleaned) => saveMachineLabel(branchId, machine.source_id, cleaned)}
              onSaved={() => onCommandSent?.()}
            />
            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted">
              <span>{machine.type.replaceAll("_", " ")}</span>
              <span className="font-semibold tabular-nums text-ink">
                ID: {machine.source_id}
              </span>
            </div>
          </div>
        </div>

        <Button
          variant="ghost"
          size="icon"
          onClick={() => dialogRef.current?.close()}
          aria-label="Close modal"
        >
          <X className="size-5" aria-hidden="true" />
        </Button>
      </div>

      {activeIncidentsCount > 0 && (
        <div
          role="alert"
          className="mt-4 flex shrink-0 flex-col gap-3 rounded-lg border border-negative/40 bg-negative/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-center gap-2.5 text-sm font-medium text-ink">
            <AlertTriangle className="size-4 shrink-0 text-negative" aria-hidden="true" />
            <span>
              Machine has {activeIncidentsCount} active{" "}
              {activeIncidentsCount === 1 ? "incident" : "incidents"}.
            </span>
          </div>
          <LinkButton
            href={`/branches/${branchId}/incidents`}
            variant="primary"
            size="sm"
            fullWidthOnMobile
            className="shrink-0"
          >
            <span>View Incidents</span>
            <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
          </LinkButton>
        </div>
      )}

      {/* 2. Modal Body Split: Persistent Left Sidebar + Right Tab Column */}
      <div className="mt-4 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto lg:flex-row lg:gap-6 lg:overflow-hidden">
        <aside
          aria-label="Machine summary and photo"
          className="flex shrink-0 flex-col gap-3.5 lg:w-80 lg:overflow-y-auto xl:w-96"
        >
          {/* Clickable Machine Image (direct upload/replace without an extra modal) */}
          {(() => {
            const displayedImageUrl =
              imageOverride !== undefined
                ? imageOverride
                : (machine.image_url ?? null);

            const handleImageFileSelected = async (
              event: React.ChangeEvent<HTMLInputElement>,
            ) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file || imageBusy) return;
              const allowedTypes = new Set([
                "image/png",
                "image/jpeg",
                "image/webp",
              ]);
              if (!allowedTypes.has(file.type)) {
                notify({
                  kind: "error",
                  title: "Unsupported image format",
                  message: "Please choose a PNG, JPEG, or WebP image.",
                });
                return;
              }
              if (file.size > 2 * 1024 * 1024) {
                notify({
                  kind: "error",
                  title: "Image too large",
                  message: "Machine image must be 2 MB or smaller.",
                });
                return;
              }
              setImageBusy(true);
              try {
                const dataBase64 = await new Promise<string>((resolve, reject) => {
                  const reader = new FileReader();
                  reader.onload = () => {
                    const raw = typeof reader.result === "string" ? reader.result : "";
                    const commaIdx = raw.indexOf(",");
                    resolve(commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw);
                  };
                  reader.onerror = () => reject(new Error("Could not read file"));
                  reader.readAsDataURL(file);
                });
                const res = await saveMachineImage(branchId, machine.source_id, {
                  content_type: file.type as "image/png" | "image/jpeg" | "image/webp",
                  data_base64: dataBase64,
                });
                if (!res.ok) {
                  notify({
                    kind: "error",
                    title: "Image upload failed",
                    message: res.message,
                  });
                  return;
                }
                setImageOverride(res.value.image_url);
                notify({
                  kind: "success",
                  title: "Machine image saved",
                  message: `Updated photo for ${machine.label}.`,
                });
                onCommandSent?.();
              } catch {
                notify({
                  kind: "error",
                  title: "Image upload failed",
                  message: "Could not upload the selected image.",
                });
              } finally {
                setImageBusy(false);
              }
            };

            const handleRemoveMachineImage = async () => {
              if (imageBusy) return;
              setImageBusy(true);
              try {
                const res = await removeMachineImage(branchId, machine.source_id);
                if (!res.ok) {
                  notify({
                    kind: "error",
                    title: "Remove failed",
                    message: res.message,
                  });
                  return;
                }
                setImageOverride(null);
                notify({
                  kind: "success",
                  title: "Machine image removed",
                  message: `Cleared photo for ${machine.label}.`,
                });
                onCommandSent?.();
              } catch {
                notify({
                  kind: "error",
                  title: "Remove failed",
                  message: "Could not remove the machine image.",
                });
              } finally {
                setImageBusy(false);
              }
            };

            return (
              <div className="space-y-2">
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleImageFileSelected}
                  className="sr-only"
                  aria-label={`Upload image for ${machine.label}`}
                />
                <div className="relative overflow-hidden rounded-lg border border-line bg-raised/40">
                  <button
                    type="button"
                    disabled={imageBusy}
                    onClick={() => imageInputRef.current?.click()}
                    aria-label={
                      displayedImageUrl
                        ? `Replace image for ${machine.label}`
                        : `Upload image for ${machine.label}`
                    }
                    className="group relative flex h-40 w-full cursor-pointer items-center justify-center overflow-hidden bg-canvas/60 p-0 transition-colors hover:bg-raised/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent disabled:cursor-wait disabled:opacity-70 sm:h-44"
                  >
                    {displayedImageUrl ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={displayedImageUrl}
                          alt={machine.label}
                          className="h-full w-full object-contain"
                        />
                        <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-canvas/80 px-3 py-2 text-xs font-medium text-ink opacity-90 transition-opacity group-hover:opacity-100">
                          <Upload className="size-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            {imageBusy ? "Uploading..." : "Click image to replace"}
                          </span>
                        </span>
                      </>
                    ) : (
                      <div className="flex flex-col items-center justify-center gap-2 px-4 text-muted">
                        <ImageOff className="size-8 text-faint" aria-hidden="true" />
                        <span className="text-sm font-semibold text-ink">
                          {imageBusy ? "Uploading..." : "No image"}
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                          <Upload className="size-3.5 shrink-0" aria-hidden="true" />
                          <span>Click to upload image</span>
                        </span>
                      </div>
                    )}
                  </button>

                  {displayedImageUrl && (
                    <Button
                      variant="destructive-subtle"
                      size="sm"
                      className="absolute right-2.5 top-2.5 z-10"
                      disabled={imageBusy}
                      onClick={handleRemoveMachineImage}
                      aria-label={`Remove image for ${machine.label}`}
                    >
                      <Trash2 className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>Remove</span>
                    </Button>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Live State & Countdown Summary beneath Machine Image */}
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            <div className={`min-w-0 rounded-lg border p-3.5 ${statusTheme.cardClass}`}>
              <dt className="text-xs font-medium text-muted">Machine status</dt>
              <dd className={`mt-1.5 flex items-center gap-2 break-words text-base font-semibold ${statusTheme.valueClass}`}>
                <span
                  className={`size-2 shrink-0 rounded-full ${statusTheme.dotClass}`}
                  aria-hidden="true"
                />
                <span>{badge.label}</span>
              </dd>
            </div>
            <div className={`min-w-0 rounded-lg border p-3.5 ${estimateTheme.cardClass}`}>
              <dt className="text-xs font-medium text-muted">Remaining estimate</dt>
              <dd className={`mt-1.5 text-base font-semibold tabular-nums ${estimateTheme.valueClass}`}>
                <MachineCountdownTimer
                  key={countdownKey}
                  initialSeconds={countdownInitialSeconds}
                  isRunning={effectiveStatus === "RUNNING"}
                  isPaused={effectiveStatus === "PAUSED"}
                />
              </dd>
            </div>
          </dl>

          {/* Permanent Maintenance & Service Card beneath Status & Estimate */}
          {(() => {
            const nextSchedule =
              schedules.find((item) =>
                item.machine_source_ids.includes(machine.source_id),
              ) ?? null;
            const dueDate = nextSchedule
              ? nextSchedule.next_due_date || nextSchedule.scheduled_date
              : null;
            const isDueToday = dueDate === getTodayMytIsoDate();

            return (
              <section
                aria-label="Maintenance & Service"
                className={`space-y-4 rounded-xl border p-4 ${
                  effectiveStatus === "MAINTENANCE"
                    ? "border-warning/50 bg-warning/10"
                    : "border-line bg-surface"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-ink">
                    Maintenance &amp; Service
                  </h3>
                  {nextSchedule && (
                    <span
                      className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-xs font-medium ${
                        isDueToday
                          ? "border-warning/60 bg-warning/15 text-warning"
                          : "border-rule bg-raised/60 text-muted"
                      }`}
                    >
                      {isDueToday ? "Due today" : "Scheduled"}
                    </span>
                  )}
                </div>

                <div className="border-t border-rule/70 pt-3">
                  {nextSchedule && dueDate ? (
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <CalendarClock
                          className="mt-0.5 size-4 shrink-0 text-accent"
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-muted">
                            Next scheduled maintenance
                          </p>
                          <p className="mt-0.5 text-sm font-semibold text-ink">
                            {formatScheduleDateLabel(dueDate)}
                          </p>
                        </div>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rule bg-raised/50 px-2 py-0.5 text-xs font-medium text-muted">
                        <Repeat
                          className="size-3 shrink-0 text-accent"
                          aria-hidden="true"
                        />
                        <span>{nextSchedule.interval_label}</span>
                      </span>
                    </div>
                  ) : (
                    <p className="text-xs leading-relaxed text-muted">
                      No upcoming maintenance scheduled.
                    </p>
                  )}
                </div>

                {onOpenServiceModal && (
                  <Button
                    variant={
                      effectiveStatus === "MAINTENANCE"
                        ? "warning-subtle"
                        : "accent-subtle"
                    }
                    size="md"
                    className="min-h-11 w-full justify-center text-sm font-semibold"
                    onClick={() => onOpenServiceModal(machine)}
                  >
                    <Wrench className="size-4 shrink-0" aria-hidden="true" />
                    <span>
                      {effectiveStatus === "MAINTENANCE"
                        ? "Continue Maintenance Log"
                        : "Log Maintenance / Service"}
                    </span>
                  </Button>
                )}
              </section>
            );
          })()}
        </aside>

        {/* Right Column: Pinned Tab Navigation + Scrollable Active Tab Content */}
        <div className="flex min-w-0 flex-1 flex-col lg:min-h-0 lg:overflow-hidden">
          {/* Modal Tab Selection Bar */}
          <div
            role="tablist"
            aria-label="Machine detail sections"
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-rule sm:gap-2"
          >
            {TAB_DEFS.filter((item) => role !== "machine_maintenance" || item.key !== "statistics").map((item) => {
              const isSelected = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => handleTabSelect(item.key)}
                  className={
                    isSelected
                      ? "min-h-11 shrink-0 whitespace-nowrap border-b-2 border-accent px-3.5 py-2 text-sm font-semibold text-ink transition-colors focus-visible:outline-2 focus-visible:outline-accent"
                      : "min-h-11 shrink-0 whitespace-nowrap border-b-2 border-transparent px-3.5 py-2 text-sm font-medium text-muted transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                  }
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Scrollable Tab Body */}
          <div className="mt-4 min-h-0 flex-1 space-y-5 lg:overflow-y-auto lg:pr-1">
            {/* TAB 1: State & Diagnostics */}
            {tab === "diagnostics" && (
              <div className="space-y-5">
                {effectiveStatus === "MAINTENANCE" && (
              <div
                role="status"
                className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/10 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3">
                  <Wrench
                    className="mt-0.5 size-5 shrink-0 text-warning"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-base font-semibold leading-snug text-ink">
                      Machine under maintenance
                    </h3>
                    <p className="text-sm leading-normal text-muted">
                      Technician service in progress. Customer cycles remain paused until returned to service.
                    </p>
                  </div>
                </div>
                {machine.data?.fault_code && (
                  <span className="inline-flex shrink-0 self-start rounded-lg border border-warning/50 bg-surface px-2.5 py-1 font-mono text-xs font-semibold text-warning">
                    {machine.data.fault_code}
                  </span>
                )}
              </div>
            )}

            {(effectiveStatus === "ERROR" ||
              (effectiveStatus === "MAINTENANCE" &&
                Boolean(machine.diagnosis || machine.data?.fault_code))) && (
              <div
                role="alert"
                className="space-y-4 rounded-lg border border-negative/40 bg-negative/10 p-4"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-start gap-3">
                    <ShieldAlert
                      className="mt-0.5 size-5 shrink-0 text-negative"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center rounded-lg border border-negative/50 bg-surface px-2 py-0.5 font-mono text-xs font-semibold text-negative">
                          {machine.diagnosis?.fault_code ??
                            machine.data?.fault_code ??
                            "FAULT"}
                        </span>
                        <h3 className="text-base font-semibold leading-snug text-ink">
                          {machine.diagnosis?.title ??
                            machine.data?.fault_name ??
                            "Active Machine Fault"}
                        </h3>
                      </div>
                      <p className="text-sm leading-normal text-ink">
                        {machine.diagnosis?.plain_explanation ??
                          "Review the active fault before issuing remote controls."}
                      </p>
                    </div>
                  </div>
                </div>

                {machine.diagnosis && (
                  <div className="space-y-3 rounded-xl border border-rule bg-surface p-4 text-sm">
                    <div className="rounded-lg border border-warning/30 bg-warning/10 px-3.5 py-2.5 leading-normal text-ink">
                      <span className="font-semibold text-warning">
                        Safety:{" "}
                      </span>
                      {machine.diagnosis.safety_precautions}
                    </div>
                    {(machine.diagnosis.likely_causes.length > 0 ||
                      machine.diagnosis.troubleshooting_steps.length > 0) && (
                      <div
                        className={`grid grid-cols-1 gap-3 ${
                          machine.diagnosis.likely_causes.length > 0 &&
                          machine.diagnosis.troubleshooting_steps.length > 0
                            ? "md:grid-cols-2"
                            : ""
                        }`}
                      >
                        {machine.diagnosis.likely_causes.length > 0 && (
                          <div className="space-y-1.5 rounded-lg border border-rule bg-raised/30 p-3.5">
                            <h4 className="text-sm font-semibold leading-snug text-ink">
                              Likely Causes
                            </h4>
                            <ul className="list-disc space-y-1 pl-4 text-sm leading-normal text-muted">
                              {machine.diagnosis.likely_causes.map((cause) => (
                                <li key={cause}>{cause}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {machine.diagnosis.troubleshooting_steps.length > 0 && (
                          <div className="space-y-1.5 rounded-lg border border-rule bg-raised/30 p-3.5">
                            <h4 className="text-sm font-semibold leading-snug text-ink">
                              Troubleshooting Steps
                            </h4>
                            <ol className="list-decimal space-y-1 pl-4 text-sm leading-normal text-ink">
                              {machine.diagnosis.troubleshooting_steps.map(
                                (step) => (
                                  <li key={step}>{step}</li>
                                ),
                              )}
                            </ol>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Hardware Registration & Freshness Metadata Grid */}
            <div className="grid grid-cols-1 gap-4 rounded-lg border border-line bg-raised/30 p-4 sm:grid-cols-3">
              <div className="min-w-0">
                <span className="text-xs text-muted">Hardware Identity</span>
                <p className="mt-1 break-all text-sm font-semibold text-ink">
                  {machine.source_id}
                </p>
              </div>
              <div className="min-w-0">
                <span className="text-xs text-muted">Machine type</span>
                <p className="mt-1 break-words text-sm font-semibold text-ink">
                  {machine.type.replaceAll("_", " ")}
                </p>
              </div>
              <div className="min-w-0">
                <span className="text-xs text-muted">Machine Capacity</span>
                <p className="mt-1 break-words text-sm font-semibold text-ink">
                  {capacityBadge}
                </p>
              </div>
            </div>

            {/* Sensor Grid (Unavailable until provider supplies verified readings) */}
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {isWasher && (
                <>
                  <div className="rounded-lg border border-rule bg-raised/30 p-3.5">
                    <dt className="text-xs text-muted">Water level</dt>
                    <dd className="mt-1 text-lg font-bold tabular-nums text-ink">
                      Unavailable
                    </dd>
                  </div>
                  <div className="rounded-lg border border-rule bg-raised/30 p-3.5">
                    <dt className="text-xs text-muted">Temperature</dt>
                    <dd className="mt-1 text-lg font-bold tabular-nums text-ink">
                      Unavailable
                    </dd>
                  </div>
                </>
              )}
              <div className="rounded-lg border border-rule bg-raised/30 p-3.5">
                <dt className="text-xs text-muted">Spin speed</dt>
                <dd className="mt-1 text-lg font-bold tabular-nums text-ink">
                  Unavailable
                </dd>
              </div>
              <div className="rounded-lg border border-rule bg-raised/30 p-3.5">
                <dt className="text-xs text-muted">Door Interlock</dt>
                <dd className="mt-1 text-lg font-bold tabular-nums text-ink">
                  Unavailable
                </dd>
              </div>
            </dl>

            {/* Machine Testing */}
            {canTestMachine && (
              <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
                <h3 className="text-base font-semibold leading-snug text-ink">
                  Machine Testing
                </h3>

                <label className="flex w-full max-w-sm flex-col gap-2 text-sm font-medium text-ink">
                  Program for START
                  <Select
                    value={selectedStartProgram}
                    disabled={
                      !testEnabled ||
                      !isFresh ||
                      effectiveStatus !== "IDLE" ||
                      availablePrograms.length === 0
                    }
                    onChange={(e) => setSelectedStartProgram(e.target.value)}
                  >
                    <option value="">
                      {availablePrograms.length
                        ? "Select a program"
                        : "No saved programs"}
                    </option>
                    {availablePrograms.map(([id, prog]) => (
                      <option key={id} value={id}>
                        {programDisplayName(id, prog)}
                      </option>
                    ))}
                  </Select>
                </label>

                <div className="flex flex-wrap items-center gap-2.5">
                  {COMMAND_ACTIONS.map((action) => {
                    const labelText = action.replaceAll("_", " ").toUpperCase();
                    const valid =
                      action === "start"
                        ? effectiveStatus === "IDLE"
                        : action === "pause"
                          ? effectiveStatus === "RUNNING"
                          : action === "resume"
                            ? effectiveStatus === "PAUSED"
                            : ["RUNNING", "PAUSED"].includes(effectiveStatus);

                    const isStartUnavailable =
                      action === "start" && !selectedStartProgram;
                    const disabled =
                      !canControl || !valid || isStartUnavailable;

                    const variant =
                      action === "start" || action === "resume"
                        ? "primary"
                        : action === "stop"
                          ? "destructive"
                          : "secondary";

                    return (
                      <Button
                        key={action}
                        variant={variant}
                        size="sm"
                        disabled={disabled}
                        onClick={() => {
                          sendCommand(
                            action,
                            action === "start"
                              ? { program_id: selectedStartProgram }
                              : {},
                          );
                        }}
                      >
                        {labelText}
                      </Button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Recent commands (inside Tab 1 matching Pi 5) */}
            <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
              <h3 className="text-base font-semibold leading-snug text-ink">
                Recent commands
              </h3>

              <label className="flex w-full flex-col gap-2 text-sm font-medium text-ink sm:max-w-xs">
                Timeframe
                <Select
                  value={historyPeriod}
                  onChange={(e) => {
                    setHistoryPeriod(e.target.value as HistoryPeriod);
                    setHistoryPage(1);
                  }}
                >
                  <option value="today">Today</option>
                  <option value="week">Past 7 days</option>
                  <option value="biweek">Past 14 days</option>
                  <option value="month">Past 30 days</option>
                  <option value="all">All time</option>
                </Select>
              </label>

              <ul aria-live="polite" className="space-y-2">
                {!commandsLoaded ? (
                  <li className="text-sm text-muted">Loading commands</li>
                ) : commandsError ? (
                  <li className="text-sm text-warning">
                    Command history unavailable
                  </li>
                ) : pagedCommands.length === 0 ? (
                  <li className="text-sm text-muted">
                    No commands in this timeframe
                  </li>
                ) : (
                  pagedCommands.map((cmd) => (
                    <li
                      key={cmd.command_id}
                      className="min-w-0 rounded-lg border border-line bg-raised/40 p-3"
                    >
                      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div className="min-w-0">
                          <dt className="text-xs text-muted">Action</dt>
                          <dd className="mt-1 break-words text-sm text-ink">
                            {cmd.action.replaceAll("_", " ") || "Unknown"}
                          </dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="text-xs text-muted">Result</dt>
                          <dd className="mt-1 break-words text-sm text-ink">
                            {cmd.status || "Unknown"}
                          </dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="text-xs text-muted">Issued</dt>
                          <dd className="mt-1 break-words text-sm text-ink">
                            {formatDateLabel(cmd.issued_at)}
                          </dd>
                        </div>
                      </dl>
                      {cmd.reason && (
                        <p className="mt-2 text-sm text-warning">{cmd.reason}</p>
                      )}
                    </li>
                  ))
                )}
              </ul>

              <div className="flex flex-col gap-2 border-t border-rule pt-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm tabular-nums text-muted">
                  Page {clampedPage} of {totalPages}
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="subtle"
                    size="sm"
                    className="flex-1 sm:flex-initial"
                    disabled={clampedPage <= 1}
                    onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="subtle"
                    size="sm"
                    className="flex-1 sm:flex-initial"
                    disabled={clampedPage >= totalPages}
                    onClick={() =>
                      setHistoryPage((p) => Math.min(totalPages, p + 1))
                    }
                  >
                    Next
                  </Button>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* TAB 2: Statistics & Revenue */}
        {tab === "statistics" && role !== "machine_maintenance" && (
          <div className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row">
              <Select
                aria-label="Chart metric"
                fullWidth={false}
                value={statsMetric}
                onChange={(e) => setStatsMetric(e.target.value as StatsMetric)}
              >
                <option value="cycles">Completed cycles</option>
                <option value="running">Running minutes</option>
                <option value="revenue">Estimated revenue</option>
              </Select>

              <Select
                aria-label="Chart period"
                fullWidth={false}
                value={statsPeriod}
                onChange={(e) => {
                  const next = e.target.value as StatsPeriod;
                  setStatsPeriod(next);
                  loadStatistics(next);
                }}
              >
                <option value="day">Today</option>
                <option value="week">Past 7 days</option>
                <option value="biweek">Past 14 days</option>
                <option value="month">Past 30 days</option>
                <option value="all">All time</option>
              </Select>
            </div>

            <div aria-live="polite" className="space-y-4">
              {statsState === "loading" && (
                <p className="text-sm text-muted">Loading recorded cycles</p>
              )}

              {statsState === "unavailable" && (
                <p className="rounded-lg border border-warning bg-raised p-4 text-sm text-warning">
                  Recorded statistics unavailable
                </p>
              )}

              {statsState === "ready" && statsData && (
                <>
                  <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="rounded-lg border border-line bg-raised/40 p-4">
                      <dt className="text-xs text-muted">Completed cycles</dt>
                      <dd className="mt-1.5 text-2xl font-semibold leading-tight tabular-nums text-ink">
                        {statsData.summary.completed_cycles}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-line bg-raised/40 p-4">
                      <dt className="text-xs text-muted">
                        Actual running minutes
                      </dt>
                      <dd className="mt-1.5 text-2xl font-semibold leading-tight tabular-nums text-ink">
                        {(statsData.summary.running_seconds / 60).toFixed(1)}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-line bg-raised/40 p-4">
                      <dt className="text-xs text-muted">Estimated revenue</dt>
                      <dd className="mt-1.5 text-2xl font-semibold leading-tight tabular-nums text-ink">
                        RM {Number(statsData.summary.estimated_revenue_myr).toFixed(2)}
                      </dd>
                    </div>
                  </dl>

                  {!statsChartData ? (
                    <p className="rounded-lg border border-rule bg-raised p-4 text-sm text-muted">
                      No recorded cycles in this period
                    </p>
                  ) : (
                    <>
                      <MachineStatisticsChart
                        title={statsChartData.title}
                        unit={statsChartData.unit}
                        type={statsChartData.type}
                        stacked={statsChartData.stacked}
                        precision={statsChartData.precision}
                        labels={statsChartData.labels}
                        datasets={statsChartData.datasets}
                      />

                      <div className="overflow-x-auto rounded-xl border border-rule">
                        <table className="w-full min-w-96 text-sm">
                          <thead className="border-b border-rule bg-raised/40 text-xs font-medium text-muted">
                            <tr>
                              <th className="px-4 py-3 text-left font-medium">
                                Date (Malaysia)
                              </th>
                              <th className="px-4 py-3 text-right font-medium">
                                Completed cycles
                              </th>
                              <th className="px-4 py-3 text-right font-medium">
                                Stopped cycles
                              </th>
                              <th className="px-4 py-3 text-right font-medium">
                                Running minutes
                              </th>
                              <th className="px-4 py-3 text-right font-medium">
                                Estimated revenue
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-rule">
                            {statsData.series.map((row) => (
                              <tr key={row.timestamp} className="bg-surface">
                                <td className="px-4 py-3 tabular-nums text-ink">
                                  {row.timestamp}
                                </td>
                                <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap text-ink">
                                  {row.cycles}
                                </td>
                                <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap text-ink">
                                  {row.stopped}
                                </td>
                                <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap text-ink">
                                  {(row.running_seconds / 60).toFixed(1)}
                                </td>
                                <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap text-ink">
                                  RM {Number(row.revenue_myr).toFixed(2)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}

                  {statsData.summary.stopped +
                    statsData.summary.faulted +
                    statsData.summary.interrupted >
                    0 && (
                      <p className="text-xs text-muted">
                        {statsData.summary.stopped +
                          statsData.summary.faulted +
                          statsData.summary.interrupted}{" "}
                        other recorded attempts are excluded from completed cycles
                        and estimated revenue.
                      </p>
                    )}
                </>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: Programs Catalog */}
        {tab === "programs" && (
          <div className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-base font-semibold leading-snug text-ink">Saved programs</h3>
              {isOperator && (
                <Button
                  variant="primary"
                  size="sm"
                  fullWidthOnMobile
                  disabled={
                    !enabled ||
                    !isFresh ||
                    effectiveStatus !== "IDLE" ||
                    availablePrograms.length >= 6
                  }
                  onClick={() => openProgramForm(null)}
                >
                  Add program
                </Button>
              )}
            </div>

            {availablePrograms.length === 0 ? (
              <p className="text-sm text-muted">
                No verified program data is available.
              </p>
            ) : (
              <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {availablePrograms.map(([id, saved]) => (
                  <li
                    key={id}
                    className="rounded-lg border border-rule bg-raised/40 p-4 text-sm text-ink"
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <h4 className="text-sm font-semibold leading-snug text-ink">
                        {programDisplayName(id, saved)}
                      </h4>
                      {isOperator && (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={
                              !enabled || !isFresh || effectiveStatus !== "IDLE" || savingProgram
                            }
                            onClick={() => openProgramForm(id)}
                          >
                            Edit
                          </Button>
                          {/^p_[a-f0-9]{12}$/.test(id) && (
                            <Button
                              variant="destructive-subtle"
                              size="sm"
                              disabled={
                                !enabled || !isFresh || effectiveStatus !== "IDLE" || savingProgram
                              }
                              onClick={() =>
                                handleDeleteProgram(id, programDisplayName(id, saved))
                              }
                            >
                              Delete
                            </Button>
                          )}
                        </div>
                      )}
                    </div>

                    <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {isOperator && (
                        <div>
                          <dt className="text-xs text-muted">Cycle rate</dt>
                          <dd className="text-sm tabular-nums text-ink">
                            RM {String(saved.price_myr ?? "Unknown")}
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt className="text-xs text-muted">Cycle time</dt>
                        <dd className="text-sm tabular-nums text-ink">
                          {String(saved.duration_seconds ?? "Unknown")} seconds
                        </dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* TAB 4: Parameters (matching Pi 5 11-category sub-tabs + vendor reference) */}
        {tab === "parameters" && (
          <div className="space-y-5">
            {/* Sub-tabs Bar */}
            <div
              role="tablist"
              aria-label="Vendor parameter categories"
              className="flex flex-wrap gap-2 border-b border-rule pb-3"
            >
              {VENDOR_PARAMETER_GROUPS.map(([gKey, gLabel]) => {
                const active = activeParamGroup === gKey;
                return (
                  <Button
                    key={gKey}
                    variant={active ? "primary" : "subtle"}
                    size="sm"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveParamGroup(gKey)}
                  >
                    {gLabel}
                  </Button>
                );
              })}
            </div>

            {/* Active Vendor Group Pane */}
            <div className="space-y-4 rounded-xl border border-line bg-surface p-5">
              <div className="border-b border-rule pb-3">
                <h3 className="text-base font-semibold leading-snug text-ink">
                  {VENDOR_GROUP_SPECS[activeParamGroup].title}
                </h3>
              </div>
              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {VENDOR_GROUP_SPECS[activeParamGroup].items.map(
                  ([dtLabel, ddVal, isDisabled]) => (
                    <div
                      key={dtLabel}
                      className="rounded-lg border border-rule bg-raised/30 p-3"
                    >
                      <dt className="text-xs text-muted">{dtLabel}</dt>
                      <dd
                        className={
                          isDisabled
                            ? "mt-1 text-sm font-semibold text-faint line-through"
                            : "mt-1 text-sm font-semibold text-ink"
                        }
                      >
                        {ddVal}
                      </dd>
                    </div>
                  ),
                )}
              </dl>
            </div>

            {/* Collapsible Vendor Parameter Reference Catalog */}
            <details className="mt-4 border-t border-rule pt-4">
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink focus-visible:outline-2 focus-visible:outline-accent">
                Vendor parameter reference
              </summary>
              <p className="mt-2 text-xs text-muted">
                Unverified vendor fields are unavailable.
              </p>
              <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
                {Object.entries(VENDOR_PARAMETER_REFERENCE).map(
                  ([group, fieldsList]) => (
                    <section
                      key={group}
                      className="min-w-0 rounded-lg border border-rule bg-raised/40 p-4"
                    >
                      <h4 className="text-sm font-semibold leading-snug text-ink">
                        {group}
                      </h4>
                      <ul className="mt-2 space-y-1">
                        {fieldsList.map((field) => (
                          <li
                            key={field}
                            className="break-words text-xs text-muted"
                          >
                            {field}: unavailable
                          </li>
                        ))}
                      </ul>
                    </section>
                  ),
                )}
              </div>
            </details>
          </div>
        )}
          </div>
        </div>
      </div>

      <ProgramEditorModal
        open={editorOpen && isOperator}
        machine={machine}
        creatingProgram={creatingProgram}
        editingProgramId={editingProgramId}
        selectedProgramRecord={selectedProgramRecord}
        settings={settings}
        canEditSettings={canEditSettings}
        savingProgram={savingProgram}
        onSubmit={handleSaveProgram}
        onClose={() => setEditorOpen(false)}
      />

      {(() => {
        if (!pendingConfirm) return null;

        let tone: ConfirmDialogTone = "accent";
        let title = "Confirm action";
        let description: React.ReactNode = "";
        let confirmLabel = "Confirm";
        let confirmDisabled = false;
        let details: ConfirmDialogDetail[] | undefined;

        if (pendingConfirm.kind === "start") {
          const programName = programDisplayName(
            pendingConfirm.programId,
            programsMap[pendingConfirm.programId],
          );
          tone = "warning";
          title = "Confirm Machine Start";
          description = (
            <>
              Ensure <span className="font-semibold text-ink">{machine.label}</span> is
              completely clear, no items or hands obstruct the drum, and the door
              is securely closed before starting{" "}
              <span className="font-semibold text-ink">{programName}</span>.
            </>
          );
          confirmLabel = "Confirm & Start";
          confirmDisabled = !canControl || !pendingConfirm.programId;
        } else if (pendingConfirm.kind === "command") {
          const isStop = pendingConfirm.action === "stop";
          const actionText = pendingConfirm.action.replaceAll("_", " ");
          const verbMap: Record<typeof pendingConfirm.action, string> = {
            pause: "Pause",
            resume: "Resume",
            stop: "Stop",
            clear_fault: "Clear Fault",
          };
          const verb = verbMap[pendingConfirm.action];
          tone = isStop ? "destructive" : "accent";
          title = `Confirm ${verb}`;
          description = (
            <>
              Send <span className="font-semibold text-ink">{actionText}</span> command to{" "}
              <span className="font-semibold text-ink">{machine.label}</span>?
            </>
          );
          confirmLabel = `Confirm & ${verb}`;
          confirmDisabled = !canControl;
        } else {
          tone = "destructive";
          title = "Delete Custom Program";
          description = (
            <>
              Delete custom program{" "}
              <span className="font-semibold text-ink">
                {pendingConfirm.programLabel}
              </span>{" "}
              from <span className="font-semibold text-ink">{machine.label}</span>?
            </>
          );
          details = [
            { label: "Machine", value: machine.label },
            { label: "Program", value: pendingConfirm.programLabel },
          ];
          confirmLabel = "Delete Program";
          confirmDisabled = savingProgram;
        }

        const handleConfirm = () => {
          const current = pendingConfirm;
          setPendingConfirm(null);
          if (current.kind === "start") {
            executeCommand("start", { program_id: current.programId });
          } else if (current.kind === "command") {
            executeCommand(current.action, current.args);
          } else {
            void executeDeleteProgram(current.programId, current.programLabel);
          }
        };

        return (
          <ConfirmDialog
            open
            tone={tone}
            title={title}
            description={description}
            details={details}
            confirmLabel={confirmLabel}
            confirmDisabled={confirmDisabled}
            onCancel={() => setPendingConfirm(null)}
            onConfirm={handleConfirm}
          />
        );
      })()}
    </dialog>
  );
}

export type LpgStatsMetric = "gas_ppm" | "fuel_kg" | "environment";
export type LpgStatsPeriod = LpgStatisticsPeriod;

export interface LpgDetailModalProps {
  device: SafetyNodeDevice | null;
  branchId: string;
  alertSettings?: LpgAlertSettings | null;
  actorName?: string;
  onFetchStatistics?: (
    sourceId: string,
    period: LpgStatisticsPeriod,
  ) => Promise<LpgStatisticsPayload | null>;
  onOpenServiceModal?: (
    device: SafetyNodeDevice,
    initialOption?: LpgMaintenanceOption,
  ) => void;
  onBuzzerUpdated?: () => Promise<void> | void;
  onDeviceRenamed?: (sourceId: string, label: string) => void;
  onClose: () => void;
}

const LPG_METRIC_OPTIONS: ReadonlyArray<TimeframeOption<LpgStatsMetric>> = [
  { value: "fuel_kg", label: "Gas Level (kg)" },
  { value: "gas_ppm", label: "Gas Concentration (PPM)" },
  { value: "environment", label: "Temperature & Humidity" },
];

const LPG_PERIOD_OPTIONS: ReadonlyArray<TimeframeOption<LpgStatsPeriod>> = [
  { value: "day", label: "Today" },
  { value: "week", label: "Past 7 days" },
  { value: "biweek", label: "Past 14 days" },
  { value: "month", label: "Past 30 days" },
  { value: "all", label: "All time" },
];

function formatLpgMetric(value: number | null | undefined, digits = 1): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-GB", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function LpgDetailModal({
  device,
  branchId,
  alertSettings,
  actorName,
  onFetchStatistics,
  onOpenServiceModal,
  onBuzzerUpdated,
  onDeviceRenamed,
  onClose,
}: LpgDetailModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [metric, setMetric] = useState<LpgStatsMetric>("fuel_kg");
  const [period, setPeriod] = useState<LpgStatsPeriod>("day");
  const [statsData, setStatsData] = useState<LpgStatisticsPayload | null>(null);
  const [statsState, setStatsState] = useState<"loading" | "ready" | "unavailable">("loading");

  const deviceSourceId = device?.source_id ?? null;
  const latestRecordId = device?.observation?.record_id ?? null;

  useEffect(() => {
    const node = dialogRef.current;
    if (!deviceSourceId) {
      if (node?.open) node.close();
      return;
    }
    if (node && !node.open) {
      node.showModal();
    }
  }, [deviceSourceId]);

  useEffect(() => {
    if (!deviceSourceId) return;
    let cancelled = false;
    async function loadLpgStatistics() {
      if (!deviceSourceId || !onFetchStatistics) {
        setStatsData(null);
        setStatsState("unavailable");
        return;
      }
      try {
        const payload = await onFetchStatistics(deviceSourceId, period);
        if (cancelled) return;
        if (!payload) {
          setStatsData(null);
          setStatsState("unavailable");
        } else {
          setStatsData(payload);
          setStatsState("ready");
        }
      } catch {
        if (cancelled) return;
        setStatsData(null);
        setStatsState("unavailable");
      }
    }
    void loadLpgStatistics();
    return () => {
      cancelled = true;
    };
  }, [deviceSourceId, period, latestRecordId, onFetchStatistics]);

  if (!device) {
    return <dialog ref={dialogRef} className="hidden" />;
  }

  const observation = device.observation;
  const isFresh = observation?.freshness === "fresh";
  const isMaintenance = Boolean(
    device.operating_mode === "maintenance" ||
      device.maintenance_mode ||
      device.status === "maintenance",
  );
  const maintSession = device.maintenance_session ?? null;
  const isTankSwapSession =
    !maintSession?.session_kind || maintSession.session_kind === "tank_swap";
  const activeIncidentsCount =
    typeof device.active_incidents_count === "number"
      ? device.active_incidents_count
      : 0;

  const operatingMode =
    device.operating_mode ??
    (isMaintenance
      ? "maintenance"
      : isFresh &&
          typeof observation?.values.lpg_percent === "number" &&
          observation.values.lpg_percent < 15
        ? "low"
        : isFresh
          ? "online"
          : "offline");

  const statusMeta =
    operatingMode === "maintenance"
      ? {
          label: "Maintenance",
          className: "border-warning/30 bg-raised text-warning",
        }
      : operatingMode === "low"
        ? {
            label: "Low — Replace soon",
            className: "border-warning/40 bg-warning/10 text-warning",
          }
        : operatingMode === "online"
          ? {
              label: "Online",
              className: "border-positive/30 bg-positive/10 text-positive",
            }
          : {
              label: "Offline",
              className: "border-line bg-raised text-muted",
            };

  const gasInfo = device.gas_interpretation;
  const liveGasPpm =
    isFresh && typeof observation?.values.estimated_ppm === "number"
      ? observation.values.estimated_ppm
      : isFresh && typeof gasInfo?.estimated_ppm === "number"
        ? gasInfo.estimated_ppm
        : null;
  const liveFuelKg =
    isFresh && typeof observation?.values.lpg_weight_kg === "number"
      ? observation.values.lpg_weight_kg
      : null;
  const liveFuelPct =
    isFresh && typeof observation?.values.lpg_percent === "number"
      ? observation.values.lpg_percent
      : null;
  const liveTemp =
    isFresh && typeof observation?.values.temperature === "number"
      ? observation.values.temperature
      : null;
  const liveHumidity =
    isFresh && typeof observation?.values.humidity === "number"
      ? observation.values.humidity
      : null;

  const gasTileClass =
    gasInfo?.gas_condition === "critical"
      ? "text-negative"
      : gasInfo?.gas_condition === "warning"
        ? "text-warning"
        : "text-ink";

  const populatedRows = (statsData?.series ?? []).filter((row) => row.sample_count > 0);
  const chartLabels = (statsData?.series ?? []).map((row) => row.label);

  const chartView = (() => {
    const seriesRows = statsData?.series ?? [];
    if (seriesRows.length === 0) return null;

    if (metric === "gas_ppm") {
      const values = seriesRows.map((row) => row.avg_gas_ppm);
      const hasData = values.some((v) => v !== null);
      return {
        hasData,
        emptyMessage: !gasInfo?.ppm_calibrated
          ? "Gas baseline calibration is required before estimated PPM history can be plotted."
          : "No calibrated gas PPM readings recorded in this period.",
        title: "Estimated gas concentration",
        unit: "ppm",
        precision: 1,
        showLegend: false,
        yAxes: undefined,
        datasets: [
          {
            label: "Estimated LPG (ppm)",
            data: values,
            token: "accent" as ChartTokenName,
            fill: true,
            spanGaps: true,
          },
        ],
      };
    }

    if (metric === "fuel_kg") {
      const values = seriesRows.map((row) => row.avg_lpg_weight_kg);
      const hasData = values.some((v) => v !== null);
      return {
        hasData,
        emptyMessage: "No verified fuel weight readings recorded in this period.",
        title: "Reported LPG fuel level",
        unit: "kg",
        precision: 2,
        showLegend: false,
        yAxes: undefined,
        datasets: [
          {
            label: "Reported fuel (kg)",
            data: values,
            token: "positive" as ChartTokenName,
            fill: true,
            spanGaps: true,
          },
        ],
      };
    }

    const tempValues = seriesRows.map((row) => row.avg_temperature);
    const humValues = seriesRows.map((row) => row.avg_humidity);
    const hasData =
      tempValues.some((v) => v !== null) || humValues.some((v) => v !== null);
    return {
      hasData,
      emptyMessage: "No verified temperature or humidity readings recorded in this period.",
      title: "Temperature & humidity",
      unit: "°C",
      precision: 1,
      showLegend: true,
      yAxes: [
        {
          id: "yTemp",
          position: "left" as const,
          unit: "°C",
          title: "Temp (°C)",
          precision: 1,
          beginAtZero: false,
        },
        {
          id: "yHum",
          position: "right" as const,
          unit: "%",
          title: "Humidity (%)",
          precision: 1,
          beginAtZero: true,
          suggestedMax: 100,
        },
      ],
      datasets: [
        {
          label: "Temperature (°C)",
          data: tempValues,
          token: "warning" as ChartTokenName,
          yAxisID: "yTemp",
          spanGaps: true,
        },
        {
          label: "Humidity (%)",
          data: humValues,
          token: "positive" as ChartTokenName,
          yAxisID: "yHum",
          spanGaps: true,
        },
      ],
    };
  })();

  return (
    <dialog
      ref={dialogRef}
      onClick={(event) => {
        if (event.target === dialogRef.current) {
          onClose();
        }
      }}
      onClose={onClose}
      aria-labelledby={`lpg-detail-title-${device.source_id}`}
      className="fixed inset-0 z-50 m-auto hidden h-11/12 w-11/12 max-w-none flex-col overflow-hidden rounded-xl border border-line bg-surface p-4 text-ink shadow-2xl backdrop:bg-canvas/80 open:flex sm:p-6"
    >
      {/* Modal Header */}
      <div className="flex items-start justify-between gap-4 border-b border-rule pb-4">
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-line bg-raised/60">
            <Flame className="size-6 text-warning" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <EditableDeviceTitle
              titleId={`lpg-detail-title-${device.source_id}`}
              sourceId={device.source_id}
              label={device.label}
              toastPrefix="lpg-rename"
              successSubject="LPG node"
              badge={
                <span
                  className={`inline-flex shrink-0 items-center rounded-lg border px-2.5 py-0.5 text-xs font-medium ${statusMeta.className}`}
                >
                  {statusMeta.label}
                </span>
              }
              onSave={(cleaned) => saveLpgNodeLabel(branchId, device.source_id, cleaned)}
              onSaved={(savedLabel) => onDeviceRenamed?.(device.source_id, savedLabel)}
            />
            <dl className="mt-1.5 grid grid-cols-1 gap-x-6 gap-y-1 text-xs text-muted sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="sr-only">Device type</dt>
                <dd className="truncate">lpg edge node</dd>
              </div>
              <div className="min-w-0">
                <dt className="sr-only">Hardware ID</dt>
                <dd className="truncate font-semibold tabular-nums text-ink">
                  ID: {device.source_id}
                </dd>
              </div>
            </dl>
          </div>
        </div>

        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label="Close modal"
        >
          <X className="size-5" aria-hidden="true" />
        </Button>
      </div>

      {activeIncidentsCount > 0 && (
        <div
          role="alert"
          className="mt-4 flex shrink-0 flex-col gap-3 rounded-lg border border-negative/40 bg-negative/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-center gap-2.5 text-sm font-medium text-ink">
            <AlertTriangle className="size-4 shrink-0 text-negative" aria-hidden="true" />
            <span>
              Device has {activeIncidentsCount} active{" "}
              {activeIncidentsCount === 1 ? "incident" : "incidents"}.
            </span>
          </div>
          <LinkButton
            href={`/branches/${branchId}/incidents`}
            variant="primary"
            size="sm"
            fullWidthOnMobile
            className="shrink-0"
          >
            <span>View Incidents</span>
            <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
          </LinkButton>
        </div>
      )}

      {/* Modal Body */}
      <div className="mt-4 min-h-0 flex-1 space-y-5 overflow-y-auto">
        {/* Live Readings Summary KPI Tiles */}
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-line bg-raised/40 p-4">
            <dt className="text-xs text-muted">Estimated gas</dt>
            <dd className={`mt-1.5 text-2xl font-semibold leading-tight tabular-nums ${gasTileClass}`}>
              {!gasInfo?.ppm_calibrated
                ? "Baseline needed"
                : liveGasPpm !== null
                  ? `${formatLpgMetric(liveGasPpm, liveGasPpm < 100 ? 1 : 0)} ppm`
                  : "—"}
            </dd>
          </div>
          <div className="rounded-lg border border-line bg-raised/40 p-4">
            <dt className="text-xs text-muted">Reported fuel level</dt>
            <dd className="mt-1.5 text-2xl font-semibold leading-tight tabular-nums text-ink">
              {isMaintenance
                ? isTankSwapSession
                  ? "Paused (Tank swap)"
                  : "Paused"
                : liveFuelKg !== null
                  ? `${formatLpgMetric(liveFuelKg, 2)} kg${
                      liveFuelPct !== null ? ` (${formatLpgMetric(liveFuelPct, 1)}%)` : ""
                    }`
                  : "—"}
            </dd>
          </div>
          <div className="rounded-lg border border-line bg-raised/40 p-4">
            <dt className="text-xs text-muted">Temperature</dt>
            <dd className="mt-1.5 text-2xl font-semibold leading-tight tabular-nums text-ink">
              {liveTemp !== null ? `${formatLpgMetric(liveTemp, 1)} °C` : "—"}
            </dd>
          </div>
          <div className="rounded-lg border border-line bg-raised/40 p-4">
            <dt className="text-xs text-muted">Humidity</dt>
            <dd className="mt-1.5 text-2xl font-semibold leading-tight tabular-nums text-ink">
              {liveHumidity !== null ? `${formatLpgMetric(liveHumidity, 1)}%` : "—"}
            </dd>
          </div>
        </dl>

        {/* Statistics & Telemetry Charts */}
        <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <TimeframeSelect
                ariaLabel="Reading series"
                value={metric}
                options={LPG_METRIC_OPTIONS}
                onChange={setMetric}
              />
              <TimeframeSelect
                ariaLabel="Chart timeframe"
                value={period}
                options={LPG_PERIOD_OPTIONS}
                onChange={(nextPeriod) => {
                  setStatsState("loading");
                  setPeriod(nextPeriod);
                }}
              />
            </div>

            {statsState === "ready" && statsData && (
              <dl className="grid grid-cols-2 gap-4 text-xs sm:flex sm:items-center">
                <div className="min-w-0">
                  <dt className="text-muted">Samples</dt>
                  <dd className="font-semibold tabular-nums text-ink">
                    {statsData.summary.sample_count}
                  </dd>
                </div>
                {metric === "gas_ppm" && (
                  <div className="min-w-0">
                    <dt className="text-muted">Peak gas</dt>
                    <dd className="font-semibold tabular-nums text-ink">
                      {statsData.summary.peak_gas_ppm !== null
                        ? `${formatLpgMetric(statsData.summary.peak_gas_ppm, 1)} ppm`
                        : "—"}
                    </dd>
                  </div>
                )}
              </dl>
            )}
          </div>

          <div aria-live="polite" className="space-y-4">
            {statsState === "loading" && (
              <p className="text-sm text-muted">Loading telemetry readings</p>
            )}

            {statsState === "unavailable" && (
              <p className="rounded-lg border border-warning bg-raised p-4 text-sm text-warning">
                Recorded telemetry statistics unavailable
              </p>
            )}

            {statsState === "ready" && statsData && (
              <>
                {!chartView || !chartView.hasData ? (
                  <p className="rounded-lg border border-rule bg-raised p-4 text-sm text-muted">
                    {chartView?.emptyMessage ?? "No recorded readings in this period"}
                  </p>
                ) : (
                  <MachineStatisticsChart
                    title={chartView.title}
                    unit={chartView.unit}
                    type="line"
                    showLegend={chartView.showLegend}
                    precision={chartView.precision}
                    labels={chartLabels}
                    datasets={chartView.datasets}
                    yAxes={chartView.yAxes}
                  />
                )}

                {populatedRows.length > 0 && (
                  <div className="overflow-x-auto rounded-xl border border-rule">
                    <table className="w-full min-w-96 text-sm">
                      <thead className="border-b border-rule bg-raised/40 text-xs font-medium text-muted">
                        <tr>
                          <th className="px-4 py-3 text-left font-medium">
                            Time (Malaysia)
                          </th>
                          <th className="px-4 py-3 text-right font-medium">
                            Avg Gas (ppm)
                          </th>
                          <th className="px-4 py-3 text-right font-medium">
                            Avg Fuel (kg)
                          </th>
                          <th className="px-4 py-3 text-right font-medium">
                            Avg Temp (°C)
                          </th>
                          <th className="px-4 py-3 text-right font-medium">
                            Avg Humidity (%)
                          </th>
                          <th className="px-4 py-3 text-right font-medium">
                            Samples
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-rule">
                        {[...populatedRows].reverse().slice(0, 30).map((row) => (
                          <tr key={row.bucket} className="bg-surface">
                            <td className="px-4 py-3 tabular-nums text-ink">
                              {row.label}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap text-ink">
                              {formatLpgMetric(row.avg_gas_ppm, 1)}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap text-ink">
                              {formatLpgMetric(row.avg_lpg_weight_kg, 2)}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap text-ink">
                              {formatLpgMetric(row.avg_temperature, 1)}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap text-ink">
                              {formatLpgMetric(row.avg_humidity, 1)}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap text-ink">
                              {row.sample_count}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        {/* Direct Local Buzzer Alarm Settings (no maintenance mode required) */}
        <LpgBuzzerSettingsSection
          branchId={branchId}
          device={device}
          alertSettings={alertSettings}
          actorName={actorName}
          onOpenGasCalibration={
            onOpenServiceModal
              ? () => onOpenServiceModal(device, "gas_calibration")
              : undefined
          }
          onUpdated={onBuzzerUpdated}
        />

        {/* Dedicated Maintenance / Log Service Section */}
        <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h3 className="text-base font-semibold leading-snug text-ink">
              Maintenance / Log Service
            </h3>
            {onOpenServiceModal && (
              <Button
                variant={isMaintenance ? "primary" : "secondary"}
                size="sm"
                fullWidthOnMobile
                onClick={() =>
                  onOpenServiceModal(
                    device,
                    maintSession?.session_kind === "tank_swap" ? "swap_tank" : undefined,
                  )
                }
              >
                <Wrench className="size-4 shrink-0" aria-hidden="true" />
                <span>
                  {isMaintenance
                    ? "Complete maintenance & log"
                    : "Maintenance / Log service"}
                </span>
              </Button>
            )}
          </div>

          {isMaintenance && (
            <div
              role="status"
              className="rounded-lg border border-warning/40 bg-warning/10 p-3.5 text-sm"
            >
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="min-w-0">
                  <dt className="text-xs text-muted">Maintenance state</dt>
                  <dd className="mt-1 font-semibold text-warning">
                    {isTankSwapSession ? "Paused (Tank swap)" : "Paused (Maintenance)"}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs text-muted">Started by</dt>
                  <dd className="mt-1 truncate font-semibold text-ink">
                    {maintSession?.started_by || "Local staff"}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs text-muted">Service note</dt>
                  <dd className="mt-1 truncate text-ink">
                    {maintSession?.service_note || "Telemetry alerts paused"}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          {onOpenServiceModal && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <Button
                variant="subtle"
                size="sm"
                fullWidthOnMobile
                onClick={() => onOpenServiceModal(device, "swap_tank")}
              >
                <Wrench className="size-4 shrink-0 text-warning" aria-hidden="true" />
                <span>Tank swap</span>
              </Button>
              <Button
                variant="subtle"
                size="sm"
                fullWidthOnMobile
                onClick={() => onOpenServiceModal(device, "gas_calibration")}
              >
                <Flame className="size-4 shrink-0 text-accent" aria-hidden="true" />
                <span>Gas calibration</span>
              </Button>
              <Button
                variant="subtle"
                size="sm"
                fullWidthOnMobile
                onClick={() => onOpenServiceModal(device, "set_tare_weight")}
              >
                <Scale className="size-4 shrink-0 text-positive" aria-hidden="true" />
                <span>Set tare weight</span>
              </Button>
            </div>
          )}
        </section>
      </div>
    </dialog>
  );
}

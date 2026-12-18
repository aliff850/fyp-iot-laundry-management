"use server";

import { revalidatePath } from "next/cache";
import {
  createBranchMaintenanceSchedule,
  createDeviceMaintenanceLog,
  createMachineMaintenanceLog,
  deleteBranchMaintenanceSchedule,
  deleteMachineImage,
  getBranchMaintenanceLogs,
  getBranchMaintenanceSchedules,
  getRemoteMachines,
  getRemoteMachineStatistics,
  getRemoteMachineCommands,
  issueRemoteMachineCommand,
  uploadMachineImage,
  type MaintenanceLogCreateInput,
  type MaintenanceLogItem,
  type MaintenanceLogsPage,
  type MaintenanceScheduleItem,
  type MaintenanceScheduleMachine,
  type RemoteMachine,
  type RemoteMachineCommand,
  type RemoteMachineCommandAction,
  type RemoteMachineUsage,
  sendMachineCommand,
  updateMachineLabel,
  updateMachineParameters,
  type MachineItem,
  type MachineParameters,
} from "@/lib/auth/business";
import type { MachineStatisticsPayload } from "@/components/workspace/machines/MachineDetailModal";

export async function refreshRemoteMachines(branchId: string) {
  return getRemoteMachines(branchId);
}

export async function refreshRemoteMachineStatistics(
  branchId: string,
  sourceId: string,
  period: "day" | "week" | "biweek" | "month" | "all",
) {
  return getRemoteMachineStatistics<MachineStatisticsPayload>(branchId, sourceId, period);
}

export async function refreshRemoteMachineCommands(branchId: string, sourceId: string) {
  return getRemoteMachineCommands(branchId, sourceId);
}

export async function requestRemoteMachineCommand(branchId: string, sourceId: string,
  requestId: string, action: RemoteMachineCommandAction,
  args: Record<string, unknown> = {}) {
  return issueRemoteMachineCommand(branchId, sourceId, requestId, action, args);
}

export async function loadBranchMaintenanceLogs(
  branchId: string,
  options?: {
    domain?: "machine" | "lpg";
    source_id?: string;
    incident_id?: string;
    error_code?: string;
    search?: string;
    page?: number;
    page_size?: number;
  },
) {
  return getBranchMaintenanceLogs(branchId, options);
}

export async function submitDeviceMaintenanceLog(
  branchId: string,
  sourceId: string,
  payload: MaintenanceLogCreateInput,
) {
  const result = await createDeviceMaintenanceLog(branchId, sourceId, payload);
  if (result.ok) {
    revalidatePath(`/branches/${branchId}/machines`);
    revalidatePath(`/branches/${branchId}/lpg`);
    revalidatePath(`/branches/${branchId}/maintenance`);
    revalidatePath(`/branches/${branchId}/incidents`);
    if (payload.incident_id) {
      revalidatePath(`/branches/${branchId}/incidents/${payload.incident_id}`);
    }
    revalidatePath(`/branches/${branchId}/overview`);
  }
  return result;
}

export async function submitMachineMaintenanceLog(
  branchId: string,
  sourceId: string,
  payload: MaintenanceLogCreateInput,
) {
  const result = await createMachineMaintenanceLog(branchId, sourceId, payload);
  if (result.ok) {
    revalidatePath(`/branches/${branchId}/machines`);
    revalidatePath(`/branches/${branchId}/maintenance`);
    revalidatePath(`/branches/${branchId}/overview`);
  }
  return result;
}

export async function refreshMaintenanceSchedules(branchId: string) {
  return getBranchMaintenanceSchedules(branchId);
}

export async function saveMaintenanceSchedule(
  branchId: string,
  payload: { start_date: string; interval_days: number; machine_source_ids: string[] },
) {
  const result = await createBranchMaintenanceSchedule(branchId, payload);
  if (result.ok) {
    revalidatePath(`/branches/${branchId}/machines`);
  }
  return result;
}

export async function removeMaintenanceSchedule(
  branchId: string,
  scheduleId: string,
) {
  const result = await deleteBranchMaintenanceSchedule(branchId, scheduleId);
  if (result.ok) {
    revalidatePath(`/branches/${branchId}/machines`);
  }
  return result;
}

export async function saveMachineImage(
  branchId: string,
  sourceId: string,
  payload: { content_type: "image/png" | "image/jpeg" | "image/webp"; data_base64: string },
) {
  const result = await uploadMachineImage(branchId, sourceId, payload);
  if (result.ok) {
    revalidatePath(`/branches/${branchId}/machines`);
  }
  return result;
}

export async function removeMachineImage(
  branchId: string,
  sourceId: string,
) {
  const result = await deleteMachineImage(branchId, sourceId);
  if (result.ok) {
    revalidatePath(`/branches/${branchId}/machines`);
  }
  return result;
}

export async function saveMachineLabel(
  branchId: string,
  sourceId: string,
  label: string,
) {
  const result = await updateMachineLabel(branchId, sourceId, label);
  if (result.ok) {
    revalidatePath(`/branches/${branchId}/machines`);
    revalidatePath(`/branches/${branchId}/overview`);
  }
  return result;
}

export type {
  MaintenanceLogCreateInput,
  MaintenanceLogItem,
  MaintenanceLogsPage,
  MaintenanceScheduleItem,
  MaintenanceScheduleMachine,
  RemoteMachine,
  RemoteMachineCommand,
  RemoteMachineCommandAction,
  RemoteMachineUsage,
};

export type MachineActionResponse = {
  success: boolean;
  message?: string;
  machine?: MachineItem;
};

export async function executeMachineCommand(
  branchId: string,
  machineId: string,
  command: "start" | "pause" | "resume" | "stop" | "unlock"
): Promise<MachineActionResponse> {
  const result = await sendMachineCommand(branchId, machineId, command);
  if (!result.ok) {
    return {
      success: false,
      message: result.message || "Failed to execute machine command.",
    };
  }

  revalidatePath(`/branches/${branchId}/machines`);
  revalidatePath(`/branches/${branchId}/overview`);
  return {
    success: true,
    machine: result.value,
  };
}

export async function saveMachineParameters(
  branchId: string,
  machineId: string,
  params: Partial<MachineParameters>
): Promise<MachineActionResponse> {
  const result = await updateMachineParameters(branchId, machineId, params);
  if (!result.ok) {
    return {
      success: false,
      message: result.message || "Failed to update machine parameters.",
    };
  }

  revalidatePath(`/branches/${branchId}/machines`);
  revalidatePath(`/branches/${branchId}/overview`);
  return {
    success: true,
    machine: result.value,
  };
}

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const updateLpgAlertSettingsMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/business", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/business")>();
  return {
    ...actual,
    updateLpgAlertSettings: updateLpgAlertSettingsMock,
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { updateBranchLpgAlertSettings } from "@/app/branches/[branchId]/lpg/actions";
import { validateAlertSettingsDraft } from "@/components/workspace/lpg/LpgAlertSettingsSection";

describe("Branch-wide LPG Warning Alert Settings", () => {
  it("validates universal ppm and kg thresholds without coupling to any cylinder capacity", () => {
    const valid = validateAlertSettingsDraft({
      gasWarnPpm: "35",
      gasCritPpm: "140",
      lowWarnKg: "25.5",
      lowCritKg: "5.1",
    });
    expect(valid).toEqual({
      ok: true,
      values: {
        gas_warn_ppm: 35,
        gas_crit_ppm: 140,
        low_lpg_warn_kg: 25.5,
        low_lpg_crit_kg: 5.1,
      },
    });

    const invalidComparison = validateAlertSettingsDraft({
      gasWarnPpm: "120",
      gasCritPpm: "80",
      lowWarnKg: "2.0",
      lowCritKg: "2.5",
    });
    expect(invalidComparison.ok).toBe(false);
    if (!invalidComparison.ok) {
      expect(invalidComparison.errors.gasCritPpm).toBeTruthy();
      expect(invalidComparison.errors.lowCritKg).toBeTruthy();
    }
  });

  it("renders branch-wide Warning alert settings unconditionally under LpgSafetyPanel and keeps calibration module free of alert limits", () => {
    const workspaceSrc = fs.readFileSync(
      path.resolve(process.cwd(), "components/workspace/lpg/LpgWorkspaceView.tsx"),
      "utf8",
    );
    const panelIdx = workspaceSrc.indexOf("<LpgSafetyPanel");
    const settingsIdx = workspaceSrc.indexOf("<LpgAlertSettingsSection");
    const detailModalIdx = workspaceSrc.indexOf("<LpgDetailModal");
    const serviceModalIdx = workspaceSrc.indexOf("<ServiceAndIncidentModal");

    expect(panelIdx).toBeGreaterThan(-1);
    expect(settingsIdx).toBeGreaterThan(panelIdx);
    expect(detailModalIdx).toBeGreaterThan(settingsIdx);
    expect(serviceModalIdx).toBeGreaterThan(detailModalIdx);
    expect(workspaceSrc).toContain("initialSettings={snapshot.alert_settings ?? null}");

    const sectionSrc = fs.readFileSync(
      path.resolve(process.cwd(), "components/workspace/lpg/LpgAlertSettingsSection.tsx"),
      "utf8",
    );
    expect(sectionSrc).not.toContain("devices.map");
    expect(sectionSrc).not.toContain("devices.length");
    expect(sectionSrc).not.toContain("source_id");

    const calibrationSrc = fs.readFileSync(
      path.resolve(process.cwd(), "components/workspace/lpg/LpgGasCalibrationModule.tsx"),
      "utf8",
    );
    expect(calibrationSrc).not.toContain("Warning alert (ppm)");
    expect(calibrationSrc).not.toContain("Critical alert (ppm)");
    expect(calibrationSrc).not.toContain("Save alert limits");
    expect(calibrationSrc).not.toContain("gas_warn_ppm");
    expect(calibrationSrc).not.toContain("gas_crit_ppm");
  });

  it("validates branch UUID before calling branch-wide updateLpgAlertSettings server action", async () => {
    const badResult = await updateBranchLpgAlertSettings("not-a-uuid", {
      gas_warn_ppm: 25,
      gas_crit_ppm: 90,
      low_lpg_warn_kg: 3.0,
      low_lpg_crit_kg: 1.0,
    });
    expect(badResult.ok).toBe(false);
    expect(updateLpgAlertSettingsMock).not.toHaveBeenCalled();

    updateLpgAlertSettingsMock.mockResolvedValueOnce({
      ok: true,
      value: {
        branch_id: "44444444-4444-4444-4444-444444444444",
        alert_settings: {
          gas_warn_ppm: 30,
          gas_crit_ppm: 120,
          low_lpg_warn_kg: 3.5,
          low_lpg_crit_kg: 1.2,
          updated_by: "Owner",
          updated_at: "2026-12-12T03:00:00Z",
        },
      },
    });

    const branchId = "44444444-4444-4444-4444-444444444444";
    const okResult = await updateBranchLpgAlertSettings(branchId, {
      gas_warn_ppm: 30,
      gas_crit_ppm: 120,
      low_lpg_warn_kg: 3.5,
      low_lpg_crit_kg: 1.2,
      updated_by: "Owner",
    });
    expect(okResult.ok).toBe(true);
    expect(updateLpgAlertSettingsMock).toHaveBeenCalledWith(branchId, {
      gas_warn_ppm: 30,
      gas_crit_ppm: 120,
      low_lpg_warn_kg: 3.5,
      low_lpg_crit_kg: 1.2,
      updated_by: "Owner",
    });
  });
});

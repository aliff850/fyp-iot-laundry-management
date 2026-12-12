import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RemoteMachine } from "@/app/branches/[branchId]/machines/actions";
import { ConfirmDialog } from "@/components/ui";
import {
  buildProgramDraftPayload,
  ProgramEditorModal,
} from "@/components/workspace/machines/ProgramEditorModal";

function makeMachine(overrides: Partial<RemoteMachine> = {}): RemoteMachine {
  return {
    source_id: "washer-sim-01",
    label: "Washer 01",
    type: "washer",
    source: "simulated",
    capacity_kg: 12,
    status: "idle",
    freshness: "fresh",
    last_updated_at: "2026-12-09T12:00:00Z",
    active_incident: false,
    active_incidents_count: 0,
    data: {
      state: "idle",
      settings: {
        program_id: "standard",
        price_myr: "6.00",
        duration_seconds: 60,
        target_temperature_c: 40,
        water_level: "medium",
        spin_rpm: 1000,
      },
      programs: {
        standard: {
          name: "Standard",
          price_myr: "6.00",
          duration_seconds: 60,
          target_temperature_c: 40,
          water_level: "medium",
          spin_rpm: 1000,
        },
      },
    },
    ...overrides,
  } as RemoteMachine;
}

describe("ConfirmDialog reusable confirmation modal", () => {
  it("renders accent, warning, and destructive tones with mobile-first buttons and structured details", () => {
    const accentHtml = renderToStaticMarkup(
      React.createElement(ConfirmDialog, {
        open: true,
        tone: "accent",
        title: "Confirm Program Update",
        description: "Send these program settings to Washer 01?",
        details: [
          { label: "Program", value: "Heavy Wash" },
          { label: "Cycle rate", value: "RM 8.50" },
        ],
        confirmLabel: "Confirm & Save",
        onCancel: vi.fn(),
        onConfirm: vi.fn(),
      }),
    );

    expect(accentHtml).toContain('role="alertdialog"');
    expect(accentHtml).toContain('aria-modal="true"');
    expect(accentHtml).toContain("Confirm Program Update");
    expect(accentHtml).toContain("Send these program settings to Washer 01?");
    expect(accentHtml).toContain("Heavy Wash");
    expect(accentHtml).toContain("RM 8.50");
    expect(accentHtml).toContain("Confirm &amp; Save");
    expect(accentHtml).toContain("border-line");
    expect(accentHtml).toContain("w-full sm:w-auto");
    expect(accentHtml).toContain("min-h-11");

    const warningHtml = renderToStaticMarkup(
      React.createElement(ConfirmDialog, {
        open: true,
        tone: "warning",
        title: "Confirm Machine Start",
        description: "Confirm drum is clear.",
        confirmLabel: "Confirm & Start",
        onCancel: vi.fn(),
        onConfirm: vi.fn(),
      }),
    );
    expect(warningHtml).toContain("border-warning/40");
    expect(warningHtml).toContain("Confirm &amp; Start");

    const destructiveHtml = renderToStaticMarkup(
      React.createElement(ConfirmDialog, {
        open: true,
        tone: "destructive",
        title: "Delete Custom Program",
        description: "Remove Heavy Wash from Washer 01?",
        confirmLabel: "Delete Program",
        onCancel: vi.fn(),
        onConfirm: vi.fn(),
      }),
    );
    expect(destructiveHtml).toContain("border-negative/40");
    expect(destructiveHtml).toContain("bg-negative");
    expect(destructiveHtml).toContain("Delete Program");
  });

  it("renders nothing when closed", () => {
    const html = renderToStaticMarkup(
      React.createElement(ConfirmDialog, {
        open: false,
        title: "Hidden",
        description: "Should not render",
        confirmLabel: "Confirm",
        onCancel: vi.fn(),
        onConfirm: vi.fn(),
      }),
    );
    expect(html).toBe("");
  });
});

describe("ProgramEditorModal & MachineDetailModal browser-popup removal", () => {
  it("parses washer create and dryer edit payloads via buildProgramDraftPayload", () => {
    const washerForm = new FormData();
    washerForm.set("name", "  Eco Warm  ");
    washerForm.set("price_myr", "5.50");
    washerForm.set("duration_seconds", "90");
    washerForm.set("target_temperature_c", "45");
    washerForm.set("water_level", "");
    washerForm.set("spin_rpm", "800");

    expect(
      buildProgramDraftPayload({
        formData: washerForm,
        programId: "p_001122334455",
        creatingProgram: true,
        machineType: "washer",
      }),
    ).toEqual({
      program_id: "p_001122334455",
      create: true,
      name: "Eco Warm",
      price_myr: "5.50",
      duration_seconds: 90,
      target_temperature_c: 45,
      water_level: "medium",
      spin_rpm: 800,
    });

    const dryerForm = new FormData();
    dryerForm.set("name", "High Heat");
    dryerForm.set("price_myr", "7.00");
    dryerForm.set("duration_seconds", "120");
    dryerForm.set("target_temperature_c", "75");

    expect(
      buildProgramDraftPayload({
        formData: dryerForm,
        programId: "standard",
        creatingProgram: false,
        machineType: "dryer",
      }),
    ).toEqual({
      program_id: "standard",
      name: "High Heat",
      price_myr: "7.00",
      duration_seconds: 120,
      target_temperature_c: 75,
    });
  });

  it("renders ProgramEditorModal fields cleanly for washers and omits washer fields for dryers", () => {
    const washerHtml = renderToStaticMarkup(
      React.createElement(ProgramEditorModal, {
        open: true,
        machine: makeMachine(),
        creatingProgram: false,
        editingProgramId: "standard",
        selectedProgramRecord: {
          name: "Standard",
          price_myr: "6.00",
          duration_seconds: 60,
          target_temperature_c: 40,
          water_level: "medium",
          spin_rpm: 1000,
        },
        settings: {},
        canEditSettings: true,
        savingProgram: false,
        onSubmit: vi.fn(),
        onClose: vi.fn(),
      }),
    );

    expect(washerHtml).toContain("Edit Standard");
    expect(washerHtml).toContain("Water Level Setting");
    expect(washerHtml).toContain("Maximum Spin Speed (RPM)");
    expect(washerHtml).toContain("Save program");

    const dryerHtml = renderToStaticMarkup(
      React.createElement(ProgramEditorModal, {
        open: true,
        machine: makeMachine({ type: "dryer", source_id: "dryer-sim-01" }),
        creatingProgram: true,
        editingProgramId: "p_abcdef012345",
        selectedProgramRecord: undefined,
        settings: {},
        canEditSettings: true,
        savingProgram: false,
        onSubmit: vi.fn(),
        onClose: vi.fn(),
      }),
    );

    expect(dryerHtml).toContain("Add program");
    expect(dryerHtml).not.toContain("Water Level Setting");
    expect(dryerHtml).not.toContain("Maximum Spin Speed (RPM)");
  });

  it("removes all browser window.confirm popups from MachineDetailModal", () => {
    const modalPath = path.resolve(
      process.cwd(),
      "components/workspace/machines/MachineDetailModal.tsx",
    );
    const modalSrc = fs.readFileSync(modalPath, "utf8");
    expect(modalSrc).not.toContain("window.confirm");
    expect(modalSrc).toContain("<ConfirmDialog");
    expect(modalSrc).toContain("handleSaveProgram = async (draft: ProgramDraftPayload)");
  });
});

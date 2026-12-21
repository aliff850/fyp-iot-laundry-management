import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  detectPushSupport,
  isIosDevice,
  subscriptionMatchesPublicKey,
  urlBase64ToUint8Array,
} from "@/components/workspace/notifications/pushClient";
import {
  getPushCategoryOptionsForRole,
} from "@/components/workspace/notifications/PushNotificationToggle";
import {
  buildActiveReadMarkers,
  computeUnreadNotifications,
  detectNotificationTransitions,
  mergeNotificationEvents,
  notificationHref,
  notificationVisuals,
  selectDropdownPreviewItems,
} from "@/components/workspace/notifications/notificationLogic";
import type {
  NotificationDeviceSummary,
  WorkspaceNotificationEvent,
} from "@/lib/auth/business";

const BRANCH_A = "44444444-4444-4444-4444-444444444444";
const BRANCH_B = "55555555-5555-5555-5555-555555555555";

function makeDevice(
  overrides: Partial<NotificationDeviceSummary>,
): NotificationDeviceSummary {
  return {
    branch_id: BRANCH_A,
    branch_name: "MSU Shah Alam",
    source_id: "washer-01",
    label: "Washer 01",
    type: "washer",
    status: "active",
    maintenance_mode: false,
    freshness: "fresh",
    state: "IDLE",
    fault_code: null,
    program_id: null,
    lpg_percent: null,
    ppm_calibrated: false,
    gas_condition: null,
    estimated_ppm: null,
    sample_at: "2026-11-16T01:00:00Z",
    ...overrides,
  };
}

describe("notificationLogic multi-branch transitions and merging", () => {
  it("seeds initial snapshots without alerts and tracks identical source_id across branches independently", () => {
    const firstDevices = [
      makeDevice({ branch_id: BRANCH_A, branch_name: "MSU Shah Alam", source_id: "washer-01", state: "IDLE" }),
      makeDevice({ branch_id: BRANCH_B, branch_name: "Subang Jaya", source_id: "washer-01", state: "IDLE" }),
    ];

    const seedResult = detectNotificationTransitions(null, firstDevices, "2026-11-16T01:00:00Z");
    expect(seedResult.triggeredEvents).toHaveLength(0);
    expect(Object.keys(seedResult.nextMap)).toContain(`${BRANCH_A}:washer-01`);
    expect(Object.keys(seedResult.nextMap)).toContain(`${BRANCH_B}:washer-01`);

    const secondDevices = [
      makeDevice({
        branch_id: BRANCH_A,
        branch_name: "MSU Shah Alam",
        source_id: "washer-01",
        state: "ERROR",
        fault_code: "E12",
        sample_at: "2026-11-16T01:00:10Z",
      }),
      makeDevice({
        branch_id: BRANCH_B,
        branch_name: "Subang Jaya",
        source_id: "washer-01",
        state: "RUNNING",
        program_id: "quick",
        sample_at: "2026-11-16T01:00:10Z",
      }),
    ];

    const nextResult = detectNotificationTransitions(
      seedResult.nextMap,
      secondDevices,
      "2026-11-16T01:00:10Z",
    );
    expect(nextResult.triggeredEvents).toHaveLength(2);

    const faultEvent = nextResult.triggeredEvents.find((e) => e.kind === "machine_fault");
    const runEvent = nextResult.triggeredEvents.find((e) => e.kind === "machine_running");
    expect(faultEvent?.branch_id).toBe(BRANCH_A);
    expect(faultEvent?.branch_name).toBe("MSU Shah Alam");
    expect(faultEvent?.detail).toContain("E12");
    expect(runEvent?.branch_id).toBe(BRANCH_B);
    expect(runEvent?.branch_name).toBe("Subang Jaya");
    expect(runEvent?.detail).toContain("Quick");
  });

  it("detects LPG low/critical and calibrated gas conditions with branch context", () => {
    const lpgStart = [
      makeDevice({
        branch_id: BRANCH_B,
        branch_name: "Subang Jaya",
        source_id: "esp32-lpg-01",
        label: "Cylinder Bank 1",
        type: "lpg_edge_node",
        lpg_percent: 45,
        ppm_calibrated: true,
        gas_condition: "normal",
        estimated_ppm: 120,
      }),
    ];
    const seeded = detectNotificationTransitions(null, lpgStart, "2026-11-16T01:00:00Z");

    const lpgAlert = [
      makeDevice({
        branch_id: BRANCH_B,
        branch_name: "Subang Jaya",
        source_id: "esp32-lpg-01",
        label: "Cylinder Bank 1",
        type: "lpg_edge_node",
        lpg_percent: 3.2,
        ppm_calibrated: true,
        gas_condition: "critical",
        estimated_ppm: 1950,
        sample_at: "2026-11-16T01:00:15Z",
      }),
    ];
    const next = detectNotificationTransitions(seeded.nextMap, lpgAlert, "2026-11-16T01:00:15Z");
    expect(next.triggeredEvents.map((e) => e.kind).sort()).toEqual([
      "lpg_critical",
      "lpg_gas_critical",
    ]);
    expect(next.triggeredEvents.every((e) => e.branch_name === "Subang Jaya")).toBe(true);
  });

  it("deduplicates live events covered by local transitions only within matching branch and device", () => {
    const txEvent: WorkspaceNotificationEvent = {
      id: `tx:${BRANCH_A}:machine:washer-01:running:2026-11-16T01:00:05Z`,
      branch_id: BRANCH_A,
      branch_name: "MSU Shah Alam",
      category: "machine",
      kind: "machine_running",
      severity: "info",
      title: "Machine running",
      detail: "Washer 01 started Quick",
      source_id: "washer-01",
      device_label: "Washer 01",
      occurred_at: "2026-11-16T01:00:05Z",
      active: true,
    };
    const sameBranchLive: WorkspaceNotificationEvent = {
      ...txEvent,
      id: `live:${BRANCH_A}:machine:washer-01:running`,
      occurred_at: "2026-11-16T01:00:10Z",
    };
    const otherBranchLive: WorkspaceNotificationEvent = {
      ...txEvent,
      id: `live:${BRANCH_B}:machine:washer-01:running`,
      branch_id: BRANCH_B,
      branch_name: "Subang Jaya",
      occurred_at: "2026-11-16T01:00:10Z",
    };

    const merged = mergeNotificationEvents([sameBranchLive, otherBranchLive], [txEvent]);
    expect(merged.map((m) => m.id)).toEqual([otherBranchLive.id, txEvent.id]);
    expect(notificationHref(otherBranchLive)).toBe(`/branches/${BRANCH_B}/machines`);
    expect(notificationHref({ branch_id: BRANCH_A, category: "lpg" })).toBe(
      `/branches/${BRANCH_A}/lpg`,
    );

    const unread = computeUnreadNotifications(merged, "2026-11-16T01:00:06Z");
    expect(unread.unreadCount).toBe(1);
    expect(notificationVisuals(txEvent).kindLabel).toBe("Running");
  });

  it("normalizes lowercase states, detects machine maintenance transitions, upgrades tx faults with incident_id, and compares timestamps by epoch", () => {
    const seeded = detectNotificationTransitions(
      null,
      [makeDevice({ state: "error" as never, fault_code: "E01" })],
      "2026-11-24T00:00:00Z",
    );
    expect(seeded.nextMap[`${BRANCH_A}:washer-01`].state).toBe("ERROR");

    const maintStep = detectNotificationTransitions(
      seeded.nextMap,
      [makeDevice({ state: "maintenance" as never, fault_code: "E01", sample_at: "2026-11-24T00:00:10Z" })],
      "2026-11-24T00:00:10Z",
    );
    expect(maintStep.triggeredEvents).toHaveLength(1);
    expect(maintStep.triggeredEvents[0].kind).toBe("machine_maintenance");
    expect(notificationVisuals(maintStep.triggeredEvents[0]).kindLabel).toBe("Maintenance");

    const txFault: WorkspaceNotificationEvent = {
      id: `tx:${BRANCH_A}:machine:washer-01:error:2026-11-24T00:00:00Z`,
      branch_id: BRANCH_A,
      branch_name: "MSU Shah Alam",
      category: "machine",
      kind: "machine_fault",
      severity: "negative",
      title: "Machine fault",
      detail: "Washer 01 reported fault E01",
      source_id: "washer-01",
      device_label: "Washer 01",
      occurred_at: "2026-11-24T00:00:00Z",
      active: true,
    };
    const durableIncidentFault: WorkspaceNotificationEvent = {
      ...txFault,
      id: "incident:inc-e01",
      incident_id: "inc-e01",
      occurred_at: "2026-11-24T00:00:01.250000Z",
    };

    const merged = mergeNotificationEvents([durableIncidentFault], [txFault]);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe("incident:inc-e01");
    expect(notificationHref(merged[0])).toBe(`/branches/${BRANCH_A}/incidents/inc-e01`);

    // Ensure "12Z" is NOT falsely counted unread against "12.500Z" (ASCII 'Z' > '.')
    const epochCheck = computeUnreadNotifications(
      [{ ...txFault, occurred_at: "2026-11-24T00:00:12Z" }],
      "2026-11-24T00:00:12.500Z",
    );
    expect(epochCheck.unreadCount).toBe(0);

    // Durable maintcmd replaces transient tx maintenance notice, and maintlog routes to /maintenance
    const txMaint: WorkspaceNotificationEvent = {
      ...txFault,
      id: `tx:${BRANCH_A}:machine:washer-01:maintenance:2026-11-24T00:01:00Z`,
      kind: "machine_maintenance",
      severity: "warning",
      title: "Machine under maintenance",
      occurred_at: "2026-11-24T00:01:00Z",
    };
    const durableMaintCmd: WorkspaceNotificationEvent = {
      ...txMaint,
      id: "maintcmd:cmd-1",
      title: "Machine set to maintenance",
      occurred_at: "2026-11-24T00:01:02Z",
    };
    const completedMaintLog: WorkspaceNotificationEvent = {
      ...txFault,
      id: "maintlog:log-1",
      kind: "machine_maintenance_logged",
      severity: "positive",
      title: "Maintenance completed",
      detail: "Washer 01 (E01) serviced by Ali Tech",
      reference_code: "MNT-123456",
      occurred_at: "2026-11-24T00:05:00Z",
      active: false,
    };

    const mergedMaint = mergeNotificationEvents(
      [durableMaintCmd, completedMaintLog],
      [txMaint],
    );
    expect(mergedMaint.map((m) => m.id)).toEqual(["maintlog:log-1", "maintcmd:cmd-1"]);
    expect(notificationVisuals(completedMaintLog).kindLabel).toBe("Serviced");
    expect(notificationHref(completedMaintLog)).toBe(`/branches/${BRANCH_A}/maintenance`);

    // Returning from maintenance or error to idle triggers machine_online (and LPG exit triggers lpg_online)
    const backOnlineStep = detectNotificationTransitions(
      maintStep.nextMap,
      [makeDevice({ state: "idle" as never, fault_code: null, sample_at: "2026-11-24T00:06:00Z" })],
      "2026-11-24T00:06:00Z",
    );
    expect(backOnlineStep.triggeredEvents.map((e) => e.kind)).toEqual(["machine_online"]);
    expect(notificationVisuals(backOnlineStep.triggeredEvents[0]).kindLabel).toBe("Back Online");
  });
});

describe("Push-only service worker & Web Push helpers", () => {
  it("keeps public/sw.js strictly push-only without fetch/API caching", () => {
    const swPath = path.resolve(process.cwd(), "public", "sw.js");
    const swSource = fs.readFileSync(swPath, "utf8");
    expect(swSource).toContain('addEventListener("push"');
    expect(swSource).toContain('addEventListener("pushsubscriptionchange"');
    expect(swSource).toContain('addEventListener("notificationclick"');
    expect(swSource).not.toContain('addEventListener("fetch"');
    expect(swSource).not.toContain("caches.open");
    expect(swSource).toContain('return "/branches"');
  });

  it("converts base64url VAPID public keys and guards SSR/iOS push detection", () => {
    const bytes = urlBase64ToUint8Array("AQAB");
    expect(Array.from(bytes)).toEqual([1, 0, 1]);
    expect(bytes.buffer).toBeInstanceOf(ArrayBuffer);

    expect(
      subscriptionMatchesPublicKey(
        { options: { userVisibleOnly: true, applicationServerKey: bytes.buffer } },
        "AQAB",
      ),
    ).toBe(true);
    expect(
      subscriptionMatchesPublicKey(
        { options: { userVisibleOnly: true, applicationServerKey: bytes.buffer } },
        "AQAC",
      ),
    ).toBe(false);

    expect(detectPushSupport()).toEqual({ supported: false, reason: "unsupported" });
    expect(isIosDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)")).toBe(true);
    expect(isIosDevice("Mozilla/5.0 (Linux; Android 14)")).toBe(false);
  });

  it("preserves active push subscriptions across cold PWA launches while cleaning unauthenticated/revoked states", () => {
    const sessionCleanupPath = path.resolve(process.cwd(), "components", "auth", "SessionCleanup.tsx");
    const sessionCleanupSrc = fs.readFileSync(sessionCleanupPath, "utf8");
    expect(sessionCleanupSrc).toContain('removeItem("msu_auth_token")');
    expect(sessionCleanupSrc).not.toContain("unsubscribeBrowserPush");
    expect(sessionCleanupSrc).not.toContain("clearWorkspaceNotificationsStorage");

    const unauthCleanupPath = path.resolve(process.cwd(), "components", "auth", "UnauthPushCleanup.tsx");
    const unauthCleanupSrc = fs.readFileSync(unauthCleanupPath, "utf8");
    expect(unauthCleanupSrc).toContain("unsubscribeBrowserPush");
    expect(unauthCleanupSrc).toContain("clearWorkspaceNotificationsStorage");

    const loginPageSrc = fs.readFileSync(path.resolve(process.cwd(), "app", "login", "page.tsx"), "utf8");
    expect(loginPageSrc).toContain("UnauthPushCleanup");

    const membershipPageSrc = fs.readFileSync(path.resolve(process.cwd(), "app", "membership-status", "page.tsx"), "utf8");
    expect(membershipPageSrc).toContain("UnauthPushCleanup");

    const notificationCenterSrc = fs.readFileSync(
      path.resolve(process.cwd(), "components", "workspace", "notifications", "NotificationCenter.tsx"),
      "utf8",
    );
    expect(notificationCenterSrc).toContain("result.status === 401 || result.status === 403");
    expect(notificationCenterSrc).toContain("unsubscribeBrowserPush");
  });

  it("keeps active low-LPG warning marked read across heartbeats while surfacing escalations and dropdown alerts", () => {
    const lowLpg: WorkspaceNotificationEvent = {
      id: `live:${BRANCH_A}:lpg:lpg-node-01:low`,
      branch_id: BRANCH_A,
      branch_name: "MSU Shah Alam",
      category: "lpg",
      kind: "lpg_low",
      severity: "warning",
      title: "LPG gas level low",
      detail: "Main Tank at 11.2% remaining",
      source_id: "lpg-node-01",
      device_label: "Main Tank",
      occurred_at: "2026-12-07T01:00:00Z",
      active: true,
    };
    const newerCycles: WorkspaceNotificationEvent[] = Array.from({ length: 6 }, (_, idx) => ({
      id: `cycle:${BRANCH_A}:c-${idx}:completed`,
      branch_id: BRANCH_A,
      branch_name: "MSU Shah Alam",
      category: "machine",
      kind: "machine_completed",
      severity: "positive",
      title: "Cycle completed",
      detail: `Washer 0${idx + 1} finished Standard`,
      source_id: `washer-0${idx + 1}`,
      device_label: `Washer 0${idx + 1}`,
      occurred_at: `2026-12-07T01:0${idx + 1}:00Z`,
      active: false,
    }));
    const sortedFeed = [...newerCycles].reverse().concat([lowLpg]);

    // Dropdown prioritizes active low-LPG alert ahead of 6 newer cycle logs
    const dropdownItems = selectDropdownPreviewItems(sortedFeed, 5, "", {});
    expect(dropdownItems).toHaveLength(5);
    expect(dropdownItems[0].id).toBe(lowLpg.id);

    // Marking read persists active marker so subsequent telemetry heartbeats stay read
    const markers = buildActiveReadMarkers(sortedFeed);
    expect(markers).toEqual({ [lowLpg.id]: "warning" });
    const laterHeartbeat = { ...lowLpg, occurred_at: "2026-12-07T01:20:00Z" };
    const afterHeartbeat = computeUnreadNotifications(
      [laterHeartbeat, ...newerCycles],
      "2026-12-07T01:10:00Z",
      markers,
    );
    expect(afterHeartbeat.unreadCount).toBe(0);

    // Escalation from low (<15%) to critical (<5%) creates a new unread alert
    const critLpg: WorkspaceNotificationEvent = {
      ...lowLpg,
      id: `live:${BRANCH_A}:lpg:lpg-node-01:critical`,
      kind: "lpg_critical",
      severity: "negative",
      title: "LPG gas critically low",
      detail: "Main Tank at 3.8% remaining",
      occurred_at: "2026-12-07T01:25:00Z",
    };
    const afterEscalation = computeUnreadNotifications(
      [critLpg],
      "2026-12-07T01:10:00Z",
      markers,
    );
    expect(afterEscalation.unreadCount).toBe(1);
    expect(afterEscalation.hasCriticalUnread).toBe(true);
  });

  it("formats remote test run notifications and routes customer reports to branch reports", () => {
    const idleSeed = detectNotificationTransitions(
      null,
      [makeDevice({ source_id: "washer-01", label: "Single washer 1", state: "IDLE" })],
      "2026-12-11T01:00:00Z",
    );
    const startedStep = detectNotificationTransitions(
      idleSeed.nextMap,
      [
        makeDevice({
          source_id: "washer-01",
          label: "Single washer 1",
          state: "RUNNING",
          program_id: "standard",
          is_test_run: true,
          sample_at: "2026-12-11T01:00:08Z",
        }),
      ],
      "2026-12-11T01:00:08Z",
    );
    expect(startedStep.triggeredEvents).toHaveLength(1);
    expect(startedStep.triggeredEvents[0].title).toBe("Test run started");
    expect(startedStep.triggeredEvents[0].detail).toBe(
      "Test run with Single washer 1 started Standard",
    );

    const customerReportEvent: WorkspaceNotificationEvent = {
      id: "report:1212",
      branch_id: BRANCH_A,
      branch_name: "MSU Shah Alam",
      category: "machine",
      kind: "customer_report",
      severity: "warning",
      title: "Customer report received",
      detail: "Single washer 1 — Stopped mid-cycle (RPT-12121212)",
      source_id: "washer-01",
      device_label: "Single washer 1",
      report_id: "1212",
      occurred_at: "2026-12-11T01:05:00Z",
      active: true,
    };
    expect(notificationVisuals(customerReportEvent).kindLabel).toBe("Customer Report");
    expect(notificationHref(customerReportEvent)).toBe(
      `/branches/${BRANCH_A}/customer-reports`,
    );
  });

  it("scopes device push alert category checkboxes cleanly by operator role", () => {
    const ownerKeys = getPushCategoryOptionsForRole("owner").map((c) => c.key);
    expect(ownerKeys).toEqual([
      "machine_cycle_complete",
      "machine_fault",
      "customer_reports",
      "maintenance_schedule",
      "lpg_gas_leak",
      "lpg_low_tank",
      "lpg_scale_fault",
      "maintenance_activity",
    ]);

    const machineKeys = getPushCategoryOptionsForRole("machine_maintenance").map((c) => c.key);
    expect(machineKeys).toContain("machine_cycle_complete");
    expect(machineKeys).toContain("customer_reports");
    expect(machineKeys).not.toContain("lpg_gas_leak");
    expect(machineKeys).not.toContain("lpg_low_tank");
    expect(machineKeys).not.toContain("lpg_scale_fault");

    const lpgKeys = getPushCategoryOptionsForRole("lpg_maintenance").map((c) => c.key);
    expect(lpgKeys).toEqual(["lpg_gas_leak", "lpg_low_tank", "lpg_scale_fault", "maintenance_activity"]);
  });

  it("includes a Settings LinkButton to /account#push-notifications in the inline notification bar", () => {
    const toggleSrc = fs.readFileSync(
      path.resolve(process.cwd(), "components", "workspace", "notifications", "PushNotificationToggle.tsx"),
      "utf8",
    );
    expect(toggleSrc).toContain('href="/account#push-notifications"');
    expect(toggleSrc).toContain('id="push-notifications"');
    expect(toggleSrc).toContain("Settings");
    expect(toggleSrc).toContain("onOpenSettings");

    const centerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "components", "workspace", "notifications", "NotificationCenter.tsx"),
      "utf8",
    );
    expect(centerSrc).toContain("onOpenSettings={() => setIsModalOpen(false)}");
  });

  it("emits lpg_scale_fault transition notifications and routes to branch LPG workspace", () => {
    const seeded = detectNotificationTransitions(
      null,
      [
        makeDevice({
          source_id: "lpg-01",
          label: "Main LPG Bank",
          type: "lpg_edge_node",
          weight_valid: true,
        }),
      ],
      "2026-12-13T09:00:00Z",
    );
    const faultStep = detectNotificationTransitions(
      seeded.nextMap,
      [
        makeDevice({
          source_id: "lpg-01",
          label: "Main LPG Bank",
          type: "lpg_edge_node",
          weight_valid: false,
          sample_at: "2026-12-13T09:00:10Z",
        }),
      ],
      "2026-12-13T09:00:10Z",
    );
    expect(faultStep.triggeredEvents).toHaveLength(1);
    const ev = faultStep.triggeredEvents[0];
    expect(ev.kind).toBe("lpg_scale_fault");
    expect(ev.severity).toBe("warning");
    expect(notificationVisuals(ev).kindLabel).toBe("Scale Fault");
    expect(notificationHref(ev)).toBe(`/branches/${BRANCH_A}/lpg`);
  });

  it("prunes stale local live:* events and deactivates local-only alerts while keeping dropdown showing latest activity", () => {
    const staleLive: WorkspaceNotificationEvent = {
      id: `live:${BRANCH_A}:machine:washer-01:error`,
      branch_id: BRANCH_A,
      branch_name: "MSU Shah Alam",
      category: "machine",
      kind: "machine_fault",
      severity: "negative",
      title: "Machine fault",
      detail: "Old error",
      source_id: "washer-01",
      device_label: "Washer 01",
      occurred_at: "2026-12-20T01:00:00Z",
      active: true,
    };
    const oldTx: WorkspaceNotificationEvent = {
      ...staleLive,
      id: `tx:${BRANCH_A}:machine:washer-01:error:2026-12-20T01:00:05Z`,
      occurred_at: "2026-12-20T01:00:05Z",
      active: true,
    };
    const freshRunning: WorkspaceNotificationEvent = {
      ...staleLive,
      id: `live:${BRANCH_A}:machine:washer-01:running`,
      kind: "machine_running",
      severity: "info",
      title: "Machine running",
      detail: "Washer 01 is running Standard",
      occurred_at: "2026-12-21T03:00:00Z",
      active: true,
    };

    const merged = mergeNotificationEvents([freshRunning], [staleLive, oldTx]);
    expect(merged.some((item) => item.id === staleLive.id)).toBe(false);
    expect(merged.find((item) => item.id === oldTx.id)?.active).toBe(false);
    expect(merged[0].id).toBe(freshRunning.id);

    // 5 unread active warnings + 2 newer info events -> dropdown reserves 2 slots for latest activity
    const unreadWarnings: WorkspaceNotificationEvent[] = Array.from({ length: 5 }, (_, idx) => ({
      id: `incident:warn-${idx}`,
      branch_id: BRANCH_A,
      branch_name: "MSU Shah Alam",
      category: "machine",
      kind: "machine_fault",
      severity: "warning",
      title: `Warning ${idx}`,
      detail: `Active fault ${idx}`,
      source_id: `washer-0${idx + 1}`,
      device_label: `Washer 0${idx + 1}`,
      occurred_at: `2026-12-21T02:0${idx}:00Z`,
      active: true,
    }));
    const latestRun: WorkspaceNotificationEvent = {
      ...freshRunning,
      id: `tx:${BRANCH_A}:machine:washer-09:running:2026-12-21T03:10:00Z`,
      source_id: "washer-09",
      occurred_at: "2026-12-21T03:10:00Z",
      active: false,
    };
    const feed = [latestRun, freshRunning, ...unreadWarnings.reverse()];

    const previewWithUnread = selectDropdownPreviewItems(feed, 5, "", {});
    expect(previewWithUnread).toHaveLength(5);
    expect(previewWithUnread.slice(0, 3).every((item) => item.id.startsWith("incident:warn-"))).toBe(true);
    expect(previewWithUnread.map((item) => item.id)).toContain(latestRun.id);
    expect(previewWithUnread.map((item) => item.id)).toContain(freshRunning.id);

    // Once all warnings are marked read, all 5 slots show the newest chronological items
    const readMarkers = buildActiveReadMarkers(feed);
    const previewAfterRead = selectDropdownPreviewItems(feed, 5, "2026-12-21T02:30:00Z", readMarkers);
    expect(previewAfterRead.map((item) => item.id)).toEqual(feed.slice(0, 5).map((item) => item.id));

    const centerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "components", "workspace", "notifications", "NotificationCenter.tsx"),
      "utf8",
    );
    expect(centerSrc).toContain("pollOnceRef.current?.()");
    expect(centerSrc).toContain('aria-haspopup="true"');
    expect(centerSrc).toContain("disabled={unreadCount === 0}");
    expect(centerSrc).toContain('role="alert"');
    expect(centerSrc).toContain("border-accent bg-raised/35");
  });
});

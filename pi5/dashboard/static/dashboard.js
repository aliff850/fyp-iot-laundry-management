const byId = id => document.getElementById(id);
const page = document.body.dataset.page;
const SVG_NS = "http://www.w3.org/2000/svg";

const number = (value, digits = 0) =>
  typeof value === "number" && Number.isFinite(value)
    ? value.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits })
    : "—";

const dateLabel = value => {
  const stamp = typeof value === "string" ? new Date(value) : null;
  return stamp && !Number.isNaN(stamp.getTime()) ? stamp.toLocaleString() : "Time unknown";
};

const text = (tag, className, value = "") => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== "" && value !== null && value !== undefined) element.textContent = value;
  return element;
};

const svgEl = (tag, attrs = {}, className = "") => {
  const element = typeof document.createElementNS === "function"
    ? document.createElementNS(SVG_NS, tag)
    : document.createElement(tag);
  if (className) element.setAttribute("class", className);
  for (const [key, val] of Object.entries(attrs)) {
    if (val !== undefined && val !== null) element.setAttribute(key, String(val));
  }
  return element;
};

const empty = message => text(
  "p",
  "rounded-xl border border-line bg-surface px-5 py-4 text-sm text-muted md:p-7",
  message,
);

const metric = (label, value, unit = "", digits = 0) => {
  const box = text("div", "min-w-0 rounded-lg border border-rule bg-raised/40 p-4", "");
  box.append(
    text("dt", "text-xs text-muted", label),
    text("dd", "mt-2 break-words text-2xl font-semibold tabular-nums text-ink", number(value, digits) + (value == null ? "" : unit)),
  );
  return box;
};

const metadata = (label, value) => {
  const row = text("div", "flex flex-wrap justify-between gap-x-3 gap-y-1 border-b border-rule py-2 last:border-0", "");
  row.append(text("dt", "text-xs text-muted", label), text("dd", "max-w-full break-all text-xs text-ink", value));
  return row;
};

const freshnessText = observation => {
  if (!observation) return "No approved observation";
  return observation.freshness === "fresh" ? "Fresh" :
    observation.freshness === "stale" ? "Stale" :
    observation.freshness === "offline" ? "Offline" : "Time unknown";
};

const lastUpdate = observation =>
  observation ? dateLabel(observation.sample_at) : "—";

const sourceText = device =>
  device.source_kind === "simulated" ? "Simulated source" :
    device.source_kind === "physical" ? "Physical source" :
      device.source_kind === "vendor" ? "Vendor source, capabilities unverified" : "Source unknown";

const value = (observation, key) => observation?.values?.[key] ?? null;

// --- Shared Mono-Colored SVG Icons (Lucide equivalents) ---
function createIconSvg(paths, className = "size-4 shrink-0") {
  const svg = svgEl("svg", {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  }, className);
  for (const [tag, attrs] of paths) {
    svg.append(svgEl(tag, attrs));
  }
  return svg;
}

const iconPlay = (cls = "size-3.5 shrink-0") => createIconSvg([["polygon", { points: "6 3 20 12 6 21 6 3" }]], cls);
const iconPause = (cls = "size-3.5 shrink-0") => createIconSvg([["rect", { x: "14", y: "4", width: "4", height: "16", rx: "1" }], ["rect", { x: "6", y: "4", width: "4", height: "16", rx: "1" }]], cls);
const iconSquare = (cls = "size-3.5 shrink-0") => createIconSvg([["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2" }]], cls);
const iconUnlock = (cls = "size-3.5 shrink-0") => createIconSvg([["rect", { width: "18", height: "11", x: "3", y: "11", rx: "2", ry: "2" }], ["path", { d: "M7 11V7a5 5 0 0 1 9.9-1" }]], cls);
const iconLock = (cls = "size-3.5 shrink-0") => createIconSvg([["rect", { width: "18", height: "11", x: "3", y: "11", rx: "2", ry: "2" }], ["path", { d: "M7 11V7a5 5 0 0 1 10 0v4" }]], cls);
const iconSliders = (cls = "size-3.5 shrink-0 text-muted") => createIconSvg([["line", { x1: "21", x2: "14", y1: "4", y2: "4" }], ["line", { x1: "10", x2: "3", y1: "4", y2: "4" }], ["line", { x1: "21", x2: "12", y1: "12", y2: "12" }], ["line", { x1: "8", x2: "3", y1: "12", y2: "12" }], ["line", { x1: "21", x2: "16", y1: "20", y2: "20" }], ["line", { x1: "12", x2: "3", y1: "20", y2: "20" }], ["line", { x1: "14", x2: "14", y1: "2", y2: "6" }], ["line", { x1: "8", x2: "8", y1: "10", y2: "14" }], ["line", { x1: "16", x2: "16", y1: "18", y2: "22" }]], cls);
const iconClock = (cls = "size-3.5 shrink-0 text-faint") => createIconSvg([["circle", { cx: "12", cy: "12", r: "10" }], ["polyline", { points: "12 6 12 12 16 14" }]], cls);
const iconTag = (cls = "size-3.5 shrink-0 text-faint") => createIconSvg([["path", { d: "M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" }], ["circle", { cx: "7.5", cy: "7.5", r: ".5", fill: "currentColor" }]], cls);
const iconWasher = (cls = "size-4 shrink-0") => createIconSvg([["path", { d: "M3 6h3" }], ["path", { d: "M17 6h.01" }], ["rect", { width: "18", height: "20", x: "3", y: "2", rx: "2" }], ["circle", { cx: "12", cy: "13", r: "5" }], ["path", { d: "M12 18a2.5 2.5 0 0 0 0-5 2.5 2.5 0 0 1 0-5" }]], cls);
const iconWind = (cls = "size-4 shrink-0") => createIconSvg([["path", { d: "M12.8 19.6A2 2 0 1 0 14 16H2" }], ["path", { d: "M17.5 8a2.5 2.5 0 1 1 2 4H2" }], ["path", { d: "M9.8 4.4A2 2 0 1 1 11 8H2" }]], cls);
const iconCog = (cls = "size-3.5 shrink-0") => createIconSvg([["path", { d: "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z" }], ["path", { d: "M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" }], ["path", { d: "M12 2v2" }], ["path", { d: "M12 22v-2" }], ["path", { d: "m17 20.66-1-1.73" }], ["path", { d: "M11 10.27 7 3.34" }], ["path", { d: "m20.66 17-1.73-1" }], ["path", { d: "m3.34 7 1.73 1" }], ["path", { d: "M14 12h8" }], ["path", { d: "M2 12h2" }] ], cls);
const iconFilter = (cls = "size-3.5 shrink-0") => createIconSvg([["polygon", { points: "22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" }]], cls);
const iconLayoutList = (cls = "size-3.5 sm:size-4 shrink-0") => createIconSvg([["rect", { width: "7", height: "7", x: "3", y: "3", rx: "1" }], ["rect", { width: "7", height: "7", x: "3", y: "14", rx: "1" }], ["path", { d: "M14 4h7" }], ["path", { d: "M14 9h7" }], ["path", { d: "M14 15h7" }], ["path", { d: "M14 20h7" }]], cls);
const iconLayoutGrid = (cls = "size-3.5 sm:size-4 shrink-0") => createIconSvg([["rect", { width: "7", height: "7", x: "3", y: "3", rx: "1" }], ["rect", { width: "7", height: "7", x: "14", y: "3", rx: "1" }], ["rect", { width: "7", height: "7", x: "14", y: "14", rx: "1" }], ["rect", { width: "7", height: "7", x: "3", y: "14", rx: "1" }]], cls);
const iconShieldAlert = (cls = "size-5 shrink-0 text-negative") => createIconSvg([["path", { d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" }], ["path", { d: "M12 8v4" }], ["path", { d: "M12 16h.01" }]], cls);
const iconShieldCheck = (cls = "size-3.5 shrink-0 text-faint") => createIconSvg([["path", { d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" }], ["path", { d: "m9 12 2 2 4-4" }]], cls);
const iconAlertTriangle = (cls = "size-5 shrink-0") => createIconSvg([["path", { d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" }], ["path", { d: "M12 9v4" }], ["path", { d: "M12 17h.01" }]], cls);
const iconSave = (cls = "size-4 shrink-0") => createIconSvg([["path", { d: "M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" }], ["path", { d: "M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7" }], ["path", { d: "M7 3v4a1 1 0 0 0 1 1h7" }]], cls);
const iconPlus = (cls = "size-4 shrink-0") => createIconSvg([["path", { d: "M5 12h14" }], ["path", { d: "M12 5v14" }]], cls);
const iconX = (cls = "size-5 shrink-0") => createIconSvg([["path", { d: "M18 6 6 18" }], ["path", { d: "m6 6 12 12" }]], cls);
const iconFlame = (cls = "size-3.5 shrink-0") => createIconSvg([["path", { d: "M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" }]], cls);
const iconWrench = (cls = "size-3.5 shrink-0 text-muted") => createIconSvg([["path", { d: "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" }]], cls);
const iconCheckCircle = (cls = "size-3.5 shrink-0") => createIconSvg([["circle", { cx: "12", cy: "12", r: "10" }], ["path", { d: "m9 12 2 2 4-4" }]], cls);
const iconRotateCcw = (cls = "size-3 shrink-0") => createIconSvg([["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" }], ["path", { d: "M3 3v5h5" }]], cls);
const iconScale = (cls = "size-3.5 shrink-0 text-faint") => createIconSvg([["path", { d: "m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z" }], ["path", { d: "m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z" }], ["path", { d: "M7 21h10" }], ["path", { d: "M12 3v18" }], ["path", { d: "M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2" }]], cls);
const iconGauge = (cls = "size-3.5 shrink-0 text-faint") => createIconSvg([["path", { d: "m12 14 4-4" }], ["path", { d: "M3.34 19a10 10 0 1 1 17.32 0" }]], cls);
const iconLayers = (cls = "size-3.5 shrink-0 text-faint") => createIconSvg([["path", { d: "m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z" }], ["path", { d: "m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65" }], ["path", { d: "m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65" }]], cls);
const iconThermometer = (cls = "size-4 shrink-0 text-faint") => createIconSvg([["path", { d: "M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z" }]], cls);
const iconDroplets = (cls = "size-4 shrink-0 text-faint") => createIconSvg([["path", { d: "M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05z" }], ["path", { d: "M12.56 6.6A10.97 10.97 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97" }]], cls);
const iconBell = (cls = "size-4 shrink-0") => createIconSvg([["path", { d: "M10.268 21a2 2 0 0 0 3.464 0" }], ["path", { d: "M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326" }]], cls);

// --- Equipment & Cylinder Vector SVG Illustrations (1:1 Match with Web App) ---
function createWasherSvg(status, sizeClass = "size-28") {
  const svg = svgEl("svg", {
    viewBox: "0 0 100 100",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2.5",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    role: "img",
    "aria-label": `Commercial Washer illustration (${status})`,
  }, `${sizeClass} text-muted transition-colors group-hover:text-ink select-none`);
  svg.append(
    svgEl("rect", { x: "15", y: "10", width: "70", height: "80", rx: "6" }),
    svgEl("line", { x1: "15", y1: "28", x2: "85", y2: "28", "stroke-width": "2" }),
    svgEl("rect", { x: "23", y: "16", width: "16", height: "7", rx: "1.5", "stroke-width": "1.5" }),
    svgEl("circle", { cx: "73", cy: "19.5", r: "3.5", "stroke-width": "1.5" }),
    svgEl("circle", { cx: "50", cy: "58", r: "23", "stroke-width": "2.5" }),
    svgEl("circle", { cx: "50", cy: "58", r: "16", "stroke-width": "1.5", "stroke-dasharray": "4 3" }),
    svgEl("path", { d: "M 72 55 L 72 61", "stroke-width": "2" }),
  );
  return svg;
}

function createDryerSvg(status, sizeClass = "size-28") {
  const svg = svgEl("svg", {
    viewBox: "0 0 100 100",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2.5",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    role: "img",
    "aria-label": `Commercial Dryer illustration (${status})`,
  }, `${sizeClass} text-muted transition-colors group-hover:text-ink select-none`);
  svg.append(
    svgEl("rect", { x: "15", y: "10", width: "70", height: "80", rx: "6" }),
    svgEl("line", { x1: "15", y1: "28", x2: "85", y2: "28", "stroke-width": "2" }),
    svgEl("circle", { cx: "27", cy: "19.5", r: "3.5", "stroke-width": "1.5" }),
    svgEl("circle", { cx: "39", cy: "19.5", r: "3.5", "stroke-width": "1.5" }),
    svgEl("rect", { x: "58", y: "16", width: "18", height: "7", rx: "1.5", "stroke-width": "1.5" }),
    svgEl("circle", { cx: "50", cy: "58", r: "23", "stroke-width": "2.5" }),
    svgEl("circle", { cx: "50", cy: "58", r: "16", "stroke-width": "1.5" }),
    svgEl("line", { x1: "42", y1: "54", x2: "58", y2: "54", "stroke-width": "1.5" }),
    svgEl("line", { x1: "40", y1: "58", x2: "60", y2: "58", "stroke-width": "1.5" }),
    svgEl("line", { x1: "42", y1: "62", x2: "58", y2: "62", "stroke-width": "1.5" }),
    svgEl("path", { d: "M 72 55 L 72 61", "stroke-width": "2" }),
  );
  return svg;
}

function createCylinderSvg(fillPercent, status, isMaintenance, sizeClass = "size-14") {
  const validPct = typeof fillPercent === "number" && Number.isFinite(fillPercent);
  const clamped = validPct ? Math.max(0, Math.min(100, fillPercent)) : 0;

  const svg = svgEl("svg", {
    viewBox: "0 0 100 110",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2.5",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    role: "img",
    "aria-label": validPct ? `LPG Cylinder level: ${clamped.toFixed(1)}%` : "LPG Cylinder level unavailable",
  }, `${sizeClass} text-muted transition-colors group-hover:text-ink select-none`);

  svg.append(
    svgEl("rect", { x: "44", y: "6", width: "12", height: "6", rx: "1.5", "stroke-width": "2" }),
    svgEl("line", { x1: "50", y1: "12", x2: "50", y2: "18", "stroke-width": "2" }),
    svgEl("path", { d: "M 32 24 L 32 15 C 32 13 36 12 50 12 C 64 12 68 13 68 15 L 68 24", "stroke-width": "2" }),
    svgEl("line", { x1: "38", y1: "18", x2: "62", y2: "18", "stroke-width": "1.5" }),
    svgEl("rect", { x: "20", y: "24", width: "60", height: "68", rx: "8", "stroke-width": "2.5" }),
    svgEl("path", { d: "M 28 92 L 28 99 C 28 101 34 102 50 102 C 66 102 72 101 72 99 L 72 92", "stroke-width": "2" }),
  );
  return svg;
}

function createProgressBarSvg(percent, fillClass = "fill-accent", bgClass = "h-1.5 w-full overflow-hidden rounded-full bg-raised") {
  const clamped = Math.round(Math.max(2, Math.min(100, Number.isFinite(percent) ? percent : 0)));
  const svg = svgEl("svg", {
    viewBox: "0 0 100 4",
    preserveAspectRatio: "none",
    role: "progressbar",
    "aria-valuenow": clamped,
    "aria-valuemin": 0,
    "aria-valuemax": 100,
    "aria-label": "Progress indicator",
  }, bgClass);
  svg.append(svgEl("rect", { x: "0", y: "0", width: clamped, height: "4" }, fillClass));
  return svg;
}

function getMachineStatusBadge(device) {
  const observation = device.observation;
  const rawState = String(observation?.state || "UNKNOWN").toUpperCase();
  const isFresh = observation?.freshness === "fresh";
  const isMaint = Boolean(
    device.maintenance_mode
    || String(device.status || "").toLowerCase() === "maintenance"
    || (isFresh && rawState === "MAINTENANCE")
    || rawState === "MAINTENANCE",
  );
  if (isMaint) {
    return {
      effectiveStatus: "MAINTENANCE",
      wrapper: "border-warning/40 bg-warning/10 text-warning",
      dot: "bg-warning",
      label: observation?.fault_code ? `Under maintenance (${observation.fault_code})` : "Under maintenance",
    };
  }
  if (!observation || observation.freshness === "missing") {
    return {
      effectiveStatus: "OFFLINE",
      wrapper: "border-line bg-raised text-muted",
      dot: "bg-muted",
      label: "No approved observation",
    };
  }
  if (!isFresh) {
    return {
      effectiveStatus: "OFFLINE",
      wrapper: "border-line bg-raised text-muted",
      dot: "bg-muted",
      label: rawState && rawState !== "UNKNOWN"
        ? `Current state unknown (last reported ${rawState})`
        : "Offline / Telemetry stale",
    };
  }
  switch (rawState) {
    case "RUNNING":
      return {
        effectiveStatus: "RUNNING",
        wrapper: "border-control bg-raised text-ink",
        dot: "bg-muted",
        label: "Running",
      };
    case "IDLE":
      return {
        effectiveStatus: "IDLE",
        wrapper: "border-idle/40 bg-idle/10 text-idle",
        dot: "bg-idle",
        label: "Idle / Available",
      };
    case "PAUSED":
      return {
        effectiveStatus: "PAUSED",
        wrapper: "border-control bg-raised text-ink",
        dot: "bg-muted",
        label: "Paused",
      };
    case "ERROR":
      return {
        effectiveStatus: "ERROR",
        wrapper: "border-negative/40 bg-negative/10 text-negative",
        dot: "bg-negative",
        label: observation.fault_code ? `Fault: ${observation.fault_code}` : "Error",
      };
    default:
      return {
        effectiveStatus: "OFFLINE",
        wrapper: "border-line bg-raised text-muted",
        dot: "bg-muted",
        label: "Offline",
      };
  }
}

function renderGateway(snapshot) {
  const gateway = snapshot.gateway || {};
  byId("gatewayState").textContent =
    gateway.status === "active" ? "Paired locally" : `Gateway ${gateway.status || "unknown"}`;
  byId("branchIdentity").textContent = gateway.branch_id
    ? `Bound branch: ${gateway.branch_id}`
    : "No active branch binding";
  byId("checkedAt").textContent = `Local data checked ${dateLabel(snapshot.checked_at)}`;
  const checkedAtDot = byId("checkedAtDot");
  if (checkedAtDot) checkedAtDot.className = "size-2 shrink-0 rounded-full bg-positive";
}

const ANALYTICS_REFRESH_INTERVAL_MS = 30000;
let overviewAnalyticsPeriod = "day";
let overviewMachineMetric = "cycles";
let latestOverviewAnalytics = null;
let lastAnalyticsRefreshAt = 0;
let analyticsRequestToken = 0;
const overviewCharts = { machine: null, revenue: null, gas: null, complaints: null, lpgTank: null };

function readThemePalette() {
  const css = typeof getComputedStyle === "function"
    ? getComputedStyle(document.documentElement)
    : { getPropertyValue: () => "" };
  const token = (name, fallback) => css.getPropertyValue(`--color-${name}`).trim() || fallback;
  return {
    accent: token("accent", "#d62d4c"),
    positive: token("positive", "#68c9a3"),
    warning: token("warning", "#e2b763"),
    negative: token("negative", "#ff8a80"),
    navySelected: token("navy-selected", "#8c2038"),
    control: token("control", "#8b90a0"),
    ink: token("ink", "#ffffff"),
    muted: token("muted", "#ffffff"),
    rule: token("rule", "#222630"),
    surface: token("surface", "#181a20"),
  };
}

function chartAnimationDuration() {
  const reduce = typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return reduce ? 0 : 220;
}

function destroyOverviewCharts() {
  for (const key of Object.keys(overviewCharts)) {
    if (overviewCharts[key] && typeof overviewCharts[key].destroy === "function") {
      overviewCharts[key].destroy();
    }
    overviewCharts[key] = null;
  }
}

function mountChart(key, canvasId, config) {
  if (overviewCharts[key] && typeof overviewCharts[key].destroy === "function") {
    overviewCharts[key].destroy();
    overviewCharts[key] = null;
  }
  const canvas = byId(canvasId);
  const ChartCtor = typeof Chart === "function" ? Chart : (typeof window !== "undefined" ? window.Chart : null);
  if (!canvas || typeof ChartCtor !== "function") return null;
  overviewCharts[key] = new ChartCtor(canvas, config);
  return overviewCharts[key];
}

function togglePanelState(wrapId, emptyId, emptyMessage) {
  const wrap = byId(wrapId);
  const emptyEl = byId(emptyId);
  if (emptyMessage) {
    if (emptyEl) {
      emptyEl.textContent = emptyMessage;
      emptyEl.classList.remove("hidden");
    }
    if (wrap) wrap.classList.add("hidden");
    return false;
  }
  if (emptyEl) {
    emptyEl.textContent = "";
    emptyEl.classList.add("hidden");
  }
  if (wrap) wrap.classList.remove("hidden");
  return true;
}

function renderMachineBreakdownTable(machines) {
  const tbody = byId("overviewMachineTableBody");
  if (!tbody) return;
  tbody.replaceChildren();
  if (!machines.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 4;
    cell.className = "px-3 py-3 text-center text-muted";
    cell.textContent = "No approved machines recorded";
    row.append(cell);
    tbody.append(row);
    return;
  }
  for (const machine of machines) {
    const row = document.createElement("tr");
    const nameCell = document.createElement("td");
    nameCell.className = "px-3 py-2 font-medium text-ink";
    nameCell.textContent = machine.label || machine.source_id || "—";

    const cyclesCell = document.createElement("td");
    cyclesCell.className = "px-3 py-2 text-right tabular-nums text-ink";
    cyclesCell.textContent = String(machine.completed_cycles ?? 0);

    const minsCell = document.createElement("td");
    minsCell.className = "px-3 py-2 text-right tabular-nums text-ink";
    minsCell.textContent = Number(machine.running_minutes ?? 0).toFixed(1);

    const revCell = document.createElement("td");
    revCell.className = "px-3 py-2 text-right tabular-nums text-ink";
    revCell.textContent = Number(machine.estimated_revenue_myr ?? 0).toFixed(2);

    row.append(nameCell, cyclesCell, minsCell, revCell);
    tbody.append(row);
  }
}

function resolveMachinePrograms(data, machines) {
  if (Array.isArray(data?.programs) && data.programs.length) {
    return data.programs;
  }
  const seen = new Map();
  for (const machine of machines) {
    const byProg = machine?.cycles_by_program;
    if (!byProg || typeof byProg !== "object") continue;
    for (const pid of Object.keys(byProg)) {
      if (!seen.has(pid)) {
        const label = pid === "quick" ? "Quick" : pid === "standard" ? "Standard" : pid.replaceAll("_", " ");
        seen.set(pid, { program_id: pid, label });
      }
    }
  }
  return [...seen.values()];
}

function renderMachineMetricsChart(data) {
  if (!byId("overviewAnalyticsSection")) return;
  const palette = readThemePalette();
  const animDuration = chartAnimationDuration();
  const machines = Array.isArray(data?.machines) ? data.machines : [];
  const labelMap = {
    cycles: "Completed cycles by program",
    running: "Total running minutes by machine",
    revenue: "Estimated revenue by machine",
  };
  if (byId("overviewMachineChartLabel")) {
    byId("overviewMachineChartLabel").textContent = labelMap[overviewMachineMetric] || labelMap.cycles;
  }

  const showMachineChart = togglePanelState(
    "overviewMachineChartWrap",
    "overviewMachineEmpty",
    machines.length ? "" : "No approved machines for this gateway.",
  );
  if (!showMachineChart) {
    mountChart("machine", "overviewMachineChart", null);
    return;
  }

  const machineLabels = machines.map(m => m.label || m.source_id);
  const seriesColors = [palette.accent, palette.positive, palette.warning, palette.navySelected, palette.muted, palette.control];
  let datasets = [];
  let yTitle = "Cycles";
  let precision;
  let stacked = false;
  let showLegend = false;
  let suggestedMax;

  if (overviewMachineMetric === "cycles") {
    stacked = true;
    const programs = resolveMachinePrograms(data, machines);
    if (programs.length) {
      showLegend = true;
      datasets = programs.map((prog, index) => ({
        label: prog.label || prog.program_id,
        data: machines.map(m => Number(m.cycles_by_program?.[prog.program_id] || 0)),
        backgroundColor: seriesColors[index % seriesColors.length],
        borderRadius: 3,
        maxBarThickness: 48,
      }));
    } else {
      suggestedMax = 3;
      datasets = [{
        label: "Completed cycles",
        data: machines.map(() => 0),
        backgroundColor: palette.accent,
        borderRadius: 4,
        maxBarThickness: 48,
      }];
    }
    precision = 0;
  } else if (overviewMachineMetric === "running") {
    yTitle = "Minutes";
    datasets = [{
      label: "Running minutes",
      data: machines.map(m => Number(m.running_minutes || 0)),
      backgroundColor: palette.warning,
      borderRadius: 4,
      maxBarThickness: 48,
    }];
  } else {
    yTitle = "RM";
    datasets = [{
      label: "Estimated revenue (RM)",
      data: machines.map(m => Number(m.estimated_revenue_myr || 0)),
      backgroundColor: palette.positive,
      borderRadius: 4,
      maxBarThickness: 48,
    }];
  }

  const yTicks = { color: palette.muted, font: { size: 11 } };
  if (precision !== undefined) yTicks.precision = precision;

  mountChart("machine", "overviewMachineChart", {
    type: "bar",
    data: {
      labels: machineLabels,
      datasets,
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: animDuration },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: showLegend, labels: { color: palette.ink, boxWidth: 12, font: { size: 11 } } },
      },
      scales: {
        x: {
          stacked,
          ticks: { color: palette.muted, font: { size: 11 } },
          grid: { display: false },
        },
        y: {
          stacked,
          beginAtZero: true,
          ...(suggestedMax !== undefined ? { suggestedMax } : {}),
          title: { display: true, text: yTitle, color: palette.muted, font: { size: 11 } },
          ticks: yTicks,
          grid: { color: palette.rule },
        },
      },
    },
  });
}

function updateMachineMetricButtons(activeMetric) {
  if (typeof document.querySelectorAll !== "function") return;
  document.querySelectorAll("[data-machine-metric]").forEach(button => {
    const selected = button.dataset.machineMetric === activeMetric;
    button.setAttribute("aria-pressed", String(selected));
    button.className = selected
      ? "min-h-11 cursor-pointer rounded-full px-3.5 text-xs font-semibold bg-navy text-ink transition-colors focus-visible:outline-2 focus-visible:outline-accent"
      : "min-h-11 cursor-pointer rounded-full px-3.5 text-xs font-medium text-muted transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent";
  });
}

function renderOverviewAnalytics(data) {
  if (!byId("overviewAnalyticsSection")) return;
  latestOverviewAnalytics = data;
  const palette = readThemePalette();
  const animDuration = chartAnimationDuration();
  const summary = data?.summary || {};
  const machines = Array.isArray(data?.machines) ? data.machines : [];
  const revenueSeries = Array.isArray(data?.revenue_series) ? data.revenue_series : [];
  const complaints = data?.complaints || {};

  if (byId("analyticsTotalCycles")) {
    byId("analyticsTotalCycles").textContent = summary.completed_cycles != null ? String(summary.completed_cycles) : "—";
  }
  if (byId("analyticsTotalMinutes")) {
    byId("analyticsTotalMinutes").textContent = summary.running_minutes != null
      ? `${Number(summary.running_minutes).toFixed(1)} min`
      : "—";
  }
  if (byId("analyticsTotalRevenue")) {
    byId("analyticsTotalRevenue").textContent = summary.estimated_revenue_myr != null
      ? `RM ${Number(summary.estimated_revenue_myr).toFixed(2)}`
      : "—";
  }

  // 1. Toggleable machine metrics bar chart (Cycles stacked by program | Running min | Revenue RM) + table
  renderMachineBreakdownTable(machines);
  renderMachineMetricsChart(data);

  // 2. Revenue line chart (per-period revenue across all machines: hourly for Today, daily for 7d/30d)
  const isHourlyRevenue = data?.period === "day" || data?.granularity === "hour";
  const revenueHeadingText = isHourlyRevenue ? "Hourly estimated revenue" : "Daily estimated revenue";
  if (byId("overviewRevenueChartHeading")) {
    byId("overviewRevenueChartHeading").textContent = revenueHeadingText;
  }
  if (byId("overviewRevenueChart")) {
    byId("overviewRevenueChart").setAttribute("aria-label", `${revenueHeadingText} by period`);
  }
  if (byId("overviewRevenueWindow")) {
    byId("overviewRevenueWindow").textContent = data?.granularity === "hour" ? "Hourly MYT" : "Daily MYT";
  }
  const showRevenueChart = togglePanelState(
    "overviewRevenueChartWrap",
    "overviewRevenueEmpty",
    revenueSeries.length ? "" : "No revenue timeline data available.",
  );
  if (showRevenueChart) {
    mountChart("revenue", "overviewRevenueChart", {
      type: "line",
      data: {
        labels: revenueSeries.map(pt => pt.label),
        datasets: [
          {
            label: isHourlyRevenue ? "Hourly revenue (RM)" : "Daily revenue (RM)",
            data: revenueSeries.map(pt => Number(pt.period_revenue_myr || 0)),
            borderColor: palette.positive,
            backgroundColor: "rgba(46, 160, 67, 0.16)",
            fill: true,
            tension: 0.2,
            pointRadius: revenueSeries.length > 15 ? 2 : 3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: animDuration },
        plugins: {
          legend: { display: false },
        },
        scales: {
          x: {
            ticks: { color: palette.muted, maxRotation: 0, autoSkip: true, font: { size: 11 } },
            grid: { display: false },
          },
          y: {
            beginAtZero: true,
            title: { display: true, text: "RM", color: palette.muted, font: { size: 11 } },
            ticks: { color: palette.muted, font: { size: 11 } },
            grid: { color: palette.rule },
          },
        },
      },
    });
  }

  // 3. Customer complaints received by period (deferred intake frame; never fabricated zeros)
  const complaintsImplemented = Boolean(complaints.implemented);
  const complaintLabels = complaintsImplemented && Array.isArray(complaints.series)
    ? complaints.series.map(pt => pt.label)
    : revenueSeries.map(pt => pt.label);
  const complaintValues = complaintsImplemented && Array.isArray(complaints.series)
    ? complaints.series.map(pt => Number(pt.count || 0))
    : complaintLabels.map(() => null);
  if (byId("overviewComplaintsMode")) {
    byId("overviewComplaintsMode").textContent = complaintsImplemented ? "Recorded reports" : "Intake pending";
  }
  const complaintStatusEl = byId("overviewComplaintsStatus");
  if (complaintStatusEl) {
    if (complaintsImplemented) {
      complaintStatusEl.textContent = "";
      complaintStatusEl.classList.add("hidden");
    } else {
      complaintStatusEl.textContent = "Customer complaint intake is not implemented yet.";
      complaintStatusEl.classList.remove("hidden");
    }
  }
  mountChart("complaints", "overviewComplaintsChart", {
    type: "bar",
    data: {
      labels: complaintLabels,
      datasets: [
        {
          label: "Complaints",
          data: complaintValues,
          backgroundColor: palette.warning,
          borderRadius: 4,
          maxBarThickness: 24,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: animDuration },
      plugins: {
        legend: { display: false },
      },
      scales: {
        x: {
          ticks: { color: palette.muted, maxRotation: 0, autoSkip: true, font: { size: 11 } },
          grid: { display: false },
        },
        y: {
          beginAtZero: true,
          suggestedMax: 5,
          title: { display: true, text: "Count", color: palette.muted, font: { size: 11 } },
          ticks: { precision: 0, color: palette.muted, font: { size: 11 } },
          grid: { color: palette.rule },
        },
      },
    },
  });
}

async function refreshOverviewAnalytics(force = false) {
  if (!byId("overviewAnalyticsSection")) return;
  const nowMs = Date.now();
  if (!force && nowMs - lastAnalyticsRefreshAt < ANALYTICS_REFRESH_INTERVAL_MS) return;
  const requestId = ++analyticsRequestToken;
  const notice = byId("analyticsNotice");
  try {
    const response = await fetch(`/api/dashboard/overview/analytics?period=${encodeURIComponent(overviewAnalyticsPeriod)}`);
    if (!response.ok) throw new Error("Analytics unavailable");
    const payload = await response.json();
    if (requestId !== analyticsRequestToken) return;
    lastAnalyticsRefreshAt = Date.now();
    renderOverviewAnalytics(payload);
    if (notice) {
      notice.textContent = "";
      notice.classList.add("hidden");
    }
  } catch {
    if (requestId !== analyticsRequestToken) return;
    if (notice) {
      notice.textContent = "Operational analytics could not be refreshed. Any values shown are from the last successful check.";
      notice.classList.remove("hidden");
    }
  }
}

function updateAnalyticsPeriodButtons(activePeriod) {
  if (typeof document.querySelectorAll !== "function") return;
  document.querySelectorAll("[data-analytics-period]").forEach(button => {
    const selected = button.dataset.analyticsPeriod === activePeriod;
    button.setAttribute("aria-pressed", String(selected));
    button.className = selected
      ? "min-h-11 cursor-pointer rounded-full px-3.5 text-xs font-semibold bg-navy text-ink transition-colors focus-visible:outline-2 focus-visible:outline-accent"
      : "min-h-11 cursor-pointer rounded-full px-3.5 text-xs font-medium text-muted transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent";
  });
}

function buildOverviewLpgTankEntries(safetyNodes, palette) {
  const nodes = Array.isArray(safetyNodes) ? safetyNodes : [];
  return nodes.map(node => {
    const label = node?.label || node?.source_id || "LPG node";
    const maintenance = Boolean(
      node?.maintenance_mode
      || node?.weight_evaluation_paused
      || String(node?.status || "").toLowerCase() === "maintenance"
    );
    const obs = node?.observation || null;
    const freshness = obs ? String(obs.freshness || "unknown") : "unknown";
    const quality = (obs && typeof obs.quality === "object" && obs.quality) || {};
    const values = (obs && typeof obs.values === "object" && obs.values) || {};
    const rawPercent = values.lpg_percent;
    const validPercent = typeof rawPercent === "number" && Number.isFinite(rawPercent) && rawPercent >= 0 && rawPercent <= 100
      ? rawPercent
      : null;

    let percent = null;
    let stateLabel = "No reading";
    let tone = "neutral";
    let barColor = palette.muted;

    if (maintenance) {
      stateLabel = "Maintenance";
      tone = "warning";
    } else if (!obs || freshness === "unknown") {
      stateLabel = "No reading";
    } else if (freshness === "offline") {
      stateLabel = "Offline";
      tone = "negative";
    } else if (freshness === "stale") {
      stateLabel = "Stale";
      tone = "warning";
    } else if (quality.weight_valid === false) {
      stateLabel = "Scale fault";
      tone = "negative";
    } else if (validPercent === null) {
      stateLabel = "Calibrate tank";
      tone = "warning";
    } else {
      percent = validPercent;
      stateLabel = `${validPercent.toFixed(1)}%`;
      if (validPercent < 5) {
        tone = "negative";
        barColor = palette.negative;
      } else if (validPercent < 15) {
        tone = "warning";
        barColor = palette.warning;
      } else {
        tone = "positive";
        barColor = palette.positive;
      }
    }

    const rawWeightKg = values.lpg_weight_kg;
    const weightLabel = percent !== null && typeof rawWeightKg === "number" && Number.isFinite(rawWeightKg)
      ? `${rawWeightKg.toFixed(2)} kg`
      : null;

    return {
      source_id: node?.source_id || label,
      label,
      percent,
      stateLabel,
      weightLabel,
      tone,
      barColor,
    };
  });
}

function renderOverviewLpgTankLevels(safetyNodes) {
  if (!byId("overviewLpgTankSection")) return;
  const palette = readThemePalette();
  const entries = buildOverviewLpgTankEntries(safetyNodes, palette);
  const liveCount = entries.filter(item => item.percent !== null).length;

  const statusEl = byId("overviewLpgTankStatus");
  if (statusEl) {
    if (!entries.length) {
      statusEl.textContent = "No LPG nodes";
    } else if (liveCount === entries.length) {
      statusEl.textContent = `${liveCount} live ${liveCount === 1 ? "node" : "nodes"}`;
    } else {
      statusEl.textContent = `${liveCount} of ${entries.length} live`;
    }
  }

  const listEl = byId("overviewLpgTankDetails");
  if (listEl) {
    listEl.replaceChildren();
    for (const item of entries) {
      const li = document.createElement("li");
      li.className = "flex min-w-0 items-center justify-between gap-2 rounded-lg border border-rule bg-raised px-3 py-2";
      const nameEl = text("span", "truncate font-medium text-ink", item.label);
      const rightEl = document.createElement("span");
      const toneClass = item.tone === "positive"
        ? "text-positive"
        : item.tone === "warning"
          ? "text-warning"
          : item.tone === "negative"
            ? "text-negative"
            : "text-muted";
      rightEl.className = `shrink-0 font-semibold tabular-nums ${toneClass}`;
      rightEl.textContent = item.weightLabel ? `${item.stateLabel} (${item.weightLabel})` : item.stateLabel;
      li.append(nameEl, rightEl);
      listEl.append(li);
    }
    listEl.classList.toggle("hidden", entries.length === 0);
  }

  const showChart = togglePanelState(
    "overviewLpgTankChartWrap",
    "overviewLpgTankEmpty",
    entries.length ? "" : "No LPG edge nodes paired locally.",
  );
  if (!showChart) {
    if (overviewCharts.lpgTank && typeof overviewCharts.lpgTank.destroy === "function") {
      overviewCharts.lpgTank.destroy();
      overviewCharts.lpgTank = null;
    }
    return;
  }

  const horizontal = entries.length > 4;
  const categoryAxis = {
    ticks: { color: palette.muted, font: { size: 11 } },
    grid: { display: false },
  };
  const percentAxis = {
    min: 0,
    max: 100,
    title: { display: true, text: "Tank level (%)", color: palette.muted, font: { size: 11 } },
    ticks: {
      color: palette.muted,
      font: { size: 11 },
      callback: value => `${value}%`,
    },
    grid: { color: palette.rule },
  };

  mountChart("lpgTank", "overviewLpgTankChart", {
    type: "bar",
    data: {
      labels: entries.map(item => item.label),
      datasets: [
        {
          label: "Gas tank level (%)",
          data: entries.map(item => item.percent),
          backgroundColor: entries.map(item => item.barColor),
          borderRadius: 4,
          maxBarThickness: 48,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      indexAxis: horizontal ? "y" : "x",
      animation: { duration: chartAnimationDuration() },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => {
              const entry = entries[ctx.dataIndex];
              if (!entry) return "";
              return entry.weightLabel ? `${entry.stateLabel} (${entry.weightLabel})` : entry.stateLabel;
            },
          },
        },
      },
      scales: horizontal
        ? { x: percentAxis, y: categoryAxis }
        : { x: categoryAxis, y: percentAxis },
    },
  });
}

function renderOverview(snapshot) {
  byId("machineCount").textContent = snapshot.device_counts?.machines ?? "—";
  byId("safetyCount").textContent = snapshot.device_counts?.safety_nodes ?? "—";
  const counts = snapshot.freshness_counts || {};
  byId("deviceFreshness").textContent =
    `${counts.fresh ?? 0} fresh, ${counts.stale ?? 0} stale, ${counts.offline ?? 0} offline, ${snapshot.unknown_devices ?? 0} without readings`;
  for (const [id, key] of [["pendingCount", "pending"], ["syncedCount", "synced"], ["quarantinedCount", "quarantined"]]) {
    byId(id).textContent = snapshot.sync ? String(snapshot.sync[key] ?? 0) : "—";
  }
  renderOverviewLpgTankLevels(snapshot.safety_nodes || []);
  renderDiscoveries(snapshot.discoveries || []);
}

let localCommissionHandlers = {
  openApprove: null,
  dismiss: null,
};

function renderDiscoveries(discoveries) {
  const section = byId("discoveriesSection");
  const list = byId("discoveriesList");
  list.replaceChildren();
  section.classList.toggle("hidden", discoveries.length === 0);
  for (const device of discoveries) {
    const card = text("article", "min-w-0 rounded-lg border border-rule bg-raised p-4 flex flex-col justify-between gap-3", "");
    const top = text("div", "min-w-0", "");
    top.append(text("h3", "break-all text-sm font-semibold text-ink", device.source_id));
    const facts = text("dl", "mt-3", "");
    facts.append(
      metadata("Suggested type", device.suggested_type || "Unknown"),
      metadata("Last seen", dateLabel(device.last_seen_at)),
    );
    top.append(facts);
    card.append(top);
    if (device.candidate_id && typeof localCommissionHandlers.openApprove === "function") {
      const actions = text("div", "flex flex-col gap-2 border-t border-rule pt-3 sm:flex-row", "");
      const approveBtn = text(
        "button",
        "inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-full bg-navy px-4 text-xs font-semibold text-ink transition-colors hover:bg-navy-hover focus-visible:outline-2 focus-visible:outline-accent",
        "Approve & Commission",
      );
      approveBtn.type = "button";
      approveBtn.addEventListener("click", () => localCommissionHandlers.openApprove(device));
      const dismissBtn = text(
        "button",
        "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full border border-line bg-surface px-4 text-xs font-medium text-muted transition-colors hover:border-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent",
        "Dismiss",
      );
      dismissBtn.type = "button";
      dismissBtn.addEventListener("click", () => localCommissionHandlers.dismiss(device));
      actions.append(approveBtn, dismissBtn);
      card.append(actions);
    }
    list.append(card);
  }
}

let historyRecords = null;
let historyCategory = "lpg";
const historyViewState = {
  lpg: { page: 1, period: "all", delivery: "all" },
  machine: { page: 1, period: "all", delivery: "all" },
};
let historyPageMeta = { page: 1, page_size: 10, total: 0, total_pages: 1 };
let historyRequestSeq = 0;
let paused = false;

function syncHistoryControls() {
  const viewState = historyViewState[historyCategory] || historyViewState.lpg;
  if (typeof document.querySelectorAll === "function") {
    document.querySelectorAll("[data-history-category]").forEach(item => {
      const selected = item.dataset.historyCategory === historyCategory;
      item.setAttribute("aria-pressed", String(selected));
      item.classList.toggle("bg-navy", selected);
      item.classList.toggle("border-navy", selected);
      item.classList.toggle("font-semibold", selected);
      item.classList.toggle("bg-raised", !selected);
      item.classList.toggle("border-line", !selected);
    });
    document.querySelectorAll("[data-history-filter]").forEach(item => {
      const selected = item.dataset.historyFilter === viewState.delivery;
      item.setAttribute("aria-pressed", String(selected));
      item.classList.toggle("bg-navy", selected);
      item.classList.toggle("border-navy", selected);
      item.classList.toggle("font-semibold", selected);
      item.classList.toggle("bg-raised", !selected);
      item.classList.toggle("border-line", !selected);
    });
  }
  const periodSelect = byId("historyPeriod");
  if (periodSelect && periodSelect.value !== viewState.period) {
    periodSelect.value = viewState.period;
  }
}

function renderHistory() {
  const rows = byId("historyRows");
  const countEl = byId("historyCount");
  const pageLabel = byId("historyPageLabel");
  const prevBtn = byId("historyPrevPage");
  const nextBtn = byId("historyNextPage");
  if (!rows) return;
  rows.replaceChildren();
  const viewState = historyViewState[historyCategory] || historyViewState.lpg;
  const catLabel = historyCategory === "lpg" ? "LPG records" : "machine records";
  if (historyRecords === null) {
    const row = document.createElement("tr");
    const cell = text("td", "px-3 py-4 text-muted", "Recent records unavailable");
    cell.colSpan = 4;
    row.append(cell);
    rows.append(row);
    if (countEl) countEl.textContent = `0 ${catLabel}`;
    if (pageLabel) pageLabel.textContent = "Page 1 of 1";
    if (prevBtn) prevBtn.disabled = true;
    if (nextBtn) nextBtn.disabled = true;
    return;
  }
  const shown = historyRecords;
  if (!shown.length) {
    const row = document.createElement("tr");
    const hasFilters = viewState.delivery !== "all" || viewState.period !== "all";
    const emptyText = hasFilters
      ? "No records match these filters"
      : (historyCategory === "lpg" ? "No local LPG node records for this gateway" : "No local machine records for this gateway");
    const cell = text("td", "px-3 py-4 text-muted", emptyText);
    cell.colSpan = 4;
    row.append(cell);
    rows.append(row);
  }
  for (const record of shown) {
    const row = document.createElement("tr");
    for (const val of [record.source_id || "Unknown source", dateLabel(record.sample_at),
                       record.sync_state || "unknown", record.quarantine_reason || "—"]) {
      row.append(text("td", "max-w-48 break-words px-3 py-3 text-muted", val));
    }
    rows.append(row);
  }
  const metaPage = Math.max(1, Number(historyPageMeta.page) || 1);
  const metaPages = Math.max(1, Number(historyPageMeta.total_pages) || 1);
  const metaSize = Math.max(1, Number(historyPageMeta.page_size) || 10);
  const metaTotal = Math.max(0, Number(historyPageMeta.total) || 0);
  if (countEl) {
    if (shown.length > 0 && metaTotal > 0) {
      const startIdx = (metaPage - 1) * metaSize + 1;
      const endIdx = Math.min(metaTotal, startIdx + shown.length - 1);
      countEl.textContent = `Showing ${startIdx}–${endIdx} of ${metaTotal} ${catLabel}`;
    } else {
      countEl.textContent = `0 ${catLabel}`;
    }
    countEl.classList.remove("hidden");
  }
  if (pageLabel) pageLabel.textContent = `Page ${metaPage} of ${metaPages}`;
  if (prevBtn) prevBtn.disabled = metaPage <= 1;
  if (nextBtn) nextBtn.disabled = metaPage >= metaPages;
}

async function refreshHistory() {
  const reqSeq = ++historyRequestSeq;
  const reqCategory = historyCategory;
  const viewState = historyViewState[reqCategory] || historyViewState.lpg;
  const params = new URLSearchParams({
    category: reqCategory,
    period: viewState.period,
    delivery: viewState.delivery,
    page: String(viewState.page),
  });
  try {
    const response = await fetch(`/api/dashboard/history?${params.toString()}`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error("History unavailable");
    const result = await response.json();
    if (!Array.isArray(result.records)) throw new Error("Malformed history");
    if (reqSeq !== historyRequestSeq || reqCategory !== historyCategory) return;
    if (typeof result.total === "number" && typeof result.total_pages === "number") {
      const serverPage = Math.max(1, Number(result.page) || 1);
      viewState.page = serverPage;
      historyPageMeta = {
        page: serverPage,
        page_size: Number(result.page_size) || 10,
        total: result.total,
        total_pages: Math.max(1, result.total_pages),
      };
      historyRecords = result.records;
    } else {
      // Legacy array-only mock compatibility fallback
      const filtered = result.records.filter(rec => viewState.delivery === "all" || rec.sync_state === viewState.delivery);
      historyPageMeta = { page: 1, page_size: 10, total: filtered.length, total_pages: 1 };
      historyRecords = filtered;
    }
    byId("historyNotice").classList.add("hidden");
    syncHistoryControls();
    renderHistory();
  } catch {
    if (reqSeq !== historyRequestSeq) return;
    byId("historyNotice").textContent = "Recent records could not be refreshed; retained rows may be old.";
    byId("historyNotice").classList.remove("hidden");
    renderHistory();
  }
}

// --- Machine Fleet State & Helpers ---
let vendorCatalog;
let activeMachineDialog = null;
let activeMachineModal = null;
let lastMachinesSnapshot = null;
let activeCardRemainingUpdaters = [];
let machineTypeFilter = "all";
let machineStatusFilter = "all";
let machineViewMode = "grid";

// Per-machine local monotonic countdown tracker keyed by source_id.
// Seeded from cycle runtime on IDLE -> RUNNING so MQTT/MariaDB polling lag never stalls or jumps the timer.
const machineRuntimeTimers = new Map();

function syncMachineRuntimeTimer(device, computed) {
  const sourceId = device?.source_id;
  if (!sourceId) return;
  const { effectiveStatus, isFresh, durationSecs, remainingSecs } = computed;
  const prev = machineRuntimeTimers.get(sourceId);
  const now = Date.now();
  const serverRemaining = typeof remainingSecs === "number" && Number.isFinite(remainingSecs)
    ? Math.max(0, Math.round(remainingSecs))
    : null;
  const serverDuration = typeof durationSecs === "number" && Number.isFinite(durationSecs) && durationSecs > 0
    ? Math.round(durationSecs)
    : null;

  if (!isFresh || !["RUNNING", "PAUSED"].includes(effectiveStatus)) {
    machineRuntimeTimers.set(sourceId, {
      status: effectiveStatus,
      endsAtMs: null,
      pausedRemainingSecs: null,
      durationSecs: serverDuration,
    });
    return;
  }

  if (effectiveStatus === "RUNNING") {
    if (!prev || prev.status !== "RUNNING") {
      const isTransitionFromIdle = Boolean(prev && prev.status === "IDLE");
      const resumedFromPause = prev?.status === "PAUSED"
        ? (serverRemaining !== null && serverRemaining > 0 ? serverRemaining : prev.pausedRemainingSecs)
        : null;
      const initialSecs = resumedFromPause !== null
        ? resumedFromPause
        : serverRemaining !== null && (serverRemaining > 0 || !isTransitionFromIdle || serverDuration === null)
          ? serverRemaining
          : serverDuration;
      const safeSecs = typeof initialSecs === "number" && Number.isFinite(initialSecs)
        ? Math.max(0, Math.round(initialSecs))
        : null;
      machineRuntimeTimers.set(sourceId, {
        status: "RUNNING",
        endsAtMs: safeSecs !== null ? now + safeSecs * 1000 : null,
        pausedRemainingSecs: null,
        durationSecs: serverDuration ?? prev?.durationSecs ?? null,
      });
      return;
    }
    if (prev.endsAtMs === null) {
      const lateSecs = serverRemaining ?? serverDuration;
      if (typeof lateSecs === "number" && Number.isFinite(lateSecs)) {
        prev.endsAtMs = now + Math.max(0, Math.round(lateSecs)) * 1000;
      }
      return;
    }
    if (serverRemaining !== null) {
      const trackedSecs = Math.max(0, Math.ceil((prev.endsAtMs - now) / 1000));
      if (Math.abs(trackedSecs - serverRemaining) > 3) {
        prev.endsAtMs = now + serverRemaining * 1000;
      }
    }
    return;
  }

  if (!prev || prev.status !== "PAUSED") {
    let frozenSecs = null;
    if (serverRemaining !== null) {
      frozenSecs = serverRemaining;
    } else if (prev?.status === "RUNNING" && typeof prev.endsAtMs === "number") {
      frozenSecs = Math.max(0, Math.ceil((prev.endsAtMs - now) / 1000));
    } else if (serverDuration !== null) {
      frozenSecs = serverDuration;
    }
    machineRuntimeTimers.set(sourceId, {
      status: "PAUSED",
      endsAtMs: null,
      pausedRemainingSecs: frozenSecs,
      durationSecs: serverDuration ?? prev?.durationSecs ?? null,
    });
    return;
  }

  if (serverRemaining !== null && (prev.pausedRemainingSecs === null || Math.abs(prev.pausedRemainingSecs - serverRemaining) > 1)) {
    prev.pausedRemainingSecs = serverRemaining;
  }
}

function getTrackedRemainingSecs(sourceId, effectiveStatus, isFresh, fallbackRemainingSecs) {
  if (!isFresh) return null;
  const entry = sourceId ? machineRuntimeTimers.get(sourceId) : null;
  if (effectiveStatus === "RUNNING" && entry && typeof entry.endsAtMs === "number") {
    return Math.max(0, Math.ceil((entry.endsAtMs - Date.now()) / 1000));
  }
  if (effectiveStatus === "PAUSED" && entry && typeof entry.pausedRemainingSecs === "number") {
    return Math.max(0, Math.round(entry.pausedRemainingSecs));
  }
  return fallbackRemainingSecs !== null && Number.isFinite(fallbackRemainingSecs)
    ? Math.max(0, Math.round(fallbackRemainingSecs))
    : null;
}

function formatCountdownSeconds(totalSeconds) {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  const clock = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return `${clock} (${safe} s)`;
}

const formatRemainingEstimateText = (sourceId, effectiveStatus, isFresh, remainingSecs) => {
  if (!isFresh || !["RUNNING", "PAUSED"].includes(effectiveStatus)) {
    return "—";
  }
  const liveSecs = getTrackedRemainingSecs(sourceId, effectiveStatus, isFresh, remainingSecs);
  if (liveSecs !== null) {
    return formatCountdownSeconds(liveSecs);
  }
  return effectiveStatus === "PAUSED" ? "Paused" : "—";
};

const getVendorCatalog = () => vendorCatalog ||= fetch("/static/vendor-parameters.json").then(response => {
  if (!response.ok) throw new Error("Vendor reference unavailable");
  return response.json();
});

function getMachineComputed(device) {
  const observation = device.observation;
  const isFresh = observation?.freshness === "fresh";
  const badge = getMachineStatusBadge(device);
  const effectiveStatus = badge.effectiveStatus;
  const settings = observation?.settings || {};
  const isWasher = device.type !== "dryer";
  const durationSecs = value(observation, "duration_seconds") ?? (typeof settings.duration_seconds === "number" ? settings.duration_seconds : null);
  const durationMins = durationSecs === null ? null : Math.max(1, Math.round(durationSecs / 60));
  const rawRemaining = value(observation, "remaining_seconds") ?? observation?.remaining_seconds ?? null;
  const parsedRemaining = typeof rawRemaining === "number"
    ? rawRemaining
    : typeof rawRemaining === "string" && rawRemaining.trim() !== ""
      ? Number(rawRemaining)
      : null;
  const remainingSecs = isFresh && parsedRemaining !== null && Number.isFinite(parsedRemaining)
    ? parsedRemaining
    : null;
  const remainingMins = remainingSecs !== null ? Math.floor(Math.max(0, Math.round(remainingSecs)) / 60) : 0;
  const rawPrice = value(observation, "price") ?? (settings.price_myr !== undefined ? Number(settings.price_myr) : null);
  const priceVal = rawPrice !== null && Number.isFinite(rawPrice) ? rawPrice : null;
  const programName = !isFresh
    ? "—"
    : settings.program_id === "quick"
      ? (isWasher ? "Quick Wash" : "Quick Dry")
      : settings.program_id === "standard"
        ? (isWasher ? "Standard Wash" : "Standard Dry")
        : typeof settings.program_id === "string" && settings.program_id
          ? settings.program_id.replaceAll("_", " ").replace(/\b\w/g, letter => letter.toUpperCase())
          : effectiveStatus === "IDLE" ? "Standby" : "Unknown";

  const remainingText = effectiveStatus === "RUNNING"
    ? remainingSecs === null ? "Remaining time unknown" : `${formatCountdownSeconds(remainingSecs)} remaining`
    : effectiveStatus === "PAUSED"
      ? remainingSecs === null ? "Remaining time unknown (Paused)" : `${formatCountdownSeconds(remainingSecs)} remaining (Paused)`
      : effectiveStatus === "IDLE"
        ? durationSecs === null ? "Ready" : `Ready (${formatCountdownSeconds(durationSecs)} cycle)`
        : effectiveStatus === "ERROR"
          ? "Cycle interrupted"
          : "Unavailable";

  const progressPct = durationSecs > 0 && remainingSecs !== null
    ? Math.max(0, Math.min(100, ((durationSecs - remainingSecs) / durationSecs) * 100))
    : null;

  return {
    observation,
    isFresh,
    badge,
    effectiveStatus,
    settings,
    isWasher,
    durationSecs,
    durationMins,
    remainingSecs,
    remainingMins,
    priceVal,
    programName,
    remainingText,
    progressPct,
  };
}

// --- Native SVG Charts for Machine Detail Modal (Tab 2: Statistics & Revenue) ---
function createStatisticsChartCard({ title, subtitle, unit, type, labels, datasets, footerNote }) {
  const wrap = text("div", "rounded-xl border border-line bg-surface p-4 sm:p-5 space-y-4", "");
  const head = text("div", "flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-3", "");
  const titleWrap = text("div", "min-w-0", "");
  titleWrap.append(
    text("h4", "text-xs font-semibold text-ink", title),
    text("p", "mt-0.5 text-xs text-muted", subtitle),
  );
  const legendWrap = text("div", "flex flex-wrap items-center gap-3 text-xs text-muted", "");
  for (const ds of datasets) {
    const item = text("span", "inline-flex items-center gap-1.5", "");
    const dot = text("span", `size-2.5 rounded-full ${ds.dotClass || "bg-positive"}`, "");
    item.append(dot, text("span", "", `${ds.label} (${unit})`));
    legendWrap.append(item);
  }
  head.append(titleWrap, legendWrap);
  wrap.append(head);

  const svg = svgEl("svg", {
    viewBox: "0 0 600 180",
    role: "img",
    "aria-label": `${title} (${unit})`,
  }, "h-44 w-full overflow-visible select-none");

  for (const y of [30, 75, 120, 150]) {
    svg.append(svgEl("line", { x1: "40", y1: y, x2: "580", y2: y, "stroke-width": "1" }, "stroke-rule"));
  }

  const allVals = datasets.flatMap(d => d.data);
  const maxVal = Math.max(10, ...allVals);
  const stepX = labels.length > 1 ? 500 / (labels.length - 1) : 500;

  if (type === "line" && datasets[0]) {
    const pts = datasets[0].data.map((val, idx) => {
      const x = Math.round(55 + idx * stepX);
      const y = Math.round(150 - (val / maxVal) * 110);
      return `${x},${y}`;
    });
    svg.append(svgEl("polyline", {
      fill: "none",
      points: pts.join(" "),
      "stroke-width": "2.5",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }, "stroke-positive"));
    datasets[0].data.forEach((val, idx) => {
      const x = Math.round(55 + idx * stepX);
      const y = Math.round(150 - (val / maxVal) * 110);
      svg.append(svgEl("circle", { cx: x, cy: y, r: "4" }, "fill-positive"));
    });
  } else {
    labels.forEach((_, idx) => {
      const baseX = Math.round(50 + idx * (500 / Math.max(1, labels.length)));
      datasets.forEach((ds, dIdx) => {
        const val = ds.data[idx] || 0;
        const barH = Math.max(3, Math.round((val / maxVal) * 110));
        const barY = 150 - barH;
        const barX = baseX + dIdx * 18;
        svg.append(svgEl("rect", {
          x: barX,
          y: barY,
          width: "14",
          height: barH,
          rx: "2",
        }, ds.fillClass || "fill-positive"));
      });
    });
  }

  labels.forEach((lbl, idx) => {
    const x = type === "line"
      ? Math.round(55 + idx * stepX)
      : Math.round(64 + idx * (500 / Math.max(1, labels.length)));
    const t = svgEl("text", {
      x,
      y: "172",
      "text-anchor": "middle",
      "font-size": "10",
    }, "fill-muted tabular-nums");
    t.textContent = lbl.slice(5);
    svg.append(t);
  });

  wrap.append(svg);
  if (footerNote) {
    wrap.append(text("p", "border-t border-rule pt-2.5 text-xs text-faint", footerNote));
  }
  return wrap;
}

// --- Static Vendor Parameter Groups matching MachineDetailModal.tsx ---
const VENDOR_PARAMETER_GROUPS = [
  ["machine", "Machine"],
  ["inverter", "Inverter"],
  ["input", "Input"],
  ["wash", "Wash"],
  ["water_level", "Water Level"],
  ["extract", "Extract"],
  ["temp", "Temperature"],
  ["door", "Door"],
  ["soap", "Soap"],
  ["coin", "Coin"],
  ["others", "Others"],
];

const VENDOR_GROUP_SPECS = {
  machine: {
    title: "Machine Hardware Parameters",
    items: [
      ["Temperature Display", "Celsius"],
      ["Drain Mode", "Idle"],
      ["Display Cycle Pause button", "No"],
      ["Display Cycle Advance Buttons", "Yes"],
      ["Display Cycle Stop Button", "Yes"],
      ["Start Cycle timer based on water temp", "Yes"],
      ["Start Cycle timer based on water level", "Yes"],
      ["End Cycle Signal Duration(S)", "10 s"],
      ["Drain Valve Type", "Normally open"],
      ["Door Pin", "Yes"],
    ],
  },
  inverter: {
    title: "Inverter Controller Parameters",
    items: [
      ["Inverter Type", "TD-EL"],
      ["Control Type", "Terminal"],
      ["Invertor Speed Ratio", "0.16"],
      ["Max Frequency", "160 Hz (Disabled)", true],
      ["Motor rated frequency", "60 Hz (Disabled)", true],
      ["Motor rated voltage", "380 V (Disabled)", true],
      ["V/F Intermediate frequency", "1.5 Hz (Disabled)", true],
      ["V/F Intermediate voltage", "10 V (Disabled)", true],
      ["V/F Minimum output frequency", "1.5 Hz (Disabled)", true],
      ["V/F Minimum output voltage", "10 V (Disabled)", true],
      ["Output frequency upper limit", "120 % (Disabled)", true],
      ["Output frequency lower limit", "6 % (Disabled)", true],
      ["Acceleration time", "20 s (Disabled)", true],
      ["Deceleration time", "30 s (Disabled)", true],
    ],
  },
  input: {
    title: "Discrete Input Switch Parameters",
    items: [
      ["Door Close Switch Type", "N.O"],
      ["Inverter Error Switch Type", "N.O"],
      ["Unbalance Switch Type", "N.O"],
      ["Door Pin Switch Type", "N.O"],
      ["Emergency Switch Type", "N.C"],
    ],
  },
  wash: {
    title: "Drum Wash Timing & Speed Parameters",
    items: [
      ["Forward and reverse protection time", "5 s"],
      ["Standard washing time", "25 s"],
      ["Standard wash stop time", "5 s"],
      ["Light wash time", "5 s"],
      ["Light wash stop time", "15 s"],
      ["Heavy wash time", "60 s"],
      ["Heavy wash stop time", "5 s"],
      ["Standard wash speed", "55 RPM"],
      ["Light wash speed", "50 RPM"],
      ["Heavy wash speed", "60 RPM"],
      ["Max speed", "60 RPM"],
    ],
  },
  water_level: {
    title: "Water Level & Pressure Sensor Settings",
    items: [
      ["Reference level", "0 cm"],
      ["Low water level", "15 cm"],
      ["Mid water level", "20 cm"],
      ["High water level", "25 cm"],
      ["Overflow level", "45 cm"],
      ["Auto water add", "Yes"],
      ["Add Water Differential Level", "4 cm"],
      ["Water protection time", "300 s"],
      ["Heat protection level", "5 cm (Disabled)", true],
      ["Auto heating", "No"],
      ["Stop level difference", "0 cm"],
    ],
  },
  extract: {
    title: "High-Spin Extraction Parameters",
    items: [
      ["Min level for extract", "5"],
      ["Max level in mid extract", "8"],
      ["Balance time with water", "30 s"],
      ["Balance time without water", "30 s"],
      ["Mid extract time", "60 s"],
      ["High extract time 1 / 2 / 3", "20 s / 20 s / 20 s"],
      ["Longest extract time", "600 s"],
      ["Mid / High extract stop time", "15 s / 30 s"],
      ["Times to run rebalance logic before fail", "2"],
      ["Balance speed", "100 RPM"],
      ["Mid extract speed", "300 RPM"],
      ["High extract speed 1 / 2 / 3 / 4", "700 / 800 / 900 / 950 RPM"],
      ["High extract max speed", "1000 RPM"],
    ],
  },
  temp: {
    title: "Thermal Sensor & Heating Limits",
    items: [
      ["Min work temp", "0 °C"],
      ["Max work temp", "70 °C"],
      ["Manual heat temp", "0 °C"],
      ["Heater Element Installed", "Yes"],
      ["Auto heat temp difference", "5 °C"],
      ["Heat protection time", "1200 s"],
      ["Heater min water level", "10 cm"],
      ["Use Heating Element", "Yes"],
    ],
  },
  door: {
    title: "Door Interlock & Safety Thresholds",
    items: [
      ["Door lock safety temp", "45 °C"],
      ["Door lock safety level", "4 CM"],
      ["Pulse Door Lock Time", "1 s"],
      ["Door lock output mode", "Mode 3"],
    ],
  },
  soap: {
    title: "Chemical & Soap Dispenser Timing",
    items: [
      ["Min Water level before Soap Box Start", "5 CM"],
      ["Soap 1 / 2 time", "20 s / 20 s"],
      ["Soap 3 / 4 time", "20 s / 20 s"],
      ["Soap 5 / 6 time", "20 s / 20 s"],
      ["Soap 7 / 8 time", "20 s / 20 s"],
    ],
  },
  coin: {
    title: "Payment & Coin Mechanism Settings",
    items: [
      ["Price Display Type", "Coin value"],
      ["Coin Value", "100"],
      ["Auto Run After Pay", "Yes"],
      ["Enable discount", "No"],
      ["Currency Symbol & Position", "$ (Suffix)"],
      ["Displayed Decimal Places", "0"],
      ["Waiting Time for Automatic Clearance of Remaining Balance", "30 s"],
    ],
  },
  others: {
    title: "Auxiliary Controller Options",
    items: [
      ["Operation mode", "Opl (On-Premises Laundry)"],
      ["Program display qty", "20"],
      ["Display information", "Speed, Water temp, Water, Soap"],
    ],
  },
};

function machineStatusTileTheme(status) {
  switch (status) {
    case "RUNNING":
      return { cardClass: "border-positive/40 bg-positive/10", valueClass: "text-positive", dotClass: "bg-positive" };
    case "IDLE":
      return { cardClass: "border-idle/40 bg-idle/10", valueClass: "text-idle", dotClass: "bg-idle" };
    case "PAUSED":
      return { cardClass: "border-control/50 bg-navy-selected/50", valueClass: "text-ink", dotClass: "bg-control" };
    case "MAINTENANCE":
      return { cardClass: "border-warning/40 bg-warning/10", valueClass: "text-warning", dotClass: "bg-warning" };
    case "ERROR":
      return { cardClass: "border-negative/40 bg-negative/10", valueClass: "text-negative", dotClass: "bg-negative" };
    default:
      return { cardClass: "border-line bg-raised/40", valueClass: "text-muted", dotClass: "bg-muted" };
  }
}

function remainingEstimateTileTheme(status) {
  if (status === "RUNNING") {
    return { cardClass: "border-positive/40 bg-positive/10", valueClass: "text-positive" };
  }
  if (status === "PAUSED") {
    return { cardClass: "border-control/50 bg-navy-selected/50", valueClass: "text-ink" };
  }
  return { cardClass: "border-line bg-raised/40", valueClass: "text-muted" };
}

function programDisplayName(id, saved) {
  if (saved && typeof saved.name === "string" && saved.name.trim()) return saved.name;
  if (id === "quick") return "Quick";
  if (id === "standard") return "Standard";
  return id;
}

function filterMachineCommandsByPeriod(commands, period) {
  if (period === "all") return commands;
  const now = new Date();
  const mytNow = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Kuala_Lumpur" }));
  const todayStart = new Date(mytNow);
  todayStart.setHours(0, 0, 0, 0);
  const cutoff = period === "today"
    ? todayStart.getTime()
    : period === "week"
      ? Date.now() - 7 * 86400 * 1000
      : Date.now() - 30 * 86400 * 1000;
  return commands.filter(cmd => {
    if (!cmd.issued_at) return false;
    const ms = Date.parse(cmd.issued_at);
    return Number.isFinite(ms) && ms >= cutoff;
  });
}

  // --- Machine Detail Modal (Read-Only Stream, Statistics, Saved Programs, Reference) ---
function createMachineDetailModal(device, triggerButtonId) {
  const computed = getMachineComputed(device);
  const { observation, isFresh, badge, effectiveStatus, isWasher, remainingSecs, remainingMins } = computed;
  const activeIncidentsCount = typeof device.active_incidents_count === "number" ? device.active_incidents_count : 0;
  const capacityBadge = device.capacity_kg == null ? "Unavailable" : `${number(device.capacity_kg, 1)} kg`;

  const dialog = text(
    "dialog",
    "fixed inset-0 z-50 m-auto hidden h-11/12 w-11/12 max-w-none flex-col overflow-hidden rounded-xl border border-line bg-surface p-4 text-ink shadow-2xl backdrop:bg-canvas/80 open:flex sm:p-6",
    "",
  );
  dialog.setAttribute("aria-labelledby", `parameters-title-${device.source_id}`);

  // 1. Modal Header
  const header = text("div", "flex items-start justify-between gap-4 border-b border-rule pb-4", "");
  const headerLeft = text("div", "flex min-w-0 flex-1 items-center gap-3.5", "");
  const iconBox = text("div", "flex size-11 shrink-0 items-center justify-center rounded-lg border border-line bg-raised/60", "");
  const renderIcon = washerFlag => {
    iconBox.replaceChildren(washerFlag ? iconWasher("size-6 text-muted") : iconWind("size-6 text-muted"));
  };
  renderIcon(isWasher);

  const titleWrap = text("div", "min-w-0 flex-1", "");
  const dialogTitle = text("h2", "truncate text-xl font-bold tracking-tight text-ink", device.label);
  dialogTitle.id = `parameters-title-${device.source_id}`;

  const metaRow = text("div", "mt-1 flex flex-wrap items-center gap-3 text-xs text-muted", "");
  const typeMeta = text("span", "", device.type.replaceAll("_", " "));
  const idMeta = text("span", "font-semibold tabular-nums text-ink", `ID: ${device.source_id}`);
  metaRow.append(typeMeta, idMeta);
  titleWrap.append(dialogTitle, metaRow);
  headerLeft.append(iconBox, titleWrap);

  const closeBtn = text(
    "button",
    "inline-flex size-11 sm:size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-transparent text-muted transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent",
    "",
  );
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close modal");
  closeBtn.append(iconX("size-5"), text("span", "sr-only", "Close"));
  closeBtn.addEventListener("click", () => dialog.close());
  header.append(headerLeft, closeBtn);
  dialog.append(header);

  const incidentSlot = text("div", "hidden", "");
  const renderIncidentBar = count => {
    incidentSlot.replaceChildren();
    if (count > 0) {
      const incidentBar = text(
        "div",
        "mt-4 flex flex-col gap-3 rounded-lg border border-negative/40 bg-negative/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between",
        "",
      );
      incidentBar.setAttribute("role", "alert");
      const incidentLeft = text("div", "flex min-w-0 items-center gap-2.5 text-sm font-medium text-ink", "");
      incidentLeft.append(
        iconAlertTriangle("size-4 shrink-0 text-negative"),
        text("span", "", `Machine has ${count} active ${count === 1 ? "incident" : "incidents"}.`),
      );
      incidentBar.append(incidentLeft, text("span", "text-xs text-muted", "Review in the SpinSense web app"));
      incidentSlot.append(incidentBar);
      incidentSlot.classList.remove("hidden");
    } else {
      incidentSlot.classList.add("hidden");
    }
  };
  renderIncidentBar(activeIncidentsCount);
  dialog.append(incidentSlot);

  // 2. Modal Tab Selection Bar
  const tabBar = text("div", "mt-4 flex gap-1 overflow-x-auto border-b border-rule sm:gap-2", "");
  tabBar.setAttribute("role", "tablist");
  tabBar.setAttribute("aria-label", "Machine detail sections");

  const tabPanels = {};
  const tabButtons = {};
  const tabDefs = [
    ["diagnostics", "State & Diagnostics"],
    ["statistics", "Statistics & Revenue"],
    ["programs", "Programs Catalog"],
    ["parameters", "Parameters"],
  ];
  let activeTab = "diagnostics";

  const selectTab = tabKey => {
    activeTab = tabKey;
    for (const [k] of tabDefs) {
      const isSelected = k === tabKey;
      const btn = tabButtons[k];
      const panel = tabPanels[k];
      if (btn) {
        btn.setAttribute("aria-selected", String(isSelected));
        btn.className = isSelected
          ? "min-h-11 shrink-0 cursor-pointer whitespace-nowrap border-b-2 border-accent px-3.5 py-2 text-sm font-semibold text-ink transition-colors focus-visible:outline-2 focus-visible:outline-accent"
          : "min-h-11 shrink-0 cursor-pointer whitespace-nowrap border-b-2 border-transparent px-3.5 py-2 text-sm font-medium text-muted transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-accent";
      }
      if (panel) panel.classList.toggle("hidden", !isSelected);
    }
  };

  for (const [key, label] of tabDefs) {
    const btn = text(
      "button",
      key === "diagnostics"
        ? "min-h-11 shrink-0 cursor-pointer whitespace-nowrap border-b-2 border-accent px-3.5 py-2 text-sm font-semibold text-ink transition-colors focus-visible:outline-2 focus-visible:outline-accent"
        : "min-h-11 shrink-0 cursor-pointer whitespace-nowrap border-b-2 border-transparent px-3.5 py-2 text-sm font-medium text-muted transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-accent",
      label,
    );
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(key === "diagnostics"));
    btn.addEventListener("click", () => {
      if (!dialog.open) openModal(key);
      else selectTab(key);
    });
    tabButtons[key] = btn;
    tabBar.append(btn);
  }
  dialog.append(tabBar);

  const tabBody = text("div", "mt-4 min-h-0 flex-1 space-y-5 overflow-y-auto", "");

  // --- TAB 1: State & Diagnostics (Image omitted for offline local gateway) ---
  const diagPanel = text("div", "space-y-5", "");
  tabPanels.diagnostics = diagPanel;

  const alertsWrap = text("div", "hidden space-y-4", "");
  let lastAlertsKey = "";
  const renderDiagAlerts = (nextDevice, nextComputed) => {
    const { observation: nextObs, effectiveStatus: nextStatus } = nextComputed;
    const alertsKey = JSON.stringify({
      status: nextStatus,
      fault_code: nextObs?.fault_code ?? null,
      fault_name: nextObs?.fault_name ?? null,
      diagnosis: nextDevice.diagnosis ?? null,
    });
    if (alertsKey === lastAlertsKey) return;
    lastAlertsKey = alertsKey;
    alertsWrap.replaceChildren();

    if (nextStatus === "MAINTENANCE") {
      const maintBanner = text(
        "div",
        "flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/10 p-4 sm:flex-row sm:items-center sm:justify-between",
        "",
      );
      maintBanner.setAttribute("role", "status");
      const maintLeft = text("div", "flex items-start gap-3", "");
      maintLeft.append(iconWrench("mt-0.5 size-5 shrink-0 text-warning"));
      const maintText = text("div", "min-w-0 space-y-1", "");
      maintText.append(
        text("h3", "text-base font-semibold leading-snug text-ink", "Machine under maintenance"),
        text("p", "text-sm leading-normal text-muted", "Technician service in progress. Customer cycles remain paused until returned to service."),
      );
      maintLeft.append(maintText);
      maintBanner.append(maintLeft);
      if (nextObs?.fault_code) {
        maintBanner.append(text("span", "inline-flex shrink-0 self-start rounded-lg border border-warning/50 bg-surface px-2.5 py-1 font-mono text-xs font-semibold text-warning", nextObs.fault_code));
      }
      alertsWrap.append(maintBanner);
    }

    if (nextStatus === "ERROR" || (nextStatus === "MAINTENANCE" && Boolean(nextDevice.diagnosis || nextObs?.fault_code))) {
      const faultBanner = text("div", "space-y-4 rounded-lg border border-negative/40 bg-negative/10 p-4", "");
      faultBanner.setAttribute("role", "alert");
      const faultInner = text("div", "flex items-start gap-3", "");
      faultInner.append(iconShieldAlert("mt-0.5 size-5 shrink-0 text-negative"));
      const faultText = text("div", "min-w-0 space-y-1", "");
      const faultTop = text("div", "flex flex-wrap items-center gap-2", "");
      faultTop.append(
        text("span", "inline-flex items-center rounded-lg border border-negative/50 bg-surface px-2 py-0.5 font-mono text-xs font-semibold text-negative", nextDevice.diagnosis?.fault_code || nextObs?.fault_code || "FAULT"),
        text("h3", "text-base font-semibold leading-snug text-ink", nextDevice.diagnosis?.title || nextObs?.fault_name || "Active Machine Fault"),
      );
      faultText.append(
        faultTop,
        text("p", "text-sm leading-normal text-ink", nextDevice.diagnosis?.plain_explanation || "Review the fault and manage service in the SpinSense web app."),
      );
      faultInner.append(faultText);
      faultBanner.append(faultInner);

      if (nextDevice.diagnosis) {
        const diagBox = text("div", "space-y-3 rounded-xl border border-rule bg-surface p-4 text-sm", "");
        if (nextDevice.diagnosis.safety_precautions) {
          const safetyLine = text("div", "rounded-lg border border-warning/30 bg-warning/10 px-3.5 py-2.5 leading-normal text-ink", "");
          safetyLine.append(text("span", "font-semibold text-warning", "Safety: "), document.createTextNode(nextDevice.diagnosis.safety_precautions));
          diagBox.append(safetyLine);
        }
        const causes = Array.isArray(nextDevice.diagnosis.likely_causes) ? nextDevice.diagnosis.likely_causes : [];
        const steps = Array.isArray(nextDevice.diagnosis.troubleshooting_steps) ? nextDevice.diagnosis.troubleshooting_steps : [];
        if (causes.length || steps.length) {
          const cols = text("div", `grid grid-cols-1 gap-3 ${causes.length && steps.length ? "md:grid-cols-2" : ""}`.trim(), "");
          if (causes.length) {
            const cBox = text("div", "space-y-1.5 rounded-lg border border-rule bg-raised/30 p-3.5", "");
            cBox.append(text("h4", "text-sm font-semibold leading-snug text-ink", "Likely Causes"));
            const ul = text("ul", "list-disc space-y-1 pl-4 text-sm leading-normal text-muted", "");
            for (const cause of causes) ul.append(text("li", "", cause));
            cBox.append(ul);
            cols.append(cBox);
          }
          if (steps.length) {
            const sBox = text("div", "space-y-1.5 rounded-lg border border-rule bg-raised/30 p-3.5", "");
            sBox.append(text("h4", "text-sm font-semibold leading-snug text-ink", "Troubleshooting Steps"));
            const ol = text("ol", "list-decimal space-y-1 pl-4 text-sm leading-normal text-ink", "");
            for (const step of steps) ol.append(text("li", "", step));
            sBox.append(ol);
            cols.append(sBox);
          }
          diagBox.append(cols);
        }
        faultBanner.append(diagBox);
      }
      alertsWrap.append(faultBanner);
    }

    alertsWrap.classList.toggle("hidden", alertsWrap.children.length === 0);
  };
  renderDiagAlerts(device, computed);
  diagPanel.append(alertsWrap);

  // Hardware Registration & Capacity Metadata Grid (3 columns matching MachineDetailModal.tsx)
  const hwGrid = text("div", "grid grid-cols-1 gap-4 rounded-lg border border-line bg-raised/30 p-4 sm:grid-cols-3", "");
  const renderHwGrid = nextDevice => {
    hwGrid.replaceChildren();
    const nextCapBadge = nextDevice.capacity_kg == null ? "Unavailable" : `${number(nextDevice.capacity_kg, 1)} kg`;
    const addHwTile = (lbl, val, breakCls = "break-words") => {
      const box = text("div", "min-w-0", "");
      box.append(text("span", "text-xs text-muted", lbl), text("p", `mt-1 ${breakCls} text-sm font-semibold text-ink`, val));
      hwGrid.append(box);
    };
    addHwTile("Hardware Identity", nextDevice.source_id, "break-all");
    addHwTile("Machine type", nextDevice.type.replaceAll("_", " "));
    addHwTile("Machine Capacity", nextCapBadge);
  };
  renderHwGrid(device);
  diagPanel.append(hwGrid);

  // Live State & Countdown Summary directly beneath Hardware Identity / Type / Capacity
  const testingGrid = text("dl", "grid grid-cols-1 gap-3 sm:grid-cols-2", "");

  const statusTile = text("div", "", "");
  const statusVal = text("dd", "", "");
  const statusDot = text("span", "", "");
  const statusLabelEl = text("span", "", "");
  statusVal.append(statusDot, statusLabelEl);
  statusTile.append(text("dt", "text-xs font-medium text-muted", "Machine status"), statusVal);

  const estimateTile = text("div", "", "");
  const estimateValEl = text("dd", "", "");
  estimateTile.append(
    text("dt", "text-xs font-medium text-muted", "Remaining estimate"),
    estimateValEl,
  );
  const renderTestingTiles = (nextDevice, nextComputed) => {
    const { badge: nextBadge, effectiveStatus: nextStatus, isFresh: nextFresh, remainingSecs: nextRemainingSecs } = nextComputed;
    const statusTheme = machineStatusTileTheme(nextStatus);
    const estimateTheme = remainingEstimateTileTheme(nextStatus);
    statusTile.className = `min-w-0 rounded-lg border p-3.5 ${statusTheme.cardClass}`;
    statusVal.className = `mt-1.5 flex items-center gap-2 break-words text-base font-semibold ${statusTheme.valueClass}`;
    statusDot.className = `size-2 shrink-0 rounded-full ${statusTheme.dotClass}`;
    statusLabelEl.textContent = nextBadge.label;

    estimateTile.className = `min-w-0 rounded-lg border p-3.5 ${estimateTheme.cardClass}`;
    estimateValEl.className = `mt-1.5 text-base font-semibold tabular-nums ${estimateTheme.valueClass}`;
    estimateValEl.textContent = formatRemainingEstimateText(nextDevice?.source_id, nextStatus, nextFresh, nextRemainingSecs);
  };
  renderTestingTiles(device, computed);
  testingGrid.append(statusTile, estimateTile);
  diagPanel.append(testingGrid);

  // Sensor Grid (Unavailable until provider supplies verified readings)
  const sensorGrid = text("dl", "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4", "");
  const renderSensorGrid = washerFlag => {
    sensorGrid.replaceChildren();
    const addSensorTile = (lbl, mainVal) => {
      const tile = text("div", "rounded-lg border border-rule bg-raised/30 p-3.5", "");
      tile.append(
        text("dt", "text-xs text-muted", lbl),
        text("dd", "mt-1 text-lg font-bold text-ink tabular-nums", mainVal),
      );
      sensorGrid.append(tile);
    };
    if (washerFlag) {
      addSensorTile("Water level", "Unavailable");
      addSensorTile("Temperature", "Unavailable");
    }
    addSensorTile("Spin speed", "Unavailable");
    addSensorTile("Door Interlock", "Unavailable");
  };
  renderSensorGrid(isWasher);
  diagPanel.append(sensorGrid);

  // Machine Testing (Controls unavailable locally)
  const testingSection = text("section", "space-y-4 rounded-xl border border-line bg-surface p-4", "");
  testingSection.append(
    text("h3", "text-base font-semibold leading-snug text-ink", "Machine Testing"),
    text("p", "rounded-lg border border-rule bg-raised/30 px-3.5 py-2.5 text-xs text-muted", "Controls & maintenance managed in SpinSense web app."),
  );
  diagPanel.append(testingSection);

  // Maintenance & Service (Read-only display parity)
  const maintSection = text("section", "space-y-3 rounded-xl border border-line bg-surface p-4", "");
  const renderMaintSection = nextDevice => {
    maintSection.replaceChildren();
    maintSection.append(text("h3", "text-base font-semibold leading-snug text-ink", "Maintenance & Service"));
    if (nextDevice.next_schedule) {
      const dueDate = nextDevice.next_schedule.next_due_date || nextDevice.next_schedule.scheduled_date || "Scheduled";
      const schedCard = text("div", "flex flex-col gap-2.5 rounded-lg border border-rule bg-raised/40 p-3.5 sm:flex-row sm:items-center sm:justify-between", "");
      const schedLeft = text("div", "min-w-0 space-y-1", "");
      schedLeft.append(
        text("p", "text-xs font-medium text-muted", "Next scheduled maintenance"),
        text("p", "text-sm font-semibold text-ink", dueDate),
      );
      schedCard.append(schedLeft);
      if (nextDevice.next_schedule.interval_label) {
        schedCard.append(text("span", "inline-flex items-center rounded-lg border border-rule bg-surface px-2.5 py-1 text-xs font-medium text-ink", nextDevice.next_schedule.interval_label));
      }
      maintSection.append(schedCard);
    } else {
      maintSection.append(text("p", "rounded-lg border border-rule bg-raised/30 px-3.5 py-2.5 text-sm text-muted", "Scheduled maintenance is managed in the SpinSense web app."));
    }
  };
  renderMaintSection(device);
  diagPanel.append(maintSection);

  // Recent commands (Read-only local command history with Timeframe & 5/page pagination)
  const commandsSection = text("section", "space-y-4 rounded-xl border border-line bg-surface p-4", "");
  commandsSection.append(text("h3", "text-base font-semibold leading-snug text-ink", "Recent commands"));
  const cmdFilterLabel = text("label", "flex w-full flex-col gap-2 text-sm font-medium text-ink sm:max-w-xs", "Timeframe");
  const cmdPeriodSelect = text(
    "select",
    "min-h-11 sm:min-h-10 w-full rounded-xl border border-control/80 bg-canvas px-3.5 py-2 text-sm text-ink transition-colors enabled:hover:border-control enabled:hover:bg-raised/40 focus:outline-none focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
    "",
  );
  for (const [val, lbl] of [["today", "Today"], ["week", "Past 7 days"], ["month", "Past 30 days"], ["all", "All time"]]) {
    const opt = text("option", "", lbl); opt.value = val; cmdPeriodSelect.append(opt);
  }
  cmdPeriodSelect.value = "week";
  cmdFilterLabel.append(cmdPeriodSelect);

  const cmdList = text("ul", "space-y-2", "");
  cmdList.setAttribute("aria-live", "polite");
  const cmdPager = text("div", "flex flex-col gap-2 border-t border-rule pt-3 sm:flex-row sm:items-center sm:justify-between", "");
  const cmdPageLabel = text("p", "text-sm tabular-nums text-muted", "Page 1 of 1");
  const cmdPagerBtns = text("div", "flex gap-2", "");
  const cmdPrevBtn = text("button", "inline-flex min-h-11 sm:min-h-8 flex-1 sm:flex-initial cursor-pointer items-center justify-center rounded-full border border-line bg-raised px-3 py-1 text-xs font-medium text-ink transition-colors enabled:hover:border-control disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-accent", "Previous");
  const cmdNextBtn = text("button", "inline-flex min-h-11 sm:min-h-8 flex-1 sm:flex-initial cursor-pointer items-center justify-center rounded-full border border-line bg-raised px-3 py-1 text-xs font-medium text-ink transition-colors enabled:hover:border-control disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-accent", "Next");
  cmdPrevBtn.type = "button";
  cmdNextBtn.type = "button";
  cmdPagerBtns.append(cmdPrevBtn, cmdNextBtn);
  cmdPager.append(cmdPageLabel, cmdPagerBtns);

  let allCommands = Array.isArray(device.recent_commands) ? device.recent_commands : [];
  let cmdPage = 1;
  const CMD_PAGE_SIZE = 5;
  const renderCommandsList = () => {
    const filteredCmds = filterMachineCommandsByPeriod(allCommands, cmdPeriodSelect.value);
    const totalCmdPages = Math.max(1, Math.ceil(filteredCmds.length / CMD_PAGE_SIZE));
    cmdPage = Math.min(Math.max(1, cmdPage), totalCmdPages);
    const pagedCmds = filteredCmds.slice((cmdPage - 1) * CMD_PAGE_SIZE, cmdPage * CMD_PAGE_SIZE);
    cmdList.replaceChildren();
    if (!pagedCmds.length) {
      cmdList.append(text("li", "text-sm text-muted", "No commands in this timeframe"));
    } else {
      for (const cmd of pagedCmds) {
        const li = text("li", "min-w-0 rounded-lg border border-line bg-raised/40 p-3", "");
        const grid = text("dl", "grid grid-cols-1 gap-3 sm:grid-cols-3", "");
        for (const [kLabel, kVal] of [
          ["Action", String(cmd.action || "Unknown").replaceAll("_", " ")],
          ["Result", cmd.status || "Unknown"],
          ["Issued", dateLabel(cmd.issued_at)],
        ]) {
          const col = text("div", "min-w-0", "");
          col.append(text("dt", "text-xs text-muted", kLabel), text("dd", "mt-1 break-words text-sm text-ink", kVal));
          grid.append(col);
        }
        li.append(grid);
        if (cmd.reason) li.append(text("p", "mt-2 text-sm text-warning", cmd.reason));
        cmdList.append(li);
      }
    }
    cmdPageLabel.textContent = `Page ${cmdPage} of ${totalCmdPages}`;
    cmdPrevBtn.disabled = cmdPage <= 1;
    cmdNextBtn.disabled = cmdPage >= totalCmdPages;
  };
  cmdPeriodSelect.addEventListener("change", () => { cmdPage = 1; renderCommandsList(); });
  cmdPrevBtn.addEventListener("click", () => { cmdPage = Math.max(1, cmdPage - 1); renderCommandsList(); });
  cmdNextBtn.addEventListener("click", () => { cmdPage += 1; renderCommandsList(); });
  renderCommandsList();
  commandsSection.append(cmdFilterLabel, cmdList, cmdPager);
  diagPanel.append(commandsSection);

  // --- TAB 2: Statistics & Revenue ---
  const statsPanel = text("div", "hidden space-y-4", "");
  tabPanels.statistics = statsPanel;
  let activeStatisticsChart = null;
  const statsControls = text("div", "flex flex-col gap-3 sm:flex-row", "");
  const metricSelect = text("select", "min-h-11 sm:min-h-10 w-full rounded-xl border border-control/80 bg-canvas px-3.5 text-sm text-ink transition-colors enabled:hover:border-control enabled:hover:bg-raised/40 focus:outline-none focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:w-auto", "");
  metricSelect.setAttribute("aria-label", "Chart metric");
  for (const [value, label] of [["cycles", "Completed cycles"], ["running", "Running minutes"], ["revenue", "Estimated revenue"]]) {
    const option = text("option", "", label); option.value = value; metricSelect.append(option);
  }
  metricSelect.value = "cycles";
  const periodSelect = text("select", "min-h-11 sm:min-h-10 w-full rounded-xl border border-control/80 bg-canvas px-3.5 text-sm text-ink transition-colors enabled:hover:border-control enabled:hover:bg-raised/40 focus:outline-none focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:w-auto", "");
  periodSelect.setAttribute("aria-label", "Chart period");
  for (const [value, label] of [["day", "Today"], ["week", "Past 7 days"], ["month", "Past 30 days"], ["all", "All time"]]) {
    const option = text("option", "", label); option.value = value; periodSelect.append(option);
  }
  periodSelect.value = "day";
  statsControls.append(metricSelect, periodSelect);
  const statsContent = text("div", "space-y-4", "");
  statsContent.setAttribute("aria-live", "polite");
  statsPanel.append(statsControls, statsContent);
  let statsData = null;
  function renderStatistics() {
    if (activeStatisticsChart) { activeStatisticsChart.destroy(); activeStatisticsChart = null; }
    statsContent.replaceChildren();
    if (!statsData) { statsContent.append(text("p", "text-sm text-muted", "Loading recorded cycles")); return; }
    const summary = statsData.summary;
    const figures = text("dl", "grid grid-cols-1 gap-4 sm:grid-cols-3", "");
    for (const [label, value] of [
      ["Completed cycles", String(summary.completed_cycles)],
      ["Actual running minutes", (summary.running_seconds / 60).toFixed(1)],
      ["Estimated revenue", `RM ${Number(summary.estimated_revenue_myr).toFixed(2)}`],
    ]) {
      const item = text("div", "rounded-lg border border-line bg-raised/40 p-4", "");
      item.append(text("dt", "text-xs text-muted", label), text("dd", "mt-1.5 text-2xl font-semibold leading-tight tabular-nums text-ink", value));
      figures.append(item);
    }
    statsContent.append(figures);
    const events = Array.isArray(statsData.events) ? statsData.events : [];
    if (!events.length) {
      statsContent.append(text("p", "rounded-lg border border-rule bg-raised p-4 text-sm text-muted", "No recorded cycles in this period"));
    } else {
      const metric = metricSelect.value;
      const chart = text("figure", "space-y-4 rounded-lg border border-rule bg-raised p-4", "");
      chart.dataset.chartKind = `chartjs-${metric}`;
      const title = metric === "cycles" ? "Completed cycles by period" : metric === "running" ? "Actual running minutes by period" : "Estimated revenue by period";
      chart.append(text("h3", "text-base font-semibold text-ink", title));
      const canvasWrap = text("div", "relative h-56 w-full sm:h-64", "");
      const canvas = text("canvas", "h-full w-full", "");
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", title);
      canvasWrap.append(canvas);
      chart.append(canvasWrap);
      chart.append(text("figcaption", "text-xs text-muted", "Exact values are available in the table below."));
      statsContent.append(chart);
      if (typeof Chart === "function") {
        const css = getComputedStyle(document.documentElement);
        const color = token => css.getPropertyValue(`--color-${token}`).trim();
        const labels = statsData.series.map(row => row.timestamp);
        const completedPrograms = [...new Set(events.filter(event => event.outcome === "completed").map(event => event.program_id))];
        const palette = ["accent", "positive", "warning", "navy-selected", "muted", "control"];
        const datasets = metric === "cycles" ? completedPrograms.map((id, index) => ({
          label: programDisplayName(id, null),
          data: statsData.series.map(row => events.filter(event => event.outcome === "completed" && event.program_id === id && event.local_date === row.timestamp).length),
          backgroundColor: color(palette[index % palette.length]), borderRadius: 3,
        })) : [{ label: metric === "running" ? "Running minutes" : "Estimated revenue (RM)",
          data: statsData.series.map(row => metric === "running" ? Number(row.running_seconds) / 60 : Number(row.revenue_myr)),
          borderColor: color(metric === "running" ? "positive" : "accent"),
          backgroundColor: color(metric === "running" ? "positive" : "accent"),
          pointRadius: 4, pointHoverRadius: 6, borderWidth: 2, tension: 0.2, fill: false }];
        activeStatisticsChart = new Chart(canvas, { type: metric === "cycles" ? "bar" : "line",
          data: { labels, datasets }, options: { responsive: true, maintainAspectRatio: false,
            animation: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? false : { duration: 250 },
            scales: { x: { stacked: metric === "cycles", ticks: { color: color("muted"), maxRotation: 0 }, grid: { display: false } },
              y: { stacked: metric === "cycles", beginAtZero: true, ticks: { color: color("muted"), precision: metric === "cycles" ? 0 : 1 }, grid: { color: color("line") } } },
            plugins: { legend: { display: metric === "cycles", labels: { color: color("ink") } },
              tooltip: { callbacks: { label: context => `${context.dataset.label}: ${metric === "revenue" ? "RM " : ""}${context.parsed.y}${metric === "running" ? " min" : ""}` } } } } });
      } else chart.append(text("p", "text-sm text-warning", "Chart unavailable; use the data table below."));
      const tableWrap = text("div", "overflow-x-auto rounded-xl border border-rule", "");
      const table = text("table", "w-full min-w-96 text-sm", "");
      const head = text("thead", "border-b border-rule bg-raised/40 text-xs font-medium text-muted", "");
      const headingRow = text("tr", "", "");
      headingRow.append(text("th", "px-4 py-3 text-left font-medium", "Date (Malaysia)"));
      for (const label of ["Completed cycles", "Stopped cycles", "Running minutes", "Estimated revenue"]) {
        headingRow.append(text("th", "px-4 py-3 text-right font-medium", label));
      }
      head.append(headingRow); table.append(head);
      const body = text("tbody", "divide-y divide-rule", "");
      for (const row of statsData.series) {
        const tr = text("tr", "bg-surface", "");
        tr.append(text("td", "px-4 py-3 tabular-nums text-ink", row.timestamp));
        for (const value of [String(row.cycles), String(row.stopped), (row.running_seconds / 60).toFixed(1), `RM ${Number(row.revenue_myr).toFixed(2)}`]) {
          tr.append(text("td", "px-4 py-3 text-right tabular-nums whitespace-nowrap text-ink", value));
        }
        body.append(tr);
      }
      table.append(body); tableWrap.append(table); statsContent.append(tableWrap);
    }
    const attempts = summary.stopped + summary.faulted + summary.interrupted;
    if (attempts) statsContent.append(text("p", "text-xs text-muted", `${attempts} other recorded attempts are excluded from completed cycles and estimated revenue.`));
  }
  async function loadStatistics() {
    statsData = null; renderStatistics();
    try {
      const response = await fetch(`/api/dashboard/machines/${encodeURIComponent(device.source_id)}/statistics?period=${periodSelect.value}`, { cache: "no-store", credentials: "same-origin" });
      if (!response.ok) throw new Error("Recorded statistics unavailable");
      statsData = await response.json(); renderStatistics();
    } catch {
      statsContent.replaceChildren(text("p", "rounded-lg border border-warning bg-raised p-4 text-sm text-warning", "Recorded statistics unavailable"));
    }
  }
  metricSelect.addEventListener("change", renderStatistics);
  periodSelect.addEventListener("change", loadStatistics);
  tabButtons.statistics.addEventListener("click", loadStatistics);

  // --- TAB 3: Programs Catalog (Read-only on Pi gateway; 2-column grid matching Web) ---
  const progsPanel = text("div", "hidden space-y-4", "");
  tabPanels.programs = progsPanel;
  progsPanel.append(text("h3", "text-base font-semibold leading-snug text-ink", "Saved programs"));
  const progsContent = text("div", "", "");
  let lastProgramsJson = "";
  const renderProgramsCatalog = nextObservation => {
    const currentPrograms = (nextObservation && nextObservation.programs && typeof nextObservation.programs === "object")
      ? nextObservation.programs
      : {};
    const serialized = JSON.stringify(currentPrograms);
    if (serialized === lastProgramsJson) return;
    lastProgramsJson = serialized;
    progsContent.replaceChildren();
    const programIds = Object.keys(currentPrograms).sort();
    if (!programIds.length) {
      progsContent.append(text("p", "text-sm text-muted", "No verified program data is available."));
      return;
    }
    const programList = text("ul", "grid grid-cols-1 gap-3 md:grid-cols-2", "");
    for (const id of programIds) {
      const saved = currentPrograms[id];
      if (!saved || typeof saved !== "object") continue;
      const item = text("li", "rounded-lg border border-rule bg-raised/40 p-4 text-sm text-ink", "");
      item.append(text("h4", "text-sm font-semibold leading-snug text-ink", programDisplayName(id, saved)));
      const details = text("dl", "mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2", "");
      for (const [label, val] of [
        ["Cycle rate", `RM ${String(saved.price_myr ?? "Unknown")}`],
        ["Cycle time", `${String(saved.duration_seconds ?? "Unknown")} seconds`],
      ]) {
        const field = text("div", "", "");
        field.append(text("dt", "text-xs text-muted", label), text("dd", "text-sm tabular-nums text-ink", val));
        details.append(field);
      }
      item.append(details);
      programList.append(item);
    }
    progsContent.append(programList);
  };
  renderProgramsCatalog(observation);
  progsPanel.append(progsContent);

  // --- TAB 4: Parameters (11 Category Sub-Tabs + Spec Grid + Reference matching Web) ---
  const paramsPanel = text("div", "hidden space-y-5", "");
  tabPanels.parameters = paramsPanel;

  const paramSubBar = text("div", "flex flex-wrap gap-2 border-b border-rule pb-3", "");
  paramSubBar.setAttribute("role", "tablist");
  paramSubBar.setAttribute("aria-label", "Vendor parameter categories");
  const paramSubButtons = {};
  const paramPane = text("div", "space-y-4 rounded-xl border border-line bg-surface p-5", "");
  let activeParamGroup = "machine";

  const selectParamGroup = groupKey => {
    activeParamGroup = groupKey;
    for (const [gKey] of VENDOR_PARAMETER_GROUPS) {
      const btn = paramSubButtons[gKey];
      const active = gKey === activeParamGroup;
      if (btn) {
        btn.setAttribute("aria-selected", String(active));
        btn.className = active
          ? "inline-flex min-h-11 sm:min-h-8 cursor-pointer items-center justify-center whitespace-nowrap rounded-full border border-navy bg-navy px-3 py-1 text-xs font-semibold text-ink transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          : "inline-flex min-h-11 sm:min-h-8 cursor-pointer items-center justify-center whitespace-nowrap rounded-full border border-line bg-raised px-3 py-1 text-xs font-medium text-ink transition-all duration-150 enabled:hover:border-control enabled:hover:bg-raised/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
      }
    }
    const spec = VENDOR_GROUP_SPECS[activeParamGroup] || { title: groupKey, items: [] };
    paramPane.replaceChildren();
    const pHead = text("div", "border-b border-rule pb-3", "");
    pHead.append(text("h3", "text-base font-semibold leading-snug text-ink", spec.title));
    const pGrid = text("dl", "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3", "");
    for (const [dtLabel, ddVal, isDisabled] of spec.items) {
      const box = text("div", "rounded-lg border border-rule bg-raised/30 p-3", "");
      box.append(
        text("dt", "text-xs text-muted", dtLabel),
        text("dd", isDisabled ? "mt-1 text-sm font-semibold text-faint line-through" : "mt-1 text-sm font-semibold text-ink", ddVal),
      );
      pGrid.append(box);
    }
    paramPane.append(pHead, pGrid);
  };

  for (const [gKey, gLabel] of VENDOR_PARAMETER_GROUPS) {
    const subBtn = text("button", "", gLabel);
    subBtn.type = "button";
    subBtn.setAttribute("role", "tab");
    subBtn.addEventListener("click", () => selectParamGroup(gKey));
    paramSubButtons[gKey] = subBtn;
    paramSubBar.append(subBtn);
  }
  selectParamGroup("machine");
  paramsPanel.append(paramSubBar, paramPane);

  // Vendor Parameter Reference Catalog (from /static/vendor-parameters.json)
  const reference = text("details", "mt-4 border-t border-rule pt-4", "");
  reference.append(text("summary", "flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink focus-visible:outline-2 focus-visible:outline-accent", "Vendor parameter reference"));
  reference.append(text("p", "mt-2 text-xs text-muted", "Unverified vendor fields are unavailable."));
  const groups = text("div", "mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2", "");
  getVendorCatalog().then(catalog => {
    for (const [group, fieldsList] of Object.entries(catalog)) {
      const item = text("section", "min-w-0 rounded-lg border border-rule bg-raised/40 p-4", "");
      item.append(text("h4", "text-sm font-semibold leading-snug text-ink", group));
      const list = text("ul", "mt-2 space-y-1", "");
      for (const field of fieldsList) list.append(text("li", "break-words text-xs text-muted", `${field}: unavailable`));
      item.append(list);
      groups.append(item);
    }
  }).catch(() => {
    groups.append(text("p", "text-xs text-warning", "Vendor reference unavailable"));
  });
  reference.append(groups);
  paramsPanel.append(reference);

  tabBody.append(diagPanel, statsPanel, progsPanel, paramsPanel);
  dialog.append(tabBody);

  let currentDevice = device;
  let currentComputed = computed;
  let prevStatus = effectiveStatus;

  const updateDevice = nextDevice => {
    if (!nextDevice) return;
    currentDevice = nextDevice;
    currentComputed = getMachineComputed(nextDevice);
    const nextStatus = currentComputed.effectiveStatus;
    const nextWasher = currentComputed.isWasher;
    const nextIncidentsCount = typeof nextDevice.active_incidents_count === "number" ? nextDevice.active_incidents_count : 0;

    renderIcon(nextWasher);
    dialogTitle.textContent = nextDevice.label;
    typeMeta.textContent = nextDevice.type.replaceAll("_", " ");
    renderIncidentBar(nextIncidentsCount);
    renderDiagAlerts(nextDevice, currentComputed);
    renderHwGrid(nextDevice);
    renderTestingTiles(nextDevice, currentComputed);
    renderSensorGrid(nextWasher);
    renderMaintSection(nextDevice);
    allCommands = Array.isArray(nextDevice.recent_commands) ? nextDevice.recent_commands : [];
    renderCommandsList();
    renderProgramsCatalog(currentComputed.observation);

    if (prevStatus === "RUNNING" && nextStatus !== "RUNNING" && activeTab === "statistics") {
      loadStatistics();
    }
    prevStatus = nextStatus;
  };

  const tickCountdown = () => {
    estimateValEl.textContent = formatRemainingEstimateText(
      currentDevice?.source_id,
      currentComputed.effectiveStatus,
      currentComputed.isFresh,
      currentComputed.remainingSecs,
    );
  };

  const openModal = (initialTab = "diagnostics") => {
    if (activeMachineDialog && activeMachineDialog !== dialog && activeMachineDialog.open) {
      activeMachineDialog.close();
    }
    if (typeof document.body?.append === "function" && dialog.parentNode !== document.body) {
      dialog.remove?.();
      document.body.append(dialog);
    }
    activeMachineDialog = dialog;
    activeMachineModal = {
      sourceId: currentDevice.source_id,
      dialog,
      triggerButtonId,
      updateDevice,
      tickCountdown,
      getActiveTab: () => activeTab,
    };
    selectTab(initialTab);
    tickCountdown();
    if (!dialog.open) dialog.showModal();
  };

  dialog.addEventListener("close", () => {
    if (activeMachineDialog === dialog) activeMachineDialog = null;
    if (activeMachineModal?.dialog === dialog) activeMachineModal = null;
    dialog.remove?.();
    refresh().finally(() => byId(triggerButtonId)?.focus());
  });

  return { dialog, selectTab, openModal, updateDevice, tickCountdown };
}

// --- Full-Width Machine Row & Stacked Card (1:1 Layout & Details Match with MachineCard.tsx) ---
function machineRowCard(device) {
  const computed = getMachineComputed(device);
  const { observation, isFresh, badge, effectiveStatus, isWasher, remainingSecs } = computed;
  const activeIncidentsCount = typeof device.active_incidents_count === "number" ? device.active_incidents_count : 0;
  const triggerId = `parameters-open-${device.source_id}`;
  const { dialog, openModal } = createMachineDetailModal(device, triggerId);

  const card = text(
    "article",
    "group flex min-w-0 w-full flex-col gap-4 rounded-xl border border-line bg-surface p-4 sm:flex-row sm:items-stretch sm:p-5 md:p-6",
    "",
  );
  card.setAttribute("aria-label", `${device.label} (${badge.label})`);

  // Left Square Machine Illustration Box (matching MachineCard.tsx aspect-square slot)
  const mediaBox = text(
    "div",
    "flex aspect-square w-full shrink-0 items-center justify-center overflow-hidden rounded-lg border border-rule bg-raised/40 sm:w-40 md:w-44",
    "",
  );
  mediaBox.append(isWasher ? createWasherSvg(effectiveStatus, "size-28") : createDryerSvg(effectiveStatus, "size-28"));

  const contentCol = text("div", "flex min-w-0 flex-1 flex-col justify-between gap-4", "");

  // Tier 1: Machine Identity (Device ID only) & Status Badge Row
  const tier1 = text("div", "flex min-w-0 flex-col gap-2 lg:flex-row lg:items-center lg:justify-between lg:gap-4", "");
  const titleMeta = text("div", "min-w-0", "");
  titleMeta.append(text("h3", "min-w-0 break-words text-base font-semibold leading-normal text-ink", device.label));
  const identity = text("dl", "mt-1.5 grid grid-cols-1 gap-y-1 text-xs", "");
  const deviceIdField = text("div", "min-w-0", "");
  deviceIdField.append(
    text("dt", "text-faint", "Device ID"),
    text("dd", "mt-0.5 break-all text-muted", device.source_id),
  );
  identity.append(deviceIdField);
  titleMeta.append(identity);

  const badgeWrap = text("div", "flex shrink-0 max-w-full flex-wrap items-center gap-2", "");
  if (activeIncidentsCount > 0) {
    const attnPill = text(
      "span",
      "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-negative/40 bg-negative/15 px-2.5 py-1 text-xs font-semibold text-negative",
      "",
    );
    attnPill.append(iconAlertTriangle("size-3.5 shrink-0"), text("span", "", "Attention!"));
    badgeWrap.append(attnPill);
  }
  const statusPill = text(
    "span",
    `inline-flex max-w-full shrink-0 items-center gap-2 whitespace-normal break-words rounded-lg border px-2.5 py-1 text-xs font-medium ${badge.wrapper}`,
    "",
  );
  statusPill.append(text("span", `size-2 shrink-0 rounded-full ${badge.dot}`, ""), text("span", "", badge.label));
  badgeWrap.append(statusPill);
  tier1.append(titleMeta, badgeWrap);

  // Tier 2: Compact Single-Row Detail Strip (exact 4 items from MachineCard.tsx)
  const machineStateText = effectiveStatus === "RUNNING"
    ? "Running"
    : effectiveStatus === "PAUSED"
      ? "Paused"
      : effectiveStatus === "IDLE"
        ? "Idle"
        : effectiveStatus === "ERROR"
          ? (observation?.fault_code ? `Fault (${observation.fault_code})` : "Fault")
          : effectiveStatus === "MAINTENANCE"
            ? (observation?.fault_code ? `Under maintenance (${observation.fault_code})` : "Under maintenance")
            : "Offline";
  const remEstimateVal = formatRemainingEstimateText(device.source_id, effectiveStatus, isFresh, remainingSecs);
  const capacityText = device.capacity_kg == null ? "Unavailable" : `${number(device.capacity_kg, 1)} kg`;
  const categoryText = device.type === "washer_dryer" ? "Washer / Dryer" : isWasher ? "Washer" : "Dryer";

  const tier2 = text(
    "dl",
    "grid grid-cols-2 gap-3 rounded-lg border border-line bg-raised/40 p-3.5 lg:grid-cols-4 lg:divide-x lg:divide-rule/60",
    "",
  );
  let remainingDd = null;
  const detailItems = [
    ["Machine state", machineStateText],
    ["Remaining estimate", remEstimateVal],
    ["Capacity", capacityText],
    ["Category", categoryText],
  ];
  detailItems.forEach(([label, valText], idx) => {
    const cell = text("div", idx > 0 ? "min-w-0 lg:pl-3" : "min-w-0", "");
    const ddEl = text("dd", "mt-1 min-w-0 break-words text-sm font-semibold leading-normal tabular-nums text-ink", valText);
    if (label === "Remaining estimate") remainingDd = ddEl;
    cell.append(
      text("dt", "truncate text-xs leading-normal text-muted", label),
      ddEl,
    );
    tier2.append(cell);
  });
  if (remainingDd) {
    activeCardRemainingUpdaters.push(() => {
      remainingDd.textContent = formatRemainingEstimateText(device.source_id, effectiveStatus, isFresh, remainingSecs);
    });
  }

  // Tier 3: Modal Trigger Footer (no local controls)
  const tier3 = text("div", "flex flex-col gap-3 border-t border-rule pt-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end", "");
  const secondaryGroup = text("div", "flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center", "");
  const detailsBtn = text(
    "button",
    "inline-flex min-h-11 sm:min-h-8 w-full sm:w-auto cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full border border-control/70 bg-raised px-3 py-1 text-xs font-medium text-ink transition-all duration-150 ease-out enabled:hover:border-accent/70 enabled:hover:bg-raised/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
    "",
  );
  detailsBtn.type = "button";
  detailsBtn.id = triggerId;
  detailsBtn.append(iconSliders("size-4 shrink-0 text-muted"), text("span", "", "Details & parameters"));
  detailsBtn.addEventListener("click", () => openModal("diagnostics"));
  secondaryGroup.append(detailsBtn);
  tier3.append(secondaryGroup);

  contentCol.append(tier1, tier2, tier3);
  card.append(mediaBox, contentCol, dialog);
  return card;
}

function tickMachineCountdowns() {
  for (const updateCardRemaining of activeCardRemainingUpdaters) {
    updateCardRemaining();
  }
  if (activeMachineModal?.dialog?.open) {
    activeMachineModal.tickCountdown();
  }
}

// --- Machine Fleet View (Full-Width Stacked Row Layout) ---
function renderMachines(snapshot) {
  lastMachinesSnapshot = snapshot;
  activeCardRemainingUpdaters = [];
  const root = byId("machinesContent");
  root.replaceChildren();
  const allDevices = Array.isArray(snapshot.devices) ? snapshot.devices : [];
  for (const device of allDevices) {
    syncMachineRuntimeTimer(device, getMachineComputed(device));
  }
  if (!allDevices.length) {
    root.append(empty("No approved machines on this gateway."));
    return;
  }

  const totalCount = allDevices.length;
  const washerCount = allDevices.filter(d => d.type === "washer" || d.type === "washer_dryer").length;
  const dryerCount = allDevices.filter(d => d.type === "dryer").length;

  const statusOf = d => getMachineStatusBadge(d).effectiveStatus;
  const runningCount = allDevices.filter(d => statusOf(d) === "RUNNING").length;
  const idleCount = allDevices.filter(d => statusOf(d) === "IDLE").length;
  const errorCount = allDevices.filter(d => statusOf(d) === "ERROR").length;
  const offlineCount = allDevices.filter(d => statusOf(d) === "OFFLINE").length;

  const filtered = allDevices.filter(d => {
    if (machineTypeFilter === "washer" && d.type !== "washer" && d.type !== "washer_dryer") return false;
    if (machineTypeFilter === "dryer" && d.type !== "dryer") return false;
    if (machineStatusFilter !== "all" && statusOf(d) !== machineStatusFilter) return false;
    return true;
  });

  // Outer fleet container (root.children[0])
  const fleetSection = text("section", "space-y-6", "");

  // Child 0: Overview & Quick Filters Bar
  const filterHeaderWrap = text("div", "space-y-4", "");
  const filterPanel = text("div", "rounded-xl border border-line bg-surface p-3.5 sm:p-4 md:p-5 space-y-4", "");

  const typeGroup = text("div", "grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center", "");
  typeGroup.setAttribute("role", "group");
  typeGroup.setAttribute("aria-label", "Filter by equipment category");

  const typeLabel = text("span", "inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-muted mr-0.5 sm:mr-1", "");
  typeLabel.append(iconCog("size-3.5 shrink-0"), text("span", "", "Type:"));
  typeGroup.append(typeLabel);

  const makeTypeBtn = (filterKey, label, count, iconNode, extraClass = "") => {
    const active = machineTypeFilter === filterKey;
    const btn = text(
      "button",
      `${extraClass} inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap rounded-full px-3.5 py-2 sm:px-4 text-xs sm:text-sm font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
        active
          ? "border border-navy bg-navy font-semibold text-ink"
          : "border border-line bg-raised/40 text-muted hover:border-control hover:bg-raised hover:text-ink"
      }`.trim(),
      "",
    );
    btn.type = "button";
    btn.setAttribute("aria-pressed", String(active));
    if (iconNode) btn.append(iconNode);
    btn.append(text("span", "", `${label} (${count})`));
    btn.addEventListener("click", () => {
      machineTypeFilter = filterKey;
      renderMachines(lastMachinesSnapshot);
    });
    return btn;
  };

  typeGroup.append(
    makeTypeBtn("all", "All Equipment", totalCount, null, "col-span-2 sm:col-auto"),
    makeTypeBtn("washer", "Washers", washerCount, iconWasher("size-3.5 sm:size-4 shrink-0")),
    makeTypeBtn("dryer", "Dryers", dryerCount, iconWind("size-3.5 sm:size-4 shrink-0")),
  );
  filterPanel.append(typeGroup);

  // Status Sub-Filters Row
  const statusRowWrap = text("div", "border-t border-rule pt-3.5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between", "");
  const statusGroup = text("div", "flex flex-wrap items-center gap-1.5 sm:gap-2", "");
  statusGroup.setAttribute("role", "group");
  statusGroup.setAttribute("aria-label", "Filter by operational status");

  const statusLabel = text("span", "inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-muted mr-0.5 sm:mr-1", "");
  statusLabel.append(iconFilter("size-3.5 shrink-0"), text("span", "", "Status:"));
  statusGroup.append(statusLabel);

  const makeStatusBtn = (sKey, sLabel, count, activeClasses) => {
    const active = machineStatusFilter === sKey;
    const btn = text(
      "button",
      `inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full px-3.5 py-2 text-xs sm:text-sm transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
        active ? activeClasses : "border border-line bg-raised/40 font-medium text-muted hover:border-control hover:bg-raised hover:text-ink"
      }`,
      `${sLabel} (${count})`,
    );
    btn.type = "button";
    btn.setAttribute("aria-pressed", String(active));
    btn.addEventListener("click", () => {
      machineStatusFilter = sKey;
      renderMachines(lastMachinesSnapshot);
    });
    return btn;
  };

  statusGroup.append(
    makeStatusBtn("all", "All", totalCount, "border border-navy bg-navy font-semibold text-ink"),
    makeStatusBtn("RUNNING", "Running", runningCount, "border border-navy bg-navy font-semibold text-ink"),
    makeStatusBtn("IDLE", "Idle", idleCount, "border border-navy bg-navy font-semibold text-ink"),
    makeStatusBtn("ERROR", "Error", errorCount, "border border-navy bg-navy font-semibold text-ink"),
    makeStatusBtn("OFFLINE", "Offline", offlineCount, "border border-navy bg-navy font-semibold text-ink"),
  );

  statusRowWrap.append(statusGroup);
  filterPanel.append(statusRowWrap);
  filterHeaderWrap.append(filterPanel);
  fleetSection.append(filterHeaderWrap);

  // Child 1: Full-Width Stacked Row Cards Container (where children[0] is <article> card)
  if (filtered.length > 0) {
    const cardsContainer = text("div", "space-y-4", "");
    cardsContainer.setAttribute("role", "feed");
    cardsContainer.setAttribute("aria-label", "Machine equipment list");
    for (const device of filtered) {
      cardsContainer.append(machineRowCard(device));
    }
    fleetSection.append(cardsContainer);
  } else {
    const emptyFilter = text("div", "flex flex-col items-center justify-center rounded-xl border border-line bg-surface p-12 text-center", "");
    emptyFilter.append(
      iconWasher("size-10 text-faint"),
      text("h3", "mt-3 text-sm font-semibold text-ink", "No Machines Match Filter"),
      text("p", "mt-1 max-w-sm text-xs text-muted", "No equipment on this gateway satisfies the selected category or status criteria."),
    );
    const resetBtn = text(
      "button",
      "mt-4 inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full bg-navy px-5 py-2 text-sm font-semibold text-ink transition-colors duration-150 hover:bg-navy-hover focus-visible:outline-2 focus-visible:outline-accent",
      "Reset Filters",
    );
    resetBtn.type = "button";
    resetBtn.addEventListener("click", () => {
      machineTypeFilter = "all";
      machineStatusFilter = "all";
      renderMachines(lastMachinesSnapshot);
    });
    emptyFilter.append(resetBtn);
    fleetSection.append(emptyFilter);
  }

  root.append(fleetSection);

  if (activeMachineModal?.dialog?.open) {
    const updatedModalDevice = allDevices.find(d => d.source_id === activeMachineModal.sourceId);
    if (updatedModalDevice) {
      activeMachineModal.updateDevice(updatedModalDevice);
    }
  }
}

// --- Full-Width LPG & Safety Row & Stacked Card (Modeled on MachineRowCard.tsx) ---
function safetyCard(device) {
  const observation = device.observation;
  const fresh = observation?.freshness === "fresh";
  const reading = key => fresh ? value(observation, key) : null;
  const percent = reading("lpg_percent");
  const validPercent = typeof percent === "number" && Number.isFinite(percent);

  const freshnessBadgeClass = fresh
    ? "border-positive/30 bg-positive/10 text-positive"
    : observation?.freshness === "stale"
      ? "border-warning/30 bg-warning/10 text-warning"
      : "border-line bg-raised text-muted";
  const freshnessDotClass = fresh
    ? "bg-positive"
    : observation?.freshness === "stale"
      ? "bg-warning"
      : "bg-muted";

  const isMaintenance = Boolean(device.maintenance_mode || device.status === "maintenance");
  const gasInfo = device.gas_interpretation || {};
  const maintSession = device.maintenance_session || null;
  const estPpm = fresh ? value(observation, "estimated_ppm") : null;
  const validEstPpm = typeof estPpm === "number" && Number.isFinite(estPpm);
  const card = text(
    "article",
    "flex min-w-0 w-full flex-col gap-4 rounded-xl border border-line bg-surface p-4 sm:p-5 md:p-6",
    "",
  );
  card.setAttribute("aria-label", `${device.label} (${freshnessText(observation)})`);

  // Tier 1: Node Identity (Device ID only) & Freshness / Cloud Delivery Column
  const tier1 = text("div", "flex min-w-0 items-center gap-3.5", "");
  const vesselWrap = text("div", "flex size-16 shrink-0 items-center justify-center rounded-lg border border-rule bg-raised/40 p-1.5", "");
  vesselWrap.append(createCylinderSvg(validPercent ? percent : null, "UNKNOWN", isMaintenance, "size-14"));

  const idRow = text("div", "flex min-w-0 flex-1 flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4", "");
  const titleMeta = text("div", "min-w-0", "");
  titleMeta.append(text("h2", "min-w-0 truncate text-base font-semibold leading-normal text-ink", device.label));
  const identity = text("dl", "mt-2 grid grid-cols-1 gap-y-1 text-xs", "");
  const deviceIdField = text("div", "min-w-0", "");
  deviceIdField.append(
    text("dt", "text-faint", "Device ID"),
    text("dd", "mt-0.5 break-all text-muted", device.source_id),
  );
  identity.append(deviceIdField);
  titleMeta.append(identity);

  const headerStatusCol = text("div", "flex flex-col items-end gap-1.5 shrink-0", "");
  const badgeWrap = text("div", "flex flex-wrap items-center justify-end gap-2", "");
  if (isMaintenance) {
    const maintPill = text("span", "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-1 text-xs font-medium text-warning", "");
    maintPill.append(iconWrench("size-3.5 shrink-0"), text("span", "", "Maintenance"));
    badgeWrap.append(maintPill);
  }
  const freshPill = text("span", `inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium ${freshnessBadgeClass}`, "");
  freshPill.append(text("span", `size-2 rounded-full ${freshnessDotClass}`, ""), text("span", "", freshnessText(observation)));
  badgeWrap.append(freshPill);

  const cloudStateText = observation?.sync_state
    ? `Cloud delivery ${observation.sync_state}`
    : "Cloud delivery unknown";
  const cloudDeliveryLine = text("p", "text-right text-xs leading-normal text-muted", cloudStateText);
  headerStatusCol.append(badgeWrap, cloudDeliveryLine);

  idRow.append(titleMeta, headerStatusCol);
  tier1.append(vesselWrap, idRow);
  card.append(tier1);

  // Tier 2: Horizontal Telemetry & Provenance Reading Grid
  const tier2 = text("div", "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3", "");

  const makeMetricPair = (label, key, unit, digits) => {
    const measured = reading(key);
    const item = text("div", "min-w-0", "");
    item.append(
      text("dt", "text-xs leading-normal text-muted truncate", label),
      text("dd", "mt-1 text-sm font-semibold leading-normal tabular-nums text-ink", number(measured, digits) + (measured === null ? "" : unit)),
    );
    return item;
  };

  // Box 1: Fuel Mass & Reported Level (or Tank-Swap Paused State)
  const fuelBox = text("div", "flex flex-col justify-between gap-2.5 rounded-lg border border-line bg-raised/40 p-3.5 md:p-4", "");
  if (isMaintenance) {
    const pausedTop = text("dl", "flex flex-wrap items-baseline justify-between gap-2", "");
    pausedTop.append(
      text("dt", "text-xs leading-normal text-muted", "Fuel level"),
      text("dd", "text-sm font-semibold leading-normal text-warning", "Paused (Tank swap)"),
    );
    fuelBox.append(pausedTop);
    const pausedGrid = text("dl", "grid grid-cols-2 gap-3 border-t border-rule/60 pt-2.5", "");
    const startedByCol = text("div", "min-w-0", "");
    startedByCol.append(
      text("dt", "text-xs leading-normal text-muted truncate", "Started by"),
      text("dd", "mt-1 text-sm font-semibold leading-normal text-ink truncate", maintSession?.started_by || "Local staff"),
    );
    pausedGrid.append(
      makeMetricPair("Live scale", "gross_weight_kg", " kg", 2),
      startedByCol,
    );
    fuelBox.append(pausedGrid);
  } else {
    const levelTop = text("dl", "flex items-baseline justify-between gap-2", "");
    const measuredPct = reading("lpg_percent");
    levelTop.append(
      text("dt", "text-xs leading-normal text-muted", "Reported level"),
      text("dd", "text-sm font-semibold leading-normal tabular-nums text-ink", number(measuredPct, 1) + (measuredPct === null ? "" : "%")),
    );
    fuelBox.append(levelTop);
    if (validPercent) {
      fuelBox.append(createProgressBarSvg(percent, "fill-accent", "h-1.5 w-full overflow-hidden rounded-full bg-surface"));
    }
    const massGrid = text("dl", "grid grid-cols-2 gap-3 border-t border-rule/60 pt-2.5", "");
    massGrid.append(
      makeMetricPair("Gross mass", "gross_weight_kg", " kg", 2),
      makeMetricPair("Reported fuel", "lpg_weight_kg", " kg", 2),
    );
    fuelBox.append(massGrid);
  }

  // Box 2: Gas Status (top) & Estimated LPG PPM (bottom), no section header
  let ppmText = "Baseline needed";
  let ppmValueClass = "text-warning";
  let gasStatusText = "Uncalibrated";
  let gasStatusClass = "text-muted";

  if (gasInfo.ppm_calibrated) {
    if (fresh && validEstPpm) {
      ppmText = `${number(estPpm, estPpm < 100 ? 1 : 0)} ppm`;
      ppmValueClass = gasInfo.gas_condition === "critical"
        ? "text-negative"
        : gasInfo.gas_condition === "warning"
          ? "text-warning"
          : "text-ink";

      if (gasInfo.gas_condition === "critical") {
        gasStatusText = "Critical";
        gasStatusClass = "text-negative";
      } else if (gasInfo.gas_condition === "warning") {
        gasStatusText = "Elevated";
        gasStatusClass = "text-warning";
      } else if (gasInfo.gas_condition === "normal") {
        gasStatusText = "Normal";
        gasStatusClass = "text-positive";
      } else if (gasInfo.gas_condition === "out_of_range") {
        gasStatusText = "Out of range";
        gasStatusClass = "text-warning";
      } else {
        gasStatusText = "Unavailable";
      }
    } else {
      ppmText = "—";
      ppmValueClass = "text-muted";
      gasStatusText = fresh && gasInfo.gas_condition === "out_of_range" ? "Out of range" : "—";
      if (fresh && gasInfo.gas_condition === "out_of_range") {
        gasStatusClass = "text-warning";
      }
    }
  }

  const makeRowBox = rows => {
    const box = text("dl", "flex flex-col justify-between gap-2.5 rounded-lg border border-line bg-raised/40 p-3.5 md:p-4", "");
    rows.forEach(([label, valText, valColorClass = "text-ink"], idx) => {
      const item = text("div", idx > 0 ? "min-w-0 border-t border-rule/60 pt-2.5" : "min-w-0", "");
      item.append(
        text("dt", "text-xs leading-normal text-muted truncate", label),
        text("dd", `mt-1 min-w-0 break-words text-sm font-semibold leading-normal tabular-nums ${valColorClass}`, valText),
      );
      box.append(item);
    });
    return box;
  };

  const gasBox = makeRowBox([
    ["Gas status", gasStatusText, gasStatusClass],
    ["Est. LPG", ppmText, ppmValueClass],
  ]);

  // Box 3: Temperature (top) & Humidity (bottom), no section header
  const tempVal = reading("temperature");
  const humVal = reading("humidity");
  const envBox = makeRowBox([
    ["Temperature", number(tempVal, 1) + (tempVal === null ? "" : " °C")],
    ["Humidity", number(humVal, 1) + (humVal === null ? "" : "%")],
  ]);

  tier2.append(fuelBox, gasBox, envBox);
  card.append(tier2);

  // Tier 3: Last Sample Provenance + Read-Only Cloud Management Note
  const tier3Wrap = text("div", "flex flex-col gap-3 border-t border-rule pt-3 lg:flex-row lg:items-center lg:justify-between", "");
  const tier3Meta = text("dl", "grid grid-cols-1 gap-y-1 text-xs", "");
  const lastSampleField = text("div", "min-w-0", "");
  lastSampleField.append(text("dt", "text-faint", "Last sample"), text("dd", "mt-0.5 text-muted", lastUpdate(observation)));
  tier3Meta.append(lastSampleField);

  const managedBadge = text(
    "span",
    "inline-flex items-center rounded-lg border border-rule bg-raised/60 px-3 py-1.5 text-xs text-muted shrink-0",
    "Calibration, swaps & incidents managed in SpinSense web app",
  );
  tier3Wrap.append(tier3Meta, managedBadge);
  card.append(tier3Wrap);

  return card;
}

function renderSafety(snapshot) {
  const root = byId("safetyContent");
  const devices = snapshot.devices || [];
  root.replaceChildren();
  if (!devices.length) {
    root.append(empty("No approved LPG or safety nodes on this gateway."));
    return;
  }
  const section = text("section", "space-y-4", "");
  const heading = text("h2", "text-base font-semibold text-ink", "LPG & Safety nodes");
  const stack = text("div", "space-y-4", "");
  stack.setAttribute("role", "feed");
  stack.setAttribute("aria-label", "LPG & Safety node list");
  stack.append(...devices.map(safetyCard));
  section.append(heading, stack);
  root.append(section);
}
// --- Notifications: Live Popups, Header Dropdown & Full History Modal ---
let notificationScope = "local";
let mergedNotifications = [];
let notificationModalFilter = "all";
let activeNotificationsDialog = null;
let renderActiveNotificationsModal = null;

const getWebStorage = kind => {
  try {
    return typeof window !== "undefined" ? window[kind] : null;
  } catch {
    return null;
  }
};

const readStorageJson = (kind, key, fallback) => {
  const store = getWebStorage(kind);
  if (!store) return fallback;
  try {
    const raw = store.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

const writeStorageJson = (kind, key, val) => {
  const store = getWebStorage(kind);
  if (!store) return;
  try {
    store.setItem(key, JSON.stringify(val));
  } catch {
    // Ignore storage quota / private mode failures
  }
};

const notificationStorageKeys = scope => ({
  feed: `spinsense.pi.notifications.feed.${scope}`,
  lastRead: `spinsense.pi.notifications.lastRead.${scope}`,
  prevState: `spinsense.pi.notifications.prevState.${scope}`,
});

const lpgFillBand = devOrPct => {
  if (devOrPct && typeof devOrPct === "object") {
    const cfg = devOrPct.lpg_config && typeof devOrPct.lpg_config === "object" ? devOrPct.lpg_config : {};
    const warnKg = cfg.low_lpg_warn_kg;
    const critKg = cfg.low_lpg_crit_kg;
    if ((typeof warnKg === "number" && Number.isFinite(warnKg)) || (typeof critKg === "number" && Number.isFinite(critKg))) {
      const w = devOrPct.lpg_weight_kg;
      if (typeof w !== "number" || !Number.isFinite(w)) return null;
      if (typeof critKg === "number" && Number.isFinite(critKg) && w <= critKg) return "critical";
      if (typeof warnKg === "number" && Number.isFinite(warnKg) && w <= warnKg) return "low";
      return "normal";
    }
    const pct = devOrPct.lpg_percent;
    if (typeof pct !== "number" || !Number.isFinite(pct)) return null;
    if (pct < 5) return "critical";
    if (pct < 15) return "low";
    return "normal";
  }
  const pct = devOrPct;
  if (typeof pct !== "number" || !Number.isFinite(pct)) return null;
  if (pct < 5) return "critical";
  if (pct < 15) return "low";
  return "normal";
};

const formatNotificationProgram = prog => {
  if (typeof prog !== "string" || !prog.trim()) return null;
  const norm = prog.trim().toLowerCase();
  if (norm === "quick") return "Quick";
  if (norm === "standard") return "Standard";
  return norm.replaceAll("_", " ").replace(/\b\w/g, ch => ch.toUpperCase());
};

function notificationVisuals(item) {
  const severity = item.severity || "neutral";
  const badgeClass = severity === "negative"
    ? "border-negative/30 bg-negative/10 text-negative"
    : severity === "warning"
      ? "border-warning/30 bg-warning/10 text-warning"
      : severity === "positive"
        ? "border-positive/30 bg-positive/10 text-positive"
        : severity === "info"
          ? "border-accent/30 bg-accent/10 text-accent"
          : "border-line bg-raised text-muted";
  const borderClass = severity === "negative"
    ? "border-negative/50"
    : severity === "warning"
      ? "border-warning/50"
      : severity === "info"
        ? "border-accent/50"
        : "border-line";

  let icon = iconBell("size-4 shrink-0 text-muted");
  if (item.kind === "machine_running") icon = iconPlay("size-4 shrink-0 text-accent");
  else if (item.kind === "machine_fault") icon = iconAlertTriangle("size-4 shrink-0 text-negative");
  else if (item.kind === "machine_completed") icon = iconCheckCircle("size-4 shrink-0 text-positive");
  else if (item.kind === "lpg_maintenance") icon = iconWrench("size-4 shrink-0 text-warning");
  else if (item.kind === "lpg_critical" || item.kind === "lpg_gas_critical") icon = iconFlame("size-4 shrink-0 text-negative");
  else if (item.kind === "lpg_low" || item.kind === "lpg_gas_warning") icon = iconFlame("size-4 shrink-0 text-warning");
  else if (item.kind === "lpg_scale_fault") icon = iconAlertTriangle("size-4 shrink-0 text-warning");

  const kindLabel = item.kind === "machine_running" ? "Running"
    : item.kind === "machine_fault" ? "Fault"
      : item.kind === "machine_completed" ? "Completed"
        : item.kind === "machine_stopped" ? "Stopped"
          : item.kind === "lpg_maintenance" ? "Maintenance"
            : item.kind === "lpg_gas_critical" ? "Gas Leak"
              : item.kind === "lpg_gas_warning" ? "Elevated Gas"
                : item.kind === "lpg_critical" ? "Critical Low"
                  : item.kind === "lpg_low" ? "Low LPG"
                    : item.kind === "lpg_scale_fault" ? "Scale Fault"
                      : "Activity";

  return { badgeClass, borderClass, icon, kindLabel };
}

function detectNotificationTransitions(prevMap, devices, checkedAt) {
  const nextMap = {};
  const triggeredEvents = [];
  const seeded = prevMap !== null && typeof prevMap === "object";

  for (const dev of devices || []) {
    if (!dev || !dev.source_id) continue;
    const prev = seeded ? prevMap[dev.source_id] : null;
    const isMachine = dev.type === "washer" || dev.type === "dryer" || dev.type === "washer_dryer";
    const isLpg = dev.type === "lpg_edge_node";
    const currBand = isLpg && !dev.maintenance_mode ? lpgFillBand(dev) : null;
    const currGasCond = (isLpg && dev.ppm_calibrated && dev.freshness === "fresh")
      ? (dev.gas_condition || null)
      : null;
    const currScaleFault = Boolean(isLpg && !dev.maintenance_mode && dev.freshness === "fresh" && (dev.weight_valid === false || dev.scale_fault === true));
    const occurredAt = dev.sample_at || checkedAt || new Date().toISOString();

    nextMap[dev.source_id] = {
      state: dev.state || "UNKNOWN",
      fault_code: dev.fault_code || null,
      lpg_band: currBand,
      gas_condition: currGasCond,
      scale_fault: currScaleFault,
      maintenance_mode: Boolean(dev.maintenance_mode),
    };

    if (!seeded) continue;

    if (isMachine) {
      if (dev.state === "RUNNING" && prev?.state !== "RUNNING") {
        const prog = formatNotificationProgram(dev.program_id);
        triggeredEvents.push({
          id: `tx:machine:${dev.source_id}:running:${occurredAt}`,
          category: "machine",
          kind: "machine_running",
          severity: "info",
          title: "Machine running",
          detail: `${dev.label || dev.source_id} started ${prog || "cycle"}`,
          source_id: dev.source_id,
          device_label: dev.label || dev.source_id,
          occurred_at: occurredAt,
          active: true,
        });
      }
      if (dev.state === "ERROR" && (prev?.state !== "ERROR" || (dev.fault_code && dev.fault_code !== prev?.fault_code))) {
        triggeredEvents.push({
          id: `tx:machine:${dev.source_id}:error:${occurredAt}`,
          category: "machine",
          kind: "machine_fault",
          severity: "negative",
          title: "Machine fault",
          detail: dev.fault_code
            ? `${dev.label || dev.source_id} reported fault ${dev.fault_code}`
            : `${dev.label || dev.source_id} broke down`,
          source_id: dev.source_id,
          device_label: dev.label || dev.source_id,
          occurred_at: occurredAt,
          active: true,
        });
      }
    } else if (isLpg) {
      if (dev.maintenance_mode && !prev?.maintenance_mode) {
        triggeredEvents.push({
          id: `tx:lpg:${dev.source_id}:maintenance:${occurredAt}`,
          category: "lpg",
          kind: "lpg_maintenance",
          severity: "warning",
          title: "LPG undergoing maintenance",
          detail: `${dev.label || dev.source_id} is undergoing maintenance`,
          source_id: dev.source_id,
          device_label: dev.label || dev.source_id,
          occurred_at: occurredAt,
          active: true,
        });
      }
      if (!dev.maintenance_mode) {
        const cfg = dev.lpg_config && typeof dev.lpg_config === "object" ? dev.lpg_config : {};
        const usingWeightCfg = (typeof cfg.low_lpg_warn_kg === "number" && Number.isFinite(cfg.low_lpg_warn_kg))
          || (typeof cfg.low_lpg_crit_kg === "number" && Number.isFinite(cfg.low_lpg_crit_kg));
        const hasWeight = dev.lpg_weight_kg !== null && dev.lpg_weight_kg !== undefined && Number.isFinite(Number(dev.lpg_weight_kg));
        const hasPct = dev.lpg_percent !== null && dev.lpg_percent !== undefined && Number.isFinite(Number(dev.lpg_percent));
        const levelDetail = (usingWeightCfg && hasWeight)
          ? `${dev.label || dev.source_id} at ${Number(dev.lpg_weight_kg).toFixed(2)} kg remaining`
          : (hasPct
            ? `${dev.label || dev.source_id} at ${Number(dev.lpg_percent).toFixed(1)}% remaining`
            : `${dev.label || dev.source_id} below configured LPG threshold`);
        if (currBand === "critical" && prev?.lpg_band !== "critical") {
          triggeredEvents.push({
            id: `tx:lpg:${dev.source_id}:critical:${occurredAt}`,
            category: "lpg",
            kind: "lpg_critical",
            severity: "negative",
            title: "LPG gas critically low",
            detail: levelDetail,
            source_id: dev.source_id,
            device_label: dev.label || dev.source_id,
            occurred_at: occurredAt,
            active: true,
          });
        } else if (currBand === "low" && prev?.lpg_band !== "low" && prev?.lpg_band !== "critical") {
          triggeredEvents.push({
            id: `tx:lpg:${dev.source_id}:low:${occurredAt}`,
            category: "lpg",
            kind: "lpg_low",
            severity: "warning",
            title: "LPG gas level low",
            detail: levelDetail,
            source_id: dev.source_id,
            device_label: dev.label || dev.source_id,
            occurred_at: occurredAt,
            active: true,
          });
        }
      }
      if (currGasCond === "critical" || currGasCond === "warning") {
        const hasPpm = dev.estimated_ppm !== null && dev.estimated_ppm !== undefined && Number.isFinite(Number(dev.estimated_ppm));
        const devLabel = dev.label || dev.source_id;
        if (currGasCond === "critical" && prev?.gas_condition !== "critical") {
          triggeredEvents.push({
            id: `tx:lpg:${dev.source_id}:gas_critical:${occurredAt}`,
            category: "lpg",
            kind: "lpg_gas_critical",
            severity: "negative",
            title: "LPG gas leak critical",
            detail: hasPpm
              ? `${devLabel} estimated ${Math.round(Number(dev.estimated_ppm))} ppm (MQ-6)`
              : `${devLabel} detected dangerous LPG gas levels`,
            source_id: dev.source_id,
            device_label: devLabel,
            occurred_at: occurredAt,
            active: true,
          });
        } else if (currGasCond === "warning" && prev?.gas_condition !== "warning" && prev?.gas_condition !== "critical") {
          triggeredEvents.push({
            id: `tx:lpg:${dev.source_id}:gas_warning:${occurredAt}`,
            category: "lpg",
            kind: "lpg_gas_warning",
            severity: "warning",
            title: "LPG gas elevated",
            detail: hasPpm
              ? `${devLabel} estimated ${Math.round(Number(dev.estimated_ppm))} ppm (MQ-6)`
              : `${devLabel} detected elevated LPG gas levels`,
            source_id: dev.source_id,
            device_label: devLabel,
            occurred_at: occurredAt,
            active: true,
          });
        }
      }
      if (!dev.maintenance_mode && currScaleFault && !prev?.scale_fault) {
        triggeredEvents.push({
          id: `tx:lpg:${dev.source_id}:scale_fault:${occurredAt}`,
          category: "lpg",
          kind: "lpg_scale_fault",
          severity: "warning",
          title: "LPG scale fault",
          detail: `${dev.label || dev.source_id} reported negative or invalid scale reading; check tare or load cell`,
          source_id: dev.source_id,
          device_label: dev.label || dev.source_id,
          occurred_at: occurredAt,
          active: true,
        });
      }
    }
  }

  return { nextMap, triggeredEvents };
}

function mergeNotificationEvents(serverEvents, localEvents) {
  const txList = (localEvents || []).filter(item => item && typeof item.id === "string" && item.id.startsWith("tx:"));
  const byId = new Map();

  for (const item of serverEvents || []) {
    if (!item || !item.id) continue;
    if (item.id.startsWith("live:")) {
      const liveMs = Date.parse(item.occurred_at || "");
      const coveredByRecentTx = txList.some(tx => {
        if (tx.source_id !== item.source_id || tx.kind !== item.kind) return false;
        const txMs = Date.parse(tx.occurred_at || "");
        return Number.isFinite(liveMs) && Number.isFinite(txMs) ? Math.abs(liveMs - txMs) <= 180000 : true;
      });
      if (coveredByRecentTx) continue;
    }
    byId.set(item.id, item);
  }

  for (const item of localEvents || []) {
    if (!item || !item.id || byId.has(item.id)) continue;
    byId.set(item.id, item);
  }

  return [...byId.values()]
    .sort((a, b) => String(b.occurred_at || "").localeCompare(String(a.occurred_at || "")))
    .slice(0, 200);
}

function pushToastNotification(item) {
  const region = byId("toastRegion");
  if (!region) return;
  while (region.children.length >= 3) {
    const removable = [...region.children].find(node => node.dataset.sticky !== "true") || region.firstElementChild;
    removable?.remove();
  }

  const visuals = notificationVisuals(item);
  const isSticky = item.severity === "negative";
  const toast = text(
    "div",
    `pointer-events-auto flex w-full items-start gap-3 rounded-xl border ${visuals.borderClass} bg-surface p-3.5 text-ink shadow-xl`,
    "",
  );
  toast.setAttribute("role", isSticky ? "alert" : "status");
  if (isSticky) toast.dataset.sticky = "true";

  const iconWrap = text("div", "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-rule bg-raised/60", "");
  iconWrap.append(visuals.icon);

  const body = text("div", "min-w-0 flex-1", "");
  const headerRow = text("div", "flex items-center justify-between gap-2", "");
  headerRow.append(
    text("p", "truncate text-xs font-semibold text-ink", item.title || "Notification"),
    text("span", `shrink-0 rounded-lg border px-1.5 py-0.5 text-[10px] font-medium ${visuals.badgeClass}`, visuals.kindLabel),
  );
  body.append(
    headerRow,
    text("p", "mt-0.5 break-words text-xs text-muted", item.detail || item.device_label || item.source_id || ""),
    text("p", "mt-1 text-[11px] tabular-nums text-faint", dateLabel(item.occurred_at)),
  );

  const closeBtn = text(
    "button",
    "inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent",
    "",
  );
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Dismiss notification");
  closeBtn.append(iconX("size-4"), text("span", "sr-only", "Dismiss"));

  let timerId = null;
  const dismiss = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    toast.remove();
  };
  closeBtn.addEventListener("click", dismiss);

  toast.append(iconWrap, body, closeBtn);
  region.append(toast);

  if (!isSticky) {
    const duration = item.severity === "warning" ? 8000 : 6000;
    timerId = setTimeout(dismiss, duration);
  }
}

function buildNotificationListItem(item, compact = false) {
  const visuals = notificationVisuals(item);
  const li = text("li", compact ? "px-4 py-3 transition-colors hover:bg-raised/40" : "px-4 py-3.5 sm:px-5 transition-colors hover:bg-raised/30", "");
  const row = text("div", "flex items-start gap-3", "");
  const iconWrap = text("div", "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-rule bg-raised/60", "");
  iconWrap.append(visuals.icon);

  const content = text("div", "min-w-0 flex-1", "");
  const topLine = text("div", "flex flex-wrap items-center justify-between gap-2", "");
  const leftMeta = text("div", "flex min-w-0 flex-wrap items-center gap-2", "");
  leftMeta.append(
    text("span", "truncate text-xs font-semibold text-ink", item.title || "Notification"),
    text("span", `rounded-lg border px-1.5 py-0.5 text-[11px] font-medium ${visuals.badgeClass}`, visuals.kindLabel),
  );
  if (!compact) {
    const categoryLabel = item.category === "lpg" ? "LPG & Safety" : "Machine";
    leftMeta.append(text("span", "rounded-lg border border-rule bg-raised/40 px-1.5 py-0.5 text-[11px] text-muted", categoryLabel));
  }
  topLine.append(
    leftMeta,
    text("span", "shrink-0 text-[11px] tabular-nums text-faint", dateLabel(item.occurred_at)),
  );
  content.append(
    topLine,
    text("p", "mt-1 break-words text-xs text-muted", item.detail || item.device_label || item.source_id || ""),
  );
  if (!compact && item.source_id) {
    content.append(text("p", "mt-1 text-[11px] tabular-nums text-faint", `Device: ${item.device_label || item.source_id} (${item.source_id})`));
  }
  row.append(iconWrap, content);
  li.append(row);
  return li;
}

function renderNotificationControls() {
  const badge = byId("notificationsBadge");
  const list = byId("notificationsDropdownList");
  const keys = notificationStorageKeys(notificationScope);
  const lastReadAt = readStorageJson("localStorage", keys.lastRead, "");

  if (badge) {
    const unread = mergedNotifications.filter(item => !lastReadAt || (item.occurred_at && String(item.occurred_at) > String(lastReadAt)));
    const hasCriticalUnread = unread.some(item => item.severity === "negative");
    if (unread.length > 0) {
      badge.textContent = unread.length > 99 ? "99+" : String(unread.length);
      badge.className = `absolute -right-1 -top-1 inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none tabular-nums ${
        hasCriticalUnread ? "bg-negative text-ink" : "bg-accent text-surface"
      }`;
    } else {
      badge.className = "hidden";
      badge.textContent = "0";
    }
  }

  if (list) {
    list.replaceChildren();
    const preview = mergedNotifications.slice(0, 5);
    if (!preview.length) {
      list.append(text("li", "px-4 py-6 text-center text-xs text-muted", "No notifications recorded."));
    } else {
      for (const item of preview) {
        list.append(buildNotificationListItem(item, true));
      }
    }
  }

  if (activeNotificationsDialog && renderActiveNotificationsModal) {
    renderActiveNotificationsModal();
  }
}

function setNotificationsDropdownOpen(open) {
  const btn = byId("notificationsButton");
  const dropdown = byId("notificationsDropdown");
  if (!btn || !dropdown) return;
  dropdown.classList.toggle("hidden", !open);
  dropdown.classList.toggle("flex", open);
  btn.setAttribute("aria-expanded", String(open));
}

function markNotificationsRead() {
  const keys = notificationStorageKeys(notificationScope);
  const newest = mergedNotifications.find(item => item.occurred_at)?.occurred_at || new Date().toISOString();
  writeStorageJson("localStorage", keys.lastRead, newest);
  renderNotificationControls();
}

const NOTIFICATIONS_PAGE_SIZE = 10;

function openNotificationsModal() {
  if (activeNotificationsDialog) {
    activeNotificationsDialog.close();
    activeNotificationsDialog.remove();
  }
  setNotificationsDropdownOpen(false);
  markNotificationsRead();

  const dialog = text(
    "dialog",
    "fixed inset-0 z-50 m-auto hidden h-11/12 w-11/12 max-w-none flex-col overflow-hidden rounded-xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-canvas/80 open:flex",
    "",
  );
  dialog.setAttribute("aria-labelledby", "allNotificationsTitle");

  const header = text("div", "flex items-center justify-between gap-3 border-b border-rule px-4 py-3.5 sm:px-5", "");
  const headerLeft = text("div", "flex min-w-0 items-center gap-2.5", "");
  const iconBox = text("div", "flex size-10 shrink-0 items-center justify-center rounded-lg border border-line bg-raised/60", "");
  iconBox.append(iconBell("size-5 text-accent"));
  const title = text("h2", "truncate text-base font-semibold text-ink sm:text-lg", "Notifications");
  title.id = "allNotificationsTitle";
  headerLeft.append(iconBox, title);

  const closeBtn = text(
    "button",
    "inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-transparent text-muted transition-colors hover:border-line hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent",
    "",
  );
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close notifications modal");
  closeBtn.append(iconX("size-5"), text("span", "sr-only", "Close"));
  closeBtn.addEventListener("click", () => dialog.close());
  header.append(headerLeft, closeBtn);
  dialog.append(header);

  const filterBar = text("div", "flex flex-wrap gap-2 border-b border-rule bg-raised/20 px-4 py-3 sm:px-5", "");
  filterBar.setAttribute("role", "group");
  filterBar.setAttribute("aria-label", "Filter notification history");

  const listWrap = text("div", "min-h-0 flex-1 overflow-y-auto", "");
  const modalList = text("ul", "divide-y divide-rule", "");
  listWrap.append(modalList);

  const pagerWrap = text(
    "div",
    "hidden flex-col gap-2 border-t border-rule bg-raised/20 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5",
    "",
  );
  pagerWrap.id = "notificationsModalPager";
  const pageLabel = text("p", "text-xs sm:text-sm text-muted tabular-nums", "Page 1 of 1");
  const pagerButtons = text("div", "flex gap-2", "");
  const pagerBtnClass = "inline-flex min-h-11 min-w-11 flex-1 sm:flex-initial cursor-pointer items-center justify-center rounded-full border border-line bg-raised px-4 text-sm font-medium text-ink transition-colors enabled:hover:border-muted disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-accent";
  const previousBtn = text("button", pagerBtnClass, "Previous");
  const nextBtn = text("button", pagerBtnClass, "Next");
  previousBtn.type = "button";
  nextBtn.type = "button";
  pagerButtons.append(previousBtn, nextBtn);
  pagerWrap.append(pageLabel, pagerButtons);

  dialog.append(filterBar, listWrap, pagerWrap);

  let modalPage = 1;
  const filterBtns = {};
  const filters = [
    ["all", "All"],
    ["machine", "Machines"],
    ["lpg", "LPG & Safety"],
  ];

  const renderModalContent = () => {
    const filtered = notificationModalFilter === "all"
      ? mergedNotifications
      : mergedNotifications.filter(item => item.category === notificationModalFilter);

    for (const [key, label] of filters) {
      const btn = filterBtns[key];
      if (!btn) continue;
      const active = notificationModalFilter === key;
      const count = key === "all"
        ? mergedNotifications.length
        : mergedNotifications.filter(item => item.category === key).length;
      btn.textContent = `${label} (${count})`;
      btn.setAttribute("aria-pressed", String(active));
      btn.className = active
        ? "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full border border-navy bg-navy px-4 py-2 text-xs font-semibold text-ink transition-colors focus-visible:outline-2 focus-visible:outline-accent"
        : "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full border border-line bg-raised/40 px-4 py-2 text-xs font-medium text-muted transition-colors hover:border-control hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent";
    }

    const totalCount = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / NOTIFICATIONS_PAGE_SIZE));
    modalPage = Math.min(Math.max(1, modalPage), totalPages);
    const startIdx = (modalPage - 1) * NOTIFICATIONS_PAGE_SIZE;
    const pageItems = filtered.slice(startIdx, startIdx + NOTIFICATIONS_PAGE_SIZE);

    if (totalPages > 1) {
      pagerWrap.classList.remove("hidden");
      pagerWrap.classList.add("flex");
      pageLabel.textContent = `Page ${modalPage} of ${totalPages} (${totalCount} notifications)`;
      previousBtn.disabled = modalPage <= 1;
      nextBtn.disabled = modalPage >= totalPages;
    } else {
      pagerWrap.classList.add("hidden");
      pagerWrap.classList.remove("flex");
    }

    modalList.replaceChildren();
    if (!pageItems.length) {
      modalList.append(text("li", "px-5 py-10 text-center text-sm text-muted", "No notifications match this filter."));
      return;
    }
    for (const item of pageItems) {
      modalList.append(buildNotificationListItem(item, false));
    }
  };

  previousBtn.addEventListener("click", () => {
    if (modalPage <= 1) return;
    modalPage -= 1;
    renderModalContent();
    listWrap.scrollTop = 0;
  });

  nextBtn.addEventListener("click", () => {
    modalPage += 1;
    renderModalContent();
    listWrap.scrollTop = 0;
  });

  for (const [key, label] of filters) {
    const btn = text("button", "", label);
    btn.type = "button";
    btn.addEventListener("click", () => {
      notificationModalFilter = key;
      modalPage = 1;
      renderModalContent();
      listWrap.scrollTop = 0;
    });
    filterBtns[key] = btn;
    filterBar.append(btn);
  }

  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    activeNotificationsDialog = null;
    renderActiveNotificationsModal = null;
    dialog.remove();
    byId("notificationsButton")?.focus();
  });

  document.body.append(dialog);
  activeNotificationsDialog = dialog;
  renderActiveNotificationsModal = renderModalContent;
  renderModalContent();
  dialog.showModal();
}

function setupNotificationUi() {
  const wrap = byId("notificationsWrap");
  const btn = byId("notificationsButton");
  const dropdown = byId("notificationsDropdown");
  const markReadBtn = byId("notificationsMarkRead");
  const displayAllBtn = byId("displayAllNotificationsBtn");
  if (!wrap || !btn || !dropdown) return;

  btn.addEventListener("click", () => {
    const isOpen = !dropdown.classList.contains("hidden");
    setNotificationsDropdownOpen(!isOpen);
  });
  markReadBtn?.addEventListener("click", markNotificationsRead);
  displayAllBtn?.addEventListener("click", openNotificationsModal);

  document.addEventListener("pointerdown", event => {
    if (!dropdown.classList.contains("hidden") && !wrap.contains(event.target)) {
      setNotificationsDropdownOpen(false);
    }
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !dropdown.classList.contains("hidden")) {
      setNotificationsDropdownOpen(false);
      btn.focus();
    }
  });
  renderNotificationControls();
}

async function refreshNotifications() {
  if (!byId("notificationsButton")) return;
  try {
    const response = await fetch("/api/dashboard/notifications", { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (response.status === 401) {
      window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`);
      return;
    }
    if (!response.ok) return;
    const payload = await response.json();
    const scope = (payload.gateway && (payload.gateway.branch_id || payload.gateway.status)) || "local";
    notificationScope = scope;
    const keys = notificationStorageKeys(scope);
    const prevMap = readStorageJson("sessionStorage", keys.prevState, null);
    const { nextMap, triggeredEvents } = detectNotificationTransitions(prevMap, payload.devices || [], payload.checked_at);
    writeStorageJson("sessionStorage", keys.prevState, nextMap);

    let localEvents = readStorageJson("localStorage", keys.feed, []);
    if (!Array.isArray(localEvents)) localEvents = [];
    if (triggeredEvents.length) {
      localEvents = [...triggeredEvents, ...localEvents].slice(0, 100);
      writeStorageJson("localStorage", keys.feed, localEvents);
      for (const evt of triggeredEvents) {
        pushToastNotification(evt);
      }
    }

    mergedNotifications = mergeNotificationEvents(payload.events || [], localEvents);
    renderNotificationControls();
  } catch {
    // Keep existing rendered notification state cleanly when transient poll fails
  }
}

let busy = false;
async function refresh() {
  if (busy) return;
  busy = true;
  const button = byId("refreshButton");
  button.disabled = true;
  const endpoint = page === "overview" ? "/api/dashboard/overview" :
    page === "machines" ? "/api/dashboard/machines" : "/api/dashboard/lpg-safety";
  try {
    const response = await fetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (response.status === 401) {
      window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`);
      return;
    }
    if (!response.ok) throw new Error("Local data unavailable");
    const snapshot = await response.json();
    renderGateway(snapshot);
    if (page === "overview") renderOverview(snapshot);
    if (page === "machines") renderMachines(snapshot);
    if (page === "safety") renderSafety(snapshot);
    if (page === "overview") await Promise.all([refreshHistory(), refreshOverviewAnalytics(false)]);
    await refreshNotifications();
    byId("pageNotice").classList.add("hidden");
  } catch {
    byId("pageNotice").textContent = "Local data could not be refreshed. Any values shown are from the last successful check.";
    byId("pageNotice").classList.remove("hidden");
    byId("checkedAt").textContent = "Local data refresh failed";
    const checkedAtDot = byId("checkedAtDot");
    if (checkedAtDot) checkedAtDot.className = "size-2 shrink-0 rounded-full bg-negative";
  } finally {
    busy = false;
    button.disabled = false;
  }
}

setupNotificationUi();

const menu = byId("menuToggle");
menu.addEventListener("click", () => {
  const nav = byId("sideNav");
  const open = nav.classList.toggle("hidden") === false;
  nav.classList.toggle("flex", open);
  menu.setAttribute("aria-expanded", String(open));
});
byId("refreshButton").addEventListener("click", () => {
  if (page === "overview") lastAnalyticsRefreshAt = 0;
  refresh();
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
window.addEventListener?.("focus", () => { if (!document.hidden && !paused) refresh(); });
refresh();
const pollIntervalMs = page === "machines" || page === "safety" ? 2000 : 4000;
setInterval(() => { if (!document.hidden && !paused) refresh(); }, pollIntervalMs);
if (page === "machines") {
  setInterval(() => { if (!document.hidden && !paused) tickMachineCountdowns(); }, 1000);
}

if (page === "overview") {
  if (typeof document.querySelectorAll === "function") {
    document.querySelectorAll("[data-analytics-period]").forEach(button => button.addEventListener("click", () => {
      const nextPeriod = button.dataset.analyticsPeriod;
      if (!nextPeriod || nextPeriod === overviewAnalyticsPeriod) return;
      overviewAnalyticsPeriod = nextPeriod;
      updateAnalyticsPeriodButtons(overviewAnalyticsPeriod);
      refreshOverviewAnalytics(true);
    }));
    document.querySelectorAll("[data-machine-metric]").forEach(button => button.addEventListener("click", () => {
      const nextMetric = button.dataset.machineMetric;
      if (!nextMetric || nextMetric === overviewMachineMetric) return;
      overviewMachineMetric = nextMetric;
      updateMachineMetricButtons(overviewMachineMetric);
      if (latestOverviewAnalytics) renderMachineMetricsChart(latestOverviewAnalytics);
    }));
  }
  byId("pauseButton").addEventListener("click", () => {
    paused = !paused;
    byId("pauseButton").setAttribute("aria-pressed", String(paused));
    byId("pauseButton").textContent = paused ? "Resume refresh" : "Pause refresh";
    if (!paused) refresh();
  });
  if (typeof document.querySelectorAll === "function") {
    document.querySelectorAll("[data-history-category]").forEach(button => button.addEventListener("click", () => {
      const nextCategory = button.dataset.historyCategory;
      if (!nextCategory || nextCategory === historyCategory || !historyViewState[nextCategory]) return;
      historyCategory = nextCategory;
      syncHistoryControls();
      refreshHistory();
    }));
    document.querySelectorAll("[data-history-filter]").forEach(button => button.addEventListener("click", () => {
      const nextDelivery = button.dataset.historyFilter;
      if (!nextDelivery) return;
      const viewState = historyViewState[historyCategory] || historyViewState.lpg;
      if (viewState.delivery === nextDelivery) return;
      viewState.delivery = nextDelivery;
      viewState.page = 1;
      syncHistoryControls();
      refreshHistory();
    }));
  }
  byId("historyPeriod")?.addEventListener("change", event => {
    const nextPeriod = event.target?.value || "all";
    const viewState = historyViewState[historyCategory] || historyViewState.lpg;
    if (viewState.period === nextPeriod) return;
    viewState.period = nextPeriod;
    viewState.page = 1;
    syncHistoryControls();
    refreshHistory();
  });
  byId("historyPrevPage")?.addEventListener("click", () => {
    const viewState = historyViewState[historyCategory] || historyViewState.lpg;
    if (viewState.page <= 1) return;
    viewState.page -= 1;
    refreshHistory();
  });
  byId("historyNextPage")?.addEventListener("click", () => {
    const viewState = historyViewState[historyCategory] || historyViewState.lpg;
    if (viewState.page >= historyPageMeta.total_pages) return;
    viewState.page += 1;
    refreshHistory();
  });
  syncHistoryControls();
}

if (page === "overview") {
  let setupCsrf = "";
  let setupAuthenticated = false;
  let setupPollTimer = null;

  const unlockWrap = byId("installerUnlockWrap");
  const logoutBtn = byId("installerLogoutBtn");
  const loginForm = byId("installerLoginForm");
  const loginError = byId("installerLoginError");
  const codeInput = byId("installerCodeInput");
  const submitLoginBtn = byId("submitInstallerLoginBtn");

  function setInstallerAuthUi(authenticated) {
    setupAuthenticated = authenticated;
    unlockWrap?.classList.toggle("hidden", authenticated);
    logoutBtn?.classList.toggle("hidden", !authenticated);
    logoutBtn?.classList.toggle("inline-flex", authenticated);
    if (!authenticated) {
      byId("setupContent")?.classList.add("hidden");
      if (setupPollTimer) {
        clearInterval(setupPollTimer);
        setupPollTimer = null;
      }
    }
  }

  function showLoginError(message) {
    if (!loginError) return;
    loginError.textContent = message;
    loginError.classList.remove("hidden");
  }

  function clearLoginError() {
    if (!loginError) return;
    loginError.textContent = "";
    loginError.classList.add("hidden");
  }

  async function updateSetup() {
    try {
      const response = await fetch("/api/setup/gateway", {
        cache: "no-store",
        headers: { Accept: "application/json", "X-Requested-With": "fetch" },
      });
      if (response.status === 401) {
        setInstallerAuthUi(false);
        return;
      }
      if (!response.ok) throw new Error("Setup unavailable");
      const result = await response.json();
      setupCsrf = result.csrf_token || "";
      setInstallerAuthUi(true);
      byId("setupContent")?.classList.remove("hidden");
      const statusText = result.status || "unknown";
      const setupStateEl = byId("setupState");
      if (setupStateEl) {
        if (statusText === "revoked" || statusText === "replaced") {
          setupStateEl.textContent = result.branch_id
            ? `Pairing status: ${statusText} (Branch ${result.branch_id}) — Local monitoring active. Enter a new pairing code below or reset gateway identity.`
            : `Pairing status: ${statusText} — Local monitoring active. Enter a new pairing code below or reset gateway identity.`;
        } else {
          setupStateEl.textContent = result.branch_id
            ? `Pairing status: ${statusText} (Branch ${result.branch_id})`
            : `Pairing status: ${statusText}`;
        }
      }
      byId("openResetGatewayBtn")?.classList.toggle("hidden", statusText === "unpaired");
      byId("pairingFormWrap")?.classList.toggle(
        "hidden",
        result.status === "active" || result.status === "awaiting_confirmation",
      );
      const fingerprint = byId("fingerprint");
      if (fingerprint) {
        fingerprint.classList.toggle("hidden", result.status !== "awaiting_confirmation");
        fingerprint.textContent = result.verification_fingerprint
          ? `Compare fingerprint: ${result.verification_fingerprint}`
          : "Awaiting owner confirmation";
      }
      if (!setupPollTimer) {
        setupPollTimer = setInterval(() => {
          if (!document.hidden && setupAuthenticated) updateSetup();
        }, 5000);
      }
      await refreshSetupDevices();
    } catch {
      if (setupAuthenticated) {
        byId("setupContent")?.classList.remove("hidden");
        const setupStateEl = byId("setupState");
        if (setupStateEl) setupStateEl.textContent = "Gateway setup status is unavailable";
      }
    }
  }

  // --- Local Pi-First Device Commissioning (Installer Code Protected) ---
  const commissionModal = byId("localCommissionModal");
  const commissionForm = byId("localCommissionForm");
  const commissionTitle = byId("localCommissionTitle");
  const commissionError = byId("localCommissionError");
  const commissionSourceEl = byId("localCommissionSourceId");
  const commissionLabelInput = byId("localCommissionLabel");
  const commissionTypeSelect = byId("localCommissionType");
  const commissionKindSelect = byId("localCommissionSourceKind");
  const commissionCapInput = byId("localCommissionCapacity");
  const commissionCapLabel = byId("localCommissionCapLabel");
  const commissionSubmitBtn = byId("submitLocalCommissionBtn");
  const setupDevicesList = byId("setupDevicesList");
  const setupRetiredWrap = byId("setupRetiredWrap");
  const setupRetiredList = byId("setupRetiredList");
  const toggleRetiredBtn = byId("toggleRetiredDevicesBtn");

  let showRetiredLocal = false;
  let commissionContext = null; // { mode: "approve" | "edit" | "recommission", candidateId?, sourceId }

  function showCommissionError(message) {
    if (!commissionError) return;
    commissionError.textContent = message;
    commissionError.classList.remove("hidden");
  }

  function clearCommissionError() {
    if (!commissionError) return;
    commissionError.textContent = "";
    commissionError.classList.add("hidden");
  }

  function syncCommissionCapacityLabel() {
    if (!commissionCapLabel || !commissionTypeSelect) return;
    commissionCapLabel.textContent = commissionTypeSelect.value === "lpg_edge_node"
      ? "Rated fuel capacity (kg)"
      : "Load capacity (kg)";
  }

  commissionTypeSelect?.addEventListener("change", () => {
    syncCommissionCapacityLabel();
    if (commissionContext?.mode === "approve" && commissionKindSelect) {
      commissionKindSelect.value = commissionTypeSelect.value === "lpg_edge_node" ? "physical" : "simulated";
    }
  });

  function requireInstallerUnlocked() {
    if (setupAuthenticated) return true;
    showLoginError("Unlock Gateway Setup with the Installer Code first to manage devices.");
    codeInput?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    codeInput?.focus?.();
    return false;
  }

  function openLocalCommissionModal({ mode, candidateId = null, sourceId, deviceType, sourceKind, label, capacityKg }) {
    if (!requireInstallerUnlocked() || !commissionModal) return;
    clearCommissionError();
    commissionContext = { mode, candidateId, sourceId };
    if (commissionTitle) {
      commissionTitle.textContent = mode === "edit"
        ? "Edit Local Device"
        : mode === "recommission"
          ? "Re-commission Device"
          : "Commission Local Device";
    }
    if (commissionSubmitBtn) {
      commissionSubmitBtn.textContent = mode === "edit"
        ? "Save Changes"
        : mode === "recommission"
          ? "Re-commission Device"
          : "Commission Device";
    }
    if (commissionSourceEl) commissionSourceEl.textContent = sourceId;
    if (commissionLabelInput) commissionLabelInput.value = label || sourceId;
    if (commissionTypeSelect) commissionTypeSelect.value = deviceType || "washer";
    if (commissionKindSelect) {
      commissionKindSelect.value = sourceKind || (deviceType === "lpg_edge_node" ? "physical" : "simulated");
    }
    if (commissionCapInput) {
      commissionCapInput.value = capacityKg !== null && capacityKg !== undefined ? String(capacityKg) : "";
    }
    syncCommissionCapacityLabel();
    if (!commissionModal.open) commissionModal.showModal?.();
  }

  byId("closeLocalCommissionBtn")?.addEventListener("click", () => commissionModal?.close?.());
  byId("cancelLocalCommissionBtn")?.addEventListener("click", () => commissionModal?.close?.());

  commissionForm?.addEventListener("submit", async event => {
    event.preventDefault();
    if (!commissionContext) return;
    clearCommissionError();
    const payload = {
      label: commissionLabelInput?.value.trim() || "",
      device_type: commissionTypeSelect?.value || "washer",
      source_kind: commissionKindSelect?.value || "simulated",
      capacity_kg: commissionCapInput?.value.trim() ? Number(commissionCapInput.value) : null,
    };
    if (commissionSubmitBtn) commissionSubmitBtn.disabled = true;
    try {
      const endpoint = commissionContext.mode === "approve"
        ? `/api/setup/discoveries/${encodeURIComponent(commissionContext.candidateId)}/approve`
        : commissionContext.mode === "edit"
          ? `/api/setup/devices/${encodeURIComponent(commissionContext.sourceId)}`
          : `/api/setup/devices/${encodeURIComponent(commissionContext.sourceId)}/recommission`;
      const method = commissionContext.mode === "edit" ? "PATCH" : "POST";
      const response = await fetch(endpoint, {
        method,
        headers: {
          "Content-Type": "application/json",
          "X-Setup-CSRF": setupCsrf,
          Accept: "application/json",
          "X-Requested-With": "fetch",
        },
        body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        showCommissionError(result.error || "Could not save device configuration.");
        return;
      }
      commissionModal?.close?.();
      await Promise.all([refreshSetupDevices(), refresh()]);
    } catch {
      showCommissionError("Could not reach the Pi dashboard server.");
    } finally {
      if (commissionSubmitBtn) commissionSubmitBtn.disabled = false;
    }
  });

  async function dismissLocalDiscovery(device) {
    if (!requireInstallerUnlocked() || !device?.candidate_id) return;
    try {
      const response = await fetch(`/api/setup/discoveries/${encodeURIComponent(device.candidate_id)}/dismiss`, {
        method: "POST",
        headers: {
          "X-Setup-CSRF": setupCsrf,
          Accept: "application/json",
          "X-Requested-With": "fetch",
        },
      });
      if (response.ok) {
        await Promise.all([refreshSetupDevices(), refresh()]);
      }
    } catch {
      // Next refresh keeps state accurate
    }
  }

  async function retirePreSyncLocalDevice(device) {
    if (!requireInstallerUnlocked() || !device?.source_id) return;
    try {
      const response = await fetch(`/api/setup/devices/${encodeURIComponent(device.source_id)}/retire`, {
        method: "POST",
        headers: {
          "X-Setup-CSRF": setupCsrf,
          Accept: "application/json",
          "X-Requested-With": "fetch",
        },
      });
      if (response.ok) {
        await Promise.all([refreshSetupDevices(), refresh()]);
      }
    } catch {
      // Next refresh keeps state accurate
    }
  }

  localCommissionHandlers.openApprove = device => {
    const suggestedType = device.suggested_type || "washer";
    const hintedKind = device.evidence_quality?.source_kind_hint
      || (suggestedType === "lpg_edge_node" ? "physical" : "simulated");
    openLocalCommissionModal({
      mode: "approve",
      candidateId: device.candidate_id,
      sourceId: device.source_id,
      deviceType: suggestedType,
      sourceKind: hintedKind,
      label: device.source_id,
      capacityKg: suggestedType === "lpg_edge_node" ? 14 : 10,
    });
  };
  localCommissionHandlers.dismiss = dismissLocalDiscovery;

  toggleRetiredBtn?.addEventListener("click", () => {
    showRetiredLocal = !showRetiredLocal;
    setupRetiredWrap?.classList.toggle("hidden", !showRetiredLocal);
    if (toggleRetiredBtn) {
      toggleRetiredBtn.textContent = showRetiredLocal
        ? "Hide retired / dismissed"
        : `Show retired / dismissed (${toggleRetiredBtn.dataset.count || 0})`;
    }
  });

  async function refreshSetupDevices() {
    if (!setupAuthenticated || !setupDevicesList) return;
    try {
      const response = await fetch("/api/setup/devices", {
        cache: "no-store",
        headers: { Accept: "application/json", "X-Requested-With": "fetch" },
      });
      if (!response.ok) return;
      const data = await response.json();
      if (data.csrf_token) setupCsrf = data.csrf_token;
      const devices = Array.isArray(data.devices) ? data.devices : [];
      const retired = Array.isArray(data.retired_or_dismissed) ? data.retired_or_dismissed : [];
      const isPaired = data.gateway_status === "active";

      setupDevicesList.replaceChildren();
      if (!devices.length) {
        setupDevicesList.append(text("p", "text-xs text-muted md:col-span-2", "No devices commissioned yet. Connect an ESP32 node or simulator over MQTT and approve it under Uncommissioned devices."));
      } else {
        for (const dev of devices) {
          const isSynced = dev.cloud_sync_state === "synced";
          const syncLabel = isSynced
            ? "Synced — managed in Web App"
            : isPaired
              ? "Pending cloud sync"
              : "Local only — awaiting cloud pairing";
          const card = text("article", "min-w-0 rounded-lg border border-rule bg-raised p-3.5 flex flex-col justify-between gap-3", "");
          const head = text("div", "min-w-0", "");
          head.append(
            text("h4", "break-words text-sm font-semibold text-ink", dev.label || dev.source_id),
            text("p", "mt-0.5 break-all font-mono text-xs text-muted", dev.source_id),
          );
          const meta = text("dl", "mt-2", "");
          meta.append(
            metadata("Type", (dev.device_type || "unknown").replaceAll("_", " ")),
            metadata("Sync", syncLabel),
          );
          head.append(meta);
          card.append(head);

          if (!isSynced) {
            const btns = text("div", "flex flex-col gap-2 border-t border-rule pt-2.5 sm:flex-row", "");
            const editBtn = text(
              "button",
              "inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-full border border-line bg-surface px-3.5 text-xs font-medium text-ink transition-colors hover:border-muted focus-visible:outline-2 focus-visible:outline-accent",
              "Edit",
            );
            editBtn.type = "button";
            editBtn.addEventListener("click", () => openLocalCommissionModal({
              mode: "edit",
              sourceId: dev.source_id,
              deviceType: dev.device_type,
              sourceKind: dev.source_kind,
              label: dev.label,
              capacityKg: dev.capacity_kg,
            }));
            const retireBtn = text(
              "button",
              "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full border border-negative/40 bg-negative/10 px-3.5 text-xs font-medium text-negative transition-colors hover:bg-negative/20 focus-visible:outline-2 focus-visible:outline-accent",
              "Remove",
            );
            retireBtn.type = "button";
            retireBtn.addEventListener("click", () => retirePreSyncLocalDevice(dev));
            btns.append(editBtn, retireBtn);
            card.append(btns);
          }
          setupDevicesList.append(card);
        }
      }

      if (toggleRetiredBtn && setupRetiredWrap && setupRetiredList) {
        toggleRetiredBtn.dataset.count = String(retired.length);
        toggleRetiredBtn.classList.toggle("hidden", retired.length === 0);
        toggleRetiredBtn.textContent = showRetiredLocal
          ? "Hide retired / dismissed"
          : `Show retired / dismissed (${retired.length})`;
        setupRetiredWrap.classList.toggle("hidden", !showRetiredLocal || retired.length === 0);
        setupRetiredList.replaceChildren();
        for (const item of retired) {
          const card = text("article", "min-w-0 rounded-lg border border-rule bg-surface p-3.5 flex flex-col justify-between gap-2.5", "");
          card.append(
            text("p", "break-all font-mono text-xs font-semibold text-ink", item.source_id),
            text("p", "text-xs text-muted capitalize", `${item.status} · ${(item.device_type || "device").replaceAll("_", " ")}`),
          );
          const recomBtn = text(
            "button",
            "inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-full border border-line bg-raised px-3.5 text-xs font-medium text-ink transition-colors hover:border-muted focus-visible:outline-2 focus-visible:outline-accent",
            "Re-commission",
          );
          recomBtn.type = "button";
          recomBtn.addEventListener("click", () => openLocalCommissionModal({
            mode: "recommission",
            sourceId: item.source_id,
            deviceType: item.device_type,
            sourceKind: item.source_kind,
            label: item.label || item.source_id,
            capacityKg: item.capacity_kg,
          }));
          card.append(recomBtn);
          setupRetiredList.append(card);
        }
      }
    } catch {
      // Keep previous list on transient error
    }
  }

  loginForm?.addEventListener("submit", async event => {
    event.preventDefault();
    clearLoginError();
    const code = codeInput?.value.trim() || "";
    if (!code) {
      showLoginError("Enter the installer code.");
      return;
    }
    if (submitLoginBtn) {
      submitLoginBtn.disabled = true;
      submitLoginBtn.textContent = "Unlocking…";
    }
    try {
      const response = await fetch("/api/setup/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Requested-With": "fetch",
        },
        body: JSON.stringify({ code }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        showLoginError(result.error || "Incorrect installer code.");
        if (codeInput) {
          codeInput.value = "";
          codeInput.focus();
        }
        return;
      }
      setupCsrf = result.csrf_token || "";
      if (codeInput) codeInput.value = "";
      setInstallerAuthUi(true);
      await updateSetup();
    } catch {
      showLoginError("Could not reach the Pi dashboard server. Try again.");
    } finally {
      if (submitLoginBtn) {
        submitLoginBtn.disabled = false;
        submitLoginBtn.textContent = "Unlock setup";
      }
    }
  });

  logoutBtn?.addEventListener("click", async () => {
    try {
      await fetch("/api/setup/logout", {
        method: "POST",
        headers: { Accept: "application/json", "X-Requested-With": "fetch" },
      });
    } finally {
      setupCsrf = "";
      clearLoginError();
      setInstallerAuthUi(false);
    }
  });

  const resetModal = byId("resetPasswordsModal");
  const openResetBtn = byId("openResetPasswordsBtn");
  const closeResetBtn = byId("closeResetPasswordsBtn");
  const cancelResetBtn = byId("cancelResetPasswordsBtn");
  const resetForm = byId("resetPasswordsForm");
  const resetTarget = byId("resetTargetSelect");
  const resetStaffUserWrap = byId("resetStaffUserWrap");
  const resetStaffUserInput = byId("resetStaffUser");
  const resetCurrentWrap = byId("resetCurrentPassWrap");
  const resetCurrentInput = byId("resetCurrentPass");
  const resetNewPassLabel = byId("resetNewPassLabel");
  const resetNewInput = byId("resetNewPass");
  const resetNoticeWrap = byId("resetNoticeWrap");
  const resetNotice = byId("resetPasswordNotice");
  const copyResetCredsBtn = byId("copyResetCredsBtn");
  const submitResetBtn = byId("submitResetPasswordsBtn");
  const genResetBtn = byId("genResetPassBtn");
  let lastSavedCredentialText = "";

  function generateStaffPassword(len = 14) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
    const arr = new Uint8Array(len);
    crypto.getRandomValues(arr);
    return Array.from(arr, b => chars[b % chars.length]).join("");
  }

  function generateInstallerCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const arr = new Uint8Array(12);
    crypto.getRandomValues(arr);
    const raw = Array.from(arr, b => chars[b % chars.length]).join("");
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
  }

  function showResetNotice(msg, isError, copyText = "") {
    if (!resetNotice || !resetNoticeWrap) return;
    resetNoticeWrap.classList.remove("hidden");
    resetNotice.textContent = msg;
    resetNotice.className = isError
      ? "rounded-lg border border-negative/40 bg-negative/10 px-3 py-2.5 text-sm font-medium text-negative"
      : "rounded-lg border border-positive/40 bg-positive/10 px-3 py-2.5 text-sm font-medium text-positive";
    lastSavedCredentialText = isError ? "" : copyText;
    if (copyResetCredsBtn) {
      copyResetCredsBtn.textContent = "Copy updated credential";
      copyResetCredsBtn.classList.toggle("hidden", !lastSavedCredentialText);
      copyResetCredsBtn.classList.toggle("inline-flex", Boolean(lastSavedCredentialText));
    }
  }

  function syncResetTargetUi() {
    const isInstaller = resetTarget?.value === "installer";
    resetStaffUserWrap?.classList.toggle("hidden", isInstaller);
    resetCurrentWrap?.classList.toggle("hidden", !isInstaller);
    if (resetCurrentInput) resetCurrentInput.required = Boolean(isInstaller);
    if (resetNewPassLabel) {
      resetNewPassLabel.textContent = isInstaller
        ? "New installer code (min 8 chars)"
        : "New staff password (min 8 chars)";
    }
    if (genResetBtn) {
      genResetBtn.textContent = isInstaller ? "Generate code" : "Generate password";
    }
  }

  resetTarget?.addEventListener("change", syncResetTargetUi);
  genResetBtn?.addEventListener("click", () => {
    if (resetNewInput) {
      resetNewInput.value = resetTarget?.value === "installer"
        ? generateInstallerCode()
        : generateStaffPassword();
    }
  });

  copyResetCredsBtn?.addEventListener("click", async () => {
    if (!lastSavedCredentialText || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(lastSavedCredentialText);
      copyResetCredsBtn.textContent = "Copied!";
    } catch {}
  });

  openResetBtn?.addEventListener("click", () => {
    resetNoticeWrap?.classList.add("hidden");
    copyResetCredsBtn?.classList.add("hidden");
    lastSavedCredentialText = "";
    if (resetStaffUserInput) resetStaffUserInput.value = "";
    if (resetCurrentInput) resetCurrentInput.value = "";
    if (resetNewInput) resetNewInput.value = "";
    syncResetTargetUi();
    if (resetModal && !resetModal.open) resetModal.showModal();
  });

  const closeResetModal = () => { if (resetModal?.open) resetModal.close(); };
  closeResetBtn?.addEventListener("click", closeResetModal);
  cancelResetBtn?.addEventListener("click", closeResetModal);
  resetModal?.addEventListener("click", event => {
    if (event.target === resetModal) closeResetModal();
  });

  resetForm?.addEventListener("submit", async event => {
    event.preventDefault();
    const target = resetTarget?.value || "staff";
    const newSecret = resetNewInput?.value || "";
    const newUsername = resetStaffUserInput?.value.trim() || "";
    if (submitResetBtn) {
      submitResetBtn.disabled = true;
      submitResetBtn.textContent = "Saving…";
    }
    try {
      const response = await fetch("/api/setup/reset-passwords", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Requested-With": "fetch",
          "X-Setup-CSRF": setupCsrf,
        },
        body: JSON.stringify({
          target,
          new_username: target === "staff" ? newUsername : "",
          current_code: target === "installer" ? (resetCurrentInput?.value || "") : "",
          new_password: newSecret,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        showResetNotice(result.error || "Unable to update credential.", true);
        return;
      }
      if (result.csrf_token) setupCsrf = result.csrf_token;
      const copyText = target === "installer"
        ? `Installer Code: ${newSecret.trim()}`
        : `Staff Username: ${result.staff_username || newUsername || "staff"}\nStaff Password: ${newSecret}`;
      if (resetStaffUserInput) resetStaffUserInput.value = "";
      if (resetCurrentInput) resetCurrentInput.value = "";
      if (resetNewInput) resetNewInput.value = "";
      showResetNotice(result.message || "Credential updated.", false, copyText);
    } catch {
      showResetNotice("Could not reach the Pi dashboard server.", true);
    } finally {
      if (submitResetBtn) {
        submitResetBtn.disabled = false;
        submitResetBtn.textContent = "Save";
      }
    }
  });

  byId("pairingForm")?.addEventListener("submit", async event => {
    event.preventDefault();
    const code = byId("pairingCode").value.trim();
    const notice = byId("pairingNotice");
    notice.textContent = "Submitting pairing code";
    try {
      const response = await fetch("/api/setup/pair", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Requested-With": "fetch",
          "X-Setup-CSRF": setupCsrf,
        },
        body: JSON.stringify({ code }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Pairing failed");
      byId("pairingCode").value = "";
      notice.textContent = "Code redeemed. Compare the fingerprint with the owner.";
      updateSetup();
    } catch (error) {
      notice.textContent = error instanceof Error ? error.message : "Pairing failed";
    }
  });

  const resetGatewayModal = byId("resetGatewayModal");
  const resetGatewayForm = byId("resetGatewayForm");
  const resetGatewayNotice = byId("resetGatewayNotice");
  const resetGatewayClear = byId("resetGatewayClearDevices");
  const submitResetGatewayBtn = byId("submitResetGatewayBtn");
  const openResetGatewayBtn = byId("openResetGatewayBtn");
  const closeResetGatewayBtn = byId("closeResetGatewayBtn");
  const cancelResetGatewayBtn = byId("cancelResetGatewayBtn");
  let resetGatewayRequiresForce = false;

  function showResetGatewayNotice(msg, isError) {
    if (!resetGatewayNotice) return;
    resetGatewayNotice.textContent = msg;
    resetGatewayNotice.className = isError
      ? "rounded-lg border border-negative/40 bg-negative/10 px-3.5 py-2.5 text-sm font-medium text-negative"
      : "rounded-lg border border-positive/40 bg-positive/10 px-3.5 py-2.5 text-sm font-medium text-positive";
    resetGatewayNotice.classList.remove("hidden");
  }

  openResetGatewayBtn?.addEventListener("click", () => {
    resetGatewayRequiresForce = false;
    resetGatewayNotice?.classList.add("hidden");
    if (resetGatewayClear) resetGatewayClear.checked = false;
    if (submitResetGatewayBtn) {
      submitResetGatewayBtn.disabled = false;
      submitResetGatewayBtn.textContent = "Reset Gateway";
    }
    if (resetGatewayModal && !resetGatewayModal.open) resetGatewayModal.showModal();
  });

  const closeResetGateway = () => {
    resetGatewayRequiresForce = false;
    if (resetGatewayModal?.open) resetGatewayModal.close();
  };
  closeResetGatewayBtn?.addEventListener("click", closeResetGateway);
  cancelResetGatewayBtn?.addEventListener("click", closeResetGateway);
  resetGatewayModal?.addEventListener("click", event => {
    if (event.target === resetGatewayModal) closeResetGateway();
  });

  resetGatewayForm?.addEventListener("submit", async event => {
    event.preventDefault();
    if (!requireInstallerUnlocked()) return;
    const clearDevices = Boolean(resetGatewayClear?.checked);
    if (submitResetGatewayBtn) {
      submitResetGatewayBtn.disabled = true;
      submitResetGatewayBtn.textContent = "Resetting…";
    }
    try {
      const response = await fetch("/api/setup/reset-gateway", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Requested-With": "fetch",
          "X-Setup-CSRF": setupCsrf,
        },
        body: JSON.stringify({
          clear_devices: clearDevices,
          force: resetGatewayRequiresForce,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409 && result.requires_force) {
          resetGatewayRequiresForce = true;
          showResetGatewayNotice(result.error || "Gateway is still active in cloud.", true);
          if (submitResetGatewayBtn) {
            submitResetGatewayBtn.disabled = false;
            submitResetGatewayBtn.textContent = "Force Local Unpair";
          }
          return;
        }
        showResetGatewayNotice(result.error || "Could not reset gateway identity.", true);
        if (submitResetGatewayBtn) {
          submitResetGatewayBtn.disabled = false;
          submitResetGatewayBtn.textContent = resetGatewayRequiresForce ? "Force Local Unpair" : "Reset Gateway";
        }
        return;
      }
      resetGatewayRequiresForce = false;
      closeResetGateway();
      const pairingNotice = byId("pairingNotice");
      if (pairingNotice) pairingNotice.textContent = result.message || "Gateway identity reset.";
      await updateSetup();
    } catch {
      showResetGatewayNotice("Could not reach the Pi dashboard server.", true);
      if (submitResetGatewayBtn) {
        submitResetGatewayBtn.disabled = false;
        submitResetGatewayBtn.textContent = resetGatewayRequiresForce ? "Force Local Unpair" : "Reset Gateway";
      }
    }
  });

  if (typeof document.querySelectorAll === "function") {
    document.querySelectorAll("[data-password-toggle]").forEach(toggleBtn => {
      toggleBtn.addEventListener("click", () => {
        const input = byId(toggleBtn.dataset.passwordToggle);
        if (!input) return;
        const show = input.type === "password";
        input.type = show ? "text" : "password";
        toggleBtn.setAttribute("aria-pressed", String(show));
        toggleBtn.setAttribute("aria-label", show ? "Hide password" : "Show password");
        toggleBtn.querySelector("[data-eye-open]")?.classList.toggle("hidden", show);
        toggleBtn.querySelector("[data-eye-closed]")?.classList.toggle("hidden", !show);
      });
    });
  }

  if (byId("setupContent")) {
    updateSetup();
  }
}

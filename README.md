<div align="center">
  <img src="frontend-web/public/branding/spinsense.svg" alt="SpinSense Logo" width="72" height="72" />
  <h1>SpinSense</h1>
  <p><strong>IoT-Enabled Smart Laundry Management &amp; LPG Safety Platform</strong></p>
  <p>
    Multi-tenant, organization-isolated IoT laundry platform built around <strong>end-to-end incident response</strong> and <strong>LPG fuel &amp; safety continuity</strong>, with multi-branch fleet management and anonymous public customer availability.
  </p>
  <p>
    <img src="https://img.shields.io/badge/Next.js-16.4.6-000000?style=for-the-badge&amp;logo=nextdotjs&amp;logoColor=white" alt="Next.js 16.4.6" />
    <img src="https://img.shields.io/badge/React-19.2.8-20232A?style=for-the-badge&amp;logo=react&amp;logoColor=61DAFB" alt="React 19.2.8" />
    <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&amp;logo=typescript&amp;logoColor=white" alt="TypeScript 5" />
    <img src="https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&amp;logo=tailwindcss&amp;logoColor=white" alt="Tailwind CSS v4" />
    <img src="https://img.shields.io/badge/Chart.js-4.6-FF6384?style=for-the-badge&amp;logo=chartdotjs&amp;logoColor=white" alt="Chart.js 4.6" />
    <img src="https://img.shields.io/badge/Leaflet-1.9-199900?style=for-the-badge&amp;logo=leaflet&amp;logoColor=white" alt="Leaflet 1.9" />
  </p>
  <p>
    <img src="https://img.shields.io/badge/FastAPI-0.162-009688?style=for-the-badge&amp;logo=fastapi&amp;logoColor=white" alt="FastAPI" />
    <img src="https://img.shields.io/badge/Python-3.11+-3776AB?style=for-the-badge&amp;logo=python&amp;logoColor=white" alt="Python 3.11+" />
    <img src="https://img.shields.io/badge/Pydantic-v2-E92063?style=for-the-badge&amp;logo=pydantic&amp;logoColor=white" alt="Pydantic v2" />
    <img src="https://img.shields.io/badge/Supabase-Auth_%26_Storage-3ECF8E?style=for-the-badge&amp;logo=supabase&amp;logoColor=white" alt="Supabase" />
    <img src="https://img.shields.io/badge/PostgreSQL-RLS-4169E1?style=for-the-badge&amp;logo=postgresql&amp;logoColor=white" alt="PostgreSQL" />
    <img src="https://img.shields.io/badge/Groq-GPT_OSS_20B_LLM-F55036?style=for-the-badge" alt="Groq GPT OSS 20B LLM" />
  </p>
  <p>
    <img src="https://img.shields.io/badge/Flutter-3.41.9-02569B?style=for-the-badge&amp;logo=flutter&amp;logoColor=white" alt="Flutter 3.41.9" />
    <img src="https://img.shields.io/badge/Dart-3.11-0175C2?style=for-the-badge&amp;logo=dart&amp;logoColor=white" alt="Dart" />
    <img src="https://img.shields.io/badge/Raspberry_Pi_5-Edge_Gateway-A22846?style=for-the-badge&amp;logo=raspberrypi&amp;logoColor=white" alt="Raspberry Pi 5" />
    <img src="https://img.shields.io/badge/Mosquitto-MQTT_ACLs-3C5280?style=for-the-badge&amp;logo=eclipsemosquitto&amp;logoColor=white" alt="Mosquitto MQTT" />
    <img src="https://img.shields.io/badge/MariaDB-11.x-003545?style=for-the-badge&amp;logo=mariadb&amp;logoColor=white" alt="MariaDB" />
    <img src="https://img.shields.io/badge/Flask-Waitress-000000?style=for-the-badge&amp;logo=flask&amp;logoColor=white" alt="Flask &amp; Waitress" />
    <img src="https://img.shields.io/badge/ESP32-PlatformIO-E7352C?style=for-the-badge&amp;logo=espressif&amp;logoColor=white" alt="ESP32 PlatformIO" />
  </p>
  <p>
    <img src="https://img.shields.io/badge/Vercel-Web_%26_PWA-000000?style=for-the-badge&amp;logo=vercel&amp;logoColor=white" alt="Vercel" />
    <img src="https://img.shields.io/badge/Render-FastAPI_Cloud-46E3B7?style=for-the-badge&amp;logo=render&amp;logoColor=black" alt="Render" />
    <img src="https://img.shields.io/badge/Pytest-Backend_%26_Edge-0A9EDC?style=for-the-badge&amp;logo=pytest&amp;logoColor=white" alt="Pytest" />
    <img src="https://img.shields.io/badge/Vitest-Web_Unit-6E9F18?style=for-the-badge&amp;logo=vitest&amp;logoColor=white" alt="Vitest" />
    <img src="https://img.shields.io/badge/Playwright-E2E-2EAD33?style=for-the-badge&amp;logo=playwright&amp;logoColor=white" alt="Playwright" />
  </p>
</div>

> **Source-of-truth documents:**
> - Product requirements, module IDs, and evaluation criteria: [docs/PRD.md](docs/PRD.md)
> - UI design tokens and mobile-first styling contract: [docs/DESIGN.md](docs/DESIGN.md)
> - Gateway pairing and device discovery blueprint: [docs/GATEWAY_DEVICE_ONBOARDING_PLAN.md](docs/GATEWAY_DEVICE_ONBOARDING_PLAN.md)
> - Customer mobile app blueprint: [docs/CUSTOMER_APP_PLAN.md](docs/CUSTOMER_APP_PLAN.md)
> - Pi 5 live rollout runbook: [pi5/DEPLOYMENT.md](pi5/DEPLOYMENT.md)
> - Architecture Decision Records (ADRs): [docs/decisions/](docs/decisions/001-edge-first-mariadb-and-idempotent-sync.md)

---

## Table of Contents

1. [Problem Statement & User Roles](#1-problem-statement--user-roles)
2. [System Architecture](#2-system-architecture)
3. [Business End-to-End Setup & Onboarding Workflow](#3-business-end-to-end-setup--onboarding-workflow)
4. [Technical End-to-End Setup & Onboarding Workflow](#4-technical-end-to-end-setup--onboarding-workflow)
5. [Repository Structure](#5-repository-structure)
6. [Embedded Hardware & Firmware (`firmware/`)](#6-embedded-hardware--firmware-firmware)
7. [Edge Gateway Layer (`pi5/`)](#7-edge-gateway-layer-pi5)
8. [Cloud Backend & Database (`backend/`)](#8-cloud-backend--database-backend)
9. [Operator Web App & PWA (`frontend-web/`)](#9-operator-web-app--pwa-frontend-web)
10. [Customer Mobile App (`mobile-app/`)](#10-customer-mobile-app-mobile-app)
11. [Architecture Decision Records (ADRs)](#11-architecture-decision-records-adrs)
12. [Local Setup & Development Commands](#12-local-setup--development-commands)
13. [Deployment & Configuration Reference](#13-deployment--configuration-reference)
14. [Verification, Testing & Evaluation Protocol](#14-verification-testing--evaluation-protocol)

---

## 1. Problem Statement & User Roles

**Problem statement:** *How might we help operators keep a laundromat running, respond to developing problems, and give customers trustworthy availability information across web and mobile?*

SpinSense addresses this through an explicit physical-to-cloud evidence pipeline: raw sensor samples become validated local observations, hysteresis-filtered edge conditions, durable incidents, scoped operator notifications, specialist maintenance actions, and verified resolutions—while continuing local monitoring during WAN outages.

### User Personas & Client Strategy

| Role | Client | Access Scope & Responsibilities |
|---|---|---|
| **Owner** | Next.js Web / PWA | Creates organization, uploads public logo, approves/rejects staff join requests, assigns roles/branches, creates/edits/publishes branches, pairs gateways & manages synced branch devices, views all-branch analytics & estimated revenue, generates executive Landscape A4 reports (with deterministic health score & `Standard` / opt-in `AI Summary` toggle), triages customer reports & incidents. |
| **Branch Manager** | Next.js Web / PWA | Operates assigned branches: overview, machine & LPG controls, customer-report triage, incident resolution, assigned-branch analytics, and **view-only** branch personnel. Cannot manage organization settings, staffing, or hardware pairing. |
| **Machine Maintenance** | Next.js Web / PWA | Inspects and services `washer`, `dryer`, and `washer_dryer` units in assigned branches; runs test cycle controls (`start`/`pause`/`resume`/`stop` with safety confirmation); views restricted machine-context customer reports (reporter contact redacted); logs manual repairs (`Complete Service & Return Online` auto-resolves active machine breakdown incidents). No financial/pricing writes or LPG access. |
| **LPG Maintenance** | Next.js Web / PWA | Inspects and services LPG cylinders & safety nodes in assigned branches (`Gas Calibration`, `Set Tare Weight`, `Swap Tank`, general maintenance pause/resume, manual service logs, and clearance-gated LPG incident resolution). No financial views, machine controls, or customer reports access (`403`). |
| **Customer** | Flutter App (Android) | Anonymous cross-organization branch discovery (map & list, search, filters, on-demand Near Me, regular open-now status, 90-day relative peak demand hours, branch gallery), freshness-gated machine availability & countdowns, and idempotent problem reporting. |

---

## 2. System Architecture

SpinSense uses an **edge-first, outbound-HTTPS** architecture across four tiers so branch operations never rely on inbound internet ports or a cloud MQTT broker.

```mermaid
flowchart LR
    subgraph Hardware["Branch Hardware (ESP32)"]
        LPG["ESP32 LPG Node\n(HX711 + MQ-6 + DHT22 + OLED)"]
        TERM["ESP32 Machine Terminal\n(ST7789V TFT + 3 Buttons + LittleFS)"]
    end

    subgraph Edge["Raspberry Pi 5 Gateway (10.42.0.1/24 AP + WAN Uplink)"]
        MQTT["Mosquitto Broker\n(Authenticated + Topic ACLs)"]
        ING["ingestion_worker.py\n+ lpg_interpreter.py"]
        MDB[("MariaDB\n(edge_iot InnoDB)")]
        SYNC["sync_worker.py\n(Batch Sync & Command Poll)"]
        DISP["machine_dispatcher.py\n+ demo_terminal_bridge.py"]
        PIDASH["Local Flask/Waitress UI\n(:5000 / Tailscale HTTPS,\nRead-Only Monitor & Commissioning)"]
    end

    subgraph Cloud["Cloud Backend (FastAPI on Render + Supabase)"]
        API["FastAPI Business API\n(17 Domain Routers)"]
        AUTH["Supabase Auth\n(Identity & Email Confirmation)"]
        PG[("Supabase PostgreSQL\n(Migrations 001–027 + RLS)")]
        STORE["Supabase Storage\n(organization-logos, branch-images)"]
        LLM["Open-Source LLM API\n(Optional Groq / OpenRouter / Ollama)"]
        PDF["GitHub Actions Chromium\n(Scheduled A4 PDF Email Reports)"]
    end

    subgraph Clients["User Clients"]
        WEB["Next.js 16 Operator Web & PWA\n(Vercel + VAPID Push + Public Demo QR)"]
        MOB["Flutter Customer App\n(Android / Web)"]
    end

    LPG -- "MQTT QoS 0/1\n(telemetry / mode)" --> MQTT
    TERM -- "MQTT QoS 1\n(presence, cycles, results, checkout)" --> MQTT
    MQTT <--> ING
    MQTT <--> DISP
    ING --> MDB
    DISP <--> MDB
    PIDASH <--> MDB
    MDB <--> SYNC
    SYNC -- "Outbound HTTPS\n(/edge/* Bearer Token)" --> API
    API <--> PG
    API <--> AUTH
    API <--> STORE
    API -. "Aggregate Facts\n(Zero PII)" .-> LLM
    WEB <-- "SSR Auth + REST\n(Verified JWT)" --> API
    WEB <-- "Supabase Auth SDK" --> AUTH
    API -- "VAPID Web Push" --> WEB
    API -- "Due Schedule / Dispatch" --> PDF
    MOB -- "Anonymous REST\n(/public/*)" --> API
```

### Key Architectural Data Flows

1. **Telemetry Ingestion, Pre-Pairing Isolation & Durable Sync:**
   `ESP32 → Mosquitto (branch AP 10.42.0.1:1883) → ingestion_worker.py → lpg_interpreter.py → MariaDB (is_synced = -2 local-only while unpaired or revoked; is_synced = 0 once active) → sync_worker.py (POST /edge/devices/sync for locally commissioned fleet + 50-record POST /edge/sync HTTPS batch) → Supabase PostgreSQL → explicit accepted_ids → MariaDB (is_synced = 1)`
2. **Cloud-to-Edge Command Path:**
   `Operator Web/PWA → FastAPI (HTTP 202, command_id + TTL) → Supabase PostgreSQL → sync_worker.py poll (/edge/machine-commands | /edge/lpg-commands) → MariaDB → machine_dispatcher.py → local MQTT commands → ESP32/Simulator ACK → command-results → MariaDB → FastAPI (/edge/*-command-results) → Operator UI`
3. **Edge Incident, Persistent Read-State Notifications & Clearance-Gated Resolution:**
   `lpg_interpreter.py / machine ingestion → edge_condition_states + edge_incident_outbox → POST /edge/incidents → public.incidents & incident_events (critical gas PPM / machine faults only; scale faults & customer reports dispatch alerts without opening incidents) → notification inbox (per-user read states in user_notification_states) + category-filtered VAPID Web Push → Technician Service / Clearance-Gated Resolution`
4. **Public Internet & Pi-LAN Demo QR Checkout Path:**
   `Customer presses ESP32 Select → demo_terminal_bridge.py → paired gateway creates cloud session via POST /edge/demo-checkouts (returns Vercel /demo/checkout/{token} QR URL; falls back to Pi LAN 10.42.0.1:5000/demo/... when unpaired or revoked) → Phone completes demo payment → POST /public/demo-checkouts/{token}/confirm queues START command → sync_worker.py + machine_dispatcher.py → ESP32 countdown & "Wash complete!"`
5. **Gateway Revocation, Re-Pairing & Branch Data Conservation:**
   `Owner revokes gateway on Web (ConfirmDialog modal) → FastAPI marks gateway 'revoked', cancels pending commands & active LPG maintenance sessions, retires bound cloud devices (keeping ALL prior branch cycles, LPG telemetry, analytics & logs conserved until branch deletion) → Pi detects 403 immediately and stays running locally → Installer resets or pairs Branch B code on Pi /setup (atomic MariaDB commit before credential swap rotates gateway_id & isolates prior Branch A rows) → Branch B confirms SPIN-XXXX fingerprint & receives local fleet cleanly`
6. **Scheduled & On-Demand Executive PDF Email Reports:**
   `Owner configures 7/14/30-day cadence (or triggers "Send report PDF now") in BranchReportModal → FastAPI stores schedule / triggers .github/workflows/scheduled-reports.yml → headless Chromium prints Dark/Light A4 Landscape /reports/print sheet → FastAPI attaches PDF to SpinSense-themed Brevo/Resend/SMTP email`

---

## 3. Business End-to-End Setup & Onboarding Workflow

For laundromat owners, managers, and business stakeholders setting up a new shop on SpinSense, getting from unboxing to live customer visibility takes **five straightforward steps**:

```mermaid
flowchart LR
    B1["1. Power On Shop Hardware<br/>Gateway + Machines + LPG Scale"] --> B2["2. Set Shop Login &amp; Commission<br/>Staff Login, Installer Code &amp; Units"]
    B2 --> B3["3. Register Business Online<br/>Company, Logo &amp; Branch"]
    B3 --> B4["4. Pair Shop with Key<br/>Verify Match &amp; Auto-Sync Fleet"]
    B4 --> B5["5. Onboard Team &amp; Go Live<br/>Assign Staff &amp; Publish Branch"]
```

### How It Works in Practice

1. **Power On the Shop Hardware:** Plug in the SpinSense gateway box at your outlet alongside your machine terminals and LPG cylinder scale. Even before connecting to your cloud account, the shop hardware immediately starts monitoring machines, gas safety, and cylinder levels locally.
2. **Set Your Shop Login & Commission Units Locally:** Connect a phone or laptop to the shop gateway's Wi-Fi and open its local dashboard once to create your **Branch Staff** login and save the generated **Installer Code**. Unlock **Gateway setup** with the Installer Code to approve each detected washer, dryer, and LPG scale directly on the Pi and confirm live readings locally (pre-pairing bench tests stay local and never pollute future branch history).
3. **Register Your Business Online:** Open the SpinSense Web Portal, sign up as an **Owner**, confirm your email, enter your business name and logo, and create your first branch with its address, contact details, and opening hours.
4. **Pair Your Shop via One-Time Key:** Generate a one-time pairing code inside your branch's **Hardware Setup** page, unlock **Gateway setup** on the Pi using the **Installer Code**, claim the code, and confirm the matching verification fingerprint on the web dashboard. Your locally commissioned machines and LPG sensors sync automatically into **Hardware Setup**, **Machines**, and **LPG** within seconds, and all ongoing edits, maintenance, and controls live in the Web App.
5. **Onboard Your Team & Publish to Customers:** Review and approve join requests from your **Branch Managers**, **Machine Technicians**, and **LPG Technicians**, assign each person to their branches, and toggle **Publish** on the branch so customers can immediately find live machine availability and opening hours in the SpinSense mobile app.

---

## 4. Technical End-to-End Setup & Onboarding Workflow

For engineers and installers deploying a SpinSense branch stack end-to-end—spanning ESP32 firmware, Pi 5 networking/ACLs, local auth & device commissioning, cloud onboarding, and pairing-key exchange:

```mermaid
flowchart LR
    subgraph T1["1. Edge Connectivity"]
        E1["Pi 5 AP + Mosquitto ACLs<br/>(provision_mqtt_device.py)"] --> E2["ESP32 Nodes<br/>(local/devices/{id}/...)"]
    end
    subgraph T2["2. Pi Local Commissioning"]
        P1["/setup: Staff + Installer Code<br/>(local_auth.json)"] --> P2["Unlock Setup → Commission<br/>(local-only bench isolation)"]
    end
    subgraph T3["3. Cloud Onboarding"]
        W1["/register/owner<br/>+ /auth/confirm"] --> W2["Org + /branches/new<br/>(Leaflet / Photon)"]
    end
    subgraph T4["4. Pairing &amp; Fleet Sync"]
        K1["Web Pairing Code →<br/>Pi Installer Code Claim"] --> K2["Fingerprint Confirm →<br/>Auto POST /edge/devices/sync"]
    end

    E2 --> P1
    P2 --> W1
    W2 --> K1
```

### Step-by-Step Technical Walkthrough

1. **Pi 5 & Edge Hardware Connectivity:**
   - Provision the Raspberry Pi 5 with its isolated branch Wi-Fi AP (`10.42.0.1/24` on `wlan0`), upstream internet (`wlan1`), MariaDB (`edge_iot` with `pi5/migrations/001`–`015`), Mosquitto bound to `10.42.0.1:1883` using `/etc/mosquitto/spinsense.acl` (`%u` pattern rules), and the systemd worker services (`ingestion_worker`, `sync_worker`, `machine_dispatcher`, `demo_terminal_bridge`, `dashboard`).
   - Run `sudo python3 /home/aliff850/edge_gateway/scripts/provision_mqtt_device.py <source_id>` on the Pi to create each per-device Mosquitto account (matching the `%u` ACL patterns without mutating `spinsense.acl`).
   - Copy `device_config.example.h` → `device_config.h` (`firmware/esp32-lpg-monitor/`) and `terminal_config.example.h` → `terminal_config.h` (`firmware/esp32-machine-terminal/`, setting `TERMINAL_SOURCE_ID` to match its MQTT username), point to `10.42.0.1:1883`, and flash via PlatformIO.
   - Once powered on, each ESP32 connects to the Pi 5 AP and publishes `/telemetry` and `/presence` to branch-agnostic `local/devices/{device_id}/...` topics. `ingestion_worker.py` validates messages and stages uncommissioned nodes locally in MariaDB `device_discoveries`.
2. **Local Pi 5 Auth & Device Commissioning (`/setup`, `/login`, & `/`):**
   - Join the Pi 5 Wi-Fi AP and navigate to `http://10.42.0.1:5000`.
   - On first boot, the Pi redirects to `/setup` (**First-Time Gateway Setup**), where you create a **Local Staff Account** and receive a generated **Installer Code** (stored hashed in mode-`0600` `local_auth.json`, rotatable anytime via `pi5/scripts/configure_staff.py` with live mtime reload). Staff passwords can also be reset directly on `/login` using the Installer Code.
   - Sign in at `/login` with the **Local Staff Account**, scroll to **Gateway setup**, unlock setup with the **Installer Code**, and **Approve & Commission** each discovered ESP32 / simulated unit locally (`device_registry` with `approval_origin='local_pi'`, `cloud_sync_state='pending_sync'`). Verify live telemetry on `/`, `/machines`, and `/lpg-safety`. All telemetry, cycles, and faults recorded before cloud pairing are marked strictly local-only (`is_synced = -2`, `cloud_eligible = 0`) so bench testing never injects fake revenue or stale alerts into a future branch.
3. **Web Dashboard Registration & Branch Creation:**
   - Open the SpinSense Operator Web App and register an Owner account at `/register/owner`, then verify your email via `/auth/confirm`.
   - Complete organization onboarding (name and optional public logo) and create your branch at `/branches/new` using the Leaflet + Photon address picker, timezone, and weekly operating hours.
4. **Pairing Gateway & Automatic Fleet Sync:**
   - In the web dashboard, open `/branches/[branchId]/hardware-setup` and generate a **one-time pairing code**.
   - On the Pi 5 local dashboard (`http://10.42.0.1:5000`), unlock **Gateway setup** with the **Installer Code**, paste the **One-time pairing code**, and click **Claim code**.
   - Return to `/branches/[branchId]/hardware-setup` on the web dashboard, verify that the displayed `SPIN-XXXX` gateway fingerprint matches the Pi 5, and click **Confirm**. The Pi stores its branch-bound 256-bit bearer credential (`/var/lib/spinsense/gateway.json`), and `sync_worker.py` automatically pushes all locally commissioned devices via `POST /edge/devices/sync` (INSERT-only non-clobbering, safely handling gateway replacements without breaking composite foreign keys).
   - Synced devices appear immediately under **Commissioned Devices** (`CommissionedDevicesCard`) on Web `/hardware-setup`, `/machines`, and `/lpg`. Once synced, the Web App is the sole write authority for device labels, capacity, photos, maintenance states, and retirement (flowing down via `GET /edge/config`); configure programs or LPG tare/baseline in the Web App and publish the branch under `details` when ready for customers.

---

## 5. Repository Structure

| Path | Role & Contents |
|---|---|
| `backend/` | FastAPI application (`main.py`), 17 domain routers + 6 shared helper modules (23 runtime Python files total, including `demo_checkouts.py`, `branch_reports.py`, `maintenance_schedules.py`, `customer_notifications.py`), `pyproject.toml`, `requirements*.txt`, PostgreSQL migrations (`migrations/001`–`027`, 29 SQL files), manual DB/rehearsal scripts (`scripts/`), and 21 pytest suites (`tests/`). |
| `frontend-web/` | Next.js 16 App Router operator web & PWA (`app/`, `components/`, `lib/`, `types/`, `public/sw.js`, public `/demo/checkout/[token]` QR checkout, `ConfirmDialog` modals, `CommissionedDevicesCard`, `GatewayStatusCard`, logo-backed `OrganizationSelect`), Tailwind CSS v4 theme (`app/globals.css`), resilient Leaflet OSM tile loader (`lib/maps/tileLayer.ts`), 21 Vitest unit suites (`tests/unit/`), and Playwright E2E specs (`tests/e2e/`). |
| `mobile-app/mobile-app/` | Flutter 3 customer-only app (`lib/screens/`, `lib/widgets/`, `lib/services/`, `lib/models/`, `lib/theme/`, `lib/config/`), brand assets (`assets/spinsense.svg` + Android mipmap launcher icons), and 6 widget/API/service test suites (`test/`). |
| `pi5/` | Raspberry Pi 5 edge workers (`ingestion_worker.py`, `sync_worker.py`, `lpg_interpreter.py`, `gateway_config.py`, `machine_dispatcher.py`, `machine_simulator.py`, `simulator_core.py`, `demo_checkout.py`, `demo_terminal_bridge.py`), strictly read-only local Flask/Waitress dashboard (`dashboard/` with `local_auth.py`, `setup.html`, `login.html`, Tailscale trusted proxy support, Installer-Code commissioning/pairing, and `Reset / Unpair Gateway Identity`), Mosquitto ACL template (`spinsense.acl.local`), MariaDB migrations (`migrations/001`–`017`), systemd cutover templates (`cutover/`), deployment runbook (`DEPLOYMENT.md`), provisioning & maintenance scripts (`scripts/provision_mqtt_device.py`, `scripts/configure_staff.py`, etc.), and 14 pytest + 2 Node UI test suites (`tests/`). |
| `firmware/` | PlatformIO Arduino-framework ESP32 projects: `esp32-lpg-monitor/` (physical sensor & scale node) and `esp32-machine-terminal/` (simulated washer & TFT QR terminal). |
| `.github/workflows/` | Automated CI workflows: `build-customer-apk.yml` (pinned Flutter `3.41.9` analyze, test, and Android release APK artifact build), `deploy-customer-web.yml` (GitHub Pages customer web demo), and `scheduled-reports.yml` (daily Chromium Playwright rendering & delivery of scheduled executive PDF reports). |
| `scripts/` | Cross-portal Node development supervisors (`dev.mjs`, `dev-mobile.mjs`, `dev-all.mjs`, `dev-common.mjs`). |
| `docs/` | Product specifications (`PRD.md`, `DESIGN.md`), blueprints (`GATEWAY_DEVICE_ONBOARDING_PLAN.md`, `CUSTOMER_APP_PLAN.md`), ADRs (`decisions/001`–`006`), vendor references (`VENDOR_MQTT_REQUIREMENTS.md`, `VENDOR_MACHINE_UI_REFERENCE.md`), and progress/reference files. |
| `render.yaml` | Render web service blueprint for `spinsense-api` (`backend/`, Singapore region, including Supabase, CORS, and VAPID env keys). |
| `package.json` | Root workspace scripts (`npm run dev`, `npm run dev:mobile`, `npm run dev:all`). |

---

## 6. Embedded Hardware & Firmware (`firmware/`)

Both ESP32 nodes target `board = esp32dev` under PlatformIO (`framework = arduino`, `monitor_speed = 115200`) and keep Wi-Fi/MQTT credentials in git-ignored local headers (`device_config.h`, `terminal_config.h`) copied from `*.example.h`. Both firmwares apply **thermal & power tuning** (`80 MHz` CPU clock, `btStop()`, `+11 dBm` Wi-Fi TX cap, `WIFI_PS_MIN_MODEM`) and use **branch-agnostic `local/devices/{device_id}/...` MQTT topics**, so nodes do not need reflashing when assigned to a new branch—each device's Mosquitto username must match its `source_id` (provisioned via `pi5/scripts/provision_mqtt_device.py <source_id>`).

### 6.1 Physical LPG & Environment Monitor (`firmware/esp32-lpg-monitor/`)

Monitors one physical weighing station, ambient temperature/humidity, and combustible gas voltage, displaying status locally on an SSD1306 OLED and publishing telemetry over MQTT.

- **Libraries:** `Adafruit DHT` (`^1.4.6`), `HX711` (`^0.7.5`), `Adafruit SSD1306` (`^2.5.13`), `Adafruit GFX` (`^1.11.11`), `PubSubClient` (`^2.8`).
- **Hardware Pin Mapping (`src/main.cpp`):**

| Peripheral | ESP32 Pin / Bus | Notes |
|---|---|---|
| **HX711 Load Cell Amp** | `GPIO27` (`DOUT`), `GPIO14` (`SCK`) | `CALIBRATION_FACTOR = 20632.40`; commercial mode `TARE_CYLINDER_KG = 15.2`, `NOMINAL_GAS_CAP_KG = 14.0`; bench mode `BENCH_MAX_KG = 5.0` (`BENCH_TEST_MODE`). Active tare/capacity/offset persist in ESP32 NVS and sync over retained MQTT `/mode`. |
| **MQ-6 Gas Sensor** | `GPIO34` (ADC1, 12-bit, `ADC_11db`) | Sampled at `1 Hz` (`1000 ms`); outputs `mq6_raw_adc` (0–4095) and calibrated `voltage` (`analogReadMilliVolts`). |
| **DHT22 Temp/Humidity** | `GPIO18` | Sampled every `2000 ms`; failed reads emit `null` with `temperature_valid: false` / `humidity_valid: false` instead of zero. |
| **SSD1306 OLED (128×64)** | I2C `GPIO21` (`SDA`), `GPIO22` (`SCL`), addr `0x3C` | Refreshed every `500 ms` (`2 Hz`); displays Wi-Fi/MQTT status, node mode (`OK`/`LOW`/`MNT`), gross/gas kg (synchronized with cloud tare/capacity), fill bar, temp, and MQ-6 voltage. |

- **MQTT Topics & Cadence:**
  - Publishes every `5000 ms` to `local/devices/{device_id}/telemetry` with `device_id`, random `boot_id`, monotonic `sequence`, `quality` flags, and `data` (`mq6_raw_adc`, `voltage`, `temperature`, `humidity`, `lpg_weight_kg`, `gross_weight_kg`, `lpg_percent`, `sequence`).
  - Subscribes (QoS 1) to `local/devices/{device_id}/mode` for retained edge-driven display mode updates (`online`, `low`, `maintenance`) plus `tare_weight_kg`, `gas_capacity_kg`, and calibration offset persistence in NVS so the OLED and cloud fuel metrics match.

### 6.2 Simulated Washer & Checkout Terminal (`firmware/esp32-machine-terminal/`)

Acts as a physical-display simulated washer (`TERMINAL_SOURCE_ID` configured in `terminal_config.h`, defaulting to `washer-sim-01`—no hardcoded device ID) with persistent LittleFS state (`/washer.json`), a 240×320 SPI TFT UI, three physical tactile buttons, QR code rendering for public internet / local LAN demo checkouts, and full remote command execution (`src/machine_engine.h`).

- **Libraries:** `Adafruit ST7735 and ST7789` (`^1.10.3`), `Adafruit GFX`, `PubSubClient`, `ArduinoJson` (`^6.21.5`), `ricmoo/QRCode`.
- **Hardware Pin Mapping (`README.md` / `terminal_config.example.h`):**
  - ST7789V SPI TFT: `SCL = GPIO18`, `SDA = GPIO23`, `CS = GPIO5`, `DC = GPIO16`, `RST = GPIO17`, `VCC = 3V3`.
  - Tactile buttons (`INPUT_PULLUP` to `GND`): **Up** = `GPIO32`, **Down** = `GPIO33`, **Select / Back** = `GPIO25`. Holding Up + Down for 2 seconds rotates through simulated faults (`E01`–`E05`).
- **Capabilities:**
  - Stores up to **6 saved programs** in LittleFS (`quick` RM 4.00 / 30s, `standard` RM 6.00 / 60s, plus custom `p_<hex>` programs).
  - Publishes an immediate `/presence` heartbeat on MQTT connect (prior to NTP clock sync) for fast local Pi discovery, plus samples (`telemetry`), cycle outcomes (`cycle-events` with Malaysia-day split running seconds), and correlated `command-results`.
  - Executes `start` (with SHA-256 `settings_hash` pinning), `pause`, `resume`, `stop`, `set_settings`, `delete_program`, `inject_fault`, `start_maintenance`, and `clear_fault`, deduplicating by `command_id` and checking `expires_epoch_ms` before execution.

---

## 7. Edge Gateway Layer (`pi5/`)

The Raspberry Pi 5 runs the local branch gateway stack: an isolated Wi-Fi access point (`wlan0` at `10.42.0.1/24` via `hostapd`/`dnsmasq`), upstream internet (`wlan1`), an authenticated Mosquitto 2.x broker bound exclusively to `10.42.0.1:1883` with per-device/service topic ACLs (`pi5/spinsense.acl.local`), MariaDB 11.x (`edge_iot`), Python worker services, and a local Flask/Waitress diagnostic dashboard.

### 7.1 Edge Workers & Responsibilities

| Module | Responsibility |
|---|---|
| `pi5/gateway_config.py` | Manages persistent gateway identity/256-bit credential (`.spinsense_gateway.json`, mode `0600`), local MariaDB binding state, `device_registry` synchronization, and atomic MariaDB-first `reset_local_gateway_identity` (`keep_devices=True` default with optional `clear_devices`) for clean cross-branch re-pairing without `409` conflicts or Branch A data leakage. |
| `pi5/ingestion_worker.py` | Subscribes continuously to `local/devices/+/telemetry`, `presence`, and `cycle-events` (even while cloud gateway status is `unpaired` or `revoked`, never interrupting local ESP32/machine connectivity) plus legacy `branches/+/devices/+` topics when active. Deduplicates by `(device_id, boot_id, sequence)`, stages unknown attributable devices into `device_discoveries` (recovering stale `gateway_id` rows cleanly), isolates pre-pairing and revoked-period bench telemetry/cycles/incidents (`is_synced = -2` / `cloud_eligible = 0`), evaluates LPG/thermal conditions via `lpg_interpreter.py`, pushes retained node mode + tare/capacity over MQTT `/mode`, and persists cycles/presence transactionally in MariaDB. |
| `pi5/lpg_interpreter.py` | **Single source of truth** for LPG & environment interpretation: converts MQ-6 voltage to sensor resistance $R_s$ and clean-air $R_0$, fits the Winsen MQ-6 log-log curve (`MQ6_CURVE_A = 1000.0`, `MQ6_CURVE_B = -2.42`), computes net fuel mass (`gross - tare`) and capacity percentage (including branch-wide `low_lpg_warn_kg` / `low_lpg_crit_kg` thresholds), enforces tank-swap scale stability (`DEFAULT_STABILITY_TOLERANCE_KG = 0.25 kg` across 3 valid samples), and drives enclosed-room gas & thermal state machines: short elevated-PPM bursts (`< 60s`) clear cleanly without escalation, sustained elevated PPM (`>= 60s`) or `>= gas_crit_ppm` upgrades in-place to `GAS_CRITICAL` with `60s` live heartbeats, and high temperature enters above `45 °C` / recovers below `43 °C`. Low LPG levels and negative-weight `SCALE_FAULT` readings trigger notifications/toasts/push alerts rather than opening cloud incidents. |
| `pi5/sync_worker.py` | Outbound HTTPS loop (`2.0s` base interval, up to `60.0s` exponential backoff): immediately refreshes local gateway state upon any `403` revocation response (clearing stale dedup caches), registers locally commissioned devices via `POST /edge/devices/sync`, refreshes authoritative active/maintenance config via `/edge/config`, syncs paired telemetry batches (`/edge/sync`, 50 rows/batch, excluding local-only `is_synced = -2` rows), syncs `lpg-presence` & `lpg-state`, backfills `machine-cycles`, uploads `edge/incidents`, and polls `edge/machine-commands` + `edge/lpg-commands` and uploads correlated results. |
| `pi5/machine_dispatcher.py` | Polls `machine_commands` in MariaDB (operating continuously locally even if cloud is unpaired or revoked), expires stale queued/published commands, blocks settings edits during active unpaid QR checkouts, publishes QoS 1 MQTT commands, and records correlated `command-results`. |
| `pi5/machine_simulator.py` & `simulator_core.py` | Software-based machine simulator (`washer`, `dryer`, `washer_dryer`) backed by SQLite for simulated branches/units, supporting the exact same MQTT command/ACK and cycle-event protocol as the ESP32 terminal. |
| `pi5/demo_checkout.py` & `demo_terminal_bridge.py` | Bridges ESP32 terminal `select` / `cancel` MQTT requests to public internet cloud checkout sessions (`POST /edge/demo-checkouts` → Vercel `/demo/checkout/{token}` QR URL) when paired & active, with automatic Pi LAN fallback (`10.42.0.1:5000/demo/...`) when unpaired, revoked, or offline. |
| `pi5/dashboard/` & `local_auth.py` | Waitress-served Flask app (`dashboard.py`, `index.html`, `setup.html`, `login.html`) accessible via local AP `10.42.0.1:5000` or **Tailscale HTTPS** (`tailscale serve` + `_TrustedLocalProxyFix`) with first-time setup (`/setup` creating Staff login + generated **Installer Code** in mode-`0600` `local_auth.json`), `/login` self-service password reset via Installer Code, strictly **read-only** operational views that stay online across cloud revocation (Overview analytics, live `MM:SS (N s)` machine countdowns, LPG & Safety status), immediate cloud revocation/claim polling on `/api/setup/gateway`, and Installer-Code-gated local **Device Commissioning**, auto-rotating gateway pairing, and **Reset / Unpair Gateway Identity** (`/api/setup/reset-gateway`). |

### 7.2 Local MariaDB Schema (`pi5/migrations/001`–`017`)

- `001_gateway_onboarding.sql` – `002_dashboard_device_scope.sql`: `gateway_configuration`, `device_registry`, `device_discoveries`, and attributed `sensor_telemetry` columns (`gateway_id`, `record_id`, `boot_id`, `source_sequence`, `source_kind`, `cloud_acknowledged_at`, `quarantine_reason`).
- `003_machine_commands.sql` – `008_machine_cycle_cloud_ack.sql`: `machine_commands`, `machine_cycles`, `machine_cycle_daily_runtime`, `demo_checkouts`, `machine_presence`, and cloud cycle ACK flags.
- `009_lpg_maintenance_and_gas.sql` – `014_lpg_presence_and_retention.sql`: `lpg_node_config`, `lpg_maintenance_sessions`, bench gas threshold columns, `edge_condition_states`, `edge_incident_outbox`, general LPG maintenance, and `lpg_presence`.
- `015_local_device_commissioning.sql`: Adds `approval_origin`, `cloud_sync_state`, `cloud_device_id`, `local_status`, and `local_capacity_kg` on `device_registry`, `local_decision` on `device_discoveries`, and `cloud_eligible` flags on `machine_cycles` and `edge_incident_outbox` for strict pre-pairing bench isolation.
- `016_lpg_weight_alert_thresholds.sql` – `017_branch_lpg_alert_settings.sql`: Moves branch-wide LPG gas PPM and kg fuel alert thresholds (`lpg_gas_warn_ppm`, `lpg_gas_crit_ppm`, `lpg_low_warn_kg`, `lpg_low_crit_kg`) onto `gateway_configuration`.

---

## 8. Cloud Backend & Database (`backend/`)

Built with **FastAPI**, **Pydantic v2**, **psycopg 3** (PostgreSQL connection pool), **HTTPX**, and **pywebpush**, deployed via `backend/main.py`. An HTTP middleware (`retire_unsecured_prototype`) returns `410 Gone` for any legacy unmigrated prototype route.

### 8.1 FastAPI Domain Modules & API Surface

| Module | Key Endpoints | Responsibility |
|---|---|---|
| `onboarding.py` | `GET /public/organizations`, `GET/POST /onboarding`, `GET/PATCH /me`, `PATCH /organization`, `GET /join-requests`, `POST /join-requests/{id}/decision`, `POST /public/registration-email-check` | Verified Supabase JWT validation, public organization chooser (returning `id`, `name`, `logo_url`), idempotent organization/owner & personnel-request provisioning, profile updates, join request approval/rejection, and `app_metadata.role` sync. |
| `branches.py` | `GET/POST /branches`, `GET/PATCH/DELETE /branches/{id}`, `GET /branches/manager-options`, `GET /branches/{id}/overview`, `GET/POST/PATCH/DELETE /branches/{id}/images*`, `GET/PATCH/PUT/DELETE /personnel*`, `GET /branches/{id}/customer-reports*`, `POST .../investigate`, `POST .../resolve` | Organization-scoped branch CRUD, primary-manager assignment & handover, branch gallery images (up to 10 PNG/JPEG/WebP), personnel role/branch management, view-only branch personnel, and customer report triage (`owner`, `branch_manager`, and restricted `machine_maintenance`; `lpg_maintenance` denied `403`). |
| `branch_schedules.py` | Shared helper (`validate_weekly_hours`, `compute_open_now`) | Validates structured `mon`–`sun` intervals (including overnight windows) and evaluates timezone-aware regular open-now state. |
| `storage_images.py` | Shared helper (`inspect_image_bytes`, `upload_storage_object`) | Magic-byte, dimension, and size validation for `organization-logos` (`<= 1 MB`) and `branch-images` (`<= 5 MB`) uploaded via service credentials to Supabase Storage. |
| `geocoding.py` | `GET /maps/geocode` | Owner-only cached (`1h`), rate-limited **global** address autocomplete/search proxy defaulting to **Photon**, with optional **LocationIQ**, **Geoapify**, or **Nominatim** (`1 req/s`) backends and soft Malaysia ranking bias without locking out international searches. |
| `gateways.py` | `POST/GET /branches/{id}/gateway-claims*`, `POST .../cancel`, `POST .../confirm`, `GET /branches/{id}/gateways`, `POST .../revoke`, `GET /branches/{id}/devices`, `GET /branches/{id}/device-discoveries`, `POST .../approve`, `POST .../dismiss`, `POST /branches/{id}/devices/{id}/retire` | Short-lived base32 pairing code lifecycle, `SPIN-XXXX` fingerprint verification, atomic gateway cutover, idempotent revocation (failing open commands, cancelling active LPG maintenance sessions, and retiring bound cloud devices while conserving all branch records/analytics until branch deletion), commissioned branch device inventory, and device retirement. |
| `edge.py` | `POST /edge/claim`, `GET /edge/claim-status`, `GET /edge/config`, `POST /edge/devices/sync`, `POST /edge/discoveries`, `POST /edge/sync`, `POST /edge/lpg-presence` | Gateway bearer-token authentication (derived branch/org scope), INSERT-only non-clobbering local fleet sync (`POST /edge/devices/sync` with safe gateway-replacement retirement preserving cloud `capabilities`), idempotent batch telemetry ingestion (skipping unused simulated machine telemetry rows), discovery staging, and presence updates. |
| `demo_checkouts.py` | `POST /edge/demo-checkouts`, `GET /public/demo-checkouts/{token}`, `POST /public/demo-checkouts/{token}/confirm`, `POST /public/demo-checkouts/{token}/cancel` | Public internet QR demo checkout sessions created by paired Pi gateways and confirmed anonymously from any phone over mobile data, queueing a nullable-actor `START` command in `machine_commands`. |
| `machine_operations.py` | `POST /edge/machine-cycles/batch`, `POST /edge/machine-state`, `GET /edge/machine-commands`, `POST /edge/machine-command-results`, `GET /branches/{id}/machine-state`, `POST/GET /branches/{id}/machine-commands/{source_id}`, `GET /branches/{id}/machines/{source_id}/statistics` | Cloud machine fleet state (including per-asset `active_incidents_count` and `(branch_id, source_id)` conserved cycle history across replacement gateways), TTL-enforced async remote commands (`202` with remote `"Test run with ..."` notification wording), correlated command results, cycle history backfill, and per-machine statistics. |
| `lpg_operations.py` | `GET /branches/{id}/lpg-safety`, `GET /branches/{id}/lpg`, `PATCH /branches/{id}/lpg/{sourceId}`, `PATCH /branches/{id}/lpg-alert-settings`, `GET /branches/{id}/lpg/{sourceId}/statistics`, `GET/POST .../maintenance-status`, `.../tare-weight`, `.../zero-empty-scale`, `.../gas-baseline`, `.../service-maintenance/*`, `.../tank-swap/*`, `GET /edge/lpg-commands`, `POST /edge/lpg-command-results`, `POST /edge/lpg-state` | Live LPG tank & gas/temp/humidity projections, branch-wide gas PPM and kg weight alert settings, zero-empty-scale calibration (`zero_empty_scale`), editable node names, per-node recorded telemetry series conserved across replacement gateways (`day`/`week`/`month`/`all`), unified maintenance lifecycle, scale stability polling, clean-air gas baseline calibration, tare/capacity updates, and gateway-confirmed tank swaps. |
| `fault_catalog.py` | Shared helper (`explain_fault`) | Maps machine fault codes (`E01`–`E05`, `SIM_WATER`, `SIM_DOOR`, `SIM_HEAT`, `SIM_INTERRUPTED`) and SpinSense LPG/thermal rules (`GAS_WARNING`, `GAS_CRITICAL`, `HIGH_TEMP`, notification-only `SCALE_FAULT`) to structured troubleshooting guidance; labels unrecognized vendor codes explicitly as `unverified_vendor_code`. |
| `incidents.py` | `POST /edge/incidents`, `GET /branches/{id}/active-incidents-summary`, `GET /incidents`, `GET /incidents/{id}`, `POST /incidents/{id}/acknowledge`, `POST /incidents/{id}/resolve`, `GET/POST/PATCH /maintenance-tasks*` | Idempotent edge incident transition ingestion (supporting multiple unresolved episodes strictly for gas PPM and machine faults; excluding `lpg_fuel` reminders and `SCALE_FAULT`), domain-scoped incident inbox/detail (`machine` vs `lpg`) with resolver name/role projection (`resolved_by_name`, `resolved_by_role`), clearance-gated LPG resolution, and hardware-confirmed machine incident auto-resolution. |
| `maintenance_logs.py` & `maintenance_schedules.py` | `GET /branches/{id}/maintenance-logs`, `POST /branches/{id}/machines/{source_id}/maintenance-logs`, `POST /branches/{id}/devices/{source_id}/maintenance-logs`, `GET/POST/PATCH/DELETE /branches/{id}/maintenance-schedules` | Manual-only maintenance log timeline (`maintenance`, `incident_resolution`, `tank_swap`, `inspection`, `gas_calibration`, `set_tare_weight`) with hardware-confirmed `machine_fault` incident auto-resolution, plus recurring branch maintenance schedules (`Every 1–12 weeks`). |
| `branch_analytics.py` | `GET /organization/analytics`, `GET /branches/{id}/overview/analytics` | Organization and branch-level `day`/`week`/`month`/`all` (All-Time) cycle counts, conserving historical cycles and LPG readings across revoked and replaced branch devices (`branch_breakdown`, `branch_reliability`, multi-node gas PPM trends, `incident_metrics`, and category-stacked `complaints`); never exposed to maintenance specialists. |
| `branch_reports.py` | `POST /organization/reports/generate`, `GET/PUT/DELETE /organization/report-email-schedules`, `POST /organization/report-email-schedules/send-now`, `GET/POST /internal/scheduled-reports/*` | Owner-only executive report generator across `all` or single branch (`week`/`month`/`all`, deterministic health score, `Standard` default vs. opt-in `AI Summary`), plus automated `7`/`14`/`30`-day scheduled PDF email delivery and on-demand Chromium PDF email dispatch via `.github/workflows/scheduled-reports.yml`. |
| `branch_records.py` | `GET /branches/{id}/records` | Paginated, timezone-filtered historical records partitioned by `scope` (`lpg`, `env`, `machines`), conserving prior branch cycles and LPG readings across gateway revocations/replacements and redacting `price_myr` for `machine_maintenance`. |
| `notifications.py`, `push_notifications.py` & `customer_notifications.py` | `GET /notifications`, `POST /notifications/read`, `GET /push/public-key`, `POST/DELETE /push/subscriptions`, `GET/PATCH /push/preferences`, `POST /push/test` | Role- and domain-scoped notification inbox (machine events, remote test runs, `lpg_low`, `lpg_critical`, `SCALE_FAULT`, gas, faults, new customer reports) with server-persisted read state (`user_notification_states`), per-category VAPID Web Push preferences (`machine`, `lpg_gas`, `lpg_low`, `maintenance`), retry queue + opt-in operator email alert fallback, live test push, and SpinSense-themed **Brevo / Resend / SMTP** or Twilio SMS resolution notifications to consented customers. |
| `public_customer.py` & `customer_reports.py` | `POST/DELETE /organization/logo`, `GET /public/branches`, `GET /public/branches/{id}/availability`, `POST /public/branches/{id}/machines/{id}/reports` | Cursor-paginated cross-organization public directory, privacy-safe 90-day relative `peak_hours` occupancy profile, freshness-gated availability (`gateway_unavailable` while revoked), rate-limited UUID-idempotent guest report intake (triggering instant operator notifications & push alerts), and PII-redacted report projections for specialists. |

### 8.2 Cloud PostgreSQL Migrations (`backend/migrations/001`–`027`)

All tables enable Row-Level Security (RLS) and revoke direct `anon` and `authenticated` table grants:

- `001_onboarding.sql` – `003_personnel_roles.sql`: `organizations`, `profiles`, `memberships`, `join_requests`, `join_request_decisions`, `branches`, `branch_assignments`, and role state constraints.
- `004_gateway_device_onboarding.sql`, `023_device_active_maintenance_uniqueness.sql`: `gateways`, `gateway_claims`, `gateway_claim_attempts`, `devices` (with `unique_live_device_per_branch` covering both `active` and `maintenance`), `device_discoveries`, `telemetry_observations`.
- `005_machine_remote_commands.sql` – `006_machine_cycle_statistics.sql`, `013_machine_delete_program.sql`, `021_public_demo_checkouts.sql`: `machine_latest`, `machine_commands` (with nullable `actor_user_id` for anonymous QR checkouts), `machine_cycles`, `machine_cycle_daily_runtime`, and `demo_checkouts`.
- `007_notifications_and_push.sql`, `019_push_delivery_retries_and_email_fallback.sql`, `022_user_notification_read_states.sql`, `024_push_alert_preferences.sql`, `027_lpg_scale_fault_notification_state.sql`: `push_subscriptions`, `device_notification_states`, `push_delivery_attempts`, push retry queue, per-category push alert preferences, opt-in email alert fallback, per-user `user_notification_states`, and `lpg_scale_fault` notification-only state (resolving legacy scale-fault incidents).
- `008_lpg_tank_swap.sql`, `014_lpg_latest_and_telemetry_indexes.sql` – `016_lpg_tare_and_log_kind_constraints.sql`, `020_optimize_telemetry_observations.sql`, `025_lpg_weight_alert_thresholds.sql` – `027_lpg_zero_empty_scale.sql`: `lpg_node_config`, `lpg_maintenance_sessions`, `lpg_commands`, `lpg_latest`, unified maintenance session kinds, `set_tare_weight` / `zero_empty_scale` / `gas_calibration` constraints, branch-wide `lpg_alert_settings`, materialized `effective_at` indexes, and `prune_old_lpg_telemetry(90)`.
- `009_public_customer_portal.sql` – `010_branch_images.sql`: `customer_reports`, `customer_report_history`, `customer_report_rate_limits`, `branch_images`, branch publication/schedule columns, and organization logo paths.
- `011_incidents_and_tasks.sql` – `012_machine_maintenance_logs.sql`, `017_branch_maintenance_schedules.sql` – `018_incidents_allow_multiple_unresolved_episodes.sql`, `025_report_email_schedules.sql`: `incidents`, `incident_events`, `maintenance_tasks`, `machine_maintenance_logs`, branch recurring `maintenance_schedules`, multiple unresolved incident episodes, and automated executive PDF report email schedules (`report_email_schedules`).

### 8.3 Security & Multi-Tenant Isolation Model

- **Database Defense-in-Depth:** Every cloud table enables PostgreSQL Row-Level Security (RLS) and revokes direct `anon` and `authenticated` table grants; all browser and mobile traffic flows exclusively through FastAPI.
- **Authoritative RBAC:** Supabase Auth verifies identity/credentials, while FastAPI validates every bearer JWT and enforces current PostgreSQL `organizations`, `memberships`, `branch_assignments`, and specialist-domain boundaries on every request (never trusting editable client metadata).
- **Gateway Identity Isolation:** Each Raspberry Pi gateway authenticates with a branch-bound 256-bit bearer credential; FastAPI derives `organization_id` and `branch_id` server-side from the gateway record.
- **Role-Scoped Projections:** Revenue/pricing fields (`price_myr`, analytics) are stripped for maintenance specialists; customer reporter PII (`reporter_name`, `reporter_contact`) is redacted for maintenance specialists; internal diagnostics/telemetry metadata are stripped from anonymous `/public/*` projections.

---

## 9. Operator Web App & PWA (`frontend-web/`)

Built with **Next.js 16.4.6** (App Router), **React 19.2.8**, **TypeScript 5**, **Tailwind CSS v4**, `@supabase/ssr`, **Chart.js 4.6**, **Leaflet 1.9**, and **Lucide React**.

### 9.1 Canonical Routes

- **Public, Demo QR & Auth Flow:** `/`, `/login`, `/register`, `/register/owner`, `/register/personnel` (with logo-backed searchable `OrganizationSelect`), `/check-email`, `/auth/confirm`, `/membership-status`, and `/demo/checkout/[token]` (public internet simulated QR checkout).
- **Organization Workspace:** `/branches` (streamlined 3-column organization overview KPIs — `Branches`, `Approved personnel`, `Pending requests` — directory, resilient OpenStreetMap `BranchMap`, owner all-branch `PerformanceChart` with `BusinessInsightsSections` donuts/reliability combi charts, `Program Mix`, `Peak demand hours`, `Cycle reliability`, `Customer complaints`, and the **"Generate Report"** button opening the full-page Landscape A4 `BranchReportModal` with left radial `HealthScoreMeter`, `Standard` deterministic default vs. opt-in `AI Summary` (`openai/gpt-oss-20b`), toggleable auto-reflowing statistic cards, Dark/Light sheet theme toggle, A4 Print/PDF support, and automated `7`/`14`/`30`-day PDF email scheduling + immediate dispatch via `ConfirmDialog`), `/branches/new` (branch setup with Leaflet + global Photon/LocationIQ/Geoapify/Nominatim address picker), `/personnel` (owner-only organization settings, public logo upload, join-request review, staff roles & branch assignments), `/account` (own profile, password update, `#push-notifications` Web Push enable/disable toggle + per-category alert checkboxes, test push diagnostics, and opt-in email alert fallback), and the workspace `NotificationCenter` (with a **Settings** deep-link button to `/account#push-notifications` and server-persisted read states via `user_notification_states`).
- **Per-Branch Workspace (`/branches/[branchId]/...`):**
  - Header (`BranchWorkspaceShell`) displays branch identity, open/closed status, and explicit **Published / Unpublished** customer-app visibility badge.
  - `overview`: 3-column `Infrastructure` KPI row (`Total machines`, `LPG cylinders`, `Branch personnel`), `ActiveIncidentsBanner`, unified `PerformanceChart` (`Today`/`7 days`/`30 days`/`All-Time`, per-machine `Number of breakdowns` ranking, `Program Mix`, hourly/daily estimated revenue, merged `Incident metrics`, and stacked `Customer complaints`), `LpgTankLevelsChart` (live tank levels + real-time per-node `Gas PPM`), and `BranchRecordsTable` (owner / assigned manager, conserved across gateway revocations and replacements).
  - `machines`: Separated Washer, Dryer, and Washer/Dryer cards (`MachineCard` with red **`Attention!`** badge when an incident is active), `MachineDetailModal` with shared `EditableDeviceTitle`, per-machine breakdowns/cycles/runtime/revenue chart, active-incident warning banner, State & Diagnostics, Machine Testing cycle controls, `ProgramEditorModal` (using reusable Top-Layer `ConfirmDialog` modals), Parameters, recurring maintenance scheduling + rule-based maintenance advisor, and single-step `Put under maintenance` → `Complete Service & Return Online` auto-resolving active `machine_fault` incidents. Shows standard empty state when the branch gateway is revoked while preserving prior cycle records.
  - `lpg`: Per-node fuel cylinder cards (`LpgCylinderCard` with **`Attention!`** badge when an LPG hazard is active), `LpgDetailModal` (editable LPG edge node name, default `Gas Level (kg)` view, `Gas PPM` & `Temperature & Humidity` series), `LpgAlertSettingsSection` (branch-wide gas PPM and kg weight warning/critical limits), unified maintenance modal (`Gas Calibration`, `Set Tare Weight`, `Zero Empty Scale`, `Swap Tank`, general maintenance). Shows standard empty state when the branch gateway is revoked while preserving prior LPG records.
  - `maintenance`: Manual-only domain-filtered maintenance log timeline.
  - `incidents` & `incidents/[incidentId]`: Fault catalog diagnostics, event timeline, **`Resolved by <Staff Name>`** + role badge, `Go to Machines` workflow for machine breakdowns, and clearance-gated resolution for LPG hazards.
  - `customer-reports`: Ongoing Reports & Report History triage with operator response notes, incident linking, instant inbox/Web Push notifications on ticket intake, SpinSense-themed resolution emails, and PII protection (accessible to owners, assigned managers, and `machine_maintenance`; hidden/`403` for `lpg_maintenance`).
  - `hardware-setup`: Resumable Pi gateway pairing, `SPIN-XXXX` fingerprint verification, auto-synced **Commissioned Devices** (`CommissionedDevicesCard` with Retire), legacy pending discovery approval/dismissal, and `ConfirmDialog`-protected **Revoke Gateway** (`GatewayStatusCard` displaying `Revoked` badge & timestamp while keeping prior branch data conserved until branch deletion).
  - `personnel` & `details`: Branch personnel (owner manage / manager view-only) and owner-only branch metadata, structured weekly hours, dedicated **Customer App Visibility** publish section with public-availability notice, and branch photo gallery manager.
  - Legacy `/dashboard` remains gated.

### 9.2 PWA, Maps & Design System

- **PWA (`app/manifest.ts` & `public/sw.js`):** Standalone manifest (`name` / `short_name`: `"SpinSense Operator"`, `start_url: "/branches"`, `background_color: "#171719"`, `theme_color: "#14243a"`) and a **push-only Service Worker** that handles VAPID `push` notifications and `notificationclick` deep-link routing while performing **zero** caching of protected APIs, auth sessions, or map tiles.
- **Resilient OpenStreetMap Tiles (`lib/maps/tileLayer.ts`):** Both `BranchMap` and `BranchLocationPicker` use standard `https://tile.openstreetmap.org/{z}/{x}/{y}.png` as primary and automatically fall back to CARTO Voyager (`basemaps.cartocdn.com`) if consecutive tile errors occur with zero successful loads.
- **Visual Language (`docs/DESIGN.md` & `app/globals.css`):** Charcoal-dark palette (`canvas: #121318`, `surface: #181a20`, `raised: #22252e`, `navy: #aa2a46`, `ink: #ffffff`, `accent: #d62d4c`, `positive: #68c9a3`, `warning: #e2b763`, `negative: #ff8a80`), Manrope / Michroma typography, minimum `44px` (`min-h-11 min-w-11`) mobile-first touch targets, and bottom-left floating `ActionToast` notifications (plus toggleable Light/Dark presentation sheet support inside `BranchReportModal`).

---

## 10. Customer Mobile App (`mobile-app/`)

Located at `mobile-app/mobile-app/`, built with **Flutter 3.41.9** (Dart SDK `^3.11.5`), `flutter_map` (`^8.3.2`), `latlong2`, `geolocator` (`^14.1.2`), `url_launcher`, `google_fonts`, `flutter_svg`, `flutter_local_notifications` (`^22.3.3`), `shared_preferences`, `web`, and `uuid`. Defaults `SPINSENSE_API_URL` to the hosted Render API (`https://esp32-gas-api.onrender.com`) with a `30s` cold-start-tolerant request timeout in `PublicApiService`.

- **`DiscoveryScreen` (`lib/screens/discovery_screen.dart`):** Branded `AppBar` with `SpinSenseBrandMark` (`assets/spinsense.svg`) and matching Android launcher icons (`mipmap-mdpi` through `mipmap-xxxhdpi`). Anonymous cross-organization map and synchronized paginated list (`GET /public/branches`) with company logo markers (initials fallback), branch cover thumbnails, search, `DiscoveryFilterSheet` (organization, machine type, minimum capacity, availability, regular open-now), and opt-in foreground **Near me** sorting (loads all matching pages before sorting locally without transmitting user coordinates).
- **`BranchDetailScreen` (`lib/screens/branch_detail_screen.dart`):** Displays branch header, service status badge, timezone-aware open-now status, `WeeklyHoursCard`, `BranchImagesGallery` (full-screen swipe/arrow viewer), `PeakDemandHoursCard` (90-day normalized `0–100%` `Overall` + `Mon`–`Sun` busyness bars), external Maps directions & phone dialer via `url_launcher` (Android 11–15+ `<queries>` declared in `AndroidManifest.xml`), and grouped machine cards (`Washers`, `Dryers`, `Washer/Dryers`) with `PublicMachineSheet`. Internal telemetry metadata (freshness age, source timestamps, fault codes, LPG levels, staff info) is intentionally hidden from customer UI.
- **`ReportProblemScreen` (`lib/screens/report_problem_screen.dart`):** Guest machine problem intake (`POST /public/branches/{id}/machines/{machineId}/reports`) with 7 fixed categories (`payment_qr`, `wont_start`, `door_lock`, `stopped_or_faulted`, `wash_dry_result`, `cleanliness`, `other`), 10–1,000 char description, optional single contact channel with explicit consent, and client-generated UUID idempotency.
- **Automated Android APK Builds (`.github/workflows/build-customer-apk.yml`):** Pinned to Flutter `3.41.9` on `ubuntu-latest`; runs `flutter analyze`, `flutter test`, builds `app-release.apk`, and publishes `spinsense-customer-apk` as a downloadable GitHub Actions artifact on pushes to `master` or manual workflow dispatch.
- **Hosted Web Demo Builds (`.github/workflows/deploy-customer-web.yml`):** Automatically runs `flutter analyze`, `flutter test`, builds `flutter build web --release --base-href="/fyp-iot-laundry-management/"`, and deploys the customer app to **GitHub Pages** (`https://aliff850.github.io/fyp-iot-laundry-management/`) on pushes to `dev` or `master` (or manual dispatch). On browsers, **"Notify when finished"** triggers in-app `SnackBar` alerts plus optional HTML5 Browser Notifications while the tab remains open (native lock-screen background alerts require the Android APK).

---

## 11. Architecture Decision Records (ADRs)

Key design choices, alternatives considered, and architectural trade-offs are documented in `docs/decisions/`:

| ADR | Title | Summary |
|---|---|---|
| [ADR-001](docs/decisions/001-edge-first-mariadb-and-idempotent-sync.md) | Edge-First MariaDB Persistence & Idempotent Batch Sync | Why telemetry, cycles, and incidents persist in Pi MariaDB before bounded HTTPS batch sync rather than direct ESP32-to-cloud or DB replication. |
| [ADR-002](docs/decisions/002-supabase-auth-and-fastapi-authoritative-rbac.md) | Supabase Auth + FastAPI-Authoritative RBAC & RLS | Why FastAPI + PostgreSQL current-record checks and RLS govern authorization over client JWT claims or direct browser PostgREST CRUD. |
| [ADR-003](docs/decisions/003-single-source-edge-lpg-interpretation.md) | Single-Source Edge LPG Interpretation & Hysteresis | Why `pi5/lpg_interpreter.py` owns mass separation, MQ-6 Rs/R0 estimation, and 3-sample hysteresis/escalation across edge and cloud. |
| [ADR-004](docs/decisions/004-gateway-pairing-and-mqtt-topic-isolation.md) | Dual-Screen Gateway Pairing & Topic-Scoped MQTT Discovery | Why gateways pair via hashed claim codes + visual fingerprints and unknown MQTT publishers stage as pending discoveries. |
| [ADR-005](docs/decisions/005-cloud-to-edge-command-queue-with-correlated-ack.md) | Cloud-to-Edge Command Queue with TTL & Correlated ACKs | Why remote controls use outbound polling, dual-layer TTL expiry, and correlated device ACKs instead of inbound tunnels or retained MQTT. |
| [ADR-006](docs/decisions/006-dual-client-strategy-operator-pwa-and-customer-flutter.md) | Dual-Client Strategy: Operator PWA + Customer Flutter App | Why operators use a Next.js Web/PWA and customers use an anonymous cross-organization Flutter app sharing FastAPI contracts. |

---

## 12. Local Setup & Development Commands

### Prerequisites

- **Node.js** `22.12+` and `npm`
- **Python** `3.11+` virtual environment at `backend/.venv-phase2`
- **Flutter SDK** (`^3.11.5` Dart SDK) for the mobile app
- **PlatformIO Core** (`6.2+`) for compiling ESP32 firmware
- Configured **Supabase project** with `backend/migrations/001`–`027` (`29` SQL files) applied and Storage buckets `organization-logos` & `branch-images` created

### One-Time Dependency Installation

```powershell
# 1. Operator web dependencies
npm --prefix frontend-web ci

# 2. Backend + test dependencies (Windows Phase 2 venv)
backend/.venv-phase2/Scripts/python.exe -m pip install -r backend/requirements-dev.txt

# 3. Flutter dependencies
cd mobile-app/mobile-app && flutter pub get
```

### Unified Local Launchers (from Repository Root)

| Command | Services Started | Notes |
|---|---|---|
| `npm run dev` | FastAPI (`127.0.0.1:8000`) + Next.js (`localhost:3000`) | Logs to one terminal; `Ctrl+C` stops both process trees. Refuses to start if port `8000` or `3000` is occupied. |
| `npm run dev:mobile` | FastAPI (`127.0.0.1:8000`) + Flutter Customer App (Chrome `5173` by default) | Automatically merges CORS origin; accepts `-- --device=<id>` (e.g., Android emulator uses `10.0.2.2:8000`). |
| `npm run dev:all` | FastAPI (`8000`) + Next.js (`3000`) + Flutter (`5173`/Chrome) | Full cross-portal local testing; `Ctrl+C` or `q` tears down all three process trees. |

> **Windows process cleanup note:** Always stop dev servers cleanly (`Ctrl+C`) and verify ports `8000` and `3000` are free (`netstat -ano | findstr 8000`) so Uvicorn child workers do not remain orphaned.

### Individual Component & Firmware Commands

```powershell
# Backend API only
backend/.venv-phase2/Scripts/python.exe -m uvicorn main:app --app-dir backend --reload

# Next.js web only
npm --prefix frontend-web run dev

# Next.js production build (Webpack mode per Windows Turbopack PostCSS note)
npm --prefix frontend-web run build

# Flutter Android runtime (find device ID via `flutter devices`)
cd mobile-app/mobile-app && flutter run -d <device-id> --dart-define=SPINSENSE_API_URL=http://127.0.0.1:8000

# Compile ESP32 LPG monitor firmware (no upload)
& "$env:USERPROFILE\.platformio\penv\Scripts\platformio.exe" run --project-dir firmware/esp32-lpg-monitor --environment esp32dev

# Compile ESP32 machine terminal firmware (no upload)
& "$env:USERPROFILE\.platformio\penv\Scripts\platformio.exe" run --project-dir firmware/esp32-machine-terminal --environment esp32dev
```

---

## 13. Deployment & Configuration Reference

Never commit populated `.env`, `.env.local`, `device_config.h`, `terminal_config.h`, or gateway credential files.

| Component | Env File / Location | Required Variables |
|---|---|---|
| **Backend (`backend/`)** | Ignored `backend/.env` or Render env settings | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `DATABASE_URL`, `OPERATOR_ORIGINS`; optional: `PUBLIC_WEB_ORIGINS` (e.g., `https://aliff850.github.io` for hosted Flutter Web customer testing), `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `REPORT_LLM_API_BASE_URL` (e.g., `https://api.groq.com/openai/v1`), `REPORT_LLM_API_KEY`, `REPORT_LLM_MODEL` (`openai/gpt-oss-20b` default), `REPORT_LLM_TIMEOUT_SECONDS`, `GEOCODING_PROVIDER` (`photon` default, `locationiq`, `geoapify`, `nominatim`), `LOCATIONIQ_API_KEY`, `GEOAPIFY_API_KEY`, `GEOCODING_USER_AGENT`, `GEOCODING_CONTACT_EMAIL`, `BREVO_API_KEY`, `BREVO_FROM_EMAIL`, `BREVO_FROM_NAME`, `RESEND_API_KEY`, `SMTP_*`, `TWILIO_*`, `SCHEDULED_REPORTS_CRON_SECRET`, `GITHUB_DISPATCH_TOKEN`, `GITHUB_REPOSITORY`, `GITHUB_DISPATCH_REF`. |
| **Web (`frontend-web/`)** | Ignored `frontend-web/.env.local` (from `.env.example`) | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SITE_URL` (`http://localhost:3000` in dev), `NEXT_PUBLIC_API_URL` (`http://127.0.0.1:8000` in dev). |
| **Pi 5 (`pi5/`)** | Mode `0600` env file outside repo (from `pi5/.env.example`) + `local_auth.json` | `SPINSENSE_DB_HOST`, `SPINSENSE_DB_USER`, `SPINSENSE_DB_PASSWORD`, `SPINSENSE_DB_NAME`, `SPINSENSE_CLOUD_BASE` (HTTPS), `SPINSENSE_CREDENTIALS_FILE`, `SPINSENSE_AUTH_FILE` (defaults to `local_auth.json` managed via `/setup` or `scripts/configure_staff.py`), `MQTT_BROKER` (`10.42.0.1`), `MQTT_PORT`, `MQTT_USERNAME`, `MQTT_PASSWORD`, `SPINSENSE_DASHBOARD_BIND`, `SPINSENSE_SETUP_CSRF_SECRET`, `SPINSENSE_COMMAND_MQTT_*`, `SPINSENSE_TERMINAL_*`. Provision per-device MQTT credentials with `scripts/provision_mqtt_device.py`. |
| **Flutter (`mobile-app/`)** | Build-time `--dart-define` (`lib/config/app_config.dart`) | `SPINSENSE_API_URL`, optional `OSM_TILE_URL_TEMPLATE` (`tile.openstreetmap.org` keyless Fastly CDN default), `OSM_FALLBACK_TILE_URL_TEMPLATE` (`tile.openstreetmap.de` fallback), `OSM_TILE_USER_AGENT`. |

- **Cloud Hosting Topology (Demo & Production):**
  - **Operator Web (`frontend-web/`):** Hosted on **Vercel** (`Root Directory: frontend-web`, all 4 `NEXT_PUBLIC_*` keys set as standard Config, not Sensitive; `25s` GET / `30s` write backend fetch timeouts for Render wake-up resilience).
  - **Cloud API (`backend/`):** Hosted on **Render** (`spinsense-api`, Singapore region per [render.yaml](render.yaml)); add the Vercel HTTPS origin to `OPERATOR_ORIGINS`, add the GitHub Pages origin (`https://aliff850.github.io`) to `PUBLIC_WEB_ORIGINS`, and configure Supabase Auth **Redirect URLs** (`/auth/confirm`, `/auth/reset-password`). Active Pi 5 gateway polling keeps the Render free-tier instance warm during live demonstrations.
  - **Customer Web Demo (`mobile-app/mobile-app/`):** Hosted statically on **GitHub Pages** (`https://aliff850.github.io/fyp-iot-laundry-management/`) via `.github/workflows/deploy-customer-web.yml` for zero-install browser user testing.
  - **Customer Android APK (`mobile-app/mobile-app/`):** Built automatically via `.github/workflows/build-customer-apk.yml` (`spinsense-customer-apk` artifact) pointing to the Render HTTPS API.
  - **Pi 5 Live Rollout:** Follow [pi5/DEPLOYMENT.md](pi5/DEPLOYMENT.md) for MariaDB backups, isolated migration rehearsals, Mosquitto `10.42.0.1` ACL setup, and systemd service restarts.

---

## 14. Verification, Testing & Evaluation Protocol

### Automated Test Suites

| Subsystem | Command | Scope & Coverage |
|---|---|---|
| **Backend (`backend/tests/`)** | `backend/.venv-phase2/Scripts/python.exe -m pytest backend -q` | 21 pytest suites (`191 passed, 2 skipped` locally) covering telemetry/ASGI config, onboarding (`logo_url`), branches, gateways, revocation & `POST /edge/devices/sync`, public demo checkouts (`test_demo_checkouts.py`), machine/LPG operations (`zero_empty_scale`, weight thresholds), fault catalog (`SCALE_FAULT`), incidents, maintenance logs & schedules, analytics (including revoked/retired conservation), executive & scheduled PDF reports (`branch_reports`), records, notifications (`user_notification_states`, customer ticket alerts, test-run wording), Brevo/Resend/SMTP email alerts, Web Push category preferences, public customer APIs, and gateway DB/migration checks (live DB checks skip unless `TEST_DATABASE_URL` is set). |
| **Pi 5 Edge (`pi5/tests/`)** | `backend/.venv-phase2/Scripts/python.exe -m pytest pi5 -q` | 14 pytest suites (`119 passed`) covering local commissioning & pre-pairing isolation (`test_local_commissioning.py`), gateway revocation local continuity & atomic identity rotation (`test_gateway_identity_reset.py`), `lpg_interpreter` (`SCALE_FAULT`, branch kg limits), `sync_worker`, `ingestion_worker`, `machine_dispatcher`, `simulator_core`, `demo_checkout` (cloud + LAN fallback), read-only dashboard views/setup/Tailscale proxy headers, Installer Code auth (`test_installer_login_modal.py`), branch-agnostic MQTT topics (`test_local_mqtt_topics.py`), LPG history filtering, and AP watchdog. |
| **Pi 5 Dashboard UI** | `node --test pi5/tests/dashboard/notifications.test.mjs pi5/tests/dashboard/overview_analytics.test.mjs` | 2 Node test suites (`19` passing assertions) for Pi dashboard notification toasts, `SCALE_FAULT` alerts, overview analytics charts, read-only monitoring guards, and live machine/LPG refresh behavior. |
| **Web Unit (`frontend-web/`)** | `npm --prefix frontend-web test` | 21 Vitest unit suites (`147 passed`) covering auth actions/boundaries, onboarding, logo-backed `OrganizationSelect`, confirmation, provider boundaries, resilient OSM tile loader, workspace polling routes, notifications (`user_notification_states` / category push prefs / `sw.js` / VAPID), PWA `"SpinSense Operator"` manifest, analytics insights, LPG alert settings & node detail/rename, LPG specialist RBAC (`lpg-specialist-access.test.ts`), reusable `ConfirmDialog` modals (`program-editor-modal.test.ts`, `gateway-status-card.test.ts`), public demo QR checkout (`public-demo-checkout.test.ts`), executive & scheduled report generation, and sign-out race safety. |
| **Web E2E & Static** | `npm --prefix frontend-web run test:e2e`, `npm --prefix frontend-web run lint`, `npx --no-install tsc --noEmit --incremental false` | Playwright specs (`auth.spec.ts`, `unconfigured.spec.ts`), ESLint, TypeScript check, and production `next build --webpack`. |
| **Flutter (`mobile-app/mobile-app/`)** | `flutter analyze` and `flutter test` | Static analysis (`0` issues on Flutter `3.41.9`) and 6 test suites (`26 passed`: `widget_test`, `discovery_widget_test`, `branch_availability_widget_test`, `report_problem_widget_test`, `public_api_service_test`, `location_service_test`). |

### Thesis Evaluation Protocol (PRD Sections 8 & 9)

For the Final Year Project evaluation chapter, SpinSense defines 29 end-to-end verification scenarios (`S-01`–`S-29` in [docs/PRD.md](docs/PRD.md#8-failure-behavior-and-verification-coverage)) and five repeatable quantitative/qualitative acceptance benchmarks ([docs/PRD.md](docs/PRD.md#9-evaluation-protocol-and-acceptance-targets)):

1. **Connected Sensor-to-Screen Latency:** Trace `>= 100` distinct samples across ESP32 acquisition, Pi MariaDB commit, cloud PostgreSQL commit, and client render (`>= 95%` visible within `10s`, reporting p50/p95/max and cold starts separately).
2. **HX711 Weighing Accuracy:** Test 5 known loads (`0%`, `25%`, `50%`, `75%`, `100%` of declared range) × 10 repeated remove/reapply trials (`50` measurements total; target overall `MAE <= 0.02 × (max_mass - min_mass)`).
3. **30-Minute WAN Outage & Restart Recovery:** Block Pi-to-cloud WAN for 30 minutes while keeping branch LAN active, create and clear conditions, restart edge services mid-outage, reconnect WAN, and verify 100% backlog reconciliation with zero duplicate cloud rows or historical alarm floods.
4. **Roles & Incident Correctness (`S-01`, `S-08`, `S-09`, `S-11`, `S-12`, `S-16`–`S-27`, `S-29`):** Cross-organization, cross-branch, and cross-domain rejection, clearance-gated incident resolution, and Android PWA push deep-link checks.
5. **Command & Customer Correctness (`S-10`, `S-13`, `S-29`):** Correlated MQTT ACKs, command expiry/duplicate rejection, anonymous cross-company Android discovery, zero-countdown freshness safety, and idempotent guest problem reporting.

> **Verification boundary:** Mocked unit/widget suites verify software contracts and UI logic in isolation; physical hardware measurements, 30-minute WAN outage trials, live Android device runs, and production Render/Vercel/Pi checks must be executed and recorded separately as thesis experimental evidence.

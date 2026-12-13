# Product Requirements Document

## Document status

**Program catalog checkpoint, 2026-11-14:** The Pi's Programs Catalog has staff-only add/edit controls for up to six ESP32-saved programs. The terminal firmware has an Up/Down/Select menu; the third button remains Back on an unpaid QR. A backed-up firmware upload and Pi file transfer completed, the affected Pi services restarted, and dashboard health returned HTTP 200. The owner verified menu scrolling, custom-program QR selection and unpaid cancellation. A local staff save returned a correlated `set_settings` success, and the custom program appeared in both Pi and cloud presence. An owner web START for that program returned a correlated success and ran the ESP32 countdown. The first custom cycle events were rejected by a leftover Quick/Standard check in Pi ingestion; after that validator was corrected and restarted, two completed 20-second custom cycles were durably recorded, adding 40 running seconds and RM 7.00 estimated revenue. The branch was returned to Closed. After the TFT completion fix was uploaded, the owner verified that an ECODEMO demo checkout showed “Wash complete!” after its cycle and returned to Choose program. Local staff creation is a demo facility; the web displays and starts confirmed programs but does not create them.

- **Project:** SpinSense — IoT-Enabled Laundry Management and Performance Monitoring System
- **Revision:** 2026-11-01
- **Status:** Approved development direction; requirements below describe the target system, not completed implementation.
- **Delivery window:** Six-week core implementation, with up to two additional weeks for corrections and contingency.

This document is the product source of truth. The confirmed operator flows below supersede conflicting rough ideas in [Frontend-Specs.md](Frontend-Specs.md), which is preserved as the original brief. [DESIGN.md](DESIGN.md) governs presentation. The capability map and module requirements live here; no separate module specifications are required. [GATEWAY_DEVICE_ONBOARDING_PLAN.md](GATEWAY_DEVICE_ONBOARDING_PLAN.md) and [CUSTOMER_APP_PLAN.md](CUSTOMER_APP_PLAN.md) are subordinate implementation blueprints for gateway onboarding and the Flutter customer app. [AGENTS.md](../AGENTS.md) supplies development commands and working rules. [VENDOR_MQTT_REQUIREMENTS.md](VENDOR_MQTT_REQUIREMENTS.md) records unanswered vendor questions, not a verified device contract.

## 1. Purpose and success

**Problem statement:** How might we help operators keep a laundromat running, respond to developing problems, and give customers trustworthy availability information across web and mobile?

The central contribution is an incident-response and fuel-continuity workflow: physical readings become validated observations, local conditions, durable incidents, operator actions, and recorded resolutions. Substantial branch management and machine workflows give that contribution operational context. Customer availability is a meaningful supporting experience.

Success means demonstrating connected hardware and software, continuing local monitoring through an internet outage, and collecting repeatable evaluation results. Targets in Section 9 are acceptance goals; none are claims about current performance. The contribution is evaluated as an engineering prototype, without assuming a novel research algorithm or a commercial rollout.

### 1.1 Users and client strategy

- **Owner:** Oversees the business and all branches, manages staff, and reviews incidents and reports.
- **Branch manager:** Runs assigned branches and coordinates incident response and maintenance.
- **Machine maintenance:** Inspects, services, and performs test cycle runs (`start`/`pause`/`resume`/`stop`) on machines in assigned branches, without revenue, pricing, or program-setting writes.
- **LPG maintenance:** Inspects and services LPG/environment assets of assigned branches, without financial views or machine controls.
- **Customer:** Plans a visit using public branch and machine information and may submit a machine problem report, without an account.

Owners, branch managers, and both maintenance specialties use one responsive **Next.js web application and installable operator PWA**. Customers receive a distinct **Flutter application**. Both consume the same cloud FastAPI contracts. Operator authentication uses Supabase Auth; cloud application records live in Supabase PostgreSQL. Each organization has isolated branches and personnel; an account has one organization-wide role and belongs to one organization. The operator mobile experience is a PWA, not a separate Flutter app or Android APK.

Android is the required mobile acceptance platform. iOS compatibility considerations are documented, but support is not claimed without device testing.

## 2. Submission scope and current state

### 2.1 Priorities

| Priority | Required capabilities |
|---|---|
| Core — required | ESP32 acquisition, local MQTT, Pi processing, durable MariaDB storage, cloud synchronization to Supabase PostgreSQL, calibrated weighing, relative gas/environment alerts, incident lifecycle, Supabase Auth and email confirmation, organization isolation and current permissions |
| Supporting — also required | Owner/personnel registration and approval, branch/personnel/device management, interactive map and location setup, separated washer/dryer/combined-machine views, simulator controls/programs, maintenance assignments, guest machine-problem intake and operator customer-report triage, operator PWA with background push and honest offline state, Flutter customer discovery/availability, event-derived reports |
| Extensions | QR provisioning, WebSockets, predictive depletion estimates, additional physical weighing channels, iOS acceptance, richer utility analysis, broader offline branch workspace |
| Excluded from submission requirements | Payments, reservations, customer accounts, automatic customer report updates, report photo attachments, platform-admin UI, native operator app, automatic physical gas shutoff, door-unlock overrides, full offline branch dashboards, full firmware-program authoring, permanent organization deletion, self-service reopening, mandatory live-vendor integration |

Required supporting capabilities cannot be silently reclassified as optional to meet the deadline. Review material scope changes against this document.

### 2.2 Demonstration boundary

Use one available Raspberry Pi 5, one ESP32 sensor node, and **one physical HX711/load-cell weighing station** evaluated with known test masses. Include MQ-6 and DHT22 readings, with conditioning and validity handled explicitly. Additional cylinders and all laundry machines are simulated and visibly identified.

Demonstrate two branches in a primary organization: one instrumented branch and one simulated branch. Use a separate organization/account fixture for tenant-isolation tests; a second physical deployment is not required. The second branch may use a simulated gateway process on existing hardware, with its own branch-scoped identity; a second physical Pi is not required. Include available, running, and faulted machine scenarios, capacity differences, and independent washer/dryer availability.

Cylinder count, rated fuel capacity, and test-station mass range are configurable. Commission four positions per branch by default; owners manage hardware configuration, while the LPG operations page has no casual Add Tank action. A small physical test rig is not evidence of successful weighing of a full industrial cylinder. Examples of 50 kg fuel capacity do not define gross cylinder mass or the load cell's rating.

### 2.3 Existing implementation versus target

| Component | Observed prototype | Work required |
|---|---|---|
| `backend/` | Verified onboarding/branch APIs and repository gateway pairing, discovery and sync code exist. Migration 004 was applied to the configured Supabase project on 2026-11-01 after an isolated schema check and local backup; its six tables have RLS and revoked browser grants. Render's deployed revision is unverified | Complete database-backed pairing/sync authorization and replay checks, then deploy and verify Render; migrate remaining operational projections, commands, incidents and reports |
| `frontend-web/` | Supabase SSR authentication, automatic post-login onboarding, owner request review, and a Branches screen/creation flow using protected FastAPI data; branch operational detail and `/dashboard` remain gated | Verify live owner branch flow, then build full role-specific operations, incident/report triage and PWA/push |
| `mobile-app/mobile-app/` | Converted to anonymous cross-company SpinSense customer Flutter app (`DiscoveryScreen`, `BranchDetailScreen`, `ReportProblemScreen`, `PublicApiService`, `LocationService`) wired to Phase 1 public APIs (`public_customer.py`), with operator controls/MSU mocks removed (`flutter analyze` and mocked `flutter test` pass) | Verify live Android device/AVD runtime (GPS permissions, OSM tile network loading, external Maps directions, Render HTTPS backend) for S-13, S-27, and S-29 acceptance |
| `firmware/esp32-lpg-monitor/` | Repository source now uses an ignored local credential header, stable broker identity/topic, boot sequence and explicit invalid DHT values; a placeholder-only PlatformIO build succeeded | Provision real local credentials and branch identity, upload during reviewed cutover, then measure acquisition, reconnects, calibration and transport on hardware |
| `pi5/` | The paired physical Pi has authenticated MQTT, MariaDB and HTTPS sync. A short WAN interruption and a sync-service pause reconciled committed records; neither meets the 30-minute target. The owner reviewed the separate-staff-login, read-only local dashboard with Overview, Machines and LPG & Safety views. Its gateway-scoped multi-device registry and local uncommissioned-device diagnostic list were installed on 2026-11-12; focused checks passed, but a new live MQTT discovery has not yet been exercised. See the [runbook](../pi5/DEPLOYMENT.md) | Verify a newly provisioned MQTT identity through approval and post-approval telemetry, then implement simulator commands, edge incidents and the remaining physical/outage evaluations |
| Vendor integration | Broker example and information request exist | Confirm payloads, addressing, commands, ACKs, fault catalogue, and network capabilities before enabling real integration |

**Local simulator implementation checkpoint:** The repository has a Pi-only MariaDB command queue, MQTT dispatcher and local staff controls. On 2026-11-12, migration 003 was applied to the live Pi after a private backup and migration rehearsal. On 2026-11-13, the Python washer simulator was stopped and disabled after its SQLite state was backed up; the ESP32 terminal was flashed as `washer-sim-01`. An approved, gateway-scoped 15-second presence heartbeat now updates one MariaDB current-state row without adding periodic telemetry history. A dashboard START received a correlated ESP32 success result and produced a normally completed 60-second Standard cycle in MariaDB. A later physical Quick-button QR checkout produced an acknowledged START and a normally completed 30-second Quick cycle. The prior washer history remains intact. Cloud migration 005 passed a rollback-only Supabase PostgreSQL rehearsal and was applied to the existing project on 2026-11-14; both tables have RLS and no browser-role table grants. The matching API revision was fast-forwarded to GitHub `master` and deployed to Render. The revised Pi sync worker was installed and restarted; fresh washer presence reached the cloud current-state table. An owner web START reached Render, was dispatched by the Pi, returned correlated success, and produced a completed 60-second Standard cycle. The TFT initially appeared frozen because its animation loop was gated on QR checkout. A corrected firmware upload and owner web Quick START then showed a moving drum and decreasing countdown; the cloud result succeeded and the Pi recorded one completed 30-second Quick cycle. `test branch 3` was closed after both tests. This is evidence for the cloud command path, but does not yet complete every FM-04 or S-10 acceptance condition.

**Recorded simulator statistics slice:** Repository code defines separate Quick/Standard settings, durable completed/aborted cycle events, actual running seconds, and per-machine local chart projections. On 2026-11-13, migration 004 and matching MQTT permissions were applied to the live Pi after a private backup and isolated restore rehearsal. The five Pi services were active after restart. A one-time run produced four completed `washer-sim-01` cycles; an independent MariaDB/API check returned 30 running seconds and RM 20.00 estimated revenue. Estimated revenue sums each normally completed cycle's saved price; STOP records a separate stopped outcome and its running time without claiming completion or payment. Daily statistics use Malaysia calendar dates and split running time across midnight. Existing telemetry is not retroactively counted. The generated three-day example is removed; only recorded simulator cycles appear in the Pi statistics view. A subsequent cloud statistics implementation adds gateway-authenticated, acknowledged cycle backfill and an owner/assigned-manager-only web chart. On 2026-11-15, Supabase migration 006 was applied after a schema catalog snapshot and rollback-only rehearsal; both new tables have RLS and no browser-role grants. Pi migration 008 was rehearsed on a disposable database and applied after a private backup. The matching API was deployed to Render and the Pi sync worker restarted. All 27 prior cycles received explicit cloud acknowledgements without duplicate cloud rows or rejections. The protected owner projection returned 25 completed cycles, 841 running seconds and RM 116.00 estimated revenue for the week/month window. The Next.js chart connection passed a build and focused unit checks; an authenticated browser walkthrough remains unverified. No payment reporting is claimed.

**Daily runtime rollout checkpoint, 2026-11-13:** Migration 005 was rehearsed on a restored Pi database, then applied live after private MariaDB and simulator SQLite backups. A local START→STOP verification through the command path persisted one stopped cycle and four running seconds; the protected API returned four completed cycles, one stopped cycle, 34 running seconds and RM 20.00 estimated revenue. All affected Pi services remained active. The browser modal passed local responsive checks, but this does not establish cloud analytics, physical vendor integration or payment revenue.

**Machine-state sync correction, 2026-11-15:** The first cycle-backfill worker transfer replaced a Pi-only machine presence and cloud-command implementation that had not been merged into the repository. The cloud latest-state row became stale while the Pi still showed an idle washer. The previous Pi worker was restored, then its presence and command paths were merged with acknowledged cycle sync and deployed together. The protected owner machine-state response subsequently returned a fresh idle `washer-sim-01` and three saved programs; all 27 cycle records remained in cloud history. The owner subsequently confirmed that the refreshed Next.js view showed fresh IDLE state and all three saved programs; no new machine cycle was started.

**Optional physical checkout demonstration:** A separate ESP32/ST7789V terminal and Pi-local phone page demonstrate selecting a saved washer program, displaying a short-lived QR, recording a clearly simulated checkout confirmation, and starting the approved simulator through the existing durable MQTT command queue. The Pi must verify program identity and saved price at confirmation and the simulator must acknowledge START; scanning alone does not start a cycle. A Back action may expire only an unpaid checkout before returning to program selection; it cannot cancel a confirmed START or running cycle. Demo confirmations are separate from completed-cycle estimated revenue and do not represent bank or e-wallet transactions. This extension is not a submission dependency, a real payment integration, or evidence that FM-04's cloud command path is complete. The later checkpoints below record the physical demonstration.

**Pi checkout rollout checkpoint, 2026-11-13:** Migration 006 was rehearsed against a restored, separate MariaDB database after a private dump; five existing cycle rows were preserved. It was then applied to live `edge_iot` without changing those cycles. The Pi dashboard/simulator files were backed up and the updated services restarted. The protected `/demo/new` route redirects unauthenticated requests, `/api/health` reports a connected database, and seven existing Pi services remain active. The QR page initially returned HTTP 500 because `qrcode` had been installed in a different Pi venv; it was then installed in the dashboard unit's actual `staging-20261101/venv`, and an isolated Flask check returned HTTP 200 for the QR SVG. An isolated MariaDB checkout test confirmed that retrying the same simulated payment creates exactly one queued START command. The later live phone result is recorded below; no paid revenue is claimed.

**Phone checkout verification in progress:** A fresh QR rendered and the phone showed the correct washer, Quick program and MYR amount. Its first confirmation was rejected at the guest form boundary as an invalid request. A corrected CSRF check now accepts a valid session token when the browser omits `Origin`, while rejecting a present foreign origin; this passed an isolated Flask/MariaDB checkout test. The corrected dashboard service restarted at 17:02 Malaysia time and all seven Pi services were active with a connected database. A repeated phone confirmation and resulting live cycle remain unverified.

**Phone confirmation correction:** A second live scan still returned `Invalid checkout request`; the precise browser-side cause was not observed. The guest demo form now signs its token from the checkout capability and Pi server secret, so the POST does not depend on a browser cookie or Origin header. An isolated Pi test denied a forged form token and accepted a valid cookie-free confirmation once with HTTP 303. This revised dashboard file is installed but awaits a service restart and a fresh phone confirmation. Staff login and staff CSRF behavior are unchanged.

**Phone demo verified, 2026-11-13:** After the final dashboard restart, a fresh Quick QR displayed the correct washer, program and RM amount on a phone joined to the Pi access point. Pressing **Complete demo payment** returned “Machine start acknowledged.” Read-only Pi checks found one confirmed demo checkout, one succeeded START command, and a new normally completed Quick cycle recorded with its saved RM 4.00 rate and 30 running seconds. The checkout command was issued at 10:03:39 UTC, its result arrived at 10:03:39 UTC, and the matching washer cycle started at 10:03:39 UTC and finished at 10:04:08 UTC. All seven existing Pi services were active. This demonstrates simulated confirmation and local machine activation, not collected payment or the cloud command flow.

**Physical terminal installation checkpoint, 2026-11-13:** The spare ESP32/ST7789V terminal firmware compiled and uploaded over USB. Its separate MQTT account and Pi bridge service were installed; the Pi access point observed the spare ESP32 after flashing. The display, button-to-checkout request, on-screen QR, phone confirmation, and command-result display remain to be verified together. No real payment capability is claimed.

**Terminal checkout demonstrated, 2026-11-13:** A landscape Standard QR was shown on the spare TFT; a phone on the Pi access point completed the demo confirmation. The corresponding START succeeded and a normally completed 60-second Standard cycle was recorded with its saved RM 6.00 rate. A later Standard cycle displayed a rotating drum and changing countdown while the simulator reported `RUNNING`. Physical button wiring is not yet reliable, so selection was triggered through a direct GPIO33-to-GND jumper test. Repeated stale Wi-Fi associations after terminal resets still require investigation. This remains a local simulated payment demonstration without funds transfer.

**Physical Standard button verified, 2026-11-13:** Correcting the GND connection to the button's `F15` contact allowed a physical Standard press to create the checkout. A phone confirmation produced one succeeded START and a completed 60-second Standard cycle with the TFT drum animation and countdown. Quick-button wiring and terminal reconnection after reset are still unverified.

**Both physical program buttons verified, 2026-11-13:** Quick was rewired to use GPIO32 at the `E3/A3` row and the `F5/J5` contact joined to the working ground row. A physical Quick press produced a QR; phone confirmation produced one succeeded START and a completed 30-second Quick cycle with its saved RM 4.00 rate. All eight checked Pi services were active afterward. The terminal's reconnect behavior needs a longer restart test because earlier resets intermittently left a stale Wi-Fi association. This remains a local demo confirmation, not collected payment.

**Terminal completion display verified, 2026-11-13:** The physical terminal held a fresh Quick QR for more than 15 seconds, then showed its running countdown, “Wash complete!” after the recorded normal finish, and Choose program about five seconds later. A Pi record check matched the confirmed checkout to one succeeded START and a completed 30-second Quick cycle at the saved RM 4.00 rate. The firmware was corrected to treat absent cycle outcomes as absent, preventing a premature QR-screen reset. This is a Pi-local simulator demonstration; repeated terminal reconnection and cloud command delivery remain unverified.

**Back button verified, 2026-11-13:** The wired GPIO25 button cancelled an unpaid Quick QR through the Pi bridge and returned the TFT to Choose program. A subsequent Standard press created a fresh checkout, which Back also cancelled. Pi records showed zero active checkouts and no additional START commands after the two cancellations. Seven focused tests and an isolated MariaDB check covered checkout expiry, retry, foreign-gateway isolation, and rejection of a cancelled token. A confirmed checkout or running cycle remains outside Back's control. The old QR was not separately opened on a phone after cancellation.

Repository observations were refreshed on 2026-10-27. Phase 1 used the public Supabase configuration already present locally. A read-only Auth-settings request returned HTTP 200 with email signup enabled and confirmation required. The initial Phase 2 migration has since been applied to the existing Supabase project; five tables, enabled RLS, and revoked direct `anon`/`authenticated` table grants were verified. The existing confirmed owner account completed onboarding: one active organization, an active owner membership and `app_metadata.role=owner` were observed. Email delivery and redirect allowlists/templates remain unverified. Local setup does not establish full operational authorization or physical-system acceptance.

**Registration boundary:** Owner signup retains `full_name`, `phone` and an untrusted `onboarding_intent` (`kind: owner`, `organization_name`) in Auth user metadata, without an application role. Personnel intent uses `kind: personnel` and `organization_id`; its form and server action require the real directory. Password registration accepts 8–128 characters, with Supabase's stronger configured rules taking precedence; passwords/confirmation never enter metadata or application storage.

**Phase 2 setup boundary:** FastAPI exposes `GET/POST /onboarding`, `GET /me`, `GET /public/organizations`, and owner-scoped `GET /join-requests` plus `POST /join-requests/{id}/decision`. It verifies confirmed Supabase identity and current database records, freezes the accepted registration intent, and withholds operational grants while provisional role metadata synchronization is incomplete. Approval yields `approved_unassigned`; no persistent branch/assignment operation is included. The initial migration in `backend/migrations/001_onboarding.sql` was applied transactionally after checking the target tables were absent. Local FastAPI and Next.js were run during setup with ignored local configuration; this does not claim they are currently running. The user's owner setup reached `Organization ready`; a read-only database check confirmed one active organization, active owner membership and server-managed owner role. The first write exceeded the former eight-second web timeout but committed successfully; the web now allows a longer write timeout and labels uncertain outcomes so clients refresh status before retrying. A second live write was not performed. Legacy private, command and ingestion prototype routes return HTTP 410 pending their own migration.

**Branch directory slice:** `backend/migrations/002_branches.sql` was applied transactionally to the existing Supabase project after a table/constraint preflight. A separate post-commit check found zero branch/assignment rows, RLS enabled on both new tables and no direct `anon`/`authenticated` table grants. FastAPI `GET/POST /branches` and `GET /branches/manager-options` check verified identity and current organization membership. Owners receive their own organization branches plus recorded branch/personnel/request counts; personnel receive only assigned branches and no organization summary. A create request carries a stable UUID for retry, validates an active owner or approved branch manager as primary manager, and commits the branch with that person's assignment; an approved-unassigned manager becomes active in that same transaction. New branches currently begin with `service_status=closed` and carry no invented machines, fuel readings or incident data. Separate public publication, structured hours and organization-logo controls are planned, not part of migration 002. The Next.js organization Branches page and dedicated branch creation flow consume these APIs. Manual coordinates or an unset map location are supported; the geocoding proxy, branch edits/handover, general personnel assignment management, notifications, analytics and operational branch detail remain future work. Existing `/dashboard` and branch operational routes stay gated.

**Current owner entry:** Following required email confirmation and fresh Supabase login, the web server reads FastAPI membership state and automatically retries idempotent onboarding when incomplete. A current active owner goes directly to `/branches`; active assigned personnel also enter `/branches`. Pending, rejected, approved-unassigned, deactivated or unresolved users see `/membership-status`. A timed-out onboarding write is reconciled with a fresh read before navigation. Active users who revisit the status route return to an available Branches destination; links to still-gated routes fall back to `/branches`. This changes navigation, not the backend permission boundary.

These observations are not security or runtime acceptance results. Existing prototype behavior does not override target requirements.

## 3. Capability map

These are logical boundaries within the monorepo, not a requirement to introduce microservices. Existing module IDs remain stable; `customer-reporting` is the added operator-triage capability.

| Module ID | Responsibility | Depends on |
|---|---|---|
| `access-and-branches` | Supabase identities/onboarding, organizations, memberships, accounts, branch/personnel/device registration and permissions | — |
| `telemetry-ingestion` | MQTT normalization, durable observations, synchronization, organization/branch binding and freshness | `access-and-branches` |
| `fleet-management` | Washer/dryer/combined-machine state, supported programs/settings/commands, faults and service records | `telemetry-ingestion` |
| `fuel-and-environment` | Weight calibration, fuel estimates, commissioned positions, cylinder replacement and shared environment | `telemetry-ingestion` |
| `incident-management` | Local condition episodes, scoped inbox/push, acknowledgement, specialist work and resolution history | `fleet-management`, `fuel-and-environment` |
| `customer-availability` | Public cross-company branch map/list, search, opening hours, machine availability/countdowns and freshness; separate Flutter consumer | `access-and-branches`, `fleet-management` |
| `customer-reporting` | Guest machine-problem intake plus operator report list/detail, investigation, incident/work links and reasoned resolution/dismissal | `access-and-branches`, `incident-management` |
| `reporting` | Scoped operational history, unique cycle/report totals, recorded usage and labeled estimates | `incident-management`, `customer-reporting` |

**Dependency order:** access/organizations → ingestion → fleet/fuel → incidents → guest report intake and staff triage → reporting. Customer availability consumes published branch and fleet data independently. Composite screens consume these providers without making identity or ingestion depend on their consumers. Backend provider contracts remain shared with clients.

## 4. Permissions and journeys

### 4.1 Organizations and authoritative roles

Support multiple isolated organizations. A business owner creates an organization through verified onboarding. Personnel request membership in one active organization and cannot change organizations through Account. Each approved account has one role across its assigned branches: `owner`, `branch_manager`, `machine_maintenance` or `lpg_maintenance`. The owner can serve as a branch's primary manager without changing their owner role.

Store the application role in server-managed `app_metadata.role`. Pending/incomplete onboarding has no privileged role. Protected membership records hold the authoritative role, account/organization activity, approval and branch assignments; JWT metadata is a synchronized projection, not the authority for current access. See Section 5.6.

Authorization checks the organization, role, domain and target resource on every protected API request, including IDs in bodies and direct links. Lists, notifications, statistics and map markers must be filtered by the provider before reaching the client. Hidden navigation is not authorization.

| Action/data | Owner | Branch manager | Machine maintenance | LPG maintenance | Customer |
|---|---|---|---|---|---|
| Organization details, join approval, organization-wide roles and branch assignments | Own organization | No | No | No | No |
| Branch creation/details, hardware positions, gateway registration | Own organization | No | No | No | No |
| Branch Overview | All own branches | Assigned branches | No | No | Public branch projection only |
| Machine area | Manage | Manage assigned branches | Diagnostics/service in assigned branches | No | Public availability only |
| LPG & Safety | Manage | Manage assigned branches | No | Diagnostics/service in assigned branches | No |
| Cycle controls/program and supported setting changes | Yes | Assigned branches | Test cycle controls (`start`/`pause`/`resume`/`stop`) & read-only settings; no pricing/setting writes | No machine access | No |
| Cylinder replacement/calibration | Yes | Assigned branches | No | Assigned branches, within supported service capability | No |
| Analytics & Revenue | Own organization/branches | Assigned branch analytics only | No | No | No |
| Customer Reports page / intake | Triage | Assigned-branch triage | Relevant work context only | No | Submit a guest machine report; no staff queue or contact-directory access |
| Branch Personnel | Manage | **View-only, assigned branches** | No | No | No |
| Relevant incidents/service notes | Own organization | Assigned branches | Machine domain in assigned branches | LPG/environment domain in assigned branches | No |
| Work assignment | Eligible existing personnel | Eligible personnel already assigned to that branch | Cannot assign staff/tasks to others | Cannot assign staff/tasks to others | No |
| Personal Account | Own account | Own account | Own account | Own account | No operator account |

Specialists may inspect their whole permitted area in an assigned branch; access is not limited to the assets in their task list. They cannot read financial data or the other specialty's area. Task progress remains editable by its assignee or authorized owner/manager. Managers' read-only Branch Personnel view shows active assigned members and relevant business contacts/roles for that branch, not organization-wide membership lists, other-branch assignments, pending requests or staffing actions.

### 4.2 Registration, confirmation and onboarding

```text
Choose owner/personnel registration → Supabase email/password signup
    → check-email / resend → email confirmation → return to login
    → verified Supabase sign-in → idempotent FastAPI onboarding
       Owner: create organization/membership → Branches (possibly empty)
       Personnel: create join request → Pending approval
           → owner approves role → Unassigned or assigned branch list
```

Both registration forms collect name, email, phone, password and password confirmation. Owner signup also collects organization name; personnel choose an active organization by public display name/identifier. The directory reveals no personnel, private contacts, credentials or operational data.

Email confirmation establishes identity, not an owner role or approved personnel membership. Unverified users stay in the confirmation flow. Show confirmation success, invalid/expired link, resend success/rate-limit/error and retry states. Consume provider-required callback tokens safely, remove them from the destination URL, and redact them from logs. A confirmation callback returns to login as specified; it must not send an unapproved user into branch operations.

An authenticated FastAPI onboarding operation validates the registration intent and creates the organization/owner membership or personnel request exactly once. Auth signup and business provisioning are distinct outcomes. Preserve a resumable draft/intent and show incomplete-onboarding retry if a network or provisioning step fails; retry cannot create duplicate organizations, memberships or requests. Client-supplied role/organization metadata is never an authorization grant.

Personnel membership states are pending, rejected, approved-unassigned and approved-assigned; account deactivation is a separate blocking state. Pending/rejected users see their own sanitized status and Account, without organization operations. Owners may approve with a role and no branch assignments; this is a valid unassigned state. Approval without assignment does not grant a list of unrelated branches. Rejection remains explicit and cannot be bypassed through a forged role or repeated registration.

### 4.3 Canonical routes and navigation

| Route | Flow / permitted entry |
|---|---|
| `/login` | Email/password; real errors; safe internal return destination after verified login/onboarding |
| `/register` | Choose owner or personnel |
| `/register/owner`; `/register/personnel` | Separate signup forms |
| `/auth/confirm`; `/check-email` | Confirmation callback and confirmation/resend status; no operational privileges |
| `/membership-status` | Incomplete onboarding, pending/rejected membership, or approval refresh |
| `/branches` | Owner organization overview or personnel's permitted branch list |
| `/personnel` | Owner-only organization details, public logo branding, permissions summary, join-request approval, and personnel management |
| `/account` | Own editable profile/credentials and device Web Push preferences (strictly personal; organization settings live on `/personnel`) |
| `/branches/new` | Owner-only branch setup page |
| `/branches/{branchId}/hardware-setup` | Owner pairs/confirms the branch Pi and approves discovered devices; assigned manager sees non-secret status only |
| `/branches/{branchId}` | Owner/manager → overview; machine maintenance → machines; LPG maintenance → lpg |
| `/branches/{branchId}/overview` | Owner and assigned manager |
| `/branches/{branchId}/machines` | Owner, assigned manager and assigned machine specialist |
| `/branches/{branchId}/machines/{machineId}` | Machine detail; `tab=state`, `tab=programs` or `tab=parameters`; permitted machine readers only |
| `/branches/{branchId}/lpg` | Owner, assigned manager and assigned LPG specialist |
| `/branches/{branchId}/analytics` | Analytics & Revenue; owner/assigned manager |
| `/branches/{branchId}/customer-reports`; `/branches/{branchId}/customer-reports/{reportId}` | Owner, assigned manager and assigned machine maintenance crew (`machine_maintenance`) report list/detail (washers and dryers only; `lpg_maintenance` excluded) |
| `/branches/{branchId}/personnel` | Owner manage; assigned manager view-only |
| `/branches/{branchId}/details` | Owner-only branch details/hardware configuration |
| `/branches/{branchId}/incidents/{incidentId}` | Permission/domain-aware incident detail entered from notifications/push/work links |

Owners see top navigation **Branches · Personnel · Account**. Approved personnel see **Branches · Account**. Pending users receive approval/status navigation and their own Account. Branch navigation contains only allowed destinations from Section 4.1, including managers' read-only Branch Personnel. A known forbidden destination is rejected, not rendered and hidden afterward.

Notifications appear above the relevant organization/branch/area content. Owners see all relevant incidents in their organization; personnel see only permitted branches/domains. Clicking one preserves context and opens the relevant authorized incident/asset. A signed-out notification deep link returns to its safe internal destination after login only if current permissions allow it. Browser back, direct reload, expired sessions, revoked access and unknown IDs have explicit outcomes.

### 4.4 Screen and operational journeys

**Organization Branches.** Owners see scoped notifications, summary counts, interactive map/list, Create Branch, and compact analytics with daily/weekly/monthly context. Personnel see relevant notifications and only assigned map/list entries, without organization-wide statistics or financial charts. Counts use unique current authorized records: active approved personnel exclude the owner, pending requests and deactivated accounts; pending requests have a separately labeled queue count. Zero branches/assignments produce genuine empty states, not fixture branches, invented coordinates or a failed-request-as-empty state.

**Branch setup.** A dedicated, mobile-friendly page collects branch identity, address/contact/hours and location; then primary manager; then review/create. The owner is the default primary manager. Other eligible choices are approved active branch managers in that organization. Never silently promote a maintenance member through this picker. Require one primary manager; review a replacement (including the owner) for every affected branch before deactivation or role change removes its current manager. After the branch is saved, continue to resumable hardware setup for Pi pairing and device approval; do not put a pairing-code field in the unsaved form. A failed or skipped pairing does not undo branch creation or silently open service. Branch Details supplies later edits; managers cannot change identity or staffing.

**Branch Overview and analytics.** Show branch name/address, scoped incidents, unique machine/personnel/report counts, and compact resource/cycle/revenue summaries. Analytics & Revenue supplies detailed daily/weekly/monthly charts, source labels, data coverage and estimates. Personnel here means branch-assigned active personnel, with the owner shown separately as primary manager when applicable. Managers see only assigned branch analytics; maintenance receives no financial response, even if a chart would be hidden. Stored timestamps remain UTC; period labels use the organization's business timezone, defaulting to Asia/Kuala_Lumpur.

**Machine area.** Provide Washer, Dryer and Washer/Dryer categories. Responsive cards show name, type/capacity, consistent SVG, true state, an `Attention!` badge when unresolved incidents are tied to the unit, remaining cycle estimate and a modal entry point (`Details & parameters`) with invalid/offline states explained. Four columns may be used on wide screens when the content fits; do not force clipping. Selecting a card opens a near-full desktop modal or full-screen mobile detail with an immediate active-incident warning banner (`Machine has {N} active incident(s). View Incidents` → `/branches/{branchId}/incidents`) below the header when unresolved incidents exist, plus State & Diagnostics (including the **Machine Testing** cycle controls for owners, managers, and machine maintenance with an explicit clear-machine safety confirmation before `start`), Programs and Parameters. The route records machine/tab selection; close/back restores branch filters and scroll, while direct reload remains usable as a standalone detail view. Essential diagnostics and service records belong within State without inline placeholder disclaimers; maintenance sees no income charts, pricing fields, or program-setting writes. Putting a machine into maintenance follows a single-step completion flow: from idle or faulted state, staff open the unified maintenance modal, switch the unit into maintenance mode, perform repairs, enter the crew name, error/service code, and tasks conducted, and press the single Complete Service & Return Online button—which commits the completed maintenance log, sends `clear_fault` to return the washer/dryer from maintenance mode back to idle operation, and (when the machine entered maintenance from an active `machine_fault` breakdown) automatically resolves that machine's active incident using the technician's name, role, and repair log once the gateway confirms return to idle (zero duplicate incident resolution step). Routine preventive maintenance on an idle machine never links to or creates incidents, and all maintenance logs across all equipment domains are strictly manual-only—never auto-generated by background command completions.

State includes supported phase/time/temperature/RPM plus usage/cycle history; income is owner/manager only and labeled as an estimate when appropriate. Programs lists provider-supported programs/prices. Owners/managers may request supported idle-machine program/settings changes; maintenance reads supported machine information without pricing/settings writes. Existing assessed simulator fields are price, duration, target temperature, washer water level and spin speed. Combined programs expose only supported wash/dry fields; door state is observation-only. Unverified parameters remain unavailable with a reason. The brief's unspecified larger vendor catalogue and full firmware-program authoring are not claimed implemented.

**LPG & Safety.** Show area-specific incidents, per-position fuel/status/replacement cards (with an `Attention!` badge and full-width `This device has {N} active incident(s). View incidents` warning banner directly below the card header whenever unresolved incidents exist on that node), and shared gas/temperature/humidity readings separately. Default to four commissioned positions, configurable only through owner hardware setup; there is no casual operational Add Tank action. If an aggregate fuel percentage is supplied, weight it by valid corresponding capacities and state the measurement coverage; do not sum percentages. Do not sum PPM or imply per-cylinder leak localization from a shared sensor. Because the LPG edge node monitors an enclosed fireproof cylinder room feeding gas dryers, `>= 3` consecutive valid samples (`~15s`) above `gas_warn_ppm` open a `Warning` incident (`GAS_WARNING`): brief bursts (`< 60s`) that drop back below hysteresis recovery transition cleanly to `Cleared` for technician inspection, whereas sustained elevated readings (`>= 60s` continuously above threshold or immediate `>= gas_crit_ppm`) automatically escalate that same incident in place to `Critical` (`GAS_CRITICAL` — imminent fire and explosion hazard) with periodic live peak/current PPM and duration heartbeats and lock resolution until external gas shutoff and ventilation bring readings safely below threshold. Preserve measured gross/tare/net distinctions, source/quality labels and the gateway-confirmed replacement workflow. All LPG node maintenance actions use a single unified maintenance modal entry point on each cylinder card (replacing separate standalone tank-swap and gas-recalibration buttons/modals): staff put the node into maintenance mode (pausing safety/fuel alerts while work proceeds), choose `Gas Calibration`, `Set Tare Weight`, or `Swap Tank` (plus `Incident Inspection` when opened from an active incident), use the dedicated configuration module displayed above the service log section when `Gas Calibration` or `Set Tare Weight` is selected, record their service tasks, and press the single Complete Service & Return Online button to manually log completed work and resume normal LPG operation without any automatic duplicate log generation or implicit incident linking.

**Customer discovery.** The Flutter app opens without registration to a branded map and synchronized list of published branches across active organizations. Search the SpinSense directory by company, branch or city; filter by company, machine type/capacity/availability and regular open-now state. Company logo markers have initials fallbacks; branches without coordinates remain in the list. Optional Near me requests foreground location only when tapped, and directions open an external navigation app. Branch detail shows published address, schedule/timezone, service status and separated washer/dryer/combined-machine availability. Machine detail is read-only with capacity, configured price/currency, valid countdown estimate, source kind, last update, and an opt-in **Notify me when finished** local cycle-completion watcher (enabled only when a machine is `In use`, polling public availability rather than triggering on blind zero countdowns; native Android APK runs background foreground-service alerts while hosted Web demo builds notify via in-app banners and optional Browser Notifications while the tab remains open). A tile/location failure does not hide the list or prompt for an account. No public Nominatim search is required.

**Customer reports.** A customer can submit a problem for a specific published machine from its detail view, without an account. The form collects a category and required description; optional name and one email or phone contact channel require a clear privacy notice and consent for manual staff follow-up. It returns a receipt reference after durable commit, without promising automatic updates. Owner, assigned branch manager, and assigned machine maintenance crew (`machine_maintenance`) can open the protected branch Reports portal, structured into **Ongoing Reports** (`received`, `investigating`) and **Report History / Resolved Reports** (`resolved`, `dismissed`). Customer reports apply strictly to washers and dryers (`lpg_maintenance` cannot access customer reports, as LPG hazards/activity are reported solely via edge nodes and sensors). Staff investigate with notes, flag or coordinate `machine_maintenance` work, and resolve or dismiss with a reason. Status is received → investigating → resolved/dismissed; work assignment is separate. Reporter contact is restricted to owner/assigned manager, including in specialist work context. A report is an unverified service observation, not an edge-detected physical condition. Unavailable intake differs from an empty queue, and test reports remain labeled simulated.

### 4.5 Personnel, Account and organization lifecycle

The owner Personnel page has pending requests, active personnel and inactive accounts, with name, email, phone, organization-wide role and assignments. Approval/role changes are server-authorized. Role changes affect all assigned branches and show that impact before confirmation; validate primary-manager handover and task eligibility. Managers can only view the assigned branch's limited personnel list.

Removing personnel deactivates the whole account and its memberships/operational access, revokes affected push subscriptions and clears client protected state when the change is detected. Retain history and open work for authorized reassignment; do not auto-resolve incidents. Re-registration with the same identity or edited metadata cannot bypass deactivation. The organization owner can explicitly reactivate a previously associated account in an active organization; review role and branch assignments rather than restoring old grants blindly.

Account permits own name/phone edits and Supabase-managed email/password changes. Sensitive changes require re-authentication and Supabase confirmation where applicable. Personnel organization/role are read-only here; no direct organization switch is offered. Pending personnel can edit their own permitted profile without gaining business access.

Organization closure requires owner re-authentication, exact organization-name confirmation, and a review of affected access. Deactivate the organization and affected operational accounts/memberships; hide it from new join selection, disable gateway cloud access/push and reject new operations. Fail not-yet-dispatched commands with a closure reason; do not claim already-dispatched physical actions have been stopped. Preserve records and unresolved work for history. Closure must not be labeled permanent data deletion. Permanent erasure, owner transfer and self-service reopening are outside this version; no platform-admin UI is required.

### 4.6 PWA and integration behavior

Require Android-installable operator PWA, scoped background push and authenticated incident links. Cache only the application shell/static assets, not protected API responses, Supabase credentials/session material, personnel/financial payloads or map tiles for offline use. Use Supabase's supported session handling rather than a service-worker session cache.

Already-loaded current-session data may remain in memory during loss of connectivity, visibly stale with its last update and unavailable actions. After offline restart, show the cached shell/offline fallback; no persistent protected workspace or offline login is promised. Do not queue cycle, configuration, replacement, staffing or other operational writes offline. On detected expiry/revocation, account change or organization-context change, clear protected in-memory state and affected subscriptions; authorize again after reconnect. An offline client cannot know a remote revocation instantly, and stale display is never authority for a new action.

Use real provider-confirmed results. Show loading, empty, request failure, validation failure, unauthorized, unsupported, stale, offline, simulated, pending, expired and unknown states distinctly. An API failure cannot become successful mock login or fixture mutation. The [design guide](DESIGN.md) owns the dark Tailwind presentation and narrow Leaflet exception; no frontend implementation is part of this revision.

### 4.7 Web/PWA flow requirements

| ID | Requirement and acceptance condition | Owning capability |
|---|---|---|
| WF-01 | Follow the signup → email confirmation → login → retryable onboarding/status flow, without opening operations before current approval/activity checks pass. | `access-and-branches` |
| WF-02 | Render role-filtered top/branch navigation, organization summaries and true empty/unassigned states; branch entry selects the permitted role destination. | `access-and-branches` |
| WF-03 | Preserve permitted route, branch, filters/tab and back/reload context; reject forbidden direct/push links and unsafe external return URLs. | `access-and-branches` |
| WF-04 | Supply dedicated branch details/location → primary manager → review/create → resumable hardware setup flow, including owner default, manager handover and a saved closed branch before pairing. | `access-and-branches` |
| WF-05 | Provide modal/full-screen machine detail, the three tabs, separated categories and type/capability-aware controls without maintenance financial access. | `fleet-management` |
| WF-06 | Present per-cylinder fuel/replacement separately from shared environmental readings and retain coverage/quality rather than inventing aggregate or localized PPM. | `fuel-and-environment` |
| WF-07 | Keep detailed analytics owner/manager-only and report triage separate from specialist work context and physical condition clearance. | `reporting`, `customer-reporting` |
| WF-08 | Meet the install/push/offline-shell/in-memory-stale behavior, with no persistent protected API cache or queued operational writes. | `incident-management`, `access-and-branches` |

## 5. Architecture

### 5.1 Telemetry and incident path

```text
HX711/load cell + MQ-6 + DHT22
    → GPIO/ADC/digital interfaces
ESP32: acquire readings, attach identity/quality, package JSON
    → local Wi-Fi / MQTT
Raspberry Pi 5: Mosquitto → Python edge service
    → MariaDB: observations + local condition/incident events + sync state
Python sync worker
    → outbound HTTPS batches
Cloud FastAPI on Render
    → Supabase PostgreSQL (cloud application system of record)
    → REST APIs → Next.js web/PWA on Vercel + Flutter customer app
    → background web push to authorized operator subscriptions
Next.js operator web/PWA ↔ Supabase Auth (email/password + verified SSR sessions)
    → Supabase access token → FastAPI (current membership/permission checks)
```

The Pi is authoritative for local fuel/environment condition evaluation and interprets simulator/vendor machine fault events locally. Cloud FastAPI mirrors those conditions and manages organization-scoped staff approval, acknowledgement, assignment, report triage, resolution, notifications, and reporting. Supabase Auth handles identity and credentials; all cloud application records are stored in Supabase PostgreSQL and routine business reads/writes remain behind FastAPI. Clients render shared results rather than calculating independent gas or incident severity. The existing project is the target Supabase deployment; no separate Render-hosted application database is required.

MariaDB uses transactional tables, such as InnoDB. Synchronization is an application protocol from local MariaDB to Supabase PostgreSQL through FastAPI, not database replication. Use durable cloud storage rather than a Render process's memory or temporary filesystem. Keep branch MQTT private; Pi/cloud communication is outbound HTTPS with certificate verification.

### 5.2 MQTT boundary

The project-owned namespace is `branches/{branch_id}/devices/{device_id}/{telemetry|commands|acks|status}`. JSON schemas and topic permissions must match registered devices. Use QoS 1 for project-owned telemetry and command/ACK messages, and handle duplicates at application level. Commands must not be retained for later unexpected delivery. Configure broker authentication, per-device topic access, persistence, stable subscriber identities, and reconnect behavior.

The namespace is a simulator/ESP32 contract, not a claimed vendor protocol. The vendor's observed `server/runstate` topic and unknown payloads require an adapter. Broker connectivity alone does not prove that a machine's telemetry or commands work; provisioning verifies an attributed, valid heartbeat or sample. A device's MQTT `CONNACK` is not machine application telemetry.

Branch creation commits its details and primary-manager assignment once, returns the branch ID, and leaves the branch closed with hardware setup incomplete. The owner then generates a short-lived, single-use code in that branch's resumable hardware setup and enters it on the Pi's protected local dashboard from the branch LAN. The Pi redeems it with FastAPI over outbound HTTPS; both dashboards display a matching short gateway fingerprint. Only an explicit owner confirmation activates the credential-to-branch binding. FastAPI derives organization and branch from that current binding, not a topic, header, or payload claim. The cloud browser does not call the Pi directly. Newly observed, attributable MQTT identities become pending device discoveries; only owner-approved devices can supply branch operational state. The first physical node is the LPG/environment source, while machines and the second gateway are simulated with separate identities. Gateway replacement/revocation preserves old record attribution and cannot silently transfer an unsynchronized backlog. See the [gateway and device onboarding blueprint](GATEWAY_DEVICE_ONBOARDING_PLAN.md) for the planned implementation sequence; the flow is not yet implemented.

### 5.3 Durable synchronization

1. Validate and normalize a sample; deduplicate its source identity. Persist the observation and resulting local condition/incident changes transactionally before considering it collected.
2. Store new records with `is_synced = 0`. The worker selects bounded pending batches and preserves record IDs across retries.
3. Cloud FastAPI authenticates the gateway, validates active organization/branch binding and schema, and commits accepted records to Supabase PostgreSQL before acknowledging them.
4. Return accepted IDs, including already committed identical records, plus per-record rejection reasons and retryability.
5. The Pi sets `is_synced = 1` only for acknowledged IDs. Temporary failures stay pending; permanently invalid/conflicting records are quarantined locally and visible for diagnosis.
6. An absent/lost response is not success. Retrying a cloud-committed batch must produce no duplicate observations, incidents, or report totals.

Maintain source ordering and incident revisions across restarts. Older replay cannot overwrite a newer current-state projection or reopen a later-cleared condition. Include a catch-up completion/current-condition snapshot so cloud notification decisions do not treat each historical transition as a fresh alarm.

A worker restart must recover committed pending records. Unsynchronized records must not be silently purged to make space; storage exhaustion must become a visible gateway failure. The required outage test assumes Pi power, local Wi-Fi, Mosquitto, and MariaDB remain available; WAN loss, ESP32-link loss, and power loss are different failure cases.

### 5.4 Commands and configuration path

```text
Operator web/PWA → HTTPS request → cloud command record
    → Pi outbound HTTPS polling → validate expiry/target/current conditions
    → local MQTT command → simulator/device application ACK
    → Pi durable result → outbound HTTPS result upload
    → cloud command state → operator interface
```

Command states are `pending`, `dispatched`, `succeeded`, `failed`, `expired`, and `unknown`. Acceptance is asynchronous: a cloud API or MQTT broker receipt does not establish execution. Mark success only on a correlated application-level ACK. Missing execution evidence becomes `unknown` and can be reconciled from a later recorded result.

Each command has a stable ID, actor, branch, target, issue/expiry times, action, and validated arguments. Duplicate submissions use the same idempotency key; simulator execution deduplicates the command ID. The Pi persists dispatch/result history. Never blindly retry a potentially executed non-idempotent operation. Real commands require verified vendor support for addressing, acknowledgements, and retry behavior.

Reject new remote actions when the target gateway is known disconnected. Pending commands that expire are never executed after reconnection. The simulator/device also checks expiry immediately before execution, so a delayed MQTT delivery cannot revive an expired action; real controls remain disabled unless the adapter can enforce that boundary. Configuration and cylinder-maintenance requests also need explicit gateway confirmation before the UI reports them applied. Readings and command/configuration outcomes have separate state; editing a desired value cannot fabricate a measured value.

### 5.5 Timing and freshness defaults

| Setting | Initial configurable default |
|---|---|
| Acquisition scheduler / load and gas observations | One second |
| DHT22 physical measurement | Two seconds; preserve its own sample time |
| Connected HTTPS sync interval | Two seconds; bounded batches and retry backoff on failure |
| Active-client REST refresh | Four seconds; suspend unnecessary background polling |
| Gateway command polling | Two seconds |
| Unexecuted command lifetime | 30 seconds from issue |
| Stale threshold | More than 15 seconds without a relevant fresh observation/contact |
| Offline threshold | More than 60 seconds without relevant contact |

The acquisition scheduler runs every second without forcing slower sensors to generate a new measurement. The DHT22 exception follows its manufacturer's sampling guidance; re-publishing a cached value must retain its original time. Filtering counts new sensor samples, not repeated copies.

Track gateway heartbeat, individual device freshness, sensor quality, and client/API connectivity separately. A healthy gateway cannot make a failed sensor healthy; receiving old batches cannot make old device data current. During a cloud/API outage, retained client data is labeled with its last update and unavailable connection. A previously known critical condition remains visible alongside stale/offline status.

**Local Pi diagnostic extension.** The branch-access-point dashboard has separate local staff authentication and strictly read-only Overview, Machines and LPG & Safety views for device connectivity, streaming health, and sync diagnostics. Operational cards use only approved devices and attributable observations for the active gateway; pending and quarantined gateway records appear only in a diagnostic history table, while legacy unattributed rows remain separate. It shows per-device freshness and quality, physical versus simulated source, and real local sync counts without fabricating incident clearance, machine availability, PPM, extra cylinders or financial statistics. Installer pairing retains a separate installer authorization code. All equipment maintenance, tank swaps, tare weight, clean-air gas calibration, machine controls, program edits, and incident workflows are managed solely in the Next.js Web App / PWA (`local_controls_enabled` is retired on the Pi LAN dashboard, and legacy local command/maintenance routes return `410`). This LAN view is an extension to the assessed operator PWA, not a replacement for Supabase role checks or the cloud-command path.

### 5.6 Supabase identity, cloud records and maps

**Identity and sessions.** Supabase Auth owns operator signup, email/password login, confirmation, credential changes and sign-out. Use its supported Next.js server-side integration, with verified identity and token signature/issuer/audience/expiry checks in FastAPI. Do not trust an unverified cookie/session object, mint replacement demo tokens, or maintain a parallel password table. Application profiles reference Supabase Auth user IDs and contain only permitted profile information.

**Provisioning.** A valid confirmed Auth identity can access its own onboarding/status operations before it has a membership. FastAPI validates organization creation/join intent and performs idempotent database provisioning. Enforce one organization/account relationship and server-controlled owner creation for a newly created organization; supplied metadata cannot grant ownership of an existing organization. On failure, retain a retryable incomplete state instead of pretending business registration succeeded. Confirmation link/redirect/email delivery settings must be inspected before implementation; the document does not assume them configured.

**Role projection.** Store `app_metadata.role` through trusted server-side administration; values are the four roles in Section 4.1 or no privilege while pending/incomplete. Profile `user_metadata` may carry editable personal details or untrusted onboarding intent, but never authorizes access. Do not alter Supabase's standard JWT system role to carry the application role. Current database account/organization/membership and assignment records are authoritative. Synchronize metadata from them, refresh sessions when needed, and expose pending metadata synchronization honestly; a stale/failed claim update cannot preserve or grant access against current records.

**Cloud data boundary.** Supabase PostgreSQL stores organizations, Auth-linked profiles, memberships/join requests, branch/domain assignments, branches, gateways/devices, telemetry, incidents, maintenance, customer reports, programs/settings, commands/results, push subscriptions/attempts, and report sources. Resource ownership is explicit. Enforce suitable RLS for exposed application tables and restrict profile/membership columns; direct database calls must not bypass the intended policies. Use user-scoped operations where applicable. Trusted elevated operations still require explicit actor/tenant/resource checks, since administrative/service clients can bypass RLS. No public policy may let personnel assign their own role, activity, approval or organization.

**Secrets and consumers.** The browser uses only public project configuration and supported Auth clients; it does not use administrative credentials for CRUD. FastAPI handles routine business APIs and trusted administration. Only server-side configuration holds privileged Supabase credentials/database access. The Pi keeps its separate organization/branch-bound gateway credential, not a Supabase administrator key. Public organization names and customer availability are restricted FastAPI projections, never a public Auth user directory or unrestricted organization table.

**Deactivation.** Deactivate authoritative application records before declaring access removed. Restrict Auth sign-in/refresh through supported administration and revoke relevant subscriptions, but do not assume banning or changing metadata invalidates every previously issued JWT instantly. Every protected request and applicable RLS check enforces current activity/permissions. Closure disables cloud access for that organization/gateway without deleting local unsynced readings or claiming a machine stopped.

**Maps.** Use Leaflet for the operator web map with online OpenStreetMap tiles, attribution, markers filtered to permitted branches, map/list selection synchronization and manual pin/coordinate entry. A failed map/geocoder does not block viewing the branch list or force fabricated coordinates. No raw per-keystroke Nominatim queries, bulk tile prefetch, or PWA service-worker tile cache; ordinary provider-compliant HTTP caching is allowed.

For limited FYP use, an authenticated owner-only FastAPI address-search proxy (`GET /maps/geocode`) supports debounced (`400ms`) type-ahead autocomplete and explicit address lookup inside Branch Map Location using Photon by default (or optional LocationIQ / Geoapify / Nominatim fallback when configured; Nominatim mode enforces strict 1 req/s limits without autocomplete) solely to position the map pin and populate coordinates while branch address/city/region/postal code remain independent manual inputs. Cache matching results, rate-limit outbound requests globally, identify the application, keep the provider configurable, and show attribution. Do not send personnel details or confidential addresses. Handle no results, throttling and network failure with manual map pin fallback. Read the [OSM tile policy](https://operations.osmfoundation.org/policies/tiles/) and [Nominatim policy](https://operations.osmfoundation.org/policies/nominatim/) when implementing; current availability is not guaranteed. Leaflet's isolated unmodified vendor CSS/generated positioning is the only map-rendering exception to application-owned Tailwind styling.

The customer Flutter map uses `flutter_map` over a configurable online OSM tile provider with visible attribution, an identifying native-app user agent, normal HTTP caching and no bulk/offline prefetch. Its search uses the published SpinSense branch directory; it does not expose the operator Nominatim proxy. Optional foreground location remains on the device and is requested only on tap. See [CUSTOMER_APP_PLAN.md](CUSTOMER_APP_PLAN.md) and the [OSM tile policy](https://operations.osmfoundation.org/policies/tiles/).


## 6. Module requirements

All requirements below are required unless explicitly marked as an extension. Requirement IDs are stable development and evaluation references; the earlier FR-W/FR-C catalogue is reorganized here, not evidence that those features were implemented.

### 6.1 access-and-branches

| ID | Requirement and acceptance condition |
|---|---|
| AB-01 | Use confirmed Supabase Auth identities and verified expiring tokens; reject invalid credentials, legacy demo fallbacks and inactive accounts/organizations. Check current role, organization, branch and specialty on protected requests. |
| AB-02 | Owner creates/edits own-organization branches with address, coordinates, hours/contact and service status; bind devices/gateways to that organization/branch. Explicit public publication defaults off and is separate from service status and connectivity. A structured weekly schedule and branch timezone support qualified regular open-now display; missing schedule is unknown. |
| AB-03 | Owner approves/rejects personnel requests, changes organization-wide roles/assignments and deactivates/reactivates accounts. Managers cannot grant roles/assignments. Require primary-manager handover and review old grants on reactivation. |
| AB-04 | Owner sees scoped summaries and interactive map/list; personnel see permitted branch/domain notifications and assigned branches without organization-wide statistics/financial summaries. Distinguish empty from failed requests. |
| AB-05 | Implement email confirmation/resend/expired-link and verified-login onboarding. Repeated provisioning cannot duplicate organizations, memberships or join requests; incomplete/rejected/unassigned states have no operational grants. |
| AB-06 | Keep `app_metadata.role` server-managed and synchronized from protected authoritative records. User metadata edits, stale claims and direct table writes cannot escalate privileges; enforce RLS/current-state checks and server-only elevated credentials. |
| AB-07 | Support own profile and Supabase credential changes; personnel organization/role are read-only. Owner closure re-authenticates, confirms the organization name, disables affected operational access and preserves history without self-service reopening. |
| AB-08 | Branch Personnel is owner-manage and assigned-manager view-only, with limited branch-scoped contact/role data. No specialist, cross-organization, pending-request or organization-wide assignment disclosure through this view. |
| AB-09 | Provide the approved Leaflet/OSM operator map and FastAPI geocoding/manual fallback under service limits. Never invent a successful lookup or branch location; no sensitive queries, bulk tile prefetch or PWA service-worker tile caching. |
| AB-10 | Owner saves a branch before issuing its short-lived, single-use pairing code, enters the code on that Pi's protected LAN dashboard, verifies the matching fingerprint in both interfaces, and explicitly confirms activation. Interrupted setup is resumable without another branch or gateway; a branch may remain closed and unpaired. At most one gateway is active per branch. Only an explicit owner replacement/revocation changes the binding; retries preserve old gateway/branch history. Assigned managers may read permitted gateway health but cannot pair, confirm, approve, or revoke hardware. |
| AB-11 | An active organization owner may upload/replace one public company logo through a protected operation with image type, size and dimension validation. Only the validated public logo reference reaches customer projections; an absent or failed logo has an initials fallback. Other organizations, managers and anonymous callers cannot change it. |

### 6.2 telemetry-ingestion

| ID | Requirement and acceptance condition |
|---|---|
| TI-01 | ESP32 publishes attributed raw samples to local MQTT, with device boot/session identity, sequence, units, and validity; do not turn sensor failures into valid zero readings. Continue acquisition without a blocking internet connection attempt. |
| TI-02 | Pi validates samples and persists them with stable identities in MariaDB. Duplicate MQTT delivery creates one observation and one logical condition transition. |
| TI-03 | Implement the acknowledged batch protocol in Section 5.3, gateway credentials, durable cloud persistence, quarantine visibility, and restart recovery. |
| TI-04 | Retain source time, gateway receipt time, cloud receipt time, source sequence, and time quality. If a source clock is unsynchronized, preserve uptime/sequence and mark time uncertainty; do not invent a precise capture time. |
| TI-05 | Expose source kind (`physical`, `simulated`, `vendor`), sensor quality, freshness, and last update. Explicit simulation mode is distinct from connectivity; failed live requests cannot silently switch to simulated success. |
| TI-06 | Record newly observed, attributable MQTT identities as pending discoveries. A protected local diagnostic list may show their identities, tentative types, last-seen times, and cloud-delivery state, scoped to the active gateway; it must not show their readings as operational values. An owner must approve identity, branch, type, and label before future readings enter operational or public projections; unapproved samples remain diagnostic and cannot establish a healthy physical condition or retroactively create incidents. |

**Local diagnostic monitor (extension):** `pi5/dashboard/index.html` consumes the existing local `GET /api/telemetry/latest` and `GET /api/telemetry/history` routes. It refreshes every three seconds, with manual refresh, pause/resume, and recent-record sync filters. Latest-record responses contain `id`, `device_id`, UTC `recorded_at`, `is_synced`, and a `data` object; history returns up to 20 such records, newest local ID first. Only a latest-route `404` with `{"error":"No records found"}` denotes an empty store. Delivery flags are `1` synced, `0` pending, `-1` quarantined; other values remain unknown. Summary counts describe the returned history window, not the complete backlog. Request failures retain previously fetched values with an explicit failure notice. Record age and API reachability do not prove sensor connectivity; absent source/quality metadata remains unknown. Numeric zero remains visible, missing/non-finite values are unavailable, and out-of-range percentages remain visible without a bounded gauge. The planned protected pairing form is a separate function of this same local dashboard; it does not make diagnostic readings authoritative. This diagnostic presentation does not implement edge condition evaluation or establish persistence/sync acceptance for TI-01–05, S-05, or S-15.

### 6.3 fleet-management

| ID | Requirement and acceptance condition |
|---|---|
| FM-01 | Register owner-approved machines with organization/branch, type, capacity, label, device identity and verified capability metadata. Types are `washer`, `dryer`, `washer_dryer`; separate their views and count each unit once. Unsupported telemetry is unavailable, not fabricated. |
| FM-02 | Demonstrate MQTT-fed simulator states `IDLE`, `RUNNING`, `PAUSED`, and `ERROR`, plus independent stale/offline status. Show phase, remaining seconds, supported settings, and source attribution. |
| FM-03 | Demonstrate start from idle, pause while running, resume while paused, and stop while running/paused. Reject invalid transitions. Apply supported settings only while idle; water/spin fields require supported wash capability and cannot be sent to dry-only programs. |
| FM-04 | Execute assessed controls through the cloud → Pi → local MQTT → simulator ACK path, including expiry, duplicate requests, and unknown outcomes. Door-unlock and emergency-stop claims are outside required controls. |
| FM-05 | Show raw fault codes and verified descriptions where available. Simulator codes are labeled; unknown vendor codes stay unknown. Service notes do not clear a device fault without subsequent device evidence. |
| FM-06 | Expose supported program/catalogue and state/program/parameter detail contracts. The local washer demo supports up to six ESP32-saved programs with stable IDs, names, prices, durations, temperatures, water levels and spin limits. A program edit is saved only after a correlated device result and updated state; START pins the selected program revision. Only owners/managers may request supported cloud idle-machine edits; machine specialists receive read-only settings and non-financial diagnostics/service. Combined programs validate wash/dry capabilities separately. |

### 6.4 fuel-and-environment

**Measurement model**

Keep `scale_zero_offset` and `scale_factor` (empty-platform/known-mass calibration) separate from `cylinder_tare_kg` (empty vessel mass) and `rated_fuel_capacity_kg`. Persist calibration version, date, method, and test range.

```text
gross_mass_kg = calibrated scale measurement of vessel + contents
remaining_fuel_kg = gross_mass_kg - cylinder_tare_kg
fill_percent = 100 * remaining_fuel_kg / rated_fuel_capacity_kg
```

Require finite values and positive rated capacity. Preserve implausible/out-of-range raw readings with invalid quality; a bounded display gauge cannot hide an invalid physical result. Record actual test-rig mass and units without scaling a small rig's result into an asserted industrial measurement.

| ID | Requirement and acceptance condition |
|---|---|
| FE-01 | Calibrate the physical station using an unloaded platform and a known mass; retain the calibration across service restart. Evaluate accuracy using the independent repeated-load procedure in Section 9. |
| FE-02 | Show each configured cylinder's validated gross mass, tare, remaining mass, capacity percentage, source, quality, and maintenance state in a dedicated fuel section. Additional simulated cylinders remain individually identifiable. |
| FE-03 | Defaults: low fuel reminder at `fill < 15%` (`operating_mode = 'low'`, displayed as a replacement reminder on the node and dashboard rather than opening an incident). Scale faults (`weight_valid = false` or gross weight `< -0.20 kg`) likewise surface as operator notifications/diagnostic alerts and invalidate fuel-level computation rather than opening cloud incidents or false `0%` low-fuel alarms. Persist state across restart; reject invalid threshold/hysteresis configurations. |
| FE-04 | Tank replacement is per-cylinder and gateway-confirmed. Continue recording readings but suppress only that cylinder's fuel-level evaluation/notifications. Record who enabled it, start time, selected cylinder, and service note; never mute other cylinders or gas/temperature alerts. |
| FE-05 | Completion records the replacement vessel's tare/capacity, checks three consecutive stable valid readings against the recorded commissioning stability tolerance, and resumes evaluation. Confirmation must not set measured mass to 50 kg or infer a full vessel. A disconnected sensor cannot complete replacement as healthy. |
| FE-06 | MQ-6: retain raw ADC and documented voltage conversion, conditioning/warm-up state, baseline, threshold configuration, and threshold version. Required evaluation is relative to a commissioned baseline; unsupported PPM formulas must not appear as measured concentration. |
| FE-07 | Define ordered gas warning/critical entry and lower recovery thresholds during commissioning, from recorded baseline observations. Apply three-new-valid-sample persistence on entry and recovery. Unconfigured, warming, invalid, or disconnected data is not a normal/no-alert reading. |
| FE-08 | Record DHT22 temperature/humidity at its supported cadence. Default high-temperature entry is `> 45 °C` and recovery `< 43 °C`, each for three new valid samples. Present this as a threshold condition, not a confirmed diagnosis of ventilation failure. |

Quantitative PPM is an extension requiring a documented circuit, conditioning, reference/calibration method, and uncertainty. Do not claim certified hazard detection from an uncalibrated relative threshold. Use labeled injected alarm inputs for deterministic gas/temperature scenario tests; actual gas release is not needed for acceptance. A local audible indicator is optional; durable local incident generation is required.

Invalid, missing or stale input resets pending persistence counters and makes condition knowledge uncertain; it does not clear an existing incident. Recovery requires new valid readings, not copies of the last valid sample.

### 6.5 incident-management

An incident has two independent aspects: an edge-owned condition (`active` or `cleared`) and cloud-owned workflow (`open`, `acknowledged`, or `resolved`). Assignment/task progress is recorded separately. Acknowledgement never changes the physical condition.

| ID | Requirement and acceptance condition |
|---|---|
| IM-01 | Pi creates a stable incident identity for each new condition episode and persists ordered transitions. Severity changes update the same active episode; a later recurrence after clearance creates a new episode. Include source, asset, branch, timestamps, and rule/configuration version. |
| IM-02 | Authorized staff view incidents within their organization, branch, and specialist domain (`machine` vs `lpg`). Separate UI acknowledgement steps and multi-step task-assignment queues are intentionally omitted in favor of direct equipment servicing (`Machines` / `LPG & Safety`) and manual `Maintenance Logs`. |
| IM-03 | Machine breakdown incidents (`domain = 'machine'`) resolve automatically when a technician completes the unified Machine Maintenance repair log and the gateway confirms the machine has cleared back to `idle` (populating `resolved_by`, role, timestamp, and repair note without a duplicate `/incidents` form). LPG and environmental safety incidents (`domain = 'lpg'`) use the Incident Detail observation + `Mark incident as resolved` workflow after the edge reports physical clearance; an active condition—including active LPG gas accumulation in the enclosed fireproof cylinder room—cannot be resolved as physically cleared and displays an explicit hazard lock. Resolved incidents display the resolving staff member's full name and role alongside the timestamp and note. |
| IM-04 | Deliver background web push (critical machine faults, LPG gas/fuel/scale-fault alerts, and equipment maintenance enter/return-online transitions across all registered machines and LPG edge nodes) to authorized owner/manager subscriptions for their organization/branches and matching branch/domain subscriptions for machine or LPG specialists, with optional opt-in email escalation fallback. Notification taps open the incident or relevant equipment workspace after authentication and authorization. Keep a durable inbox regardless of push permission or provider outcome. |
| IM-05 | Deduplicate notifications by incident/transition/subscription. At catch-up completion, notify once for each still-active critical incident requiring attention, rather than replaying historical alarms. Cleared historical episodes remain in history without fresh alarm pushes. |
| IM-06 | Persist notification attempts and schedule bounded retries for transient push delivery failures, plus deduplicated opt-in email fallback (`push_email_fallback`) when enabled and push cannot deliver. Logout/deactivation/assignment removal/endpoint takeover revokes affected subscriptions; check authorization again before delivery. Permission denial or push failure does not hide the incident or falsely claim delivery. |

A condition detected during WAN loss is recorded locally. No remote push is promised while the cloud is unreachable. The assessed operator PWA does not provide a live LAN dashboard during that outage.

### 6.6 customer-availability

| ID | Requirement and acceptance condition |
|---|---|
| CA-01 | Flutter provides anonymous, cross-organization discovery of published branches of active companies. Map and synchronized list lead to branch detail with address, regular hours, Google-style relative peak demand hours (`Overall` + `Mon`–`Sun` normalized `0–100%` busyness), optional branch photo gallery (`0` = `"No images available"`, `1` = single photo, `2+` = cover photo + full-screen arrow/swipe viewer), service status, capacity, pricing and separated machine categories. A combined unit appears once, not as a free washer and dryer. Missing coordinates do not remove a branch from list/search. |
| CA-02 | Offer company, machine type/capacity/availability and regular open-now filters; present available/in-use/out-of-service/maintenance/unknown states and valid running-cycle countdown estimates. Count only fresh, valid, ready machines in an open published branch as available; paused, faulted, maintenance, stale and unknown machines are not free machines. |
| CA-03 | Enforce server-side freshness windows without exposing internal telemetry, setup, or schema details (`Reading is stale`, `Freshness`, `Source`, `Last reading`, `Structured weekly hours have not been configured`, or `Hours unknown`) in customer-facing screens; customer UI must only communicate what is available or unavailable (`Offline`, `Hours unavailable`, `Operating hours unavailable`, or `Branch closed by operator`). A countdown reaching zero is not confirmation that a machine is available; wait for a fresh ready state (including customer finish-alert watchers, which trigger only after authoritative `available` or interruption confirmation). If no reliable estimate exists, return no estimate rather than zero minutes. |
| CA-04 | Consume public projections that exclude staff, gateway addressing/credentials, raw environmental readings, internal diagnostics, incidents/service notes, and financial reports. Show published branch service status without publishing private incident detail. |
| CA-05 | Search/filter the paginated published SpinSense directory across companies by company, branch and city without public geocoding. Keep map/list results synchronized and disclose remaining pages. Show company logo markers with initials fallback, visible map attribution and an equivalent list when tiles fail. Offer on-demand foreground Near me with permission-denial fallback and external directions only for known coordinates; sort a complete retrieved result set before claiming nearest and do not transmit or persist customer location. |
| CA-06 | Compute “open now according to regular hours” from validated `weekly_hours` intervals in the branch timezone, including overnight intervals; when structured `weekly_hours` is absent, evaluate unambiguous daily `opening_hours` declarations (such as `"24 Hours"`, `"24/7"`, `"00:00 - 24:00"`, or daily `"HH:MM - HH:MM"`) in the branch timezone rather than marking 24-hour branches unknown. Published service closure overrides regular hours. Genuinely missing or unparseable hours yield `'Hours unavailable'` (`hours_unknown`), not an invented opening state or internal configuration message. Public pricing carries currency/source and is not a payment receipt. |

### 6.7 reporting

| ID | Requirement and acceptance condition |
|---|---|
| RP-01 | Provide branch/time-range operational summaries from stored cycle, fuel, and incident history: completed cycles by type, incident counts, acknowledgement/resolution durations, and valid fuel trends. Preserve source attribution and exclude duplicate events. |
| RP-02 | Label revenue as an estimate derived from recorded cycles and configured prices, not payment receipts. Utility totals require measured vendor data or an explicitly labeled simulation/estimate with its method. Missing measurements remain unavailable. |
| RP-03 | Exclude calibration/replacement discontinuities and invalid data from fuel-consumption estimates. Show the excluded intervals and limitations; do not infer a physical leak from weight loss alone. |
| RP-04 | Executive Report Generation (`POST /organization/reports/generate`): active organization owners can open a full-page Landscape A4 report modal from `/branches` covering `All branches` or any single organization branch over `7 days`, `30 days`, or `all-time`, with toggleable statistic panels, Dark (default) and Light printable themes, deterministic weighted-linear `0–100%` health scoring (`Insufficient Data` when zero activity), and a `Standard` (deterministic default) vs. opt-in `AI Summary` toggle backed by an optional OpenAI-compatible open-source LLM (`REPORT_LLM_API_BASE_URL` / `REPORT_LLM_MODEL`, defaulting to Groq `openai/gpt-oss-20b`) with automatic rule-based fallback and zero PII sent upstream. |

### 6.8 customer-reporting

| ID | Requirement and acceptance condition |
|---|---|
| CR-01 | Owner, assigned manager, and assigned machine maintenance crew (`machine_maintenance`) list/open only reports for their organization/branches, organized into Ongoing Reports (`received`, `investigating`) and Report History (`resolved`, `dismissed`), with source, asset, description and history. `lpg_maintenance` is excluded from Customer Reports. Missing integration, empty queue and request failure differ. |
| CR-02 | Investigation records actor/time/notes and may link an existing `machine`-domain incident or flag work for eligible branch `machine_maintenance` specialists. Avoid duplicate work on repeated submissions; report text alone is not evidence of an active/cleared physical condition. |
| CR-03 | Resolve/dismiss with a reason and history. A report transition cannot clear an edge condition or close an active/unknown physical incident. Linked work/incident progress remains independently visible. |
| CR-04 | `lpg_maintenance`, unassigned personnel, and foreign organizations are rejected from branch report access. Reporter contact is excluded from public and `machine_maintenance` specialist projections; test reports are labeled simulated. |
| CR-05 | Accept an anonymous problem report only for an existing public machine in a published active-organization branch. Validate fixed category and required description; optional name and either email or phone require contact consent for manual follow-up. Persist once by request UUID, return a receipt only after commit, rate-limit abuse, and keep failures/retries distinct from success. No automatic updates, account, attachments or payment processing are implied. |

## 7. Boundary contracts and compatibility

These are target API contracts. Most protected routes exist only in prototype form; new gateway, staff, incident, task, and public projections require implementation. Use validated Pydantic/OpenAPI schemas as the provider contract and keep TypeScript/Dart models aligned.

### 7.1 Resource and event fields

| Entity | Minimum contract |
|---|---|
| Auth-linked profile | `user_id` references Supabase Auth; own name/phone, activity and permitted profile fields; no application password |
| Organization | Stable ID, public display identifier/name and validated public logo reference, active/closed state and business timezone |
| Membership/join request | Auth user and organization IDs, pending/approved/rejected/deactivated state, nullable/current application role, decision actor/time and history; protected from self-approval |
| Branch assignment | Organization, user, branch and current eligibility; one organization-wide personnel role and one designated primary manager per branch |
| Staff response | Current canonical role/activity and permitted assignments from database, separate from possibly stale `app_metadata.role` |
| Branch/device/gateway | Stable organization/branch ownership, explicit public publication separate from service status, structured weekly hours and IANA timezone, one active branch gateway, current credential-bound identity, pending/approved/retired device state, commissioned positions/capabilities and independent last-contact/observation times; historical gateway/branch attribution survives replacement |
| Observation envelope | `schema_version`, `record_id`, `gateway_id`, `device_id`, device boot/session ID and sequence, gateway ordering sequence, `source_kind`, capture time or explicit uncertainty, gateway/cloud receipt times, typed values/units and per-sensor quality |
| Cylinder reading | `gross_mass_kg`, `cylinder_tare_kg`, `rated_fuel_capacity_kg`, valid derived net mass/percentage, calibration/configuration version, maintenance/quality/freshness metadata and position identity |
| Machine/program | Type `washer`/`dryer`/`washer_dryer`, program ID/name, supported fields/options, pricing source, capability/permission flags, phase/state and history coverage |
| Incident event | Stable event/incident IDs, increasing incident revision, organization/branch/asset/domain, condition/severity, rule version and occurrence time/time quality; staff workflow separate |
| Command/result | `command_id`, actor, organization/branch/target, validated action/arguments, issue/expiry times, lifecycle, correlated evidence/failure and idempotency key |
| Maintenance task | Organization/branch/asset/incident/report links, eligible assignee, progress, service notes and actor/time history |
| Customer report | Stable organization/branch/report/asset IDs, anonymous request UUID, category/description, received/investigating/resolved/dismissed state, source, receipt and transition history, linked incident/work; optional consented reporter contact in restricted owner/manager projection only |
| Public projection | Organization chooser exposes active public names/identifiers only; published active-organization branch/availability reads expose public company/logo, branch location/schedule/status/ordered photo URLs and machine type/capacity/price/currency/state/source/freshness for server/client gating without internal staff/finance/storage-path/credentials or reporter contact, and customer UI hides internal telemetry, configuration, and setup-state details |

The credential and current database ownership determine authorization; body metadata cannot override organization/branch scope. Stable IDs and conflict checks apply within that scope: a foreign organization's colliding record ID must never be acknowledged as the caller's duplicate. Staff actions cannot overwrite edge condition revisions, and gateway replay cannot overwrite staff workflow.

### 7.2 API surface

These are target contracts, not a claim that routes are implemented. Supabase Auth owns its SDK/identity endpoints; FastAPI owns application APIs and keeps Pydantic/OpenAPI and client models aligned.

| Method and route/provider | Consumer/access | Boundary behavior |
|---|---|---|
| Supabase Auth signup/login/confirmation/resend/update/sign-out | Own identity | Email confirmation and verified SSR session flow; server-only administration for roles/deactivation; no parallel `/auth/token` password issuer |
| `GET /me`; `PATCH /me` | Authenticated own identity | Own canonical onboarding/profile/activity/role state; `PATCH /me` updates own `full_name` and `phone` on `public.profiles` without changing role, organization, or onboarding intent; credential/password changes use Supabase Auth |
| `GET /public/organizations` | Registration chooser | Target HTTP 200 envelope `{organizations: [{id, name, logo_url}]}` containing only active public organization identifiers, names, and public `logo_url` (`null` when unset); an empty array is genuine empty state, while non-200/malformed/unreachable responses are unavailable. No `logo_path`, staff, contact, or operational disclosure |
| `GET /onboarding`; `POST /onboarding` | Confirmed own identity | Resume/complete owner-organization or personnel-request provisioning idempotently; no duplicate or cross-organization grants |
| `GET /join-requests`; `POST /join-requests/{id}/decision` | Own-organization owner | List/approve/reject requests with explicit role/assignments and history |
| `GET /staff`; `PATCH /staff/{id}` | Own-organization owner | Personnel lists and role/assignment updates, including reviewed primary-manager handover |
| `POST /organization/logo` | Current active organization owner | Validate PNG/JPEG/WebP type, size and dimensions; store through server-only Supabase Storage access and update only that organization's public logo reference after success; managers/anonymous callers cannot write |
| `POST /staff/{id}/deactivate`; `POST /staff/{id}/reactivate` | Own-organization owner | Account-wide deactivation or reviewed reactivation; not a hard delete or silent grant restore |
| `PATCH /organization`; `POST /organization/close` | Current active owner | Own organization `name` and IANA `business_timezone` settings (`PATCH /organization` on `/personnel`) or re-authenticated/name-confirmed closure, preserved history |
| `GET/POST /branches`; `PATCH /branches/{id}`; `GET/POST /branches/{id}/images`; `PATCH /branches/{id}/images/{imageId}/cover`; `DELETE /branches/{id}/images/{imageId}` | Protected readers / owner & assigned-manager writes | Organization-filtered, assigned/domain-safe views; create/update require owner (or assigned branch manager for details/photos); POST `/branches` uses a stable `request_id` UUID to make retries harmless, commits the primary manager assignment atomically, returns the saved branch ID and leaves service closed and publicly unpublished. Branch photo endpoints allow owners and assigned branch managers to upload up to 10 validated PNG/JPEG/WebP photos (`<= 5 MB`, `32..4096 px`) to Supabase Storage (`branch-images`), set cover ordering, and remove photos cleanly. Planned PATCH manages service status, explicit publication and validated weekly hours/timezone separately |
| `GET /branches/manager-options` | Own-organization owner | Eligible active owner and approved active branch managers only; no maintenance role promotion |
| `GET /branches/{id}/dashboard`; `GET /branches/{id}/overview`; `GET /branches/{id}/overview/analytics` | Owner/assigned manager | Operational Overview/analytics (`Asia/Kuala_Lumpur`, machine metrics including per-machine breakdown counts, program mix, hourly/daily estimated revenue, per-branch reliability incidents breakdown, deferred complaints) and real-time LPG tank levels + live per-node gas PPM via `lpg-safety`; not a financial payload sent to maintenance |
| `GET /branches/{id}/records` | Owner, assigned manager, permitted domain specialist | Paginated, `Asia/Kuala_Lumpur` time-filtered (`all`\|`today`\|`week`\|`month`) records by `scope` (`lpg`\|`env`\|`machines`): rejects cross-domain specialists (`403`) and omits `price_myr` for `machine_maintenance` |
| `GET /branches/{id}/personnel` | Owner/assigned manager | Manager view-only limited active branch contacts/roles; owner staffing changes use protected personnel/assignment operations |
| `GET /maps/geocode` | Own-organization owner | Public-address autocomplete/search (`Photon` default, or `LocationIQ`/`Geoapify`/`Nominatim`) via cached, identified and globally rate-limited proxy; manual editable fields and pin fallback |
| `POST/GET /branches/{id}/gateway-claims`; `GET /branches/{id}/gateway-claims/{claimId}`; `POST /branches/{id}/gateway-claims/{claimId}/cancel`; `POST /branches/{id}/gateway-claims/{claimId}/confirm`; `GET /branches/{id}/gateways`; `POST /branches/{id}/gateways/{gatewayId}/revoke` | Owner claim/status/cancel/confirm/revoke; owner/assigned-manager non-secret gateway status read | Code-free current-claim lookup resumes after reload; a lost code can be cancelled/reissued. A redeemed claim exposes a short fingerprint for comparison with the Pi dashboard, remains inactive until owner confirmation, and supports expiry/retry/replacement without duplicate bindings. At most one active gateway per branch; no credential in browser responses |
| `GET /branches/{id}/devices`; `GET /branches/{id}/device-discoveries`; `POST /branches/{id}/device-discoveries/{candidateId}/approve`; `POST /branches/{id}/device-discoveries/{candidateId}/dismiss`; `POST /branches/{id}/devices/{deviceId}/retire` | Owner write; permitted branch/domain reads | Commissioned branch device inventory synced from the paired Pi 5 gateway (plus legacy discovery approval/dismissal); once synced to cloud, the web app is sole authority for label edits, capacity, photos, maintenance state, and retirement |
| `POST /edge/claim`; `GET /edge/claim-status`; `GET /edge/config`; `POST /edge/devices/sync`; `POST /edge/discoveries` | One-time claim code, then Pi-held gateway credential | Code redemption creates a pending binding; only owner confirmation makes it active. Credential-authenticated status resolves lost claim responses; active gateways idempotently register locally Pi-commissioned devices via `POST /edge/devices/sync` (INSERT-only, preserving cloud metadata and retiring replaced-gateway rows safely without breaking composite FKs) and receive active/maintenance config via `GET /edge/config`. Pre-pairing bench telemetry, cycles, and faults remain strictly local-only and never upload to a future branch. No Supabase administrator credential on Pi |
| `GET/POST /branches/{id}/machines`; `GET /machines/{id}` | Owner/manager writes; machine-domain reads | Three machine types, capabilities and permitted non-financial specialist projections |
| `GET /machines/{id}/programs`; `PUT /machines/{id}/programs/{programId}` | Machine readers / owner-manager writes | Read supported programs; edits return an asynchronous command for capability-supported idle-machine settings |
| `POST /machines/{id}/commands`; `PUT /machines/{id}/parameters` | Owner/assigned manager | Return `202` and command ID; acceptance does not mean physical execution or applied settings |
| `GET /commands/{id}` | Authorized organization/branch/domain | Latest confirmed lifecycle/result; no cross-domain leakage |
| `GET /branches/{id}/lpg`; `GET /branches/{id}/safety`; `PATCH /branches/{id}/lpg/{sourceId}` | Owner/manager/assigned LPG specialist | Attributed per-position fuel and separate shared environment with quality/freshness; rename active/maintenance LPG edge nodes (`1..120` chars) |
| `GET /branches/{id}/lpg/{sourceId}/statistics` | Owner/manager/assigned LPG specialist | Per-node recorded `Asia/Kuala_Lumpur` telemetry series (`day`\|`week`\|`month`\|`all`) covering gas PPM, net LPG fuel kg/%, temperature, and humidity |
| `GET /branches/{id}/lpg/{sourceId}/maintenance-status`; `POST /branches/{id}/lpg/{sourceId}/service-maintenance/start`; `POST /branches/{id}/lpg/{sourceId}/tare-weight`; `POST /branches/{id}/lpg/{sourceId}/gas-baseline`; `POST /branches/{id}/devices/{sourceId}/maintenance-logs`; `GET /branches/{id}/lpg/{sourceId}/commands/{commandId}` | Owner/manager/assigned LPG or machine specialist | Unified maintenance lifecycle, live scale stability status, clean-air gas baseline calibration, tare/capacity updates (propagated by Pi 5 via retained local MQTT `/mode` so node OLED and cloud fuel metrics match), and single-step completed service log + return-to-service |
| `POST /edge/sync` | Active organization/branch-bound gateway | Versioned `{gateway_id, batch_id, records, heartbeat}`; derive branch from credential, commit before explicit `accepted_ids`, distinguish retryable/permanent rejection and contact from valid observation; no Supabase administrator credential on Pi |
| `GET /edge/commands`; `POST /edge/commands/{id}/result`; `GET /edge/lpg-commands`; `POST /edge/lpg-command-results`; `POST /edge/lpg-state` | Active organization/branch-bound gateway | Valid pending commands, idempotent correlated results/progress, and edge LPG maintenance/config state sync |
| `GET /incidents`; `POST /incidents/{id}/acknowledge`; `POST /incidents/{id}/resolve` | Current organization/branch/domain permissions | Filtered inbox and validated acknowledgement/clearance/resolution |
| `GET/POST /maintenance-tasks`; `PATCH /maintenance-tasks/{id}` | Role/domain/assignment scoped | Owner/manager assign eligible staff; task assignee or authorized owner/manager updates progress |
| `GET /branches/{id}/customer-reports`; `GET/PATCH /customer-reports/{id}` | Owner/assigned manager; `machine_maintenance` specialists receive only relevant restricted work context (`lpg_maintenance` denied `403`) | List/detail, investigation (machine incidents/tasks only), work/incident links and reasoned resolution/dismissal; reporter contact restricted to owner/assigned manager |
| `GET /notifications`; `POST /notifications/read` | Authenticated operational staff | Scoped live/incident/cycle/maintenance feed (`lpg_low` < 15%, `lpg_critical` < 5%, gas, faults) plus server-persisted per-user `last_read_at` and ongoing alert read markers (`user_notification_states`) surviving sign-out, restarts, and telemetry heartbeats |
| `POST/DELETE /push/subscriptions`; `GET/PATCH /push/preferences`; `POST /push/test` | Authenticated operational staff | Own subscription with server-derived current organization/branch/domain delivery scope, same-browser cross-user endpoint cleanup, opt-in email fallback toggle, and live per-device test push diagnostics |
| `GET /organization/analytics`; `GET /branches/{id}/analytics`; `POST /organization/reports/generate` | Owner organization / owner-manager branch (reports owner-only) | Period/range, unique type counts, data coverage and estimate/source labels; `POST /organization/reports/generate` scopes `week`/`month`/`all` to `all` or one org branch, defaults to `use_llm=false` (deterministic), and optionally returns an open-source LLM narrative (with fallback) plus health score and analytics |
| `GET /public/branches`; `GET /public/branches/{id}/availability` | Anonymous customer | Cursor-paginated, cross-organization published active-organization directory with company/branch/city search and company/type/capacity/availability/open-now filters; directory summaries include `cover_image_url` when uploaded, and branch/machine detail carries public company/logo, ordered branch photo URLs, location, structured regular-hours result, privacy-safe 90-day relative `peak_hours` occupancy profile (`Overall` + `Mon`–`Sun` normalized `0–100%` without revenue/cycle-count leakage), service status, price/currency, and freshness-gated machine availability (`Available`, `In use`, `Offline`, `Maintenance`, `Out of service`), while hiding internal telemetry source/freshness/timestamps in customer UI. No personnel, reporter contact, internal incident/gateway or financial payload |
| `POST /public/branches/{id}/machines/{machineId}/reports` | Anonymous customer | Validate published branch, related public machine, fixed category, description and optional consented contact; durable, rate-limited, request-UUID-idempotent `received` report. Return `{report_id, received_at}` only after commit; retry/conflict/429 are distinct |
| `POST /edge/demo-checkouts`; `POST /edge/demo-checkouts/{requestId}/cancel`; `GET /public/demo-checkouts/{token}`; `POST /public/demo-checkouts/{token}/confirm` | Active gateway (register/cancel); anonymous customer (read/confirm) | Public internet QR simulated checkout (`spinsense.vercel.app` & preview): gateway registers SHA-256 `token_hash` before ESP32 displays QR (fail-closed if unreachable), anonymous confirm queues `'start'` in `public.machine_commands` (`actor_user_id = NULL`), and `GET /edge/machine-commands` mirrors `demo_checkout` confirmation back to Pi 5 `demo_checkouts` |

Use bounded pagination and sync batches. Reject invalid identities, inactive organizations/accounts, unsupported capabilities, invalid transitions, unauthorized targets and expired commands with structured errors. Distinguish authentication, authorization, not-yet-approved, unavailable integration, empty results and network failure in the UI. Mutations are retry-safe and never fabricate successful physical execution or duplicate histories.

### 7.3 Prototype migration rules

- Replace prototype login/register/demo-token success with Supabase Auth. Existing fixture users require reviewed Auth-ID/organization mapping or verified re-registration; do not trust their old role strings or plaintext passwords as authorization.
- Keep application business data and organization/role authority in Supabase PostgreSQL. Onboarding and branch/assignment tables/RLS have been applied and verified; later schemas and Auth settings still require inspection before further migration. No accounts were created by the local schema setup steps.
- Do not automatically expand legacy `maintenance` into both specialties. Owners explicitly choose `machine_maintenance` or `lpg_maintenance` and review assignments.
- Move public customers to `/public/*` projections and personnel registration to the public organization chooser plus protected onboarding. Old `/branches` data cannot remain anonymous private operational data.
- Replace global `/dashboard?branch=...` and local-only tabs with the Section 4 route model while preserving safe links/back state; guard old links without bypassing current permissions.
- Add `resume` and `washer_dryer` across provider/client/fixture models. Combined units/cycles appear once in totals, not once as a washer and again as a dryer. Build the public-consumer projection and guest report intake separately from protected operator routes.
- Replace ambiguous `weight_kg` and `tare_full/tare_empty` with explicit measurement/calibration/replacement fields and documented units. Door unlock is not a required control.
- Keep the MQTT/Pi/HTTPS flow as the assessed ingestion path. Direct legacy ESP32 cloud routes, if temporarily retained, cannot bypass identity, organization binding, quality, persistence or evidence requirements.
- Change shared contracts, fixtures and relevant tests together. Fixtures/simulator mode are explicit; a failed provider request never becomes mock login, successful local mutation or an invented metric.
- Preserve hardware/measurement and command rules while implementing new routes. Read [DESIGN.md](DESIGN.md), nested framework instructions and vendor evidence rather than copying obsolete framework/configuration or requested-but-unverified vendor capabilities.

## 8. Failure behavior and verification coverage

| Scenario ID | Scenario and required evidence | Requirements |
|---|---|---|
| S-01 | Invalid/expired Supabase identity rejected; manager cannot cross organization/branch via URL/body IDs; specialists cannot read other domains, full customer reports or finances; deactivation denies operations | AB-01–03, AB-06, IM-02, IM-04, IM-06, CA-04 |
| S-02 | Owner creates/edits own branch, assigns manager/devices; manager sees only assigned operational summaries; branch service status remains independent of gateway connectivity | AB-02–04, WF-02, WF-04 |
| S-03 | Publish attributed physical and simulated MQTT readings, duplicate a sample, inspect one MariaDB/cloud observation and consistent units/source/quality | TI-01–05, FE-02 |
| S-04 | Drop a batch response after cloud commit; retry. Test partial rejection and malformed/conflicting IDs; acknowledge only committed rows and expose quarantine | TI-02/03, Section 5.3 |
| S-05 | Disconnect WAN for 30 minutes; create and clear conditions, restart edge service, then reconnect. Reconcile local committed IDs with cloud IDs and final incident states | TI-03–05, IM-01/05, Section 5.3 |
| S-06 | Replay an older sample/condition after newer state; ensure no current-state regression, reopened cleared episode, duplicated totals, or alarm flood | TI-04/05, IM-01/05, RP-01 |
| S-07 | Exercise weighing accuracy, invalid/out-of-range readings, calibration persistence, threshold boundaries and hysteresis | FE-01–03 |
| S-08 | Enter cylinder replacement, perturb/remove/reseat its test load, verify other cylinder and shared environmental incidents continue, then confirm measured recovery; unknown/out-of-range data stays explicit | FE-04–05, IM-01, IM-03, WF-06 |
| S-09 | Inject labeled gas/high-temperature transitions, noise, warm-up, invalid and disconnected states. Verify persistence on new samples, local history, clearance and no invented PPM | FE-06–08, IM-01 |
| S-10 | Run start/pause/resume/stop and supported program/settings requests through Pi/MQTT simulator ACKs, including combined-machine capabilities; reject invalid/type-inappropriate actions, duplicates, expiry and absent ACK | FM-01–06, WF-05, Section 5.4 |
| S-11 | Acknowledge incident, assign eligible crew, record work, reject premature resolution, synchronize clearance, resolve with service note and audit history | IM-01–03, FM-05 |
| S-12 | On Android, install operator PWA, enable push, background it, tap an incident notification; test permission denial, revoked access, retry and deduplication | IM-04–06 |
| S-13 | On Android, anonymous Flutter customer browses published branches from two organizations through paginated map/list/search and filters, including company logos/fallbacks, missing coordinates, tile failure, directions, optional denied location, overnight hours, prices/countdowns, and clean customer-facing machine statuses (`Available`, `In use`, `Offline`, `Maintenance`, `Out of service`) without internal telemetry source/freshness/last-reading clutter. Search covers later pages; nearest sorting waits for complete matching results. Stale data and zero countdown do not imply availability; inspect public payload privacy | CA-01–06, AB-02, AB-11 |
| S-14 | Cross-check analytics against unique authorized events, combined-machine totals, period/timezone and source/estimate labels; exclude replacement/calibration gaps; no personnel finances | RP-01–03, WF-07 |
| S-15 | Stop broker or fail a sensor separately from WAN loss; verify visible data gaps and no fabricated zero/healthy reading. Cloud failure retains local records and marks client data stale | TI-01/03/05, FE-05–08 |
| S-16 | Owner/personnel Supabase signup, check-email/resend, invalid/expired confirmation and login; an unconfirmed identity cannot complete operational onboarding | AB-01, AB-05, WF-01 |
| S-17 | Auth creation succeeds but business provisioning fails; retry first verified login/onboarding, including a metadata-write failure, and verify one organization/membership/request and no premature role grant | AB-05–06, WF-01 |
| S-18 | Pending, rejected, approved-unassigned and assigned personnel; owner decides role/branches; public chooser exposes only permitted active organization identifiers | AB-03–06, WF-01–02 |
| S-19 | Branch setup page, eligible manager/owner default, affected-branch handover, zero-branch map, manual pin/coordinates, failed/no-result/throttled geocoding, attribution and app-wide provider limit | AB-02–03, AB-09, WF-04 |
| S-20 | Role-aware branch entry, direct forbidden routes, machine State/Programs/Parameters, mobile full-screen detail, close/back/filter/scroll restoration, reload and safe push return paths | WF-02–05, FM-06 |
| S-21 | Change user metadata to owner/another organization; replay a pre-role-change or deactivated-user JWT; attempt direct membership/role updates. API/current-record/RLS checks reject escalation and stale grants | AB-01, AB-03, AB-06 |
| S-22 | Two organizations with disjoint branches/identities; try foreign IDs across lists, map, programs, reports, analytics, commands, subscriptions, gateway records and applicable RLS. No foreign duplicate acknowledgement or data leakage | AB-01–02, AB-06, TI-03, IM-06, CR-04, WF-02–03 |
| S-23 | Remove personnel, retain an old JWT, then attempt self-reactivation or duplicate signup. Owner reactivation reviews role/assignments and manager handover; work/history remain intact | AB-03, AB-06–07, WF-03 |
| S-24 | Owner manages Branch Personnel; assigned manager sees only limited branch personnel and cannot mutate it; specialists cannot open it. Own profile/credential changes respect re-authentication and Supabase confirmation | AB-07–08, WF-02–03 |
| S-25 | Owner closure requires re-authentication/name confirmation, disables accounts/memberships/gateways/new operations, retains history/local unsynced records and does not pretend physical actions stopped; no self-service reopening | AB-07, TI-03, WF-08 |
| S-26 | Android PWA installation/push/denial, online-to-offline session, offline restart, no protected response/session/tile caching or queued writes, and data/subscription cleanup on detected expiry/revocation/account change | WF-08, IM-04–06 |
| S-27 | Report received → investigating → linked incident/work → resolved/dismissed with reason; no physical clearance side effect, duplicate work or specialist reporter-contact disclosure; unavailable intake differs from empty | CR-01–05, IM-02–03, WF-07 |
| S-28 | Installer provisions local MQTT identities on an unpaired Pi 5 first, verifies uncommissioned `/telemetry` and `/presence` candidates appear in the local diagnostic list, unlocks Gateway Setup with the Installer Code to commission the physical LPG node and simulated machines locally, and confirms live streaming while pre-pairing bench telemetry/cycles/faults stay isolated (`local_only` / `cloud_eligible=0`). Owner then creates one closed branch, issues a short-lived code on Hardware Setup, enters it on Pi, compares fingerprints and confirms activation so the Pi-commissioned fleet syncs automatically via `POST /edge/devices/sync` into Web Hardware Setup / Machines / LPG without duplicating approval or leaking pre-pairing bench history. Test lost-code cancellation/reissue, expired/replayed codes, wrong fingerprint/no confirmation, lost claim response, gateway replacement/revocation preserving historical device attribution, `status='maintenance'` sync safety, post-sync single write authority (cloud edits/retires not clobbered by Pi), dismissed/retired no-spam re-discovery with explicit re-commission, manager write denial, WAN loss and separate second-branch identity | AB-02, AB-10, TI-01–03, TI-06, FM-01 |
| S-29 | Guest submits a machine report with and without optional contact; validate consent, category, branch/machine relation, unpublished/closed-organization denial, duplicate request UUID after lost response, conflicting replay, abuse limit and 429. Receipt follows durable commit; public and specialist payloads omit contact; operator triage cannot clear a physical incident | CR-04–05, CA-04, IM-02–03 |

S-05 guarantees reconciliation of records already committed locally under the tested outage; it does not claim that every physical sample survives arbitrary power or storage failure.

## 9. Evaluation protocol and acceptance targets

Record hardware, firmware/software revision, sensor configuration/calibration versions, branch/source identity, test dates, database versions, network conditions, hosting state, trial counts, exclusions, and raw results. Store evidence with the evaluation/report work when collected. Do not fill results with simulated numbers.

| Evaluation | Repeatable method | Target |
|---|---|---|
| Connected sensor-to-screen latency | Trace at least 100 distinct samples through acquisition, Pi commit, cloud commit, and actual visible client render. Use synchronized clocks with measured offset or a controlled common-clock harness. Test operator web/PWA and customer machine updates separately; simulated machine timings are labeled. Report p50/p95/max, losses, cold starts and reconnects separately. | At least 95% of connected samples visible within 10 seconds; conditioning/physical sensor response time is reported separately from transport/render latency |
| Weighing accuracy | Complete calibration, then test five known loads spanning the declared range (0%, 25%, 50%, 75%, 100%). Remove/reapply each load for ten measurements; wait for the documented stability criterion. Report all 50 results, absolute errors, MAE, and per-load bias. | Overall MAE ≤ 0.02 × (maximum tested mass − minimum tested mass); no claim beyond that tested range |
| WAN outage and restart | Keep branch power/LAN available, block Pi-to-cloud traffic for 30 minutes, restart edge service during the outage, restore WAN, and compare all committed observation/event IDs, final states and sync flags | Every committed valid pending record reconciled, no duplicate cloud records, correct latest state, and no historical alarm flood; report backlog drain time |
| Roles and incident correctness | Execute S-01, S-08, S-09, S-11, S-12, S-16–S-27 and S-29 with owners from two organizations, differently assigned managers and both specialist roles | All unauthorized cases rejected; acknowledgement, assignment, clearance, resolution and notification scope follow the documented state/permission rules |
| Command and customer correctness | Execute S-10, S-13 and S-29, including stale gateway, missed ACK, duplicate command, zero countdown, unknown data and duplicate guest report intake | No success without execution evidence, no expired execution, no false availability, no duplicate report, and no private data in public responses |

The 10-second target assumes running services and the recorded connected-network configuration. Do not hide provider cold starts or connectivity failures by silently excluding them; report them separately as operating limitations. Background push is verified on the chosen Android/browser configuration, not treated as guaranteed delivery or a replacement for the durable inbox.

## 10. Delivery sequence and completion criteria

| Week | Main deliverable | Verification gate |
|---|---|---|
| 1 | Working backend environment, inspected Supabase Auth/SSR/confirmation/onboarding and RLS foundations, Mosquitto/Pi service, MariaDB → FastAPI → Supabase PostgreSQL | Attributed MQTT sample persists locally and remotely; retry is idempotent |
| 2 | Physical scale calibration, sensor quality handling, local conditions/incidents, replacement workflow | Known loads and injected thresholds behave correctly; incidents survive edge-service restart |
| 3 | Role-specific operator web/PWA, join approval/branch/personnel/maps, machine simulator/programs/controls, maintenance workflow | Branch isolation and MQTT/ACK command sequence; incident can progress through service and valid resolution |
| 4 | Flutter cross-company discovery/availability and guest machine reports, operator customer-report triage, background push/inbox, basic event-derived analytics | Android customer privacy/freshness/intake tests and operator notification deep links |
| 5 | Full integration, outage/replay recovery, notification and command failure handling | S-01–S-29 exercised end to end; resolve integration defects |
| 6 | Repeatable evaluation runs, result analysis, report and demonstration preparation | Required targets measured; limitations and evidence recorded; all required workflows demonstrable |
| 7–8, if available | Corrections, repeat affected measurements, supervisor feedback, contingency | No new required capability expansion at the expense of evaluation/reporting |

This is the previously agreed relative implementation sequence, not a reset of the submission date or a claim of progress. Re-estimate the expanded scope against the actual remaining calendar before code implementation; do not lower acceptance targets silently. The current deliverable is documentation only.

Evaluation evidence is collected throughout development, not postponed entirely to Week 6. No required feature is considered complete solely because its UI renders: its contract, permissions, source/freshness states, applicable failure cases, and verification must work.

## 11. Decisions, assumptions, and validation

| Decision/assumption | Reason and validation |
|---|---|
| Next.js operator web/PWA + separate Flutter customer | Reuse operator workflows while preserving a distinct customer app. Validate Android installation, mobile task usability, push and public Flutter journeys. |
| Multiple isolated organizations, one organization-wide role/account and multiple branch assignments | Supersedes the earlier single-business model. Owner approval, both specialist areas and manager read-only branch contacts are required; platform-admin UI remains deferred. Validate API/RLS tenant and domain isolation. |
| Local MQTT and MariaDB on the Pi | Supports the selected branch topology and durable monitoring during WAN loss. Validate transactions, restart recovery and storage monitoring. |
| Supabase Auth and Supabase PostgreSQL | Use the existing project for identities and all cloud business records. Inspect schema, confirmation/email/redirect settings and RLS before implementation; FastAPI remains the business boundary and MariaDB remains offline edge storage. |
| Outbound HTTPS sync and command polling | Fits the approved flow without inbound branch access or a cloud MQTT broker. Validate latency, expiry, duplicate delivery and lost responses. |
| One physical weighing station is sufficient for submission | Tests measurement and replacement behavior while additional sources exercise scale in simulation. Validate procurement, mechanical mounting, rated load and known masses before calibration. |
| Relative MQ-6 evaluation is sufficient for submission | No traceable PPM calibration is established in the prototype. Record actual circuit, conditioning, baseline and threshold evidence before accepting readings as valid. |
| Simulated machines exercise the real gateway transport | Vendor access/protocol is unconfirmed. Verify all required MQTT state/control scenarios; replace only the adapter after vendor evidence arrives. |
| Anonymous cross-company Flutter discovery and guest reports | Public projections reveal only explicitly published branches of active organizations; company logos have fallbacks, location is opt-in, and report contact is restricted. Validate Android S-13/S-29, provider failures, duplicate intake and owner-only branding. |
| Owner-confirmed branch gateway and approved device discovery | A confirmed credential, rather than client-supplied branch text, defines cloud ownership. Code entry on the protected local Pi dashboard yields a pending claim; owner fingerprint confirmation activates it. Pending devices remain diagnostic until reviewed. Validate expiry/replay, interrupted setup, replacement, two-branch isolation, and an attributed first reading in S-28. |
| Staff can interpret incidents and complete work on mobile | Validate the acknowledge → assigned task → service note → cleared/resolved workflow with representative users or disclosed role-play participants; record observations, not an invented usability score. |

Additional accepted decisions are Leaflet/online OSM with a cached limited owner-only Nominatim proxy; Flutter `flutter_map` over policy-compliant online OSM tiles; owner-approved personnel; protected app metadata plus current database grants; account deactivation and historical organization closure; four commissioned cylinder positions by default; combined machines; and guest report intake with operator triage. Validate the route, permission and state matrices before beginning client code. The dedicated gateway and customer implementation blueprints do not replace this PRD or require a rewrite of the original brief.

Remaining setup facts include the actual load-cell range/mounting, MQ-6 circuit/conditioning, existing Supabase schema/Auth email/redirect/RLS configuration, Android test device/browser, and vendor responses. These do not authorize substituting invented measurements or expanding submission scope. Exact calendar deadlines and weekly availability should be recorded when known; the schedule above is relative.

### 11.1 Authoritative references

- [Original frontend brief](Frontend-Specs.md): preserved input; confirmed behavior is specified here.
- [Design guide](DESIGN.md): dark Tailwind presentation and isolated Leaflet vendor-style exception.
- [Supabase Auth users](https://supabase.com/docs/guides/auth/users): identity and editable user metadata boundaries.
- [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security): protected app metadata, stale JWTs and database policy considerations.
- [Supabase server-side integration](https://supabase.com/docs/guides/auth/server-side/creating-a-client): Next.js session/verified-identity integration.
- [Leaflet setup](https://leafletjs.com/examples/quick-start/): required vendor stylesheet and map integration.
- [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/): deliberate limited-use integration, identification, rate limits, caching and no autocomplete/confidential queries.
- [OSM tile policy](https://operations.osmfoundation.org/policies/tiles/): attribution, identifying native-app requests, normal HTTP caching and no bulk prefetch.
- [flutter_map OSM guide](https://docs.fleaflet.dev/tile-servers/using-openstreetmap-direct): Flutter map attribution and user-agent integration.
- [Supabase Storage buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals): public logo retrieval with protected writes and upload limits.
- [Vendor interface questions](VENDOR_MQTT_REQUIREMENTS.md): outstanding information and integration evidence checklist.
- [Gateway and device onboarding blueprint](GATEWAY_DEVICE_ONBOARDING_PLAN.md): planned Pi pairing, discovery, persistence, API and web implementation dependencies; not completed functionality.
- [Customer Flutter app blueprint](CUSTOMER_APP_PLAN.md): anonymous cross-company discovery, public projections, company branding, location, machine details and guest reports; not completed functionality.
- [Next.js PWA guide](https://nextjs.org/docs/app/guides/progressive-web-apps): installation, service worker and push setup.
- [WebKit web push documentation](https://webkit.org/blog/13878/): iOS Home Screen installation/platform considerations.
- [Mosquitto configuration](https://mosquitto.org/man/mosquitto-conf-5.html): broker authentication, persistence and delivery settings.
- [MariaDB InnoDB introduction](https://mariadb.com/docs/server/server-usage/storage-engines/innodb/innodb-storage-engine-introduction): transactional persistence and crash recovery.
- [SparkFun HX711 calibration guide](https://learn.sparkfun.com/tutorials/load-cell-amplifier-hx711-breakout-hookup-guide/arduino-example): zeroing and known-mass calibration.
- [Winsen MQ-6 specifications](https://www.winsen-sensor.com/product/mq-6.html): circuit/test conditions and conditioning requirements; does not validate the prototype's PPM formulas.
- [Aosong AM2302 technical manual](https://www.aosong.com/uploadfiles/2025/04/20250417105409216.pdf): DHT22 measurement cadence and sensor limitations.

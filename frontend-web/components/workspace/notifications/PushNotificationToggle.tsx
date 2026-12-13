"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff, BellRing, Mail, Send, Settings } from "lucide-react";
import {
  fetchPushPreferences,
  fetchPushPublicKey,
  registerPushSubscription,
  sendTestPushAlert,
  unregisterPushSubscription,
  updateEmailAlertFallback,
  updatePushAlertPreferences,
} from "@/app/notifications/actions";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import {
  detectPushSupport,
  ensurePushServiceWorker,
  extractPushKeys,
  getActiveBrowserPushSubscription,
  subscriptionMatchesPublicKey,
  urlBase64ToUint8Array,
  type PushCapabilityStatus,
} from "@/components/workspace/notifications/pushClient";
import type {
  PushAlertPreferenceKey,
  PushAlertPreferencesMap,
} from "@/lib/auth/business";
import { Button, LinkButton } from "@/components/ui";

interface PushNotificationToggleProps {
  variant?: "inline" | "card";
  userRole?: string | null;
  onOpenSettings?: () => void;
}

export interface PushAlertCategoryOption {
  key: PushAlertPreferenceKey;
  label: string;
  roles: readonly string[];
}

export const PUSH_ALERT_CATEGORY_OPTIONS: readonly PushAlertCategoryOption[] = [
  {
    key: "machine_cycle_complete",
    label: "Machine cycle complete",
    roles: ["owner", "branch_manager", "machine_maintenance"],
  },
  {
    key: "machine_fault",
    label: "Machine faults",
    roles: ["owner", "branch_manager", "machine_maintenance"],
  },
  {
    key: "customer_reports",
    label: "Customer reports",
    roles: ["owner", "branch_manager", "machine_maintenance"],
  },
  {
    key: "maintenance_schedule",
    label: "Maintenance schedules",
    roles: ["owner", "branch_manager", "machine_maintenance"],
  },
  {
    key: "lpg_gas_leak",
    label: "LPG gas leak",
    roles: ["owner", "branch_manager", "lpg_maintenance"],
  },
  {
    key: "lpg_low_tank",
    label: "Low tank warnings",
    roles: ["owner", "branch_manager", "lpg_maintenance"],
  },
  {
    key: "lpg_scale_fault",
    label: "LPG scale faults",
    roles: ["owner", "branch_manager", "lpg_maintenance"],
  },
  {
    key: "maintenance_activity",
    label: "Maintenance status & recovery",
    roles: ["owner", "branch_manager", "machine_maintenance", "lpg_maintenance"],
  },
];

export function getPushCategoryOptionsForRole(
  role: string | null | undefined,
): PushAlertCategoryOption[] {
  const cleanRole = (role || "").trim().toLowerCase();
  if (!cleanRole) {
    return [...PUSH_ALERT_CATEGORY_OPTIONS];
  }
  const filtered = PUSH_ALERT_CATEGORY_OPTIONS.filter((item) =>
    item.roles.includes(cleanRole),
  );
  return filtered.length > 0 ? filtered : [...PUSH_ALERT_CATEGORY_OPTIONS];
}

export interface PushStatusPresentation {
  label: string;
  detail: string;
  badgeClass: string;
  canToggle: boolean;
}

export function describePushStatus(status: PushCapabilityStatus): PushStatusPresentation {
  switch (status) {
    case "enabled":
      return {
        label: "Alerts enabled",
        detail: "Faults, LPG alerts, and maintenance transitions notify this device even in the background.",
        badgeClass: "border-positive/30 bg-positive/10 text-positive",
        canToggle: true,
      };
    case "disabled":
      return {
        label: "Alerts off",
        detail: "Receive device notifications for machine faults, LPG alerts, and maintenance status changes.",
        badgeClass: "border-line bg-raised text-muted",
        canToggle: true,
      };
    case "denied":
      return {
        label: "Blocked in browser",
        detail: "Notifications are blocked for this site. Re-enable them in your browser site settings.",
        badgeClass: "border-negative/30 bg-negative/10 text-negative",
        canToggle: false,
      };
    case "insecure_context":
      return {
        label: "HTTPS required",
        detail: "Push alerts require HTTPS or localhost.",
        badgeClass: "border-warning/30 bg-warning/10 text-warning",
        canToggle: false,
      };
    case "ios_install_required":
      return {
        label: "Install app required",
        detail: "Add SpinSense to your Home Screen from Safari Share, then enable push alerts here.",
        badgeClass: "border-warning/30 bg-warning/10 text-warning",
        canToggle: false,
      };
    case "unconfigured":
      return {
        label: "Not configured",
        detail: "Push delivery keys are not configured on the backend service yet.",
        badgeClass: "border-line bg-raised text-muted",
        canToggle: false,
      };
    case "unsupported":
      return {
        label: "Unsupported browser",
        detail: "This browser does not support Web Push notifications.",
        badgeClass: "border-line bg-raised text-muted",
        canToggle: false,
      };
    case "checking":
    default:
      return {
        label: "Checking",
        detail: "Checking notification permission and subscription status…",
        badgeClass: "border-line bg-raised text-muted",
        canToggle: false,
      };
  }
}

export function PushNotificationToggle({
  variant = "inline",
  userRole = null,
  onOpenSettings,
}: PushNotificationToggleProps) {
  const { notify } = useActionToast();
  const [status, setStatus] = useState<PushCapabilityStatus>("checking");
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [emailFallbackEnabled, setEmailFallbackEnabled] = useState<boolean>(false);
  const [operatorEmail, setOperatorEmail] = useState<string | null>(null);
  const [prefsLoaded, setPrefsLoaded] = useState<boolean>(false);
  const [savingEmailPref, setSavingEmailPref] = useState<boolean>(false);
  const [effectiveRole, setEffectiveRole] = useState<string | null>(userRole ?? null);
  const [alertPreferences, setAlertPreferences] = useState<PushAlertPreferencesMap>({});
  const [savingPrefKey, setSavingPrefKey] = useState<PushAlertPreferenceKey | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function inspectState() {
      const prefsPromise =
        variant === "card" ? fetchPushPreferences() : Promise.resolve(null);

      const support = detectPushSupport();
      if (!support.supported) {
        const prefsRes = await prefsPromise;
        if (!cancelled) {
          setStatus(support.reason ?? "unsupported");
          if (prefsRes && prefsRes.ok) {
            setEmailFallbackEnabled(prefsRes.data.email_fallback_enabled);
            setOperatorEmail(prefsRes.data.email);
            if (prefsRes.data.role) setEffectiveRole(prefsRes.data.role);
            if (prefsRes.data.alert_preferences) {
              setAlertPreferences(prefsRes.data.alert_preferences);
            }
            setPrefsLoaded(true);
          }
        }
        return;
      }

      if (Notification.permission === "denied") {
        const prefsRes = await prefsPromise;
        if (!cancelled) {
          setStatus("denied");
          if (prefsRes && prefsRes.ok) {
            setEmailFallbackEnabled(prefsRes.data.email_fallback_enabled);
            setOperatorEmail(prefsRes.data.email);
            if (prefsRes.data.role) setEffectiveRole(prefsRes.data.role);
            if (prefsRes.data.alert_preferences) {
              setAlertPreferences(prefsRes.data.alert_preferences);
            }
            setPrefsLoaded(true);
          }
        }
        return;
      }

      const [keyResult, existingSub, prefsRes] = await Promise.all([
        fetchPushPublicKey(),
        getActiveBrowserPushSubscription(),
        prefsPromise,
      ]);

      if (cancelled) return;

      if (prefsRes && prefsRes.ok) {
        setEmailFallbackEnabled(prefsRes.data.email_fallback_enabled);
        setOperatorEmail(prefsRes.data.email);
        if (prefsRes.data.role) setEffectiveRole(prefsRes.data.role);
        if (prefsRes.data.alert_preferences) {
          setAlertPreferences(prefsRes.data.alert_preferences);
        }
        setPrefsLoaded(true);
      }

      if (!keyResult.ok) {
        setStatus("unconfigured");
        setFeedback(keyResult.message);
        return;
      }

      if (!keyResult.configured || !keyResult.publicKey) {
        setStatus("unconfigured");
        return;
      }

      setPublicKey(keyResult.publicKey);
      const hasMatchingSub = Boolean(
        existingSub && subscriptionMatchesPublicKey(existingSub, keyResult.publicKey),
      );
      setStatus(hasMatchingSub ? "enabled" : "disabled");
    }

    void inspectState();
    return () => {
      cancelled = true;
    };
  }, [variant]);

  async function handleEnable() {
    if (busy || !publicKey) return;
    setBusy(true);
    setFeedback(null);

    try {
      const permission =
        Notification.permission === "granted"
          ? "granted"
          : await Notification.requestPermission();
      if (permission === "denied") {
        setStatus("denied");
        notify({
          id: "push-toggle",
          kind: "error",
          title: "Notifications blocked",
          message: "Enable notification permission in browser site settings first.",
        });
        return;
      }
      if (permission !== "granted") {
        setStatus("disabled");
        return;
      }

      const reg = await ensurePushServiceWorker();
      let sub = await reg.pushManager.getSubscription();
      if (sub && !subscriptionMatchesPublicKey(sub, publicKey)) {
        await sub.unsubscribe();
        sub = null;
      }
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        });
      }

      const serialized = extractPushKeys(sub);
      if (!serialized) {
        const msg = "Browser returned an incomplete push subscription.";
        setFeedback(msg);
        notify({ id: "push-toggle", kind: "error", title: "Push setup failed", message: msg });
        return;
      }

      const saved = await registerPushSubscription(serialized);
      if (!saved.ok) {
        setFeedback(saved.message);
        notify({
          id: "push-toggle",
          kind: "error",
          title: "Push registration failed",
          message: saved.message,
        });
        return;
      }

      setStatus("enabled");
      notify({
        id: "push-toggle",
        kind: "success",
        title: "Device alerts enabled",
        message: "This device is now registered for background push alerts.",
      });
    } catch (error) {
      const msg =
        error instanceof Error && error.message
          ? error.message
          : "Unable to enable push alerts on this device.";
      setFeedback(msg);
      notify({
        id: "push-toggle",
        kind: "error",
        title: "Push setup failed",
        message: msg,
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable() {
    if (busy) return;
    setBusy(true);
    setFeedback(null);

    try {
      const existingSub = await getActiveBrowserPushSubscription();
      const endpoint = existingSub?.endpoint;
      if (existingSub) {
        await existingSub.unsubscribe();
      }
      if (endpoint) {
        const res = await unregisterPushSubscription(endpoint);
        if (!res.ok) {
          setFeedback(res.message);
          notify({
            id: "push-toggle",
            kind: "error",
            title: "Could not revoke device push",
            message: res.message,
          });
          return;
        }
      }
      setStatus("disabled");
      notify({
        id: "push-toggle",
        kind: "success",
        title: "Device alerts disabled",
        message: "Push notifications were turned off for this browser.",
      });
    } catch {
      const msg = "Unable to disable push alerts right now.";
      setFeedback(msg);
      notify({ id: "push-toggle", kind: "error", title: "Disable failed", message: msg });
    } finally {
      setBusy(false);
    }
  }

  async function handleTestPush() {
    if (testing || busy) return;
    setTesting(true);
    setFeedback(null);

    try {
      const res = await sendTestPushAlert();
      if (!res.ok) {
        notify({
          id: "push-test",
          kind: "error",
          title: "Test notification failed",
          message: res.message,
        });
        return;
      }

      const { sent, failed, pruned, total, email_fallback_status } = res.data;
      if (sent > 0) {
        notify({
          id: "push-test",
          kind: "success",
          title: "Test alert sent",
          message: `Dispatched to ${sent} registered ${sent === 1 ? "device" : "devices"}. Check your OS banner tray.`,
        });
      } else if (email_fallback_status === "sent") {
        notify({
          id: "push-test",
          kind: "success",
          title: "Email fallback delivered",
          message: "Web Push did not reach a device; test alert was delivered via email fallback.",
        });
      } else {
        const detail =
          total === 0
            ? "No active push subscription found on the server. Try disabling and re-enabling."
            : `Delivery failed (${failed} failed, ${pruned} expired). Re-enable push on this device.`;
        notify({
          id: "push-test",
          kind: "error",
          title: "Test alert could not be delivered",
          message: detail,
        });
        if (pruned > 0 && failed === 0) {
          setStatus("disabled");
        }
      }
    } finally {
      setTesting(false);
    }
  }

  async function handleToggleEmailFallback() {
    if (savingEmailPref) return;
    const nextValue = !emailFallbackEnabled;
    setSavingEmailPref(true);
    try {
      const res = await updateEmailAlertFallback(nextValue);
      if (!res.ok) {
        notify({
          id: "push-email-pref",
          kind: "error",
          title: "Preference update failed",
          message: res.message,
        });
        return;
      }
      setEmailFallbackEnabled(res.emailFallbackEnabled);
      notify({
        id: "push-email-pref",
        kind: "success",
        title: res.emailFallbackEnabled ? "Email fallback enabled" : "Email fallback disabled",
        message: res.emailFallbackEnabled
          ? "Alerts will fall back to your verified account email if push cannot deliver."
          : "Operator alerts will use Web Push and the workspace inbox only.",
      });
    } finally {
      setSavingEmailPref(false);
    }
  }

  async function handleToggleAlertPreference(
    key: PushAlertPreferenceKey,
    label: string,
    nextChecked: boolean,
  ) {
    if (savingPrefKey) return;
    const prevValue = alertPreferences[key] !== false;
    setAlertPreferences((curr) => ({ ...curr, [key]: nextChecked }));
    setSavingPrefKey(key);
    try {
      const res = await updatePushAlertPreferences({ [key]: nextChecked });
      if (!res.ok) {
        setAlertPreferences((curr) => ({ ...curr, [key]: prevValue }));
        notify({
          id: `push-cat-${key}`,
          kind: "error",
          title: "Push preference update failed",
          message: res.message,
        });
        return;
      }
      if (res.alertPreferences) {
        setAlertPreferences(res.alertPreferences);
      }
      if (res.role) {
        setEffectiveRole(res.role);
      }
      notify({
        id: `push-cat-${key}`,
        kind: "success",
        title: nextChecked ? `${label} enabled` : `${label} muted`,
        message: nextChecked
          ? "Device push alerts are active for this category."
          : "Device push alerts muted for this category. In-app notifications remain active.",
      });
    } finally {
      setSavingPrefKey(null);
    }
  }

  const meta = describePushStatus(status);
  const categoryOptions = getPushCategoryOptionsForRole(effectiveRole ?? userRole);

  if (variant === "inline") {
    return (
      <div className="flex flex-col gap-2 border-b border-rule bg-surface/60 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          {status === "enabled" ? (
            <BellRing className="size-4 shrink-0 text-positive" aria-hidden="true" />
          ) : status === "denied" ? (
            <BellOff className="size-4 shrink-0 text-negative" aria-hidden="true" />
          ) : (
            <Bell className="size-4 shrink-0 text-muted" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-ink">Device push alerts</span>
              <span className={`rounded-lg border px-1.5 py-0.5 text-xs font-medium ${meta.badgeClass}`}>
                {meta.label}
              </span>
            </div>
            {(feedback || !meta.canToggle) && (
              <p className="mt-0.5 text-xs text-muted">{feedback ?? meta.detail}</p>
            )}
          </div>
        </div>

        <div className="flex w-full shrink-0 flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
          {meta.canToggle &&
            (status === "enabled" ? (
              <Button variant="subtle" size="sm" fullWidthOnMobile
                disabled={busy}
                onClick={handleDisable}
              >
                {busy ? "Disabling…" : "Disable push alerts"}
              </Button>
            ) : (
              <Button variant="primary" size="sm" fullWidthOnMobile
                disabled={busy}
                onClick={handleEnable}
              >
                {busy ? "Enabling…" : "Enable push alerts"}
              </Button>
            ))}
          <LinkButton
            href="/account#push-notifications"
            variant="subtle"
            size="sm"
            fullWidthOnMobile
            onClick={() => onOpenSettings?.()}
          >
            <Settings className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Settings</span>
          </LinkButton>
        </div>
      </div>
    );
  }

  return (
    <section
      id="push-notifications"
      aria-labelledby="push-alerts-heading"
      className="scroll-mt-20 rounded-xl border border-rule bg-surface p-5 sm:p-6"
    >
      <div className="flex flex-col gap-3 border-b border-rule pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 id="push-alerts-heading" className="text-base font-semibold text-ink">
              Push notifications
            </h2>
            <span className={`rounded-lg border px-2.5 py-0.5 text-xs font-medium ${meta.badgeClass}`}>
              {meta.label}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted">{meta.detail}</p>
        </div>

        {meta.canToggle && (
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center">
            {status === "enabled" ? (
              <>
                <Button
                  variant="subtle"
                  size="sm"
                  fullWidthOnMobile
                  className="min-h-11 gap-1.5"
                  disabled={testing || busy}
                  onClick={handleTestPush}
                >
                  <Send className="size-3.5" aria-hidden="true" />
                  {testing ? "Sending test…" : "Send test alert"}
                </Button>
                <Button
                  variant="subtle"
                  size="sm"
                  fullWidthOnMobile
                  className="min-h-11"
                  disabled={busy || testing}
                  onClick={handleDisable}
                >
                  {busy ? "Turning off…" : "Turn off"}
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                size="sm"
                fullWidthOnMobile
                className="min-h-11"
                disabled={busy}
                onClick={handleEnable}
              >
                {busy ? "Turning on…" : "Turn on"}
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="mt-4 space-y-3">
        <div>
          <h3 className="text-sm font-medium text-ink">Push Alert Categories</h3>
          <p className="mt-1 text-xs text-muted">
            Applies only to device push notifications; in-app notifications are unchanged.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {categoryOptions.map((item) => {
            const checked = alertPreferences[item.key] !== false;
            const isSaving = savingPrefKey === item.key;
            return (
              <label
                key={item.key}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-line bg-raised px-3.5 py-2.5 text-sm text-ink transition-colors hover:border-muted/60 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-70"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={Boolean(savingPrefKey)}
                  onChange={(event) =>
                    void handleToggleAlertPreference(
                      item.key,
                      item.label,
                      event.target.checked,
                    )
                  }
                  className="size-4 shrink-0 rounded border-line bg-surface accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                />
                <span className="min-w-0 flex-1 font-medium leading-snug text-ink">
                  {item.label}
                </span>
                {isSaving && (
                  <span className="shrink-0 text-xs text-muted">Saving…</span>
                )}
              </label>
            );
          })}
        </div>
      </div>

      {prefsLoaded && (
        <div className="mt-5 flex flex-col gap-3 border-t border-rule pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-2.5">
            <Mail className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-ink">Email alert fallback</span>
                <span
                  className={`rounded-lg border px-2 py-0.5 text-xs font-medium ${
                    emailFallbackEnabled
                      ? "border-positive/30 bg-positive/10 text-positive"
                      : "border-line bg-raised text-muted"
                  }`}
                >
                  {emailFallbackEnabled ? "Enabled" : "Off"}
                </span>
              </div>
              <p className="mt-1 text-xs text-muted">
                {operatorEmail
                  ? `Emails ${operatorEmail} if Web Push has no active devices or fails delivery.`
                  : "Emails your account address if Web Push has no active devices or fails delivery."}
              </p>
            </div>
          </div>

          <Button
            variant={emailFallbackEnabled ? "subtle" : "secondary"}
            size="sm"
            fullWidthOnMobile
            className="min-h-11 shrink-0"
            aria-pressed={emailFallbackEnabled}
            disabled={savingEmailPref}
            onClick={handleToggleEmailFallback}
          >
            {savingEmailPref
              ? "Saving…"
              : emailFallbackEnabled
                ? "Disable email fallback"
                : "Enable email fallback"}
          </Button>
        </div>
      )}

      {feedback && (
        <p role="status" className="mt-3 rounded-lg border border-negative/30 bg-negative/10 px-3 py-2 text-xs text-negative">
          {feedback}
        </p>
      )}
    </section>
  );
}

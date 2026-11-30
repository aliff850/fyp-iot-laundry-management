"use client";

import dynamic from "next/dynamic";
import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import {
  BranchImagesManager,
  type BranchPhotoToastPayload,
} from "@/components/workspace/branches/BranchImagesManager";
import {
  useActionToast,
  withActionToast,
} from "@/components/workspace/common/ActionToastContext";
import type {
  BranchDetail,
  BranchImage,
  ManagerOption,
  WeekdayKey,
  WeeklyHoursSchedule,
} from "@/lib/auth/business";
import {
  updateWorkspaceBranch,
  type UpdateBranchState,
} from "@/app/branches/[branchId]/details/actions";
import { deleteWorkspaceBranch } from "@/app/branches/actions";
import { Button, Input, Select } from "@/components/ui";

const BranchLocationPicker = dynamic(
  () =>
    import("@/components/workspace/branches/BranchLocationPicker").then(
      (mod) => mod.BranchLocationPicker,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-72 w-full items-center justify-center rounded-lg border border-line bg-canvas text-xs text-muted">
        Loading interactive map…
      </div>
    ),
  },
);

const initialState: UpdateBranchState = {};

const HOURS_PRESETS = [
  { label: "24 Hours / Always Open", is24h: true, open: "00:00", close: "23:59" },
  { label: "07:00 - 23:00 (Standard)", is24h: false, open: "07:00", close: "23:00" },
  { label: "06:00 - 00:00 (Late Night)", is24h: false, open: "06:00", close: "00:00" },
  { label: "08:00 - 22:00 (Mall Hours)", is24h: false, open: "08:00", close: "22:00" },
] as const;

function parseInitialHours(raw: string): {
  is24Hours: boolean;
  openTime: string;
  closeTime: string;
} {
  const trimmed = raw.trim();
  if (trimmed.toLowerCase() === "24 hours") {
    return { is24Hours: true, openTime: "07:00", closeTime: "23:00" };
  }
  const match = trimmed.match(/^(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})$/);
  if (match) {
    return { is24Hours: false, openTime: match[1], closeTime: match[2] };
  }
  return { is24Hours: false, openTime: "07:00", closeTime: "23:00" };
}

const WEEKDAY_LABELS: Array<{ key: WeekdayKey; label: string }> = [
  { key: "mon", label: "Mon" },
  { key: "tue", label: "Tue" },
  { key: "wed", label: "Wed" },
  { key: "thu", label: "Thu" },
  { key: "fri", label: "Fri" },
  { key: "sat", label: "Sat" },
  { key: "sun", label: "Sun" },
];

function buildDefaultSchedule(is24h: boolean, open: string, close: string): WeeklyHoursSchedule {
  const interval = is24h
    ? { open: "00:00", close: "24:00" }
    : { open: open || "07:00", close: close || "23:00" };
  return {
    mon: [{ ...interval }],
    tue: [{ ...interval }],
    wed: [{ ...interval }],
    thu: [{ ...interval }],
    fri: [{ ...interval }],
    sat: [{ ...interval }],
    sun: [{ ...interval }],
  };
}

function roleLabel(role: ManagerOption["role"]) {
  if (role === "owner") return "Owner";
  if (role === "branch_manager") return "Branch manager";
  return "Unassigned — promote to Branch manager";
}

export interface BranchDetailsFormProps {
  branch: BranchDetail;
  isOwner: boolean;
  managers: ManagerOption[];
}

export function BranchDetailsForm({
  branch,
  isOwner,
  managers,
}: BranchDetailsFormProps) {
  const router = useRouter();
  const { notify } = useActionToast();
  const boundUpdateAction = updateWorkspaceBranch.bind(null, branch.id);
  const [, action, pending] = useActionState(
    withActionToast(notify, boundUpdateAction, {
      id: `branch-details-${branch.id}`,
      successTitle: "Settings saved",
      errorTitle: "Unable to save settings",
    }),
    initialState,
  );

  const parsedHours = parseInitialHours(branch.opening_hours);
  const [is24Hours, setIs24Hours] = useState(parsedHours.is24Hours);
  const [openTime, setOpenTime] = useState(parsedHours.openTime);
  const [closeTime, setCloseTime] = useState(parsedHours.closeTime);
  const [serviceStatus, setServiceStatus] = useState<"open" | "closed">(branch.service_status);
  const [isPublished, setIsPublished] = useState<boolean>(Boolean(branch.is_published));
  const [scheduleEnabled, setScheduleEnabled] = useState<boolean>(Boolean(branch.weekly_hours));
  const [weeklyHours, setWeeklyHours] = useState<WeeklyHoursSchedule>(
    branch.weekly_hours ??
      buildDefaultSchedule(parsedHours.is24Hours, parsedHours.openTime, parsedHours.closeTime),
  );
  const [latitude, setLatitude] = useState(
    branch.latitude !== null ? String(branch.latitude) : "",
  );
  const [longitude, setLongitude] = useState(
    branch.longitude !== null ? String(branch.longitude) : "",
  );

  const [images, setImages] = useState<BranchImage[]>(branch.images ?? []);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isDeleting, startDeleteTransition] = useTransition();

  const openingHoursValue = is24Hours ? "24 Hours" : `${openTime} - ${closeTime}`;

  const handlePhotoNotify = (payload: BranchPhotoToastPayload) => {
    notify({
      id: `branch-photos-${branch.id}`,
      kind: payload.success ? "success" : "error",
      title: payload.success ? "Branch photos updated" : "Unable to update photos",
      message: payload.message,
    });
  };

  const handleDeleteBranch = () => {
    const toastId = `branch-delete-${branch.id}`;
    notify({
      id: toastId,
      kind: "info",
      title: "Deleting branch",
      message: `Removing ${branch.name}…`,
    });
    startDeleteTransition(async () => {
      const res = await deleteWorkspaceBranch(branch.id);
      if (!res.success) {
        notify({
          id: toastId,
          kind: "error",
          title: "Delete branch failed",
          message: res.message ?? "Unable to delete branch.",
        });
        return;
      }
      notify({
        id: toastId,
        kind: "success",
        title: "Branch deleted",
        message: `${branch.name} removed.`,
      });
      router.push("/branches");
      router.refresh();
    });
  };

  return (
    <div className="space-y-6">
      <form
        action={action}
        aria-label="Edit branch details"
        className="rounded-xl border border-line bg-surface p-5 md:p-6 space-y-6"
      >
        {/* Branch Identity & Service Status */}
        <section className="space-y-4">
          <h2 className="text-sm font-semibold text-ink">Branch Identity & Status</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block space-y-1.5 text-xs text-muted">
              <span>Branch name</span>
              <Input
                name="name"
                required
                maxLength={120}
                defaultValue={branch.name}
              />
            </label>

            <label className="block space-y-1.5 text-xs text-muted">
              <span>Service status</span>
              <Select
                name="service_status"
                value={serviceStatus}
                onChange={(e) => setServiceStatus(e.target.value as "open" | "closed")}
                className="min-h-11 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent"
              >
                <option value="open">Open to customers</option>
                <option value="closed">Closed to customers</option>
              </Select>
            </label>

            <label className="block space-y-1.5 text-xs text-muted">
              <span>Contact phone</span>
              <Input
                name="contact_phone"
                required
                maxLength={32}
                defaultValue={branch.contact_phone} className="font-mono"
              />
            </label>

            {isOwner && managers.length > 0 ? (
              <label className="block space-y-1.5 text-xs text-muted">
                <span>Primary branch manager</span>
                <Select
                  name="primary_manager_user_id"
                  required
                  defaultValue={branch.primary_manager_user_id}
                >
                  {managers.map((manager) => (
                    <option key={manager.user_id} value={manager.user_id}>
                      {manager.full_name} ({roleLabel(manager.role)})
                    </option>
                  ))}
                </Select>
              </label>
            ) : (
              <div className="block space-y-1.5 text-xs text-muted">
                <span>Primary branch manager</span>
                <div className="flex min-h-11 w-full items-center rounded-lg border border-line bg-canvas/60 px-3 text-sm text-ink">
                  {branch.primary_manager?.full_name || "Assigned Branch Manager"}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Customer App Visibility */}
        <section className="space-y-3 border-t border-rule pt-6">
          <h2 className="text-sm font-semibold text-ink">Customer App Visibility</h2>
          <div className="w-full space-y-2 md:max-w-md">
            {isOwner ? (
              <>
                <label className="block space-y-1.5 text-xs text-muted">
                  <span>Customer directory visibility</span>
                  <Select
                    name="is_published"
                    value={isPublished ? "true" : "false"}
                    onChange={(e) => setIsPublished(e.target.value === "true")}
                    className="min-h-11 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <option value="false">Unpublished (hidden from customer app)</option>
                    <option value="true">Published in customer app</option>
                  </Select>
                </label>
                {isPublished && (
                  <p className="text-xs leading-relaxed text-warning">
                    Doing so will make the branch publicly available for customers. Please make sure all details are correct
                  </p>
                )}
              </>
            ) : (
              <div className="block space-y-1.5 text-xs text-muted">
                <span>Customer directory visibility</span>
                <div className="flex min-h-11 w-full items-center rounded-lg border border-line bg-canvas/60 px-3 text-sm text-ink">
                  {branch.is_published ? "Published in customer app" : "Unpublished (owner only)"}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Operating Hours */}
        <section className="space-y-4 border-t border-line pt-5">
          <h2 className="text-sm font-semibold text-ink">Operating Hours</h2>
          <input type="hidden" name="opening_hours" value={openingHoursValue} />
          <div className="rounded-lg border border-line bg-canvas p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {HOURS_PRESETS.map((preset) => {
                  const active = is24Hours
                    ? preset.is24h
                    : !preset.is24h &&
                      openTime === preset.open &&
                      closeTime === preset.close;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setIs24Hours(preset.is24h);
                        if (!preset.is24h) {
                          setOpenTime(preset.open);
                          setCloseTime(preset.close);
                        }
                      }}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                        active
                          ? "border-accent bg-accent/15 text-accent"
                          : "border-line bg-surface text-muted hover:text-ink"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <span className="font-mono text-xs text-ink">{openingHoursValue}</span>
            </div>

            {!is24Hours ? (
              <div className="grid gap-3 sm:grid-cols-2 pt-1">
                <label className="block space-y-1 text-xs text-muted">
                  <span>Opens at</span>
                  <Input
                    type="time"
                    value={openTime}
                    onChange={(e) => setOpenTime(e.target.value || "07:00")} size="sm" className="font-mono"
                  />
                </label>
                <label className="block space-y-1 text-xs text-muted">
                  <span>Closes at</span>
                  <Input
                    type="time"
                    value={closeTime}
                    onChange={(e) => setCloseTime(e.target.value || "23:00")} size="sm" className="font-mono"
                  />
                </label>
              </div>
            ) : null}
          </div>

          <input
            type="hidden"
            name="weekly_hours_json"
            value={scheduleEnabled ? JSON.stringify(weeklyHours) : "null"}
          />

          <div className="rounded-lg border border-line bg-canvas p-3.5 space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-xs font-medium text-ink">
                <input
                  type="checkbox"
                  checked={scheduleEnabled}
                  onChange={(e) => setScheduleEnabled(e.target.checked)}
                  className="size-4 accent-accent"
                />
                <span>Use structured weekly schedule for Open now status</span>
              </label>

              {scheduleEnabled && (
                <Button variant="subtle" size="sm"
                  onClick={() => setWeeklyHours(buildDefaultSchedule(is24Hours, openTime, closeTime))}
                >
                  Apply daily hours to Mon–Sun
                </Button>
              )}
            </div>

            {scheduleEnabled && (
              <div className="space-y-2 pt-1">
                {WEEKDAY_LABELS.map(({ key, label }) => {
                  const dayIntervals = weeklyHours[key] ?? [];
                  const first = dayIntervals[0];
                  const isDayOpen = Boolean(first);
                  const openVal = first?.open ?? "07:00";
                  const closeVal = first?.close === "24:00" ? "23:59" : (first?.close ?? "23:00");
                  return (
                    <div
                      key={key}
                      className="flex flex-col gap-2 rounded-lg border border-rule bg-surface p-2.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex items-center gap-3">
                        <span className="w-10 text-xs font-semibold text-ink">{label}</span>
                        <button
                          type="button"
                          aria-pressed={isDayOpen}
                          onClick={() => {
                            setWeeklyHours((prev) => ({
                              ...prev,
                              [key]: isDayOpen ? [] : [{ open: "07:00", close: "23:00" }],
                            }));
                          }}
                          className={`min-h-11 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                            isDayOpen
                              ? "border-navy-selected bg-navy-selected text-ink"
                              : "border-control bg-canvas text-muted"
                          }`}
                        >
                          {isDayOpen ? "Open" : "Closed"}
                        </button>
                      </div>

                      {isDayOpen && (
                        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                          <label className="block space-y-1 text-xs text-muted">
                            <span className="sm:sr-only">Opens</span>
                            <Input
                              type="time"
                              aria-label={`${label} opening time`}
                              value={openVal}
                              onChange={(e) => {
                                const nextOpen = e.target.value || "07:00";
                                setWeeklyHours((prev) => ({
                                  ...prev,
                                  [key]: [{ open: nextOpen, close: first?.close ?? "23:00" }],
                                }));
                              }} size="sm" className="font-mono"
                            />
                          </label>
                          <label className="block space-y-1 text-xs text-muted">
                            <span className="sm:sr-only">Closes</span>
                            <Input
                              type="time"
                              aria-label={`${label} closing time`}
                              value={closeVal}
                              onChange={(e) => {
                                const nextClose = e.target.value || "23:00";
                                setWeeklyHours((prev) => ({
                                  ...prev,
                                  [key]: [{ open: first?.open ?? "07:00", close: nextClose }],
                                }));
                              }} size="sm" className="font-mono"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Address & Map Coordinates */}
        <section className="space-y-4 border-t border-line pt-5">
          <h2 className="text-sm font-semibold text-ink">Address & Location</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block space-y-1.5 text-xs text-muted md:col-span-2">
              <span>Street address</span>
              <Input
                name="address"
                required
                maxLength={240}
                defaultValue={branch.address}
              />
            </label>
            <label className="block space-y-1.5 text-xs text-muted">
              <span>City</span>
              <Input
                name="city"
                required
                maxLength={100}
                defaultValue={branch.city}
              />
            </label>
            <label className="block space-y-1.5 text-xs text-muted">
              <span>State / region</span>
              <Input
                name="region"
                required
                maxLength={100}
                defaultValue={branch.region}
              />
            </label>
            <label className="block space-y-1.5 text-xs text-muted">
              <span>Postal code</span>
              <Input
                name="postal_code"
                required
                maxLength={20}
                defaultValue={branch.postal_code} className="font-mono"
              />
            </label>
          </div>

          <div className="space-y-2.5 pt-2">
            <h3 className="text-sm font-semibold text-ink">Branch Map Location</h3>
            <BranchLocationPicker
              latitude={latitude}
              longitude={longitude}
              onChange={(lat, lng) => {
                setLatitude(lat);
                setLongitude(lng);
              }}
              allowAddressSearch={isOwner}
              addressContext={[branch.address, branch.city, branch.region].filter(Boolean).join(", ")}
            />
            <input type="hidden" name="latitude" value={latitude} />
            <input type="hidden" name="longitude" value={longitude} />
          </div>
        </section>

        <div className="flex justify-end border-t border-line pt-4">
          <Button variant="primary" fullWidthOnMobile
            type="submit"
            disabled={pending}
            aria-busy={pending}
          >
            {pending ? "Saving changes…" : "Save changes"}
          </Button>
        </div>
      </form>

      <BranchImagesManager
        mode="managed"
        branchId={branch.id}
        images={images}
        onImagesChange={setImages}
        onNotify={handlePhotoNotify}
      />

      {isOwner ? (
        <section className="rounded-xl border border-negative/40 bg-surface p-5 md:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-ink">Delete Branch</h2>
              <p className="text-xs text-muted">
                Permanently remove {branch.name} and unassign its personnel.
              </p>
            </div>

            {!confirmingDelete ? (
              <Button variant="destructive-subtle" size="sm"
                onClick={() => setConfirmingDelete(true)}
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                Delete branch
              </Button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm"
                  disabled={isDeleting}
                  onClick={() => setConfirmingDelete(false)}
                >
                  Cancel
                </Button>
                <Button variant="destructive" size="sm"
                  disabled={isDeleting}
                  onClick={handleDeleteBranch}
                >
                  {isDeleting ? "Deleting…" : "Confirm delete"}
                </Button>
              </div>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}


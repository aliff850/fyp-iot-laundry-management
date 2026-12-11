"use client";

import { useActionState, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Clock } from "lucide-react";
import { uploadBranchImageAction } from "@/app/branches/[branchId]/details/actions";
import { createWorkspaceBranch } from "@/app/branches/new/actions";
import {
  BranchImagesManager,
  type DraftBranchImage,
} from "@/components/workspace/branches/BranchImagesManager";
import { BranchLocationPicker } from "@/components/workspace/branches/BranchLocationPicker";
import {
  useActionToast,
  withActionToast,
} from "@/components/workspace/common/ActionToastContext";
import { textLink } from "@/lib/auth/styles";
import type { ManagerOption } from "@/lib/auth/business";
import {
  BRANCH_CREATE_FIELD_ORDER,
  isStep0FieldError,
  summarizeMissedFieldLabels,
  validateBranchCreateSingleField,
  validateBranchCreateStep0,
  validateBranchCreateStep1,
  type BranchCreateFieldErrors,
  type BranchCreateFieldKey,
} from "@/lib/branches/branchCreateValidation";
import { Button, FormField, Input, LinkButton, Select } from "@/components/ui";

const FIELD_ELEMENT_IDS: Record<BranchCreateFieldKey, string> = {
  name: "branch-create-name",
  address: "branch-create-address",
  city: "branch-create-city",
  region: "branch-create-region",
  postal_code: "branch-create-postal-code",
  contact_phone: "branch-create-contact-phone",
  open_time: "branch-create-open-time",
  close_time: "branch-create-close-time",
  opening_hours: "branch-create-opening-hours",
  location: "branch-create-location",
  primary_manager_user_id: "branch-create-primary-manager",
};

export function BranchCreateForm({ managers }: { managers: ManagerOption[] }) {
  const router = useRouter();
  const { notify } = useActionToast();
  const [step, setStep] = useState(0);
  const [requestId, setRequestId] = useState("");
  const [is24Hours, setIs24Hours] = useState(false);
  const [openTime, setOpenTime] = useState("07:00");
  const [closeTime, setCloseTime] = useState("23:00");
  const [values, setValues] = useState({
    name: "",
    address: "",
    city: "",
    region: "",
    postal_code: "",
    contact_phone: "",
    opening_hours: "07:00 - 23:00",
    latitude: "",
    longitude: "",
    primary_manager_user_id: managers.find(m => m.role === "owner")?.user_id ?? managers[0]?.user_id ?? "",
  });
  const [fieldErrors, setFieldErrors] = useState<BranchCreateFieldErrors>({});
  const [state, action, pending] = useActionState(
    withActionToast(
      notify,
      async (prevState: Awaited<ReturnType<typeof createWorkspaceBranch>>, formData: FormData) => {
        const res = await createWorkspaceBranch(prevState, formData);
        if (res.fieldErrors) {
          setFieldErrors(res.fieldErrors);
          const keys = Object.keys(res.fieldErrors) as BranchCreateFieldKey[];
          if (keys.some(isStep0FieldError)) {
            setStep(0);
          } else if (keys.includes("primary_manager_user_id")) {
            setStep(1);
          }
        }
        return res;
      },
      {
        id: "branch-create-submit",
        successTitle: "Branch created",
        errorTitle: "Branch setup failed",
        resolveSuccessMessage: (s) => s.message || "Branch created successfully.",
      },
    ),
    {},
  );
  const [draftImages, setDraftImages] = useState<DraftBranchImage[]>([]);
  const draftImagesRef = useRef<DraftBranchImage[]>([]);
  const handledBranchIdRef = useRef<string | null>(null);
  const [photoUploadState, setPhotoUploadState] = useState<{
    uploading: boolean;
    error: string | null;
    failedBranchId: string | null;
  }>({ uploading: false, error: null, failedBranchId: null });

  useEffect(() => {
    draftImagesRef.current = draftImages;
  }, [draftImages]);

  useEffect(() => {
    return () => {
      for (const item of draftImagesRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const handleAddDraftFiles = useCallback((files: File[]) => {
    setDraftImages((prev) => [
      ...prev,
      ...files.map((file) => ({
        id: crypto.randomUUID(),
        file,
        previewUrl: URL.createObjectURL(file),
      })),
    ]);
  }, []);

  const handleSetDraftCover = useCallback((id: string) => {
    setDraftImages((prev) => {
      const target = prev.find((item) => item.id === id);
      if (!target) return prev;
      return [target, ...prev.filter((item) => item.id !== id)];
    });
  }, []);

  const handleRemoveDraft = useCallback((id: string) => {
    setDraftImages((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
  }, []);

  const uploadPendingImages = useCallback(
    async (branchId: string, queue: DraftBranchImage[]) => {
      const photoToastId = `branch-create-photos-${branchId}`;
      setPhotoUploadState({
        uploading: true,
        error: null,
        failedBranchId: null,
      });

      for (let i = 0; i < queue.length; i += 1) {
        const item = queue[i];
        notify({
          id: photoToastId,
          kind: "info",
          title: "Uploading branch photos",
          message: `Uploading photo ${i + 1} of ${queue.length}…`,
        });
        const formData = new FormData();
        formData.set("image", item.file);
        const res = await uploadBranchImageAction(branchId, formData);
        if (!res.success) {
          const remaining = queue.slice(i);
          const failureMsg = res.message || `Failed to upload ${item.file.name}.`;
          setDraftImages(remaining);
          setPhotoUploadState({
            uploading: false,
            error: failureMsg,
            failedBranchId: branchId,
          });
          notify({
            id: photoToastId,
            kind: "error",
            title: "Photo upload failed",
            message: failureMsg,
          });
          return;
        }
        URL.revokeObjectURL(item.previewUrl);
      }

      setDraftImages([]);
      setPhotoUploadState({ uploading: false, error: null, failedBranchId: null });
      notify({
        id: photoToastId,
        kind: "success",
        title: "Branch photos uploaded",
        message: `${queue.length} branch photo${queue.length === 1 ? "" : "s"} uploaded.`,
      });
      router.push(`/branches/${branchId}/hardware-setup`);
    },
    [notify, router],
  );

  const clearFieldError = useCallback((...keys: BranchCreateFieldKey[]) => {
    setFieldErrors(prev => {
      let changed = false;
      const next = { ...prev };
      for (const k of keys) {
        if (next[k]) {
          delete next[k];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const buildStep0Input = useCallback(
    (overrides?: Partial<typeof values & { openTime: string; closeTime: string; is24Hours: boolean }>) => {
      const mergedValues = { ...values, ...overrides };
      return {
        name: mergedValues.name,
        address: mergedValues.address,
        city: mergedValues.city,
        region: mergedValues.region,
        postal_code: mergedValues.postal_code,
        contact_phone: mergedValues.contact_phone,
        opening_hours: mergedValues.opening_hours,
        is24Hours: overrides?.is24Hours ?? is24Hours,
        openTime: overrides?.openTime ?? openTime,
        closeTime: overrides?.closeTime ?? closeTime,
        latitude: mergedValues.latitude,
        longitude: mergedValues.longitude,
      };
    },
    [closeTime, is24Hours, openTime, values],
  );

  const validateSingleFieldOnBlur = useCallback(
    (key: BranchCreateFieldKey) => {
      const message = validateBranchCreateSingleField(
        key,
        buildStep0Input(),
        values.primary_manager_user_id,
      );
      setFieldErrors(prev => {
        if (message) {
          if (prev[key] === message) return prev;
          return { ...prev, [key]: message };
        }
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    },
    [buildStep0Input, values.primary_manager_user_id],
  );

  const focusFirstFieldError = useCallback((errors: BranchCreateFieldErrors) => {
    const firstKey = BRANCH_CREATE_FIELD_ORDER.find(k => Boolean(errors[k]));
    if (!firstKey || typeof document === "undefined") return;
    const el = document.getElementById(FIELD_ELEMENT_IDS[firstKey]);
    if (!el) return;
    if (typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    if (typeof (el as HTMLElement).focus === "function") {
      (el as HTMLElement).focus();
    }
  }, []);

  const handleToggle24Hours = (checked: boolean) => {
    setIs24Hours(checked);
    clearFieldError("open_time", "close_time", "opening_hours");
    if (checked) {
      setValues(v => ({ ...v, opening_hours: "24 Hours" }));
    } else {
      const combined = openTime.trim() && closeTime.trim() ? `${openTime} - ${closeTime}` : "";
      setValues(v => ({ ...v, opening_hours: combined }));
    }
  };

  const handleTimeChange = (newOpen: string, newClose: string) => {
    setOpenTime(newOpen);
    setCloseTime(newClose);
    setIs24Hours(false);
    clearFieldError("open_time", "close_time", "opening_hours");
    const combined = newOpen.trim() && newClose.trim() ? `${newOpen} - ${newClose}` : "";
    setValues(v => ({ ...v, opening_hours: combined }));
  };

  useEffect(() => {
    if (state.success && state.branchId) {
      if (handledBranchIdRef.current === state.branchId) return;
      handledBranchIdRef.current = state.branchId;
      const pendingPhotos = draftImagesRef.current;
      if (pendingPhotos.length === 0) {
        router.push(`/branches/${state.branchId}/hardware-setup`);
        return;
      }
      void uploadPendingImages(state.branchId, pendingPhotos);
    } else if (state.success) {
      router.push("/branches");
    }
  }, [state.success, state.branchId, router, uploadPendingImages]);

  const field = (
    name: Exclude<
      BranchCreateFieldKey,
      "open_time" | "close_time" | "opening_hours" | "location" | "primary_manager_user_id"
    >,
    label: string,
    required = true,
    type = "text",
    maxLength?: number,
    pattern?: string,
    placeholder?: string
  ) => {
    const inputId = FIELD_ELEMENT_IDS[name];
    const error = fieldErrors[name];
    const errorId = `${inputId}-error`;
    return (
      <FormField
        label={required ? `${label} *` : label}
        htmlFor={inputId}
        error={error}
        errorId={errorId}
      >
        <Input
          id={inputId}
          name={name}
          value={values[name]}
          onChange={event => {
            const nextVal = event.target.value;
            setValues(v => ({ ...v, [name]: nextVal }));
            clearFieldError(name);
          }}
          onBlur={() => validateSingleFieldOnBlur(name)}
          required={required}
          type={type}
          maxLength={maxLength}
          pattern={pattern}
          placeholder={placeholder}
          invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
        />
      </FormField>
    );
  };

  return (
    <form
      action={action}
      onSubmit={event => {
        if (step !== 2) event.preventDefault();
      }}
      className="mx-auto max-w-3xl mt-7 space-y-6"
      aria-busy={pending}
    >
      <input type="hidden" name="request_id" value={requestId} />

      <ol className="flex flex-wrap items-center gap-3 text-xs text-muted" aria-label="Branch setup steps">
        <li aria-current={step === 0 ? "step" : undefined} className={step === 0 ? "font-semibold text-ink" : ""}>
          1. Details and location
        </li>
        <li aria-current={step === 1 ? "step" : undefined} className={step === 1 ? "font-semibold text-ink" : ""}>
          2. Primary manager
        </li>
        <li aria-current={step === 2 ? "step" : undefined} className={step === 2 ? "font-semibold text-ink" : ""}>
          3. Review
        </li>
      </ol>

      <section className="rounded-xl border border-line bg-surface p-5 md:p-6">
        {step === 0 && (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2">{field("name", "Branch name", true, "text", 120, undefined, "e.g., MSU Shah Alam")}</div>
            <div className="md:col-span-2">{field("address", "Street address", true, "text", 240, undefined, "e.g., Persiaran Sukan, Seksyen 13")}</div>
            {field("city", "City", true, "text", 100, undefined, "e.g., Shah Alam")}
            {field("region", "State or region", true, "text", 100, undefined, "e.g., Selangor")}
            {field("postal_code", "Postal code", true, "text", 20, undefined, "e.g., 40100")}
            {field("contact_phone", "Contact phone", true, "tel", 32, "^[+()0-9 .-]+$", "e.g., +60123456789")}

            {/* Opening Hours Section: 24 Hours / Always Open Toggle with Custom Fallback */}
            <div
              id={FIELD_ELEMENT_IDS.opening_hours}
              className={`md:col-span-2 space-y-3.5 rounded-lg border bg-canvas/40 p-4 ${
                fieldErrors.open_time || fieldErrors.close_time || fieldErrors.opening_hours
                  ? "border-negative"
                  : "border-line"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="size-4 text-accent" aria-hidden="true" />
                  <span className="text-sm font-medium text-ink">Opening Hours *</span>
                </div>
                <div className="flex items-center gap-1.5 rounded-full border border-rule bg-surface px-2.5 py-1 text-xs text-muted">
                  <span>Selected:</span>
                  <span className="font-semibold text-accent">{values.opening_hours || "Not set"}</span>
                </div>
              </div>

              <div className="flex flex-col gap-3">
                {/* 24 Hours Option Toggle Button */}
                <div>
                  <Button
                    variant={is24Hours ? "primary" : "subtle"}
                    size="sm"
                    aria-pressed={is24Hours}
                    onClick={() => handleToggle24Hours(!is24Hours)}
                  >
                    <Clock className="size-4 shrink-0" aria-hidden="true" />
                    <span>24 Hours / Always Open</span>
                  </Button>
                </div>

                {/* Custom Time Inputs or 24/7 Notice */}
                {!is24Hours ? (
                  <div className="grid gap-3 sm:grid-cols-2 pt-2 border-t border-rule">
                    <FormField
                      label="Opening time *"
                      htmlFor={FIELD_ELEMENT_IDS.open_time}
                      error={fieldErrors.open_time}
                      errorId={`${FIELD_ELEMENT_IDS.open_time}-error`}
                    >
                      <Input
                        id={FIELD_ELEMENT_IDS.open_time}
                        type="time"
                        value={openTime}
                        onChange={e => handleTimeChange(e.target.value, closeTime)}
                        onBlur={() => validateSingleFieldOnBlur("open_time")}
                        invalid={Boolean(fieldErrors.open_time)}
                        aria-describedby={fieldErrors.open_time ? `${FIELD_ELEMENT_IDS.open_time}-error` : undefined}
                        required
                      />
                    </FormField>
                    <FormField
                      label="Closing time *"
                      htmlFor={FIELD_ELEMENT_IDS.close_time}
                      error={fieldErrors.close_time}
                      errorId={`${FIELD_ELEMENT_IDS.close_time}-error`}
                    >
                      <Input
                        id={FIELD_ELEMENT_IDS.close_time}
                        type="time"
                        value={closeTime}
                        onChange={e => handleTimeChange(openTime, e.target.value)}
                        onBlur={() => validateSingleFieldOnBlur("close_time")}
                        invalid={Boolean(fieldErrors.close_time)}
                        aria-describedby={fieldErrors.close_time ? `${FIELD_ELEMENT_IDS.close_time}-error` : undefined}
                        required
                      />
                    </FormField>
                  </div>
                ) : (
                  <div className="rounded-xl border border-rule bg-surface/60 px-3.5 py-2.5 text-xs text-muted">
                    Operating 24/7 continuous laundry machine availability without scheduled closing.
                  </div>
                )}

                {fieldErrors.opening_hours && (
                  <p role="alert" className="text-xs font-medium text-negative">
                    {fieldErrors.opening_hours}
                  </p>
                )}

                <input type="hidden" name="opening_hours" value={values.opening_hours} />
              </div>
            </div>

            <div
              id={FIELD_ELEMENT_IDS.location}
              tabIndex={fieldErrors.location ? -1 : undefined}
              className={`md:col-span-2 space-y-3 pt-3 border-t ${
                fieldErrors.location ? "border-negative" : "border-rule"
              }`}
            >
              <div>
                <h2 className="text-base font-semibold text-ink">Branch Map Location</h2>
                <p className="mt-1 text-xs text-muted">
                  Search for an address or click the map to pin coordinates for customer navigation and overview (optional).
                </p>
              </div>

              <BranchLocationPicker
                latitude={values.latitude}
                longitude={values.longitude}
                onChange={(lat, lng) => {
                  setValues(v => ({ ...v, latitude: lat, longitude: lng }));
                  clearFieldError("location");
                }}
                allowAddressSearch
                addressContext={[values.address, values.city, values.region].filter(Boolean).join(", ")}
              />
              {fieldErrors.location && (
                <p role="alert" className="text-xs font-medium text-negative">
                  {fieldErrors.location}
                </p>
              )}
              <input type="hidden" name="latitude" value={values.latitude} />
              <input type="hidden" name="longitude" value={values.longitude} />
            </div>

            <BranchImagesManager
              mode="draft"
              draftImages={draftImages}
              onAddFiles={handleAddDraftFiles}
              onSetCover={handleSetDraftCover}
              onRemove={handleRemoveDraft}
              disabled={pending || photoUploadState.uploading}
            />
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-semibold text-ink">Primary manager</h2>
              <p className="mt-1 text-sm text-muted">
                The organization owner is selected by default. Approved branch managers (including those assigned to other branches) and unassigned personnel are eligible.
              </p>
            </div>
            {managers.length === 0 ? (
              <div className="space-y-1.5">
                <p className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
                  No eligible managers found in this organization.
                </p>
                {fieldErrors.primary_manager_user_id && (
                  <p role="alert" className="text-xs font-medium text-negative">
                    {fieldErrors.primary_manager_user_id}
                  </p>
                )}
              </div>
            ) : (
              <FormField
                label="Manager *"
                htmlFor={FIELD_ELEMENT_IDS.primary_manager_user_id}
                error={fieldErrors.primary_manager_user_id}
                errorId={`${FIELD_ELEMENT_IDS.primary_manager_user_id}-error`}
              >
                <Select
                  id={FIELD_ELEMENT_IDS.primary_manager_user_id}
                  name="primary_manager_user_id"
                  value={values.primary_manager_user_id}
                  onChange={event => {
                    const nextManager = event.target.value;
                    setValues(v => ({ ...v, primary_manager_user_id: nextManager }));
                    clearFieldError("primary_manager_user_id");
                  }}
                  onBlur={() => validateSingleFieldOnBlur("primary_manager_user_id")}
                  invalid={Boolean(fieldErrors.primary_manager_user_id)}
                  aria-describedby={
                    fieldErrors.primary_manager_user_id
                      ? `${FIELD_ELEMENT_IDS.primary_manager_user_id}-error`
                      : undefined
                  }
                  required
                >
                  {managers.map(m => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.full_name} ({m.role === "owner" ? "Owner" : m.role === "branch_manager" ? "Branch manager" : "Eligible (Unassigned)"})
                    </option>
                  ))}
                </Select>
              </FormField>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-semibold text-ink">Review branch</h2>
              <p className="mt-1 text-sm text-muted">
                Verify location information and assigned manager before creating this branch.
              </p>
            </div>
            <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 rounded-lg border border-rule bg-raised/30 p-4 text-sm">
              <div>
                <dt className="text-xs text-muted">Name</dt>
                <dd className="mt-0.5 font-semibold text-ink">{values.name}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Contact</dt>
                <dd className="mt-0.5 font-semibold text-ink tabular-nums">{values.contact_phone}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted">Address</dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {values.address}, {values.city}, {values.region} {values.postal_code}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Hours</dt>
                <dd className="mt-0.5 font-semibold text-ink">{values.opening_hours}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Map coordinates</dt>
                <dd className="mt-0.5 font-semibold text-ink tabular-nums">
                  {values.latitude && values.longitude ? (
                    `${values.latitude}, ${values.longitude}`
                  ) : (
                    <span className="text-muted font-normal">Location not set</span>
                  )}
                </dd>
              </div>
              <div className="sm:col-span-2 border-t border-rule pt-2.5">
                <dt className="text-xs text-muted">Primary manager</dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {managers.find(m => m.user_id === values.primary_manager_user_id)?.full_name || "Unassigned"}
                </dd>
              </div>
              <div className="sm:col-span-2 border-t border-rule pt-2.5">
                <dt className="text-xs text-muted">Branch photos</dt>
                <dd className="mt-0.5 font-semibold text-ink tabular-nums">
                  {draftImages.length > 0
                    ? `${draftImages.length} photo${draftImages.length === 1 ? "" : "s"} ready to upload (optional)`
                    : "None (optional)"}
                </dd>
              </div>
            </dl>
            <p className="text-xs text-muted">
              The branch begins closed to customers. Publishing and device setup follow later.
            </p>
          </div>
        )}
      </section>

      {step === 2 &&
        Object.entries(values).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}

      {photoUploadState.error && photoUploadState.failedBranchId ? (
        <div className="space-y-3 rounded-xl border border-line bg-surface p-4 text-xs text-muted">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <Button variant="secondary" size="sm"
              disabled={draftImages.length === 0 || photoUploadState.uploading}
              onClick={() =>
                void uploadPendingImages(photoUploadState.failedBranchId!, draftImages)
              }
            >
              Retry failed uploads
            </Button>
            <LinkButton
              href={`/branches/${photoUploadState.failedBranchId}/details`}
              variant="secondary"
              size="sm"
            >
              Manage photos in Branch Details
            </LinkButton>
            <Link
              href={`/branches/${photoUploadState.failedBranchId}/hardware-setup`}
              className={textLink}
            >
              Continue to hardware setup
            </Link>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between pt-2">
        <Link href="/branches" className={textLink}>
          Cancel
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          {step > 0 && (
            <Button variant="subtle" onClick={() => setStep(s => s - 1)}>
              Back
            </Button>
          )}
          {step < 2 ? (
            <Button variant="primary"
              onClick={() => {
                if (step === 0) {
                  const step0Errors = validateBranchCreateStep0(buildStep0Input());
                  const missedLabels = summarizeMissedFieldLabels(step0Errors);
                  if (missedLabels.length > 0) {
                    setFieldErrors(step0Errors);
                    focusFirstFieldError(step0Errors);
                    notify({
                      id: "branch-create-validation",
                      kind: "error",
                      title: "Missing or invalid branch details",
                      message: `Please check: ${missedLabels.join(", ")}.`,
                    });
                    return;
                  }
                  setFieldErrors({});
                  if (!requestId) setRequestId(crypto.randomUUID());
                }
                if (step === 1) {
                  const step1Errors = validateBranchCreateStep1(values.primary_manager_user_id);
                  if (step1Errors.primary_manager_user_id) {
                    setFieldErrors(prev => ({ ...prev, ...step1Errors }));
                    focusFirstFieldError(step1Errors);
                    notify({
                      id: "branch-create-validation",
                      kind: "error",
                      title: "Manager required",
                      message: step1Errors.primary_manager_user_id,
                    });
                    return;
                  }
                  setFieldErrors({});
                }
                setStep(s => s + 1);
              }}
            >
              Continue
            </Button>
          ) : (
            <Button variant="primary"
              type="submit"
              disabled={pending || !requestId || photoUploadState.uploading || Boolean(state.branchId)}
            >
              {pending
                ? "Creating…"
                : photoUploadState.uploading
                  ? "Uploading photos…"
                  : "Create branch"}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}

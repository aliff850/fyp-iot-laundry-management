"use client";

import { useActionState } from "react";
import { Building2, Shield, ShieldCheck } from "lucide-react";
import {
  updateOrganizationSettingsAction,
  type OrganizationSettingsActionState,
} from "@/app/personnel/actions";
import { Button, FormField, Input, Select } from "@/components/ui";
import {
  useActionToast,
  withActionToast,
} from "@/components/workspace/common/ActionToastContext";

const TIMEZONE_OPTIONS = [
  "Asia/Kuala_Lumpur",
  "Asia/Singapore",
  "Asia/Jakarta",
  "Asia/Bangkok",
  "Asia/Manila",
  "Asia/Tokyo",
  "UTC",
];

export interface OrganizationSettingsFormProps {
  initialName: string;
  initialTimezone: string;
  roleLabel: string;
  accessScope: string;
}

export function OrganizationSettingsForm({
  initialName,
  initialTimezone,
  roleLabel,
  accessScope,
}: OrganizationSettingsFormProps) {
  const { notify } = useActionToast();
  const initialState: OrganizationSettingsActionState = {
    name: initialName,
    businessTimezone: initialTimezone,
  };
  const [state, action, pending] = useActionState(
    withActionToast(notify, updateOrganizationSettingsAction, {
      id: "organization-settings-save",
      successTitle: "Organization updated",
      errorTitle: "Organization update failed",
    }),
    initialState,
  );

  const displayedName = state.name ?? initialName;
  const displayedTimezone = state.businessTimezone ?? initialTimezone;
  const timezoneChoices = TIMEZONE_OPTIONS.includes(displayedTimezone)
    ? TIMEZONE_OPTIONS
    : [displayedTimezone, ...TIMEZONE_OPTIONS];

  return (
    <div className="space-y-6">
      <form action={action} className="space-y-4">
        <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
          <FormField
            label="Organization name"
            htmlFor="org-settings-name"
            error={state.fieldErrors?.name}
            errorId="org-settings-name-error"
          >
            <Input
              id="org-settings-name"
              name="name"
              type="text"
              required
              minLength={1}
              maxLength={120}
              defaultValue={displayedName}
              invalid={Boolean(state.fieldErrors?.name)}
              aria-describedby={
                state.fieldErrors?.name ? "org-settings-name-error" : undefined
              }
            />
          </FormField>

          <FormField
            label="Business timezone"
            htmlFor="org-settings-timezone"
            error={state.fieldErrors?.business_timezone}
            errorId="org-settings-timezone-error"
          >
            <Select
              id="org-settings-timezone"
              name="business_timezone"
              defaultValue={displayedTimezone}
              invalid={Boolean(state.fieldErrors?.business_timezone)}
              aria-describedby={
                state.fieldErrors?.business_timezone
                  ? "org-settings-timezone-error"
                  : undefined
              }
            >
              {timezoneChoices.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </Select>
          </FormField>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
          <Button
            type="submit"
            variant="primary"
            loading={pending}
            loadingLabel="Saving organization…"
            fullWidthOnMobile
          >
            Save organization
          </Button>
        </div>
      </form>

      <dl className="grid grid-cols-1 gap-3 border-t border-rule pt-5 sm:grid-cols-3">
        <div className="min-w-0 rounded-lg border border-line bg-raised/40 p-4">
          <dt className="flex items-center gap-1.5 text-xs text-muted">
            <Shield className="size-3.5 text-faint" aria-hidden="true" />
            <span>Role</span>
          </dt>
          <dd className="mt-1 text-sm font-semibold text-ink">{roleLabel}</dd>
        </div>

        <div className="min-w-0 rounded-lg border border-line bg-raised/40 p-4">
          <dt className="flex items-center gap-1.5 text-xs text-muted">
            <Building2 className="size-3.5 text-faint" aria-hidden="true" />
            <span>Organization status</span>
          </dt>
          <dd className="mt-1 inline-flex items-center gap-1.5 text-sm font-medium text-positive">
            <span className="size-2 rounded-full bg-positive" aria-hidden="true" />
            <span>Active</span>
          </dd>
        </div>

        <div className="min-w-0 rounded-lg border border-line bg-raised/40 p-4">
          <dt className="flex items-center gap-1.5 text-xs text-muted">
            <ShieldCheck className="size-3.5 text-faint" aria-hidden="true" />
            <span>Access scope</span>
          </dt>
          <dd className="mt-1 text-sm text-ink">{accessScope}</dd>
        </div>
      </dl>
    </div>
  );
}

"use client";

import { useActionState } from "react";
import { Calendar, Mail, ShieldCheck } from "lucide-react";
import {
  updateAccountProfileAction,
  type AccountProfileActionState,
} from "@/app/account/actions";
import { Button, FormField, Input } from "@/components/ui";
import {
  useActionToast,
  withActionToast,
} from "@/components/workspace/common/ActionToastContext";

export interface AccountProfileFormProps {
  initialFullName: string;
  initialPhone: string;
  email: string;
  memberSince: string;
}

export function AccountProfileForm({
  initialFullName,
  initialPhone,
  email,
  memberSince,
}: AccountProfileFormProps) {
  const { notify } = useActionToast();
  const initialState: AccountProfileActionState = {
    fullName: initialFullName,
    phone: initialPhone,
  };
  const [state, action, pending] = useActionState(
    withActionToast(notify, updateAccountProfileAction, {
      id: "account-profile-save",
      successTitle: "Profile saved",
      errorTitle: "Profile save failed",
    }),
    initialState,
  );

  const displayedName = state.fullName ?? initialFullName;
  const displayedPhone = state.phone ?? initialPhone;

  return (
    <section
      aria-labelledby="profile-heading"
      className="rounded-xl border border-line bg-surface p-5 md:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-3">
        <h2 id="profile-heading" className="text-base font-semibold text-ink">
          Profile Details
        </h2>
      </div>

      <form action={action} className="mt-4 space-y-5">
        <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
          <FormField
            label="Full name"
            htmlFor="account-full-name"
            error={state.fieldErrors?.full_name}
            errorId="account-full-name-error"
          >
            <Input
              id="account-full-name"
              name="full_name"
              type="text"
              required
              minLength={2}
              maxLength={100}
              defaultValue={displayedName}
              invalid={Boolean(state.fieldErrors?.full_name)}
              aria-describedby={
                state.fieldErrors?.full_name ? "account-full-name-error" : undefined
              }
            />
          </FormField>

          <FormField
            label="Contact phone"
            htmlFor="account-phone"
            error={state.fieldErrors?.phone}
            errorId="account-phone-error"
          >
            <Input
              id="account-phone"
              name="phone"
              type="tel"
              required
              minLength={7}
              maxLength={32}
              pattern="^[+()0-9 .-]{7,32}$"
              defaultValue={displayedPhone}
              invalid={Boolean(state.fieldErrors?.phone)}
              aria-describedby={
                state.fieldErrors?.phone ? "account-phone-error" : undefined
              }
            />
          </FormField>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
          <Button
            type="submit"
            variant="primary"
            loading={pending}
            loadingLabel="Saving profile…"
            fullWidthOnMobile
          >
            Save profile
          </Button>
        </div>
      </form>

      <dl className="mt-6 grid grid-cols-1 gap-3 border-t border-rule pt-5 sm:grid-cols-3">
        <div className="min-w-0 rounded-lg border border-line bg-raised/40 p-4">
          <dt className="flex items-center gap-1.5 text-xs text-muted">
            <Mail className="size-3.5 text-faint" aria-hidden="true" />
            <span>Email address</span>
          </dt>
          <dd className="mt-1 truncate text-sm text-ink">{email}</dd>
        </div>

        <div className="min-w-0 rounded-lg border border-line bg-raised/40 p-4">
          <dt className="flex items-center gap-1.5 text-xs text-muted">
            <Calendar className="size-3.5 text-faint" aria-hidden="true" />
            <span>Member since</span>
          </dt>
          <dd className="mt-1 text-sm tabular-nums text-ink">{memberSince}</dd>
        </div>

        <div className="min-w-0 rounded-lg border border-line bg-raised/40 p-4">
          <dt className="flex items-center gap-1.5 text-xs text-muted">
            <ShieldCheck className="size-3.5 text-faint" aria-hidden="true" />
            <span>Account status</span>
          </dt>
          <dd className="mt-1 inline-flex items-center gap-1.5 text-sm font-medium text-positive">
            <span className="size-2 rounded-full bg-positive" aria-hidden="true" />
            <span>Active</span>
          </dd>
        </div>
      </dl>
    </section>
  );
}

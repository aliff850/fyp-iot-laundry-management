"use client";

import { useActionState, useState } from "react";
import {
  updateAccountPasswordAction,
  type AccountPasswordActionState,
} from "@/app/account/actions";
import { Button, FormField, Input } from "@/components/ui";
import {
  useActionToast,
  withActionToast,
} from "@/components/workspace/common/ActionToastContext";

const initialState: AccountPasswordActionState = {};

export function AccountPasswordForm() {
  const { notify } = useActionToast();
  const [state, action, pending] = useActionState(
    withActionToast(notify, updateAccountPasswordAction, {
      id: "account-password-save",
      successTitle: "Password updated",
      errorTitle: "Password update failed",
    }),
    initialState,
  );
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [lastClearedAt, setLastClearedAt] = useState<number | undefined>(undefined);

  if (state.success && state.savedAt && state.savedAt !== lastClearedAt) {
    setLastClearedAt(state.savedAt);
    setNewPassword("");
    setConfirmPassword("");
  }

  return (
    <section
      aria-labelledby="password-heading"
      className="rounded-xl border border-line bg-surface p-5 md:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-3">
        <h2 id="password-heading" className="text-base font-semibold text-ink">
          Password
        </h2>
      </div>

      <form action={action} className="mt-4 space-y-5">
        <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
          <FormField
            label="New password"
            htmlFor="account-new-password"
            helpText="Use 8–128 characters."
            helpId="account-new-password-hint"
            error={state.fieldErrors?.new_password}
            errorId="account-new-password-error"
          >
            <Input
              id="account-new-password"
              name="new_password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={128}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              invalid={Boolean(state.fieldErrors?.new_password)}
              aria-describedby={
                state.fieldErrors?.new_password
                  ? "account-new-password-error"
                  : "account-new-password-hint"
              }
            />
          </FormField>

          <FormField
            label="Confirm password"
            htmlFor="account-confirm-password"
            error={state.fieldErrors?.confirm_password}
            errorId="account-confirm-password-error"
          >
            <Input
              id="account-confirm-password"
              name="confirm_password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={128}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              invalid={Boolean(state.fieldErrors?.confirm_password)}
              aria-describedby={
                state.fieldErrors?.confirm_password
                  ? "account-confirm-password-error"
                  : undefined
              }
            />
          </FormField>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
          <Button
            type="submit"
            variant="secondary"
            loading={pending}
            loadingLabel="Updating password…"
            fullWidthOnMobile
          >
            Update password
          </Button>
        </div>
      </form>
    </section>
  );
}

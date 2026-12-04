"use client";

import { useActionState } from "react";
import { Check, X } from "lucide-react";
import { decideJoinRequest } from "@/app/membership-status/actions";
import { Notice } from "@/components/auth/AuthForm";
import { Button } from "@/components/ui";

export function DecisionForm({
  requestId,
}: {
  requestId: string;
  retryRole?: string | null;
}) {
  const [state, action, pending] = useActionState(decideJoinRequest, {});

  return (
    <form action={action} className="mt-3 flex flex-wrap items-center gap-2.5" aria-busy={pending}>
      <input type="hidden" name="requestId" value={requestId} />

      <Button
        type="submit"
        name="decision"
        value="approve"
        variant="primary"
        size="sm"
        disabled={pending}
      >
        <Check className="size-3.5" aria-hidden="true" />
        {pending ? "Approving…" : "Approve"}
      </Button>

      <Button
        type="submit"
        name="decision"
        value="reject"
        variant="destructive-subtle"
        size="sm"
        disabled={pending}
      >
        <X className="size-3.5" aria-hidden="true" />
        {pending ? "Rejecting…" : "Reject"}
      </Button>

      {state.message && (
        <div className="w-full mt-2">
          <Notice kind={state.success ? "success" : "error"}>{state.message}</Notice>
        </div>
      )}
    </form>
  );
}

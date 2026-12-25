"use client";

import React, { useState } from "react";
import { LogOut } from "lucide-react";
import { useSignOutAction } from "@/components/auth/useSignOutAction";
import { Button, ModalDialog, Text } from "@/components/ui";

export function MobileSignOutTab() {
  const [isOpen, setIsOpen] = useState(false);
  const { state, isPending, handleSignOutAction } = useSignOutAction();

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-label="Sign out"
        className="flex flex-col items-center justify-center min-h-13 py-1 px-1 rounded-lg text-on-navy/80 transition-colors hover:text-on-navy hover:bg-navy-hover/60 focus-visible:outline-2 focus-visible:outline-on-navy"
      >
        <LogOut className="size-5 shrink-0" aria-hidden="true" />
        <span className="text-xs font-medium tracking-tight mt-1 truncate max-w-full">
          Sign Out
        </span>
      </button>

      <ModalDialog
        open={isOpen}
        onClose={() => setIsOpen(false)}
        title="Sign out"
        size="md"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setIsOpen(false)}
              disabled={isPending}
              fullWidthOnMobile
            >
              Cancel
            </Button>
            <form action={handleSignOutAction} className="w-full sm:w-auto">
              <Button
                type="submit"
                variant="destructive"
                size="sm"
                loading={isPending}
                loadingLabel="Signing out…"
                fullWidthOnMobile
              >
                Sign out
              </Button>
            </form>
          </>
        }
      >
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-full border border-negative/25 bg-negative/10 text-negative">
            <LogOut className="size-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-2">
            <Text preset="bodyMuted">
              Are you sure you want to sign out of SpinSense?
            </Text>
            {state?.message && (
              <Text preset="meta" className="text-negative">
                {state.message}
              </Text>
            )}
          </div>
        </div>
      </ModalDialog>
    </>
  );
}

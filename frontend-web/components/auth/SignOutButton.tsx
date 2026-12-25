"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LogOut, User } from "lucide-react";
import { Notice } from "@/components/auth/AuthForm";
import { useSignOutAction } from "@/components/auth/useSignOutAction";
import { Button } from "@/components/ui";

interface SignOutButtonProps {
  variant?: "dropdown" | "button";
}

export function SignOutButton({ variant = "dropdown" }: SignOutButtonProps) {
  const { state, isPending, handleSignOutAction } = useSignOutAction();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    function handleClickOutside(event: MouseEvent | TouchEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  if (variant === "button") {
    return (
      <form
        action={handleSignOutAction}
        aria-busy={isPending}
        className="space-y-4"
      >
        {state.message && <Notice>{state.message}</Notice>}
        <Button variant="subtle" className="w-full"
          type="submit"
          disabled={isPending}
        >
          {isPending ? "Signing out…" : "Sign out"}
        </Button>
      </form>
    );
  }

  return (
    <div ref={containerRef} className="relative inline-block text-left">
      <button
        ref={triggerRef}
        type="button"
        id="user-menu-button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label="User account menu"
        onClick={() => setIsOpen((prev) => !prev)}
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-on-navy/35 bg-on-navy/10 text-on-navy transition-colors duration-150 hover:border-on-navy/70 hover:bg-navy-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-on-navy motion-reduce:transition-none"
      >
        <User className="size-5 shrink-0" aria-hidden="true" />
      </button>

      {isOpen && (
        <div
          role="menu"
          aria-orientation="vertical"
          aria-labelledby="user-menu-button"
          className="absolute right-0 top-full mt-2 w-48 rounded-xl border border-line bg-surface p-1.5 shadow-xl z-50 focus:outline-none"
        >
          <div className="py-1" role="none">
            <Link
              href="/account"
              role="menuitem"
              onClick={() => setIsOpen(false)}
              className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-ink transition-colors duration-150 hover:bg-raised focus-visible:outline-2 focus-visible:outline-accent"
            >
              <User className="size-4 shrink-0 text-muted" aria-hidden="true" />
              <span>Account</span>
            </Link>
          </div>

          <div className="my-1 border-t border-rule" role="separator" />

          <div className="py-1" role="none">
            <form
              action={handleSignOutAction}
              aria-busy={isPending}
            >
              <button
                type="submit"
                role="menuitem"
                disabled={isPending}
                className="flex min-h-11 sm:min-h-9 w-full items-center gap-2.5 rounded-full px-3 py-1.5 text-xs font-medium text-negative transition-all duration-150 ease-out motion-safe:enabled:active:scale-95 hover:bg-negative/15 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-raised disabled:text-muted"
              >
                <LogOut className="size-4 shrink-0" aria-hidden="true" />
                <span>{isPending ? "Signing out…" : "Sign Out"}</span>
              </button>
            </form>
          </div>

          {state.message && (
            <div className="border-t border-rule px-3 py-1.5 text-xs text-negative">
              {state.message}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

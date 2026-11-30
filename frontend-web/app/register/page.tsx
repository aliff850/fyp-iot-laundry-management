import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Building2, UsersRound } from "lucide-react";
import { AuthShell } from "@/components/auth/AuthShell";
import { textLink } from "@/lib/auth/styles";

export const metadata: Metadata = { title: "Register" };

export default function RegisterPage() {
  const choiceClass =
    "group flex min-h-24 items-center gap-4 rounded-xl border border-line bg-raised/70 p-5 transition-all duration-150 ease-out hover:border-accent/70 hover:bg-raised motion-safe:active:scale-99 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none";
  return (
    <AuthShell
      title="Find your place in SpinSense"
      description="Create an organization or join the team you work with."
      showBackdrop
    >
      <div className="grid gap-3.5">
        <Link href="/register/owner" className={choiceClass}>
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-accent/40 bg-navy/35 text-ink">
            <Building2 className="size-5 shrink-0" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-ink">I’m an owner</h2>
            <p className="mt-0.5 text-sm leading-relaxed text-muted">
              Create an account for your laundry business.
            </p>
          </div>
          <ArrowRight
            className="size-4 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </Link>

        <Link href="/register/personnel" className={choiceClass}>
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-accent/40 bg-navy/35 text-ink">
            <UsersRound className="size-5 shrink-0" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-ink">I’m joining a team</h2>
            <p className="mt-0.5 text-sm leading-relaxed text-muted">
              Register as branch or maintenance personnel.
            </p>
          </div>
          <ArrowRight
            className="size-4 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </Link>
      </div>

      <p className="mt-6 border-t border-rule pt-4 text-sm text-muted">
        Already registered?{" "}
        <Link href="/login" className={textLink}>
          Log in
        </Link>
      </p>
    </AuthShell>
  );
}

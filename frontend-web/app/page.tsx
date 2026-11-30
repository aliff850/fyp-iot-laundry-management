import { Activity, ArrowRight, Flame, ShieldAlert } from "lucide-react";
import { PublicShell } from "@/components/auth/AuthShell";
import { LandingBackdrop } from "@/components/auth/LandingBackdrop";
import { LinkButton } from "@/components/ui";

const PILLARS = [
  {
    icon: Activity,
    title: "Machine fleet",
    description: "Live cycle state, remote maintenance, and fault visibility across washers and dryers.",
  },
  {
    icon: Flame,
    title: "LPG continuity",
    description: "Continuous tank mass telemetry, calibrated gas safety thresholds, and cylinder swap logs.",
  },
  {
    icon: ShieldAlert,
    title: "Incident response",
    description: "Branch-isolated alert triage, customer reports, and auditable technician service records.",
  },
] as const;

export default function LandingPage() {
  return (
    <PublicShell>
      <main
        id="main-content"
        className="relative isolate flex w-full flex-1 flex-col items-center justify-center overflow-hidden px-4 py-16 text-center md:px-6 md:py-24 xl:px-10"
      >
        <LandingBackdrop />

        <div className="mx-auto flex w-full max-w-3xl flex-col items-center">
          <h1 className="font-display text-2xl leading-snug tracking-wide text-ink sm:text-4xl md:text-5xl">
            Your laundry,
            <br />
            in view.
          </h1>

          <p className="mt-6 max-w-lg text-sm leading-relaxed text-muted sm:text-base">
            Monitor machines, track fuel and respond to incidents across your branches.
          </p>

          <div className="mt-9 flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center sm:justify-center">
            <LinkButton
              href="/login"
              variant="primary"
              fullWidthOnMobile
              className="px-6 sm:min-h-11"
            >
              Log in
              <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
            </LinkButton>
            <LinkButton
              href="/register"
              variant="secondary"
              fullWidthOnMobile
              className="px-6 sm:min-h-11"
            >
              Register
            </LinkButton>
          </div>
        </div>

        <section
          aria-label="Platform capabilities"
          className="mx-auto mt-14 w-full max-w-4xl border-t border-white/15 pt-8 sm:mt-20"
        >
          <ul className="grid grid-cols-1 gap-6 text-left sm:grid-cols-3 sm:gap-8">
            {PILLARS.map(({ icon: Icon, title, description }) => (
              <li key={title} className="min-w-0 space-y-2">
                <div className="flex items-center gap-2.5">
                  <Icon className="size-4 shrink-0 text-accent" aria-hidden="true" />
                  <h2 className="text-sm font-semibold tracking-tight text-ink">
                    {title}
                  </h2>
                </div>
                <p className="text-xs leading-relaxed text-muted sm:text-sm">
                  {description}
                </p>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </PublicShell>
  );
}

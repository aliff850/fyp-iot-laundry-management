import { ArrowRight } from "lucide-react";
import { PublicShell } from "@/components/auth/AuthShell";
import { LandingBackdrop } from "@/components/auth/LandingBackdrop";
import { LinkButton } from "@/components/ui";

export default function LandingPage() {
  return (
    <PublicShell>
      <main
        id="main-content"
        className="relative isolate flex w-full flex-1 flex-col items-center justify-center overflow-hidden px-4 py-16 text-center md:px-6 md:py-24 xl:px-10"
      >
        <LandingBackdrop />

        <div data-theme="dark" className="mx-auto flex w-full max-w-3xl flex-col items-center">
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
      </main>
    </PublicShell>
  );
}

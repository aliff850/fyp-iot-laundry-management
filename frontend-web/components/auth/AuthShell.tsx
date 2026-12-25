import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { LandingBackdrop } from "@/components/auth/LandingBackdrop";
import { LinkButton } from "@/components/ui";

export function PublicShell({ children }: { children: ReactNode }) {
  return (
    <div
      data-theme="light"
      className="flex min-h-screen flex-col bg-canvas text-ink"
    >
      <a href="#main-content" className="sr-only rounded-lg bg-ink p-3 text-surface focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50">Skip to content</a>
      <header className="bg-navy">
        <div className="mx-auto flex min-h-18 w-full max-w-360 items-center justify-center gap-4 px-4 md:px-6 xl:px-10">
          <Link href="/" aria-label="SpinSense Operator home" className="inline-flex min-h-11 items-center gap-2.5 rounded-sm text-base font-semibold tracking-tight text-on-navy focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-on-navy">
            <Image
              src="/branding/spinsense.svg"
              alt=""
              width={24}
              height={24}
              unoptimized
              aria-hidden="true"
              className="size-6 shrink-0 rounded-full"
            />
            SpinSense Operator
          </Link>
        </div>
      </header>
      {children}
      <footer className="bg-navy">
        <div className="mx-auto flex w-full max-w-360 items-center justify-center px-4 py-5 text-center text-xs text-on-navy/85 md:px-6 xl:px-10">
          <span>© 2026 SpinSense</span>
        </div>
      </footer>
    </div>
  );
}

export function AuthShell({
  title,
  description,
  children,
  backHref = "/",
  backLabel = "Back to home",
  showBackdrop = false,
}: {
  title: string;
  description: string;
  children: ReactNode;
  backHref?: string;
  backLabel?: string;
  showBackdrop?: boolean;
}) {
  return (
    <PublicShell>
      <main
        id="main-content"
        className="relative isolate flex flex-1 flex-col items-center justify-center overflow-hidden px-4 py-8 md:px-6 md:py-12"
      >
        {showBackdrop && <LandingBackdrop />}
        <div className="w-full max-w-lg">
          <LinkButton href={backHref} variant="secondary" size="sm">
            <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
            <span>{backLabel}</span>
          </LinkButton>
          <section
            className={`mt-4 rounded-xl border px-5 py-6 md:p-8 ${
              showBackdrop
                ? "border-white/15 bg-surface/95 shadow-2xl"
                : "border-line bg-surface"
            }`}
            aria-labelledby="auth-title"
          >
            <div className="border-b border-rule pb-5">
              <h1
                id="auth-title"
                className="text-2xl font-bold leading-tight tracking-tight text-ink"
              >
                {title}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-muted">{description}</p>
            </div>
            <div className="mt-6">{children}</div>
          </section>
        </div>
      </main>
    </PublicShell>
  );
}

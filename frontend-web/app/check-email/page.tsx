import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, MailCheck } from "lucide-react";
import { AuthShell } from "@/components/auth/AuthShell";
import { AuthForm, Notice } from "@/components/auth/AuthForm";
import { getAuthConfig, getSiteUrl } from "@/lib/auth/config";
import { textLink } from "@/lib/auth/styles";

export const metadata: Metadata = { title: "Check your email" };
export const dynamic = "force-dynamic";

export default async function CheckEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ confirmation?: string }>;
}) {
  const { confirmation } = await searchParams;
  const messages: Record<string, string> = {
    expired: "This confirmation link has expired. Request a new email below.",
    invalid:
      "This confirmation link could not be reused — your email app may have previewed it or it may already be confirmed. Try logging in first, or request a new email below.",
    unavailable:
      "We couldn't complete email confirmation. Please try again or request a new email later.",
  };
  const message =
    confirmation && Object.hasOwn(messages, confirmation)
      ? messages[confirmation]
      : null;

  return (
    <AuthShell
      title="Check your email"
      description="If registration was accepted, you’ll receive a confirmation email. Follow the link, then return to log in."
      showBackdrop
    >
      <div className="space-y-5">
        {message && <Notice>{message}</Notice>}

        <div className="flex items-start gap-3 rounded-xl border border-line bg-raised/60 p-4">
          <MailCheck
            className="mt-0.5 size-5 shrink-0 text-accent"
            aria-hidden="true"
          />
          <p className="text-sm leading-relaxed text-muted">
            Check your spam folder too. Need another link? Enter the email
            address you registered with. If you already registered and confirmed
            this address, try logging in instead.
          </p>
        </div>

        <AuthForm
          mode="resend"
          configured={Boolean(getAuthConfig() && getSiteUrl())}
        />

        <div className="border-t border-rule pt-4">
          <Link href="/login" className={textLink}>
            <ArrowLeft className="size-4" aria-hidden="true" />
            Back to log in
          </Link>
        </div>
      </div>
    </AuthShell>
  );
}

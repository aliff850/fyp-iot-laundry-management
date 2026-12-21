import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/AuthShell";
import { Notice, RefreshButton } from "@/components/auth/AuthForm";
import { SignOutButton } from "@/components/auth/SignOutButton";
import { UnauthPushCleanup } from "@/components/auth/UnauthPushCleanup";
import { OnboardingButton } from "@/components/auth/OnboardingButton";
import { RejectedMembershipActions } from "@/components/auth/RejectedMembershipActions";
import { createClient } from "@/lib/supabase/server";
import { getMembership } from "@/lib/auth/business";
import { getPublicOrganizations } from "@/lib/auth/organizations";
import { activeDestination, safeReturnTo } from "@/lib/auth/redirects";
import { textLink } from "@/lib/auth/styles";

export const metadata: Metadata = { title: "Workspace setup" };
export const dynamic = "force-dynamic";

export default async function MembershipStatusPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeReturnTo((await searchParams).next);
  const login = next ? `/login?${new URLSearchParams({ next })}` : "/login";
  const client = await createClient();
  if (!client) return <AuthShell title="Workspace unavailable" description="We can't verify your session right now. Please try again later."><Link href="/login" className={textLink}>Back to log in</Link></AuthShell>;
  const { data, error } = await client.auth.getUser().catch(() => ({ data: { user: null }, error: true }));
  if (error || !data.user?.email_confirmed_at) redirect(login);
  const result = await getMembership();
  if (!result.ok && result.status === 401) redirect(login);
  const membership = result.ok ? result.value : null;
  if (membership?.state === "active") redirect(activeDestination(next, membership.role));
  const orgDirectory = membership?.state === "rejected" ? await getPublicOrganizations() : null;
  const title = membership?.state === "pending" ? "Waiting for approval" : membership?.state === "approval_pending" ? "Approval in progress" : membership?.state === "rejected" ? "Request declined" : membership?.state === "approved_unassigned" ? "Waiting for a branch" : membership?.state === "deactivated" ? "Account unavailable" : "Complete workspace setup";
  return <AuthShell title={title} description="Your current organization status is checked with the business service.">
    {(membership?.state === "deactivated" || membership?.state === "rejected") && <UnauthPushCleanup />}
    <div className="space-y-6">
      <p className="break-words text-sm text-muted">Signed in as <span className="text-ink">{data.user.email}</span></p>
      {!result.ok && <Notice>{result.message} No workspace access has been assumed.</Notice>}
      {membership?.state === "incomplete" && <><Notice kind="info">Your account is confirmed. Complete or retry business onboarding to create your organization or join request.</Notice><OnboardingButton /></>}
      {membership?.state === "pending" && <Notice kind="info">Your join request is pending owner approval. No branches are available yet.</Notice>}
      {membership?.state === "approval_pending" && <Notice kind="info">Your owner’s approval is being finalized. Ask the owner to retry the recorded decision if this state persists.</Notice>}
      {membership?.state === "rejected" && <Notice kind="info">{membership.organization?.name ? `${membership.organization.name} declined your join request.` : "The organization declined your join request."} You can resend your request or select another organization.</Notice>}
      {membership?.state === "approved_unassigned" && <Notice kind="info">Your role is approved, but no branch is assigned. Branch operations are unavailable.</Notice>}
      {membership?.state === "deactivated" && <Notice>Your account or organization is inactive. Contact the organization owner.</Notice>}
      {membership?.state === "rejected" && membership.organization ? (
        <RejectedMembershipActions
          currentOrganizationId={membership.organization.id}
          currentOrganizationName={membership.organization.name}
          organizations={orgDirectory?.organizations ?? []}
          directoryAvailable={orgDirectory?.status === "ready"}
        />
      ) : (
        <RefreshButton>Check again</RefreshButton>
      )}
      <SignOutButton variant="button" />
    </div>
  </AuthShell>;
}

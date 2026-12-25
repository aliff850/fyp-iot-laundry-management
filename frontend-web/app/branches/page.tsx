import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Building2, Users } from "lucide-react";
import { Notice } from "@/components/auth/AuthForm";
import { Heading, LinkButton, Panel } from "@/components/ui";
import { WorkspaceShell } from "@/components/workspace/layout/WorkspaceShell";
import { MetricCard, MetricGrid } from "@/components/workspace/common/MetricCard";
import { OrganizationLogoBadge } from "@/components/workspace/common/OrganizationLogoBadge";
import { BranchDirectoryView } from "@/components/workspace/branches/BranchDirectoryView";
import { PerformanceChart } from "@/components/workspace/branches/PerformanceChart";
import { fetchBranchesAnalytics } from "@/app/branches/actions";
import { getBranchDirectory, getMembership, getOrganizationAnalytics } from "@/lib/auth/business";

export const metadata: Metadata = { title: "Branches" };
export const dynamic = "force-dynamic";

export default async function BranchesPage() {
  const [member, directory] = await Promise.all([
    getMembership("/me"),
    getBranchDirectory(),
  ]);
  if (!member.ok && member.status === 401) redirect("/login?next=%2Fbranches");
  if (!member.ok) return <WorkspaceShell title="Branches"><Notice>{member.message}</Notice></WorkspaceShell>;
  if (member.value.state !== "active" && member.value.state !== "approved_unassigned") redirect("/membership-status");
  const owner = member.value.state === "active" && member.value.role === "owner";
  const orgName = member.value.organization?.name ?? "Organization";
  const orgLogoUrl = member.value.organization?.logo_url ?? null;
  const analyticsRes = owner && directory.ok ? await getOrganizationAnalytics("week") : null;
  return (
    <WorkspaceShell
      title="Branches"
      organization={member.value.organization?.name}
      owner={owner}
      notificationsEnabled={member.value.state === "active"}
      userRole={member.value.role}
    >
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <OrganizationLogoBadge
            organizationName={orgName}
            logoUrl={orgLogoUrl}
            size="md"
            decorative
          />
          <Heading as="h1" preset="pageTitle" className="min-w-0 break-words">
            {orgName}
          </Heading>
        </div>
      </div>
      {!directory.ok && (
        <Panel variant="spacious">
          <Notice>{directory.message} Your branch data has not been replaced with sample data.</Notice>
          <LinkButton href="/branches" variant="secondary" className="mt-4">
            Retry
          </LinkButton>
        </Panel>
      )}
      {directory.ok && <>
        {owner && directory.value.summary && (
          <Panel
            variant="compact"
            className="sm:p-5"
            aria-labelledby="org-overview-heading"
          >
            <Heading as="h2" preset="sectionTitle" id="org-overview-heading" className="mb-3">
              Organization overview
            </Heading>
            <MetricGrid columns={3} ariaLabel="Organization statistics">
              <MetricCard
                size="overview"
                variant="raised"
                icon={<Building2 className="size-4" aria-hidden="true" />}
                label="Branches"
                value={directory.value.summary.branch_count}
              />
              <MetricCard
                size="overview"
                variant="raised"
                icon={<Users className="size-4" aria-hidden="true" />}
                label="Approved personnel"
                value={directory.value.summary.personnel_count}
              />
              <MetricCard
                size="overview"
                variant="raised"
                icon={<Users className="size-4" aria-hidden="true" />}
                label="Pending requests"
                value={directory.value.summary.pending_request_count}
                href="/personnel"
              />
            </MetricGrid>
          </Panel>
        )}
        {owner && (
          <PerformanceChart
            branchId="all"
            branches={directory.value.branches}
            showReportGenerator={true}
            showAiSummary={true}
            organizationName={member.value.organization?.name ?? "Organization"}
            initialAnalytics={analyticsRes?.ok ? analyticsRes.value : null}
            initialError={analyticsRes && !analyticsRes.ok ? analyticsRes.message : null}
            onFetchPeriod={fetchBranchesAnalytics}
          />
        )}
        <BranchDirectoryView branches={directory.value.branches} owner={owner} />
      </>}
    </div>
  </WorkspaceShell>
  );
}

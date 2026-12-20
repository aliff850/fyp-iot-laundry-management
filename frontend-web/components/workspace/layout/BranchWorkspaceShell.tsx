import React, { Suspense, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, Clock, Phone } from "lucide-react";
import { WorkspaceShell } from "@/components/workspace/layout/WorkspaceShell";
import { Heading, StatusBadge } from "@/components/ui";
import {
  WorkspaceVerticalNav,
  type WorkspaceVerticalNavItem,
} from "@/components/workspace/layout/WorkspaceVerticalNav";
import { ActiveIncidentsBanner } from "@/components/workspace/overview/ActiveIncidentsBanner";
import {
  getBranchActiveIncidentsSummary,
  type BranchDetail,
  type BranchOverviewIncident,
} from "@/lib/auth/business";

export type BranchWorkspaceTab =
  | "overview"
  | "incidents"
  | "machines"
  | "maintenance"
  | "lpg"
  | "customer-reports"
  | "personnel"
  | "details"
  | "hardware-setup";

interface BranchWorkspaceShellProps {
  branch: BranchDetail;
  activeTab: BranchWorkspaceTab;
  userRole: "owner" | "branch_manager" | "machine_maintenance" | "lpg_maintenance";
  organizationName?: string;
  hideIncidentsBanner?: boolean;
  initialActiveIncidents?: {
    totalCount: number;
    incidents: BranchOverviewIncident[];
  };
  children?: ReactNode;
}

async function BranchActiveIncidentsSlot({ branchId }: { branchId: string }) {
  const summaryRes = await getBranchActiveIncidentsSummary(branchId, 5);
  if (!summaryRes.ok || summaryRes.value.total_count <= 0) {
    return null;
  }
  return (
    <ActiveIncidentsBanner
      branchId={branchId}
      incidents={summaryRes.value.incidents}
      totalCount={summaryRes.value.total_count}
    />
  );
}

export function BranchWorkspaceShell({
  branch,
  activeTab,
  userRole,
  organizationName = "Your Organization",
  hideIncidentsBanner = false,
  initialActiveIncidents,
  children,
}: BranchWorkspaceShellProps) {
  const hasKnownActiveIncidents =
    !hideIncidentsBanner &&
    Boolean(
      initialActiveIncidents &&
        (initialActiveIncidents.totalCount > 0 ||
          initialActiveIncidents.incidents.length > 0),
    );
  const navStickyTopClassName = hasKnownActiveIncidents
    ? "md:sticky md:top-40 md:max-h-[calc(100dvh-11rem)] md:overflow-y-auto"
    : undefined;

  const isOwner = userRole === "owner";
  const isManager = userRole === "branch_manager";
  const isMachineTech = userRole === "machine_maintenance";
  const isLpgTech = userRole === "lpg_maintenance";

  // Navigation tab definitions with PRD role permissions
  const tabs: WorkspaceVerticalNavItem[] = [
    {
      id: "overview",
      label: "Overview",
      href: `/branches/${branch.id}/overview`,
      icon: "overview",
      visible: isOwner || isManager,
    },
    {
      id: "incidents",
      label: "Incidents",
      href: `/branches/${branch.id}/incidents`,
      icon: "incidents",
      visible: isOwner || isManager || isMachineTech || isLpgTech,
    },
    {
      id: "machines",
      label: "Machines",
      href: `/branches/${branch.id}/machines`,
      icon: "machines",
      visible: isOwner || isManager || isMachineTech,
    },
    {
      id: "lpg",
      label: "LPG & Safety",
      href: `/branches/${branch.id}/lpg`,
      icon: "lpg",
      visible: isOwner || isManager || isLpgTech,
    },
    {
      id: "maintenance",
      label: "Maintenance Logs",
      href: `/branches/${branch.id}/maintenance`,
      icon: "maintenance",
      visible: isOwner || isManager || isMachineTech || isLpgTech,
    },
    {
      id: "customer-reports",
      label: "Reports",
      href: `/branches/${branch.id}/customer-reports`,
      icon: "reports",
      visible: isOwner || isManager || isMachineTech,
    },
    {
      id: "personnel",
      label: "Branch Personnel",
      href: `/branches/${branch.id}/personnel`,
      icon: "personnel",
      visible: isOwner || isManager,
    },
    {
      id: "hardware-setup",
      label: "Hardware Setup",
      href: `/branches/${branch.id}/hardware-setup`,
      icon: "hardware-setup",
      visible: isOwner || isManager,
    },
    {
      id: "details",
      label: "Details & Setup",
      href: `/branches/${branch.id}/details`,
      icon: "details",
      visible: isOwner || isManager,
    },
  ];

  const headerImage = branch.images?.[0] ?? null;

  return (
    <WorkspaceShell
      title="Branches"
      organization={organizationName}
      owner={isOwner}
      notificationsEnabled
      currentBranchId={branch.id}
      userRole={userRole}
    >
      <div className="space-y-6 md:space-y-8">
        {!hideIncidentsBanner &&
          (initialActiveIncidents ? (
            <ActiveIncidentsBanner
              branchId={branch.id}
              incidents={initialActiveIncidents.incidents}
              totalCount={initialActiveIncidents.totalCount}
            />
          ) : (
            <Suspense fallback={null}>
              <BranchActiveIncidentsSlot branchId={branch.id} />
            </Suspense>
          ))}

        {/* Breadcrumb Bar */}
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs text-muted">
          <Link
            href="/branches"
            className="inline-flex items-center gap-1.5 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>Branches</span>
          </Link>
          <span className="text-line">/</span>
          <span className="font-medium text-ink truncate max-w-xs">{branch.name}</span>
        </nav>

        {/* Main Branch Workspace Layout with Vertical Navigation on Left */}
        <div className="flex flex-col gap-6 md:flex-row md:items-start">
          {/* Left Column: Vertical Collapsible Navigation */}
          <WorkspaceVerticalNav
            items={tabs}
            activeId={activeTab}
            ariaLabel="Branch workspace navigation"
            stickyTopClassName={navStickyTopClassName}
          />

          {/* Right Column: Hero Card & Active Tab Content */}
          <div className="min-w-0 flex-1 space-y-6 md:space-y-8">
            {/* Branch Identity & Meta Hero Card */}
            <div className="overflow-hidden rounded-xl border border-line bg-surface">
              {headerImage?.image_url && (
                <div className="relative h-28 w-full overflow-hidden border-b border-rule bg-raised sm:h-36 md:h-40">
                  <Image
                    src={headerImage.image_url}
                    alt={`${branch.name} cover photo`}
                    fill
                    unoptimized
                    sizes="(max-width: 768px) 100vw, 1024px"
                    className="object-cover"
                  />
                </div>
              )}

              <div className="p-5 md:p-6">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Heading as="h1" preset="pageTitle">
                        {branch.name}
                      </Heading>
                      <StatusBadge
                        tone={branch.service_status === "open" ? "positive" : "warning"}
                        dot
                      >
                        {branch.service_status === "open"
                          ? "Open to customers"
                          : "Closed to customers"}
                      </StatusBadge>
                      <StatusBadge tone={branch.is_published ? "accent" : "neutral"}>
                        {branch.is_published ? "Published" : "Unpublished"}
                      </StatusBadge>
                    </div>
                    <p className="text-xs text-muted">
                      {branch.address}, {branch.city}, {branch.region} {branch.postal_code}
                    </p>
                  </div>

                  {/* Quick Metadata Badge Group */}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted sm:justify-end">
                    <div className="flex items-center gap-1.5">
                      <Clock className="size-3.5 text-faint" aria-hidden="true" />
                      <span>{branch.opening_hours}</span>
                    </div>
                    {/* Phone info */}
                    <div className="flex items-center gap-1.5">
                      <Phone className="size-3.5 text-faint" aria-hidden="true" />
                      <span>{branch.contact_phone}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Content Area */}
            <main id="branch-content" className="space-y-6">
              {children}
            </main>
          </div>
        </div>
      </div>
    </WorkspaceShell>
  );
}

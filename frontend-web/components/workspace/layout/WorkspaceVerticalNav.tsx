"use client";

import React, { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Building2,
  Cpu,
  Flame,
  LayoutDashboard,
  Menu,
  MessageSquareWarning,
  Settings,
  Users,
  WashingMachine,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui";

export type NavIconName =
  | "overview"
  | "incidents"
  | "machines"
  | "maintenance"
  | "lpg"
  | "reports"
  | "customer-reports"
  | "personnel"
  | "details"
  | "branches"
  | "hardware-setup";

export interface WorkspaceVerticalNavItem {
  id: string;
  label: string;
  href: string;
  icon?:
    | NavIconName
    | LucideIcon
    | React.ComponentType<{
        className?: string;
        "aria-hidden"?: boolean | "true" | "false";
      }>;
  visible?: boolean;
}

export interface WorkspaceVerticalNavProps {
  items: WorkspaceVerticalNavItem[];
  activeId: string;
  ariaLabel?: string;
  className?: string;
  defaultCollapsed?: boolean;
  stickyTopClassName?: string;
}

const NAV_COLLAPSED_STORAGE_KEY = "spinsense_branch_nav_collapsed";
const NAV_COLLAPSED_EVENT = "spinsense-nav-collapsed-change";
export const INCIDENTS_BANNER_EVENT = "spinsense-incidents-banner-change";
let memoryCollapsedFallback: boolean | null = null;

function subscribeIncidentsBanner(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(INCIDENTS_BANNER_EVENT, callback);
  return () => {
    window.removeEventListener(INCIDENTS_BANNER_EVENT, callback);
  };
}

function readIncidentsBannerPresent(): boolean {
  if (typeof document === "undefined") return false;
  return document.querySelector('[data-active-incidents-banner="true"]') !== null;
}

function subscribeNavCollapsed(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  window.addEventListener(NAV_COLLAPSED_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(NAV_COLLAPSED_EVENT, callback);
  };
}

function readStoredNavCollapsed(defaultCollapsed: boolean): boolean {
  try {
    const saved = localStorage.getItem(NAV_COLLAPSED_STORAGE_KEY);
    if (saved === "true") return true;
    if (saved === "false") return false;
  } catch {
    // Ignore localStorage error in SSR / strict privacy modes
  }
  return memoryCollapsedFallback ?? defaultCollapsed;
}

function NavItemIcon({
  icon,
  id,
  className,
}: {
  icon?: WorkspaceVerticalNavItem["icon"];
  id: string;
  className?: string;
}) {
  if (icon && typeof icon !== "string") {
    return React.createElement(icon, { className, "aria-hidden": "true" });
  }
  const key = typeof icon === "string" ? icon : id;
  switch (key) {
    case "incidents":
      return <AlertTriangle className={className} aria-hidden="true" />;
    case "machines":
      return <WashingMachine className={className} aria-hidden="true" />;
    case "maintenance":
      return <Wrench className={className} aria-hidden="true" />;
    case "lpg":
      return <Flame className={className} aria-hidden="true" />;
    case "reports":
    case "customer-reports":
      return <MessageSquareWarning className={className} aria-hidden="true" />;
    case "personnel":
      return <Users className={className} aria-hidden="true" />;
    case "details":
      return <Settings className={className} aria-hidden="true" />;
    case "branches":
      return <Building2 className={className} aria-hidden="true" />;
    case "hardware-setup":
      return <Cpu className={className} aria-hidden="true" />;
    default:
      return <LayoutDashboard className={className} aria-hidden="true" />;
  }
}

export function WorkspaceVerticalNav({
  items,
  activeId,
  ariaLabel = "Branch workspace navigation",
  className = "",
  defaultCollapsed = false,
  stickyTopClassName,
}: WorkspaceVerticalNavProps) {
  const isCollapsed = useSyncExternalStore(
    subscribeNavCollapsed,
    () => readStoredNavCollapsed(defaultCollapsed),
    () => defaultCollapsed,
  );
  const bannerPresent = useSyncExternalStore(
    subscribeIncidentsBanner,
    readIncidentsBannerPresent,
    () => false,
  );
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  const toggleCollapse = () => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setIsMobileOpen(prev => !prev);
      return;
    }

    const next = !isCollapsed;
    memoryCollapsedFallback = next;
    try {
      localStorage.setItem(NAV_COLLAPSED_STORAGE_KEY, String(next));
    } catch {
      // Ignore
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(NAV_COLLAPSED_EVENT));
    }
  };

  const visibleItems = items.filter(item => item.visible !== false);
  const activeItem = visibleItems.find(item => item.id === activeId) ?? visibleItems[0];
  const resolvedStickyClasses =
    stickyTopClassName ??
    (bannerPresent
      ? "md:sticky md:top-40 md:max-h-[calc(100dvh-11rem)] md:overflow-y-auto"
      : "md:sticky md:top-24 md:max-h-[calc(100dvh-7rem)] md:overflow-y-auto");

  return (
    <nav
      aria-label={ariaLabel}
      className={`flex flex-col rounded-xl border border-line bg-surface p-2.5 transition-[width] duration-200 ${resolvedStickyClasses} shrink-0 ${
        isCollapsed ? "w-full md:w-16" : "w-full md:w-56"
      } ${className}`.trim()}
    >
      {/* Top Header / Hamburger Row */}
      <div
        className={`flex items-center border-b border-rule pb-2 mb-2 justify-between ${
          isCollapsed ? "md:justify-center md:px-0" : "px-1"
        }`}
      >
        {/* Mobile current active tab indicator (hidden on md+) */}
        <div className="flex items-center gap-2 md:hidden min-w-0">
          {activeItem && (
            <NavItemIcon
              icon={activeItem.icon}
              id={activeItem.id}
              className="size-4 shrink-0 text-accent"
            />
          )}
          <span className="truncate text-xs font-semibold text-ink">
            {activeItem?.label ?? "Navigation"}
          </span>
        </div>

        {/* Desktop title label when expanded (hidden on mobile and hidden when collapsed on desktop) */}
        {!isCollapsed && (
          <span className="hidden md:inline text-xs font-semibold text-muted">
            Menu
          </span>
        )}

        <Button variant="accent-subtle"
          onClick={toggleCollapse}
          aria-label={
            isMobileOpen
              ? "Close navigation"
              : isCollapsed
              ? "Expand navigation"
              : "Collapse navigation"
          }
          aria-expanded={isMobileOpen || !isCollapsed}
        >
          {isMobileOpen ? (
            <>
              <X className="size-4 md:hidden" aria-hidden="true" />
              <Menu className="hidden md:block size-4" aria-hidden="true" />
            </>
          ) : (
            <Menu className="size-4" aria-hidden="true" />
          )}
        </Button>
      </div>

      {/* Navigation Items List */}
      <div
        className={`${
          isMobileOpen ? "flex" : "hidden"
        } md:flex flex-col gap-1`}
        role="list"
      >
        {visibleItems.map(item => {
          const isActive = activeId === item.id;

          return (
            <Link
              key={item.id}
              href={item.href}
              prefetch={false}
              onClick={() => setIsMobileOpen(false)}
              title={isCollapsed ? item.label : undefined}
              aria-label={isCollapsed ? item.label : undefined}
              aria-current={isActive ? "page" : undefined}
              className={`inline-flex min-h-11 md:min-h-10 items-center rounded-lg border text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-accent ${
                isCollapsed
                  ? "justify-start gap-3 px-2.5 py-2 md:justify-center md:gap-0 md:px-2"
                  : "gap-3 px-2.5 py-2"
              } ${
                isActive
                  ? "border-navy-selected bg-navy-selected font-semibold text-on-navy"
                  : "border-transparent text-muted hover:border-line hover:bg-raised hover:text-ink"
              }`}
            >
              <NavItemIcon
                icon={item.icon}
                id={item.id}
                className={`size-4 shrink-0 ${isActive ? "text-on-navy" : ""}`}
              />
              {isCollapsed ? (
                <span className="truncate md:sr-only">{item.label}</span>
              ) : (
                <span className="truncate">{item.label}</span>
              )}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}


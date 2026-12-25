"use client";

import Image from "next/image";
import { useState } from "react";

export type OrganizationLogoBadgeSize = "sm" | "md" | "lg";

const SIZE_STYLES: Record<
  OrganizationLogoBadgeSize,
  { container: string; px: number; text: string }
> = {
  sm: { container: "size-8 rounded-lg", px: 32, text: "text-xs" },
  md: { container: "size-10 rounded-xl", px: 40, text: "text-sm" },
  lg: { container: "size-14 rounded-xl", px: 56, text: "text-base" },
};

export interface OrganizationLogoBadgeProps {
  organizationName: string;
  logoUrl?: string | null;
  size?: OrganizationLogoBadgeSize;
  decorative?: boolean;
  className?: string;
}

export function getOrganizationInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "SS";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function OrganizationLogoBadge({
  organizationName,
  logoUrl,
  size = "md",
  decorative = false,
  className = "",
}: OrganizationLogoBadgeProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const normalizedUrl = logoUrl?.trim() ? logoUrl.trim() : null;
  const showImage = Boolean(normalizedUrl) && failedUrl !== normalizedUrl;
  const spec = SIZE_STYLES[size];
  const initials = getOrganizationInitials(organizationName);
  const displayName = organizationName.trim() || "Organization";

  if (showImage && normalizedUrl) {
    return (
      <span
        aria-hidden={decorative ? true : undefined}
        className={`inline-flex shrink-0 items-center justify-center overflow-hidden border border-line bg-surface ${spec.container} ${className}`.trim()}
      >
        <Image
          src={normalizedUrl}
          alt={decorative ? "" : `${displayName} logo`}
          width={spec.px}
          height={spec.px}
          unoptimized
          onError={() => setFailedUrl(normalizedUrl)}
          className="h-full w-full object-cover"
        />
      </span>
    );
  }

  return (
    <span
      role={decorative ? undefined : "img"}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : `${displayName} badge`}
      className={`inline-flex shrink-0 select-none items-center justify-center overflow-hidden border border-line bg-navy font-bold tracking-wide text-on-navy ${spec.container} ${spec.text} ${className}`.trim()}
    >
      {initials}
    </span>
  );
}

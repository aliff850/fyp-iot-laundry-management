import React from "react";
import { Heading } from "./Typography";

export type PanelVariant = "default" | "spacious" | "navy" | "compact";

const PANEL_VARIANTS: Record<PanelVariant, string> = {
  default: "rounded-xl border border-line bg-surface p-5 md:p-6",
  spacious: "rounded-xl border border-line bg-surface px-5 py-5 md:p-7",
  navy: "rounded-xl border border-line bg-navy p-5 text-on-navy md:p-6",
  compact: "rounded-xl border border-line bg-surface p-4",
};

export interface PanelProps extends React.HTMLAttributes<HTMLElement> {
  as?: "section" | "div" | "article";
  variant?: PanelVariant;
}

export function Panel({
  as = "section",
  variant = "default",
  className = "",
  children,
  ...rest
}: PanelProps) {
  const Tag = as;
  return (
    <Tag
      className={`min-w-0 ${PANEL_VARIANTS[variant]} ${className}`.trim()}
      {...rest}
    >
      {children}
    </Tag>
  );
}

export interface WellProps extends React.HTMLAttributes<HTMLElement> {
  as?: "div" | "article" | "li";
  interactive?: boolean;
}

export function Well({
  as = "div",
  interactive = false,
  className = "",
  children,
  ...rest
}: WellProps) {
  const Tag = as;
  const hoverClass = interactive
    ? "transition-colors duration-150 hover:border-control/70 hover:bg-raised/80 motion-reduce:transition-none"
    : "";
  return (
    <Tag
      className={`min-w-0 rounded-lg border border-line bg-raised/50 p-4 ${hoverClass} ${className}`.trim()}
      {...rest}
    >
      {children}
    </Tag>
  );
}

export interface SectionHeaderProps {
  title: string;
  titleId?: string;
  actions?: React.ReactNode;
  className?: string;
}

export function SectionHeader({
  title,
  titleId,
  actions,
  className = "",
}: SectionHeaderProps) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 border-b border-rule pb-3 ${className}`.trim()}
    >
      <Heading as="h2" preset="sectionTitle" id={titleId}>
        {title}
      </Heading>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

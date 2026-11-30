import React from "react";

export const TEXT_PRESETS = {
  pageTitle: "text-2xl font-bold leading-tight tracking-tight text-ink",
  sectionTitle: "text-base font-semibold leading-snug text-ink",
  cardTitle: "text-sm font-semibold leading-snug text-ink",
  kpiHero: "text-4xl font-semibold leading-none tracking-tight text-ink tabular-nums",
  kpiValue: "text-2xl font-semibold leading-tight text-ink tabular-nums",
  body: "text-sm font-normal leading-normal text-ink",
  bodyMuted: "text-sm font-normal leading-normal text-muted",
  label: "text-sm font-medium leading-normal text-ink",
  meta: "text-xs font-normal leading-normal text-muted",
  caption: "text-xs font-normal leading-normal text-faint",
} as const;

export type TextPreset = keyof typeof TEXT_PRESETS;
export type HeadingPreset = "pageTitle" | "sectionTitle" | "cardTitle";

export interface HeadingProps extends React.HTMLAttributes<HTMLHeadingElement> {
  as?: "h1" | "h2" | "h3" | "h4";
  preset?: HeadingPreset;
}

export function Heading({
  as = "h2",
  preset = "sectionTitle",
  className = "",
  children,
  ...rest
}: HeadingProps) {
  const Tag = as;
  return (
    <Tag
      className={`${TEXT_PRESETS[preset]} ${className}`.trim()}
      {...rest}
    >
      {children}
    </Tag>
  );
}

export interface TextProps extends React.HTMLAttributes<HTMLElement> {
  as?: "p" | "span" | "div";
  preset?: TextPreset;
}

export function Text({
  as = "p",
  preset = "body",
  className = "",
  children,
  ...rest
}: TextProps) {
  const Tag = as;
  return (
    <Tag
      className={`${TEXT_PRESETS[preset]} ${className}`.trim()}
      {...rest}
    >
      {children}
    </Tag>
  );
}

export interface MetricValueProps {
  value: React.ReactNode;
  unit?: string;
  size?: "hero" | "value";
  className?: string;
}

export function MetricValue({
  value,
  unit,
  size = "value",
  className = "",
}: MetricValueProps) {
  const preset = size === "hero" ? TEXT_PRESETS.kpiHero : TEXT_PRESETS.kpiValue;
  return (
    <span className={`inline-flex items-baseline gap-1 ${className}`.trim()}>
      <span className={preset}>{value}</span>
      {unit && <span className="text-sm font-normal text-muted">{unit}</span>}
    </span>
  );
}

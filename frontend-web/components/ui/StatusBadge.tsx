import React from "react";

export type StatusBadgeTone =
  | "positive"
  | "warning"
  | "negative"
  | "idle"
  | "accent"
  | "neutral";

const TONE_CLASSES: Record<StatusBadgeTone, string> = {
  positive: "border-positive/35 bg-positive/12 text-positive",
  warning: "border-warning/35 bg-warning/12 text-warning",
  negative: "border-negative/35 bg-negative/12 text-negative",
  idle: "border-idle/35 bg-idle/12 text-idle",
  accent: "border-accent/35 bg-accent/12 text-accent",
  neutral: "border-line bg-raised text-muted",
};

const DOT_CLASSES: Record<StatusBadgeTone, string> = {
  positive: "bg-positive",
  warning: "bg-warning",
  negative: "bg-negative",
  idle: "bg-idle",
  accent: "bg-accent",
  neutral: "bg-muted",
};

export interface StatusBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: StatusBadgeTone;
  dot?: boolean;
  icon?: React.ReactNode;
}

export function StatusBadge({
  tone = "neutral",
  dot = false,
  icon,
  className = "",
  children,
  ...rest
}: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-0.5 text-xs font-medium ${TONE_CLASSES[tone]} ${className}`.trim()}
      {...rest}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={`size-1.5 shrink-0 rounded-full ${DOT_CLASSES[tone]}`}
        />
      )}
      {icon && (
        <span aria-hidden="true" className="shrink-0">
          {icon}
        </span>
      )}
      {children}
    </span>
  );
}

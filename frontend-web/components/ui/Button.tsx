import React from "react";
import Link, { type LinkProps } from "next/link";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "subtle"
  | "ghost"
  | "destructive"
  | "destructive-subtle"
  | "positive-subtle"
  | "warning-subtle"
  | "accent-subtle";

export type ButtonSize = "md" | "sm" | "icon";

const BASE_CLASSES =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full border transition-all duration-150 ease-out motion-safe:enabled:active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:border-line disabled:bg-raised disabled:text-muted motion-reduce:transition-none";

const LINK_BASE_CLASSES =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full border transition-all duration-150 ease-out motion-safe:active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "border-navy bg-navy font-semibold text-on-navy enabled:hover:border-navy-hover enabled:hover:bg-navy-hover enabled:active:bg-navy-selected",
  secondary:
    "border-control/70 bg-raised font-medium text-ink enabled:hover:border-accent/70 enabled:hover:bg-raised/80",
  subtle:
    "border-line bg-raised font-medium text-ink enabled:hover:border-control enabled:hover:bg-raised/80",
  ghost:
    "border-transparent bg-transparent font-medium text-muted enabled:hover:bg-raised enabled:hover:text-ink",
  destructive:
    "border-negative bg-negative font-semibold text-on-destructive enabled:hover:border-ink enabled:hover:bg-negative/90",
  "destructive-subtle":
    "border-negative/50 bg-negative/10 font-medium text-negative enabled:hover:border-negative enabled:hover:bg-negative/20",
  "positive-subtle":
    "border-positive/45 bg-positive/12 font-medium text-positive enabled:hover:border-positive enabled:hover:bg-positive/20",
  "warning-subtle":
    "border-warning/45 bg-warning/12 font-medium text-warning enabled:hover:border-warning enabled:hover:bg-warning/20",
  "accent-subtle":
    "border-accent/55 bg-accent/15 font-semibold text-ink enabled:hover:border-accent enabled:hover:bg-accent/25",
};

const LINK_VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "border-navy bg-navy font-semibold text-on-navy hover:border-navy-hover hover:bg-navy-hover active:bg-navy-selected",
  secondary:
    "border-control/70 bg-raised font-medium text-ink hover:border-accent/70 hover:bg-raised/80",
  subtle:
    "border-line bg-raised font-medium text-ink hover:border-control hover:bg-raised/80",
  ghost:
    "border-transparent bg-transparent font-medium text-muted hover:bg-raised hover:text-ink",
  destructive:
    "border-negative bg-negative font-semibold text-on-destructive hover:border-ink hover:bg-negative/90",
  "destructive-subtle":
    "border-negative/50 bg-negative/10 font-medium text-negative hover:border-negative hover:bg-negative/20",
  "positive-subtle":
    "border-positive/45 bg-positive/12 font-medium text-positive hover:border-positive hover:bg-positive/20",
  "warning-subtle":
    "border-warning/45 bg-warning/12 font-medium text-warning hover:border-warning hover:bg-warning/20",
  "accent-subtle":
    "border-accent/55 bg-accent/15 font-semibold text-ink hover:border-accent hover:bg-accent/25",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  md: "min-h-11 sm:min-h-9 px-4 py-1.5 text-sm",
  sm: "min-h-11 sm:min-h-8 px-3 py-1 text-xs",
  icon: "min-h-11 min-w-11 size-11 sm:min-h-9 sm:min-w-9 sm:size-9 shrink-0 p-0",
};

export interface ButtonClassOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidthOnMobile?: boolean;
  asLink?: boolean;
  className?: string;
}

export function buttonClasses({
  variant = "secondary",
  size = "md",
  fullWidthOnMobile = false,
  asLink = false,
  className = "",
}: ButtonClassOptions = {}): string {
  const base = asLink ? LINK_BASE_CLASSES : BASE_CLASSES;
  const tone = asLink ? LINK_VARIANT_CLASSES[variant] : VARIANT_CLASSES[variant];
  const widthClass = fullWidthOnMobile ? "w-full sm:w-auto" : "";
  return [base, tone, SIZE_CLASSES[size], widthClass, className]
    .filter(Boolean)
    .join(" ");
}

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  loadingLabel?: string;
  fullWidthOnMobile?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      variant = "secondary",
      size = "md",
      loading = false,
      loadingLabel,
      fullWidthOnMobile = false,
      disabled,
      type = "button",
      className = "",
      children,
      ...rest
    },
    ref
  ) {
    const isDisabled = Boolean(disabled || loading);

    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        className={buttonClasses({
          variant,
          size,
          fullWidthOnMobile,
          className,
        })}
        {...rest}
      >
        {loading && loadingLabel ? loadingLabel : children}
      </button>
    );
  }
);

export interface LinkButtonProps
  extends LinkProps,
    Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, keyof LinkProps> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidthOnMobile?: boolean;
}

export function LinkButton({
  variant = "secondary",
  size = "md",
  fullWidthOnMobile = false,
  className = "",
  children,
  ...rest
}: LinkButtonProps) {
  return (
    <Link
      className={buttonClasses({
        variant,
        size,
        fullWidthOnMobile,
        asLink: true,
        className,
      })}
      {...rest}
    >
      {children}
    </Link>
  );
}

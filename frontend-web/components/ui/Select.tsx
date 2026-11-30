import React from "react";
import { ChevronDown } from "lucide-react";

export type SelectSize = "md" | "sm";
export type SelectTone = "canvas" | "raised";

const BASE_CLASSES =
  "appearance-none min-w-0 rounded-xl border border-control/80 text-ink transition-colors duration-150 enabled:hover:border-control focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:border-line disabled:bg-raised disabled:text-muted aria-invalid:border-negative motion-reduce:transition-none";

const TONE_CLASSES: Record<SelectTone, string> = {
  canvas: "bg-canvas enabled:hover:bg-raised/40",
  raised: "bg-raised enabled:hover:bg-raised/80",
};

const SIZE_CLASSES: Record<SelectSize, string> = {
  md: "min-h-11 sm:min-h-10 pl-3.5 pr-9 py-2 text-sm",
  sm: "min-h-11 sm:min-h-8 pl-3 pr-8 py-1 text-xs",
};

export interface SelectClassOptions {
  size?: SelectSize;
  tone?: SelectTone;
  invalid?: boolean;
  fullWidth?: boolean;
  className?: string;
}

export function selectClasses({
  size = "md",
  tone = "canvas",
  invalid = false,
  fullWidth = true,
  className = "",
}: SelectClassOptions = {}): string {
  return [
    BASE_CLASSES,
    TONE_CLASSES[tone],
    SIZE_CLASSES[size],
    fullWidth ? "w-full" : "w-full sm:w-auto",
    invalid ? "border-negative" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

export interface SelectProps
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "size"> {
  size?: SelectSize;
  tone?: SelectTone;
  invalid?: boolean;
  fullWidth?: boolean;
  wrapperClassName?: string;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  function Select(
    {
      size = "md",
      tone = "canvas",
      invalid = false,
      fullWidth = true,
      wrapperClassName = "",
      className = "",
      "aria-invalid": ariaInvalid,
      children,
      ...rest
    },
    ref
  ) {
    const resolvedInvalid = invalid || ariaInvalid === true || ariaInvalid === "true";
    const widthWrapper = fullWidth ? "w-full" : "w-full sm:w-auto";
    const chevronRight = size === "sm" ? "right-2.5" : "right-3";

    return (
      <div className={`relative min-w-0 ${widthWrapper} ${wrapperClassName}`.trim()}>
        <select
          ref={ref}
          aria-invalid={ariaInvalid ?? (invalid ? true : undefined)}
          className={selectClasses({
            size,
            tone,
            invalid: resolvedInvalid,
            fullWidth,
            className,
          })}
          {...rest}
        >
          {children}
        </select>
        <ChevronDown
          aria-hidden="true"
          className={`pointer-events-none absolute ${chevronRight} top-1/2 size-4 -translate-y-1/2 text-muted`}
        />
      </div>
    );
  }
);

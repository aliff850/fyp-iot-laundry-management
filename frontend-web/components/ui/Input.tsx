import React from "react";

export type InputSize = "md" | "sm";

const BASE_CLASSES =
  "w-full min-w-0 rounded-xl border border-control/80 bg-canvas text-ink placeholder:text-faint transition-colors duration-150 enabled:hover:border-control enabled:hover:bg-raised/40 focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:border-line disabled:bg-raised disabled:text-muted aria-invalid:border-negative motion-reduce:transition-none";

const SIZE_CLASSES: Record<InputSize, string> = {
  md: "min-h-11 sm:min-h-10 px-3.5 py-2 text-sm",
  sm: "min-h-11 sm:min-h-8 px-3 py-1 text-xs",
};

export interface InputClassOptions {
  size?: InputSize;
  invalid?: boolean;
  hasLeadingIcon?: boolean;
  hasTrailingSlot?: boolean;
  className?: string;
}

export function inputClasses({
  size = "md",
  invalid = false,
  hasLeadingIcon = false,
  hasTrailingSlot = false,
  className = "",
}: InputClassOptions = {}): string {
  return [
    BASE_CLASSES,
    SIZE_CLASSES[size],
    invalid ? "border-negative" : "",
    hasLeadingIcon ? "pl-10" : "",
    hasTrailingSlot ? "pr-10" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

export interface InputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size"> {
  size?: InputSize;
  invalid?: boolean;
  leadingIcon?: React.ReactNode;
  trailingSlot?: React.ReactNode;
  wrapperClassName?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  function Input(
    {
      size = "md",
      invalid = false,
      leadingIcon,
      trailingSlot,
      wrapperClassName = "",
      className = "",
      "aria-invalid": ariaInvalid,
      ...rest
    },
    ref
  ) {
    const resolvedInvalid = invalid || ariaInvalid === true || ariaInvalid === "true";
    const inputEl = (
      <input
        ref={ref}
        {...rest}
        aria-invalid={ariaInvalid ?? (invalid ? true : undefined)}
        className={inputClasses({
          size,
          invalid: resolvedInvalid,
          hasLeadingIcon: Boolean(leadingIcon),
          hasTrailingSlot: Boolean(trailingSlot),
          className,
        })}
      />
    );

    if (!leadingIcon && !trailingSlot) {
      return inputEl;
    }

    return (
      <div className={`relative min-w-0 w-full ${wrapperClassName}`.trim()}>
        {leadingIcon && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
          >
            {leadingIcon}
          </span>
        )}
        {inputEl}
        {trailingSlot && (
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2">
            {trailingSlot}
          </span>
        )}
      </div>
    );
  }
);

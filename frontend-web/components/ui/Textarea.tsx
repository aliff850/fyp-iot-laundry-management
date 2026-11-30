import React from "react";

const BASE_CLASSES =
  "w-full min-w-0 rounded-xl border border-control/80 bg-canvas px-3.5 py-2.5 text-sm leading-normal text-ink placeholder:text-faint transition-colors duration-150 enabled:hover:border-control enabled:hover:bg-raised/40 focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:border-line disabled:bg-raised disabled:text-muted aria-invalid:border-negative motion-reduce:transition-none";

export interface TextareaClassOptions {
  invalid?: boolean;
  className?: string;
}

export function textareaClasses({
  invalid = false,
  className = "",
}: TextareaClassOptions = {}): string {
  return [BASE_CLASSES, invalid ? "border-negative" : "", className]
    .filter(Boolean)
    .join(" ");
}

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  function Textarea(
    { invalid = false, className = "", "aria-invalid": ariaInvalid, ...rest },
    ref
  ) {
    const resolvedInvalid = invalid || ariaInvalid === true || ariaInvalid === "true";
    return (
      <textarea
        ref={ref}
        aria-invalid={ariaInvalid ?? (invalid ? true : undefined)}
        className={textareaClasses({ invalid: resolvedInvalid, className })}
        {...rest}
      />
    );
  }
);

import React from "react";

export interface FormFieldProps {
  label: string;
  htmlFor?: string;
  helpText?: React.ReactNode;
  helpId?: string;
  error?: React.ReactNode;
  errorId?: string;
  className?: string;
  children?: React.ReactNode;
}

export function FormField({
  label,
  htmlFor,
  helpText,
  helpId,
  error,
  errorId,
  className = "",
  children,
}: FormFieldProps) {
  return (
    <div className={`grid content-start gap-1.5 ${className}`.trim()}>
      <label htmlFor={htmlFor} className="text-sm font-medium text-ink">
        {label}
      </label>
      {children}
      {helpText && (
        <p id={helpId} className="text-xs leading-relaxed text-faint">
          {helpText}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-xs font-medium text-negative">
          {error}
        </p>
      )}
    </div>
  );
}

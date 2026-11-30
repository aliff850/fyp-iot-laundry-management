"use client";

import React, { useId } from "react";

export interface TimeframeOption<T extends string = string> {
  value: T;
  label: string;
}

export interface TimeframeSelectProps<T extends string = string> {
  id?: string;
  label?: string;
  ariaLabel?: string;
  value: T;
  options: ReadonlyArray<TimeframeOption<T>>;
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
}

/** Reusable accessible timeframe dropdown shared across analytics charts and branch records tables. */
export function TimeframeSelect<T extends string = string>({
  id,
  label,
  ariaLabel = "Timeframe",
  value,
  options,
  onChange,
  disabled = false,
  className = "",
}: TimeframeSelectProps<T>) {
  const generatedId = useId();
  const selectId = id ?? generatedId;

  return (
    <div className={`flex min-w-0 items-center gap-2 ${className}`.trim()}>
      {label ? (
        <label
          htmlFor={selectId}
          className="shrink-0 text-xs font-medium text-muted"
        >
          {label}
        </label>
      ) : (
        <label htmlFor={selectId} className="sr-only">
          {ariaLabel}
        </label>
      )}
      <select
        id={selectId}
        aria-label={label ? undefined : ariaLabel}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as T)}
        className="min-h-11 w-full flex-1 rounded-md border border-control bg-raised px-3 py-2 text-sm text-ink transition-colors hover:border-ink/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60 sm:w-auto sm:flex-initial"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

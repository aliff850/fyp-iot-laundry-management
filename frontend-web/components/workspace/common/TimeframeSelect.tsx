"use client";

import React, { useId } from "react";
import { Select } from "@/components/ui";

export interface TimeframeOption<T extends string = string> {
  value: T;
  label: string;
}

export type StandardTimeframeValue = "day" | "week" | "biweek" | "month" | "all";

export const STANDARD_TIMEFRAME_OPTIONS: ReadonlyArray<TimeframeOption<StandardTimeframeValue>> = [
  { value: "day", label: "Today" },
  { value: "week", label: "7 days" },
  { value: "biweek", label: "14 days" },
  { value: "month", label: "30 days" },
  { value: "all", label: "All-Time" },
];

export interface TimeframeSelectProps<T extends string = string> {
  id?: string;
  label?: string;
  ariaLabel?: string;
  value: T;
  options?: ReadonlyArray<TimeframeOption<T>>;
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
  options = STANDARD_TIMEFRAME_OPTIONS as ReadonlyArray<TimeframeOption<T>>,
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
      <Select
        id={selectId}
        size="sm"
        tone="raised"
        fullWidth={false}
        wrapperClassName="flex-1 sm:flex-initial"
        aria-label={label ? undefined : ariaLabel}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as T)}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </Select>
    </div>
  );
}

"use client";

import React, {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import { Button } from "@/components/ui";

const emptySubscribe = () => () => {};

export interface SelectionOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface PersonnelSelectionDropdownProps {
  mode: "radio" | "checkbox";
  userId: string;
  options: SelectionOption[];
  currentValues: string[]; // ['role'] or ['branch-id-1', 'branch-id-2']
  isOwnerRow?: boolean;
  fieldName: string; // 'role' or 'branchIds'
  buttonPlaceholder?: string;
  ownerText?: string;
  ariaLabel: string;
  defaultOpen?: boolean;
  serverAction: (
    state: { message?: string; success?: boolean },
    formData: FormData
  ) => Promise<{ message?: string; success?: boolean }>;
}

export function PersonnelSelectionDropdown({
  mode,
  userId,
  options,
  currentValues,
  isOwnerRow = false,
  fieldName,
  buttonPlaceholder = "Select…",
  ownerText = "Owner",
  ariaLabel,
  defaultOpen = false,
  serverAction,
}: PersonnelSelectionDropdownProps) {
  const { notify } = useActionToast();
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const currentKey = currentValues.join("\u0000");
  const [prevCurrentKey, setPrevCurrentKey] = useState(currentKey);
  const [selected, setSelected] = useState<string[]>(currentValues);
  const [isPending, startTransition] = useTransition();
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    placement: "bottom" | "top";
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();

  // Synchronize draft selection when committed currentValues prop changes
  if (currentKey !== prevCurrentKey) {
    setPrevCurrentKey(currentKey);
    setSelected(currentValues);
  }

  // Compute fixed position relative to trigger button
  const updateCoords = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const padding = 8;
    const popoverWidth = Math.min(288, Math.max(220, window.innerWidth - padding * 2));
    const estimatedHeight = 300;
    const spacing = 6;

    // Horizontal placement: align with trigger left, clamped inside viewport
    let left = rect.left;
    if (left + popoverWidth > window.innerWidth - padding) {
      left = Math.max(padding, rect.right - popoverWidth);
    }

    // Vertical placement: open downwards by default; flip up if overflowing viewport bottom
    let top = rect.bottom + spacing;
    let placement: "bottom" | "top" = "bottom";

    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;

    if (spaceBelow < estimatedHeight && spaceAbove > spaceBelow) {
      top = Math.max(padding, rect.top - spacing);
      placement = "top";
    }

    setCoords({ top, left, width: popoverWidth, placement });
  }, []);

  // Toggle trigger button with immediate coordinates update
  function handleToggleOpen() {
    setIsOpen(prev => {
      const next = !prev;
      if (next) {
        updateCoords();
      }
      return next;
    });
  }

  // Handle outside clicks, keyboard dismiss, and scroll/resize updates
  useEffect(() => {
    if (!isOpen) return;

    updateCoords();

    function handleScrollOrResize() {
      updateCoords();
    }

    function handlePointerDown(e: MouseEvent | TouchEvent) {
      const target = e.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        popoverRef.current &&
        !popoverRef.current.contains(target)
      ) {
        setIsOpen(false);
        // Reset uncommitted changes
        setSelected(currentValues);
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setIsOpen(false);
        setSelected(currentValues);
      }
    }

    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, currentValues, updateCoords]);

  if (isOwnerRow) {
    return <span className="text-xs text-faint italic">{ownerText}</span>;
  }

  const normalize = (val: string) => val.trim().toLowerCase();

  // Determine if selection has changed from committed values
  const currentSet = new Set(currentValues.map(normalize));
  const selectedSet = new Set(selected.map(normalize));
  const hasChanged =
    currentSet.size !== selectedSet.size ||
    [...selectedSet].some(v => !currentSet.has(v));

  // Determine trigger button label
  let triggerLabel = buttonPlaceholder;
  if (mode === "radio") {
    const activeVal = normalize(selected[0] ?? "");
    const activeOpt = options.find(o => normalize(o.value) === activeVal);
    triggerLabel = activeOpt ? activeOpt.label : buttonPlaceholder;
  } else {
    // Checkbox mode
    if (selected.length === 0) {
      triggerLabel = buttonPlaceholder;
    } else if (selected.length === 1) {
      const target = normalize(selected[0]);
      const match = options.find(o => normalize(o.value) === target);
      triggerLabel = match ? match.label : "1 location";
    } else {
      triggerLabel = `${selected.length} locations`;
    }
  }

  function handleSelectOption(val: string) {
    if (mode === "radio") {
      setSelected([val]);
    } else {
      // Checkbox mode
      const normVal = normalize(val);
      if (selected.some(v => normalize(v) === normVal)) {
        setSelected(selected.filter(v => normalize(v) !== normVal));
      } else {
        setSelected([...selected, val]);
      }
    }
  }

  function handleSave() {
    const toastId = `personnel-select-${fieldName}-${userId}`;
    const formData = new FormData();
    formData.append("userId", userId);
    if (mode === "radio") {
      formData.append(fieldName, selected[0] ?? "");
    } else {
      for (const val of selected) {
        formData.append(fieldName, val);
      }
    }

    notify({
      id: toastId,
      kind: "info",
      title: "Saving assignment",
      message: "Updating personnel assignment…",
    });

    startTransition(async () => {
      try {
        const res = await serverAction({}, formData);
        if (res.success) {
          notify({
            id: toastId,
            kind: "success",
            title: "Assignment saved",
            message: res.message ?? "Personnel assignment updated.",
          });
          setIsOpen(false);
        } else {
          notify({
            id: toastId,
            kind: "error",
            title: "Assignment failed",
            message: res.message ?? "Failed to save assignment.",
          });
        }
      } catch {
        notify({
          id: toastId,
          kind: "error",
          title: "Assignment failed",
          message: "A network error occurred. Please retry.",
        });
      }
    });
  }

  const popoverContent = (
    <div
      ref={popoverRef}
      id={popoverId}
      role="dialog"
      aria-label={ariaLabel}
      style={
        mounted && coords
          ? {
              position: "fixed",
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              transform: coords.placement === "top" ? "translateY(-100%)" : "none",
              width: `${coords.width}px`,
              zIndex: 9999,
            }
          : undefined
      }
      className={
        mounted
          ? "rounded-xl border border-line bg-surface p-2 shadow-2xl focus:outline-none"
          : "absolute left-0 top-full z-50 mt-1.5 w-72 max-w-[calc(100vw-1rem)] rounded-xl border border-line bg-surface p-2 shadow-xl focus:outline-none"
      }
    >
      {/* Options List */}
      <div className="max-h-64 space-y-1 overflow-y-auto pr-0.5">
        {options.length === 0 ? (
          <p className="px-2 py-3 text-center text-xs italic text-faint">
            No options available
          </p>
        ) : (
          options.map(opt => {
            const isChecked = selectedSet.has(normalize(opt.value));
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleSelectOption(opt.value)}
                disabled={opt.disabled || isPending}
                role={mode === "radio" ? "radio" : "checkbox"}
                aria-checked={isChecked}
                className={`flex min-h-11 w-full items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none ${
                  isChecked
                    ? "border-accent/40 bg-navy/15 text-ink"
                    : "border-transparent bg-transparent text-ink hover:bg-raised"
                }`}
              >
                {/* Visual Indicator: Radio Circle or Checkbox Square */}
                <div className="mt-0.5 shrink-0">
                  {mode === "radio" ? (
                    <div
                      className={`flex size-4 items-center justify-center rounded-full border transition-colors ${
                        isChecked
                          ? "border-accent bg-accent/20"
                          : "border-control bg-canvas"
                      }`}
                    >
                      {isChecked && (
                        <div className="size-2 rounded-full bg-accent" />
                      )}
                    </div>
                  ) : (
                    <div
                      className={`flex size-4 items-center justify-center rounded border transition-colors ${
                        isChecked
                          ? "border-accent bg-accent text-ink"
                          : "border-control bg-canvas"
                      }`}
                    >
                      {isChecked && (
                        <Check className="size-2.5 stroke-[3]" aria-hidden="true" />
                      )}
                    </div>
                  )}
                </div>

                {/* Label & Description */}
                <div className="flex min-w-0 flex-1 flex-col">
                  <span
                    className={`leading-snug text-ink ${
                      isChecked ? "font-semibold" : "font-medium"
                    }`}
                  >
                    {opt.label}
                  </span>
                  {opt.description && (
                    <span className="mt-0.5 text-xs leading-snug text-muted opacity-80">
                      {opt.description}
                    </span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Action Footer */}
      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-rule pt-2.5">
        <Button
          variant="subtle"
          size="sm"
          onClick={() => {
            setIsOpen(false);
            setSelected(currentValues);
          }}
        >
          Cancel
        </Button>

        <Button
          variant="primary"
          size="sm"
          onClick={handleSave}
          disabled={isPending || !hasChanged}
        >
          {isPending ? "Saving…" : "Save"}
        </Button>
      </div>
    </div>
  );

  return (
    <div className="relative inline-flex max-w-full flex-col">
      {/* Trigger Button */}
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggleOpen}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={popoverId}
        aria-label={ariaLabel}
        className={`inline-flex min-h-11 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none ${
          isOpen
            ? "border-accent bg-navy text-ink"
            : "border-control bg-surface text-ink hover:bg-raised"
        }`}
      >
        <span className="max-w-full truncate text-left sm:max-w-[180px]">{triggerLabel}</span>
        <ChevronDown
          className={`size-3.5 shrink-0 text-ink transition-transform duration-150 motion-reduce:transition-none ${
            isOpen ? "rotate-180" : ""
          }`}
          aria-hidden="true"
        />
      </button>

      {/* Floating Popover Menu: portaled to body in browser to prevent clipping in overflow-x-auto */}
      {isOpen && (mounted && typeof document !== "undefined" ? createPortal(popoverContent, document.body) : popoverContent)}
    </div>
  );
}


"use client";

import { useEffect, useId, useRef, useState } from "react";
import Image from "next/image";
import { Building2, Check, ChevronDown } from "lucide-react";
import type { PublicOrganization } from "@/lib/auth/organizations";

export function organizationInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] ?? ""}${words[1][0] ?? ""}`.toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase() || "SS";
}

export function OrganizationAvatar({
  name,
  logoUrl,
  failed = false,
  onError,
}: {
  name: string;
  logoUrl?: string | null;
  failed?: boolean;
  onError?: () => void;
}) {
  return (
    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-md border border-rule bg-raised">
      {logoUrl && !failed ? (
        <Image
          src={logoUrl}
          alt=""
          width={28}
          height={28}
          unoptimized
          onError={onError}
          className="h-full w-full object-cover"
        />
      ) : (
        <span
          aria-hidden="true"
          className="text-xs font-semibold leading-none tracking-tight text-muted"
        >
          {organizationInitials(name)}
        </span>
      )}
    </span>
  );
}

export interface OrganizationSelectProps {
  id: string;
  name: string;
  organizations: PublicOrganization[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  ariaDescribedBy?: string;
  placeholder?: string;
  emptyLabel?: string;
}

export function OrganizationSelect({
  id,
  name,
  organizations,
  value,
  onChange,
  disabled = false,
  required = false,
  invalid = false,
  ariaDescribedBy,
  placeholder = "Select your organization",
  emptyLabel = "No active organizations yet",
}: OrganizationSelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [failedLogos, setFailedLogos] = useState<Record<string, true>>({});
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listId = useId();

  const selectedIndex = organizations.findIndex((org) => org.id === value);
  const selectedOrg = selectedIndex >= 0 ? organizations[selectedIndex] : null;
  const effectiveOpen = open && !disabled;

  useEffect(() => {
    if (!effectiveOpen) return;
    function handlePointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [effectiveOpen]);

  useEffect(() => {
    if (!effectiveOpen || activeIndex < 0) return;
    document
      .getElementById(`${listId}-option-${activeIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [effectiveOpen, activeIndex, listId]);

  function markLogoFailed(orgId: string) {
    setFailedLogos((prev) => (prev[orgId] ? prev : { ...prev, [orgId]: true }));
  }

  function openMenu(preferredIndex?: number) {
    if (disabled) return;
    const fallbackIndex =
      selectedIndex >= 0 ? selectedIndex : organizations.length > 0 ? 0 : -1;
    setActiveIndex(preferredIndex ?? fallbackIndex);
    setOpen(true);
  }

  function selectOrganization(orgId: string) {
    onChange(orgId);
    setOpen(false);
    triggerRef.current?.focus();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!effectiveOpen) {
        openMenu(selectedIndex >= 0 ? selectedIndex : organizations.length > 0 ? 0 : -1);
      } else if (organizations.length > 0) {
        setActiveIndex((prev) => (prev + 1) % organizations.length);
      }
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!effectiveOpen) {
        openMenu(selectedIndex >= 0 ? selectedIndex : organizations.length - 1);
      } else if (organizations.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? organizations.length - 1 : prev - 1));
      }
      return;
    }

    if (event.key === "Home" && effectiveOpen && organizations.length > 0) {
      event.preventDefault();
      setActiveIndex(0);
      return;
    }

    if (event.key === "End" && effectiveOpen && organizations.length > 0) {
      event.preventDefault();
      setActiveIndex(organizations.length - 1);
      return;
    }

    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!effectiveOpen) {
        openMenu();
      } else if (activeIndex >= 0 && activeIndex < organizations.length) {
        selectOrganization(organizations[activeIndex].id);
      }
      return;
    }

    if (event.key === "Escape" && effectiveOpen) {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
  }

  const triggerClasses = [
    "flex min-h-11 w-full min-w-0 items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2 text-left text-sm transition-colors duration-150 focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:border-line disabled:bg-raised disabled:text-muted motion-reduce:transition-none",
    invalid
      ? "border-negative bg-canvas enabled:hover:bg-raised/40"
      : "border-control/80 bg-canvas text-ink enabled:hover:border-control enabled:hover:bg-raised/40",
  ].join(" ");

  return (
    <div
      ref={containerRef}
      className="relative w-full min-w-0"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setOpen(false);
        }
      }}
    >
      <input type="hidden" name={name} value={value} />

      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={effectiveOpen}
        aria-controls={effectiveOpen ? listId : undefined}
        aria-activedescendant={
          effectiveOpen && activeIndex >= 0
            ? `${listId}-option-${activeIndex}`
            : undefined
        }
        aria-invalid={invalid ? true : undefined}
        aria-required={required ? true : undefined}
        aria-describedby={ariaDescribedBy}
        onClick={() => (effectiveOpen ? setOpen(false) : openMenu())}
        onKeyDown={handleKeyDown}
        className={triggerClasses}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          {selectedOrg ? (
            <>
              <OrganizationAvatar
                name={selectedOrg.name}
                logoUrl={selectedOrg.logo_url}
                failed={Boolean(failedLogos[selectedOrg.id])}
                onError={() => markLogoFailed(selectedOrg.id)}
              />
              <span className="min-w-0 flex-1 truncate text-sm text-ink">
                {selectedOrg.name}
              </span>
            </>
          ) : (
            <>
              <span
                aria-hidden="true"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-rule bg-raised text-faint"
              >
                <Building2 className="size-3.5" />
              </span>
              <span className="min-w-0 flex-1 truncate text-sm text-muted">
                {placeholder}
              </span>
            </>
          )}
        </span>

        <ChevronDown
          aria-hidden="true"
          className={`size-4 shrink-0 text-muted transition-transform duration-150 motion-reduce:transition-none ${
            effectiveOpen ? "rotate-180" : ""
          }`}
        />
      </button>

      {effectiveOpen && (
        <div
          id={listId}
          role="listbox"
          aria-label="Organizations"
          tabIndex={-1}
          className="absolute right-0 left-0 z-30 mt-1.5 max-h-60 overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-lg"
        >
          {organizations.length === 0 ? (
            <div className="px-3 py-2.5 text-sm text-muted">{emptyLabel}</div>
          ) : (
            organizations.map((org, index) => {
              const isSelected = org.id === value;
              const isHighlighted = index === activeIndex;
              return (
                <button
                  key={org.id}
                  id={`${listId}-option-${index}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => selectOrganization(org.id)}
                  className={`flex min-h-11 w-full min-w-0 items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors duration-100 motion-reduce:transition-none ${
                    isSelected
                      ? "bg-raised font-medium text-ink"
                      : isHighlighted
                        ? "bg-raised/80 text-ink"
                        : "text-ink hover:bg-raised/60"
                  }`}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2.5">
                    <OrganizationAvatar
                      name={org.name}
                      logoUrl={org.logo_url}
                      failed={Boolean(failedLogos[org.id])}
                      onError={() => markLogoFailed(org.id)}
                    />
                    <span className="min-w-0 flex-1 truncate">{org.name}</span>
                  </span>
                  {isSelected && (
                    <Check
                      aria-hidden="true"
                      className="size-4 shrink-0 text-accent"
                    />
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

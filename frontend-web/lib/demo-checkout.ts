export type DemoCheckoutStatus =
  | "awaiting_demo_payment"
  | "confirmed"
  | "cancelled"
  | "expired";

export interface PublicDemoCheckout {
  program_id: string;
  program_name: string;
  price_myr: string;
  machine_label: string;
  branch_name: string;
  branch_service_status: string;
  status: DemoCheckoutStatus;
  command_id: string | null;
  command_status: string | null;
  command_reason: string | null;
  machine_state: string;
  remaining_seconds: number | null;
  expires_at: string;
  confirmed_at: string | null;
}

export type DemoCheckoutLoadResult =
  | { kind: "ready"; checkout: PublicDemoCheckout }
  | { kind: "not_found" }
  | { kind: "unavailable"; message: string };

export type DemoCheckoutConfirmResult =
  | { kind: "ready"; checkout: PublicDemoCheckout }
  | { kind: "rejected"; message: string }
  | { kind: "not_found" }
  | { kind: "unavailable"; message: string };

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

export function isValidDemoToken(token: string): boolean {
  return TOKEN_PATTERN.test(token.trim());
}

export function parsePublicDemoCheckout(raw: unknown): PublicDemoCheckout | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const validStatus =
    obj.status === "awaiting_demo_payment" ||
    obj.status === "confirmed" ||
    obj.status === "cancelled" ||
    obj.status === "expired";
  if (
    !validStatus ||
    typeof obj.program_id !== "string" ||
    typeof obj.program_name !== "string" ||
    typeof obj.price_myr !== "string" ||
    typeof obj.machine_label !== "string" ||
    typeof obj.branch_name !== "string" ||
    typeof obj.expires_at !== "string"
  ) {
    return null;
  }

  return {
    program_id: obj.program_id,
    program_name: obj.program_name,
    price_myr: obj.price_myr,
    machine_label: obj.machine_label,
    branch_name: obj.branch_name,
    branch_service_status:
      typeof obj.branch_service_status === "string" ? obj.branch_service_status : "open",
    status: obj.status as DemoCheckoutStatus,
    command_id: typeof obj.command_id === "string" ? obj.command_id : null,
    command_status: typeof obj.command_status === "string" ? obj.command_status : null,
    command_reason: typeof obj.command_reason === "string" ? obj.command_reason : null,
    machine_state: typeof obj.machine_state === "string" ? obj.machine_state : "unknown",
    remaining_seconds:
      typeof obj.remaining_seconds === "number" && Number.isFinite(obj.remaining_seconds)
        ? obj.remaining_seconds
        : null,
    expires_at: obj.expires_at,
    confirmed_at: typeof obj.confirmed_at === "string" ? obj.confirmed_at : null,
  };
}

function apiBaseUrl(): string | null {
  const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
  return base || null;
}

export async function getPublicDemoCheckout(
  token: string,
): Promise<DemoCheckoutLoadResult> {
  const cleaned = token.trim();
  if (!isValidDemoToken(cleaned)) {
    return { kind: "not_found" };
  }
  const base = apiBaseUrl();
  if (!base) {
    return { kind: "unavailable", message: "Checkout service is not configured." };
  }

  try {
    const response = await fetch(
      `${base}/public/demo-checkouts/${encodeURIComponent(cleaned)}`,
      {
        cache: "no-store",
        signal: AbortSignal.timeout(12000),
      },
    );
    if (response.status === 404) {
      return { kind: "not_found" };
    }
    if (!response.ok) {
      return {
        kind: "unavailable",
        message: "Checkout service is temporarily unavailable.",
      };
    }
    const parsed = parsePublicDemoCheckout(await response.json());
    if (!parsed) {
      return {
        kind: "unavailable",
        message: "Received an invalid checkout response.",
      };
    }
    return { kind: "ready", checkout: parsed };
  } catch {
    return {
      kind: "unavailable",
      message: "Could not reach the checkout service.",
    };
  }
}

export async function confirmPublicDemoCheckoutApi(
  token: string,
): Promise<DemoCheckoutConfirmResult> {
  const cleaned = token.trim();
  if (!isValidDemoToken(cleaned)) {
    return { kind: "not_found" };
  }
  const base = apiBaseUrl();
  if (!base) {
    return { kind: "unavailable", message: "Checkout service is not configured." };
  }

  try {
    const response = await fetch(
      `${base}/public/demo-checkouts/${encodeURIComponent(cleaned)}/confirm`,
      {
        method: "POST",
        cache: "no-store",
        signal: AbortSignal.timeout(12000),
      },
    );
    if (response.status === 404) {
      return { kind: "not_found" };
    }
    if (response.status === 409 || response.status === 429) {
      let message = "Checkout cannot be confirmed right now.";
      try {
        const body: unknown = await response.json();
        if (
          body &&
          typeof body === "object" &&
          "detail" in body &&
          typeof (body as Record<string, unknown>).detail === "string"
        ) {
          message = (body as Record<string, unknown>).detail as string;
        }
      } catch {
        // Use fallback rejection message.
      }
      return { kind: "rejected", message };
    }
    if (!response.ok) {
      return {
        kind: "unavailable",
        message: "Could not confirm simulated payment right now.",
      };
    }
    const parsed = parsePublicDemoCheckout(await response.json());
    if (!parsed) {
      return {
        kind: "unavailable",
        message: "Received an invalid checkout confirmation response.",
      };
    }
    return { kind: "ready", checkout: parsed };
  } catch {
    return {
      kind: "unavailable",
      message: "Network timeout while starting washer.",
    };
  }
}

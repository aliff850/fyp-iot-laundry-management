export type PublicOrganization = { id: string; name: string; logo_url?: string | null };
export type OrganizationDirectory = { status: "ready" | "unavailable"; organizations: PublicOrganization[] };
export type EmailRegistrationCheck = { status: "ok"; registered: boolean } | { status: "unavailable" };

function sanitizeOrganizationLogoUrl(raw: unknown): string | null | "invalid" {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") return "invalid";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return trimmed;
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]")
    ) {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

export async function getPublicOrganizations(): Promise<OrganizationDirectory> {
  const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
  if (!base) return { status: "unavailable", organizations: [] };
  try {
    const response = await fetch(`${base}/public/organizations`, { cache: "no-store", signal: AbortSignal.timeout(25000) });
    if (!response.ok) return { status: "unavailable", organizations: [] };
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || !("organizations" in body) || !Array.isArray(body.organizations) || body.organizations.length > 1000) return { status: "unavailable", organizations: [] };
    const organizations: PublicOrganization[] = [];
    for (const row of body.organizations) {
      if (!row || typeof row !== "object" || typeof row.id !== "string" || !row.id || row.id.length > 128 || typeof row.name !== "string" || !row.name || row.name.length > 120) return { status: "unavailable", organizations: [] };
      const record = row as Record<string, unknown>;
      if ("logo_url" in record) {
        const sanitizedLogo = sanitizeOrganizationLogoUrl(record.logo_url);
        if (sanitizedLogo === "invalid") return { status: "unavailable", organizations: [] };
        organizations.push({ id: row.id, name: row.name, logo_url: sanitizedLogo });
      } else {
        organizations.push({ id: row.id, name: row.name });
      }
    }
    return { status: "ready", organizations };
  } catch {
    return { status: "unavailable", organizations: [] };
  }
}

export async function checkEmailRegistered(email: string): Promise<EmailRegistrationCheck> {
  const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
  if (!base) return { status: "unavailable" };
  try {
    const response = await fetch(`${base}/public/registration-email-check`, {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(25000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    if (!response.ok) return { status: "unavailable" };
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || typeof (body as { registered?: unknown }).registered !== "boolean") {
      return { status: "unavailable" };
    }
    return { status: "ok", registered: (body as { registered: boolean }).registered };
  } catch {
    return { status: "unavailable" };
  }
}

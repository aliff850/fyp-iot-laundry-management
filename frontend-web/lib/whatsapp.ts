import type { CustomerReportItem } from "@/lib/auth/business";

/** Normalizes local Malaysian (`0...`), `00`-prefixed, and `+` phone numbers to WhatsApp digits. */
export function normalizeWhatsAppDigits(rawPhone: string): string | null {
  const trimmed = rawPhone.trim();
  if (!trimmed) return null;

  let digits = trimmed.replace(/\D/g, "");
  if (!trimmed.startsWith("+") && digits.startsWith("00") && digits.length > 2) {
    digits = digits.slice(2);
  } else if (
    !trimmed.startsWith("+") &&
    digits.startsWith("0") &&
    digits.length > 1
  ) {
    digits = `60${digits.slice(1)}`;
  }

  return digits.length >= 6 ? digits : null;
}

/** Builds a `https://wa.me/<digits>` link with optional prefilled follow-up text. */
export function buildWhatsAppChatUrl(
  rawPhone: string | null | undefined,
  prefillText?: string,
): string | null {
  if (!rawPhone) return null;
  const digits = normalizeWhatsAppDigits(rawPhone);
  if (!digits) return null;

  const trimmedText = prefillText?.trim();
  if (!trimmedText) {
    return `https://wa.me/${digits}`;
  }
  return `https://wa.me/${digits}?text=${encodeURIComponent(trimmedText)}`;
}

/** Composes a concise prefilled WhatsApp update message for a customer support ticket. */
export function buildCustomerReportFollowUpMessage(
  report: Pick<
    CustomerReportItem,
    "id" | "reference_code" | "asset_name" | "status" | "resolution_reason"
  >,
): string {
  const ref = report.reference_code?.trim() || report.id;
  const asset = report.asset_name?.trim() || "the machine";
  const base = `Hi, this is SpinSense support following up on your report #${ref} for ${asset}.`;

  const reason = report.resolution_reason?.trim();
  if (reason && (report.status === "resolved" || report.status === "dismissed")) {
    return `${base} Update (${report.status}): ${reason}`;
  }
  return `${base} Status: ${report.status.replace("_", " ")}.`;
}

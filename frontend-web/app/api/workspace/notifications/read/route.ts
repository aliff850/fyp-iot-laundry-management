import { NextRequest, NextResponse } from "next/server";
import { markNotificationsReadOnServer } from "@/lib/auth/business";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function POST(request: NextRequest) {
  let rawBody: unknown = {};
  try {
    rawBody = await request.json();
  } catch {
    rawBody = {};
  }

  const obj = rawBody && typeof rawBody === "object" ? (rawBody as Record<string, unknown>) : {};
  const lastReadAt =
    typeof obj.last_read_at === "string" && obj.last_read_at.trim()
      ? obj.last_read_at.trim()
      : null;

  const cleanMarkers: Record<string, string> = {};
  if (obj.read_event_markers && typeof obj.read_event_markers === "object") {
    for (const [rawKey, rawVal] of Object.entries(
      obj.read_event_markers as Record<string, unknown>,
    )) {
      if (Object.keys(cleanMarkers).length >= 200) break;
      if (typeof rawKey !== "string" || typeof rawVal !== "string") continue;
      const key = rawKey.trim().slice(0, 200);
      const val = rawVal.trim().slice(0, 64);
      if (key && val) cleanMarkers[key] = val;
    }
  }

  const result = await markNotificationsReadOnServer({
    last_read_at: lastReadAt,
    read_event_markers: cleanMarkers,
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, status: result.status, message: result.message },
      { status: result.status, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { ok: true, data: result.value },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}

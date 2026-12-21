import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSiteUrl } from "@/lib/auth/config";

const RESPONSE_HEADERS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
} as const;

function isMissingPkceVerifierError(error: { code?: string; message?: string }): boolean {
  const code = (error.code ?? "").toLowerCase();
  const message = (error.message ?? "").toLowerCase();
  return (
    code === "pkce_code_verifier_not_found" ||
    code === "bad_code_verifier" ||
    message.includes("code verifier")
  );
}

export async function HEAD() {
  return new NextResponse(null, { status: 204, headers: RESPONSE_HEADERS });
}

export async function GET(request: NextRequest) {
  const site = getSiteUrl();
  if (!site) {
    return new NextResponse(
      "Email confirmation is temporarily unavailable. Please try again later.",
      { status: 503, headers: RESPONSE_HEADERS },
    );
  }
  const finish = (path: string) => {
    const response = NextResponse.redirect(new URL(path, site), 303);
    for (const [name, value] of Object.entries(RESPONSE_HEADERS)) {
      response.headers.set(name, value);
    }
    return response;
  };
  const params = request.nextUrl.searchParams;
  const token = params.get("token_hash");
  const code = params.get("code");
  const rawType = params.get("type");
  const otpType = rawType === "email" || rawType === "signup" ? rawType : null;
  const validToken = Boolean(token && otpType && !code);
  const validCode = Boolean(code && !token && (!params.has("type") || otpType));
  if (
    params.has("error") ||
    (!validToken && !validCode) ||
    (token?.length ?? 0) > 4096 ||
    (code?.length ?? 0) > 4096
  ) {
    return finish("/check-email?confirmation=invalid");
  }
  try {
    const client = await createClient(true);
    if (!client) return finish("/check-email?confirmation=unavailable");
    const { error } = validToken
      ? await client.auth.verifyOtp({ token_hash: token!, type: otpType! })
      : await client.auth.exchangeCodeForSession(code!);
    if (error) {
      if (error.code === "otp_expired") {
        return finish("/check-email?confirmation=expired");
      }
      if (validCode && isMissingPkceVerifierError(error)) {
        return finish("/login?confirmation=verify_check");
      }
      return finish("/check-email?confirmation=invalid");
    }
    // The confirmed product flow requires a fresh login after email confirmation.
    const { error: signOutError } = await client.auth.signOut({ scope: "local" });
    return finish(signOutError ? "/check-email?confirmation=unavailable" : "/login?confirmed=1");
  } catch {
    return finish("/check-email?confirmation=unavailable");
  }
}

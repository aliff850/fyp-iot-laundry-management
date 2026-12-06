import { beforeEach, describe, expect, it, vi } from "vitest";

const createClient = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient }));
import {
  businessRequest,
  getJoinRequests,
  getMembership,
  updateLpgNodeLabel,
  updateOrganizationDetails,
  updateOwnProfile,
} from "@/lib/auth/business";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "http://localhost:8000");
  createClient.mockResolvedValue({ auth: {
    getUser: vi.fn().mockResolvedValue({ data: { user: { email_confirmed_at: "2026-10-27" } }, error: null }),
    getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: "verified-user-token" } }, error: null }),
  } });
});

describe("FastAPI onboarding boundary", () => {
  it("sends the session only from the server to the configured business API", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ state: "pending", organization: null, role: null }));
    vi.stubGlobal("fetch", fetcher);
    const result = await businessRequest("/onboarding", "POST");
    expect(result).toMatchObject({ ok: true, value: { state: "pending" } });
    expect(fetcher).toHaveBeenCalledWith("http://localhost:8000/onboarding", expect.objectContaining({
      method: "POST", cache: "no-store", headers: expect.objectContaining({ Authorization: "Bearer verified-user-token" }),
    }));
  });

  it("never calls FastAPI with an unconfirmed user", async () => {
    createClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { email_confirmed_at: null } }, error: null }) } });
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect(await businessRequest("/me")).toMatchObject({ ok: false, status: 401 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps unavailable configuration and forbidden responses distinct", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "");
    expect(await businessRequest("/me")).toMatchObject({ ok: false, status: 503 });
    vi.stubEnv("NEXT_PUBLIC_API_URL", "http://localhost:8000");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 403 })));
    expect(await businessRequest("/join-requests")).toMatchObject({ ok: false, status: 403 });
  });

  it("rejects malformed success envelopes instead of claiming a role or empty queue", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ state: "active", role: "owner" })));
    expect(await getMembership()).toMatchObject({ ok: false, status: 503 });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ requests: "missing" })));
    expect(await getJoinRequests()).toMatchObject({ ok: false, status: 503 });
  });

  it("treats a failed mutation response as uncertain rather than claiming it did not commit", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("connection closed")));
    const result = await businessRequest("/onboarding", "POST");
    expect(result).toMatchObject({ ok: false, status: 503 });
    if (!result.ok) expect(result.message).toContain("may have completed");
  });

  it("accepts approved_unassigned state with null operational role", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      state: "approved_unassigned",
      role: null,
      organization: { id: "00000000-0000-0000-0000-000000000001", name: "Test Org" },
    })));
    const result = await getMembership("/me");
    expect(result).toMatchObject({
      ok: true,
      value: {
        state: "approved_unassigned",
        role: null,
        organization: { id: "00000000-0000-0000-0000-000000000001", name: "Test Org" },
      },
    });
  });

  it("coalesces concurrent in-flight token verification calls across parallel business requests", async () => {
    const getUserSpy = vi.fn().mockResolvedValue({
      data: { user: { email_confirmed_at: "2026-10-27" } },
      error: null,
    });
    const getSessionSpy = vi.fn().mockResolvedValue({
      data: { session: { access_token: "coalesced-token" } },
      error: null,
    });
    createClient.mockResolvedValue({
      auth: {
        getUser: getUserSpy,
        getSession: getSessionSpy,
      },
    });
    const fetcher = vi.fn().mockImplementation(() =>
      Promise.resolve(
        Response.json({
          state: "active",
          role: "owner",
          organization: { id: "org-1", name: "Org 1" },
        })
      )
    );
    vi.stubGlobal("fetch", fetcher);

    const [res1, res2] = await Promise.all([
      businessRequest("/me"),
      businessRequest("/branches"),
    ]);

    expect(res1.ok).toBe(true);
    expect(res2.ok).toBe(true);
    expect(getUserSpy).toHaveBeenCalledTimes(1);
    expect(getSessionSpy).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("surfaces string error detail from backend 422 HTTPException responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: "Select an active owner, branch manager, or unassigned personnel in this organization" }), {
        status: 422,
        headers: { "Content-Type": "application/json" },
      })
    ));
    const result = await businessRequest("/branches", "POST", { name: "Test Branch" });
    expect(result).toMatchObject({
      ok: false,
      status: 422,
      message: "Select an active owner, branch manager, or unassigned personnel in this organization",
    });
  });

  it("surfaces structured field-level validation errors from backend 422 Pydantic responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        detail: [
          { loc: ["body", "contact_phone"], msg: "String should match pattern '^[+()0-9 .-]+$'" },
        ],
      }), {
        status: 422,
        headers: { "Content-Type": "application/json" },
      })
    ));
    const result = await businessRequest("/branches", "POST", { name: "Test Branch" });
    expect(result).toMatchObject({
      ok: false,
      status: 422,
      message: "contact_phone: String should match pattern '^[+()0-9 .-]+$'",
    });
  });

  it("surfaces backend 409 conflict detail rather than generic fallback", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: "A branch with this name already exists" }), {
        status: 409,
        headers: { "Content-Type": "application/json" },
      })
    ));
    const result = await businessRequest("/branches", "POST", { name: "Duplicate Branch" });
    expect(result).toMatchObject({
      ok: false,
      status: 409,
      message: "A branch with this name already exists",
    });
  });

  it("falls back to generic status code message when error body is not JSON or has no detail", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response("Internal Server Error", { status: 503 })
    ));
    const result = await businessRequest("/branches", "POST");
    expect(result).toMatchObject({
      ok: false,
      status: 503,
      message: "Business setup is temporarily unavailable. Please retry.",
    });
  });

  it("updates own profile via PATCH /me and returns parsed profile", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      Response.json({
        state: "active",
        role: "owner",
        organization: {
          id: "00000000-0000-0000-0000-000000000001",
          name: "Test Org",
          business_timezone: "Asia/Kuala_Lumpur",
        },
        profile: { full_name: "Amina Updated", phone: "+60129998888" },
      }),
    );
    vi.stubGlobal("fetch", fetcher);

    const result = await updateOwnProfile({
      full_name: "Amina Updated",
      phone: "+60129998888",
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        profile: { full_name: "Amina Updated", phone: "+60129998888" },
      },
    });
    expect(fetcher).toHaveBeenCalledWith(
      "http://localhost:8000/me",
      expect.objectContaining({ method: "PATCH" }),
    );
  });

  it("updates organization name and timezone via PATCH /organization", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      Response.json({
        organization: {
          id: "00000000-0000-0000-0000-000000000001",
          name: "SpinCo Central",
          business_timezone: "Asia/Singapore",
          logo_url: null,
        },
      }),
    );
    vi.stubGlobal("fetch", fetcher);

    const result = await updateOrganizationDetails({
      name: "SpinCo Central",
      business_timezone: "Asia/Singapore",
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        organization: {
          name: "SpinCo Central",
          business_timezone: "Asia/Singapore",
        },
      },
    });
    expect(fetcher).toHaveBeenCalledWith(
      "http://localhost:8000/organization",
      expect.objectContaining({ method: "PATCH" }),
    );
  });

  it("renames an approved LPG edge node via PATCH /branches/{branchId}/lpg/{sourceId}", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      Response.json({
        source_id: "lpg-node-02",
        label: "Reserve LPG Bank",
      }),
    );
    vi.stubGlobal("fetch", fetcher);

    const result = await updateLpgNodeLabel(
      "44444444-4444-4444-4444-444444444444",
      "lpg-node-02",
      "Reserve LPG Bank",
    );

    expect(result).toEqual({
      ok: true,
      value: { source_id: "lpg-node-02", label: "Reserve LPG Bank" },
    });
    expect(fetcher).toHaveBeenCalledWith(
      "http://localhost:8000/branches/44444444-4444-4444-4444-444444444444/lpg/lpg-node-02",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ label: "Reserve LPG Bank" }),
      }),
    );
  });

  it("prefers local getClaims verification over remote getUser when available", async () => {
    const getClaimsSpy = vi.fn().mockResolvedValue({
      data: { claims: { sub: "user-a", user_metadata: { email_verified: true } } },
      error: null,
    });
    const getUserSpy = vi.fn();
    const getSessionSpy = vi.fn().mockResolvedValue({
      data: { session: { access_token: "claims-verified-token" } },
      error: null,
    });
    createClient.mockResolvedValue({
      auth: {
        getClaims: getClaimsSpy,
        getUser: getUserSpy,
        getSession: getSessionSpy,
      },
    });
    const fetcher = vi.fn().mockResolvedValue(Response.json({ state: "pending", organization: null, role: null }));
    vi.stubGlobal("fetch", fetcher);

    const res = await businessRequest("/onboarding");
    expect(res.ok).toBe(true);
    expect(getClaimsSpy).toHaveBeenCalledTimes(1);
    expect(getUserSpy).not.toHaveBeenCalled();
    expect(getSessionSpy).toHaveBeenCalledTimes(1);
  });
});

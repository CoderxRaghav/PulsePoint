import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";
import { GET, POST } from "@/app/api/teams/[id]/workspace/route";
import { GET as inbox } from "@/app/api/teams/inbox/route";
import { isMessageId } from "@/lib/workspace";

const { rpc, verify, role } = vi.hoisted(() => ({ rpc: vi.fn(), verify: vi.fn(), role: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));
vi.mock("@/lib/firebase-admin", () => ({ verifyFirebaseIdToken: verify, ensureWorkspaceRole: role }));

const team = "00000000-0000-4000-8000-000000000123";
const ctx = { params: Promise.resolve({ id: team }) };
const key = "00000000-0000-4000-8000-000000000678";
function req(body?: unknown, query = "", signed = true) {
  return new Request("http://local/api/teams/" + team + "/workspace" + query, {
    method: body === undefined ? "GET" : "POST",
    headers: signed ? { authorization: "Bearer test-token" } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  verify.mockResolvedValue("verified-member");
  rpc.mockResolvedValue({ data: [], error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("workspace routes", () => {
  it("requires Firebase authentication before any privileged access", async () => {
    expect((await GET(req(undefined, "", false), ctx)).status).toBe(401);
    expect((await POST(req({ key, body: "Hi" }, "", false), ctx)).status).toBe(401);
    verify.mockRejectedValue(new Error("expired"));
    expect((await inbox(req())).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("uses the verified actor and stable client key", async () => {
    expect((await POST(req({ key, body: "  Hi team  " }), ctx)).status).toBe(201);
    expect(verify).toHaveBeenCalledWith("test-token", true);
    expect(rpc).toHaveBeenCalledWith("workspace_post", {
      team,
      actor: "verified-member",
      body: "Hi team",
      client_key: key,
    });
  });
  it.each([
    { key, body: "   " },
    { key, body: "a".repeat(2001) },
    { key, body: "Hi", actor: "intruder" },
    { key: "bad", body: "Hi" },
    { read: "0" },
  ])("rejects malformed message and marker bodies", async (body) => {
    expect((await POST(req(body), ctx)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each([
    "?view=activity&before=-1",
    "?view=messages&before=9223372036854775808",
    "?view=other",
    "?view=state&before=1",
    "?view=messages&view=activity",
  ])("rejects invalid pagination %s", async (query) => {
    expect((await GET(req(undefined, query), ctx)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("preserves 64-bit cursors without rounding", async () => {
    const before = "9223372036854775807";
    expect(isMessageId(before)).toBe(true);
    await GET(req(undefined, "?view=messages&before=" + before), ctx);
    expect(rpc).toHaveBeenCalledWith("workspace_messages", {
      team,
      actor: "verified-member",
      before_id: before,
    });
  });
  it.each([
    ["42501", 403],
    ["P0001", 409],
    ["PT429", 429],
    ["PGRST202", 503],
  ])("maps %s without leaking database diagnostics", async (code, status) => {
    rpc.mockResolvedValue({ error: { code, message: "internal details" } });
    const res = await POST(req({ key, body: "Hello" }), ctx);
    expect(res.status).toBe(status);
    expect(await res.text()).not.toContain("internal details");
  });
  it("fails closed for missing configuration and privileged keys", async () => {
    vi.stubEnv("WORKSPACE_REALTIME_ENABLED", "true");
    vi.stubEnv("SUPABASE_URL", "https://fixture.supabase.co");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_secret_example");
    const res = await inbox(req());
    expect(await res.json()).toMatchObject({ realtime: null });
    expect((await POST(req({ prepareRealtime: true }), ctx)).status).toBe(503);
    expect(role).not.toHaveBeenCalled();
  });
  it("checks active membership before provisioning a missing role", async () => {
    vi.stubEnv("WORKSPACE_REALTIME_ENABLED", "true");
    vi.stubEnv("SUPABASE_URL", "https://fixture.supabase.co");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_fixture");
    vi.stubEnv("FIREBASE_ADMIN_PROJECT_ID", "fixture");
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_PROJECT_ID", "fixture");
    rpc.mockResolvedValue({ error: { code: "42501" } });
    expect((await POST(req({ prepareRealtime: true }), ctx)).status).toBe(403);
    expect(role).not.toHaveBeenCalled();
  });
});

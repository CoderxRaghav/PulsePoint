import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PATCH } from "@/app/api/teams/[id]/route";

const { verify, rpc, from } = vi.hoisted(() => ({ verify: vi.fn(), rpc: vi.fn(), from: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/firebase-admin", () => ({ verifyFirebaseIdToken: verify }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => ({ rpc, from }) }));
const team = "00000000-0000-4000-8000-000000000123";
const context = { params: Promise.resolve({ id: team }) };
function request(token = "signed") {
  return new NextRequest(`http://test/api/teams/${team}`, { method: "PATCH", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ action: "archive" }) });
}
beforeEach(() => { vi.clearAllMocks(); verify.mockResolvedValue("verified-leader"); rpc.mockResolvedValue({ data: team, error: null }); });
it("archives through the transaction using only the verified actor", async () => {
  expect((await PATCH(request(), context)).status).toBe(200);
  expect(verify).toHaveBeenCalledWith("signed", true);
  expect(rpc).toHaveBeenCalledWith("archive_team", { p_actor_uid: "verified-leader", p_team_id: team });
  expect(from).not.toHaveBeenCalled();
});
it("rejects failed authentication before database access", async () => {
  verify.mockRejectedValue(new Error("revoked"));
  expect((await PATCH(request(), context)).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
});
it("preserves a leader denial from the database", async () => {
  rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
  expect((await PATCH(request(), context)).status).toBe(403);
});

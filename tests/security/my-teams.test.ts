import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/teams/mine/route";
import { createMockSupabase } from "../helpers/mock-supabase";

const mocks = vi.hoisted(() => ({ db: null as ReturnType<typeof createMockSupabase> | null, verify: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/firebase-admin", () => ({ verifyFirebaseIdToken: mocks.verify }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => mocks.db }));
vi.mock("next/server", async () => ({ ...await vi.importActual<typeof import("next/server")>("next/server"), connection: vi.fn(async () => {}) }));
const uid = "verified-member";
const request = () => new NextRequest("http://local/api/teams/mine", { headers: { authorization: "Bearer signed-token" } });
beforeEach(() => { vi.clearAllMocks(); mocks.verify.mockResolvedValue(uid); });
afterEach(() => vi.restoreAllMocks());

it("keeps private profiles hidden and pending counts limited to teams led by the verified user", async () => {
  mocks.db = createMockSupabase({ handlers: {
    team_members: () => ({ data: [{ team_id: "led", role: "Leader" }, { team_id: "joined", role: "Member" }] }),
    teams: () => ({ data: [{ id: "led", leader_uid: uid }, { id: "joined", leader_uid: "other-leader" }] }),
    profiles: () => ({ data: [{ uid, profile: { fullName: "Hidden name", visibleToStudents: false } }, { uid: "other-leader", profile: { fullName: "Visible leader" } }] }),
    team_join_requests: q => q.selectArg === "team_id"
      ? { data: q.inFilters[0][1].flatMap(id => [{ team_id: id }, { team_id: id }]) }
      : { data: [] },
  } });
  const response = await GET(request());
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.teams).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: "led", leader_name: "Private member", is_leader: true, pending_requests: 2 }),
    expect.objectContaining({ id: "joined", leader_name: "Visible leader", is_leader: false, pending_requests: 0 }),
  ]));
  expect(JSON.stringify(body)).not.toContain("Hidden name");
});

it("rejects invalid or revoked identity before reading memberships", async () => {
  mocks.db = createMockSupabase(); mocks.verify.mockRejectedValue(new Error("Revoked"));
  expect((await GET(request())).status).toBe(401);
  expect(mocks.verify).toHaveBeenCalledWith("signed-token", true);
  expect(mocks.db.queries).toHaveLength(0);
});

it("fails closed when the pending-count read fails", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.db = createMockSupabase({ handlers: {
    team_members: () => ({ data: [{ team_id: "led" }] }),
    teams: () => ({ data: [{ id: "led", leader_uid: uid }] }),
    team_join_requests: q => q.selectArg === "team_id" ? { data: null, error: { message: "internal database detail" } } : { data: [] },
  } });
  const response = await GET(request());
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("internal database detail");
});

it("returns an empty directory for an authenticated user without memberships", async () => {
  mocks.db = createMockSupabase();
  expect(await (await GET(request())).json()).toEqual({ teams: [], requests: [] });
});

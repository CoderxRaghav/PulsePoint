import { beforeEach, expect, it, vi } from "vitest";
import { GET, POST, PUT } from "@/app/api/profile/route";
import { createMockSupabase, type MockSupabase } from "../helpers/mock-supabase";

const mocks = vi.hoisted(() => ({ verify: vi.fn(), db: null as MockSupabase | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/firebase-admin", () => ({ verifyFirebaseIdToken: mocks.verify }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => mocks.db }));
const uid = "verified-student";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.verify.mockResolvedValue(uid);
  mocks.db = createMockSupabase({ handlers: { profiles: query => {
    const write = query.filters.find(([method]) => method === "insert" || method === "update");
    const value = write?.[2] as { profile: Record<string, unknown> } | undefined;
    return { data: { profile: value?.profile ?? { uid, fullName: "Existing student", completed: false } }, error: null };
  } } });
});
function request(method = "GET", profile?: unknown, signed = true) {
  return new Request("http://test/api/profile", { method, headers: signed ? { authorization: "Bearer signed-token" } : {}, ...(method === "GET" ? {} : { body: JSON.stringify({ profile }) }) });
}
it("views only the verified student's profile through the server", async () => {
  const result = await GET(request());
  expect(result.status).toBe(200);
  expect((await result.json()).profile.uid).toBe(uid);
  expect(mocks.db?.queries[0].filters).toContainEqual(["eq", "uid", uid]);
});
it("creates a new user's draft without requiring a Realtime role", async () => {
  const result = await POST(request("POST", { fullName: "New student", completed: false }));
  expect(result.status).toBe(200);
  const write = mocks.db?.queries[0].filters.find(([method]) => method === "insert");
  expect(write?.[2]).toMatchObject({ uid, profile: { uid, fullName: "New student" } });
});
it("edits an existing profile with an immutable verified UID", async () => {
  const result = await PUT(request("PUT", { fullName: "Edited student", completed: false }));
  expect(result.status).toBe(200);
  expect(mocks.db?.queries[0].filters).toContainEqual(["eq", "uid", uid]);
  expect((await result.json()).profile.fullName).toBe("Edited student");
});
it.each([POST, PUT])("rejects a body that chooses another identity", async handler => {
  expect((await handler(request(handler === POST ? "POST" : "PUT", { uid: "another-student" }))).status).toBe(400);
  expect(mocks.db?.queries).toHaveLength(0);
});
it.each([GET, POST, PUT])("rejects revoked or invalid authentication before database access", async handler => {
  mocks.verify.mockRejectedValue(new Error("Revoked token"));
  expect((await handler(request(handler === GET ? "GET" : handler === POST ? "POST" : "PUT", {}))).status).toBe(401);
  expect(mocks.db?.queries).toHaveLength(0);
});

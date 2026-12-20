import { expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/hackathons/[id]/squad/route";
import { createMockSupabase, SAMPLE_HACKATHON_ROW } from "../helpers/mock-supabase";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ db: null as ReturnType<typeof createMockSupabase> | null }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => mocks.db }));
it("discovers completed opted-in students while withholding hidden and draft profiles", async () => {
  mocks.db = createMockSupabase({ handlers: {
    hackathons: () => ({ data: SAMPLE_HACKATHON_ROW, error: null }),
    profiles: () => ({ data: [
      { uid: "visible", profile: { completed: true, visibleToStudents: true, fullName: "Visible student" } },
      { uid: "hidden", profile: { completed: true, visibleToStudents: false, fullName: "Private student" } },
      { uid: "draft", profile: { completed: false, visibleToStudents: true, fullName: "Draft student" } },
    ], error: null }),
  } });
  const response = await GET(new NextRequest("http://test/api/hackathons/example/squad"), { params: Promise.resolve({ id: "example" }) });
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(body).toContain("Visible student");
  expect(body).not.toContain("Private student");
  expect(body).not.toContain("Draft student");
});

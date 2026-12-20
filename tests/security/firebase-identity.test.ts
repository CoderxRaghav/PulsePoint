import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyFirebaseIdToken } from "@/lib/firebase-admin";

const mocks = vi.hoisted(() => ({ verify: vi.fn(), apps: [] as { name: string; options: { projectId: string } }[] }));
vi.mock("server-only", () => ({}));
vi.mock("firebase-admin/app", () => ({ getApps: () => mocks.apps }));
vi.mock("firebase-admin/auth", () => ({ getAuth: () => ({ verifyIdToken: mocks.verify }) }));
const project = "security-fixture";
const identity = { uid: "new-user", sub: "new-user", aud: project, iss: `https://securetoken.google.com/${project}` };
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("FIREBASE_ADMIN_PROJECT_ID", project);
  vi.stubEnv("NEXT_PUBLIC_FIREBASE_PROJECT_ID", project);
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "");
  mocks.apps = [{ name: "unrelated", options: { projectId: "foreign-project" } }, { name: "pulsepoint-server", options: { projectId: project } }];
  mocks.verify.mockResolvedValue(identity);
});
afterEach(() => vi.unstubAllEnvs());

describe("server Firebase boundary", () => {
  it("accepts a new user without a role and checks account revocation by default", async () => {
    expect(await verifyFirebaseIdToken("signed-token")).toBe("new-user");
    expect(mocks.verify).toHaveBeenCalledWith("signed-token", true);
  });
  it("accepts the authenticated role for existing Realtime users", async () => {
    mocks.verify.mockResolvedValue({ ...identity, role: "authenticated" });
    expect(await verifyFirebaseIdToken("signed-token")).toBe("new-user");
  });
  it.each([
    { iss: "https://securetoken.google.com/foreign-project" },
    { aud: "foreign-project" },
    { aud: [project] },
    { role: "service_role" },
    { role: "anon" },
    { role: null },
    { sub: "another-user" },
    { uid: undefined },
    { uid: "", sub: "" },
    { uid: "a".repeat(129), sub: "a".repeat(129) },
  ])("rejects inconsistent identity claims %j after SDK verification", async (claims) => {
    mocks.verify.mockResolvedValue({ ...identity, ...claims });
    await expect(verifyFirebaseIdToken("signed-token")).rejects.toThrow("Invalid Firebase identity");
  });
  it("rejects mismatched server/browser project configuration before verification", async () => {
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_PROJECT_ID", "other-project");
    await expect(verifyFirebaseIdToken("signed-token")).rejects.toThrow("not configured");
    expect(mocks.verify).not.toHaveBeenCalled();
  });
  it("does not reuse a cached server app initialized for another project", async () => {
    mocks.apps = [{ name: "pulsepoint-server", options: { projectId: "foreign-project" } }];
    await expect(verifyFirebaseIdToken("signed-token")).rejects.toThrow("restart the server");
    expect(mocks.verify).not.toHaveBeenCalled();
  });
  it("refuses the unsigned Auth emulator path in the hosted application", async () => {
    vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099");
    await expect(verifyFirebaseIdToken("unsigned-token")).rejects.toThrow("Auth emulator");
    expect(mocks.verify).not.toHaveBeenCalled();
  });
  it("rejects revoked or disabled accounts without a database operation", async () => {
    mocks.verify.mockRejectedValue(new Error("Account revoked"));
    await expect(verifyFirebaseIdToken("signed-token")).rejects.toThrow();
    expect(mocks.verify).toHaveBeenCalledWith("signed-token", true);
  });
});

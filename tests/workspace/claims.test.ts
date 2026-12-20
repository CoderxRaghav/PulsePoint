import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ensureWorkspaceRole } from "@/lib/firebase-admin";

const { getUser, setCustomUserClaims } = vi.hoisted(() => ({
  getUser: vi.fn(),
  setCustomUserClaims: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("firebase-admin/app", () => ({ getApps: () => [{ name: "pulsepoint-server", options: { projectId: "fixture" } }] }));
vi.mock("firebase-admin/auth", () => ({ getAuth: () => ({ getUser, setCustomUserClaims }) }));
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("FIREBASE_ADMIN_PROJECT_ID", "fixture");
  vi.stubEnv("NEXT_PUBLIC_FIREBASE_PROJECT_ID", "fixture");
});
afterEach(() => vi.unstubAllEnvs());
it("adds only the authenticated role while keeping existing custom claims", async () => {
  getUser.mockResolvedValue({ customClaims: { mentor: true } });
  expect(await ensureWorkspaceRole("fixture")).toBe(true);
  expect(setCustomUserClaims).toHaveBeenCalledWith("fixture", { mentor: true, role: "authenticated" });
});
it.each([
  ["authenticated", true],
  ["custom-role", false],
])("preserves the existing %s role", async (role, result) => {
  getUser.mockResolvedValue({ customClaims: { role } });
  expect(await ensureWorkspaceRole("fixture")).toBe(result);
  expect(setCustomUserClaims).not.toHaveBeenCalled();
});
it("does not provision a disabled user", async () => {
  getUser.mockResolvedValue({ disabled: true, customClaims: {} });
  expect(await ensureWorkspaceRole("fixture")).toBe(false);
  expect(setCustomUserClaims).not.toHaveBeenCalled();
});

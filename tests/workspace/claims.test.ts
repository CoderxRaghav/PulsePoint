import { beforeEach, expect, it, vi } from "vitest";
import { ensureWorkspaceRole } from "@/lib/firebase-admin";

const { getUser, setCustomUserClaims } = vi.hoisted(() => ({
  getUser: vi.fn(),
  setCustomUserClaims: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("firebase-admin/app", () => ({ getApps: () => [{}] }));
vi.mock("firebase-admin/auth", () => ({ getAuth: () => ({ getUser, setCustomUserClaims }) }));
beforeEach(() => vi.clearAllMocks());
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

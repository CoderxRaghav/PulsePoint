import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
  errorCategory,
  finalizeCleanup,
  teamCleanupDiagnostic,
  verifyTeamOwnership,
} = require("../../scripts/performance/cleanup.cjs");

describe("performance fixture cleanup diagnostics", () => {
  it.each([
    ["team_lookup", "network_error", "ECONNRESET"],
    ["ownership_verification", "ownership_error", "OWNERSHIP_CHECK_FAILED"],
    ["team_deletion", "database_error", "23503"],
  ])("records the failed %s operation with a safe category/code", (operation, category, code) => {
    const error = Object.assign(new Error("secret user@example.com eyJhbGciOiJ..."), { code });
    const diagnostic = teamCleanupDiagnostic(operation, 7, error);

    expect(diagnostic).toEqual({ resource: "team", ordinal: 7, operation, category, code });
    expect(JSON.stringify(diagnostic)).not.toContain("secret");
    expect(JSON.stringify(diagnostic)).not.toContain("user@example.com");
    expect(JSON.stringify(diagnostic)).not.toContain("eyJhbGciOiJ");
    expect(JSON.stringify(diagnostic)).not.toContain(error.message);
  });

  it("omits unknown or unsafe codes and raw error details", () => {
    const error = Object.assign(new Error("Bearer token-value for user@example.com"), { code: "credential-value" });
    expect(errorCategory(error)).toBe("unknown_error");
    expect(teamCleanupDiagnostic("team_deletion", 1, error)).toEqual({
      resource: "team", ordinal: 1, operation: "team_deletion", category: "unknown_error",
    });
  });

  it("preserves manifest ownership verification", () => {
    const leaders = new Set(["synthetic-leader"]);
    expect(() => verifyTeamOwnership({ id: "team-id", team_name: "E2E Test Perf run 1", leader_uid: "synthetic-leader" }, "team-id", "E2E Test Perf run", leaders)).not.toThrow();
    expect(() => verifyTeamOwnership({ id: "team-id", team_name: "foreign team", leader_uid: "synthetic-leader" }, "team-id", "E2E Test Perf run", leaders)).toThrow();
    expect(() => verifyTeamOwnership({ id: "team-id", team_name: "E2E Test Perf run 1", leader_uid: "foreign-user" }, "team-id", "E2E Test Perf run", leaders)).toThrow();
    expect(() => verifyTeamOwnership({ id: "other-id", team_name: "E2E Test Perf run 1", leader_uid: "synthetic-leader" }, "team-id", "E2E Test Perf run", leaders)).toThrow();
  });

  it("keeps the overall run FAIL when cleanup reports an error", () => {
    const result: Record<string, unknown> = { status: "PASS" };
    const failed = finalizeCleanup(result, ["team cleanup failed"], [teamCleanupDiagnostic("team_deletion", 1, { code: "23503" })]);

    expect(failed).toBe(true);
    expect(result).toMatchObject({ status: "FAIL", cleanup: "FAIL", cleanupErrors: ["team cleanup failed"] });
    expect(result.cleanupDiagnostics).toEqual([{ resource: "team", ordinal: 1, operation: "team_deletion", category: "database_error", code: "23503" }]);
  });

  it("does not turn an already failed workload into PASS", () => {
    const result = { status: "FAIL" };
    expect(finalizeCleanup(result, [], [])).toBe(false);
    expect(result).toMatchObject({ status: "FAIL", cleanup: "PASS" });
  });
});

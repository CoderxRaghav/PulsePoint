"use strict";

const TEAM_CLEANUP_OPERATIONS = new Set([
  "team_lookup",
  "ownership_verification",
  "team_deletion",
]);

const NETWORK_ERROR_CODES = new Set([
  "EACCES", "EAI_AGAIN", "ECONNABORTED", "ECONNREFUSED", "ECONNRESET",
  "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "ETIMEDOUT",
]);

function safeErrorCode(error) {
  const candidates = [error?.code, error?.cause?.code];
  for (const code of candidates) {
    if (typeof code !== "string") continue;
    if (code === "OWNERSHIP_CHECK_FAILED" || NETWORK_ERROR_CODES.has(code) || /^\d{5}$/.test(code) || /^PGRST\d{3}$/.test(code)) return code;
  }
  const status = error?.status ?? error?.statusCode;
  if (Number.isInteger(status) && status >= 400 && status <= 599) return `HTTP_${status}`;
  return undefined;
}

function errorCategory(error) {
  const code = safeErrorCode(error);
  if (error?.code === "OWNERSHIP_CHECK_FAILED") return "ownership_error";
  if (error?.name === "TimeoutError" || code === "ETIMEDOUT" || code === "ECONNABORTED") return "timeout";
  if (code && NETWORK_ERROR_CODES.has(code)) return "network_error";
  if (code && (/^\d{5}$/.test(code) || /^PGRST\d{3}$/.test(code))) return "database_error";
  if (code?.startsWith("HTTP_")) return "http_error";
  return "unknown_error";
}

function verifyTeamOwnership(row, expectedTeamId, teamPrefix, leaderUids) {
  if (!row || row.id !== expectedTeamId || typeof row.team_name !== "string" ||
      !row.team_name.startsWith(teamPrefix) || !leaderUids.has(row.leader_uid)) {
    const error = new Error("Team fixture ownership verification failed.");
    error.code = "OWNERSHIP_CHECK_FAILED";
    throw error;
  }
}

function teamCleanupDiagnostic(operation, ordinal, error) {
  if (!TEAM_CLEANUP_OPERATIONS.has(operation)) throw new Error("Invalid team cleanup operation");
  if (!Number.isInteger(ordinal) || ordinal < 1) throw new Error("Invalid cleanup ordinal");
  const code = safeErrorCode(error);
  return {
    resource: "team",
    ordinal,
    operation,
    category: errorCategory(error),
    ...(code ? { code } : {}),
  };
}

function finalizeCleanup(result, errors, diagnostics) {
  result.cleanup = errors.length ? "FAIL" : "PASS";
  result.cleanupErrors = [...errors];
  result.cleanupDiagnostics = [...diagnostics];
  if (errors.length) result.status = "FAIL";
  return errors.length > 0;
}

module.exports = { safeErrorCode, errorCategory, verifyTeamOwnership, teamCleanupDiagnostic, finalizeCleanup };

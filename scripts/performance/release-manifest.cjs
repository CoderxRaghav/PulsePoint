/* eslint-disable @typescript-eslint/no-require-imports -- Offline release review, never stages or commits. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const tracked = execFileSync("git", ["diff", "--name-only", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
const untracked = execFileSync("git", ["ls-files", "--others", "--exclude-standard", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
const allowed = file => [".env.example", ".gitignore", "package.json", "package-lock.json"].includes(file) ||
  /^(src\/|tests\/workspace\/|tests\/security\/|tests\/e2e\/workspace|scripts\/performance\/|scripts\/(apply-security-hardening-e2e\.ps1|security-e2e-identity\.mjs|workspace-production-audit\.cjs)$|supabase\/migrations\/20261217000000_database_security_hardening\.sql$|docs\/)/.test(file);
const files = [...new Set([...tracked, ...untracked])].filter(f => allowed(f) && !f.startsWith("docs/phase5-acceptance/") && !/\.(png|jpg|csv|jsonl|zip|trace)$/.test(f));
const findings = [], rows = [];
for (const file of files.sort()) {
  const body = fs.readFileSync(file);
  const content = body.toString("utf8");
  if (/sb_secret_[A-Za-z0-9_-]{24,}|AIza[A-Za-z0-9_-]{30,}|gsk_[A-Za-z0-9]{30,}/.test(content) ||
      (file !== ".env.example" && /-----BEGIN (?:RSA )?PRIVATE KEY-----[\r\n]/.test(content))) findings.push(file);
  rows.push({ path: file, bytes: body.length, sha256: crypto.createHash("sha256").update(body).digest("hex") });
}
const out = { observedAt: new Date().toISOString(), status: findings.length ? "FAIL" : "PASS", secretPatternFindings: findings,
  baseCommit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  note: "Candidate files only; review each diff before approval. Pattern scan is not a complete secret-detection guarantee. Nothing staged, committed, pushed or deployed.", files: rows,
  excluded: [...new Set([...tracked, ...untracked])].filter(f => !files.includes(f)) };
fs.mkdirSync("test-results/release", { recursive: true });
fs.writeFileSync(path.join("test-results/release", "candidate-manifest.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ status: out.status, candidateFiles: files.length, findings, excluded: out.excluded }));
if (findings.length) process.exitCode = 1;

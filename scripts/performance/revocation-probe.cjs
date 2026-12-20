/* eslint-disable @typescript-eslint/no-require-imports -- Isolated diagnostic; no token logging. */
"use strict";
const fs = require("node:fs");
const crypto = require("node:crypto");
const { initializeApp, cert, deleteApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const h = require("../../tests/e2e/workspace-browser-run.cjs");
async function main() {
  const [envFile, accountFile] = process.argv.slice(2);
  const env = h.loadEnv(envFile), account = JSON.parse(fs.readFileSync(accountFile, "utf8"));
  h.assertE2ETarget(env, account); const web = await h.firebaseWebConfig(account);
  const app = initializeApp({ credential: cert(account), projectId: "pulsepoint-workspace-e2e" }, "revocation-diagnostic");
  const auth = getAuth(app), uid = `e2etest-revoke-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const evidence = { status: "BLOCKED", project: account.project_id, observedAt: new Date().toISOString(), cleanup: "NOT RUN" };
  let created = false;
  try {
    await auth.createUser({ uid, email: `${uid}@example.invalid` }); created = true;
    await auth.setCustomUserClaims(uid, { role: "authenticated" });
    const custom = await auth.createCustomToken(uid);
    const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${web.apiKey}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: custom, returnSecureToken: true }), signal: AbortSignal.timeout(15000) });
    const data = await response.json();
    if (!response.ok || !data.idToken) throw Error("Isolated exchange failed");
    const decoded = await auth.verifyIdToken(data.idToken, true);
    if (decoded.uid !== uid || decoded.aud !== account.project_id || decoded.iss !== `https://securetoken.google.com/${account.project_id}`) throw Error("Identity mismatch");
    evidence.tokenAuthTimeSeconds = decoded.auth_time;
    evidence.tokenIssuedSeconds = decoded.iat;
    evidence.firebaseResponseDate = response.headers.get("date");
    evidence.localTimeAfterExchange = new Date().toISOString();
    await new Promise(r => setTimeout(r, 4500));
    evidence.localRevokeTimeSeconds = Math.floor(Date.now() / 1000);
    await auth.revokeRefreshTokens(uid);
    const user = await auth.getUser(uid);
    evidence.tokensValidAfterTime = user.tokensValidAfterTime;
    evidence.tokenOlderThanRevocation = decoded.auth_time * 1000 < Date.parse(user.tokensValidAfterTime);
    try { await auth.verifyIdToken(data.idToken, true); evidence.sdkRejected = false; }
    catch (e) { evidence.sdkRejected = e.code === "auth/id-token-revoked"; evidence.sdkCode = e.code; }
    evidence.status = !evidence.tokenOlderThanRevocation ? "BLOCKED" : evidence.sdkRejected ? "PASS" : "FAIL";
  } finally {
    if (created) {
      const user = await auth.getUser(uid);
      if (user.email !== `${uid}@example.invalid`) throw Error("Cleanup identity mismatch");
      await auth.deleteUser(uid);
    }
    evidence.cleanup = "PASS"; await deleteApp(app);
    fs.mkdirSync("test-results/security-hardening", { recursive: true });
    fs.writeFileSync(`test-results/security-hardening/revocation-diagnostic-${Date.now()}.json`, JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence));
  }
  if (evidence.status !== "PASS") process.exitCode = 1;
}
main().catch(() => { console.error("Revocation diagnostic failed; no credentials logged"); process.exitCode = 1; });

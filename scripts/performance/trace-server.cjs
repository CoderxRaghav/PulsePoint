/* eslint-disable @typescript-eslint/no-require-imports -- Optional isolated process preload. */
"use strict";
// Dependency timing only. Never serialize request/response objects, paths,
// headers, bodies, token data or arbitrary error messages.
const fs = require("node:fs");
const dc = require("node:diagnostics_channel");
const https = require("node:https");
const { performance } = require("node:perf_hooks");
const output = process.env.PULSEPOINT_TRACE_PATH;
if (output && process.env.FIREBASE_ADMIN_PROJECT_ID === "pulsepoint-workspace-e2e" && process.env.SUPABASE_URL === "https://mddbbhemdpdwwupyblsq.supabase.co") {
  let sequence = 0;
  const allowed = host => host === "mddbbhemdpdwwupyblsq.supabase.co" || /^[a-z0-9.-]+\.googleapis\.com$/.test(host);
  const emit = row => fs.appendFileSync(output, JSON.stringify({ t: performance.now(), ...row }) + "\n");
  const requests = new WeakMap();
  dc.channel("undici:request:create").subscribe(({ request }) => {
    const host = new URL(request.origin).hostname;
    if (!allowed(host)) return;
    const meta = { id: ++sequence, host, method: request.method, start: performance.now() };
    requests.set(request, meta); emit({ event: "start", id: meta.id, host, method: meta.method, transport: "fetch" });
  });
  dc.channel("undici:request:headers").subscribe(({ request, response }) => {
    const m = requests.get(request); if (m) emit({ event: "headers", id: m.id, host: m.host, status: response.statusCode, ms: performance.now() - m.start });
  });
  dc.channel("undici:request:error").subscribe(({ request, error }) => {
    const m = requests.get(request); if (m) emit({ event: "error", id: m.id, host: m.host, code: error?.code, ms: performance.now() - m.start });
  });
  const original = https.request;
  https.request = function (...args) {
    const request = original.apply(this, args);
    const host = String(request.getHeader("host") || "").split(":")[0];
    if (allowed(host)) {
      const id = ++sequence, start = performance.now();
      emit({ event: "start", id, host, method: request.method, transport: "https" });
      request.once("response", response => emit({ event: "headers", id, host, status: response.statusCode, ms: performance.now() - start }));
      request.once("error", error => emit({ event: "error", id, host, code: error.code, ms: performance.now() - start }));
    }
    return request;
  };
}

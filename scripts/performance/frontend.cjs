/* eslint-disable @typescript-eslint/no-require-imports -- Headless browser lab measurements. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { chromium } = require("@playwright/test");

async function measure(state, directory) {
  if (state.baseURL !== "http://127.0.0.1:3100" || !state.users.A.uid.startsWith("e2etest-workspace-browser-")) throw Error("Isolated browser identity required");
  const output = path.join(directory, "frontend"); fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const records = [];
  try {
    for (const [device, viewport] of [["desktop", { width: 1440, height: 900 }], ["mobile", { width: 390, height: 844 }]]) {
      const context = await browser.newContext({ viewport, isMobile: device === "mobile", deviceScaleFactor: device === "mobile" ? 2 : 1 });
      const page = await context.newPage();
      await page.addInitScript(() => {
        window.__lab = { lcp: null, cls: 0, longTasks: [] };
        new PerformanceObserver(list => { for (const e of list.getEntries()) window.__lab.lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
        new PerformanceObserver(list => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__lab.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
        new PerformanceObserver(list => { for (const e of list.getEntries()) window.__lab.longTasks.push(e.duration); }).observe({ type: "longtask", buffered: true });
      });
      for (const target of ["homepage", "workspace"]) {
        if (target === "workspace") {
          await page.goto(state.baseURL + "/sign-in");
          await page.getByLabel("Email address").fill(state.users.A.email);
          await page.getByRole("textbox", { name: "Password", exact: true }).fill(state.users.A.password);
          await page.getByRole("button", { name: "Sign In", exact: true }).click();
          await page.waitForURL(url => !url.pathname.includes("sign-in"));
        }
        await page.goto(state.baseURL + (target === "homepage" ? "/" : `/teams/${state.alphaTeam}?view=chat`));
        if (target === "workspace") await page.getByRole("navigation", { name: "Team workspace" }).waitFor();
        await page.waitForTimeout(3000);
        const metrics = await page.evaluate(() => {
          const resources = performance.getEntriesByType("resource");
          return { ...window.__lab, fcpMs: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null,
            resourceRequests: resources.length,
            jsTransferBytes: resources.filter(e => e.name.includes(".js")).reduce((n, e) => n + e.transferSize, 0),
            jsDecodedBytes: resources.filter(e => e.name.includes(".js")).reduce((n, e) => n + e.decodedBodySize, 0),
            navigationMs: performance.getEntriesByType("navigation")[0]?.duration ?? null };
        });
        records.push({ device, target, viewport, status: "PASS", metrics,
          methodology: "Single warm-browser lab navigation; CLS is observed-window sum, not field CLS. Long tasks are raw durations, not Lighthouse TBT. Workspace fixture history is small." });
      }
      await context.close();
    }
  } finally { await browser.close(); }
  // Reuse Lighthouse when present. It is optional; no network installation.
  const cache = path.join(process.env.LOCALAPPDATA || "", "npm-cache/_npx");
  let lighthouse;
  if (fs.existsSync(cache)) for (const entry of fs.readdirSync(cache)) {
    const candidate = path.join(cache, entry, "node_modules/lighthouse/cli/index.js");
    if (fs.existsSync(candidate)) { lighthouse = candidate; break; }
  }
  const lighthouseResults = [];
  if (lighthouse) for (const device of ["desktop", "mobile"]) {
    const report = path.join(output, `lighthouse-homepage-${device}.json`);
    const args = [lighthouse, state.baseURL, "--quiet", "--output=json", `--output-path=${report}`, "--chrome-flags=--headless", ...(device === "desktop" ? ["--preset=desktop"] : [])];
    const exit = await new Promise(resolve => {
      const process = spawn(global.process.execPath, args, { env: { ...global.process.env, CHROME_PATH: chromium.executablePath() }, stdio: "ignore" });
      const timer = setTimeout(() => process.kill(), 180000);
      process.on("error", () => { clearTimeout(timer); resolve(-1); });
      process.on("exit", code => { clearTimeout(timer); resolve(code); });
    });
    if (exit === 0) {
      const data = JSON.parse(fs.readFileSync(report, "utf8"));
      lighthouseResults.push({ device, target: "homepage", status: data.runtimeError ? "FAIL" : "PASS", lighthouseVersion: data.lighthouseVersion,
        categories: Object.fromEntries(Object.entries(data.categories).map(([k, v]) => [k, v.score])),
        metrics: Object.fromEntries(["largest-contentful-paint", "first-contentful-paint", "cumulative-layout-shift", "total-blocking-time", "speed-index"].map(k => [k, data.audits[k]?.numericValue ?? null])) });
    } else lighthouseResults.push({ device, target: "homepage", status: "BLOCKED", reason: "Lighthouse process failed or timed out" });
  }
  else lighthouseResults.push({ status: "BLOCKED", reason: "No installed Lighthouse found; no automatic install" });
  const result = { observedAt: new Date().toISOString(), environment: "Isolated local production build", records, lighthouse: lighthouseResults,
    authenticatedLighthouse: "NOT RUN; authenticated pages measured using Playwright", fieldData: "NOT RUN", largeHistoryRendering: "NOT RUN" };
  fs.writeFileSync(path.join(output, "summary.json"), JSON.stringify(result, null, 2));
  console.log(`Frontend lab evidence: ${output}`);
}
module.exports = { measure };

"""Publish a small sanitized evidence summary from ignored raw reports."""
import argparse
import base64
import csv
import hashlib
import io
import json
import re
import zipfile
from datetime import datetime, timezone
from pathlib import Path

parser = argparse.ArgumentParser()
for option in ("pilot", "database", "security", "denials", "unit", "output"):
    parser.add_argument("--" + option, required=True, type=Path)
for option in ("frontend", "browser"):
    parser.add_argument("--" + option, action="append", default=[], type=Path)
parser.add_argument("--realtime", type=Path)
parser.add_argument("--realtime-partial", type=Path)
parser.add_argument("--diagnostic", type=Path)
parser.add_argument("--safety", type=Path)
parser.add_argument("--optimization-tests", type=Path)
parser.add_argument("--comparison", type=Path)
args = parser.parse_args()
manifest = []


def record(path):
    manifest.append({"path": path.as_posix(), "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
    return path.read_text(encoding="utf-8-sig")


def load(path):
    return json.loads(record(path))


pilot = load(args.pilot)
out = {
    "generatedAt": datetime.now(timezone.utc).isoformat(),
    "baseCommit": pilot["commit"], "dirtyTree": pilot["dirtyTree"], "appSourceDiffSha256": pilot["sourceSha256"],
    "scope": "Isolated local production build; no production throughput or capacity claim",
    "httpPilot": {key: pilot.get(key) for key in (
        "run", "status", "startedAt", "finishedAt", "config", "environment", "stages", "coldBootstrap", "failedRequest",
        "stopReason", "cleanup", "generator", "authenticationLatency")},
    "database": load(args.database),
    "securityChecks": [{"name": row["check_name"], "status": row["status"]}
                       for row in csv.DictReader(io.StringIO(record(args.security)))],
    "directAccessDenials": load(args.denials),
    "frontend": [load(p) for p in args.frontend], "browser": [],
}
units = load(args.unit)
out["unitTests"] = {"passed": units["numPassedTests"], "failed": units["numFailedTests"],
                    "note": "Three new safety tests verified separately; not included in this original report"}
for folder in args.browser:
    html = folder / "html/index.html"
    match = re.search(r"data:application/zip;base64,([A-Za-z0-9+/=]+)", record(html))
    if match is None:
        raise ValueError("Playwright embedded report not found")
    with zipfile.ZipFile(io.BytesIO(base64.b64decode(match.group(1)))) as archive:
        report = json.loads(archive.read("report.json"))
    out["browser"].append({"report": folder.as_posix(), "stats": report["stats"]})
if args.realtime:
    realtime = load(args.realtime)
    out["realtime"] = {key: realtime.get(key) for key in ("run", "status", "startedAt", "finishedAt", "config", "realtime", "correctness", "stopReason", "failedRequest", "cleanup")}
for name in ("realtime_partial", "diagnostic", "comparison"):
    source = getattr(args, name)
    if source:
        out[name] = load(source)
for name in ("safety", "optimization_tests"):
    source = getattr(args, name)
    if source:
        report = load(source)
        out[name] = {"passed": report["numPassedTests"], "failed": report["numFailedTests"]}
        if name == "optimization_tests":
            out[name]["myTeamsChecks"] = sum(len(t["assertionResults"]) for t in report["testResults"] if t["name"].endswith("my-teams.test.ts"))
            out[name]["note"] = "This report also includes the three safety tests; do not count them twice."
out["rawArtifactHashes"] = manifest
args.output.parent.mkdir(parents=True, exist_ok=True)
args.output.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
print(json.dumps({"output": args.output.as_posix(), "browser": out["browser"], "rawArtifacts": len(manifest)}))

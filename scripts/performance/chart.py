"""Plot sanitized stage evidence; optional local matplotlib, no network access."""
import json
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

source = Path(sys.argv[1])
output = Path(sys.argv[2])
result = json.loads(source.read_text(encoding="utf-8-sig"))
if len(sys.argv) > 3 and sys.argv[3] == "--comparison":
    fig, ax = plt.subplots(figsize=(8.5, 4.8), layout="constrained")
    rows = result["rows"]
    ax.plot([r["trial"] for r in rows], [r["baselineP95Ms"] for r in rows], "o-", label="Original handler", color="#2563eb")
    ax.plot([r["trial"] for r in rows], [r["finalP95Ms"] for r in rows], "o-", label="Independent reads overlapped", color="#15803d")
    ax.set_xticks([r["trial"] for r in rows])
    ax.set_xlabel("30-second isolated trial (one authenticated user)")
    ax.set_ylabel("Observed request p95 (ms)")
    ax.set_title("My Teams: three comparable trials per handler")
    ax.legend()
    ax.spines[["top", "right"]].set_visible(False)
    fig.text(.01, -.02, "61 baseline / 75 optimized requests; local app + isolated Tokyo DB. Not production capacity.", fontsize=9)
    output.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(output, bbox_inches="tight")
    plt.close(fig)
    print(output)
    raise SystemExit(0)
stage = next(s for s in result["stages"] if s["mode"] == "read" and s["total"])
rows = list(stage["endpoints"].items())
fig, ax = plt.subplots(figsize=(9, 5.8), layout="constrained")
ax.barh([f"{name} (n={row['total']})" for name, row in rows], [row["p95Ms"] for _, row in rows], color="#2563eb")
ax.axvline(500, linestyle="--", color="#b91c1c", label="Provisional common-read goal: 500 ms")
ax.set_xlabel("Observed nearest-rank p95 response latency (ms)")
ax.set_title(f"Isolated {stage['virtualUsers']}-user read pilot: {stage['total']} requests")
ax.invert_yaxis()
ax.legend(loc="lower right")
ax.spines[["top", "right"]].set_visible(False)
fig.text(.01, -.015, "One local trial; 3–4 samples per endpoint. Not production or a capacity test.", fontsize=9)
output.parent.mkdir(parents=True, exist_ok=True)
fig.savefig(output, bbox_inches="tight")
plt.close(fig)
print(output)

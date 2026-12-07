#!/usr/bin/env python3
"""Diff two endpoint-latency.sh TSVs (before, after): per-endpoint requests/hour and p50/p95/p99 with % change.
   compare-endpoints.py before.tsv after.tsv [--min-per-hour 1000]
Flags: WARN when p50 or p99 rises >= 25 % (and by >= 5 ms) or requests/hour rise >= 50 %; NEW/GONE endpoints."""
import csv, sys
args = [a for a in sys.argv[1:] if not a.startswith("--")]
floor = 1000
if "--min-per-hour" in sys.argv:
    floor = float(sys.argv[sys.argv.index("--min-per-hour") + 1])
def load(p):
    with open(p) as f:
        return {r["endpoint"]: r for r in csv.DictReader(f, delimiter="\t")}
b, a = load(args[0]), load(args[1])
def pct(x, y):
    return "n/a" if x == 0 else f"{(y - x) / x * 100:+.0f}%"
print("| Endpoint | req/h before → after | p50 ms | p95 ms | p99 ms | Flag |")
print("|---|---|---|---|---|---|")
for ep in sorted(set(b) | set(a), key=lambda e: -float((a.get(e) or b.get(e))["per_hour"])):
    rb, ra = b.get(ep), a.get(ep)
    if not rb or not ra:
        r = rb or ra
        if float(r["per_hour"]) >= floor:
            print(f"| `{ep}` | {'GONE' if rb else 'NEW'} {int(float(r['per_hour'])):,} | {r['p50_ms']} | {r['p95_ms']} | {r['p99_ms']} | {'GONE' if rb else 'NEW'} |")
        continue
    hb, ha = float(rb["per_hour"]), float(ra["per_hour"])
    if max(hb, ha) < floor:
        continue
    cells, flag = [], []
    for k in ("p50_ms", "p95_ms", "p99_ms"):
        x, y = float(rb[k]), float(ra[k])
        cells.append(f"{x:g} → {y:g} ({pct(x, y)})")
        if k in ("p50_ms", "p99_ms") and x > 0 and (y - x) / x >= 0.25 and y - x >= 5:
            flag.append(f"{k[:3]} up")
    if hb > 0 and (ha - hb) / hb >= 0.5:
        flag.append("volume up")
    print(f"| `{ep}` | {int(hb):,} → {int(ha):,} ({pct(hb, ha)}) | " + " | ".join(cells) + f" | {'WARN ' + ', '.join(flag) if flag else 'ok'} |")

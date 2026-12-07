#!/bin/bash
# Per-migration timing from a migration task's log (the loadtest migrations add-on runs `fleet prepare db` as a one-off ECS task).
#   LT=<lt> migration-log.sh <task id or prefix> [start ISO] [end ISO]   -> "seconds  migration" lines, slowest first, + total
D=$(cd "$(dirname "$0")/../../fleet-loadtest-qa/scripts" && pwd); source "$D/lt-env.sh" >/dev/null || exit 1
t=${1:?task id}; S=${2:--2h}; E=${3:-now}
"$D/lt-logs.sh" "$S" "$E" "filter @logStream like /^fleet\\/fleet\\/$t/ | display @timestamp, @message | sort @timestamp asc | limit 2000" \
| python3 -c '
import sys, re, datetime as d
rows=[]
for line in sys.stdin:
    parts=[p.strip() for p in line.split("|",1)]
    if len(parts)<2: continue
    try: ts=d.datetime.strptime(parts[0][:23],"%Y-%m-%d %H:%M:%S.%f")
    except ValueError: continue
    rows.append((ts, parts[1]))
steps=[(ts, m.group(1)) for ts,msg in rows for m in [re.search(r"\[\d{4}-\d{2}-\d{2}\] (.*)$", msg)] if m]
end=[ts for ts,msg in rows if "Migrations completed" in msg]
if not steps: print("no migration lines found (wrong task id, or the window misses the task)"); sys.exit(1)
out=[]
for i,(ts,name) in enumerate(steps):
    nxt = steps[i+1][0] if i+1 < len(steps) else (end[0] if end else ts)
    out.append(((nxt-ts).total_seconds(), name))
for s,name in sorted(out, reverse=True): print(f"{s:8.3f}s  {name}")
total=((end[0] if end else steps[-1][0]) - steps[0][0]).total_seconds()
print(f"{len(steps)} migrations in {total:.1f}s" + ("" if end else " (no \"Migrations completed.\" line found)"))
for ts,msg in rows:
    if re.search(r"error|fail|panic", msg, re.I) and "WARNING" not in msg: print("!!", ts, msg[:200])
'

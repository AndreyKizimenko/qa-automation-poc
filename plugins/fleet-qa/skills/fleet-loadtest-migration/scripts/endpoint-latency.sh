#!/bin/bash
# Per-endpoint request count and server-side latency for a window, from the Fleet log group (Logs Insights).
#   LT=<lt> endpoint-latency.sh <start ISO> <end ISO> [limit 15]  -> TSV: endpoint  requests  per_hour  p50_ms  p95_ms  p99_ms  errors
# Device-token paths (/device/<token>/...) are collapsed to /device/:token. `took` is the handler time; it excludes
# authentication (a slow auth path won't show here; time it from the client).
D=$(cd "$(dirname "$0")/../../fleet-loadtest-qa/scripts" && pwd); source "$D/lt-env.sh" >/dev/null || exit 1
S=${1:?start}; E=${2:?end}; lim=${3:-15}
hours=$(python3 -c "import datetime as d,sys; f=lambda s: d.datetime.strptime(s,'%Y-%m-%dT%H:%M:%SZ'); print((f(sys.argv[2])-f(sys.argv[1])).total_seconds()/3600)" "$S" "$E")
"$D/lt-logs.sh" "$S" "$E" "filter ispresent(uri) and ispresent(took)
 | parse uri /^(?<path>[^?]*)/ | fields replace(replace(path, \"/api/latest/\", \"/api/v1/\"), \"/api/v1/fleet/device/\", \"/device/\") as p0
 | parse p0 /^(?<ep>\\/device\\/)[^\\/]+(?<rest>.*)$/ | fields if(ispresent(ep), concat(\"/device/:token\", rest), p0) as endpoint
 | parse took /^(?<v>[0-9.]+)(?<u>[^0-9.]+)$/ | fields if(u=\"s\", v*1000, if(u=\"ms\", v, if(u=\"m\", v*60000, v/1000))) as ms, if(level=\"error\",1,0) as e
 | stats count(*) as n, pct(ms,50) as p50, pct(ms,95) as p95, pct(ms,99) as p99, sum(e) as errors by endpoint | sort n desc | limit $lim" \
| awk -F' \\| ' -v h="$hours" 'BEGIN{OFS="\t"; print "endpoint","requests","per_hour","p50_ms","p95_ms","p99_ms","errors"} NF>=6 {printf "%s\t%d\t%d\t%.2f\t%.2f\t%.2f\t%d\n", $1, $2, $2/h, $3, $4, $5, $6}'

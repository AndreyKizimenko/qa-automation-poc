# Release ticket comment: migration load test

One comment on the release QA ticket ("Release QA: <version>"), manager-level: what was tested, the verdict, the
decisive numbers, and what needs attention. No setup steps, scripts, run ids or mechanism detail beyond one clause.

## Shape

```markdown
**<N> migration load test (<N-1> → <N> RC `<sha10>`): ✅ Pass**

100k hosts (60k macOS, 20k Ubuntu, 20k Windows), 25 Fleet tasks, WebSocket transport on, vulnerability processing running throughout.

| Check | Result |
|---|---|
| Migrations | <count> migrations in <s>, no errors, no lock waits (<the biggest-table step and its time>) |
| Recovery | Stable ~<min> after the new tasks came up. <one clause on the reconnect wave, e.g. Redis briefly saturated, recovered on its own> |
| Data | <what was checked> unchanged; <release data rewrites> as specified |
| Load after vs before (1 h each) | Fleet CPU <±%>, memory <±%>, writer CPU <±%>, reader CPU <±% / ±%>, Redis CPU <±%>, ALB p99 <a → b ms>, <n> 5xx, <n> deadlocks |

Notes:
- <the biggest load change and why (the release change behind it), in one or two sentences>.
- <any endpoint that got slower or busier: before → after, what it costs hosts, attribution or "not attributed yet">.
- <anything load-test-only, marked as such, and any issue filed>.
```

## Rules
- Verdict: ✅ Pass when migrations apply within the wait, the instance recovers on its own, data checks pass and no
  load increase is unexplained. ⚠️ Pass with notes when an increase is real but small or attributed to an intended
  change. ❌ Fail when migrations fail or exceed the wait, the instance doesn't recover, data is lost, or a load
  increase threatens capacity.
- Percentages are after vs before of the 1 h averages (compare-metrics.sh); give absolute values for latency
  (ms) and counts. Round to the nearest whole percent; say "unchanged" for |Δ| < 5 %.
- Every number in Notes has its attribution or says it isn't attributed.
- Known recurring items (e.g. the hourly agent-notification resubscribe errors, #58338) get one clause, not a note.
- Public ticket: no customer names, internal hostnames or URLs, tokens, or AWS account ids.

## Example (4.95.0, posted on the 4.95.0 release ticket)

**4.95.0 migration load test (4.94.1 → 4.95.0 RC `f4c34e5bbf`): ✅ Pass**

100k hosts (60k macOS, 20k Ubuntu, 20k Windows), 25 Fleet tasks, WebSocket transport on, vulnerability processing running throughout.

| Check | Result |
|---|---|
| Migrations | 24 migrations in ~10 s, no errors, no table-lock waits (the new index on the 850k-row `software` table built in ~2 s) |
| Recovery | Stable ~4 min after the new tasks came up. Hosts reconnecting all at once briefly saturated Redis; it recovered on its own |
| Load after vs before (1 h each) | Fleet CPU −26 %, reader CPU −66 % / −27 %, Redis CPU −20 %, ALB p99 13 ms both, 0 5xx, 0 deadlocks |

Notes:
- osquery config requests dropped ~10× (1,666 → ~167 req/s) with WebSocket config push. That's most of the load reduction.
- `/api/osquery/distributed/write` is slower after the upgrade: p50 213 → 666 ms, p99 0.8 → 2.1 s. The database writer's 30-second `host_seen_times` flush got ~50 % heavier. No errors, and only hosts feel it. Not attributed yet.

---
name: fleet-loadtest-migration
description: "Run and report a Fleet release migration load test on a 100k-host load test: capture a steady hour on the previous version, upgrade with the same deploy inputs and the new tag, time the migrations, confirm the instance recovers and the data survived, capture a steady hour on the new version, compare before and after with tools/loadtest/metrics (collect-metrics.sh / compare-metrics.sh) plus per-endpoint latency and cron timings, attribute every change, and write the release ticket comment. Use when asked to run or report the migration load test for a release ('migration load test for 5.0', 'compare before and after the upgrade', 'is the new version heavier on the loadtest', 'write the load test comment for the release ticket', '495to500mig results'), or right after a load-test upgrade. Not for the DB upgrade test jobs from many old versions (release-migration-test), QA of one bug or story at scale (fleet-loadtest-qa), or a fresh baseline load test with no upgrade."
---

# Fleet migration load test

A migration load test answers four questions about the upgrade from the previous release (N-1) to the new one (N), on
the same instance and the same 100k simulated hosts:

1. **Do the migrations apply at scale?** Time against the migrations add-on's 10-minute wait, no errors, no lock waits.
2. **Does the instance come back?** The reconnect wave after every task restarts at once.
3. **Did the data survive?** What the new version's migrations rewrite, read back through the API.
4. **Is N heavier or lighter than N-1 under the same load?** One steady hour before, one after.

The load test itself (shape, traps, recovery) is fleet-loadtest-qa's territory: read its `references/environment.md`
and `references/lessons.md` (in `../fleet-loadtest-qa/`) before starting, and use its scripts (`lt-env.sh`,
`lt-status.sh`, `lt-db.sh`, `lt-logs.sh`, `lt-cron.sh`, `lt-watch-deploy.sh`). Metrics collection and comparison use
the fleet repo's `tools/loadtest/metrics/` (read its README once). This skill's own scripts, in `scripts/`:

| Script | Use |
|---|---|
| `endpoint-latency.sh <start> <end> [limit]` | Per-endpoint requests/hour and server-side p50/p95/p99 from the Fleet log (TSV) |
| `compare-endpoints.py before.tsv after.tsv` | Markdown diff of two endpoint TSVs, flags p50/p99 or volume increases |
| `migration-log.sh <task id> [start] [end]` | Per-migration timing from the migration task's log, slowest first, plus errors |

All take `LT=fleet-<workspace>` (and `LT_CTX`) from the environment, like the fleet-loadtest-qa scripts.

## Workflow

### 1. Orient
- `LT=<lt> lt-status.sh`, `lt_api GET /api/latest/fleet/version`: confirm the instance runs **exactly** N-1 (the
  release tag's commit, not an older RC: `git merge-base --is-ancestor`). Record the shape (fleet-loadtest-qa step 1).
- Find the deploy run that built it and its inputs: `gh run view <id> -R fleetdm/fleet --log | grep -oE
  'TF_VAR_[a-z_]+: .*' | sort -u` (map each `TF_VAR_*` to the workflow input on `main`). The upgrade reuses them all
  and changes only `tag`.
- Read the release's `changes/` (or the RC branch diff) for migrations and data rewrites, and list the migrations
  after N-1 that touch big tables (`hosts`, `host_software`, `software`, `scheduled_query_stats`, `policy_membership`,
  `activities`, `sessions`). Estimate each against the 10-minute wait (~30 s per 1M rows for an index on a busy writer).
- Check upgrade blockers in the task definitions (all families: fleet, vuln-processing; the migration task runs from
  the fleet family): options the new version refuses at start-up.

### 2. Before window (N-1)
- Pick **a steady 35–60 min** with no QA activity, at least 30 min after any load change (a restart, a test step),
  **at least 2 h after the hosts enrolled** (new hosts poll orbit and osquery config every 30 s for their first hour:
  on 495to500mig a window 1–2 h after enrollment showed 3.5× the config requests of the same hosts later, which made
  the new version look 70 % lighter), and with vulnerability processing running (the default). Note the vuln run's phase.
- `tools/loadtest/metrics/collect-metrics.sh -w <workspace> -i 1h -e <end ISO> -c migration -n "before: <version>
  (<sha>), <what was running>"`
- `scripts/endpoint-latency.sh <start> <end>` → keep the TSV; `lt-cron.sh cleanups_then_aggregation` and
  `lt-cron.sh vulnerabilities` for the same hours (job durations).
- Past windows work: everything is in CloudWatch/PI/logs, so the before hour can be collected after the fact.

### 3. Migration inputs and snapshots
- If the release rewrites data (a "keep one automation per policy", a settings rename, a table drop), seed objects
  the migration must rewrite **where no host runs them** (empty fleets, a platform no host has) so they add no load,
  and write the expected result per object before the upgrade.
- Snapshot what the upgrade rewrites through the API (settings, fleets, labels, reports + targets, policies, users,
  activities' detail keys, installable titles, migration status). **Never call `os_versions` on a 100k load test**:
  the response carries every version's full CVE list and OOM-kills the serving task (#54584).

### 4. Upgrade
- The deploy is an infra change: dispatch it only on the user's explicit go-ahead ("start the deploy" counts).
  `gh workflow run loadtest-infra.yml -R fleetdm/fleet --ref main -f <every input of the old run> -f tag=<new>
  -f terraform_action=apply`.
- `lt-watch-deploy.sh <run id>` (background). When the migration task stops: `scripts/migration-log.sh <task id>` for
  per-migration timing and errors, and the **`fleet` container's** exit code (`aws ecs describe-tasks … containers[]`,
  select `name=="fleet"`; `containers[0]` is a sidecar).
- Confirm `/version` reports the new build, all tasks on the new task definition, rollout COMPLETED.

### 5. Recovery
- `lt-status.sh` every minute until calm for 30 min (memory back near baseline, writer quiet, healthz < 1 s). Record
  the reconnect wave: requests/min, errors by kind (`lt-logs.sh`), stop reasons, the max task memory. Expect HTTP
  polling to spike while WebSockets reconnect and Redis pool exhaustion for a few minutes (#56357): note, don't fail.
- The first hourly `cleanups_then_aggregation` after the upgrade may run one-off cleanups; time them
  (`lt-cron.sh`) and check host errors during them. Keep them out of the after window.

### 6. Data
- Snapshot again and diff. Every difference must be a documented change of the release (renames, removals, drops);
  anything else is a finding. Check the seeded objects against the expected table one by one.

### 7. After window (N)
- **A steady stretch of 45–60 min**, same conditions as the before window: no QA activity (hold the post-upgrade
  reruns), vulnerability processing running (note the phase), and **after the first synchronized wave**. The upgrade
  restarts every task, so all hosts reconnect in the same minute: for the next hour they catch up (full detail and
  software refreshes), and about an hour after rollout their hourly policy/detail runs land together (on 495to500mig:
  `distributed/write` p50 1.8–2.0 s for ~5 min, then back to normal), repeating each hour until they drift apart.
  Start the after window just after that first wave and end it before the next; report the wave on its own row
  (duration, peak latency, errors). Match the before window's length (`collect-metrics.sh -i <same>`).
- A freshly restarted vulnerability service starts a full run (heavier CVE inserts on the writer than a later run):
  compare `software_cve` load in both windows (`lt-db.sh`) before blaming the release for writer commit time.
- Same three collections as step 2 with `-n "after: …"`.

### 8. Compare and attribute
- `tools/loadtest/metrics/compare-metrics.sh <before.json> <after.json>`; `scripts/compare-endpoints.py
  before.tsv after.tsv`; cron job durations side by side; PI top SQL `NEW` statements from compare-metrics.
- **Attribute every WARN/ALERT and every notable endpoint change** before reporting it: a release change (find the
  PR or changes entry), an environment difference between the two hours (vuln phase, a seeded object, a cron, data
  volume, the WebSocket transport), or unknown. If you can't attribute it, say so in the comment and keep investigating
  (per-minute writer breakdown with `lt-db-minute.sh`, the statement's digest in both hours).
- A change that only makes sense on osquery-perf (random policy flips, canned results) is marked load-test-only.

### 9. Report
- Release ticket comment: `references/comment-format.md`. Manager-level: verdict, one-line shape, a Check | Result
  table (Migrations, Recovery, Data, Load after vs before), then Notes for each notable delta with its attribution and
  any issue filed. Print it for the user; post only when asked (it goes on a public release ticket: no customer names,
  internal URLs or secrets).
- Commit the run artifacts per `tools/loadtest/metrics/README.md` ("Submitting results": review
  `fleet_server_errors.sample_messages` first), and add a row to `infrastructure/loadtesting/terraform/sizing-log.md`.
  Both are PRs on the user's go-ahead.

## Traps
- Windows must be comparable. The hourly policy/detail waves, the vuln cron (runs ~2.5 h at 100k, one stall per run
  in the orphaned-CVE delete), a seeded object or leftover from QA work, or the reconnect wave can each move a metric
  more than the release does. Compare like with like or name the difference.
- Fleet's logged `took` excludes authentication; a slower auth path shows only in client timing.
- compare-metrics' top-SQL diff matches one digest at a time; a statement split over several digests (the
  `host_seen_times` flush) can show ×5 on one digest and ×1.5 summed. Sum the digests (`lt-db.sh` / PI) before reporting.
- A vuln-cron stall (the orphaned-CVE delete, once per run) inside a window dominates its p99; exclude that minute or
  report it on its own.
- `collect-metrics.sh` counts the hourly agent-notification resubscribe (#58338, ~26/hour with WebSockets on) as
  Fleet server errors in every release.
- AWS SSO lapses after ~8 h; check `aws sts get-caller-identity` before the deploy and before collecting.

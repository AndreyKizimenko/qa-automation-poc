# Fleet failure-signature catalog

Read this when classifying a specific failure. It records the Fleet-specific
patterns that decide *flaky vs test-bug vs product-defect*, and a worked
example. The core principle it exists to enforce: **the error message tells you
where the assertion gave up, not why the page was in that state.** Always look
at what the page actually rendered (the `error-context` accessibility snapshot,
then the screenshot) before you trust the surface reading of the error.

## The four verdicts

| Verdict | Meaning | Who owns the fix |
|---|---|---|
| `flaky` | Test logic and product are both correct; the failure is non-deterministic (timing, ordering, shared-instance contention). | Test suite — stabilize the wait/isolation. |
| `test-bug` | The product behaved correctly; the test asserted the wrong thing (stale locator, wrong expected value, bad assumption about seed data, missing scope select). | Test suite — fix the assertion/locator. |
| `product-defect` | The test is correct and the product is genuinely wrong or regressed. | Fleet — file a bug. |
| `infra-env` | Neither product logic nor test logic; the environment failed (instance down, auth/secret expired, gitops seed didn't run, network to the QA instance, runner OOM). | Ops / re-run after the environment is healthy. |

A verdict is a hypothesis with a confidence level, not a certainty. Say what
would confirm it (re-run, a source line, a manual repro) when you're not sure.

## Retry pattern is the first discriminator

CI runs with `retries: 2`, so Playwright's own `outcome` is strong evidence.
Except: a describe that waits on a real VM retries once (`HOST_RETRIES`, 2
attempts), and `gitops-mode`, `gitops-verify` and `gitops-nightly` don't retry (one
attempt, no retry signal: triage it as a local run).

- **`outcome: flaky`** (failed then passed on retry) → start from the flake
  hypothesis, and don't stop there: a pass on retry is also what a test-bug that
  depends on timing or on leftover state looks like, and what a real race in the
  product looks like. Escalate to product-defect only if the transient failure
  exposes a race users would hit. Whatever the verdict, check whether the same
  test or the same failing frame has been flaky before (the SKILL's history
  step): a third sighting is a defect in the test or a component, not weather.
- **`outcome: unexpected`** with **identical errors across all its attempts** →
  deterministic. This is *not* a timing flake, no matter how much the error looks
  like a timeout. A deterministic "element not found after 10s" means the element
  was never going to appear in that state — dig into test-bug vs product-defect.
- **`outcome: unexpected`** with **errors that differ across attempts** (fails at
  different steps, different locators) → suspect environment/contention or a
  cascading earlier failure; look at the first attempt's first error, the rest is
  often noise.

Locally (`retries: 0`) there is no retry signal — a flake looks identical to a
real failure. To separate them, re-run the single test a few times (once
`gh run list` is clear and any other session on the instance has given its go; see
the SKILL's "Re-running locally" section for what it costs on the shared instance):

```bash
gh run list --limit 5
npx playwright test --project=premium <spec-file> -g "<test title>" \
  --repeat-each=5 --workers=1 --output=<scratchpad>/rerun
```

Run it the way the SKILL's scoped-run rules say (never through the npm script, spec
names typed out). Mixed pass/fail across repeats → `flaky`. Uniform failure → real;
triage further.

A related use: when many specs fail on the same changed locator or the instance
looks degraded, a local run of one representative spec on today's code
disambiguates fast. If it **passes locally on today's code**, CI ran a stale
snapshot (or hit a transient) — not a live defect. If it **fails the same way
locally**, the problem is live; triage it as product/test/infra.

## Reading the evidence, in order

1. **`error-context` (.md)** — the accessibility snapshot of the page at the
   moment of failure. This is the highest-value artifact: it shows the DOM the
   user's assertion actually saw. A "heading not found" whose snapshot shows a
   fully-rendered page with a *different* heading is a product/data signal, not a
   slow-load flake.
2. **Screenshot (.png)** — `Read` it. Confirms visually what the snapshot says
   (error banners, empty states, wrong tab, paywall, spinner still spinning).
3. **The failing line** — open the page object / spec at the reported line. Is the
   locator what the current Fleet React source emits? Is the expected value
   derived from live data or hardcoded?
4. **Trace (.zip, on first retry only; on a failed `gitops-mode` test, its only
   attempt)** — deepest source. Unzip it; `*.network`
   entries show the API calls and their status/response. Use when you need to
   know whether an API returned an error, empty data, or the wrong shape. A 5xx
   on a core request → product-defect or infra; a 200 with empty results where
   the test expected data → seed-data/test-bug or a product query regression.

## Cross-checking against the product

Use the local Fleet checkout (`$FLEET_REPO`, else `../fleet` beside this repo) to
adjudicate:

- **Locator questions** → the React component under `frontend/`. Verify the
  role/label/text/class the test targets is what the source currently emits. A
  renamed heading or restructured component makes a correct-looking test a
  `test-bug`. (The `playwright-test-reviewer` skill catalogs Fleet's legitimate
  class fallbacks — a class-based locator is not automatically wrong.)
- **API shape / behavior** → `docs/API/rest-api.md` is authoritative; the
  handler lives under `server/service/`. If the test's API-derived expectation no
  longer matches the documented/implemented response, that's the fault line.
- **Activity-feed assertions** → the type and its `details` keys in
  `server/fleet/activities.go`; the rendered sentence in
  `frontend/pages/DashboardPage/cards/ActivityFeed/GlobalActivityItem/GlobalActivityItem.tsx`
  (host Activity card: `frontend/pages/hosts/details/cards/Activity/`); the suite's
  expected strings in `helpers/activity-copy.ts`.
- **Terminology drift** → Fleet renamed *queries → reports* and *teams → fleets*
  in the UI while the API kept the old names. A test asserting UI text "Query"
  where the product now says "Report" is a `test-bug`; the reverse (API still
  says `team_id`) is expected, not a bug.

Before calling something a product-defect, check the Fleet git log / recent
merged PRs for a matching intentional change — a deliberate UI/label/behavior
change makes it a `test-bug` (the test is stale), not a regression.

## Worked example — the CVE-detail failure

**Error surface:** `expect(getByRole('heading', { name: 'CVE-2026-61898', level: 1
})).toBeVisible()` timed out after 10s in `CveDetailPage.ts`. The page-object
comment even says "the page hydrates from an enrichment API that's slow on a cold
cache" — inviting the lazy read *"slow API → flake → bump the timeout."*

**What the evidence actually shows:**
- `outcome: unexpected`, identical error on all 3 attempts (retry 0/1/2), ~19–20s
  each → deterministic, not timing.
- The `error-context` snapshot shows the page fully rendered — nav, the scope
  dropdown, and crucially: `heading "Vulnerability not detected" [level=2]` and
  `paragraph: "No hosts are affected by CVE-2026-61898."`

So the page loaded fine and Fleet actively reported the CVE as affecting no
hosts. Yet the test reached that CVE by asking the API for a *vulnerable* deb
package on a live host and drilling in. That's an internal contradiction: the
software-vuln association said the CVE was present; the CVE-detail "hosts
affected" view said zero.

**Verdict:** `product-defect` (suspected), not flaky, not a locator bug. The
timeout framing is a red herring — bumping the timeout would never help because
the heading was never going to render; Fleet was showing an empty state. What
would confirm it: re-derive the CVE via the API and hit the CVE-detail endpoint
directly to see whether affected-hosts is genuinely 0, and check whether vuln
processing recomputed between the software query and the page load. The bug is
worth filing against Fleet with the snapshot as evidence. (It was filed as
fleetdm/fleet#49913 and fixed in 4.94: a CVE NVD hasn't published now renders.
A CVE Fleet hasn't counted hosts for yet still shows this empty state — that's
aggregation timing, not a defect — so the suite drills into a CVE that
`findRenderableCve` confirms renders.)

**The lesson generalized:** a timeout on `toBeVisible` is only a flake if the
element was *on its way* to appearing. When the snapshot shows a settled page in
a different state, the timeout is just how the test noticed a real disagreement
about state — triage the disagreement, not the timeout.

## Signatures the suite has already met

Each of these looked like something else at first.

- **Retries fail on what the first attempt left behind.** The retries' error differs
  from the first attempt's, and names leftover state — *"Claude arrived pinned"*,
  *"already exists"*, a label or title that shouldn't be there. The first attempt's
  error is the real failure; the rest is its residue. Then ask why its cleanup didn't
  undo it: on 2026-09-29 the un-pin in the `finally` returned 200 and changed nothing.
- **A 200 that did nothing.** A helper's write "succeeded" but the state didn't move.
  Check the write against Fleet's activity feed (`GET /api/latest/fleet/activities`,
  newest first by id): a real write records an activity. Playwright drops an
  empty-string field from a `multipart` request, and Fleet reads a missing field as
  "no change" — that was the un-pin above.
- **A timeout whose last error is `…Target page, context or browser has been closed`.**
  The test hung earlier, on an action against a locator that never appeared
  (`click`, `fill`, `innerText`, `getAttribute` have no timeout of their own), and its
  `finally` then ran on a closed context — so **its cleanup didn't happen**: look for
  leftovers on the instance. The error-context snapshot shows where it stopped. Seen
  as a tab whose name gained a count (*Controls 1*) and as paging a table by a link
  its rows don't have (Labels). That's a `test-bug`, whatever the timeout suggests.
- **The instance isn't on the build you think.** The instances redeploy every
  night (`playwright/CLAUDE.md`'s *the instances' build* says from which branch) and a
  failed deploy is silent. Compare `GET /api/latest/fleet/version`'s `revision` with
  that branch's head, and check `GET /debug/migrations` (status 2 = all
  applied). A renumbered migration stranded both instances on 2026-09-29 → `infra-env`.
- **`Error 1114 … The table '/tmp/#sql…' is full`** — MySQL's TempTable ceiling,
  under concurrent `vulnerable=true` software-titles queries → `infra-env`. A
  discovery helper that turns that 500 into `null` turns it into a silent skip.
- **A real-VM spec fails with the host picker's own message.** `requireRealHost` and
  `liveMacosHost` say why the platform's pool had no host to hand out, per pool host:
  offline since when, on the wrong fleet, or not enrolled at all. Read it before blaming
  the spec. One pool host out fails only its own `lab-hosts.spec.ts` row (the workers
  share the rest), and failures that share one `vm` annotation point at that VM. Both Macs dropped together on
  2026-09-20, 2026-10-05 (32 failures in one nightly) and 2026-10-10 (55 on each of two
  runs) → `infra-env`, **one row** with its count; check the host's `seen_time`, then
  re-run once it's back.
- **A per-OS smoke is red** (`premium/matrix/os-smokes.spec.ts`, one describe per OS version; its own
  job, `playwright-os-smokes`, and its own report, `playwright-report-os-smokes`; free's are
  `free/matrix/os-smokes.spec.ts`, a step of free's job, in `playwright-report-free`). "is online on its fleet…" red with the rest of that OS skipped is the
  host, not Fleet: the error is `labHostProblem`'s (offline since when, on another fleet, not
  enrolled) → `infra-env`, the lab owner's. A ChromeOS Flex host (`chromeos-flex`) offline is
  usually nobody signed in to it (a restart, or an update applied at one): the extension runs only
  in the signed-in session, and only the lab's owner can sign in again. Any other smoke red on **one** OS is that flavour's own
  behaviour (its package manager, its inventory source, what Fleet shows for its OS): read the
  install's or script's recorded output before calling it a flake (an install smoke red at "inventory
  never listed" or "never dropped" had its install or uninstall succeed: the host's next collection
  is what didn't carry the change), and expect a `product-defect` or
  a lab change (an OS update moved the host a major version) more often than a test bug. The same
  smoke red on **every** OS is the smoke's code or the instance.
- **A `.deb` install fails with `Could not get lock /var/lib/dpkg/lock-frontend. It is held by
  process N (unattended-upgr)`.** A smoke's error quotes the host's output; for any other spec read
  it from `GET /software/install/<install_uuid>/results` (the uuid is on the host's
  `installed_software` activity). The host's own upgrade held dpkg's lock, and Fleet's
  `apt-get install` doesn't wait for one: three tries half a minute apart, then `failed_install`.
  Seen once, 2026-11-15 on `prem-zorin18-luks` (branch run 43680528701), when the Debian-family lab
  VMs still upgraded daily between 06:00 and 07:00 UTC. The lab turned those upgrades off that
  evening: hosts are updated only in the lab's monthly pass, run when no suite run is going. So a
  second sighting means a lab host upgrades by itself again (one rolled back to an old baseline, or a
  newly built one) → `infra-env`, one row; name the host and the time for Andrey, and re-run. Fleet's
  default `.deb` script not waiting for the lock (`DPkg::Lock::Timeout`) was left as it is (Andrey).
- **Every App Store or setup-assistant test red at once.** Apple's side. A revoked VPP
  token (Apple error 9625) leaves `GET /vpp_tokens` looking healthy while adding or
  listing App Store apps fails; an Apple Business token Apple rejects answers 403
  `token_rejected` and breaks the setup assistant → `infra-env`, one row. The token is
  replaced by hand.
- **`ENOSPC` on an upload, then a 0-byte file and 409s.** The instance's installer disk
  is full: the first upload fails, and the retries meet its residue → `infra-env`.
- **`502` from `server: cloudflare` with `x-render-routing: dynamic-paid-error`, static `/assets/*.js`
  included.** Render's proxy couldn't reach the Fleet process → `infra-env`, **one row** for the window.
  A window of seconds is a blip. A window of minutes is usually the process restarting: in
  `GET /debug/pprof/goroutine?debug=2` (admin token), the cron schedulers' goroutines
  (`created by …schedule.(*Schedule).Start`) have waited since boot, so their `N minutes` dates the
  start. If calls that succeed inside the window run at normal speed (the traces' `.network` entries),
  the server wasn't overloaded. Only the service's Events tab in the Render dashboard says why it
  restarted (out of memory, a failed health check, Render's own maintenance). Seen 2026-09-28 (minutes, no
  CI running), 2026-10-16 (5 s) and 2026-11-16 (a restart at 12:00, 44 tests at 4 workers; Render's event
  log said out of memory on the 4 GB web service, raised to 8 GB the same day).
- **"no online … simulation", "the claimed simulations should be online", or a batch on simulations that
  "never finished", all within minutes after 17:00 UTC.** Both instances' osquery-perf simulations are
  replaced daily at about 17:00 UTC: the old set goes offline at once and ~300 new hosts enroll over the
  next two minutes. `GET /hosts` grouped by `created_at` hour shows it (one set per day at `T17`). The
  nightly (11:17 UTC) never meets it; a branch run that spans 17:00 does → `infra-env`, **one row**, and
  re-run outside that window. Seen 2026-11-16 (branch run 43911713665: 4 free tests at 17:01:20–17:01:45,
  premium's every-simulation batch started at 16:59:28).
- **The premium gitops apply fails on a Fleet-maintained app's SHA.** Fleet's catalog
  listed a hash the server never computed; it has cleared the same day each time →
  `infra-env`, re-check with a gitops-only dispatch.
- **`POST /software/fleet_maintained_apps` times out at the helper's 60 s on one app, every attempt,
  while the adds before it took seconds.** Fleet downloads the vendor's installer inside every FMA add
  (its own limit is 15 min), so a large installer on a slow vendor night outlasts the request → `infra-env`
  (the vendor's server), not Fleet. Time the add alone with a long client timeout (`curl --max-time 300`),
  and compare a big installer of another vendor's: Discord's 234 MB took 9–56 s on 2026-11-19 while
  Bitwarden's 350 MB took 8. A spec that needs titles only to list them reads a durable shelf (the QA
  fleet's `qa.yml`) instead of adding them per run.
- **A gitops-verify value is `undefined`, or a list is empty, in what `GET /config` or
  `GET /fleets/{id}` returns, on a build that just changed.** Fleet moved the key to its own
  endpoint: Fleet 5 keeps profiles, scripts, setup-experience items and VPP assignments only
  there (fleetdm/fleet#58523), and its PR names where each now lives. Read that endpoint on the
  instance: if the setting holds (the VPP token still served all fleets), it's a `test-bug`, and
  the verify reads the new endpoint. Seen 2026-11-18 (nightly 44296963399: every premium chain red
  on the VPP check, skipping apply-min, the min verifies and the CLI checks).
- **The navbar, then a bare spinner for 10 s, and no page heading.** A lazy JavaScript
  chunk hadn't arrived: the QA instances' edge doesn't cache Fleet's bundles, so a cold
  context fetches them from origin → `flaky` (infra), not a locator problem. A Cloudflare
  `520` on `/assets/*.js` in the trace's network is the same cause, the chunk failing
  rather than stalling: one row for the window (2026-11-18, two per-OS smokes three minutes
  apart).
- **A toast that never came, on a settled page.** Fleet moved the message somewhere
  else on purpose (an unsupported upload now reads "File type isn't supported" inline)
  or stopped raising it → `test-bug`, the test is stale. The same goes for a Save or
  Add button the test expects disabled: validation is moving to submit.
- **A 409 or "can't delete, in use" on the first attempt**, in the cleanup or at a
  test's first step. Something the sweep can't remove was left on the instance, often
  added by hand (a Fleet-maintained app with *Automatic install* keeps its policy,
  which keeps the title) → `test-bug` in `setup/cleanup.steps.ts`: fix the wipe's
  order, don't ask for the leftover to be deleted.
- **The same real-VM test red night after night with the same status.** A durable
  fixture stuck in a failed install or uninstall (a `.deb` stayed red for six runs):
  the resting-state step should have cleared it → `test-bug` in the resting state.
- **A dropdown or filter choice that "didn't take".** The menu closed under the click
  when the page re-rendered. It surfaces under a different test each time, so search
  the history by the component's frame (`TeamDropdown`, `LabelFilter`), not the test
  name → `flaky`, with the fix owed in the component.
- **A global setting reads back its old value right after the test's own save**, the
  save's toast green. Fleet's settings forms send every field they hold as they loaded it,
  changed or not, so a test in another file that saved the same form, loaded earlier, put
  the old value back:
  find it on the report's clock (`run_timeline.py`, or each result's start time and worker)
  → `test-bug`, and every test that saves that form moves into one file, run in order.
  Seen 2026-11-18 (organization-info against the custom-logo tests' `org_info`).
- **A click lands on the right page with one filter missing** (the Hosts list without
  `/labels/<id>`, the other parameters right). The link is built from a second query
  that hadn't answered when the test clicked, and Fleet falls back on purpose
  (`DiskEncryptionTable.tsx`) → `test-bug`: wait for that query's response before the
  click (`DiskEncryptionPage.gotoStatusTable`), never loosen the URL check. Seen
  2026-11-18 (encryption, Kubuntu).
- **An activity or a title the test can't find by name.** A vendor renamed the app
  and Fleet kept the title's first name → `test-bug`: match by id.
- **A value that is older or staler than the test allows, on a build that just
  changed.** Fleet changed its refresh rule on purpose (a stored report's
  `last_fetched` now moves only every 50 minutes for unchanged results) → `test-bug`.
- **A failure only the simulations can produce.** Hundreds of simulated hosts
  registering in the same second reached a race no real fleet would (two OS versions
  sharing an id) → a data quirk: explain it, route the test around it, no bug draft.
- **A tooltip that never appeared on a settled page.** The hover landed, then the page
  re-rendered or shifted (a card above loading after the rest) and left the pointer over
  nothing: no tooltip in the snapshot, the page complete, green locally → `flaky`. The
  gitops tooltip check re-hovers until the tip opens for exactly this reason; a hover
  assertion elsewhere needs the same.
- **VM-spec timeouts that grow with concurrency** — installs or scripts waiting in a
  real VM's single queue behind other specs' work → `flaky` or `infra-env`, not a
  product defect. Check what else the VM was running in the host's Activity.
- **A strict-mode violation on a modal's Close** — `getByRole('button', { name: 'Close' })
  resolved to 2 elements`, one of them `aria-label="Close" … button--icon-only`. Fleet names
  the header's ✕ "Close" since fleetdm/fleet#59282 (about 82 failures across every job of
  nightly 44598641742), so a page object that looks the button up anywhere in the modal
  finds the ✕ and the footer's → `test-bug`, one row; close through `modalCloseButton` /
  `modalDismissButton` (`pages/components/Modal.ts`).
- **A GitOps apply refused on a Fleet 5 rule** — `"All teams" was removed in Fleet 5. Use
  "All fleets" instead` (#59160, "No team" likewise), or `"All fleets" policies can only have
  automation_type "webhook_or_ticket"` and one automation per policy (#58974). The config is
  stale → `test-bug`, one row. Every verify, the min apply and the CLI checks after it are
  skipped, and the suite runs on whatever the instance held. The dry-run passes the policy
  rules (only the apply checks them), so a dry-run proves only that a fix parses.

- **A helper's 410 `The "GET /…" endpoint is not available anymore`** — Fleet 5 retired the route
  (`pkg/removednames` in Fleet's checkout lists every one, with its replacement): the old policy routes
  went to `/policies` and `/queries` to `/reports` (nightly 45017158337). One row, `test-bug`. When the
  cleanup's helpers hit it, `cleanup-setup` fails and most of the run reads "did not run", so the red
  count says little about what else broke. A route's API-only grants don't follow it unless Fleet ships
  a migration for them: a restricted static user answers 403 on the new route.
- **A call answered `422 {"message": "Validation Failed", … "reason": "The request could not be processed."}`.**
  That is no validation: Fleet's encoder sends it for a raw MySQL error (anything but 1062) or a foreign-key error,
  with the MySQL text replaced by `GenericErrorMessage` (`server/platform/endpointer/transport_error.go`,
  `safeReason`). The real error is in Fleet's log under the response's `uuid`: search the Render service's log for it
  around the call's time. A 1213 deadlock or 1451 foreign key on a valid call is Fleet's. A cleanup undo that hits
  it names the reason and the uuid on its one job-log line (`failureSummary`); the step's error in the HTML report
  has Fleet's whole answer. Seen 2026-11-28 (nightly 46141331149): the per-OS smokes' delete of the shared `.msi`
  off OS matrix, 262 ms, after windows-10's smoke had passed. The same delete passed 15 min later. It was a
  deadlock between the package delete and another host's install starting: fleetdm/fleet#60117 (filed 2026-11-29,
  open), about 1 delete in 30 while other hosts install. A refused package delete in a cleanup → that issue, one
  row, and count the sighting there. Each Windows matrix host takes such a leftover off before its own upload, so
  it costs the one test whose undo failed, which passes on its retry and reads as flaky: the first attempt's error
  is the finding.
  A package **upload** can answer it too (2026-12-29, nightly 52505786923, a per-run `.rpm` on OS matrix; the retry
  passed). #60117 doesn't cover that: the upload's insert is retried on a deadlock, the statements before it in
  `MatchOrCreateSoftwareInstaller` aren't. Its cause is unread, so get the log line for the uuid before filing.
- **`getByRole('button', …)` not found while the snapshot shows a `link` of the same name.** Fleet turned a button that
  only navigates into a real link (`ArrowLink`, fleetdm/fleet#62094), so it can be opened in a new tab; it still looks
  like a button on the screenshot → `test-bug`, one row. Seen 2026-12-29 (nightly 52505786923: "Create manually" on the
  Add profile page, 15 failed and 18 did not run, every UI upload of a profile on both tiers).
- **Hundreds red on one line of a page object's `goto()`, on both tiers, the snapshot a complete page in a
  layout the page object doesn't describe.** Fleet deleted the element the anchor waits on: the dashboard's
  `data-testid="card"` went with `HostCountCard` in the Fleet 5 dashboard redesign (fleetdm/fleet#60573, on the RC as
  #60783) → `test-bug`, one row. `git grep` the locator in Fleet's `frontend/` at the last green revision and at
  tonight's. The count says little: specs that reach the page only in a last activity-feed test had their flow pass,
  specs that open it first ran nothing, and serial siblings read "did not run", so the PR's file list (the cards and
  routes it removed) is the measure of the fix, not the red count. Seen 2026-12-05 (nightly 47517065226: 269 failed
  at `DashboardPage.goto`, 135 did not run).
- **A heavy list or a host page slow or timing out on premium while other workers are on the dashboard**, or
  `GET /charts/cve` still pending when a wait gives up. The dashboard's Vulnerability exposure chart costs the
  server about 3 s a request at Critical and 11 s with a CVSS floor of 7 or 8, it asks twice a load when the org's
  default in `features.vulnerability_exposure_historical_reporting` differs from Fleet's own (Fleet's first, then
  the org's), and leaving the page inside the app cancels neither. Premium's min config declares Fleet's default
  for that reason, so check what the instance holds (`GET /config`): a floor below 9 means a chain stopped before
  apply-min. With a floor of 8, `GET /software/titles?vulnerable=true` beside the chart went from 2.3 s to 5, and
  to 20–25 s with four workers (2026-12-07, `150066a959`). Known as fleetdm/fleet#58928, so no new issue → `infra-env` for the test that
  timed out, one row for the window; look at what the other workers were running (`run_timeline.py`). Before
  `150066a959` the request ran to Fleet's 30 s chart limit and answered 422 `this chart took too long to load`;
  a 422 doesn't trip the page-health fixture.
- **An activity-feed check misses a row that is in the feed.** `expectActivities` ends on its final `toBeVisible`
  ("element(s) not found"), often at the test's timeout, while `GET /activities` puts the row within the walk's
  reach (15 pages of up to 8 rows). Since fleetdm/fleet#60573 the dashboard feed shows only the rows that fit the
  card, so with rows that wrap a page starts partway through the API's blocks of 8 and loads from two requests,
  with Previous and Next disabled until both answer. A walk that reads a page before then takes the disabled Next
  for the feed's end: it covered 2–3 pages, so any row deeper than ~20 was found only by luck. Seen 2026-12-09 (branch
  run 48423643364, `api-user-create`, its row 61–88 deep); the 2026-12-08 nightly's four activity-feed flakes were
  likely the same. `DashboardPage.paginateActivityNext` waits for Previous to come back enabled, so seeing this again
  means Fleet's paging changed under that wait → `test-bug` in `DashboardPage`.

## Known-legitimate noise (don't over-report)

- **Skipped tests** are usually intentional: `test.skip(!hostByOS[osKey], ...)`
  fires when the QA instance has no host of that platform enrolled. Note them,
  but a skip is not a failure unless a platform that *should* be present is
  missing.
- **`cleanup-setup` / `cleanup-teardown` / `*-setup` projects** are fixtures. A
  failure *there* cascades into many downstream failures — triage it first; the
  downstream ones are usually collateral. Its own verdict depends on why: the
  instance down or a login throttled is `infra-env`; a wipe that can't remove what
  is on the instance, or a helper calling a wrong path, is a `test-bug`.
- **Slow-but-passing** tests belong in the perf note, not the defect list —
  unless one is trending toward its timeout (60 s by default; VM specs set their
  own), which is a flake waiting to happen and worth flagging. The VM specs are
  slow by design — minutes each, up to ~19 min for a whole file — and Playwright's
  "Slow test file" warnings on them are expected.

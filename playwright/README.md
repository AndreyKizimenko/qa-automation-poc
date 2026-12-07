# Fleet Playwright Test Suite

Automated browser, API and `fleetctl` tests for Fleet. The projects:

- **premium** — Fleet Premium instance (default browser suite), with **premium-exclusive**, **gitops-mode**, **premium-matrix** (a smoke per OS version of the device lab) and **premium-encryption** (disk encryption on the lab's encrypted hosts) run after it.
- **free** — Fleet Free instance (browser suite), with **free-exclusive** and **free-matrix** (the per-OS smokes on free's lab hosts) run after it.
- **loadtest** / **loadtest-api** — high-scale instance for page-load and API timing (local only).
- **gitops-verify** — pure-API checks that a gitops target matches the live instance. Driven by the nightly orchestrators.
- **gitops-nightly** — `fleetctl` checks of the applied min config (`tests/cli/nightly/`), run by the nightly gitops chain.

See [How the projects differ](#how-the-projects-differ).

---

## Setup

**1. Install dependencies**

```bash
cd playwright
npm install
npx playwright install --with-deps
```

**2. Create your local env files**

```bash
cp .env.premium.example .env.premium
cp .env.free.example .env.free
cp .env.loadtest.example .env.loadtest
```

Fill each one with the URL and credentials for that instance. These files
are gitignored and never committed. You only need the env files for the
projects you intend to run.

**Every var the suite reads is required** — specs fail rather than skip when one is
missing. Beyond the instance URL and admin credentials, the role-access specs
authenticate as pre-provisioned static users, so they need each user's bearer token
(`FLEET_STATIC_TOKEN_*`) and the shared static-user password.

**The static-user credentials are shared — get them from 1Password**, don't mint
your own. Those bearer tokens are shown once at user-creation time and can't be
rotated, so a locally-created user would diverge from what CI and everyone else is
using.

The example files also carry the vars the gitops configs reference —
`FLEET_ENROLL_SECRET`, `FLEET_SSO_METADATA_URL`, and premium's ABM / VPP / EUA vars.
They sit under their own comment header. The browser projects never read them, but a
local `fleetctl gitops` apply and the `gitops-verify` / `gitops-nightly` projects do:
the gitops YAML is loaded with its `$VAR`s expanded, and an unset one throws.

The `fleetctl` specs (`tests/cli/`) run the `fleetctl` on your `PATH` (or `FLEETCTL_BIN`).
Install the version that matches the server (`npm i -g fleetctl@<server version>`), as CI
does: an older client fails — 4.92.1's `generate-gitops` exits 1 on free.

**3. Know what the suite expects to already exist**

The suite does not provision its own instance. These entities are standing
preconditions: each spec that needs one fails loud with recreation instructions,
but they're invisible if you're bringing up a fresh instance.

| what | where | needed by | if missing |
|---|---|---|---|
| **Static users** (`api-*@fleetdm.com`, `team-admin@fleetdm.com`, the role users in `helpers/api/static-users.ts`) | both | the role-access and permission specs | recreate as that file's header says; a new human user comes back with `force_password_reset`, which `PATCH` can't clear |
| **The `Workstations`, `VMs` and `QA` fleets**, declared in gitops | premium | most premium specs | re-apply [`../gitops/premium-fleetqa/`](../gitops/premium-fleetqa/README.md) with `--context qa-premium`. The suite never creates, renames or deletes them |
| **The `Compliance` fleet**, declared in gitops | premium | no spec — it exists for the nightly's `gitops-verify`, carrying every host-affecting control on a fleet with no hosts, and ABM's and Windows' automated enrollments default to it | the next apply recreates it in full. Never move a host into it |
| Report **`pw-host-report-results`** on the **VMs** fleet (interval 300, `SELECT 'bar' AS foo`), with a stored result on every pool Mac | premium | `premium/hosts/host-report-details.spec.ts`, `premium/reports/stored-results.spec.ts` | re-apply `fleets/vms.yml`, then allow ~3.5 min for one scheduled run; a Mac new to the fleet has its first result within five minutes. It lives on a fleet because `cleanup-setup` wipes global reports |
| **Claude installed on every macOS and Windows pool VM**, tracking latest, from the VMs fleet | premium | `premium/software/update-on-host.spec.ts` | re-apply `fleets/vms.yml`; its "Claude is installed" policies reinstall Claude at each VM's next policy run (a refetch triggers one). The pin walk stays skipped until Fleet has cached a second Claude build |
| **Install/uninstall fixtures on the VMs fleet**: inert `.pkg` / `.msi` / `.deb`, 7-Zip's `.exe`, Itsycal, DB Browser for SQLite; resting state **uninstalled** on every pool VM | premium | `premium/software/software-lifecycle-on-host.spec.ts` and the other install specs | re-apply `fleets/vms.yml` (the nightly does, before every premium run); one left installed is uninstalled by the next run's `cleanup-setup` |
| **Fleet-maintained app shelf on the QA fleet**: 11 apps × macOS + Windows, unpinned, never installed | premium | `premium/software/version-pinning.spec.ts`, `premium/controls/setup-experience/install-software.spec.ts` (pagination: more than 10 macOS entries) | re-apply `fleets/qa.yml`; the older-version case stays skipped until Fleet's hourly cron caches a second build |
| **Online hosts**: the device lab's **pool** VMs, listed in [`lab-hosts.json`](lab-hosts.json) (premium: four Ubuntu 24.04, two Windows 11, macOS 15 and 26, on the `VMs` fleet; free: one of each platform, in Unassigned; MDM-enrolled where the platform allows), and ~300 osquery-perf simulations | both | every host-dependent spec; each worker is handed its own VM of a platform | `tests/api/lab-hosts.spec.ts` names a pool VM that is offline, on the wrong fleet or not enrolled; restoring it is the lab owner's. The simulations are [`../tools/perf-hosts/`](../tools/perf-hosts/README.md)' daemons. See CLAUDE.md › *Test hosts* |
| **The `OS matrix` fleet**, declared empty in gitops | premium | no spec yet: it keeps the lab's OS-flavour and special-purpose hosts away from everything on `VMs` | the next apply recreates it; the cleanup returns its hosts to it (`lab-hosts.json` says which). Never upload to it or set anything on it, and never move a host onto or off it by hand or from a spec. See [`../gitops/premium-fleetqa/`](../gitops/premium-fleetqa/README.md) › *The OS matrix fleet* |
| **Admin SSO and end-user auth (EUA)**, configured on the instance | both | the SSO and setup-experience specs | configure on the instance; the suite doesn't provision them |

**Loadtest only — provision the fleet first.** The `loadtest` project
measures real page-load times against a high-scale team that has to
exist before any spec runs. See
[../gitops/loadtest/README.md](../gitops/loadtest/README.md) for the
generate-bundle → `fleetctl gitops` → move-hosts → wait-for-crons flow.
Step 7 of that doc — setting `FLEET_LOADTEST_FLEET_ID` in
`.env.loadtest` — is required; the loadtest fixtures throw at setup if
it's missing.

The same instance also serves `npm run test:loadtest:api`, which times the
API directly (`tests/loadtest/api/`): each request shape is sampled 2–10×
(`API_SAMPLES=N` to override, `API_PRIORITY=P0` for the known-bad subset),
medians go to `.perf-history-api/<timestamp>/summary.md`, and the console
table compares them with the previous runs. Shapes whose data is missing
(no policies in the fleet, no finished batch run) are reported as skipped
rather than timed against an empty response. The `os_versions` requests
without `max_vulnerabilities` can OOM the instance (fleetdm/fleet#54584), so
they only run with `API_HEAVY=1`: last, one at a time, a minute apart. On
Fleet 5, shapes whose 4.x route or parameter was removed send the Fleet 5
request under the same id, or are skipped when Fleet 5 has no equivalent.

---

## Running tests

From `playwright/`:

| Command | What it runs |
|---|---|
| `npm run test:premium` | Premium suite, headless — three invocations in sequence: the main project, the exclusive specs, gitops-mode |
| `npm run test:premium:headed` | Premium suite, browser visible — the same three invocations |
| `npm run test:premium:ui` | Premium main project, Playwright UI |
| `npm run test:premium:exclusive` | Premium's exclusive specs alone (`premium-exclusive`) |
| `npm run test:premium:matrix` | Premium's per-OS smokes alone (`premium-matrix`): one describe per OS version in `lab-hosts.json`; `-- -g "rhel-9 \("` for one |
| `npm run test:premium:encryption` | The disk-encryption tests alone (`premium-encryption`): each moves one lab host onto a throwaway fleet and back; `-- linux-escrow.spec.ts` for one spec |
| `npm run test:free` | Free suite, headless — three invocations in sequence: the main project, the exclusive specs, the per-OS smokes |
| `npm run test:free:headed` | Free suite, browser visible — the same three invocations |
| `npm run test:free:ui` | Free main project, Playwright UI |
| `npm run test:free:exclusive` | Free's exclusive specs alone (`free-exclusive`) |
| `npm run test:gitops-mode` | The gitops-mode specs alone: login, the specs on one worker, teardown |
| `npm run test:gitops-mode:only` / `test:gitops-mode:headed` | The gitops-mode specs with `--no-deps` (headless / browser visible), for local iteration |
| `npm run test:gitops-nightly:premium` / `test:gitops-nightly:free` | The `gitops-nightly` CLI checks — meaningful only right after a min apply |
| `npm run test:loadtest` | Loadtest tests, headless |
| `npm run test:loadtest:headed` | Loadtest tests, browser visible |
| `npm run test:loadtest:ui` | Loadtest tests, Playwright UI |
| `npm run test:loadtest:api` | API timing against the loadtest instance — no browser, one request in flight, every family; `-g <family>` for one |
| `npm run test:gitops-verify:free` | Verify free-fleetqa baseline matches the live free instance |
| `npm run test:gitops-verify:free-min` | Verify free-fleetqa-min variant matches the live free instance |
| `npm run test:gitops-verify:premium` | Verify premium-fleetqa baseline (no-team scope) |
| `npm run test:gitops-verify:premium-workstations` | Verify Workstations team in premium-fleetqa |
| `npm run test:gitops-verify:premium-qa` | Verify the QA fleet (the Fleet-maintained-app shelf) |
| `npm run test:gitops-verify:premium-vms` | Verify the VMs fleet (the real VMs' durable fixtures) |
| `npm run test:gitops-verify:premium-os-matrix` | Verify the OS matrix fleet (declared empty, disk encryption off) |
| `npm run test:gitops-verify:premium-compliance` | Verify the Compliance fleet in premium-fleetqa (every host-affecting control, on a fleet with no hosts) |
| `npm run test:gitops-verify:premium-min` | Verify premium-fleetqa-min (no-team scope) |
| `npm run test:gitops-verify:premium-min-workstations` | Verify Workstations team in premium-fleetqa-min |
| `npm run test:gitops-verify:premium-min-compliance` | Verify the Compliance fleet in premium-fleetqa-min |
| `npm run test:all` | Premium, then free if premium passed (`&&`) |
| `npm run lint` | Lint specs + page objects + helpers |
| `npm run lint:fix` | Lint and auto-fix what can be fixed |
| `npm run lint:prune` | After fixing a recorded violation: shrink `eslint-suppressions.json` to match |
| `npm run lint:rules` | Test the suite's own lint rules (`eslint-rules/tests.js`) |
| `npm run lint:lab` | Check `lab-hosts.json`, the device lab's manifest and its only copy: every entry placeable, and each host's `fleet` the one its role puts it on |
| `npm run lint:contract` | Count the places each rule still finds in the code, per rule |
| `npm run typecheck` | Run `tsc --noEmit` on the whole project |
| `npm run check` | Typecheck, the rule tests, the claims and lab-manifest checks **and** lint — run this before opening a PR |

---

## Before opening a PR

```bash
npm run check
```

Combines `tsc --noEmit` and `eslint .`. ESLint enforces Playwright best
practices via `eslint-plugin-playwright`: no `waitForTimeout`, no
`ElementHandle`, no focused tests, web-first assertions preferred.
Floating-promise detection is on via `@typescript-eslint`, so missing
`await`s on `expect()` or locator actions fail the lint check.

Lint prints nothing or it fails: no rule is a warning. The suite's own
conventions are rules too, in `eslint-rules/` (`suite/*`): a class selector or
a `page.getBy*()` locator in a spec, `Date.now()` in a per-run name,
`assertActivity` without a baseline, a helper that drops a non-OK response,
and a skip that doesn't say where it is tracked. The places that predate a
rule are recorded per file in `eslint-suppressions.json` and stay quiet; a new
one fails, and `npm run lint:prune` shrinks the record when an old one is
fixed. `CLAUDE.md` → *Pre-PR check* says what to write instead of each.

---

## Structure

```
playwright/
├── tests/                        # Specs — see tests/README.md for the full layout
│   ├── e2e/                      # Browser specs
│   │   ├── shared/               # Tier-agnostic (both projects), plus exclusive/
│   │   ├── premium/              # Premium-only, plus exclusive/, gitops-mode/, matrix/ (the per-OS smokes) and encryption/
│   │   └── free/                 # Free-only — paywalls + free-tier variants of the premium specs, plus matrix/ (free's per-OS smokes)
│   ├── api/                      # Pure-API specs (no browser): root contracts, premium/, free/, role-access/, gitops-verify/
│   ├── cli/                      # fleetctl specs: shared/, premium/, free/, plus nightly/ (gitops-nightly project only)
│   └── loadtest/                 # Page-load timing (loadtest project only)
│       └── api/                  # API timing (loadtest-api project only)
├── pages/                        # Page Object Model — see pages/README.md
│   ├── components/               # Reused widgets (DataTable, Navbar, TeamDropdown, etc.)
│   ├── DashboardPage.ts          # Root — the one page with no feature folder
│   └── <area>/<PageName>.ts      # account, auth, controls, hosts, labels, packs,
│                                 #   policies, reports, settings, software
├── fixtures.ts                   # Page-object fixtures, worker fixtures, auto pageHealth (see below)
├── setup/
│   ├── premium.setup.ts          # Logs into premium instance
│   ├── free.setup.ts             # Logs into free instance
│   ├── loadtest.setup.ts         # Logs into loadtest instance
│   ├── gitops-mode.teardown.ts   # Turns gitops mode off and restores the pinned exceptions after the gitops-mode project
│   └── cleanup.steps.ts          # Wipes test state (Unassigned, Workstations, pw-* leftovers) and rests the VMs; runs pre-test (cleanup-setup) and post-test (cleanup-teardown)
├── helpers/                      # Non-UI utilities — see helpers/README.md
│   ├── api/                      # Per-area Fleet API helpers + cleanup helpers
│   ├── activity-copy.ts          # Expected activity-feed strings, shared by specs and the copy contract
│   ├── auth.ts                   # loginAsAdmin (setup-time), withCleanContext, withStaticUser
│   ├── console.ts                # monitorConsoleErrors, monitorPageErrors, monitorNetworkFailures — auto-wired via the pageHealth fixture
│   ├── csv.ts                    # Reads the CSV Fleet's frontend exports
│   ├── deb.ts                    # Builds Debian packages in memory for per-run installs
│   ├── fleetctl.ts               # Runs the fleetctl binary against the suite's instance
│   ├── gitops-yaml.ts            # Loads + flattens gitops YAML refs for gitops-verify and gitops-nightly specs
│   ├── perf.ts                   # measureNav, measureSearch
│   ├── perf-api.ts               # API timing engine for the loadtest-api project
│   ├── perf-teardown.ts          # Summary table + historical comparison
│   ├── profiles.ts               # Inert configuration profiles generated at run time
│   ├── team-scope.ts             # fleetIdFor(scope, workstationsFleetId) → the fleet_id URL value
│   ├── vm-fixtures.ts            # The VMs fleet's durable install/uninstall software
│   └── vuln.ts                   # Vulnerability column assertions
├── test-data/                    # Static fixtures (.pkg/.msi/.deb/.sh) by platform
├── docs/
│   ├── ci-pipeline.md            # Why the CI flow is shaped as it is, and what bounds a run
│   ├── architecture-audit.md     # What has to change for the suite to grow fivefold, and the working list
│   ├── blocked-by-product-bugs.md  # Skips caused by confirmed Fleet defects, with unblock conditions
│   ├── long-term-goals.md        # Coverage that waits on infrastructure the instances lack
│   ├── test-plans/               # Per-feature E2E coverage plans
│   ├── gitops-coverage/          # The plan for the nightly's gitops coverage
│   ├── loadtest-runs/            # Dated load-test write-ups
│   ├── test-audit/               # Per-test breakdown from the manual audit (frozen 2026-11-13)
│   ├── run-reviews/              # Per-run triage write-ups (gitignored — local only)
│   └── upgrade-preflight/        # Pre-upgrade impact reports (gitignored — local only)
├── eslint-rules/                 # The suite's own lint rules (suite/*), their tests and the per-rule count
├── eslint.config.js              # Lint config
├── eslint-suppressions.json      # Per file and rule, the violations that predate a rule; it only shrinks
├── playwright.config.ts
├── tsconfig.json
├── TODO.md                       # Skips, env gates, config workarounds
├── CLAUDE.md                     # Suite conventions for AI-assisted work
├── .env.premium                  # premium credentials (gitignored)
├── .env.free                     # free credentials (gitignored)
├── .env.loadtest                 # loadtest credentials (gitignored)
├── .env.*.example                # Templates
├── .auth/                        # Stored login state per suite (gitignored)
├── .perf-history/                # Page-load timing run history (gitignored)
└── .perf-history-api/            # API timing run history (gitignored)
```

### Fixtures

`fixtures.ts` provides three kinds of fixture, all reached by importing `test` from
`@fixtures`:

- **Page objects** — one per screen (`softwareTitles`, `hostDetails`, `policiesList`, …).
  Destructure what you need; TypeScript lists what's available.
- **Worker fixtures**, resolved once per worker via the Fleet API so specs don't
  re-look-up shared state: `workstationsFleetId`, `qaFleetId`, `vmsFleetId` (fleet ids),
  `liveMacosHost` (the worker's online real macOS VM: one of the lab's pool Macs, the same one `requireRealHost` hands the worker's tests), plus `loadtestFleetId` /
  `firstHostId` for the loadtest project.
- **`pageHealth`** — auto-applied to every test. Monitors uncaught page exceptions, console
  errors and 5xx responses, and asserts at teardown. Opt out with `pageHealth.disable()` in specs that intentionally
  trigger errors.

---

## How the projects differ

| | premium | free | loadtest | gitops-verify |
|---|---|---|---|---|
| Target | Premium Fleet instance | Free Fleet instance | High-scale instance | Premium **or** free, selected via `SUITE` |
| Picks up | `tests/e2e/{shared,premium}/**`, `tests/cli/{shared,premium}/**`, `tests/api/**` (minus `free/` + `gitops-verify/`) | `tests/e2e/{shared,free}/**`, `tests/cli/{shared,free}/**`, `tests/api/**` (minus `premium/` + `gitops-verify/`) | `tests/loadtest/**` only | `tests/api/gitops-verify/**` only |
| Skips | `**/free/**`, `**/loadtest/**`, `**/gitops-verify/**`, `**/cli/nightly/**`, `**/gitops-mode/**`, `**/exclusive/**`, `**/matrix/**` | `**/premium/**`, `**/loadtest/**`, `**/gitops-verify/**`, `**/cli/nightly/**`, `**/exclusive/**` | n/a — own `testDir` | n/a — own `testDir` |
| Retries on failure | 2 in CI, 0 locally | 2 in CI, 0 locally | No — a slow run is a slow run | No — drift should fail loudly |
| Timeouts | 60s test / 10s expect | 60s test / 10s expect | 60s test / 30s expect | 60s test / 10s expect (inherits top-level) |
| Auth state | `.auth/premium-admin.json` | `.auth/free-admin.json` | `.auth/loadtest-admin.json` | None (bearer token via `FLEET_API_TOKEN`) |
| Env file | `.env.premium` | `.env.free` | `.env.loadtest` | `.env.<SUITE>` |

The 60s test timeout and 10s expect timeout are both workarounds for a shared-QA-instance
render-latency issue, not intended defaults: neither instance's Cloudflare edge caches Fleet's 4.7 MB
bundle, so every cold browser context pulls it from origin. They revert once a repeat request for
the bundle answers `cf-cache-status: HIT` — see [TODO.md](TODO.md#config-workarounds).

Worker counts are per tier in CI, and 4 by default locally; the current numbers and why they are what they are
live in [CLAUDE.md's facts table](CLAUDE.md#ci-and-the-shared-instances--current-facts) and
[docs/ci-pipeline.md](docs/ci-pipeline.md). Override either with `WORKERS=N` or `--workers=N`.

Six more projects run **alone, in their own invocation after the main project**: `premium-exclusive` and
`free-exclusive` (specs that turn a global switch off), `gitops-mode` (specs that turn gitops mode on),
`premium-matrix` and `free-matrix` (the same few smokes on every OS version the device lab holds, each tier's,
`tests/e2e/{premium,free}/matrix/`)
and `premium-encryption` (disk encryption on the lab's encrypted hosts, each moved onto a throwaway fleet for
its test, `tests/e2e/premium/encryption/`).
Each depends only on the tier's login setup, and the config refuses to name one beside another browser
project — [docs/ci-pipeline.md](docs/ci-pipeline.md) has the reasoning.

`gitops-nightly` runs `tests/cli/nightly/` alone (its own `testDir`, which premium and free ignore), with a 180 s test timeout and no retries: `fleetctl` checks that only hold right after the nightly's min gitops apply.

`loadtest-api` has no browser either: it has its own `testDir` (`tests/loadtest/api/`, which the `loadtest` project ignores), one worker, no test timeout (the per-request cap is `API_REQUEST_TIMEOUT_MS`, 90 s), and authenticates with the bearer token from `.env.loadtest`.

Project scope is decided by folder — no tags. The `testIgnore` matrix in `playwright.config.ts` is the source of truth.

`SUITE` decides which `.env.<suite>` is loaded, and the config **refuses to start** rather
than guess: `--project=premium|free|loadtest` implies its suite, but the tier-ambiguous
projects (`cleanup-setup`, `cleanup-teardown`, `gitops-verify`, `gitops-nightly`) need `SUITE=` set
explicitly. The npm scripts already do this.

---

## Adding tests

**Tier-agnostic** (no team/scope concept — auth, packs, settings, labels): add a spec under `tests/e2e/shared/<area>/` (or root of `tests/api/`). Both projects pick it up via folder structure.

**Premium-only:** add a spec under `tests/e2e/premium/<area>/`. Loop over `['Unassigned', 'Workstations']` (or `['All fleets', 'Workstations']` for reports/policies), calling `<page>.teamDropdown.select(scope)` after navigation. Use the `workstationsFleetId` worker fixture if the page needs a direct `goto({ fleetId })` for the Workstations variant.

**Free-tier counterpart:** mirror the premium spec under `tests/e2e/free/<area>/`. Drop the dropdown selection (free has no dropdown).

**Free-only:** add the spec under `tests/e2e/free/` (or `tests/api/free/`). Use this for paywall presence assertions and free-tier API contracts that have no premium analogue.

**Performance:** add a spec under `tests/loadtest/`, using `measureNav` from `helpers/perf.ts`.

**GitOps verify:** add a spec under `tests/api/gitops-verify/`. Import `gitopsConfig` (and `resolveTeamId` if team-scoped) from `./_config` to read the loaded gitops target, then assert via the `request` fixture that the live instance matches.

**Role access:** add a spec under `tests/api/role-access/{free,premium}/`. These probe endpoints as a pre-provisioned static user rather than creating one — pull the user and its bearer headers from `@helpers/api/static-users`, and assert with `expectAllow` / `expectDeny` from `@helpers/api/role-access`.

**E2E flows** follow the navigation rule in `CLAUDE.md`: one test per area enters through the dashboard and clicks through navbar / tabs / subnav to the feature, and every other test goes straight to its page with the page object's `goto()`.

**Skipping something?** Every skip needs an inline reason. Where it gets recorded depends
on why: an env gate or a deliberately deferred test goes in [TODO.md](TODO.md); a flow
blocked by a confirmed Fleet defect goes in
[docs/blocked-by-product-bugs.md](docs/blocked-by-product-bugs.md) with a filed issue and
an unblock condition. Data-availability guards (`test.skip(!host, 'no macOS host')`) need
neither — they're preconditions, not debt.

---

## Performance summary

At the end of every loadtest run a timing table is printed comparing the
current run against up to 3 previous runs:

```
───────────────────────────────────────────────────────────────────────
 Performance Summary
───────────────────────────────────────────────────────────────────────
 Section    Page              Current       prev-1      prev-2      prev-3
───────────────────────────────────────────────────────────────────────
 Dashboard  Hosts enrolled    1.539s        1.655s      1.602s      1.580s
            Software block    0.873s        0.881s      0.884s      0.880s
            Activity block    1.400s        0.367s      0.370s      0.365s
 Hosts      Hosts list        1.436s        1.420s      1.415s      1.430s
            ...
───────────────────────────────────────────────────────────────────────
 3 previous run(s) | green = current faster | yellow = current slower
```

- Previous times in **green** where the current run is faster
- Previous times in **yellow** where the current run is slower
- Previous times in **gray** when the difference is negligible (<200ms)
- Current times in **yellow** when over 5s, **red** when over 15s

Run history is stored in `.perf-history/` (max 10 runs, oldest pruned automatically).

---

## CI

Browser specs run via per-tier workflows
(`.github/workflows/playwright-free.yml`,
`.github/workflows/playwright-premium.yml`) — run nightly by `QA — Nightly`
(`qa-nightly.yml`) after each tier's gitops chain, and runnable on demand via `workflow_dispatch`. Each
job runs the main project, then the exclusive specs and (premium) gitops-mode or (free) the per-OS smokes as
separate steps, and merges the reports. Premium's per-OS smokes are a workflow of their own
(`.github/workflows/playwright-os-smokes.yml`), which the nightly runs after premium's suite and
`gh workflow run "Playwright — OS smokes"` runs alone; so are the disk-encryption tests
(`.github/workflows/playwright-encryption.yml`), which the nightly runs after the smokes and
`gh workflow run "Playwright — Disk encryption"` runs alone. To run a branch the way the nightly does — its gitops chain first, then the suite, on both
tiers — use `qa-branch-run.yml`: `gh workflow run "QA — Branch run" -f branch=<branch>`, with
`-f workers=N` for a trial of premium's worker count (free keeps its own), `-f os-smokes=true` to include
premium's per-OS smokes and `-f encryption=true` the disk-encryption tests (a branch run leaves both out otherwise), and
`--ref <branch>` as well when the branch changes a workflow file.

Why the flow is shaped this way — the constraints, what bounds a run, how to change it safely — is in
[docs/ci-pipeline.md](docs/ci-pipeline.md).

`playwright-check.yml` is the per-PR gate: it runs `npm run check` (tsc + eslint) on every PR, with
no path filter, because `check` is a required status check and one that never reports leaves a PR
unmergeable. It also runs on push to `main`. The tier suites themselves are nightly only — a PR never
runs live specs. The same job checks that no workflow uploads a report unencrypted
(`.github/scripts/check-artifacts.sh`).

**Reports are uploaded encrypted.** A report holds live credentials (typed passwords in its step titles,
the API token in traces), and a public repository's artifacts can be downloaded by anyone signed in to
GitHub. Each artifact is one `<name>.tar.gz.enc`. To open a run's reports, with the report key from
1Password saved at `~/.config/qa-automation/report-private-key.pem` (or `QA_REPORT_KEY` pointing at it):

```bash
# from the repo root: downloads every report of the run and decrypts each in place
bash .claude/skills/playwright-run-reviewer/scripts/fetch_ci_run.sh <run-url> "" ~/Downloads/run-<id>
cd playwright && npx playwright show-report ~/Downloads/run-<id>/playwright-report-premium
```

`gitops-verify` runs as part of the nightly gitops orchestrators
(`nightly-qa-gitops-{free,premium}.yml`), called between each gitops
apply step. See the repo-root [README.md](../README.md#ci) for the full
workflow map.

Loadtest is **local-only** — the high-scale instance has per-run
credentials, so there's no CI workflow for it.

Required secrets for the Playwright workflows (instance URL and token, admin login, SSO login, and
the test-user password, static-user password and static-user tokens) are listed in the repo-root
[README](../README.md#required-secrets).

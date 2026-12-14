# Flows blocked by Fleet product bugs

Tests (or sub-flows) that are `skip`ped **not** because the test is wrong, but
because a confirmed Fleet product bug makes the flow un-passable. Each row links
the filed Fleet issue so we can unblock the moment it's fixed.

**Rules of the road**
- Only list skips caused by a *product* defect with a filed issue. Flaky tests,
  test bugs, and intentional/perma-skips (e.g. tracked in `TODO.md`) don't belong here.
- Every entry must have a Fleet issue link and a concrete **unblock condition** —
  what has to be true to delete the skip.
- The skip in the spec must carry a matching `TODO(fleetdm/fleet#NNNNN)` comment
  pointing back here, so the two never drift.
- Search Fleet's issues before filing: a bug that looks new is often already filed.
- The skipped test asserts the *intended* behaviour, so the fix is all it takes to
  un-skip it. Run it un-skipped once before skipping, and see it fail for the filed
  reason.
- When the issue closes: re-run the flow against a build with the fix, and if it
  passes, remove the skip and move the row to **Resolved** (keep the history).
- This file is the durable record. The per-run triage write-ups it came from live
  in `docs/run-reviews/`, which is **gitignored** — so every root cause worth
  keeping has to be written out here, not left behind as a link.

## Active

| Flow / test | Spec | Scope | Fleet issue | Discovered | Unblock condition |
|---|---|---|---|---|---|
| "Vulnerability exposure draws the fleet's daily points as a line"; "each fleet switch empties its own chart dataset, and re-enabling restores both" | [fleet-scoped-cards.spec.ts](../tests/e2e/premium/dashboard/fleet-scoped-cards.spec.ts), [historical-data-collection.spec.ts](../tests/e2e/premium/dashboard/historical-data-collection.spec.ts) | premium: the VMs fleet and a throwaway fleet (every scope fails, All fleets too; free answers the chart with 402) | [fleetdm/fleet#61708](https://github.com/fleetdm/fleet/issues/61708) | 2026-12-11, Fleet `main` 040c11db1c (nightly 48859417424), still on 8bc49932b1 (12-13); both passed on 0b3f933e26 (12-10). `GET /charts/cve` answers `422 Validation Failed` / `The request could not be processed.` (Fleet's redaction of a MySQL error) in ~90 ms for every scope, with or without a CVSS range and at either resolution; the card reads "Something's gone wrong." New in that range: 400c834d26 and b61cb65173 (#60157 work) | `/charts/cve?days=30&resolution=24&tz_offset=0` answers 200 for All fleets and a fleet — then un-skip both and run them |


## Worked around in the suite

Not skips either. Where a product bug makes only *part* of the data un-navigable,
the test can steer around it and keep covering the flow. Same rules as above: a
filed issue, a `TODO(fleetdm/fleet#NNNNN)` at the workaround, and a concrete
unblock condition. Listed here so the workaround is found when the bug closes —
an un-skipped test hides its concession far better than a skipped one.

| Flow / test | Workaround | Scope | Fleet issue | Discovered | Unblock condition |
|---|---|---|---|---|---|
| arriving on the vulnerable software inventory from the dashboard — the command palette's "Vulnerable software" ([search-and-navigate.spec.ts](../tests/e2e/shared/command-palette/search-and-navigate.spec.ts)) and the dashboard card's "View all software" ([vulnerable-software.spec.ts](../tests/e2e/shared/dashboard/vulnerable-software.spec.ts), [fleet-scoped-cards.spec.ts](../tests/e2e/premium/dashboard/fleet-scoped-cards.spec.ts)) | the destination's list is waited for by its `/software/titles` response (up to 60 s) before the page is checked, not by the suite's 10 s: `SoftwareTitlesPage.vulnerableListRequestedBy` | both tiers run them; premium's All fleets is what needs it | [fleetdm/fleet#58928](https://github.com/fleetdm/fleet/issues/58928) | 2026-12-07 (5.0.0 RC, `150066a959`), fitting the suite to the redesigned dashboard: leaving the dashboard inside the app doesn't stop its two exposure-chart requests (3.3 s, then 11 s with the `cvss_min: 8` default premium's gitops config declares), and beside them the list takes 5 s instead of 2.3, and 20 to 25 s with four workers on the dashboard | the list answers in under 10 s with four workers leaving the dashboard — then drop the response wait from `vulnerableListRequestedBy` |
| a self-service Fleet-maintained app reinstalled from My device at a pinned build, then updated from the Updates card — [update-on-host.spec.ts:285](../tests/e2e/premium/software/update-on-host.spec.ts#L285) | Claude's Self-service is set on each cached build while that build is the active one (once unpinned, again once pinned), and the cleanup clears both the same way, since a pin makes another build's installer row active with its own flag | premium, VMs fleet, a pool Mac | [fleetdm/fleet#59238](https://github.com/fleetdm/fleet/issues/59238) | 2026-11-19 (Fleet `main`, `b017410`; in every release since pinning shipped in 4.89.0): the pinned Claude was missing from My device's Self service | a pin keeps the title's Self-service — then set it once, before the pin, and clear it once |
| fleetd's downgrade, from edge to the release before it and back — [os-smokes.spec.ts:663](../tests/e2e/premium/matrix/os-smokes.spec.ts#L663) | the test leaves `prem-win11-02` out of the Windows 11 pool it draws from (`FLEETD_NOT_UPDATING`), so the other Windows 11 pool VM runs it whichever worker takes it | premium, the `windows-11` pool smoke | [fleetdm/fleet#59221](https://github.com/fleetdm/fleet/issues/59221) | 2026-11-19, moving the lab to fleetd's edge channel: the VM's `updates-metadata.json` holds timestamp v1717 with snapshot and targets v1617, every update fails with `tuf: unexpected file size`, and it stays on 1.63.0 | #59221 fixed, or the host on edge's build for a few nights (Fleet's next update publish should bring it there): then empty `FLEETD_NOT_UPDATING` and remove this row |
| *Create key* on a Linux desktop with no dialog tool — [linux-prompt.spec.ts:79](../tests/e2e/premium/encryption/linux-prompt.spec.ts#L79) (Fedora 45, and Omarchy from fleetd 1.64.0) | the test expects the bug: the host reads "Failed" with "No supported dialog tool found", and the move back clears it. The lab keeps zenity and kdialog off both hosts so that they reproduce it | premium, `prem-fedora45-luks` and `prem-omarchy-01` on a throwaway fleet with Linux escrow on | [fleetdm/fleet#58776](https://github.com/fleetdm/fleet/issues/58776) | 2026-11-16, building step E (seen on Fedora; Omarchy is refused before that on fleetd 1.63.0) | the fix ships in fleetd and the Fedora case fails: then expect what the fix does instead |
| a custom `.rpm` installs and uninstalls on openSUSE — [os-smokes.spec.ts](../tests/e2e/premium/matrix/os-smokes.spec.ts) (`opensuse-leap-16.1`) | the package is uploaded with `zypper` install and uninstall scripts of the smoke's own (`perRunPackage`), not with Fleet's defaults, which call `dnf` and fail there with `dnf: command not found` | premium, OS matrix (`prem-opensuse16-01`) | [fleetdm/fleet#58784](https://github.com/fleetdm/fleet/issues/58784) | 2026-11-15 (v4.95.0-rc) | an `.rpm` uploaded with no scripts installs and uninstalls on the openSUSE host — then drop the `zypper` scripts, so the smoke runs Fleet's own there as on the other rpm hosts |
| editing a script mid-run cancels the runs not yet reported — [batch-schedule-cancel.spec.ts](../tests/e2e/shared/controls/scripts/batch-schedule-cancel.spec.ts) | the Canceled tab is compared with the API's cancelled hosts read at the same moment, retried until they agree, not with the set read right after the edit | both tiers; Unassigned | [fleetdm/fleet#54734](https://github.com/fleetdm/fleet/issues/54734) | 2026-10-03 (v4.93.0-rc) | a run cancelled while a host is running it stays under Canceled when the host reports (its result isn't counted) — then compare the tab with the hosts cancelled at the edit. Fixed by fleetdm/fleet#58725 (merged to Fleet's `main` 2026-11-13), which is in the instances' build (`main`, `d0811999ee`, checked 2026-12-09): ready to re-run without the workaround |
| same test — its hosts | the batch runs only on hosts with nothing queued: darwin simulations outside the built-in macOS label, whose members `batch-run`'s scale test batches | both tiers; Unassigned | [fleetdm/fleet#54732](https://github.com/fleetdm/fleet/issues/54732) | 2026-10-03 (v4.93.0-rc) | an edit cancels a *queued* run properly (the host leaves Pending, the batch finishes) — then any claimed hosts will do |
| a saved report or policy with a syntax error reopens showing the error — [premium](../tests/e2e/premium/policies/sql-validation.spec.ts) and [free](../tests/e2e/free/policies/sql-validation.spec.ts) `sql-validation.spec.ts`, [premium](../tests/e2e/premium/reports/reports.spec.ts) and [free](../tests/e2e/free/reports/reports.spec.ts) `reports.spec.ts` | the reopened form's SQL editor is focused and left (`blurSql`) before the error is checked: Fleet 5 validates on blur, on submit and 3 s after typing, not on load (from fleetdm/fleet#57312, for fleetdm/fleet#57393) | both tiers | [fleetdm/fleet#59085](https://github.com/fleetdm/fleet/issues/59085) | 2026-11-17 (Fleet `main`, `5fc4ce1995`; 4.95 showed it on load) | a reopened query shows its error with no blur — then drop the `blurSql` calls |
| a custom `.msi` installs and uninstalls on each Windows matrix host in turn — [os-smokes.spec.ts:306](../tests/e2e/premium/matrix/os-smokes.spec.ts#L306) (`addPerRunPackage`) | before its upload, each Windows matrix host deletes the shared `.msi` if a copy is still on OS matrix, so an undo Fleet refused costs only the test it belongs to (which then passes on its retry and reads as flaky) | premium, OS matrix (`prem-win10-01`, `prem-ws2022-01`, `prem-ws2025-01`) | [fleetdm/fleet#60117](https://github.com/fleetdm/fleet/issues/60117) | 2026-11-28, nightly 46141331149 (`5.0.0-rc.2611261116`, `a31431fde7`): windows-10's undo got 422 "The request could not be processed.", a deadlock, and the copy it left failed the next two hosts' uploads with 409 | the delete no longer deadlocks (the issue's datastore test gives 0 failures in 3 × 150 on the fixed build) — then remove the TODO and this row. Keep the clear: any undo Fleet refuses would otherwise fail every Windows host after it |

## Ignored console errors

Not skips. When a product bug is *cosmetic* and the flow under test still passes,
the cheaper concession is to allow that one console error rather than skip the
test — the flow keeps its coverage and only the console assertion is relaxed.
Entries live in `DEFAULT_IGNORED_CONSOLE_ERRORS` in
[helpers/console.ts](../helpers/console.ts) and follow the same rules as above:
a filed issue, a `TODO(fleetdm/fleet#NNNNN)` at the entry, and a concrete
unblock condition. An uncaught page exception is ignored the same way, in
`DEFAULT_IGNORED_PAGE_ERRORS` in the same file.

| Ignored substring | Affected flows | Scope | Fleet issue | Discovered | Unblock condition |
|---|---|---|---|---|---|
| _none at the moment_ | | | | | |

### Notes

**#49913 — CVE detail 404 for matched-but-unenriched CVEs.** Fleet matches a CVE
to host software (`software_cve`) and links it from the software-version page,
but the CVE detail endpoint inner-joins `cve_meta` and 404s
(*"This is not a known CVE. None of Fleet's vulnerability sources are aware of
this CVE."*) while the rest of the product treats that table as optional. The UI
renders the 404 as *"Vulnerability not detected — No hosts are affected by
CVE-…"*, so a drill-in that Fleet itself offered dead-ends on an empty state.
First surfaced in premium run
[29901965767](https://github.com/AndreyKizimenko/qa-automation-poc/actions/runs/29901965767)
on the deb host's `accountsservice` package (CVE-2026-61897/61898), then from the
software-titles direction in
[30368075570](https://github.com/AndreyKizimenko/qa-automation-poc/actions/runs/30368075570).

*Re-verified 2026-09-02 on v4.92.0-rc — bug unfixed, trigger absent.* The premium
detail query is byte-identical in 4.92 (`FROM cve_meta cm JOIN (…)`, still an
inner join). NVD had caught up for `CVE-2026-61897/61898` (both **200**,
`cvss_score 7.8`, `published 2026-08-20`), so the deb variants would have passed.
The skips stayed, on the reasoning that the trigger would return on someone's
unlucky day.

*It returned, on a platform nobody had skipped.* The free nightly failed this
flow **two nights running** — run
[35591082037](https://github.com/AndreyKizimenko/qa-automation-poc/actions/runs/35591082037)
(2026-09-21) on `CVE-2026-85893` and run
[35714274093](https://github.com/AndreyKizimenko/qa-automation-poc/actions/runs/35714274093)
(2026-09-22) on `CVE-2026-88097`, both via **Microsoft Edge 104.0.1293.47**
(`programs`, version id 1635 on free), both deterministic across all three
attempts. That is the escape the note above had predicted for macOS/Windows.

**The mechanism is a race with NVD enrichment, not a property of any platform.**
CVE-2026-88097 was matched onto that version at 08:31 UTC and the run started at
10:07 UTC; `GET /vulnerabilities/CVE-2026-88097` 404s. The *previous* night's
offender, CVE-2026-85893, returns **200** with `hosts_count: 166` a day later —
it healed once metadata landed. So any freshly-matched CVE 404s for a window of
hours, and the version-detail table sorts newest-CVE-first, which put the
un-renderable row at the top exactly where the test clicked. Worth noting for the
issue: for these very fresh matches `GET /vulnerabilities?query=<cve>` returns
**zero** results too, so `software/versions/:id` is ahead of both `cve_meta` *and*
`vulnerability_host_counts` — a step beyond the "list shows it, detail 404s"
shape originally filed.

**Concession changed from skip to workaround (2026-09-22).** Because the trigger
is the *newest* CVE rather than any platform, skipping per-OS was the wrong
instrument — it kept two deb tests dark while leaving four others exposed to the
same bug, and free's deb variant was never skipped at all. The six drill-in
variants now resolve which CVE to click through
[`findRenderableCve`](../helpers/api/software.ts), which probes the rendered CVEs
in page order and returns the first whose detail endpoint answers; the flow skips
only in the genuine dead end where *every* CVE on the version 404s. The two
`osKey === 'deb'` skips are gone.

**Probed in the page's scope (2026-09-29).** The CVE page asks
`GET /vulnerabilities/<cve>?fleet_id=<scope>`, and Fleet answers 204 — the same empty
state, and not this bug — when no host in that fleet is affected. A fleet-scoped title
page can still list a version whose hosts only passed through the fleet (simulations
a label-targeting spec borrowed onto VMs; Fleet refreshes the per-fleet software list
hourly). The probe now passes the page's `fleet_id` and accepts only a 200, and the
host flows follow the host's own version. Not a Fleet bug: two aggregates refreshing
on their own schedules.

Verified 2026-09-22 against both live instances: free's whole
`software/vulnerabilities` spec passes 11/11 with CVE-2026-88097 still 404ing (so
the probe is doing real work), and the two premium deb variants pass unskipped.
Note the premium deb pass is joint evidence — `accountsservice`'s CVEs are
enriched again today, so that pair would pass either way; the free Windows case is
the one that proves the workaround.

*Resolved in 4.94 (2026-10-15, v4.94.0-rc `29ffbd6f1a`).* fleetdm/fleet#49913's fix (#54159, `e5a4a9148a`)
LEFT JOINs `cve_meta` and counts a CVE in `software_cve` as known, so a matched CVE NVD hasn't
published renders. `CVE-2026-95622` (no NVD metadata) answers **200** with 198 hosts on premium and 199 on
free, and its page shows the affected hosts and vulnerable software. Andrey verified it on the issue. The lag
recorded above remains: a CVE matched before `vulnerability_host_counts` refreshes has no count row, and the
endpoint answers **204**, which the page renders as the same "Vulnerability not detected". That is two
aggregates refreshing on their own schedules, the same call as the fleet-scope 204 above, so it isn't filed.
`findRenderableCve` stays as the way these flows pick a CVE, with no issue behind it.

**#50059 — `vulnerable=true` is not fleet-scoped.** The software-titles filter
joins `software` → `software_cve` on `s.title_id = st.id` with no team predicate,
while the per-version payload resolves CVEs through scope-gated
`software_host_counts`. A title whose only vulnerable version sits on a host in
another fleet is therefore listed under the Vulnerable filter but renders `---`
in the Vulnerabilities column. On the premium QA instance `fuse3` does this: its
vulnerable `3.18.2-1` lives on one host in fleet `VMs`, while Unassigned carries
only non-vulnerable versions. Free is unaffected (single scope), so the free
counterpart of the assertion still runs. Surfaced in premium run
[30368075570](https://github.com/AndreyKizimenko/qa-automation-poc/actions/runs/30368075570).

*Re-verified 2026-09-02 on v4.92.0-rc — still reproduces.* `GET
/software/titles?vulnerable=true&fleet_id=0` returns `fuse3` (deb_packages) with
versions `3.10.5-1build1` / `3.10.5-1build1.1` and no CVEs on either — 1 of 200
titles in that scope shows the symptom. Skip stays as-is.

*Re-verified 2026-11-15 on v4.95.0-rc (`d6df44a`) — still reproduces, on two titles.* The same request
lists `fuse3` with no CVEs on its two Unassigned versions, and now `Windows Defender` (`programs`) as well:
its vulnerable versions are on one host each in other fleets, and Unassigned has only `4.18.25030.2`. The
issue is open, on the 5.0.0 milestone. Skip stays as-is.

*Resolved on Fleet `main` (2026-12-09, `d0811999ee`) by #59319 (`1264ed2a57`).* The same request lists 279
titles on Unassigned, every one with CVEs on a version there, and the test runs again.

## Resolved

| Flow / test | Concession | Fleet issue | Discovered | Resolved |
|---|---|---|---|---|
| Every vulnerable-filtered software title reports vulnerability data — [premium vulnerabilities.spec.ts](../tests/e2e/premium/software/vulnerabilities.spec.ts) | skipped | [fleetdm/fleet#50059](https://github.com/fleetdm/fleet/issues/50059) | 2026-07-28 (v4.90.0-rc) | 2026-12-09, Fleet `main` (`d0811999ee`): `vulnerable=true` is fleet-scoped (#59319). Un-skipped; the notes above have the check |
| A fleet admin is offered **Send webhook** for an inherited (All fleets) policy — [policy-automations.spec.ts](../tests/e2e/premium/policies/policy-automations.spec.ts) | skipped | [fleetdm/fleet#54623](https://github.com/fleetdm/fleet/issues/54623) | 2026-10-02, planning the role matrices | 2026-12-09, Fleet `main` (`d0811999ee`): the option is disabled for a fleet admin on an inherited policy, with "Only admins can…" (#60900). Un-skipped, and the test now reads that reason too |
| A global technician is offered **create a report** from a host's *Select a report* modal — [host-actions-role-access.spec.ts](../tests/e2e/premium/hosts/host-actions-role-access.spec.ts) | skipped | [fleetdm/fleet#54622](https://github.com/fleetdm/fleet/issues/54622) | 2026-10-02, planning the role matrices | 2026-12-09, Fleet `main` (`d0811999ee`): the link is withheld from a technician (#60184). The skipped test went; the per-role test asserts the link for every role, the technician included |
| `team-admin`'s Role on My account reads `Admin` — [my-account.spec.ts](../tests/e2e/premium/account/my-account.spec.ts) | the Role check skipped for `team-admin` | [fleetdm/fleet#54620](https://github.com/fleetdm/fleet/issues/54620) | 2026-10-02, planning the My account checks | 2026-12-09, Fleet `main` (`d0811999ee`): an all-admin multi-fleet user reads `Admin` (#59915). The guard went |
| The Save policy modal starts with the platforms the query can run on — [free](../tests/e2e/free/policies/sql-validation.spec.ts) and [premium](../tests/e2e/premium/policies/sql-validation.spec.ts) `sql-validation.spec.ts`; and `PolicyEditPage.saveNew`, which ticked all four platforms when a spec named none | skipped; worked around in `saveNew` | [fleetdm/fleet#58701](https://github.com/fleetdm/fleet/issues/58701) | 2026-11-17 (Fleet `main`, `5fc4ce1995`) | 2026-12-09: fixed by #58886, already in 5.0.0 (`74b18d151f`). Both tests un-skipped, and `saveNew` leaves the modal's platforms alone when none are named |
| a new policy is listed after its create — [free](../tests/e2e/free/policies/policies.spec.ts) and [premium](../tests/e2e/premium/policies/policies.spec.ts) `policies.spec.ts` | after the navbar click, load the list afresh (`policiesList.goto`) before searching for the new row | [fleetdm/fleet#55251](https://github.com/fleetdm/fleet/issues/55251) | 2026-10-09 (v4.93.0-rc) | 2026-11-30 — closed as not planned: reproduces only at automation speed (back on the list within 5 s of its last fetch), All fleets only. The full load stays as test design; the TODO went |
| A Linux disk key escrowed on **Omarchy**, its passphrase prompt answered by script — [linux-escrow.spec.ts](../tests/e2e/premium/encryption/linux-escrow.spec.ts) | skipped | [fleetdm/fleet#55069](https://github.com/fleetdm/fleet/issues/55069) | 2026-11-16, building step E: My device's *Create key* refused below fleetd 1.64.0, and 1.63.0 couldn't open the dialog on Hyprland | 2026-11-19: fixed in fleetd 1.64.0, which premium's lab hosts run from the edge channel. On `prem-omarchy-02` the dialog opened, the helper answered it and Fleet stored the key. The row stays skipped for another reason: the helper never sees fleetd's notice after the escrow (`TODO.md`) |
| a fleet's failing-policies webhook, set from the policies list's Manage automations — [policy-automations.spec.ts](../tests/e2e/premium/policies/policy-automations.spec.ts) | ran on a throwaway fleet, not Workstations, because a fleet's automations save replaced the fleet's whole `webhook_settings` and would have wiped the host-status webhook `team-host-status-webhook.spec.ts` writes there | [fleetdm/fleet#54619](https://github.com/fleetdm/fleet/issues/54619) | 2026-10-02 (v4.93.0-rc; same code in 4.92.2) | 2026-11-15 — fixed by fleetdm/fleet#55275 in v4.95.0-rc (`d6df44a`; the issue stays open until 4.95 ships): a save replaces only the webhooks it carries. The test stays on a throwaway fleet, by choice now (a fleet's settings nothing else writes), and asserts the fix: a host-status webhook turned on beforehand is unchanged after the automations save. Not moved back to Workstations, which would give that fleet's webhooks a second writer. `team-host-status-webhook.spec.ts` snapshots and restores only its own key. The old behaviour wasn't seen failing here, the instances being on the fix already: Fleet's PR has its before and after |
| failed installs on the Ubuntu VM — [inventory-reflects-install.spec.ts](../tests/e2e/premium/software/inventory-reflects-install.spec.ts), [deploy-install-retries.spec.ts](../tests/e2e/premium/exclusive/software/deploy-install-retries.spec.ts) | `inventory-reflects-install` made its install fail with a pre-install query that never passes, so no install script ran and orbit didn't back off; the failing Deploy kept a real script failure and ran in `premium-exclusive` | [fleetdm/fleet#54607](https://github.com/fleetdm/fleet/issues/54607) | 2026-10-01 (orbit 1.61.0; since orbit 1.58.0) | 2026-11-15 — fixed by fleetdm/fleet#56542 in fleetd 1.63.0, which every lab host runs: orbit's config loop has no backoff. On the pool's Ubuntu VMs the three attempts of a failed install script land 37 to 68 s apart (the Deploy spec's on 2026-11-14 and 11-15, and this spec's own), where they were 1 then 2 min. `inventory-reflects-install` fails its install with a package dpkg refuses again (built for the other architecture: "package architecture (arm64) does not match system (amd64)") and passes. The Deploy spec stays in `premium-exclusive` for its other reason: a policy's installs queue at priority 0, below every user-requested one |
| ⌘K › **Manage software automations** opens the Software automations modal — [deep-links.spec.ts](../tests/e2e/shared/command-palette/deep-links.spec.ts) | skipped | [fleetdm/fleet#55672](https://github.com/fleetdm/fleet/issues/55672) | 2026-10-13 (v4.93.0-rc) | 2026-11-03 — fixed by fleetdm/fleet#55741 in v4.95.0-rc (`c11f46f7b3`): the Software page reads `manage_automations` before the inventory table rewrites the query. Un-skipped; it passes 16 of 16 repeats on each tier (it failed 8 of 16 on the 4.94 RC) |
| a variable a script uses can't be deleted — [custom-variables.spec.ts](../tests/e2e/shared/controls/custom-variables.spec.ts) | the refusal asserted by the variable's and the script's names, the fleet part of the message left open | [fleetdm/fleet#54621](https://github.com/fleetdm/fleet/issues/54621) | 2026-10-02 (v4.93.0-rc) | 2026-11-03 — fixed in v4.95.0-rc (`5bbe20585a`): the message says `in the "Unassigned" fleet`, so the spec asserts it whole |
| `worker-json.js`, `worker-xml.js` uncaught page exceptions — a Play Store app's Edit configuration ([library.spec.ts](../tests/e2e/premium/software/library.spec.ts)) and every Add / Edit profile page | ignored by name in `DEFAULT_IGNORED_PAGE_ERRORS` | [fleetdm/fleet#54845](https://github.com/fleetdm/fleet/issues/54845) | 2026-10-05 (v4.93.0-rc) | 2026-11-03 — fixed by fleetdm/fleet#55160 in v4.95.0-rc (`e54a072b62`): `components/Editor` no longer starts Ace's worker. Both entries removed; the profile and library specs pass page health without them |
| gitops-mode fleet-settings action buttons — [02-gated-surfaces.spec.ts](../tests/e2e/premium/gitops-mode/02-gated-surfaces.spec.ts) | each action narrowed to the rendered button with `.filter({ visible: true })` | [fleetdm/fleet#54168](https://github.com/fleetdm/fleet/issues/54168) | 2026-09-27 (v4.93.0-rc) | 2026-10-28 — closed as a duplicate of fleetdm/fleet#48218, fixed in v4.94.0-rc: `ActionButtons` disables a gated action in the "More options" menu too. Both copies still render, so the visibility filter stays to pick the one on screen; only the TODO went |
| a Play Store app's configuration refused for an unknown key — [library.spec.ts](../tests/e2e/premium/software/library.spec.ts) (Android *edit configuration*) | the refusal's reason read off the `PATCH …/app_store_app` response; the toast asserted only as the generic `Couldn't update. Please try again.` | [fleetdm/fleet#55614](https://github.com/fleetdm/fleet/issues/55614) | 2026-10-15 (v4.94.0-rc) | 2026-10-20 — fixed by fleetdm/fleet#55893 in v4.94.0-rc (`47dcf40`), QA-passed on the issue 2026-10-19; the Add and Edit version modals' toast now carries the server's reason, so the spec asserts `Unknown top-level key "pwUnsupportedKey".` there |
| software titles → version → CVE detail, and host → vulnerable software → version → CVE detail (macOS · deb · Windows, both tiers) — [free](../tests/e2e/free/software/vulnerabilities.spec.ts), [premium](../tests/e2e/premium/software/vulnerabilities.spec.ts) | drill into a CVE whose detail endpoint answers (`findRenderableCve`), not the top row | [fleetdm/fleet#49913](https://github.com/fleetdm/fleet/issues/49913) | 2026-07-22 (v4.90.0-rc; latent in GA ≥4.80) | 2026-10-15: fixed by fleetdm/fleet#54159 in v4.94.0-rc (`29ffbd6`) and QA-verified on both tiers (Andrey's comment on the issue). `findRenderableCve` stays: a CVE not yet in Fleet's host counts still renders empty, which is aggregation timing, not a defect (see the note) |
| A global observer+ is offered **Run policy** on an Unassigned policy — [role-access.spec.ts](../tests/e2e/premium/policies/role-access.spec.ts) | skipped | [fleetdm/fleet#54624](https://github.com/fleetdm/fleet/issues/54624) | 2026-10-02 (v4.93.0-rc) | 2026-10-15 — fixed by fleetdm/fleet#54726 in v4.94.0-rc (`29ffbd6f1a`); un-skipped, passes |
| `exceptions.secrets` reaches the fleet-settings entry point — [03-exceptions.spec.ts](../tests/e2e/premium/gitops-mode/03-exceptions.spec.ts) | skipped | [fleetdm/fleet#48218](https://github.com/fleetdm/fleet/issues/48218) | 2026-09-27 (v4.93.0-rc; filed 4.87.0) | 2026-10-15 — fixed by fleetdm/fleet#53588 in v4.94.0-rc (`29ffbd6f1a`); un-skipped, passes |
| `generate-gitops` on Free with Apple MDM configured — [licensing.spec.ts](../tests/cli/free/licensing.spec.ts) (two tests), [generate-gitops.spec.ts](../tests/cli/nightly/generate-gitops.spec.ts) (its Free half) | skipped | [fleetdm/fleet#53965](https://github.com/fleetdm/fleet/issues/53965) | 2026-09-28 (v4.93.0-rc; present since 4.90.0) | 2026-10-15 — the client-side fix (#54302) shipped in `fleetctl` 4.93.0, which CI installs while 4.94.0 is unpublished; both licensing tests pass with it against v4.94.0-rc. The nightly spec runs only right after the min apply, so its Free half is verified by the branch run |
| a timed-out script's details read the timeout — [host-run-script.spec.ts](../tests/e2e/shared/hosts/host-run-script.spec.ts) | asserted the copy without a duration, the script's output kept free of "seconds" | [fleetdm/fleet#54262](https://github.com/fleetdm/fleet/issues/54262) | 2026-09-28 (v4.93.0-rc) | 2026-10-15 — fixed in v4.94.0-rc (`efff697bb7`): the modal reads the server's message, so the line asserts `after 60 seconds` |
| Controls → Scripts → Library (every editor mount) | ignored `theme-fleet.js` console error | [fleetdm/fleet#52434](https://github.com/fleetdm/fleet/issues/52434) | 2026-09-02 (v4.92.0-rc) | 2026-09-03 — fixed by fleetdm/fleet#52441, cherry-picked as #52468 |

**#52434 — scripts editor loses Fleet's ace theme.** `components/Editor` renders
`<AceEditor theme="fleet">` but never imports the module that defines that
theme; it only worked because `components/SQLEditor` (which does
`import "./theme"`) used to be statically bundled, registering
`ace/theme/fleet` before any editor mounted. Fleet 4.92 made both editors
`React.lazy` into a shared `ace-editor` chunk (fleetdm/fleet#52038), and webpack
only *evaluates* the module actually imported — so a page that mounts `Editor`
without `SQLEditor` leaves the theme unregistered, ace falls back to fetching
`/assets/theme-fleet.js`, and Fleet 404s it. Verified on the DOM: the scripts
editor carries ace's default `ace-tm`, while the policy editor (a `SQLEditor`
consumer) still carries `ace-fleet`.

**Fixed 2026-09-03** by fleetdm/fleet#52441 (cherry-picked to the RC as #52468), which moves the
theme into a shared `utilities/ace_theme` module that `Editor`, `SQLEditor` and `YamlAce` all import,
so registration no longer depends on which editor mounts first. The allowlist entry is gone.

The upload / edit / save flows all passed throughout — the failure was entirely the
`pageHealth` fixture reacting to the console error. Left as an ignored error
rather than a skip because skipping would have cost 9 tests plus ~30 more
aborted downstream in the same serial blocks, to hide a styling bug. Surfaced by
the 4.92 upgrade runs (13 premium / 8 free failures, reproducible 4/4).

**#53965 — `generate-gitops` exits 1 on Free with Apple MDM on.** `generateControls`
called `generateAssets` unconditionally, and `GET /assets` answers 402 on Free, so the
command wrote nothing. The nightly spec passed until 2026-09-28 only because CI ran a
4.85 client, which never made the call. The fix (#54302, merged to the 4.93 RC branch
2026-09-29) is client-side, so it reached CI with `fleetctl` 4.93.0 on npm: CI installs
the server's own release once it is published.

**Skips removed 2026-10-13** on a local run against free (server `4.93.0-rc.2610081420`):
`licensing.spec.ts` passes 5/5 with `fleetctl` 4.93.0, and the same two tests still exit 1
with 4.92.1. The nightly `generate-gitops` spec's label set, org name and tier shape
pass. Its policy and report sets compare against what the min apply has just written,
which the suite's cleanup drains afterwards, so only a run inside the chain — the
nightly or `QA — Branch run` — can prove those two.

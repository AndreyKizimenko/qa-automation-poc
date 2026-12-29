---
name: fleet-release-smoke-trim
description: "Cut a Fleet 'Release QA: x.y.z' smoke-test ticket down to the checks a patch release can affect. Audits every commit on the RC branch since the previous release tag (cherry-picks vs main, migrations, frontend, go.mod, Helm chart, PRs still coming, the changelog PR), maps each change to the ticket's checks, keeps every related check word for word, removes only the completely unrelated ones with a reasons table, and edits the issue only after a yes. Use when asked to trim, cut down, reduce or slim the smoke tests, smoke list or release QA ticket for a release, patch or RC ('cut down the smoke list for 4.96.1', 'which smokes can we drop for this patch', 'review what's coming in 4.97.1 and trim the release QA ticket'), even from just a Release QA issue link. Not for running the smoke checks, the DB upgrade test jobs (release-migration-test), a release's migration load test (fleet-loadtest-migration), or QA of one fix (fleet-bug-qa)."
---

# Trim a release's smoke tests

Every release gets a "Release QA: x.y.z" issue in fleetdm/fleet carrying the full smoke template: about 50
checks across Orchestration, Apple at Work, Power to PC, BYOD, Auto Patching, Supply Chain and All product
groups. A patch carries a handful of fixes, so most of those checks can't be affected by it. The trim
decides which existing checks stay. It doesn't plan testing: each fix is QA'd on its own ticket, and
the smoke list is a fixed regression set around them.

## The rule

- **Keep a check when the release changes code it exercises**, including shared code its flow runs
  through (Apple enrollment certificates for every enrollment check, the host activity queue for every
  install, script and lock check, `PATCH /config` for GitOps). **Remove it only when nothing in the
  release can reach it.** When unsure, keep it and say why.
- **Setup steps don't count.** Many checks start by enrolling a host or opening a page so they can test
  something else (Disk encryption enrolls a Mac first). Changed code that a check only passes through on
  the way to what it tests doesn't keep it when a kept check already exercises that code. Changed code in
  the action the check performs or the page it verifies does. Name these calls in chat.
- **Kept checks are copied byte for byte.** Don't reword a row, trim its sub-steps (an IdP list, a
  platform list), or add steps, notes or "also check X" anywhere, the Kept line included. A changed area
  that no check covers is something to tell the user in chat, not a new row. (Earlier trims edited rows
  and added test hints; the QA lead asked to stop.)
- **The ticket is public.** A fix from a private report (a security advisory, a customer case) is
  described in neutral words, the changelog's or vaguer ("SCEP request handling"), never as a
  vulnerability and never with a private issue number, advisory text, customer name or instance URL.
  The same holds for anything else you post.

## Hard lines

- Edit the issue **only after an explicit yes in this conversation**, and only its body: no comments,
  labels, milestones or ticked boxes. One yes covers one edit; a revised list needs another.
- Back up the original body before anything else, and never overwrite that backup with a trimmed body.
- Read the Fleet checkout **without touching it**, since it may hold the user's work: `git fetch`, then
  `git show`, `git log` and `git grep` on `origin/…` refs. Never switch its branch.

## Setup

Read `~/.claude/fleet-qa.local.md` for the Fleet checkout and QA workspace paths. If it's missing, ask for
the Fleet checkout path and work in `./smoke-<version>/`. Otherwise work in `<QA workspace>/qa-<version
without dots>/` (4.96.1 → `qa-4961/`). This skill needs no Fleet instance.

Scripts are in `${CLAUDE_SKILL_DIR}/scripts/` (Python 3, stdlib only, need `git` and `gh`):

| Script | Use |
|---|---|
| `rc_audit.py <version> --fleet <checkout>` | The RC branch since the previous tag: each commit's files, flags and match with its main PR; `changes/` files, including carry-overs; the release milestone's issues; PRs into the branch and the changelog PR's entries |
| `smoke_ticket.py fetch <issue> <file>` | Save the body (refuses to overwrite a different backup) and print its state |
| `smoke_ticket.py list <file>` | Each section's checks with a one-line row summary, and label mismatches |
| `smoke_ticket.py trim <original> keep.json removed.md <out>` | Build the trimmed body, then verify it |
| `smoke_ticket.py verify <original> <proposed> [--published <file>]` | Prove nothing but removals happened; with `--published`, compare GitHub's copy |

References, each a required read at its step: `${CLAUDE_SKILL_DIR}/references/area-hints.md` (step 3) and
`${CLAUDE_SKILL_DIR}/references/ticket-format.md` (step 4).

Run the scripts from bash, not zsh. In zsh, `"$ref":path` needs the quotes (`$ref:changes/…` hits a
modifier) and an unquoted `$var` doesn't split.

## Workflow

### 1. Read the ticket

```bash
S=${CLAUDE_SKILL_DIR}/scripts
python3 $S/smoke_ticket.py fetch <issue> smoke-<issue>-original.md
python3 $S/smoke_ticket.py list smoke-<issue>-original.md
```

Work from this ticket's list, not the last one's, because the template gains and renames checks between
releases. If the body already has a Removed checks section, it was trimmed before: ask before going on.
If the user named the issues going in ("these two are the only ones"), note them. The branch is still
the source of truth, and step 2 checks it against them.

### 2. Audit everything going in

```bash
python3 $S/rc_audit.py <version> --fleet <checkout> > audit.md
```

Read all of it. When you go to the diffs, remember the zsh trap from Setup: quote `"$ref":path`, or run
from bash. More than ~60 commits means a minor release cut from main, which needs a different
approach than this one: say so and stop. Then, for every commit that isn't only docs, website, tests or
dev tools, read the diff (`git -C <checkout> show <sha>`) and the PR description (`gh pr view <N> -R
fleetdm/fleet`). Titles undersell: on 4.96.1, "Improve SCEP logging/error codes" replaced how every
Fleet SCEP server decrypts requests. For each change, write down in `notes.md`:

- **Entry points:** which endpoints, crons, MDM command or result handlers, enrollment steps, GitOps or
  config paths and UI pages reach it. Grep the callers of anything shared: a helper used by four
  services changes all four.
- **Platforms and license:** find the `IsPremium()` or `ErrMissingLicense` branch and check whether Free's
  path changed.
- **What the user should hear** (chat only, never the ticket):
  - open PRs into the RC branch, and open bugs or timeboxes in the release milestone whose comments ask
    for a cherry-pick (a change still coming can change the list; an open `~unreleased bug` there is the
    Release-critical issues check's business, and a website-only fix doesn't ship with Fleet). PRs that
    only link a timebox appear in its timeline, not its comments; the audit lists them.
  - changelog entries for code that isn't on the branch, or branch code with no entry (a `changes/` file
    carried over from the base tag usually means the fix shipped earlier)
  - cherry-picks that differ from main beyond context lines
  - RC-only commits
  - an x.y.0 cut as a patch (whether the load tests apply)
  - changed areas no check covers

### 3. Map changes to checks

Read `references/area-hints.md`. Go through every check in the `list` output and give it a verdict: keep
(name the change that reaches it) or remove (say why nothing does). Whole sections can go. Follow the
Defaults table there for Update flow, the All product groups checks and the Fleet Free rows. Where the
hints and the code disagree, the code wins, and the hint is worth fixing later.

### 4. Write the draft

Read `references/ticket-format.md`. Write `keep.json` and `removed.md` in the run folder, then:

```bash
python3 $S/smoke_ticket.py trim smoke-<issue>-original.md keep.json removed.md smoke-<issue>-proposed.md
```

It runs `verify` itself, which must print `lines not in the original … 0` and `OK`. A label error means a
`keep.json` label doesn't match the ticket: copy it from `list`.

### 5. Show it and ask

In chat, with the draft's path:

- **What's in the release:** one line each (commits, migrations, frontend and so on).
- **Kept:** the checks by section, each with a few words on why.
- **Removed:** whole sections first, then single checks.
- **Things to know:** the step 2 list.

Then ask whether to apply it to the issue. If the user changes the list, update `keep.json` and
`removed.md`, rerun `trim`, and show only what moved.

### 6. Apply, only after a yes

```bash
python3 $S/smoke_ticket.py fetch <issue> smoke-<issue>-now.md
diff -q smoke-<issue>-now.md smoke-<issue>-original.md
```

If the body changed since the backup (a ticked box, an edited row, a new check), stop. Rebuild the
draft from `-now.md` (keep the other person's edits), show the difference and ask again. Otherwise:

```bash
gh issue edit <issue> -R fleetdm/fleet --body-file smoke-<issue>-proposed.md
gh issue view <issue> -R fleetdm/fleet --json body --jq .body > smoke-<issue>-published.md
python3 $S/smoke_ticket.py verify smoke-<issue>-original.md smoke-<issue>-proposed.md --published smoke-<issue>-published.md
```

Report the result: the number of checks before and after, the `verify` result, and where the backup is.
If a comment on the ticket already shows a check passed (the migration test results, say) and its box
is unticked, mention it. Ticking it is the user's call.

## Traps

- Progress and table labels can differ in their tail (the load test rows). The scripts match on the text
  before " (" or " - ", and `list` marks those rows `[row label differs]`.
- `git fetch --tags` in a long-lived checkout can reject a few moved old tags ("would clobber"). The audit
  carries on: only the base tag matters, so check that it's right.
- Website commits on an RC branch don't ship with Fleet (fleetdm.com deploys from main).
- After a trim, someone may still edit the ticket by hand.
  If you're back on a ticket, `fetch` to a new file and `verify --published` against your proposal
  before assuming what's there.

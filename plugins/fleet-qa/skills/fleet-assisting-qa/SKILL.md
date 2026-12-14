---
name: fleet-assisting-qa
description: Run a Fleet QA day for a product group and sprint (milestone) — review every ticket in that group's milestone, tag each bug that isn't in ✅ Ready for release or Done with the `~assisting qa` label so engineers can pick it up on the agreed QA day, and show the state of the group's board afterwards. Use whenever the user runs /fleet-qa:fleet-assisting-qa, asks for a QA day or qaday, says "it's QA day for orchestration", "tag the bugs for QA day", "set up assisting qa for 5.1.0", or asks which bugs engineers can help QA. Prompts for the product group and milestone if not given. Labels issues on GitHub (after one confirmation); never comments, assigns, moves board columns or edits issue bodies. Do NOT use for the daily QA report (qa-daily) or to QA a bug yourself (fleet-bug-qa).
---

# Fleet assisting QA (QA day)

A QA day is a day the product group's QA engineer and the head of engineering agree on: when QA's load is too
great, engineers look for bugs labeled `~assisting qa` and QA them. This skill gets the board ready for that day
and shows where the group stands.

Everything deterministic lives in `scripts/assisting_qa.py` (this skill's directory): the GitHub search, board-status
lookup, which bugs to tag, and the report. Dry run by default; `--apply` adds the labels.

## 1. Product group and sprint

Arguments come as `/fleet-qa:fleet-assisting-qa <group> <milestone>` in either order (e.g. `/fleet-qa:fleet-assisting-qa orchestration 5.1.0`). Groups:
`orchestration`, `auto-patching`, `apple-at-work`, `supply-chain`, `power-to-pc`, `first-impressions`, `byod`
(boards are in the script's `TEAMS` table). "Sprint" means the release milestone (`5.1.0`): the boards'
old Sprint iteration field stopped at Sprint 65, so milestones are the source of truth.

If either is missing, ask with AskUserQuestion in one call:
- **Group**: default the first option to `team` from `~/.claude/qa-daily.yml` if it exists.
- **Milestone**: the next two or three open minor milestones by due date —
  `gh api 'repos/fleetdm/fleet/milestones?state=open&sort=due_on&per_page=30' --jq '.[] | select(.title|test("^[0-9]+\\.[0-9]+\\.0$")) | "\(.title) \(.due_on)"'` —
  the soonest first. Patch milestones (`4.96.1`) are fine if the user types one.

Check `gh auth status` lists `read:project`; if not, stop and tell them `gh auth refresh -s read:project`.

## 2. Review and plan (dry run)

```bash
python3 <this skill's dir>/scripts/assisting_qa.py <group> <milestone>
```

It reads every issue in the milestone with the `#g-<group>` label (open and closed) and its Status on the
group's board. Rules:
- A ticket is a bug if it has the `bug` label.
- A bug whose Status is ✅ Ready for release or Done is finished: never tagged.
- Any other bug that's open and not yet labeled → **to tag**. This includes bugs not on the board at all.
- A closed bug whose board Status isn't finished is **flagged, not tagged** — usually the board just wasn't
  moved; engineers shouldn't pick it up.
- A finished bug that still has `~assisting qa` is flagged as **label can come off**.

Read the plan before going on. Call out in one line anything odd: a bug not on the board, a large "closed but not
finished" list, bugs still in Inbox/Drafting/Ready (tagged per the rule, but nobody can QA them until there's a
fix — say how many).

## 3. Confirm, then label

Adding labels is visible to the whole team, so ask once with AskUserQuestion: "Add `~assisting qa` to N bugs in
#g-<group> <milestone>?" — options "Tag all N", "Only the ones in Awaiting QA" (if that's fewer), "Don't tag".
Removing stale labels is a separate yes; only do it if the user asks.

On yes:

```bash
python3 <this skill's dir>/scripts/assisting_qa.py <group> <milestone> --apply
```

For "only Awaiting QA", run with `--json`, and label just those with
`gh issue edit <n> -R fleetdm/fleet --add-label "~assisting qa"` one at a time. Report any that failed.

Record the tagged issue numbers in `~/.claude/fleet-assisting-qa/<group>-<milestone>-<YYYY-MM-DD>.md` (the report plus the
list) so the label can be removed later from exactly those.

## 4. Show the state of the group

Show the report the script printed after `--apply` (or the dry run if they declined) as markdown — don't
restyle it or drop links. It has the totals with a bugs-finished bar, a column × type table of the board, the
tagged bugs with assignees, flagged rows, and the stories awaiting QA. Add one short line on top: the headline
(e.g. "46 of 50 bugs are waiting on QA; all tagged").

Then offer, as a short paste-ready block, a Slack message for the engineers: the date, the milestone, a link to the
label's issue search
(`https://github.com/fleetdm/fleet/issues?q=is%3Aopen+label%3A%22~assisting+qa%22+label%3A%22%23g-<group>%22+milestone%3A<milestone>`),
and two reminders: don't QA a bug you fixed yourself (pick one assigned to someone else), and leave a QA comment
then move the card to ✅ Ready for release. Don't post it — the user does.

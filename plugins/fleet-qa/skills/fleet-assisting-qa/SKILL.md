---
name: fleet-assisting-qa
description: Run a Fleet QA day for a product group and sprint (milestone) — review every ticket in that group's milestone, tag each bug that isn't in ✅ Ready for release or Done with the `~assisting qa` label so engineers can pick it up on the agreed QA day, and show the state of the group's board afterwards. Use whenever the user runs /fleet-qa:fleet-assisting-qa, asks for a QA day or qaday, says "it's QA day for orchestration", "tag the bugs for QA day", "set up assisting qa for 5.1.0", or asks which bugs engineers can help QA. Prompts for the product group and milestone if not given. Lists every ticket change and applies only what the user confirms (adds the label); never comments, assigns, moves board columns or edits issue bodies. Do NOT use for the daily QA report (qa-daily) or to QA a bug yourself (fleet-bug-qa).
---

# Fleet assisting QA (QA day)

A QA day is a day the product group's QA engineer and the head of engineering agree on: when QA's load is too
great, engineers look for bugs labeled `~assisting qa` and QA them. This skill gets the board ready for that day
and shows where the group stands.

Everything deterministic lives in `scripts/assisting_qa.py` (this skill's directory): the GitHub search, board-status
lookup, which bugs to tag, and the report. Dry run by default; `--apply --add …` makes exactly the confirmed changes.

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

The output ends with **📝 Changes to apply**: a numbered table of every ticket change the run would make
(ticket, change, column, assignee), a count, and the exact `--apply` line. That table is the whole change set —
the skill makes no other change to any ticket.

## 3. Show the changes, confirm, then apply

1. **Show the full change list** in the reply, as the script printed it: every row, never "and 40 more". Above it,
   one line on anything odd: a bug not on the board, a long "closed but not finished" list, or bugs still in
   Inbox/Drafting/Ready (they'll be tagged, but nobody can QA them until there's a fix — say how many).
2. **Ask once** with AskUserQuestion: "Apply these N label changes to #g-<group> <milestone>?" Options:
   - "Apply all N" (first)
   - "Only the Awaiting QA ones (M)" — only if M < N
   - "Don't apply"

   The user can also answer through "Other" by dropping rows ("all but 3 and 7", "skip #55106"), or by adding the
   optional removals listed under the table. Nothing is applied without this answer; don't take a yes from
   anything but the user's reply.
3. If they changed the set, show the final list (just the numbers and titles) and ask again before applying.
4. **Apply exactly the confirmed numbers:**

   ```bash
   python3 <this skill's dir>/scripts/assisting_qa.py <group> <milestone> --apply --add <n,n,…> [--remove <n,…>]
   ```

   It re-reads the board first and skips, rather than forces, any ticket that no longer needs the change (moved
   to Ready for release, closed, labeled by someone else). Its **Results** list says done / skipped / failed
   per ticket; show it, and say why for anything not done.
5. On "Don't apply", stop after showing the board (step 4) — no changes.

Record what was applied (the Results list and the report) in
`~/.claude/fleet-assisting-qa/<group>-<milestone>-<YYYY-MM-DD>.md`, so the label can come off exactly those later.

## 4. Show the state of the group

Show the report the script printed after `--apply` (or the dry-run report, without the change table, if they declined) as markdown — don't
restyle it or drop links. It has the totals with a bugs-finished bar, a column × type table of the board, the
tagged bugs with assignees, flagged rows, and the stories awaiting QA. Add one short line on top: the headline
(e.g. "46 of 50 bugs are waiting on QA; all tagged").

Then offer, as a short paste-ready block, a Slack message for the engineers: the date, the milestone, a link to the
label's issue search
(`https://github.com/fleetdm/fleet/issues?q=is%3Aopen+label%3A%22~assisting+qa%22+label%3A%22%23g-<group>%22+milestone%3A<milestone>`),
and two reminders: don't QA a bug you fixed yourself (pick one assigned to someone else), and leave a QA comment
then move the card to ✅ Ready for release. Don't post it — the user does.

#!/usr/bin/env python3
"""QA day: find a product group's bugs in a milestone that still need QA and tag them ~assisting qa.

Dry run by default: prints the board and a numbered list of every ticket change.
--apply --add N,N[,…] [--remove N,…] makes exactly those changes, re-checking each against live data first.
"""
import argparse, json, re, subprocess, sys
from collections import Counter, defaultdict

REPO = "fleetdm/fleet"
LABEL = "~assisting qa"
BUG = "bug"
# Every team board's Status field; spacing/emoji vary a little between boards, so match on the words.
ORDER = ["inbox", "drafting", "ready", "blocked", "in progress", "ready for review", "awaiting qa",
         "ready for release", "done"]
FINISHED = {"ready for release", "done"}
TEAMS = {  # team -> board number (fleetdm org projects); see references/teams.md
    "orchestration": 71, "auto-patching": 109, "apple-at-work": 108, "supply-chain": 97,
    "power-to-pc": 106, "first-impressions": 105, "byod": 112,
}

QUERY = """query($q:String!,$after:String){search(query:$q,type:ISSUE,first:100,after:$after){
  pageInfo{hasNextPage endCursor}
  nodes{... on Issue{number title url state
    labels(first:30){nodes{name}}
    assignees(first:5){nodes{login}}
    projectItems(first:10){nodes{project{number} fieldValueByName(name:"Status"){
      ... on ProjectV2ItemFieldSingleSelectValue{name}}}}}}}}"""


def gh(*args):
    r = subprocess.run(["gh", *args], capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"gh {' '.join(args[:3])}… failed: {r.stderr.strip()}")
    return r.stdout


def norm(status):
    s = re.sub(r"[^a-z ]", "", (status or "").lower()).strip()
    return s if s in ORDER else (s or "")


def fetch(team, milestone):
    q = f'repo:{REPO} is:issue milestone:"{milestone}" label:"#g-{team}"'
    out, after = [], None
    while True:
        args = ["api", "graphql", "-f", f"query={QUERY}", "-f", f"q={q}"]
        if after:
            args += ["-f", f"after={after}"]
        d = json.loads(gh(*args))
        if d.get("errors"):
            sys.exit(f"GraphQL error: {d['errors'][0].get('message')} (needs gh scope read:project?)")
        s = d["data"]["search"]
        out += [n for n in s["nodes"] if n]
        if not s["pageInfo"]["hasNextPage"]:
            return out
        after = s["pageInfo"]["endCursor"]


def classify(issues, board):
    rows = []
    for n in issues:
        labels = {l["name"] for l in n["labels"]["nodes"]}
        status = ""
        for it in n["projectItems"]["nodes"]:
            if it["project"]["number"] == board and it.get("fieldValueByName"):
                status = norm(it["fieldValueByName"]["name"])
        kind = "bug" if BUG in labels else "story" if "story" in labels else "other"
        has = LABEL in labels
        if kind != "bug" or status in FINISHED:
            action = "stale" if has and kind == "bug" else ""
        elif n["state"] == "CLOSED":
            action = "closed-unfinished"  # closed but board says otherwise: flag, don't tag
        elif has:
            action = "already"
        else:
            action = "add"
        rows.append({"number": n["number"], "title": n["title"], "url": n["url"], "state": n["state"],
                     "kind": kind, "status": status or "not on board", "labels": sorted(labels),
                     "assignees": [a["login"] for a in n["assignees"]["nodes"]],
                     "unreleased": "~unreleased bug" in labels, "action": action})
    return rows


def report(rows, team, milestone, applied):
    L = [f"# QA day — #g-{team} · {milestone}", ""]
    bugs = [r for r in rows if r["kind"] == "bug"]
    done_bugs = [r for r in bugs if r["status"] in FINISHED]
    pct = round(100 * len(done_bugs) / len(bugs)) if bugs else 100
    bar = "█" * (pct // 10) + "░" * (10 - pct // 10)
    L.append(f"**{len(rows)} tickets** — {len(bugs)} bugs, {sum(r['kind']=='story' for r in rows)} stories, "
             f"{sum(r['kind']=='other' for r in rows)} other · bugs finished {bar} {pct}% "
             f"({len(done_bugs)}/{len(bugs)})")
    L += ["", "## Board", "", "| column | bugs | stories | other |", "|---|---:|---:|---:|"]
    by = defaultdict(Counter)
    for r in rows:
        by[r["status"]][r["kind"]] += 1
    for col in ORDER + sorted(set(by) - set(ORDER)):
        if col in by:
            c = by[col]
            L.append(f"| {col} | {c['bug'] or ''} | {c['story'] or ''} | {c['other'] or ''} |")

    def section(title, items, empty=None):
        if not items and empty is None:
            return
        L.extend(["", f"## {title} ({len(items)})", ""])
        if not items:
            L.append(empty)
        for r in sorted(items, key=lambda r: (ORDER.index(r["status"]) if r["status"] in ORDER else -1, r["number"])):
            who = ", ".join("@" + a for a in r["assignees"]) or "unassigned"
            tag = " · unreleased bug" if r["unreleased"] else ""
            L.append(f"- [#{r['number']}]({r['url']}) {r['title']} — {r['status']} · {who}{tag}")

    if applied is not None:  # the dry run lists its changes in plan() instead
        section(f"🔸 Tagged `{LABEL}` this run", [r for r in rows if r.get("done") == "add"], "Nothing tagged.")
        section(f"Label removed this run", [r for r in rows if r.get("done") == "remove"])
    section(f"Already `{LABEL}`", [r for r in rows if r["action"] == "already" and not r.get("done")])
    section("⚠️ Closed but not in Ready for release/Done (not tagged)", [r for r in rows if r["action"] == "closed-unfinished"])
    section(f"⚠️ Finished but still `{LABEL}` (label can come off)", [r for r in rows if r["action"] == "stale"])
    section("✔️ Stories awaiting QA", [r for r in rows if r["kind"] == "story" and r["status"] == "awaiting qa"])
    return "\n".join(L)


def plan(rows):
    """Every ticket change the run would make, numbered, plus the optional label removals."""
    adds = sorted((r for r in rows if r["action"] == "add"), key=lambda r: r["number"])
    stale = sorted((r for r in rows if r["action"] == "stale"), key=lambda r: r["number"])
    L = ["", "## 📝 Changes to apply", ""]
    if not adds:
        L.append("None: every unfinished open bug already has the label.")
    else:
        L += ["| | ticket | change | column | assignee |", "|---:|---|---|---|---|"]
        for i, r in enumerate(adds, 1):
            who = ", ".join("@" + a for a in r["assignees"]) or "unassigned"
            L.append(f"| {i} | [#{r['number']}]({r['url']}) {r['title'][:70]} | add `{LABEL}` | {r['status']} | {who} |")
        L += ["", f"**{len(adds)} tickets, label added only** — no comments, assignees, columns or other labels change."]
    if stale:
        L += ["", f"Not included unless asked — remove `{LABEL}` from finished bugs: "
              + ", ".join(f"[#{r['number']}]({r['url']}) ({r['status']})" for r in stale)]
    L += ["", "Apply with: `--apply --add " + (",".join(str(r["number"]) for r in adds) or "-") + "`"
          + (" (optionally `--remove " + ",".join(str(r["number"]) for r in stale) + "`)" if stale else "")]
    return "\n".join(L)


def nums(v):
    return {int(x) for x in v.replace(" ", "").split(",") if x and x != "-"} if v else set()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("team", choices=sorted(TEAMS))
    p.add_argument("milestone")
    p.add_argument("--apply", action="store_true", help="make exactly the confirmed changes")
    p.add_argument("--add", default="", help="comma-separated issue numbers to label (the confirmed plan)")
    p.add_argument("--remove", default="", help="comma-separated finished issues to unlabel")
    p.add_argument("--json", action="store_true")
    a = p.parse_args()
    add, remove = nums(a.add), nums(a.remove)
    if a.apply and not (add or remove):
        sys.exit("--apply needs --add and/or --remove with the confirmed issue numbers")

    rows = classify(fetch(a.team, a.milestone), TEAMS[a.team])
    results = []
    if a.apply:
        by_num = {r["number"]: r for r in rows}
        # Re-checked against live data: anything that changed since the preview is skipped, not forced.
        for n in sorted(add | remove):
            r, op = by_num.get(n), "add" if n in add else "remove"
            want = "add" if op == "add" else "stale"
            if not r or r["action"] != want:
                results.append((n, op, "skipped — " + ("not in this milestone/group" if not r else
                                f"no longer needs it (now {r['status']}, {r['action'] or 'no change'})")))
                continue
            flag = "--add-label" if op == "add" else "--remove-label"
            res = subprocess.run(["gh", "issue", "edit", str(n), "-R", REPO, flag, LABEL], capture_output=True, text=True)
            if res.returncode:
                results.append((n, op, "failed — " + res.stderr.strip()))
            else:
                r["done"], r["action"] = op, ("already" if op == "add" else "")
                results.append((n, op, "done"))
    if a.json:
        print(json.dumps({"rows": rows, "results": results}, indent=1))
        return
    print(report(rows, a.team, a.milestone, results if a.apply else None))
    if a.apply:
        print("\n## Results\n")
        for n, op, status in results:
            print(f"- #{n}: {'add' if op == 'add' else 'remove'} `{LABEL}` — {status}")
    else:
        print(plan(rows))


if __name__ == "__main__":
    main()

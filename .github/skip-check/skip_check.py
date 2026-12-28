#!/usr/bin/env python3
"""Find the suite's skips and workarounds that are due another look, and keep one
GitHub issue listing them.

    skip_check.py [--skipped FILE] [--repo OWNER/REPO] [--dry-run]

It lists three things:

- **Tests that skipped on every night of the window.** A data guard
  (`test.skip(!host, 'no online macOS host')`) is meant to skip now and then. One
  that skips every night is a test nobody has: its data is gone, or its finder
  stopped finding it.
- **Workarounds and skips whose Fleet issue is closed or whose PR is merged**:
  every `TODO(fleetdm/fleet#N)` in the suite, and every row still open in
  playwright/docs/blocked-by-product-bugs.md.
- **Entries of known.json that no longer skip**, so that list only shrinks to
  what is true.

known.json holds the skips that are expected night after night, each with its
reason: `file` is the end of the spec's path, `title` a regular expression over
the test's full title. They are counted, not listed.

FILE is what `run_history.py skips` writes. Without it, or when it is empty, the
issue says that the reports couldn't be read: no answer is not "nothing skipped".

The issue is found by its title. It is opened when there is something to list,
rewritten on each run, commented on only when something new appears (a rewrite
notifies nobody), and closed when nothing is left. With --dry-run the text is
printed and nothing is written.

The issue is public. What goes into it is test files and titles, counts, issue
numbers and titles, and known.json: never an error's text or a skip's run-time
reason.
"""
import argparse
import json
import os
import re
import subprocess
import sys

ISSUE_TITLE = "Weekly skip check: tests and workarounds to look at again"
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = subprocess.check_output(["git", "-C", HERE, "rev-parse", "--show-toplevel"], text=True).strip()
BUGS = "playwright/docs/blocked-by-product-bugs.md"
CODE = ["playwright/tests", "playwright/pages", "playwright/helpers", "playwright/setup", "playwright/fixtures.ts"]
# Fewer nights than this say nothing about "every night".
MIN_NIGHTS = 4


def gh(*args, stdin=None):
    run = subprocess.run(["gh", *args], text=True, input=stdin, capture_output=True)
    if run.returncode != 0:
        sys.exit(f"gh {' '.join(args[:3])} failed: {run.stderr.strip()}")
    return run.stdout


def tracked_sites():
    """{Fleet issue number: [where the suite names it]}"""
    sites = {}
    # Exit 1 is git grep's "no match": a suite with no workaround left.
    found = subprocess.run(
        ["git", "-C", ROOT, "grep", "-nE", r"TODO\(fleetdm/fleet#[0-9]+\)", "--", *CODE], text=True, capture_output=True
    )
    if found.returncode > 1:
        sys.exit(f"git grep failed: {found.stderr.strip()}")
    for line in found.stdout.splitlines():
        path, number, text = line.split(":", 2)
        for issue in re.findall(r"TODO\(fleetdm/fleet#(\d+)\)", text):
            sites.setdefault(int(issue), []).append(f"{path}:{number}")
    section = ""
    with open(os.path.join(ROOT, BUGS), encoding="utf-8") as fh:
        for number, line in enumerate(fh, 1):
            if line.startswith("## "):
                section = line[3:].strip()
            # The issue is a row's own column. Links in the prose of its other cells are background.
            if line.startswith("|") and section in ("Active", "Worked around in the suite", "Ignored console errors"):
                cell = re.search(r"\| \[fleetdm/fleet#(\d+)\]\([^)]*\) \|", line)
                if cell:
                    sites.setdefault(int(cell[1]), []).append(f"{BUGS}:{number}")
    return sites


def settled_issues(sites):
    """The tracked issues Fleet has closed, with how."""
    settled = []
    for number in sorted(sites):
        issue = json.loads(gh("api", f"repos/fleetdm/fleet/issues/{number}"))
        if issue["state"] != "closed":
            continue
        pr = issue.get("pull_request")
        if pr:
            how = "PR merged" if pr.get("merged_at") else "PR closed without merging"
        else:
            how = "closed as not planned" if issue.get("state_reason") == "not_planned" else "closed"
        settled.append({"number": number, "title": issue["title"], "how": how, "on": issue["closed_at"][:10], "sites": sites[number]})
    return settled


def matches(entry, test):
    return test["file"].endswith(entry["file"]) and re.search(entry["title"], test["title"])


def read_skips(path, known):
    """(every-night skips, how many known ones, stale entries), or None when there is no data."""
    if not path or not os.path.isfile(path) or not os.path.getsize(path):
        return None
    with open(path, encoding="utf-8") as fh:
        tests = json.load(fh)
    every_night = [t for t in tests if t["skipped"] == t["nights"] and t["nights"] >= MIN_NIGHTS]
    listed = [t for t in every_night if not any(matches(e, t) for e in known)]
    stale = [e for e in known if not any(matches(e, t) for t in tests)]
    return listed, len(every_night) - len(listed), stale


def compose(skips, settled):
    """(the issue's text, one key and one line per finding)"""
    findings = {}
    out = []

    def section(heading, note, rows):
        out.append(f"## {heading}\n\n{note}\n")
        for key, line in rows:
            findings[key] = line
            out.append(line)
        out.append("")

    if skips is None:
        out.append(
            "**The nightly reports couldn't be read this time**, so tests that skip every night aren't listed. "
            "The nightly's run history job says why.\n"
        )
    else:
        listed, expected, stale = skips
        if listed:
            section(
                "Skipped every night",
                "Turn each back on, fix the guard that skips it, or record why it is expected in `.github/skip-check/known.json`.",
                [
                    (f"skip {t['tier']} {t['file']} {t['title']}", f"- **{t['tier']}** `{t['file']}`: {t['title']} ({t['skipped']} of {t['nights']} nights)")
                    for t in listed
                ],
            )
        if stale:
            section(
                "Recorded as expected, but not skipping",
                "Remove each from `.github/skip-check/known.json`.",
                [(f"stale {e['file']} {e['title']}", f"- `{e['file']}`: `{e['title']}`") for e in stale],
            )
        if expected:
            out.append(f"{expected} more skipped every night as expected (`.github/skip-check/known.json`).\n")
    if settled:
        section(
            "Fleet has closed the issue",
            "Check that the instances run the fix, then retest without the skip or workaround.",
            [
                (
                    f"fleet {s['number']}",
                    # redirect.github.com: a plain link would add a mention to Fleet's issue each time.
                    f"- [fleetdm/fleet {s['number']}](https://redirect.github.com/fleetdm/fleet/issues/{s['number']}), {s['how']} {s['on']}: "
                    f"{s['title'].strip()}\n  - " + "\n  - ".join(f"`{site}`" for site in s["sites"]),
                )
                for s in settled
            ],
        )
    return "\n".join(out).strip() + "\n", findings


def publish(repo, text, findings, readable):
    issues = json.loads(gh("issue", "list", "--repo", repo, "--state", "open", "--limit", "200", "--json", "number,title,body"))
    current = next((i for i in issues if i["title"] == ISSUE_TITLE), None)
    if not findings:
        # Half an answer closes nothing.
        if current and readable:
            gh("issue", "close", str(current["number"]), "--repo", repo, "--comment", "Nothing left to look at.")
            print(f"Closed #{current['number']}: nothing left to look at.")
        else:
            print("Nothing to list.")
        return
    before = re.search(r"<!-- findings: (.*) -->", current["body"]) if current else None
    seen = set(json.loads(before[1])) if before else set()
    keys = {key.replace("--", "- -"): line for key, line in findings.items()}
    # A week whose reports couldn't be read forgets no skip, so the next one doesn't announce them all again.
    remembered = set(keys) | (set() if readable else {key for key in seen if key.startswith(("skip ", "stale "))})
    body = text + "\n<!-- findings: " + json.dumps(sorted(remembered)) + " -->\n"
    if not current:
        url = gh("issue", "create", "--repo", repo, "--title", ISSUE_TITLE, "--assignee", repo.split("/")[0], "--body-file", "-", stdin=body)
        print(f"Opened {url.strip()}")
        return
    gh("issue", "edit", str(current["number"]), "--repo", repo, "--body-file", "-", stdin=body)
    new = [line for key, line in keys.items() if key not in seen]
    if new:
        gh("issue", "comment", str(current["number"]), "--repo", repo, "--body-file", "-", stdin="New this week:\n\n" + "\n".join(new) + "\n")
    print(f"Updated #{current['number']}: {len(findings)} listed, {len(new)} new.")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--skipped", help="what `run_history.py skips` wrote")
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY"), help="where the issue lives (default: $GITHUB_REPOSITORY)")
    ap.add_argument("--dry-run", action="store_true", help="print the issue's text and write nothing")
    args = ap.parse_args()
    if not args.dry_run and not args.repo:
        sys.exit("Which repository holds the issue? Pass --repo OWNER/REPO, or --dry-run.")

    with open(os.path.join(HERE, "known.json"), encoding="utf-8") as fh:
        known = json.load(fh)
    skips = read_skips(args.skipped, known)
    text, findings = compose(skips, settled_issues(tracked_sites()))
    if args.dry_run:
        print(text)
        return
    publish(args.repo, text, findings, readable=skips is not None)


if __name__ == "__main__":
    main()

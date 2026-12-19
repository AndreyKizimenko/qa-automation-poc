#!/usr/bin/env python3
"""Audit what a Fleet RC branch adds on top of the previous release tag.

Usage:
  rc_audit.py VERSION [--fleet PATH] [--branch REF] [--base TAG] [--no-fetch] [--repo OWNER/NAME]

VERSION is the release being trimmed (4.96.1). The branch defaults to origin/rc-*-fleet-v<VERSION> and
the base to the newest fleet-v* tag the branch contains (other than the release's own). Reads the
checkout through remote refs only: it fetches, but never switches branches or touches the work tree.

Prints markdown: the range and its totals, one block per commit (files, flags, its PR on main and
whether the cherry-pick matches it), the changes/ files, and every PR into the branch with the
changelog PR's entries.
"""
import argparse
import difflib
import json
import re
import subprocess
import sys

MIGRATIONS = "server/datastore/mysql/migrations/tables/"
CHANGES_DIRS = ("changes/", "orbit/changes/", "ee/fleetd-chrome/changes/")
SHIPPED_CMDS = ("cmd/fleet/", "cmd/fleetctl/", "cmd/osquery-perf/")


def run(cmd, check=True):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if check and r.returncode != 0:
        sys.exit(f"{' '.join(cmd)}: {r.stderr.strip()}")
    return r.stdout if r.returncode == 0 else None


def git(fleet, *args, check=True):
    return run(["git", "-C", fleet, *args], check=check)


def flags_for(path):
    f = set()
    if path.startswith(MIGRATIONS) and not path.endswith("_test.go"):
        f.add("migration")
    if path.startswith("frontend/"):
        f.add("frontend")
    if path in ("go.mod", "go.sum"):
        f.add("go.mod")
    if path.startswith("charts/"):
        f.add("helm chart")
    if path.startswith(("orbit/", "ee/fleetd-chrome/")) and not path.startswith(CHANGES_DIRS):
        f.add("fleetd")
    return f


def kind_of(path):
    """Coarse kind of a changed file, for telling code commits from the rest."""
    if path.startswith(CHANGES_DIRS) or path == "CHANGELOG.md":
        return "changes"
    if path.startswith("website/"):
        return "website"
    if path.startswith(("docs/", "articles/", "handbook/")) or (path.endswith(".md") and "/" not in path):
        return "docs"
    if (path.endswith("_test.go") or "/testdata/" in path or ".tests." in path or "/tests/" in path
            or "/mockserver/" in path or path.startswith("server/mock/")):
        return "test"
    if path.startswith("tools/") or (path.startswith("cmd/") and not path.startswith(SHIPPED_CMDS)):
        return "dev tool"
    if path.startswith("charts/"):
        return "helm chart"
    if path.endswith(".md"):
        return "docs"
    return "code"


def area(path):
    parts = path.split("/")
    depth = 3 if parts[0] in ("server", "ee") else 2
    return "/".join(parts[:depth])


def changed_lines(fleet, sha):
    out = git(fleet, "show", "--format=", sha)
    return [l for l in out.splitlines() if l[:1] in "+-" and not l.startswith(("+++", "---"))]


def patch_id(fleet, sha):
    diff = git(fleet, "show", sha)
    r = subprocess.run(["git", "-C", fleet, "patch-id", "--stable"], input=diff, capture_output=True, text=True)
    return r.stdout.split()[0] if r.stdout.strip() else None


CHERRY_PICK = re.compile(r"[Cc]herry[- ]?pick(?:s|ed|ing)?(?:\s+of)?\s+#(\d+)")


def main_commit_for_pr(fleet, main, pr):
    out = git(fleet, "log", main, "--format=%H%x1f%s", "-F", f"--grep=(#{pr})", "-n", "20")
    for line in out.splitlines():
        h, s = line.split("\x1f", 1)
        if f"(#{pr})" in s:
            return h
    return None


def find_on_main(fleet, sha, subject, main, repo):
    """(PR on main, main commit, how it was matched) for an RC commit.

    Tries the PR in "Cherry-pick #N: …", then the subject's own (#N). A cherry-pick PR opened by hand has
    its own number, which isn't on main; then the "Cherry-picks #N" in its commit message or PR
    description names the source. A commit without a PR number in its subject was pushed straight to
    the branch: its message may mention other PRs, so it is only matched by an identical subject.
    """
    m = re.match(r"Cherry-pick #(\d+)", subject)
    if m and (h := main_commit_for_pr(fleet, main, m.group(1))):
        return m.group(1), h, "subject"
    m = re.search(r"\(#(\d+)\)\s*$", subject)
    if m:
        own = m.group(1)
        if h := main_commit_for_pr(fleet, main, own):
            return own, h, "subject"
        text = git(fleet, "log", "-1", "--format=%b", sha)
        named = CHERRY_PICK.findall(text)
        if not named:
            text = run(["gh", "pr", "view", own, "-R", repo, "--json", "body", "--jq", ".body"], check=False) or ""
            named = CHERRY_PICK.findall(text)
        for pr in named:
            if h := main_commit_for_pr(fleet, main, pr):
                return pr, h, f"'Cherry-picks #{pr}' in #{own}"
        return own, None, ""
    out = git(fleet, "log", main, "--format=%H%x1f%s", "-F", f"--grep={subject}", "-n", "20")
    for line in out.splitlines():
        h, s = line.split("\x1f", 1)
        if s == subject:
            # Squash merges without "(#N)" in the subject: ask GitHub which PR holds the main commit.
            found = run(["gh", "pr", "list", "-R", repo, "--search", h, "--state", "merged", "--json", "number",
                         "--jq", ".[0].number // empty"], check=False)
            return (found.strip() or None) if found else None, h, "same subject"
    return None, None, ""


def compare(fleet, rc_sha, main_sha):
    if patch_id(fleet, rc_sha) == patch_id(fleet, main_sha):
        return "identical to main", []
    a, b = changed_lines(fleet, rc_sha), changed_lines(fleet, main_sha)
    if a == b:
        return "same changes as main (context lines differ)", []
    delta = [l for l in difflib.unified_diff(b, a, "main", "rc", lineterm="", n=0)
             if l[:1] in "+-" and not l.startswith(("+++", "---"))]
    return f"DIFFERS from main ({len(delta)} changed lines; '+' = only on the RC)", delta[:16]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("version")
    ap.add_argument("--fleet", default=".")
    ap.add_argument("--branch")
    ap.add_argument("--base")
    ap.add_argument("--repo", default="fleetdm/fleet")
    ap.add_argument("--no-fetch", action="store_true")
    a = ap.parse_args()
    fleet, ver = a.fleet, a.version.lstrip("v")

    if not a.no_fetch:
        r = subprocess.run(["git", "-C", fleet, "fetch", "origin", "--tags"], capture_output=True, text=True)
        if r.returncode != 0:
            # Usually a few old tags that moved upstream ("would clobber existing tag"); everything else fetched.
            rejected = [l.strip() for l in r.stderr.splitlines() if "rejected" in l or "error" in l.lower()]
            print(f"<!-- fetch warnings: {len(rejected)}; first: {rejected[:2]} -->", file=sys.stderr)
    main_ref = "origin/main"

    branch = a.branch
    if not branch:
        refs = git(fleet, "for-each-ref", "--format=%(refname:short)", "refs/remotes/origin/").split()
        pat = re.compile(rf"^origin/rc-(patch|minor|major)-fleet-v{re.escape(ver)}$")
        hits = [r for r in refs if pat.match(r)]
        if len(hits) != 1:
            near = [r for r in refs if f"fleet-v{ver}" in r]
            sys.exit(f"RC branch for {ver}: found {hits or 'none'}. Branches naming it: {near}. Pass --branch.")
        branch = hits[0]
    base = a.base or (git(fleet, "describe", "--tags", "--abbrev=0", "--match", "fleet-v*",
                          "--exclude", f"fleet-v{ver}", branch, check=False) or "").strip()
    if not base:
        sys.exit(f"no fleet-v* tag in {branch}'s history; pass --base")

    log = git(fleet, "log", "--reverse", "--format=%H%x1f%h%x1f%ad%x1f%an%x1f%s", "--date=short", f"{base}..{branch}")
    commits = [l.split("\x1f") for l in log.splitlines() if l]
    print(f"# RC audit: {branch} since {base}\n")
    print(f"- Commits: {len(commits)}")
    if len(commits) > 60:
        print(f"- WARNING: {len(commits)} commits. This looks like a full release cut from main, not a patch;"
              " a per-commit trim is not what this audit is for.")

    totals, kinds_seen = {}, {}
    blocks = []
    for full, short, date, author, subject in commits:
        numstat = git(fleet, "show", "--format=", "--numstat", "--no-renames", full).splitlines()
        files = []
        for line in numstat:
            parts = line.split("\t")
            if len(parts) == 3:
                files.append((parts[2], parts[0], parts[1]))
        cflags, kinds, areas = set(), set(), {}
        for path, add, dele in files:
            cflags |= flags_for(path)
            k = kind_of(path)
            kinds.add(k)
            if k == "code":
                areas[area(path)] = areas.get(area(path), 0) + 1
        for fl in cflags:
            totals.setdefault(fl, []).append(short)
        rest = kinds - {"changes"}
        if "code" in kinds:
            kind = "code"
        elif rest:
            kind = " + ".join(sorted(rest)) + " only"
        else:
            kind = "changes files only"
        kinds_seen.setdefault(kind, []).append(short)
        b = [f"## {short} {date} {author}: {subject}", "",
             f"- Kind: {kind}" + (f"; flags: {', '.join(sorted(cflags))}" if cflags else "")]
        if areas:
            b.append("- Code areas: " + ", ".join(f"{k} ({v})" for k, v in sorted(areas.items(), key=lambda x: -x[1])))
        if subject.startswith("Adding changes for Fleet"):
            b.append("- On main: changelog commit (main gets its own changelog PR)")
            pr, main_sha = None, None
        else:
            pr, main_sha, how = find_on_main(fleet, full, subject, main_ref, a.repo)
        if main_sha:
            verdict, delta = compare(fleet, full, main_sha)
            mshort = git(fleet, "log", "-1", "--format=%h %ad", "--date=short", main_sha).strip()
            via = f", matched by {how}" if how != "subject" else ""
            b.append(f"- On main: {mshort}" + (f" (PR #{pr}{via})" if pr else f" ({how}, PR not found)") + f": {verdict}")
            if delta:
                b.append("  ```diff")
                b += ["  " + l[:160] for l in delta]
                b.append("  ```")
        elif not subject.startswith("Adding changes for Fleet"):
            b.append(f"- On main: NOT FOUND" + (f" (looked for PR #{pr})" if pr else
                                                " (no PR number: pushed straight to the branch)")
                     + ": RC-only commit, read it closely")
        b.append("- Files:")
        b += [f"  - {p} (+{ad} -{de})" for p, ad, de in files]
        for path, _, _ in files:
            if path.startswith(CHANGES_DIRS):
                body = git(fleet, "show", f"{full}:{path}", check=False)
                if body is not None:
                    b.append(f"- {path}: " + " ".join(body.split()))
        blocks.append("\n".join(b))

    for fl in ("migration", "frontend", "go.mod", "helm chart", "fleetd"):
        print(f"- {fl}: " + (", ".join(totals[fl]) if fl in totals else "none"))
    print("- By kind: " + "; ".join(f"{k}: {', '.join(v)}" for k, v in kinds_seen.items()))
    print()
    print("\n\n".join(blocks))

    print("\n# changes/ files on the branch\n")
    server_changes = set()
    for d in CHANGES_DIRS:
        now = set((git(fleet, "ls-tree", "--name-only", f"{branch}:{d}", check=False) or "").split()) - {".keep"}
        if d == "changes/":
            server_changes = {d + n for n in now}
        before = set((git(fleet, "ls-tree", "--name-only", f"{base}:{d}", check=False) or "").split())
        carried = sorted(now & before)
        for name in sorted(now - before):
            body = " ".join((git(fleet, "show", f"{branch}:{d}{name}", check=False) or "").split())
            print(f"- {d}{name} [new]: {body}")
        if d != "changes/":
            # fleetd's changes files wait for the next fleetd release, so carrying them over is normal.
            if carried:
                print(f"- {d}: {len(carried)} more carried over from {base} (normal until the next fleetd release)")
            continue
        for name in carried:
            body = " ".join((git(fleet, "show", f"{branch}:{d}{name}", check=False) or "").split())
            print(f"- {d}{name} [CARRIED OVER from {base}: its code may have shipped there; find the commit"
                  f" before trusting the changelog]: {body}")

    print(f"\n# Issues in the {ver} milestone\n")
    out = run(["gh", "issue", "list", "-R", a.repo, "--milestone", ver, "--state", "all", "--limit", "100",
               "--json", "number,title,state,labels"], check=False)
    if out is None:
        print(f"- no milestone named {ver}, or gh failed")
    else:
        issues = json.loads(out)
        if not issues:
            print("- none")
        for i in issues:
            labels = [l["name"] for l in i["labels"]]
            flag = (" **OPEN: holds up Release-critical issues until closed or moved; check whether its fix ships"
                    " with Fleet**") if i["state"] == "OPEN" and {"~unreleased bug", "~release blocker"} & set(labels) else ""
            shown = [l for l in labels if l.startswith("~") or l in ("bug", "story")]
            print(f"- #{i['number']} {i['state']} [{', '.join(shown)}] {i['title']}{flag}")
            if "~timebox" in labels:
                # PRs tie themselves to a timebox with a mention, which shows in its timeline, not its comments.
                refs = run(["gh", "api", f"repos/{a.repo}/issues/{i['number']}/timeline", "--paginate", "--jq",
                            '.[] | select(.event=="cross-referenced") | .source.issue'
                            ' | select(.pull_request != null) | "#\\(.number) \\(.state) \\(.title)"'], check=False)
                for r in sorted(set((refs or "").splitlines())):
                    print(f"  - linked PR {r}")
        print("\nRead the comments of open bugs and timeboxes: a cherry-pick may still be on its way.")

    print(f"\n# PRs into {branch.removeprefix('origin/')}\n")
    out = run(["gh", "pr", "list", "-R", a.repo, "--base", branch.removeprefix("origin/"), "--state", "all",
               "--limit", "100", "--json", "number,title,state,mergedAt"], check=False)
    if out is None:
        print("- gh failed; list them by hand.")
        return
    prs = json.loads(out)
    if not prs:
        print("- none")
    for p in prs:
        print(f"- #{p['number']} {p['state']} {p['mergedAt'] or ''} {p['title']}")
    for p in prs:
        if p["title"].startswith("Adding changes for Fleet"):
            diff = run(["gh", "pr", "diff", str(p["number"]), "-R", a.repo], check=False) or ""
            files = re.findall(r"^diff --git a/(\S+)", diff, re.M)
            print(f"\n## Changelog PR #{p['number']}: files")
            print("\n".join(f"- {f}" for f in files))
            unused = sorted(server_changes - set(files))
            if unused:
                print("\n## changes/ files on the branch that the changelog PR doesn't use (an entry may be missing)\n")
                print("\n".join(f"- {f}" for f in unused))
            m = re.search(r"^diff --git a/CHANGELOG.md.*?(?=^diff --git|\Z)", diff, re.M | re.S)
            if m:
                print("\n## Changelog PR entries\n")
                print("\n".join(l[1:] for l in m.group(0).splitlines() if l.startswith("+") and not l.startswith("+++")))
            charts = re.findall(r"^diff --git a/charts/.*?(?=^diff --git|\Z)", diff, re.M | re.S)
            if charts:
                print("\n## Chart lines in the changelog PR (a version bump only means the Helm check can go)\n")
                for l in "\n".join(charts).splitlines():
                    if l[:1] in "+-" and not l.startswith(("+++", "---")):
                        print(f"    {l}")


if __name__ == "__main__":
    main()

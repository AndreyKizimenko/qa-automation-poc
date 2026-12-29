#!/usr/bin/env python3
"""Read, trim and verify a Fleet "Release QA: x.y.z" smoke ticket body.

  smoke_ticket.py fetch ISSUE OUT.md [--repo OWNER/NAME] [--force]
      Save the issue body to OUT.md (never overwrites a different backup unless --force) and print the
      title, last update, comment count and number of checks.
  smoke_ticket.py list BODY.md
      Every section's checks with a one-line summary of each table row, plus Progress/table mismatches.
  smoke_ticket.py trim BODY.md KEEP.json REMOVED.md OUT.md
      Keep only the checks named in KEEP.json, rows copied byte for byte, and insert REMOVED.md before
      "## Notes". KEEP.json: {"keep": {"<section>": ["<check>", ...]}, "drop_sections": ["<section>"]}.
      Sections named in neither are kept whole.
  smoke_ticket.py verify ORIGINAL.md PROPOSED.md [--published PUBLISHED.md]
      Prove the trim only removed things: every line outside the Removed checks section exists in the
      original. With --published, also compare what GitHub now holds with PROPOSED.md.

A check is a Progress line ("- [ ] Label") plus the table row whose first cell is the same label. The two
labels sometimes differ in their tail ("Baseline loadtest (minor releases only)" vs "Baseline loadtest -
minor releases only unless otherwise specified"), so they also match on the text before " (" or " - ".
"""
import json
import re
import subprocess
import sys

PROGRESS = re.compile(r"(?m)^- \[([ xX])\] (.+)\n")
ROW = re.compile(r"<tr>\s*<td>([^<]+)</td>.*?</tr>[ \t]*\n(?:[ \t]*\n)?", re.S)
REMOVED_HEADING = "## Removed checks"


def key(label):
    return re.split(r"\s+\(|\s+-\s+", label.strip(), maxsplit=1)[0].strip().lower()


def sections(body):
    """(preface, [(name, text)]) split on '### ' headings."""
    parts = re.split(r"(?m)^(?=### )", body)
    return parts[0], [(p.splitlines()[0][4:].strip(), p) for p in parts[1:]]


def checks_of(text):
    return [m.group(2).strip() for m in PROGRESS.finditer(text)]


def rows_of(text):
    return [(m.group(1).strip(), m.group(0)) for m in ROW.finditer(text)]


def matches(label, wanted):
    return label in wanted or key(label) in {key(w) for w in wanted}


def summary(row_html):
    cells = re.findall(r"<td>(.*?)</td>", row_html, re.S)
    if len(cells) < 2:
        return ""
    text = re.sub(r"<[^>]+>", "", cells[1]).strip()
    first = next((l.strip() for l in text.splitlines() if l.strip()), "")
    return first[:140]


def cmd_fetch(args):
    repo = "fleetdm/fleet"
    if "--repo" in args:
        repo = args[args.index("--repo") + 1]
    force = "--force" in args
    issue, out = [a for a in args if not a.startswith("--") and a != repo][:2]
    raw = subprocess.run(["gh", "issue", "view", issue, "-R", repo, "--json",
                          "title,body,updatedAt,comments,labels,milestone,state"],
                         capture_output=True, text=True, check=True).stdout
    data = json.loads(raw)
    body = data["body"]
    try:
        old = open(out).read()
        if old != body and not force:
            sys.exit(f"{out} exists and differs from the live body; not overwriting the backup (use --force,"
                     f" or fetch to another file and diff them)")
    except FileNotFoundError:
        pass
    open(out, "w").write(body)
    n = len(PROGRESS.findall(body))
    print(f"{data['title']} | {data['state']} | updated {data['updatedAt']} | comments {len(data['comments'])}"
          f" | milestone {(data.get('milestone') or {}).get('title', 'none')} | checks {n}")
    if REMOVED_HEADING in body:
        print("NOTE: the body already has a Removed checks section (trimmed before).")


def cmd_list(args):
    body = open(args[0]).read()
    _, secs = sections(body)
    for name, text in secs:
        checks, rows = checks_of(text), rows_of(text)
        if not checks and not rows:
            print(f"### {name} (no checks)")
            continue
        print(f"### {name} ({len(checks)} checks)")
        row_by = {lbl: html for lbl, html in rows}
        for c in checks:
            html = row_by.get(c) or next((h for l, h in rows if key(l) == key(c)), None)
            note = "" if c in row_by else (" [row label differs]" if html else " [NO TABLE ROW]")
            print(f"- {c}{note}: {summary(html) if html else ''}")
        for lbl, _ in rows:
            if not matches(lbl, checks):
                print(f"- (row without a Progress line) {lbl}")


def cmd_trim(args):
    body_path, keep_path, removed_path, out_path = args[:4]
    body = open(body_path).read()
    if REMOVED_HEADING in body:
        sys.exit("this body already has a Removed checks section; trim the original backup instead")
    cfg = json.load(open(keep_path))
    keep = {k: list(v) for k, v in cfg.get("keep", {}).items()}
    drop = set(cfg.get("drop_sections", []))
    removed = open(removed_path).read().strip() + "\n\n"

    preface, secs = sections(body)
    names = {n for n, _ in secs}
    unknown = (set(keep) | drop) - names
    if unknown:
        sys.exit(f"unknown sections in {keep_path}: {sorted(unknown)}; the ticket has {sorted(names)}")
    both = set(keep) & drop
    if both:
        sys.exit(f"sections both kept and dropped: {sorted(both)}")

    out, problems = [preface], []
    for name, text in secs:
        if name in drop:
            tail = re.search(r"(?m)^## ", text)  # e.g. "## Notes" after the last section
            if tail:
                out.append(text[tail.start():])
            continue
        if name not in keep:
            out.append(text)
            continue
        wanted = keep[name]
        for w in wanted:
            if not any(matches(c, [w]) for c in checks_of(text)):
                problems.append(f"{name} / {w}: no Progress line")
            if not any(matches(l, [w]) for l, _ in rows_of(text)):
                problems.append(f"{name} / {w}: no table row")
        text = PROGRESS.sub(lambda m: m.group(0) if matches(m.group(2).strip(), wanted) else "", text)
        text = ROW.sub(lambda m: m.group(0) if matches(m.group(1).strip(), wanted) else "", text)
        out.append(text)
    if problems:
        sys.exit("labels in KEEP.json that the ticket doesn't have (copy them from `list`):\n  " + "\n  ".join(problems))

    result = "".join(out)
    if "\n## Notes" in result:
        result = result.replace("\n## Notes", "\n" + removed + "## Notes", 1)
    else:
        print("WARNING: no '## Notes' heading; Removed checks appended at the end")
        result = result.rstrip("\n") + "\n\n" + removed
    open(out_path, "w").write(result)
    print(f"wrote {out_path}")
    cmd_verify([body_path, out_path])


def strip_removed(text):
    return re.sub(rf"(?ms)^{re.escape(REMOVED_HEADING)}\n.*?(?=^## Notes|\Z)", "", text)


def norm(text):
    return [l.rstrip() for l in text.replace("\r\n", "\n").strip("\n").split("\n")]


def cmd_verify(args):
    published = None
    if "--published" in args:
        i = args.index("--published")
        published = args[i + 1]
        args = args[:i] + args[i + 2:]
    orig, prop = open(args[0]).read(), open(args[1]).read()
    ok = True

    # A ticket already in progress has ticked boxes; ticking isn't adding text.
    unticked = lambda l: re.sub(r"^(\s*- )\[[xX]\]", r"\1[ ]", l)
    original_lines = {unticked(l) for l in norm(orig)}
    added = [l for l in norm(strip_removed(prop)) if unticked(l) not in original_lines]
    print(f"lines not in the original (outside Removed checks): {len(added)}")
    for l in added[:10]:
        print(f"  + {l[:150]}")
    ok &= not added

    _, secs = sections(prop)
    total = 0
    for name, text in secs:
        checks, rows = checks_of(text), rows_of(text)
        total += len(checks)
        for c in checks:
            if not any(matches(l, [c]) for l, _ in rows):
                print(f"  {name} / {c}: Progress line without a table row")
                ok = False
        for l, _ in rows:
            if not matches(l, checks):
                print(f"  {name} / {l}: table row without a Progress line")
                ok = False
        if not checks and rows:
            ok = False
    print("sections:", ", ".join(f"{n} ({len(checks_of(t))})" for n, t in secs))
    print(f"checks: {total} (was {len(PROGRESS.findall(orig))})")
    for tag in ("tr", "table"):
        o, c = prop.count(f"<{tag}>"), prop.count(f"</{tag}>")
        if o != c:
            print(f"  unbalanced <{tag}>: {o} open, {c} close")
            ok = False
    if prop.count(REMOVED_HEADING) != 1:
        print(f"  '{REMOVED_HEADING}' appears {prop.count(REMOVED_HEADING)} times")
        ok = False
    elif "## Notes" in prop and prop.index(REMOVED_HEADING) > prop.index("## Notes"):
        print("  Removed checks comes after Notes")
        ok = False

    if published:
        pub = open(published).read()
        same = norm(pub) == norm(prop)
        print(f"published body matches the proposal: {same}")
        ok &= same
    print("OK" if ok else "PROBLEMS FOUND")
    if not ok:
        sys.exit(1)


def main():
    if len(sys.argv) < 2 or sys.argv[1] not in ("fetch", "list", "trim", "verify"):
        sys.exit(__doc__)
    {"fetch": cmd_fetch, "list": cmd_list, "trim": cmd_trim, "verify": cmd_verify}[sys.argv[1]](sys.argv[2:])


if __name__ == "__main__":
    main()

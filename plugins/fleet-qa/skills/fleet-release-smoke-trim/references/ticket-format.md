# The trimmed ticket

The format started with 4.92.1 (fleetdm/fleet#53908). The trim changes three things in the body and
nothing else:

1. **Progress lists and tables** lose the removed checks. A kept Progress line and its table row stay
   byte for byte, ticked boxes included. A section with nothing left goes whole (heading, Progress,
   table).
2. **`## Removed checks`** goes right before `## Notes`: an intro paragraph, a reasons table, and the
   Kept line.
3. Nothing else moves. The Goal, reference data, Prerequisites and Notes stay as they are.

`smoke_ticket.py trim` does 1 and 2 from `keep.json` and `removed.md`; `verify` proves 3.

## keep.json

Labels are the Progress labels exactly as `smoke_ticket.py list` prints them. List only the sections that
lose something: a section named in neither list is kept whole.

```json
{
  "keep": {
    "Orchestration": ["Update flow", "GitOps and generate-gitops"],
    "Apple at Work": ["MDM enrollment flow", "MDM migration flow", "OS settings", "Setup experience", "iOS/iPadOS", "Fleet Free"],
    "Power to PC": ["Conditional access"],
    "All product groups": ["Release-critical issues (Ready for release)", "Migration test", "Trivy scan"]
  },
  "drop_sections": ["BYOD", "Auto Patching", "Supply Chain"]
}
```

## removed.md

```markdown
## Removed checks

<version> is built on <base version> as a patch (<N> commits). It contains <K> changes: <each change in a
few plain words, with its public issue number when it has one>. The other commits <docs / fleetdm.com /
tests / dev tools>. There are <no database migrations | N database migrations>, <no | some> frontend
changes, <no | some> `go.mod` changes, and no Helm chart changes besides the version bump. The checks
below were removed; each row gives the reason.

| Section | Removed check | Reason |
|---|---|---|
| <Section> | <Check> | No <area> changes. |
| <Section> | All checks (<every check, comma-separated>) | No <area> changes. |
| <Section> | <Check>, <Check>, <Check> | No <area>, <area>, or <area> changes. |
| All product groups | Baseline loadtest | <version> is a patch of <base version>. |
| All product groups | Migration loadtest | <version> is a patch of <base version>. |
| All product groups | Helm chart | Only the version bump since <base version>. |

**Kept because they're relevant:** <Check> (<the change that reaches it>). <Check>, <Check>, and <Check>
(<the shared change>). <Check>, <Check>, and <Check>.
```

Rules for the words:

- **Reasons only.** The Kept line says why a check stays, never what to test in it: no "also check",
  "use an MSI", "trimmed to Okta", "repeat with". The checks are a fixed regression set; the changes
  themselves are QA'd on their own tickets. A changed area with no check goes to the user in chat, not
  into the ticket.
- One reason per removed row, in the shape "No <area> changes." Group a section's checks into one row
  when one reason covers them ("All checks (…)" when the whole section goes).
- Order the table by the ticket's section order, All product groups last.
- Name every removed check, so the "X of Y tasks" drop can be read back from the table.
- The always-kept checks (Release-critical issues, Migration test, Trivy scan, and the rest in
  `area-hints.md` § Defaults) close the Kept line without a reason.

## Public ticket

fleetdm/fleet is public, and so is this body. A fix that came from a private report (a security
advisory, a customer case) is described by what it changes in the release's own changelog words or more
generally ("SCEP request handling", "one fix tracked on a private ticket"), never as a vulnerability,
never with a private issue number, advisory text, customer name or instance URL. Leave it out of the
intro's issue numbers.

## Example: 4.96.1 (fleetdm/fleet#62063)

8 commits, 54 checks → 12. The intro:

> 4.96.1 is built on 4.96.0 as a patch (8 commits). It contains 5 changes: viewing the Recovery Lock
> password when Fleet knows it (#56769), logging the Recovery Lock activity after a Mac re-enrolls
> (#59713), SCEP request handling, ACME endpoint handling, and connecting Google conditional access on a
> read-only proof (#60715). The other commits change fleetdm.com and the Google conditional access mock
> server. There are no database migrations, no frontend or `go.mod` changes, and no Helm chart changes
> besides the version bump. The checks below were removed because nothing in the release touches them.

Rows from its table:

| Section | Removed check | Reason |
|---|---|---|
| Orchestration | Fleet Free | No Free changes. Google conditional access is Premium-only, and its Free path didn't change. |
| Apple at Work | Token & Certificate Renewals | No APNs or ABM token changes. |
| Power to PC | Manual enrollment, Autopilot enrollment, MDM migration flow, OS settings, Disk encryption, OS updates, Certificate Authorities, Managed local account, Reset, Fleet Free | No Windows MDM, certificate authority, or local account changes. |
| BYOD | All checks (BYOD enrollment, Company-owned enrollment, OS settings, Certificates, Setup experience & zero-touch enrollment, Software, Lock, Unenroll, Wipe, & Clear passcode, Custom MDM commands, Fleet Free) | No Android changes. |

Its Kept line:

> **Kept because they're relevant:** Update flow (the upgrade every release takes). GitOps and
> generate-gitops (GitOps applies the Google conditional access settings, and how it re-sends them
> changed). MDM enrollment flow, MDM migration flow, Setup experience, and iOS/iPadOS (Apple MDM
> enrollment certificates go through the changed SCEP and ACME handling, Recovery Lock is set again
> after a Mac re-enrolls, and Google conditional access is for iPhones and iPads). OS settings and Apple
> at Work Fleet Free (viewing the Recovery Lock password changed and moved to Premium-only code).
> Conditional access (Okta conditional access certificates go through the changed SCEP handling).
> Release-critical issues, Migration test, Cloud migration tests, and Trivy scan.

(Under today's rules this trim would also keep Host flow, My device page and Auto Patching Fleet Free:
`getHostDetails` runs the changed Recovery Lock status query for every Mac. After this was applied, the
QA lead removed Cloud migration tests by hand: it can't run on a Fleet 4 patch. Today the row goes in the table as "| All product groups | Cloud migration tests | Cloud migrations
can't run on a Fleet 4 patch. |", and the Kept line ends with "Release-critical issues, Migration test, and
Trivy scan.")

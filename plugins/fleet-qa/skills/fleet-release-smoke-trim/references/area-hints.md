# Area hints: which checks a change reaches

Learned from the 4.93.1, 4.94.1, 4.96.0 and 4.96.1 trims. They are where to look, not verdicts: confirm
each against the diff (grep the callers of what changed), and check the ticket's own rows, because the
template gains and renames checks between releases.

A check whose flow runs changed shared code stays even when that code isn't what the check is mainly
about, unless the check only passes through it as setup (see SKILL.md, "Setup steps don't count"). Name
the shared path in the Kept line so the reason is visible.

## Defaults (All product groups and the upgrade)

| Check | Default | Why |
|---|---|---|
| Update flow | keep | Every release is an upgrade from the last one. |
| Release-critical issues (Ready for release) | keep | Release gate, not a feature check. |
| Migration test | keep | The DB upgrade test runs from several old versions to the RC, migrations or not. |
| Trivy scan | keep | Scans the RC image, whatever changed. |
| Cloud migration tests | remove on a Fleet 4 patch ("Cloud migrations can't run on a Fleet 4 patch."); keep from Fleet 5 on | The cloud migration environments can't run a Fleet 4 patch (the QA lead, 4.96.1). |
| Baseline loadtest, Migration loadtest | remove on a patch ("<v> is a patch of <base>.") | Minor releases only, says the template. A x.y.0 cut as `rc-patch-…` (4.96.0) counts as a patch only if the user says so: ask. |
| Helm chart | remove when `charts/` only has the changelog PR's version bump ("Only the version bump since <base>.") | Any other chart or values change keeps it. |

## Fleet Free rows

A section's Fleet Free check stays when a feature it lists as Free changed, or when a changed feature's
license gate changed (a branch on `IsPremium()`, an `ErrMissingLicense`, code moving between `server/`
and `ee/`). It goes when the changed feature is Premium-only and its Free path returns before the
changed code (`planVerifiedGoogleConditionalAccess` returns nil on Free, for example).

## Code areas

**Apple MDM enrollment certificates.** `server/service/mdm_scep.go`, `server/mdm/scep/**`,
`server/mdm/acme/**`, the enrollment profile and check-in code (`server/service/apple_mdm.go`,
`server/mdm/nanomdm/**`). Every Apple enrollment runs them: MDM enrollment flow, MDM migration flow
(turning MDM back on re-enrolls), Setup experience (ADE), iOS/iPadOS (ADE, OTA, account-driven), and
Apple at Work Fleet Free (host enrollment is Free). Token & Certificate Renewals is about the APNs
certificate and ABM token, not device identity certificates: it stays only for changes to those. Its
"ADE hosts can enroll" step is setup that MDM enrollment flow and Setup experience already cover.

**Apple MDM commands.** Command queue and results (`RetrieveNextCommand`, `apple_mdm_cmd_results.go`,
`server/mdm/nanomdm/**`): MDM enrollment flow (runs commands), OS settings (profile delivery), Apple at
Work Fleet Free (profile delivery is Free). Turning MDM off (`MDMTurnOff`, CheckOut): MDM migration flow,
iOS/iPadOS (its Turn off MDM step).

**macOS settings.** Recovery Lock lives in Controls > OS settings > Passwords: OS settings, plus the
enrollment rows when re-enrollment handling changed. FileVault: Disk encryption (macOS). Minimum OS and
OS updates: OS updates (macOS).

**Conditional access.** Okta: Fleet's own SCEP server in `ee/server/service/condaccess/` issues the
certificates: Power to PC Conditional access (macOS has no check). Entra (Microsoft compliance partner):
`*conditional_access_microsoft*` and fleetd's `orbit/pkg/entratoken/`: Power to PC Conditional access,
plus Reset when Entra re-enrollment changed. Google
(`server/service/conditional_access_google*`): Premium-only, for iPhone, iPad and company-owned Android
sign-in (the sync crons register those devices, Android with its own retry cron); it is configured
through `PATCH /config` and GitOps, so GitOps and generate-gitops and iOS/iPadOS, plus BYOD Company-owned
enrollment when the sync or device-registration code changed; Orchestration
Fleet Free only if its Free path or `GET /config` changed; Host flow and the Android unenroll path only
if the code they call to unmark devices changed.

**Windows MDM.** Enrollment uses WSTEP (`server/mdm/microsoft/**`), not SCEP: a change to Fleet's SCEP
servers doesn't reach Manual or Autopilot enrollment. Certificate Authorities (DigiCert, NDES, Okta
Dynamic SCEP, Smallstep, custom SCEP) runs Fleet's proxy and CA clients (`ee/server/service/scep/`,
`ee/server/service/digicert/`), not Fleet's own SCEP servers.

**fleetd host identity certificates.** `ee/server/service/hostidentity/`: no check covers them. Tell the
user.

**Android.** `server/mdm/android/**` and the Android parts of `server/service` and `ee/server/service`:
map by feature to the BYOD checks (enrollment, OS settings for `.json` profiles, Certificates, Setup
experience & zero-touch, Software, Lock/Unenroll/Wipe, Custom MDM commands). Setup-experience app delivery
(`makeAndroidAppsAvailableForHost` in `server/worker/software_worker.go`) runs only from
`runAndroidSetupExperience`, so it reaches Setup experience & zero-touch, not Software.

**Hosts and the end user.** Host deletion (`deleteHosts`): Host flow. Device endpoints and the My device
page (`server/service/devices.go`, `frontend/pages/hosts/details/DeviceUserPage`): My device page and
Auto Patching Fleet Free.

**Orchestration.** Sessions, SSO, MFA: Login flow. SCIM (`ee/server/scim`, `server/service/scim*`): IdP
Provisioning. Packs, osquery scheduling and results logging (`server/logging`, `server/service/osquery*`):
Packs flow, Log destination flow. `PATCH /config`, GitOps and `generate-gitops` (`server/service/appconfig.go`,
`ee/server/service/teams.go`, `cmd/fleetctl/fleetctl/gitops.go`, `generate_gitops.go`): GitOps and
generate-gitops, and every feature whose settings travel through them.

**The host activity queue.** Scripts, software installs and uninstalls, App Store app installs and
Linux/Windows lock and wipe (which run as scripts) all wait in `upcoming_activities` and start through
`activateNextUpcomingActivity` and its batch form (`server/datastore/mysql/activities.go`). The script
result lookup (`getHostScriptExecutionResultDB`) reads the status of scripts, lock and wipe. A change to
either reaches Scripts, Software, Fleet-maintained apps, Setup experience (macOS installs and script),
Manual and Autopilot enrollment (Windows setup experience installs), iOS/iPadOS (App Store installs)
and Lock & Wipe. Changes to how one kind gets queued (the GitOps software apply, policy automations)
reach fewer checks: follow the callers.

**Host details.** The host details load, its reports query and the My device page share
`server/service/hosts.go` and `devices.go`: Host flow, My device page, and Auto Patching Fleet Free (host
details page). Anything `getHostDetails` calls for every host of a platform counts too, a feature's
status query included (the Recovery Lock status runs for every Mac when Apple MDM is on: the QA lead
kept all three for that on 4.96.1). Report flow creates, edits, runs and deletes reports and never opens host details, so a
change only to a host's Reports tab is a close call: keep it and name it in chat.

**Auto Patching and Supply Chain.** Reports: Report flow. Scripts: Scripts. Software installers and
self-service: Software. `ee/maintained-apps/**`: Fleet-maintained apps. `server/vulnerabilities/**`:
Vulnerabilities. Lock and wipe endpoints: Lock & Wipe (and the Android lock row). LUKS escrow: Disk
encryption (Linux).

## Not part of the Fleet release

- `website/**`: fleetdm.com deploys from `main`, so a website commit on the RC branch changes nothing in
  the release (and may differ from main, as #61151's allowlist did).
- `tools/**` and `cmd/*` other than `fleet`, `fleetctl`, `osquery-perf`: dev tools and mocks.
- `docs/`, `articles/`, `handbook/`, and test-only commits.
- `changes/` files carried over from the base tag. A fix that shipped in the previous release can still
  show up in this release's changelog PR (4.96.1's listed two Entra fixes that shipped in 4.96.0): it is a
  changelog problem to tell the user about, not a change to keep checks for.

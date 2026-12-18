# Component Objects

This directory contains component objects — classes that wrap reusable UI
widgets that appear on multiple pages (tables, filter modals, navigation,
dropdowns, etc.). Page objects compose components rather than redeclaring
their locators.

## When to make a component

**Make a component** when one of these is true:

- The widget appears on 2+ pages (DataTable, Navbar — appear everywhere)
- The widget is a self-contained interaction (FilterModal, dropdowns)
- Multiple page objects would otherwise duplicate the same locators

**Don't make a component** for:

- One-off page-specific buttons (those live directly on the page object)
- Trivial wrappers around a single `getByRole` call (just use the locator)

## Contract

Same shape as pages — constructor takes `Page` (or, for a widget that lives
inside a modal or form, the container it's scoped to: `TargetLabelSelector`,
`DataSet`, `TeamDropdown`'s optional `root`), exposes `readonly` locators, and
provides action methods for interactions. No side effects in the constructor.

```ts
import { Page, Locator, expect } from '@playwright/test';

export class MyWidget {
  readonly page: Page;
  readonly trigger: Locator;
  readonly output: Locator;

  constructor(page: Page) {
    this.page = page;
    this.trigger = page.getByRole('button', { name: 'Open' });
    this.output = page.getByRole('textbox', { name: 'Result' });
  }

  async open() {
    await this.trigger.click();
    await expect(this.output).toBeVisible();
  }
}
```

## Current components

| Component | Used on | Purpose |
|-----------|---------|---------|
| `Navbar` | Every authenticated page | Top nav: Hosts / Controls / Software / Reports / Policies, user menu, sign-out |
| `DataTable` | Every list page | `<table>` rows, primary-link first row, cell lookup by column, one column's texts in row order (`columnTexts`), empty state; `new DataTable(page, scope)` for one of several tables on a page (the CVE page's two cards) |
| `ContentList` | Profiles, Certificates, Scripts library, Scripts batch progress | `<li>` lists with timestamps (not `<table>`) |
| `Pagination` | Most paginated lists | Next / Previous controls; asserts the first row's link text changes (the whole row's text on a table with no links, like Labels) |
| `FilterModal` | Software Titles, Software Versions, Host Details > Software | "Add filters" modal: the Types picker (`typeCheckbox(name)`, `selectTypes(names)` leaves exactly those ticked; types go by their category-first display names, e.g. "App (macOS)", "Package (deb)"), the Vulnerable software switch (`vulnerableSwitch`, `applyVulnerable()` — picked by its `.fleet-slider__wrapper`'s "Vulnerable software" text, since it has no accessible name and premium shows an **AI tools** switch beside it), and on premium the severity controls under **Advanced** (`showAdvanced()`, `severityOptions()`) |
| `LabelFilter` | Hosts list | Label-scoped host filter (react-select v5 trigger). `openMenu()` waits for the menu's "Filter by label name" box (`searchBox`), beside which a role that may add labels gets `addLabelButton`; `selectLabel(name)` types the name up to its first space and picks the exact option; `selected` is the platform or label the closed control shows the list filtered by |
| `StatusFilter` | Hosts list | Online / offline / new status filter |
| `TeamDropdown` | Most pages; Save as new's "Fleet" field | Team / fleet picker in the page header, or scoped to a container for the same dropdown as a form field |
| `CommandPalette` | Every authenticated page (rendered by `CoreLayout`) | Fleet spotlight (⌘/Ctrl + K). cmdk supplies real roles — `dialog` / `combobox` / `listbox` / `option` / `group` — so rows and groups are role-addressed; only the Radix backdrop and the fleet chip fall back to classes. Resolves the platform modifier at runtime (Cmd on macOS, Ctrl on CI) |
| `PlatformDropdown` | `/software/add/app-store` | Apple-vs-Android selector for the App Store add-software form (react-select v5) |
| `fleetModal(page, title)` (`Modal.ts`) | Any modal of Fleet's `Modal` component | The modal whose header holds `title`: Fleet's `Modal` has no `role="dialog"` and no heading, so the container class (`modal__modal_container`) lives here, and the title is matched in `.modal__header`, not anywhere in the modal. A page object keeps a `Locator` field built with it; lint (`suite/modal-in-component`) refuses the class anywhere else in `pages/` |
| `modalCloseButton(modal)` / `modalDismissButton(modal)` (`Modal.ts`) | Any modal of Fleet's `Modal` component | The modal's own Close button (in `.modal__content`, usually its footer) / the ✕ in its header, which `Modal` labels "Close dialog". Close a modal through one of these, so a rename of either is one line |
| `setSlider(toggle, on)` / `pickRadio(scope, name)` (`formControls.ts`) | Any of Fleet's `Slider` switches / `Radio` fields | `setSlider` waits for the switch, reads `aria-checked`, clicks only when it differs and waits for the new state (the switch has no accessible name: the caller finds it). `pickRadio` clicks the `<label>` wrapping the hidden input, with the `has` locator rooted at the page, and waits for the radio to read checked |
| `ReactSelect` / `ActionsMenu` / `exactText` (`dropdowns.ts`) | A `DropdownWrapper` dropdown (react-select, prefix `react-select`) / a table row's Actions menu (`ActionsDropdown`, prefix `actions-dropdown-select`) | `new ReactSelect(container).select(label)` opens the visible control (react-select's combobox is a hidden dummy input), picks the `dropdown-option` whose whole text is `label`, and waits until `.react-select__single-value` shows it; `control` and `value` are its locators. `new ActionsMenu(row).choose(action)` hovers the row, clicks the nameless control through `clickHoverAction`, and picks the option by its whole text. `exactText(text)` is the escaped, anchored pattern both use. Lint (`suite/react-select-in-component`, `suite/actions-menu-in-component`) refuses their classes elsewhere in `pages/` |
| `ButtonMenu` (`dropdowns.ts`) | A menu `ActionsDropdown` opens from a button of its own: the `primary` variant (Host details' Actions, Users' Add user) and the icon trigger (the Hosts page's settings gear) | `new ButtonMenu(trigger)`; `open()` clicks the trigger and waits for `aria-expanded` and the options, `pick(label)` picks from the open menu and waits for it to close, `choose(label)` is both. `option(label)` matches an option's label with or without its help text (Add user's), for `toBeVisible()` / `toHaveCount(0)`. `pick` clicks again while the menu stays open: since fleetdm/fleet#61901 a click made as the menu appears can land beside the option (the first press focuses react-select's hidden input, and the page scrolls to it), and nothing is chosen. `HostDetailsPage.runAction` / `openActions` / `pickAction`, `HostsListPage.settingsMenu` and `UsersPage.addUserMenu` are built on it |
| `SqlEditor` | The SQL editor on a report's or a policy's form | The `.sql-editor` whose Ace textarea isn't `readonly` (the schema sidebar's example shares the wrapper); `set(sql)` writes through Ace (`setAceValue`) and waits until it shows, `text()` reads it, `blur()` focuses and leaves it (Fleet validates the SQL on blur, not on load); `root`, `content`, `textarea` are its locators. Lint (`suite/sql-editor-in-component`) refuses the class elsewhere in `pages/` |
| `Toast` | Anywhere a CRUD action confirms via a Sonner toast | Anchors on `role="alert"` narrowed by `.toast-notification__card--{success,error}`; has `expectSuccess` / `expectError`, and `dismissAll` to clear earlier cards before an action whose own card (or a link inside it) the test then reads |
| `FileUploader` | Bootstrap package, setup-experience run script, scripts library, setup assistant, custom packages, Integrations (not profiles — their uploader is `upload-profile`, on `ConfigurationProfilesPage`) | Wraps Fleet's `<input id="upload-file">`; handles auto-submit and manual-submit pages. `expectInlineError(text)` reads the error Fleet shows in place of the uploader card's title (a refused drop, or a picked file the page rejects, e.g. the Custom package form's "File type isn't supported") |
| `SoftwareInstallerCard` | `/software/titles/:id` | The Library section's installer accordion row; exposes the active row, its pin-state badges (Latest / Pinned / Major version), its Edit / Download / Delete actions ("Edit version" / "Delete version" on a per-version row, "… software" otherwise), and on a multi-version App Store row the **Edit version** icon (`editVersionButton`); the delete modal reads Delete version / software by title type; `scopeBadge` / `openScopeEditor()` opens Edit from the label-scope badge whether it reads "All hosts" or a label count |
| `DataSet` | Detail pages + side panels (host vitals, My device, policy details, my-account) | Fleet's `<dt>`/`<dd>` term-value pairs, which carry no role — looks up a value by its term (`value`), or reads every pair in scope (`entries`, which `helpers/my-device.ts` compares across two pages). Construct with a scoped container |
| `AddHostsModal` | Hosts list | The "Add hosts" modal; its Advanced tab and "Plain osquery" reveal expose the certificate / enroll-secret / flagfile downloads |
| `EnrollSecretModal` | Hosts list (gear → Enroll secrets, `?manage_enroll_secrets=1`), fleet settings | *Manage enroll secrets* plus its *Add secret* editor and *Delete secret* confirmation. Every action takes the secret's value (`rowFor`, `copy`, `delete`) — no first-row shortcut, since a wrong-row delete on the global list stops the simulations re-enrolling. `expectLoaded(n)` waits out the empty state the modal flashes before its list arrives. `rowControls(row)` is for reading gated state. `HostsListPage.enrollSecrets` holds one |
| `AccessDenied` | Any route a role is guarded from (`/policies/new`, Controls, …) | Fleet's 403 page: the "403" heading and "Access denied.". `expectAt(path)` opens a path and asserts the role was turned away |
| `TransferHostModal` | Hosts list bulk-select bar, host Actions menu | Fleet picker for moving hosts between fleets (and back to Unassigned) |
| `UpdateEndUserModal` | Host details → User card | *Add user* / *Edit user*: the one *Username (IdP)* field and Save; saving it empty removes the user. On free it shows the Fleet Premium message instead |
| `RunScriptBatchModal` | Hosts list → select hosts → *Run script* (`HostsListPage.runScriptBatchModal`) | Pick a library script (`pickScript`, hover-revealed), then `runNow`, or `chooseSchedule` + `submitSchedule(date, time)` (UTC; the Date / Time fields appear only once *Schedule for later* is picked, and Fleet's radio input is hidden, so the label takes the click). Both clear earlier toasts first, so `showScriptActivity` / `showSchedule` follow this run's link |
| `ScriptPreviewModal` | A batch's details page → *Show script* (`ScriptBatchDetailsPage.preview`) | Fleet's `ScriptDetailsModal`: a library script's content, read-only. From a batch it's titled "Script details" and its header's ✕ is the only way out (no footer). Not the suite's `ScriptDetailsModal`, which is one *execution's* result. `expectContent()` compares the shown script with `normalizeScript` |
| `CertificatesCard` | Host details → Details (`HostDetailsPage.certificates`) | The certificates a real Apple or Windows host reports from its keychains — Fleet mounts the card only when the host reports one, so a simulation never shows it. Scoped by its `certificates-card` class; `row(commonName)`, `cell(commonName, column)`, `waitForReady()`, and the *View details* modal via `openDetails()` / `detailsValue(section, title)` / `closeDetails()` |
| `RunScriptModal` | Host details → Actions → *Run script* (`HostDetailsPage.runScriptModal`) | The library scripts that apply to the host, one row per script with its latest run's `RunScriptStatus` (`Ran` / `Pending` / `Error`); `run(scriptName, hostName)` goes through the *Run script?* confirmation, `showRunDetails(scriptName)` opens the run's `ScriptDetailsModal`, `close()` clicks the header ✕, the only close control (no footer; the ✕ has no accessible name, so `modal__ex` is its handle) |
| `ScriptDetailsModal` | Host Past activity, *Run script* → *Show run details* (`HostDetailsPage.scriptDetailsModal`) | One script *execution's* result: the status line (exit code, timeout, or "will run when the host comes online") and the recorded output. Not `ScriptPreviewModal`, which is a library script's content |
| `RecoveryLockPasswordModal` | Host Actions → Show Recovery Lock password | The escrowed password (masked, *Show secret*), the auto-rotation banner, *Rotate password*. Opening it is a view: Fleet logs it and schedules a rotation |
| `EditSoftwareModal` | `/software/titles/:id` Library accordion | The edit-package form. Titled "Edit version" on premium custom packages and "Edit software" otherwise; the App Store Edit version modal shares the first title, so the container is scoped by its `.edit-software-modal` class. Also owns Advanced options — the four Ace editors, told apart by their wrapper ids, plus `normalizeScript` for comparing what they render against what the API stored, and `setScript()` to rewrite one. `setTarget()` scopes the package through its `TargetLabelSelector`, replacing any scope it had; `save({ confirm })` takes the way Fleet must save, and fails on the other: `true` for an edit that reaches the hosts, which asks *Save changes?* (confirmed here), `false` for Self-service or categories alone, which saves without asking |
| `EditAppearanceModal` | `/software/titles/:id` summary card | Fleet's `EditIconModal`: custom icon + display name behind one Save. The file control swaps between an empty uploader and a staged-file card, so it targets `input[type="file"]` rather than a fixed id |
| `VersionsModal` | `/software/titles/:id` summary card + accordion badge | Version pinning for Fleet-maintained apps: latest / exact / major-version radios. `pinTargetLabel` and `pinTargetApiValue` map a target to its radio label and to the `version` value Fleet stores |
| `SelectReportModal` | Host Actions → Live report | Lists the reports the host's fleet can run; picking one navigates to its edit screen with the host pre-targeted |
| `TargetsInput` | The manual label form's Hosts field (`LabelsPage.hostPicker`); a live report's or policy's Select targets page (`ReportLivePage.hostPicker`) | Fleet's host picker: a search box over one table. With no search, the table lists the selected hosts, each with a Remove button; with one, the hosts the search found that aren't selected, then the selected ones it matches, still with Remove. `add(name)` searches by display name, clicks the result once the table has settled (a row doesn't react while a search loads) and waits for the search to clear and the host to be listed as selected; `remove`, `selectedRow` / `addableRow` / `row`, `selectedNames`, `searchFor`. The table has no accessible name, so its wrapper's class is the handle |
| `TargetLabelSelector` | The Add / Edit profile page's **Edit targets** modal, Save policy, Save report, Edit software (premium) | Fleet's label target: All hosts / Custom, then either the tabbed Include (Any / All) and Exclude lists (profiles, declarations, policies — Exclude has its own Any / All on a policy) or, via `scope()`, the react-select v1 dropdown of Include any / Include all / Exclude any (software, reports). A tab's name gains " check" once it holds a label. Constructed on the modal or form that owns it. Radios are hidden inputs, so a choice clicks the `<label>` wrapping the radio — with a page-rooted `has`, since a `has` locator carrying the container's chain matches nothing |
| `PolicyAutomationsFields` | Policies list → a row's Automation cell (*Manage automations* modal); also rendered by the policy form and the Save policy modal | One policy's automation, which Fleet allows one of: the **Automation** dropdown (`chooseAutomation`, `expectAutomation` and `option`, by Fleet's `automation_type` value; the webhook or ticket option's label follows the scope's settings; `expectOptionDisabled` and `optionTooltip`, the reason Fleet gives on hover for a disabled option), the Software / Script picker the choice opens (`installSoftware`, `runScript`, `selectedValue`; react-select v5, each found as the `dropdown-wrapper` holding its named combobox, options carrying `dropdown-option`) and the *Continuous* checkbox, for software and script only. A fleet policy's dropdown offers every type (`FLEET_POLICY_AUTOMATION_OPTIONS`); a global one's, and every policy's on free, only None and the webhook or ticket option |
| `SoftwareDeploySelector` | Title → Actions → Deploy (on `SoftwareTitleDetailPage.deploy`); the add-software pages render the same selector | Force install / Patch checkboxes (named `force-install` / `patch` — Fleet's `Checkbox` uses its `name`), the *Patch options* radiogroup (hidden radio inputs, so a choice clicks the wrapping `<label>`) and, under Force patch on macOS only, the *End user experience* react-select (Deadline, which Force patch picks by default; Notify before patching; Patch immediately) |
| `EditVersionModal` | `/software/titles/:id` → a Library row's **Edit version** icon (on `SoftwareTitleDetailPage.editVersionModal`, opened by `openEditVersion()`) | One version of an iOS / iPadOS App Store or Android Play Store title: its managed configuration in one Ace editor (JSON for Android, an XML `<dict>` for iOS / iPadOS), plus Name and target. The browser only checks Android JSON parses; a key Fleet refuses comes back as an error toast carrying the server's reason (`Couldn't update configuration. Unknown top-level key "…".`) with the modal still open. Android reopens re-serialised (tab-indented), so compare parsed |
| `HostSoftwareLibrary` | Host details → Software → Library (`HostDetailsPage.library`; `openLibrary(title)` filters to one title, `openLibraryTab()` doesn't) | The installers offered to the host: a row per title with Status, Installed / Library version and its install-side (Install / Reinstall / Update / Retry) and uninstall actions; `install()` / `uninstall()` wait for Fleet's toast. The card header's subheader ("Software available to be installed on this host."), **"N items"** count and **Add software** |
| `InstallDetailsModal` / `UninstallDetailsModal` / `ScriptPackageDetailsModal` | Host Library's Status button and the matching Past activity (`HostDetailsPage.installDetailsModal` / `uninstallDetailsModal` / `scriptPackageDetailsModal`) | One software action's result: a status line naming the title, package and host ("Fleet ran <title> (<file>) on <host>" for a script-only package's run) and a **Details** toggle revealing the recorded output (`revealOutput()`) |
| `MdmCommandDetailsModal` | Host Activity card (activity and command views), dashboard feed (`HostDetailsPage.mdmCommandDetailsModal`, `DashboardPage.mdmCommandDetailsModal`) | One MDM command's request payload and the host's response, and a status line that differs by where it was opened |
| `setAceValue` / `getAceValue` | Any Ace editor (software Advanced options, the add-package form, Edit configuration) | Not a class — helpers in `aceEditor.ts`. Both go through the editor's own Ace instance: typing lets Ace auto-indent and close quotes and brackets, and the DOM holds only the visible lines, split into token spans |
| `clickHoverAction` | Any hover-revealed row/card icon (download, trash, refetch) | Not a class — a helper function. Fleet keeps these icons `display: none` until the parent is hovered, and a plain `hover()` + `click()` can lose the hover mid-click |
| `expectGatedByGitOps` / `expectNotGatedByGitOps` / `expectGitOpsTooltip` / `gitopsWrapperFor` / `gitopsWrappers` | Any control gitops mode can lock (the `gitops-mode` project's specs) | Not a class — helpers in `gitopsMode.ts`, built on the marker span of Fleet's `GitOpsModeTooltipWrapper`, which is in the DOM if and only if gitops mode is in effect for that control (exceptions included). `GitOpsGateOptions.style` tells a native or `Checkbox` control (`control`) from a react-select |

## Promoting a page-local locator to a component

When you find yourself declaring the same locator on two page objects:

1. Create `pages/components/<Widget>.ts` with the shared locators and actions.
2. Import and instantiate it in each page object's constructor.
3. Remove the now-redundant `readonly` properties from the pages.
4. Update `pages/index.ts` to re-export the component.

## CSS fallbacks

Several components reach for CSS classes because the underlying Fleet widget
exposes no role, label, text, or testid. **Every such usage carries an inline
comment naming why** — that comment is the contract, and it's where the
authoritative list lives. Don't maintain an inventory here; it rots.

The recurring categories:

- **react-select triggers** — the visible click target is a role-less `<div>`
  and the accessible `<input role="combobox">` is hidden. Affects
  `TeamDropdown`, `LabelFilter`, `StatusFilter`, `PlatformDropdown`. Options
  *are* addressable: Fleet's `DropdownWrapper` emits
  `data-testid="dropdown-option"`.
- **Modals** — Fleet's `Modal` renders its title in a `<span>` with no
  `role="dialog"`, so modal containers are scoped by
  `.modal__modal_container` narrowed by title text.
- **Plain-`<div>` regions** — `DataTable.emptyState` (`.empty-state`),
  `DataSet`'s `<dt>`/`<dd>` pairs, `Toast`'s success/error variant classes.

The `playwright-test-reviewer` skill catalogues which of these are legitimate
today, so review doesn't re-litigate them. Anything *not* in that catalogue and
without an inline comment is a finding.

When Fleet adds a role or `data-testid` upstream, update the component to use it
and delete the fallback plus its comment.

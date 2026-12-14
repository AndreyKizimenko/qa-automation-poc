/**
 * Snapshot validation for @helpers/activity-copy. Each generated regex is
 * paired with a known-good rendered string captured from Fleet's frontend
 * activity item source (frontend/.../GlobalActivityItem.tsx). When Fleet
 * changes copy upstream this file fails before the CRUD specs do, so the
 * rename gets pinned to one helper update instead of a cascade.
 *
 * Pure unit-style — no Fleet calls, no fixtures. Imports from
 * `@playwright/test` directly so the page-object fixtures aren't needed.
 */
import { test, expect } from '@playwright/test';
import { activityCopy, displayedSoftwareName } from '@helpers/activity-copy';

const NAME = 'demo';
const EMAIL = 'qa-test-123@fleetdm.com';

test.describe('activityCopy', () => {
  test('policy.created — All fleets, Unassigned, Workstations', () => {
    expect(activityCopy.policy.created({ name: NAME, scope: 'All fleets' })
      .test(`created a policy ${NAME} globally.`)).toBe(true);
    expect(activityCopy.policy.created({ name: NAME, scope: 'Unassigned' })
      .test(`created a policy ${NAME} for Unassigned.`)).toBe(true);
    expect(activityCopy.policy.created({ name: NAME, scope: 'Workstations' })
      .test(`created a policy ${NAME} on the Workstations fleet.`)).toBe(true);
    expect(activityCopy.policy.created({ name: NAME, scope: 'VMs' })
      .test(`created a policy ${NAME} on the VMs fleet.`)).toBe(true);
  });

  test('policy.edited / policy.deleted use "the policy" article', () => {
    expect(activityCopy.policy.edited({ name: NAME, scope: 'All fleets' })
      .test(`edited the policy ${NAME} globally.`)).toBe(true);
    expect(activityCopy.policy.deleted({ name: NAME, scope: 'Workstations' })
      .test(`deleted the policy ${NAME} on the Workstations fleet.`)).toBe(true);
  });

  test('report.* — globally + workstations; no Unassigned suffix', () => {
    expect(activityCopy.report.created({ name: NAME, scope: 'All fleets' })
      .test(`created a report ${NAME} globally.`)).toBe(true);
    expect(activityCopy.report.edited({ name: NAME, scope: 'Workstations' })
      .test(`edited the report ${NAME} on the Workstations fleet.`)).toBe(true);
    // Reports omit the " for Unassigned" suffix — the regex must accept the
    // bare period directly after the name.
    expect(activityCopy.report.deleted({ name: NAME, scope: 'Unassigned' })
      .test(`deleted the report ${NAME}.`)).toBe(true);
  });

  test('script runs — one host, this host, a batch', () => {
    expect(activityCopy.script.ran({ name: 'x.sh', host: 'mac (1)' })
      .test(`ran the x.sh script on mac (1).`)).toBe(true);
    expect(activityCopy.script.ranOnThisHost({ name: 'x.sh' })
      .test(`ran the x.sh script on this host.`)).toBe(true);
    expect(activityCopy.script.ranBatch({ name: 'x.sh', hostCount: 3 })
      .test(`ran the x.sh script on 3 hosts.`)).toBe(true);
    expect(activityCopy.script.ranBatch({ name: 'x.sh', hostCount: 1 })
      .test(`ran the x.sh script on 1 host.`)).toBe(true);
  });

  test('mdmCommand.* — feed, this host, and the command item', () => {
    expect(activityCopy.mdmCommand.ran({ requestType: 'UserList', host: 'mac (1)' })
      .test(`ran UserList as a custom MDM command on mac (1).`)).toBe(true);
    expect(activityCopy.mdmCommand.ranOnThisHost({ requestType: 'UserList' })
      .test(`ran UserList as a custom MDM command on this host.`)).toBe(true);
    expect(activityCopy.mdmCommand.acknowledged({ requestType: 'UserList' })
      .test(`The UserList command was acknowledged. less than a minute ago`)).toBe(true);
    const profile = 'pw-rt-x (1)';
    expect(activityCopy.mdmCommand.forProfile({ requestType: 'InstallProfile', name: profile, status: 'was acknowledged' })
      .test(`The InstallProfile command for ${profile} was acknowledged. less than a minute ago`)).toBe(true);
    expect(activityCopy.mdmCommand.forProfile({ requestType: 'InstallProfile', name: profile, status: 'failed' })
      .test(`The InstallProfile command for ${profile} failed. 2 minutes ago`)).toBe(true);
    // A command for one profile doesn't match another's.
    expect(activityCopy.mdmCommand.forProfile({ requestType: 'RemoveProfile', name: 'pw-rt-x', status: 'is pending' })
      .test(`The RemoveProfile command for ${profile} is pending.`)).toBe(false);
  });

  test('hostSoftware.* — installed / uninstalled, failed and upcoming', () => {
    const title = 'fleet-pw (x64)';
    expect(activityCopy.hostSoftware.installed({ title }).test(`admin installed ${title} on this host.`)).toBe(true);
    expect(activityCopy.hostSoftware.uninstalled({ title }).test(`admin uninstalled ${title} on this host.`)).toBe(true);
    expect(activityCopy.hostSoftware.failedToUninstall({ title })
      .test(`admin failed to uninstall ${title} on this host.`)).toBe(true);
    expect(activityCopy.hostSoftware.toldToInstall({ title })
      .test(`admin told Fleet to install ${title} on this host.`)).toBe(true);
    // An uninstall's sentence contains "installed"; the install matcher must not take it.
    expect(activityCopy.hostSoftware.installed({ title }).test(`admin uninstalled ${title} on this host.`)).toBe(false);
    // A script-only package's run reads "ran"; its Upcoming item ("told Fleet to run") must not match.
    expect(activityCopy.hostSoftware.ranScriptPackage({ title }).test(`admin ran ${title} on this host.`)).toBe(true);
    expect(activityCopy.hostSoftware.ranScriptPackage({ title })
      .test(`admin told Fleet to run ${title} on this host.`)).toBe(false);
  });

  test('label.* — "a label" on create, "the label" on edit/delete', () => {
    expect(activityCopy.label.created({ name: NAME })
      .test(`created a label ${NAME}.`)).toBe(true);
    expect(activityCopy.label.edited({ name: NAME })
      .test(`edited the label ${NAME}.`)).toBe(true);
    expect(activityCopy.label.deleted({ name: NAME })
      .test(`deleted the label ${NAME}.`)).toBe(true);
  });

  test('script.* — to / for / from prepositions; unassigned + team', () => {
    expect(activityCopy.script.added({ name: NAME, scope: 'Unassigned' })
      .test(`added script ${NAME} to unassigned.`)).toBe(true);
    expect(activityCopy.script.edited({ name: NAME, scope: 'Workstations' })
      .test(`edited script ${NAME} for the Workstations fleet.`)).toBe(true);
    expect(activityCopy.script.deleted({ name: NAME, scope: 'Workstations' })
      .test(`deleted script ${NAME} from the Workstations fleet.`)).toBe(true);
  });

  test('software.* — add/delete "to"/"from", edit "on"; the title, not the package file', () => {
    const title = 'Sublime Text';
    expect(activityCopy.software.added({ name: title, scope: 'Unassigned' })
      .test(`added ${title} to unassigned.`)).toBe(true);
    expect(activityCopy.software.deleted({ name: title, scope: 'Unassigned' })
      .test(`deleted ${title} from unassigned.`)).toBe(true);
    expect(activityCopy.software.added({ name: title, scope: 'Workstations' })
      .test(`added ${title} to the Workstations fleet.`)).toBe(true);
    expect(activityCopy.software.deleted({ name: title, scope: 'Workstations' })
      .test(`deleted ${title} from the Workstations fleet.`)).toBe(true);
    // Edit uses the "on" preposition (not "to"/"from"); unassigned drops "the".
    expect(activityCopy.software.edited({ name: title, scope: 'Unassigned' })
      .test(`edited ${title} on unassigned.`)).toBe(true);
    expect(activityCopy.software.edited({ name: title, scope: 'Workstations' })
      .test(`edited ${title} on the Workstations fleet.`)).toBe(true);
    // The installer file is not the name the feed shows.
    expect(activityCopy.software.added({ name: title, scope: 'Unassigned' })
      .test('added sublime-text_build-4200_amd64.deb to unassigned.')).toBe(false);
  });

  test('displayedSoftwareName — a display name that renders wins, else the title', () => {
    expect(displayedSoftwareName('Sublime Text', 'Editor')).toBe('Editor');
    expect(displayedSoftwareName('Sublime Text', '')).toBe('Sublime Text');
    expect(displayedSoftwareName('Sublime Text', null)).toBe('Sublime Text');
    expect(displayedSoftwareName('Sublime Text', undefined)).toBe('Sublime Text');
    // Whitespace and invisible format characters don't render, so the title shows.
    expect(displayedSoftwareName('Sublime Text', ' \u200b ')).toBe('Sublime Text');
  });

  test('appStoreApp.* — (Platform) suffix + asymmetric Unassigned scope', () => {
    // Add on Unassigned uses "the Unassigned fleet" (fleet_name="Unassigned" in
    // the activity); delete on Unassigned uses "unassigned" (fleet_name=null).
    expect(activityCopy.appStoreApp.added({ name: 'Bear', platform: 'iOS', scope: 'Unassigned' })
      .test('added Bear (iOS) to the Unassigned fleet.')).toBe(true);
    expect(activityCopy.appStoreApp.deleted({ name: 'Bear', platform: 'iOS', scope: 'Unassigned' })
      .test('deleted Bear (iOS) from unassigned.')).toBe(true);
    // Named teams stay symmetric.
    expect(activityCopy.appStoreApp.added({ name: 'ChatGPT', platform: 'Android', scope: 'Workstations' })
      .test('added ChatGPT (Android) to the Workstations fleet.')).toBe(true);
    expect(activityCopy.appStoreApp.deleted({ name: 'ChatGPT', platform: 'Android', scope: 'Workstations' })
      .test('deleted ChatGPT (Android) from the Workstations fleet.')).toBe(true);
    // A title that holds versions names the version before the platform.
    const version = { name: 'ChatGPT', version: 'Default version', platform: 'Android', scope: 'Workstations' } as const;
    expect(activityCopy.appStoreApp.added(version)
      .test('added ChatGPT (Default version) (Android) to the Workstations fleet.')).toBe(true);
    expect(activityCopy.appStoreApp.deleted(version)
      .test('deleted ChatGPT (Default version) (Android) from the Workstations fleet.')).toBe(true);
    expect(activityCopy.appStoreApp.added(version)
      .test('added ChatGPT (Android) to the Workstations fleet.')).toBe(false);
  });

  test('configurationProfile.* — tier-aware via process.env.SUITE', () => {
    // The helper reads process.env.SUITE to pick the free vs premium branch;
    // flip it inside this assertion so both branches are covered and
    // restore the original value at the end so we don't leak into other
    // tests in this worker.
    const original = process.env.SUITE;
    try {
      const APPLE = 'macOS, iOS, iPadOS, and tvOS hosts';
      const WINDOWS = 'Windows hosts';

      process.env.SUITE = 'free';
      expect(activityCopy.configurationProfile.added({ name: 'Fleet Playwright Inert', hostsPhrase: APPLE })
        .test('added configuration profile Fleet Playwright Inert to all macOS, iOS, iPadOS, and tvOS hosts.')).toBe(true);
      expect(activityCopy.configurationProfile.deleted({ name: 'fleet-pw-inert', hostsPhrase: WINDOWS })
        .test('deleted configuration profile fleet-pw-inert from all Windows hosts.')).toBe(true);

      process.env.SUITE = 'premium';
      expect(activityCopy.configurationProfile.added({ name: 'Fleet Playwright Inert', hostsPhrase: APPLE, scope: 'Unassigned' })
        .test('added configuration profile Fleet Playwright Inert to unassigned macOS, iOS, iPadOS, and tvOS hosts.')).toBe(true);
      expect(activityCopy.configurationProfile.added({ name: 'fleet-pw-inert', hostsPhrase: WINDOWS, scope: 'Workstations' })
        .test('added configuration profile fleet-pw-inert to Windows hosts assigned to the Workstations fleet.')).toBe(true);
      expect(activityCopy.configurationProfile.deleted({ name: 'fleet-pw-inert', hostsPhrase: WINDOWS, scope: 'Workstations' })
        .test('deleted configuration profile fleet-pw-inert from Windows hosts assigned to the Workstations fleet.')).toBe(true);
    } finally {
      process.env.SUITE = original;
    }
  });

  test('user.created tolerates doubled whitespace before the email', () => {
    // Fleet's createdUser template emits `<b> EMAIL</b>` (leading space
    // inside <b>) so the rendered text has two spaces between "user" and
    // the email. `\s+` in the regex handles both single and doubled gaps.
    expect(activityCopy.user.created({ email: EMAIL })
      .test(`created a user ${EMAIL}.`)).toBe(true);
    expect(activityCopy.user.created({ email: EMAIL })
      .test(`created a user  ${EMAIL}.`)).toBe(true);
  });

  test('user.deleted', () => {
    expect(activityCopy.user.deleted({ email: EMAIL })
      .test(`deleted a user ${EMAIL}.`)).toBe(true);
  });

  test('user.changedGlobalRole — tier-aware "for all fleets" suffix', () => {
    const original = process.env.SUITE;
    try {
      process.env.SUITE = 'free';
      expect(activityCopy.user.changedGlobalRole({ email: EMAIL, role: 'maintainer' })
        .test(`changed ${EMAIL} to maintainer.`)).toBe(true);

      process.env.SUITE = 'premium';
      expect(activityCopy.user.changedGlobalRole({ email: EMAIL, role: 'maintainer' })
        .test(`changed ${EMAIL} to maintainer for all fleets.`)).toBe(true);
    } finally {
      process.env.SUITE = original;
    }
  });

  test('name with regex-meta chars is escaped', () => {
    const tricky = 'name.with(parens).and+plus';
    expect(activityCopy.policy.created({ name: tricky, scope: 'All fleets' })
      .test(`created a policy ${tricky} globally.`)).toBe(true);
  });

  test('activityAutomations — enabled / edited / disabled', () => {
    expect(activityCopy.activityAutomations.enabled()
      .test('enabled activity automations.')).toBe(true);
    expect(activityCopy.activityAutomations.edited()
      .test('edited activity automations.')).toBe(true);
    expect(activityCopy.activityAutomations.disabled()
      .test('disabled activity automations.')).toBe(true);
    // The three verbs must not match one another's copy.
    expect(activityCopy.activityAutomations.enabled()
      .test('disabled activity automations.')).toBe(false);
  });
});

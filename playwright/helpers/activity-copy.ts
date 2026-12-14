/**
 * Builders that produce a RegExp matching the activity-feed copy Fleet
 * renders on the dashboard. CRUD specs use them with
 * `dashboard.expectActivities([...])` instead of hand-coding the verb +
 * scope-suffix combination each time.
 *
 * Templates are grounded in Fleet's frontend source:
 *   frontend/pages/DashboardPage/cards/ActivityFeed/GlobalActivityItem/
 *   GlobalActivityItem.tsx
 *
 * Each builder cites the line that emits the copy. `tests/api/activity-copy.spec.ts`
 * is the gate that catches regexes going out of sync with the citations.
 */

import type { TeamScope } from '@pages';

/** Regex-escape a string so it can be embedded literally in a RegExp. */
function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The name the feed gives a software title in its add, edit and delete
 * activities: the title's display name when it has one that renders, else
 * its name. Pass the activity's `software_title` and `software_display_name`.
 * Fleet also maps a few awkward names (`microsoft.companyportal`) that no
 * spec uploads, so this leaves them out.
 *
 * @see frontend/pages/SoftwarePage/helpers.tsx getDisplayedSoftwareName
 */
export function displayedSoftwareName(title: string, displayName?: string | null): string {
  return displayName && /[^\s\p{Cc}\p{Cf}]/u.test(displayName) ? displayName : title;
}

/**
 * Scope-suffix for policies/reports — Fleet renders:
 *   team_id === -1 → " globally"
 *   team_id === 0 (policy only) → " for Unassigned"
 *   team_name set → " on the <team> fleet"
 *
 * Reports don't have an Unassigned variant; pass `{ unassignedFallsThrough: true }`
 * to suppress " for Unassigned" for resource families that omit it.
 *
 * @see frontend/.../GlobalActivityItem.tsx createdPolicy ~1723, createdSavedQuery ~1657
 */
function fleetSuffix(
  scope: TeamScope | 'VMs',
  opts: { unassignedFallsThrough?: boolean } = {},
): string {
  switch (scope) {
    case 'All fleets':
      return ' globally';
    case 'Unassigned':
      return opts.unassignedFallsThrough ? '' : ' for Unassigned';
    default:
      return ` on the ${scope} fleet`;
  }
}

/**
 * Scope-suffix for scripts — Fleet renders:
 *   team_name set → "the <team> fleet"
 *   otherwise → "unassigned"
 *
 * Scripts have no `team_id === -1` "global" variant (the activity is
 * always tied to a specific scope or unassigned).
 *
 * @see frontend/.../GlobalActivityItem.tsx addedScript ~1095
 */
function scriptScope(scope: TeamScope): string {
  if (scope === 'Unassigned' || scope === 'All fleets') return 'unassigned';
  return `the ${scope} fleet`;
}

/**
 * Scope-suffix for app-store apps. The Fleet *renderer* is symmetric for
 * add/delete (fleet_name → "the X fleet", otherwise → "unassigned"), but
 * the activity *details* are asymmetric on the Unassigned scope: Fleet's
 * API populates fleet_name="Unassigned" on the add activity
 * (fleetdm/fleet#59160 named it so), leaving fleet_name=null on the delete
 * activity. That maps to:
 *   add    on Unassigned → "the Unassigned fleet"
 *   delete on Unassigned → "unassigned"
 * Named fleets (Workstations, etc.) stay symmetric: "the X fleet".
 *
 * @see frontend/.../GlobalActivityItem.tsx addedAppStoreApp ~1864
 */
function appStoreAppScope(scope: TeamScope, action: 'add' | 'delete'): string {
  if (scope !== 'Unassigned' && scope !== 'All fleets') return `the ${scope} fleet`;
  return action === 'add' ? 'the Unassigned fleet' : 'unassigned';
}

interface AppStoreAppActivity {
  name: string;
  /** The version's name, rendered only for iOS, iPadOS and Android titles ("Default version" on add). */
  version?: string;
  platform: string;
  scope: TeamScope;
}

/** ` (Version)`, or nothing for a title whose activities name no version. */
const versionSuffix = (version?: string): string => (version ? ` \\(${esc(version)}\\)` : '');

/**
 * Scope-suffix for configuration profiles. Tier-aware: Fleet renders
 * different copy on free vs premium, gated by `isPremiumTier` in the
 * frontend (getProfileMessageSuffix). The helper reads `process.env.SUITE`
 * to pick the branch — set reliably by playwright.config.ts's resolveSuite
 * at config load.
 *
 *   Free:                 "all <hostsPhrase>"                     (scope ignored)
 *   Premium Unassigned:   "unassigned <hostsPhrase>"
 *   Premium named team:   "<hostsPhrase> assigned to the X fleet"
 *
 * @see frontend/.../GlobalActivityItem.tsx getProfileMessageSuffix:66
 */
function profileSuffix(hostsPhrase: string, scope?: TeamScope): string {
  if (process.env.SUITE !== 'premium') return `all ${hostsPhrase}`;
  if (!scope || scope === 'Unassigned' || scope === 'All fleets') {
    return `unassigned ${hostsPhrase}`;
  }
  return `${hostsPhrase} assigned to the ${scope} fleet`;
}

export const activityCopy = {
  policy: {
    /**
     * @see frontend/.../GlobalActivityItem.tsx createdPolicy — `created a policy <b>NAME</b><scope>.` Also the
     * install policy *Deploy* creates, which names its fleet (fleetdm/fleet#58032): on the VMs fleet for a VM.
     */
    created: ({ name, scope }: { name: string; scope: TeamScope | 'VMs' }) =>
      new RegExp(`created a policy ${esc(name)}${fleetSuffix(scope)}\\.`),
    /** @see frontend/.../GlobalActivityItem.tsx:1778 */
    edited: ({ name, scope }: { name: string; scope: TeamScope }) =>
      new RegExp(`edited the policy ${esc(name)}${fleetSuffix(scope)}\\.`),
    /** @see frontend/.../GlobalActivityItem.tsx:1808 */
    deleted: ({ name, scope }: { name: string; scope: TeamScope }) =>
      new RegExp(`deleted the policy ${esc(name)}${fleetSuffix(scope)}\\.`),
  },

  report: {
    /** @see frontend/.../GlobalActivityItem.tsx:1674 — `created a report <b>NAME</b><scope>.` */
    created: ({ name, scope }: { name: string; scope: TeamScope }) =>
      new RegExp(`created a report ${esc(name)}${fleetSuffix(scope, { unassignedFallsThrough: true })}\\.`),
    /** @see frontend/.../GlobalActivityItem.tsx:1696 */
    edited: ({ name, scope }: { name: string; scope: TeamScope }) =>
      new RegExp(`edited the report ${esc(name)}${fleetSuffix(scope, { unassignedFallsThrough: true })}\\.`),
    /** @see frontend/.../GlobalActivityItem.tsx:1718 */
    deleted: ({ name, scope }: { name: string; scope: TeamScope }) =>
      new RegExp(`deleted the report ${esc(name)}${fleetSuffix(scope, { unassignedFallsThrough: true })}\\.`),
  },

  script: {
    /** @see frontend/.../GlobalActivityItem.tsx:1095 — `added script <b>NAME</b> to <scope>.` */
    added: ({ name, scope }: { name: string; scope: TeamScope }) =>
      new RegExp(`added script ${esc(name)} to ${scriptScope(scope)}\\.`),
    /** @see frontend/.../GlobalActivityItem.tsx:1120 — `edited script <b>NAME</b> for <scope>.` */
    edited: ({ name, scope }: { name: string; scope: TeamScope }) =>
      new RegExp(`edited script ${esc(name)} for ${scriptScope(scope)}\\.`),
    /** @see frontend/.../GlobalActivityItem.tsx:1145 — `deleted script <b>NAME</b> from <scope>.` */
    deleted: ({ name, scope }: { name: string; scope: TeamScope }) =>
      new RegExp(`deleted script ${esc(name)} from ${scriptScope(scope)}\\.`),
    /**
     * A run on one host, as the dashboard feed words it. Failed and timed-out
     * runs read the same — only the details modal tells them apart.
     * @see frontend/.../GlobalActivityItem.tsx:1213 — `ran the <b>NAME</b> script on <b>HOST</b>.`
     */
    ran: ({ name, host }: { name: string; host: string }) =>
      new RegExp(`ran the ${esc(name)} script on ${esc(host)}\\.`),
    /**
     * The same run on the host's own Activity card, where the host is implied.
     * @see frontend/.../RanScriptActivityItem.tsx — `ran the <b>NAME</b> script on this host.`
     */
    ranOnThisHost: ({ name }: { name: string }) =>
      new RegExp(`ran the ${esc(name)} script on this host\\.`),
    /** @see frontend/.../GlobalActivityItem.tsx:1225 — `ran the <b>NAME</b> script on N host(s).` */
    ranBatch: ({ name, hostCount }: { name: string; hostCount: number }) =>
      new RegExp(`ran the ${esc(name)} script on ${hostCount} hosts?\\.`),
  },

  // Custom packages + Fleet-Maintained Apps. The feed shows the title as the
  // software list does (`displayedSoftwareName` of the activity's
  // `software_title` and `software_display_name`), not the installer file.
  // Symmetric add/delete scope suffix.
  software: {
    /** @see frontend/.../GlobalActivityItem.tsx:1638 — `added <b>TITLE</b> to <scope>.` */
    added: ({ name, scope }: { name: string; scope: TeamScope }) =>
      new RegExp(`added ${esc(name)} to ${scriptScope(scope)}\\.`),
    /** @see frontend/.../GlobalActivityItem.tsx:1658 — `edited <b>TITLE</b> on <scope>.` */
    edited: ({ name, scope }: { name: string; scope: TeamScope }) =>
      new RegExp(`edited ${esc(name)} on ${scriptScope(scope)}\\.`),
    /** @see frontend/.../GlobalActivityItem.tsx:1678 — `deleted <b>TITLE</b> from <scope>.` */
    deleted: ({ name, scope }: { name: string; scope: TeamScope }) =>
      new RegExp(`deleted ${esc(name)} from ${scriptScope(scope)}\\.`),
  },

  // Custom MDM commands (`fleetctl mdm run-command`, POST /commands/run). A
  // request type Fleet has no friendly name for renders as itself.
  mdmCommand: {
    /** @see frontend/.../GlobalActivityItem.tsx:1203 — `ran <b>TYPE</b> as a custom MDM command on <b>HOST</b>.` */
    ran: ({ requestType, host }: { requestType: string; host: string }) =>
      new RegExp(`ran ${esc(requestType)} as a custom MDM command on ${esc(host)}\\.`),
    /** @see frontend/.../RanCustomMdmCommandActivityItem.tsx — `… as a custom MDM command on this host.` */
    ranOnThisHost: ({ requestType }: { requestType: string }) =>
      new RegExp(`ran ${esc(requestType)} as a custom MDM command on this host\\.`),
    /**
     * The command itself, in the Activity card with "Show MDM commands" on.
     * @see frontend/.../CommandItem.tsx — `The <b>TYPE</b> command was acknowledged.`
     */
    acknowledged: ({ requestType }: { requestType: string }) =>
      new RegExp(`^The ${esc(requestType)} command was acknowledged\\.`),
    /**
     * A command Fleet sent for a configuration profile, which names it — an
     * InstallProfile or RemoveProfile — in the Activity card with "Show MDM
     * commands" on.
     * @see frontend/.../CommandItem.tsx — `The <b>TYPE</b> command for <b>NAME</b> STATUS.`
     */
    forProfile: ({
      requestType,
      name,
      status,
    }: {
      requestType: 'InstallProfile' | 'RemoveProfile';
      name: string;
      status: 'is pending' | 'was acknowledged' | 'failed';
    }) => new RegExp(`^The ${esc(requestType)} command for ${esc(name)} ${esc(status)}\\.`),
  },

  // A software install or uninstall on one host, as the host's own Activity card
  // words it. The actor is left out: an admin's run names the admin, an
  // automatic one names Fleet.
  hostSoftware: {
    /** @see frontend/interfaces/software.ts INSTALL_STATUS_PREDICATES — `installed <b>TITLE</b> on this host.` */
    installed: ({ title }: { title: string }) => new RegExp(`\\binstalled ${esc(title)} on this host\\.`),
    failedToInstall: ({ title }: { title: string }) =>
      new RegExp(`failed to install ${esc(title)} on this host\\.`),
    /** Upcoming tab. */
    toldToInstall: ({ title }: { title: string }) =>
      new RegExp(`told Fleet to install ${esc(title)} on this host\\.`),
    uninstalled: ({ title }: { title: string }) => new RegExp(`uninstalled ${esc(title)} on this host\\.`),
    failedToUninstall: ({ title }: { title: string }) =>
      new RegExp(`failed to uninstall ${esc(title)} on this host\\.`),
    toldToUninstall: ({ title }: { title: string }) =>
      new RegExp(`told Fleet to uninstall ${esc(title)} on this host\\.`),
    /**
     * An install or uninstall from My device, in the passive voice with no actor, since anyone who opens the
     * page could have started it: `<b>TITLE</b> was installed on this host (self service).`
     * (`InstalledSoftwareActivityItem.tsx`, `getInstallUninstallStatusPredicatePassive`).
     */
    selfServiceInstalled: ({ title }: { title: string }) =>
      new RegExp(`^${esc(title)}.* was installed on this host \\(self service\\)\\.`),
    selfServiceUninstalled: ({ title }: { title: string }) =>
      new RegExp(`^${esc(title)}.* was uninstalled on this host \\(self service\\)\\.`),
    /** A script-only package's run: `INSTALL_STATUS_PREDICATES.ran_script` — `ran <b>TITLE</b> on this host.` */
    ranScriptPackage: ({ title }: { title: string }) => new RegExp(`\\bran ${esc(title)} on this host\\.`),
  },

  // VPP and Android app-store entries. The feed renders the title with a
  // `(Platform)` parens suffix before the preposition, and on iOS, iPadOS and
  // Android — whose titles hold versions — the version's name in parens before
  // that (`makeVersionSuffix`): pass `version` for those. Scope suffix is
  // asymmetric on Unassigned — see {@link appStoreAppScope}.
  appStoreApp: {
    /** @see frontend/.../GlobalActivityItem.tsx addedAppStoreApp — `added <b>TITLE</b> (Version) (Platform) to <scope>.` */
    added: ({ name, version, platform, scope }: AppStoreAppActivity) =>
      new RegExp(`added ${esc(name)}${versionSuffix(version)} \\(${esc(platform)}\\) to ${appStoreAppScope(scope, 'add')}\\.`),
    /** @see frontend/.../GlobalActivityItem.tsx deletedAppStoreApp — `deleted <b>TITLE</b> (Version) (Platform) from <scope>.` */
    deleted: ({ name, version, platform, scope }: AppStoreAppActivity) =>
      new RegExp(`deleted ${esc(name)}${versionSuffix(version)} \\(${esc(platform)}\\) from ${appStoreAppScope(scope, 'delete')}\\.`),
  },

  // MDM configuration profiles. Suffix is tier-aware via process.env.SUITE
  // (see {@link profileSuffix}). `hostsPhrase` is the platform-specific
  // string Fleet embeds in the suffix — Apple profiles use "macOS, iOS,
  // iPadOS, and tvOS hosts", Windows "Windows hosts", Android "Android hosts".
  // On free, scope is ignored — the feed always reads "all <hostsPhrase>"
  // — so free specs can omit it.
  configurationProfile: {
    /** @see frontend/.../GlobalActivityItem.tsx:585 — `added configuration profile <b>NAME</b> to <scope>.` */
    added: ({ name, hostsPhrase, scope }: { name: string; hostsPhrase: string; scope?: TeamScope }) =>
      new RegExp(`added configuration profile ${esc(name)} to ${profileSuffix(hostsPhrase, scope)}\\.`),
    /** @see frontend/.../GlobalActivityItem.tsx:608 — `deleted configuration profile <b>NAME</b> from <scope>.` */
    deleted: ({ name, hostsPhrase, scope }: { name: string; hostsPhrase: string; scope?: TeamScope }) =>
      new RegExp(`deleted configuration profile ${esc(name)} from ${profileSuffix(hostsPhrase, scope)}\\.`),
  },

  // Labels are global here (no team scope selected on create). The renderer
  // appends an optional " on the <fleet> fleet" only for team-scoped labels,
  // so the global copy is just the name + period. Create uses the article
  // "a label"; edit/delete use "the label".
  label: {
    /** @see frontend/.../GlobalActivityItem.tsx:1977 — `created a label <b>NAME</b>[ on the <fleet> fleet].` */
    created: ({ name }: { name: string }) =>
      new RegExp(`created a label ${esc(name)}\\.`),
    /** @see frontend/.../GlobalActivityItem.tsx:1994 */
    edited: ({ name }: { name: string }) =>
      new RegExp(`edited the label ${esc(name)}\\.`),
    /** @see frontend/.../GlobalActivityItem.tsx:2011 */
    deleted: ({ name }: { name: string }) =>
      new RegExp(`deleted the label ${esc(name)}\\.`),
  },

  user: {
    // Fleet renders `created a user <b> EMAIL</b>.` — note the leading space
    // inside <b>, which renders as a doubled gap. `\s+` tolerates both the
    // single-space (deleted) and double-space (created) variants.
    /** @see frontend/.../GlobalActivityItem.tsx:237 */
    created: ({ email }: { email: string }) =>
      new RegExp(`created a user\\s+${esc(email)}\\.`),
    /** @see frontend/.../GlobalActivityItem.tsx:246 */
    deleted: ({ email }: { email: string }) =>
      new RegExp(`deleted a user\\s+${esc(email)}\\.`),
    /**
     * Premium adds " for all fleets" to the global-role change; free omits it.
     * Tier read from process.env.SUITE (see {@link profileSuffix} for the
     * pattern).
     * @see frontend/.../GlobalActivityItem.tsx:282 — `changed <b>EMAIL</b> to <b>ROLE</b>[ for all fleets].`
     */
    changedGlobalRole: ({ email, role }: { email: string; role: string }) => {
      const suffix = process.env.SUITE === 'premium' ? ' for all fleets' : '';
      return new RegExp(`changed ${esc(email)} to ${esc(role)}${suffix}\\.`);
    },
  },

  /**
   * The dashboard's "Manage automations" — streaming the activity feed to a
   * destination URL. The copy carries no subject, only the verb.
   */
  activityAutomations: {
    /** @see frontend/.../GlobalActivityItem.tsx:1671 */
    enabled: () => /enabled activity automations\./,
    /** @see frontend/.../GlobalActivityItem.tsx:1674 */
    edited: () => /edited activity automations\./,
    /** @see frontend/.../GlobalActivityItem.tsx:1677 */
    disabled: () => /disabled activity automations\./,
  },
} as const;

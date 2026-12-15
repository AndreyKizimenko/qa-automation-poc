/**
 * fleetd's builds as Fleet's update server publishes them, and the build a host runs.
 *
 * The update server (TUF, `updates.fleetdm.com`) lists every fleetd component per platform under a channel:
 * `stable`, `edge`, and every released version as a channel of its own (`orbit/linux/1.63.0/orbit`). A fleet's
 * `update_channels` agent option can name any of them, including an older version, and fleetd then goes to
 * it (Fleet's agent configuration docs). Its public `targets.json` is read with no Fleet credential.
 *
 * What a host runs is read from fleetd's own `orbit_info` table by a live query, which answers as soon as
 * fleetd is back up. The host's `orbit_version` in Fleet moves only at its next detail refresh.
 *
 * On Windows, fleetd from 1.65.0 names its Installed apps entry "Fleet", where older releases named it "Fleet
 * osquery" (fleetdm/fleet#58321), and an older orbit looks its uninstall key up by the old name only. So once a
 * host has run 1.65.0 or later, an older orbit's update fails at its last step, the version it records in the
 * registry, after it has already pointed orbit's link at the new build: fleetd goes on running the old release
 * until its service restarts, and then starts the new one. The rename's story, fleetdm/fleet#56803, lists this
 * as a known limitation of a Windows downgrade below 1.65.0 ({@link returnNeedsRestart}).
 */
import type { APIRequestContext } from '@playwright/test';
import { compareVersions, expectOk, queryHost, runAdHocScript } from './api';
import type { VmPlatform } from './lab-hosts';

const TUF_TARGETS = 'https://updates.fleetdm.com/targets.json';

/** The update server's names for a platform and its fleetd files. The lab's Linux and Windows hosts are x86-64. */
const TARGET: Record<VmPlatform, { platform: string; orbit: string; desktop: string }> = {
  linux: { platform: 'linux', orbit: 'orbit', desktop: 'desktop.tar.gz' },
  windows: { platform: 'windows', orbit: 'orbit.exe', desktop: 'fleet-desktop.exe' },
  darwin: { platform: 'macos', orbit: 'orbit', desktop: 'desktop.app.tar.gz' },
};

export interface FleetdReleases {
  /** The build the `edge` channel holds. */
  edge: string;
  /** The newest release older than edge that the server has both orbit and Fleet Desktop of, as a channel of its own. */
  previous: string;
}

/** What the update server holds for a platform: edge's build and the release before it. Throws when either is missing. */
export async function fleetdReleases(request: APIRequestContext, platform: VmPlatform): Promise<FleetdReleases> {
  const res = await request.get(TUF_TARGETS);
  await expectOk(res, `Failed to read ${TUF_TARGETS}`);
  const targets = (await res.json()).signed.targets as Record<string, { custom?: { version?: string } }>;
  const { platform: tuf, orbit, desktop } = TARGET[platform];

  const edge = targets[`orbit/${tuf}/edge/${orbit}`]?.custom?.version;
  if (!edge) throw new Error(`[fleetdReleases] ${TUF_TARGETS} has no edge orbit for ${tuf}`);
  const released = Object.keys(targets)
    .map((path) => path.split('/'))
    .filter(([component, plat, version, file]) => component === 'orbit' && plat === tuf && file === orbit && /^\d+\.\d+\.\d+$/.test(version))
    .map(([, , version]) => version)
    .filter((version) => targets[`desktop/${tuf}/${version}/${desktop}`] && compareVersions(version, edge) < 0)
    .sort(compareVersions);
  const previous = released[released.length - 1];
  if (!previous) throw new Error(`[fleetdReleases] ${TUF_TARGETS} has no release of orbit and Fleet Desktop for ${tuf} older than ${edge}`);
  return { edge, previous };
}

/** The fleetd a host runs, from fleetd itself: orbit's version and channel, and Fleet Desktop's version. */
export async function fleetdOnHost(
  request: APIRequestContext,
  hostId: number,
): Promise<{ orbit: string; channel: string; desktop: string }> {
  // Named columns only: the table also holds the host's device token.
  const rows = await queryHost(request, hostId, 'SELECT version, orbit_channel, desktop_version FROM orbit_info;');
  if (rows.length !== 1) throw new Error(`[fleetdOnHost] host ${hostId}: orbit_info returned ${rows.length} rows`);
  return { orbit: rows[0].version, channel: rows[0].orbit_channel, desktop: rows[0].desktop_version };
}

/** The fleetd release whose Windows Installed apps entry is "Fleet", not "Fleet osquery" (fleetdm/fleet#58321). */
const WINDOWS_ENTRY_RENAMED_IN = '1.65.0';

/**
 * Whether fleetd, pinned back from edge's build to the release before it, needs a restart of its service to
 * return to edge: on Windows, from a release older than the rename once the host has run one with it (the
 * header says why). Once the release before edge has the rename too, no return needs one.
 */
export function returnNeedsRestart(platform: VmPlatform, { edge, previous }: FleetdReleases): boolean {
  return (
    platform === 'windows' &&
    compareVersions(edge, WINDOWS_ENTRY_RENAMED_IN) >= 0 &&
    compareVersions(previous, WINDOWS_ENTRY_RENAMED_IN) < 0
  );
}

/**
 * The channel of the orbit a Windows host's service starts next. The service runs `bin\orbit\orbit.exe`, a
 * symbolic link that orbit's updater points at the new build's `bin\orbit\windows\<channel>\orbit.exe`
 * before it records the version in the registry and restarts (`updateTarget`, `orbit/pkg/update/runner.go`).
 * A release a fleet pins is a channel named for its version (`1.64.0`). Throws when the script fails or
 * prints no such path.
 */
export async function orbitLinkedChannel(request: APIRequestContext, hostId: number): Promise<string> {
  const script = "Write-Output \"orbit link: $((Get-Item -LiteralPath 'C:\\Program Files\\Orbit\\bin\\orbit\\orbit.exe').Target)\"\n";
  const { exitCode, output } = await runAdHocScript(request, hostId, script, { timeout: 180_000 });
  if (exitCode !== 0) throw new Error(`[orbitLinkedChannel] host ${hostId}: exit ${exitCode}: ${output.slice(0, 200)}`);
  const channel = /orbit link: .*\\windows\\([^\\]+)\\orbit\.exe/i.exec(output)?.[1];
  if (!channel) throw new Error(`[orbitLinkedChannel] host ${hostId}: no orbit link in the script's output: ${output.slice(0, 200)}`);
  return channel;
}

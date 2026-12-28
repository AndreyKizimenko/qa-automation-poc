import { APIRequestContext, expect } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { listHostActivities } from './activities';
import { apiUrl, authHeaders, expectOk } from './core';
import {
  getHostCollectedAt,
  getHostRefetchRequested,
  requestHostRefetch,
  waitForHostRefetch,
  waitForNoPendingRefetch,
} from './hosts';
import { getScriptResult } from './scripts';

export interface SoftwareTitleRef {
  id: number;
  name: string;
  source: string;
}

export interface SoftwarePackageRef {
  titleId: number;
  name: string;
  packageName: string;
}

/**
 * Find one vulnerable software title per group of osquery `source` values —
 * e.g. `{ macos: ['apps'], deb: ['deb_packages'], windows: ['programs'] }`.
 * Groups with no match on the instance are absent from the result, which
 * callers turn into a platform skip.
 *
 * Resolves every group in a single paged sweep rather than one sweep per group.
 * That matters for load, not just tidiness: `vulnerable=true` is an expensive
 * query, and firing one per platform per worker has been enough to exhaust the
 * QA MySQL's temp-table space (`Error 1114 … table is full`), which used to
 * surface as a silently missing title.
 *
 * Reads the list to its end unless every group has matched. Its order is by
 * host count, and the Linux simulations share hundreds of deb packages, so the
 * first macOS and Windows titles sit past the 600th of 800 to 1,000. A lookup
 * that stops short finds none and reads as "no macOS software", which skips the
 * caller's test on every run.
 *
 * A match must carry a CVE on one of the versions returned *for the requested
 * scope*, because callers drill from the title into a vulnerable version.
 * Fleet's `vulnerable=true` filter is not fleet-scoped
 * ([fleetdm/fleet#50059](https://github.com/fleetdm/fleet/issues/50059)), so a
 * title can be listed on the strength of a version that lives in another fleet
 * and expose no CVE to drill into here.
 *
 * `fleetId` scopes the lookup; pass the same scope the spec then navigates to.
 * Omit it on free, which has no fleets.
 *
 * A failed request throws rather than resolving to "no match": swallowing it
 * would report an API or instance problem as missing test data and silently
 * drop the caller's coverage.
 */
export async function findVulnerableSoftwareBySources<K extends string>(
  baseURL: string,
  token: string,
  sourceGroups: Record<K, string[]>,
  opts: { fleetId?: number; perPage?: number } = {},
): Promise<Partial<Record<K, SoftwareTitleRef>>> {
  const { fleetId, perPage = 100 } = opts;
  const found: Partial<Record<K, SoftwareTitleRef>> = {};
  const pending = Object.keys(sourceGroups) as K[];

  for (let page = 0; pending.length; page++) {
    const params = new URLSearchParams({
      vulnerable: 'true',
      per_page: String(perPage),
      page: String(page),
    });
    if (fleetId !== undefined) params.set('fleet_id', String(fleetId));

    const res = await fetch(`${baseURL}${apiUrl('software/titles')}?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error(
        `[findVulnerableSoftwareBySources] page ${page}: ` +
          `${res.status} ${(await res.text()).slice(0, 300)}`,
      );
    }

    const body = await res.json();
    const titles = (body.software_titles ?? []) as Array<{
      id: number;
      name: string;
      source: string;
      versions?: Array<{ vulnerabilities?: string[] | null }> | null;
    }>;
    if (!titles.length) break;

    const vulnerableHere = titles.filter((t) =>
      (t.versions ?? []).some((v) => (v.vulnerabilities ?? []).length > 0),
    );

    for (const key of [...pending]) {
      const match = vulnerableHere.find((t) => sourceGroups[key].includes(t.source));
      if (match) {
        found[key] = { id: match.id, name: match.name, source: match.source };
        pending.splice(pending.indexOf(key), 1);
      }
    }
  }

  return found;
}

/**
 * Match against `software_package.name`. Pages up to `maxPages × perPage`.
 *
 * Note on `available_for_install=true`: Fleet's `/software/titles` is
 * asymmetric across team scopes. For a real team (e.g. fleet_id=4) the
 * default response includes uploaded packages; for unassigned
 * (fleet_id=0) the default response excludes them, and the package only
 * appears when this filter is passed. Always-pass keeps the helper
 * consistent across both scopes and harmless on premium teams (it just
 * narrows from "all titles" to "installer titles", which is what we
 * want — we're looking for our just-uploaded installer).
 */
export async function findSoftwareTitleByPackageName(
  request: APIRequestContext,
  fleetId: number,
  packageName: string,
  maxPages = 5,
  perPage = 100,
): Promise<SoftwarePackageRef | null> {
  for (let page = 0; page < maxPages; page++) {
    const res = await request.get(apiUrl('software/titles'), {
      headers: authHeaders(),
      params: {
        fleet_id: String(fleetId),
        per_page: String(perPage),
        page: String(page),
        available_for_install: 'true',
      },
    });
    await expectOk(res, `Failed to list the installable titles of fleet ${fleetId}`);
    const body = await res.json();
    const titles = (body.software_titles ?? []) as Array<{
      id: number;
      name: string;
      packages?: Array<{ name: string }> | null;
    }>;
    if (!titles.length) return null;

    const match = titles.find((t) => (t.packages ?? []).some((p) => p.name === packageName));
    if (match) {
      return { titleId: match.id, name: match.name, packageName };
    }
  }
  return null;
}

/** 409 (already exists) is treated as success; the existing title is returned. */
export async function uploadSoftwarePackage(
  request: APIRequestContext,
  fleetId: number,
  filePath: string,
): Promise<SoftwarePackageRef> {
  const fileName = path.basename(filePath);
  const buffer = fs.readFileSync(filePath);

  const res = await request.post(apiUrl('software/package'), {
    headers: authHeaders(),
    multipart: {
      software: { name: fileName, mimeType: 'application/octet-stream', buffer },
      fleet_id: String(fleetId),
    },
    timeout: 60_000,
  });

  const status = res.status();
  if (status !== 200 && status !== 409) {
    throw new Error(
      `Upload failed for ${fileName} on fleet ${fleetId}: HTTP ${status} — ${await res.text()}`,
    );
  }

  const ref = await findSoftwareTitleByPackageName(request, fleetId, fileName);
  if (!ref) throw new Error(`Uploaded ${fileName} but couldn't find it in software titles`);
  return ref;
}

/** Removes the package from the library. Does not uninstall from hosts. */
export async function deleteSoftwareTitle(
  request: APIRequestContext,
  fleetId: number,
  titleId: number,
): Promise<void> {
  const res = await request.delete(
    apiUrl(`software/titles/${titleId}/available_for_install`),
    {
      headers: authHeaders(),
      params: { fleet_id: String(fleetId) },
    },
  );
  // A title already gone is done.
  if (res.status() === 404) return;
  await expectOk(res, `Failed to delete software title ${titleId} for fleet ${fleetId}`);
}

/** No-op when no matching title exists. */
export async function deleteSoftwareTitleByPackageName(
  request: APIRequestContext,
  fleetId: number,
  packageName: string,
): Promise<void> {
  const existing = await findSoftwareTitleByPackageName(request, fleetId, packageName);
  if (existing) await deleteSoftwareTitle(request, fleetId, existing.titleId);
}

/**
 * Delete every "available for install" title on the given fleet (custom
 * packages, FMA, VPP, Android). Does NOT touch host-discovered software
 * inventory — only entries that an admin added.
 */
export async function deleteAllInstallSoftwareTitles(
  request: APIRequestContext,
  fleetId: number,
): Promise<void> {
  const res = await request.get(apiUrl('software/titles'), {
    headers: authHeaders(),
    params: {
      fleet_id: String(fleetId),
      available_for_install: 'true',
      per_page: '100',
    },
  });
  await expectOk(res, `[software cleanup] failed to list the installable titles of fleet ${fleetId}`);
  const body = await res.json();
  const titles = (body.software_titles ?? []) as Array<{ id: number }>;
  await Promise.all(
    titles.map((t) =>
      deleteSoftwareTitle(request, fleetId, t.id).catch((err) => {
        console.warn(`[software cleanup] failed to delete title ${t.id}:`, err);
      }),
    ),
  );
}

/** A title in a fleet's library, and the installer or store app that put it there. */
export interface LibraryTitle {
  titleId: number;
  name: string;
  /** The custom package or Fleet-maintained app, when one added the title. */
  package?: { name: string; platform: string; fleetMaintained: boolean };
  /** The App Store or Play Store app, when one added the title. */
  appStoreApp?: { appStoreId: string; platform: string };
}

/**
 * Deletes every title in a fleet's library that `match` picks, and returns how
 * many it deleted. For a test that must start without its own title in the
 * library: a retried add, say, which Fleet would refuse as a duplicate.
 */
export async function deleteLibraryTitlesWhere(
  request: APIRequestContext,
  fleetId: number,
  match: (title: LibraryTitle) => boolean,
): Promise<number> {
  const res = await request.get(apiUrl('software/titles'), {
    headers: authHeaders(),
    params: { fleet_id: String(fleetId), available_for_install: 'true', per_page: '200' },
  });
  await expectOk(res, `Failed to list the library of fleet ${fleetId}`);
  const titles = ((await res.json()).software_titles ?? []) as Array<{
    id: number;
    name: string;
    packages?: Array<{ name: string; platform: string; fleet_maintained_app_id?: number | null }> | null;
    app_store_apps?: Array<{ app_store_id: string | number; platform: string }> | null;
  }>;
  const matched = titles
    .map((t): LibraryTitle => {
      const pkg = t.packages?.[0];
      const app = t.app_store_apps?.[0];
      return {
        titleId: t.id,
        name: t.name,
        package: pkg
          ? { name: pkg.name, platform: pkg.platform, fleetMaintained: !!pkg.fleet_maintained_app_id }
          : undefined,
        appStoreApp: app ? { appStoreId: String(app.app_store_id), platform: app.platform } : undefined,
      };
    })
    .filter(match);
  for (const title of matched) await deleteSoftwareTitle(request, fleetId, title.titleId);
  return matched.length;
}

/** Fetches a single software title's metadata, including its display name. */
export async function getSoftwareTitle(
  request: APIRequestContext,
  fleetId: number,
  titleId: number,
): Promise<{ id: number; name: string; source: string }> {
  const res = await request.get(apiUrl(`software/titles/${titleId}`), {
    headers: authHeaders(),
    params: { fleet_id: String(fleetId) },
  });
  await expectOk(res, `Failed to fetch software title ${titleId}`);
  const body = await res.json();
  const t = body.software_title;
  return { id: t.id, name: t.name, source: t.source };
}

/**
 * The managed configuration stored for an App Store or Play Store app on one
 * fleet (`software_title.app_store_app.configuration`): a JSON object for
 * Android, an XML string for iOS / iPadOS, null when none is set.
 */
export async function getAppStoreAppConfiguration(
  request: APIRequestContext,
  fleetId: number,
  titleId: number,
): Promise<unknown> {
  const res = await request.get(apiUrl(`software/titles/${titleId}`), {
    headers: authHeaders(),
    params: { fleet_id: String(fleetId) },
  });
  await expectOk(res, `Failed to fetch software title ${titleId}`);
  const app = (await res.json()).software_title?.app_store_apps?.[0];
  if (!app) throw new Error(`Software title ${titleId} has no app store app on fleet ${fleetId}`);
  return app.configuration ?? null;
}

export interface SoftwarePackageDetail {
  name: string;
  selfService: boolean;
  version: string;
  /** SHA-256 Fleet recorded at upload; what a download should hash to. */
  hashSha256: string;
  /** Scripts Fleet generated (or the user edited) — what Advanced options renders. */
  preInstallQuery: string;
  installScript: string;
  postInstallScript: string;
  uninstallScript: string;
  /**
   * The title's version pin: `''` tracks latest, `'1.2.3'` pins that exact
   * version, `'^1'` pins the 1.x major. Fleet-maintained apps only.
   */
  pinnedVersion: string;
  /** Cached Fleet-maintained versions, newest first as the Versions modal lists them. */
  fleetMaintainedVersions: string[];
  /** The package's label scope, by label name — at most one of these is non-empty. */
  labelsIncludeAny: string[];
  labelsIncludeAll: string[];
  labelsExcludeAny: string[];
}

/**
 * Reads a title's active installer package metadata. `self_service` lives on
 * `software_title.software_package` (a back-compat alias Fleet still returns,
 * pointing at the first-added package; `packages[0]` is the modern shape).
 * Returns null for titles with no custom package (FMA / app-store /
 * host-reported). The definitive way to verify an Edit-software round-trip
 * persisted — a reopened modal renders stale config.
 */
export async function getSoftwarePackage(
  request: APIRequestContext,
  fleetId: number,
  titleId: number,
): Promise<SoftwarePackageDetail | null> {
  const res = await request.get(apiUrl(`software/titles/${titleId}`), {
    headers: authHeaders(),
    params: { fleet_id: String(fleetId) },
  });
  await expectOk(res, `Failed to fetch software title ${titleId}`);
  const body = await res.json();
  const t = body.software_title;
  const pkg = t?.packages?.[0];
  if (!pkg) return null;
  return {
    name: pkg.name,
    selfService: !!pkg.self_service,
    version: pkg.version ?? '',
    hashSha256: pkg.hash_sha256 ?? '',
    preInstallQuery: pkg.pre_install_query ?? '',
    installScript: pkg.install_script ?? '',
    postInstallScript: pkg.post_install_script ?? '',
    uninstallScript: pkg.uninstall_script ?? '',
    pinnedVersion: pkg.pinned_version ?? '',
    fleetMaintainedVersions: ((pkg.fleet_maintained_versions ?? []) as { version: string }[]).map(
      (v) => v.version,
    ),
    labelsIncludeAny: ((pkg.labels_include_any ?? []) as { name: string }[]).map((l) => l.name),
    labelsIncludeAll: ((pkg.labels_include_all ?? []) as { name: string }[]).map((l) => l.name),
    labelsExcludeAny: ((pkg.labels_exclude_any ?? []) as { name: string }[]).map((l) => l.name),
  };
}

/**
 * Which of `hostIds` Fleet offers a title to — lists in the host's Library as
 * available to install — sorted. A label scope on the package decides it
 * server-side, so a simulation answers as well as a VM.
 */
export async function hostsOfferedTitle(
  request: APIRequestContext,
  hostIds: number[],
  titleId: number,
): Promise<number[]> {
  const offered: number[] = [];
  for (const hostId of hostIds) {
    if (await getHostSoftwareState(request, hostId, titleId)) offered.push(hostId);
  }
  return offered.sort((a, b) => a - b);
}

/** One row of the Vulnerabilities list, as Fleet's API returns it. */
export interface ListedVulnerability {
  cve: string;
  /** Hosts affected in the list's scope; refreshed by Fleet's hourly vulnerabilities job. */
  hostsCount: number;
  cisaKnownExploit: boolean;
  /** `null` when no EPSS score is known, which hides the exploit icon beside it. */
  epssProbability: number | null;
}

/**
 * The Vulnerabilities list (`GET /vulnerabilities`) for a scope: All fleets when
 * `fleetId` is omitted, Unassigned at 0. `exploit` narrows it to CISA's known
 * exploits (premium), `query` to a CVE.
 */
export async function listVulnerabilities(
  request: APIRequestContext,
  opts: { fleetId?: number; exploit?: boolean; query?: string; perPage?: number } = {},
): Promise<ListedVulnerability[]> {
  const params: Record<string, string> = { per_page: String(opts.perPage ?? 500) };
  if (opts.fleetId !== undefined) params.fleet_id = String(opts.fleetId);
  if (opts.exploit) params.exploit = 'true';
  if (opts.query) params.query = opts.query;
  const res = await request.get(apiUrl('vulnerabilities'), { headers: authHeaders(), params });
  await expectOk(res, 'Failed to list vulnerabilities');
  return (
    ((await res.json()).vulnerabilities ?? []) as Array<{
      cve: string;
      hosts_count: number;
      cisa_known_exploit?: boolean;
      epss_probability?: number | null;
    }>
  ).map((v) => ({
    cve: v.cve,
    hostsCount: v.hosts_count,
    cisaKnownExploit: !!v.cisa_known_exploit,
    epssProbability: v.epss_probability ?? null,
  }));
}

/**
 * The hosts Fleet lists for a CVE (`/hosts?vulnerability=`), what a CVE row's
 * "View all hosts" opens. Computed live, unlike the list's hourly counts.
 */
/**
 * The CVEs of the software a host has installed, by Fleet's reading of its
 * inventory (`GET /hosts/:id/software?vulnerable=true`), in the order Fleet lists
 * the software. The host's own live answer, unlike a fleet's hourly CVE counts.
 */
export async function listHostCves(request: APIRequestContext, hostId: number): Promise<string[]> {
  const res = await request.get(apiUrl(`hosts/${hostId}/software`), {
    headers: authHeaders(),
    params: { vulnerable: 'true', per_page: '100' },
  });
  await expectOk(res, `Failed to list the vulnerable software on host ${hostId}`);
  const rows = ((await res.json()).software ?? []) as Array<{
    installed_versions: Array<{ vulnerabilities: string[] | null }> | null;
  }>;
  return rows.flatMap((r) => (r.installed_versions ?? []).flatMap((v) => v.vulnerabilities ?? []));
}

/** A title on a host that Fleet has matched CVEs to, as its inventory names it. */
export interface HostVulnerableTitle {
  /** What the host's tables show: the display name when the title has one. */
  shownAs: string;
  /** Every CVE of every installed version, once each, in Fleet's order: what a Vulnerabilities cell counts. */
  cves: string[];
}

/**
 * The host's vulnerable software (`GET /hosts/:id/software?vulnerable=true`), by title, in the order Fleet
 * lists it: what Host details' Inventory and My device's Software tab show in their Vulnerabilities column.
 */
export async function listHostVulnerableTitles(
  request: APIRequestContext,
  hostId: number,
): Promise<HostVulnerableTitle[]> {
  const res = await request.get(apiUrl(`hosts/${hostId}/software`), {
    headers: authHeaders(),
    params: { vulnerable: 'true', per_page: '100' },
  });
  await expectOk(res, `Failed to list the vulnerable software on host ${hostId}`);
  const rows = ((await res.json()).software ?? []) as Array<{
    name: string;
    display_name?: string;
    installed_versions: Array<{ vulnerabilities: string[] | null }> | null;
  }>;
  return rows
    .map((r) => ({
      shownAs: r.display_name || r.name,
      cves: [...new Set((r.installed_versions ?? []).flatMap((v) => v.vulnerabilities ?? []))],
    }))
    .filter((t) => t.cves.length > 0);
}

export async function listVulnerabilityHosts(
  request: APIRequestContext,
  cve: string,
  fleetId?: number,
): Promise<Array<{ id: number; displayName: string }>> {
  const params: Record<string, string> = { vulnerability: cve, per_page: '1000' };
  if (fleetId !== undefined) params.fleet_id = String(fleetId);
  const res = await request.get(apiUrl('hosts'), { headers: authHeaders(), params });
  await expectOk(res, `Failed to list the hosts affected by ${cve}`);
  return ((await res.json()).hosts as Array<{ id: number; display_name: string }>).map((h) => ({
    id: h.id,
    displayName: h.display_name,
  }));
}

/** A CVE whose detail page renders, as `findRenderableCve` found it. */
export interface RenderableCve {
  cve: string;
  /**
   * The endpoint's `details_link`: NVD's page for the CVE, or `''` when Fleet has
   * no NVD publish date for it, and the detail page then shows no "Visit NVD page"
   * link. `CveDetailPage.assertOk` expects the link from this.
   */
  detailsLink: string;
}

/**
 * First CVE in `cves` that Fleet's CVE detail endpoint can actually render, with
 * the NVD link the page will show for it, or null when none of them can.
 *
 * The software-version page links every CVE Fleet's matcher has attached to the
 * version, but `GET /vulnerabilities/:cve` answers **204** for one that
 * `vulnerability_host_counts` hasn't counted yet — the aggregate refreshes on its
 * own schedule — and the page renders that as "Vulnerability not detected". A
 * CVE NVD hasn't published yet renders too, without its NVD link (below); only
 * the host count decides whether the page renders.
 * So a flow that clicks the top row can land on that empty state.
 *
 * The condition is a race with Fleet's aggregation rather than a property of any
 * platform: a CVE matched in the last few hours has no count and the same CVE
 * resolves a day later. Whichever row happens to sort first is therefore the
 * *most* likely to be unrenderable, which is why callers pass the CVEs in the
 * order the page renders them and click the one this returns instead of the first.
 *
 * **Probe the page's scope.** The detail page asks for the CVE within the fleet
 * it's scoped to (`?fleet_id=`), and Fleet answers **204** when the CVE is known
 * but no host *in that fleet* is affected — which the page renders as the same
 * empty state. That happens when a fleet-scoped software page lists a version
 * whose hosts were only passing through the fleet (a simulation borrowed onto
 * VMs by a label-targeting spec): Fleet's per-fleet software list keeps it until
 * its hourly refresh, while the per-fleet vulnerability counts already don't. So
 * callers pass the page's `fleetId` (`fleetIdFromUrl(page.url())`), and only a
 * 200 counts — `res.ok()` would take the 204.
 *
 * Probes sequentially and stops at the first hit — the renderable CVE is
 * usually the first or second row, and these run against a shared QA instance.
 *
 * Both gaps are Fleet's aggregates refreshing on their own schedules rather than
 * defects, so the probe is part of how these flows pick a CVE, not a workaround
 * waiting on a fix.
 *
 * **`affects` picks by what the page will show.** The page renders a "Vulnerable
 * OS" card when the CVE affects an operating system and a "Vulnerable software"
 * card when it affects software; a WebKit CVE has both, and the one sorting first
 * changes with the data. `affects: 'os'` takes the first CVE with an OS row,
 * `affects: 'software'` the first with a software row.
 *
 * **The NVD link comes with the answer.** Fleet also matches CVEs from the OS
 * vendors' feeds, some before NVD publishes them, and its NVD metadata (`cve_meta`)
 * is loaded on its vulnerabilities cron, on free only since fleetdm/fleet#61080, so
 * it can lag a match too. For a CVE with no NVD publish date the endpoint answers
 * `details_link: ""` and the page hides "Visit NVD page", which would open NVD's
 * "CVE ID Not Found". The page renders the link from this same endpoint, so
 * `detailsLink` is what it will show. `withNvdLink` takes the first CVE that has
 * one, for a flow that clicks it.
 *
 * A 204 is the one miss: any other status than 200 throws, so an instance
 * failing to answer isn't read as "nothing renders" and a skip. So does a 200
 * with no `details_link`, which would leave the page's link unchecked.
 */
export async function findRenderableCve(
  request: APIRequestContext,
  cves: string[],
  fleetId: number | undefined,
  opts: { affects?: 'os' | 'software'; withNvdLink?: boolean } = {},
): Promise<RenderableCve | null> {
  for (const cve of cves) {
    const res = await request.get(apiUrl(`vulnerabilities/${cve}`), {
      headers: authHeaders(),
      params: fleetId === undefined ? undefined : { fleet_id: String(fleetId) },
    });
    if (res.status() === 204) continue;
    await expectOk(res, `Failed to read ${cve}`);
    const body = (await res.json()) as {
      vulnerability?: { details_link?: unknown };
      os_versions?: unknown[] | null;
      software?: unknown[] | null;
    };
    const detailsLink = body.vulnerability?.details_link;
    if (typeof detailsLink !== 'string') {
      throw new Error(`Fleet's answer for ${cve} carries no vulnerability.details_link`);
    }
    if (opts.withNvdLink && !detailsLink) continue;
    if (opts.affects) {
      const rows = opts.affects === 'os' ? body.os_versions : body.software;
      if (!rows || rows.length === 0) continue;
    }
    return { cve, detailsLink };
  }
  return null;
}

/**
 * The vulnerable versions of one software title a host has installed, as Fleet
 * reports them for the host (`GET /hosts/:id/software?vulnerable=true`). A host
 * flow that means to follow *this host's* software clicks one of these on the
 * title page, rather than the title's first vulnerable version, which in a
 * fleet-scoped view can belong to other hosts.
 */
export async function hostVulnerableVersions(
  request: APIRequestContext,
  hostId: number,
  softwareName: string,
): Promise<string[]> {
  const res = await request.get(apiUrl(`hosts/${hostId}/software`), {
    headers: authHeaders(),
    params: { vulnerable: 'true', query: softwareName, per_page: '100' },
  });
  await expectOk(res, `Failed to read host ${hostId}'s vulnerable software`);
  const software = ((await res.json()).software ?? []) as Array<{
    name: string;
    display_name?: string;
    installed_versions?: Array<{ version: string; vulnerabilities?: unknown[] | null }>;
  }>;
  // The host's table links a title by its display name when it has one.
  return software
    .filter((s) => s.name === softwareName || s.display_name === softwareName)
    .flatMap((s) => s.installed_versions ?? [])
    .filter((v) => (v.vulnerabilities ?? []).length > 0)
    .map((v) => v.version);
}

/** Scripts an upload can carry. `.exe` and `.tar.gz` require both install and uninstall. */
export interface PackageScripts {
  installScript?: string;
  uninstallScript?: string;
  /**
   * An osquery query the host runs before installing: no rows, and orbit stops
   * there and Fleet records a failed install — without running the install
   * script, and without the error a failed install script hands orbit.
   */
  preInstallQuery?: string;
}

/**
 * Uploads a package built in memory (a generated `.deb`, say) and returns the
 * title it created. The API twin of {@link uploadSoftwarePackage}, for specs
 * whose package is decided at run time. Unlike that helper a 409 is an error:
 * a run-time package is named to be new, so a clash means a leftover the caller
 * should hear about.
 *
 * `automaticInstall` is the upload form's **Deploy**: Fleet also creates an
 * `[Install software] <title> (<ext>)` policy on the fleet whose automation
 * installs the package on every host that fails it — every host missing it.
 */
export async function uploadSoftwarePackageBuffer(
  request: APIRequestContext,
  fleetId: number,
  fileName: string,
  buffer: Buffer,
  scripts: PackageScripts = {},
  { automaticInstall = false }: { automaticInstall?: boolean } = {},
): Promise<SoftwarePackageRef> {
  const res = await request.post(apiUrl('software/package'), {
    headers: authHeaders(),
    multipart: {
      software: { name: fileName, mimeType: 'application/octet-stream', buffer },
      ...(fleetId ? { fleet_id: String(fleetId) } : {}),
      ...(scripts.installScript ? { install_script: scripts.installScript } : {}),
      ...(scripts.uninstallScript ? { uninstall_script: scripts.uninstallScript } : {}),
      ...(scripts.preInstallQuery ? { pre_install_query: scripts.preInstallQuery } : {}),
      ...(automaticInstall ? { automatic_install: 'true' } : {}),
    },
    timeout: 120_000,
  });
  await expectOk(res, `Upload failed for ${fileName} on fleet ${fleetId}`);
  const ref = await findSoftwareTitleByPackageName(request, fleetId, fileName);
  if (!ref) throw new Error(`Uploaded ${fileName} but couldn't find it in software titles`);
  return ref;
}

/**
 * Replaces a title's package with a new file — what Edit software → choosing
 * a new file does. The title keeps its id, so a host that installed the old
 * version now sees the new one as the library version.
 */
export async function replaceSoftwarePackage(
  request: APIRequestContext,
  fleetId: number,
  titleId: number,
  fileName: string,
  buffer: Buffer,
): Promise<void> {
  const res = await request.patch(apiUrl(`software/titles/${titleId}/package`), {
    headers: authHeaders(),
    multipart: {
      software: { name: fileName, mimeType: 'application/octet-stream', buffer },
      fleet_id: String(fleetId),
    },
    timeout: 120_000,
  });
  await expectOk(res, `Failed to replace the package on title ${titleId}`);
}

/** Queues an install of a title's current package on one host. */
export async function installSoftwareOnHost(
  request: APIRequestContext,
  hostId: number,
  titleId: number,
): Promise<void> {
  const res = await request.post(apiUrl(`hosts/${hostId}/software/${titleId}/install`), {
    headers: authHeaders(),
  });
  await expectOk(res, `Failed to queue install of title ${titleId} on host ${hostId}`);
}

/** Queues an uninstall of a title on one host. */
export async function uninstallSoftwareOnHost(
  request: APIRequestContext,
  hostId: number,
  titleId: number,
): Promise<void> {
  const res = await request.post(apiUrl(`hosts/${hostId}/software/${titleId}/uninstall`), {
    headers: authHeaders(),
  });
  await expectOk(res, `Failed to queue uninstall of title ${titleId} on host ${hostId}`);
}

/**
 * Fleet's per-host install state for a title, as its Library row is built:
 * `pending_install`, `installed`, `failed_install`, `pending_uninstall`,
 * `failed_uninstall`, or null when nothing has been attempted (or the last
 * uninstall succeeded).
 */
export type HostSoftwareStatus =
  | 'pending_install'
  | 'installed'
  | 'failed_install'
  | 'pending_uninstall'
  | 'failed_uninstall'
  | null;

export interface HostSoftwareState {
  status: HostSoftwareStatus;
  /** Versions the host's inventory reports — empty until an inventory refetch sees it. */
  installedVersions: string[];
  /** The version of the installer the Library offers. */
  libraryVersion: string | null;
}

/** One title's install state on a host, or null if the title isn't offered to it. */
export async function getHostSoftwareState(
  request: APIRequestContext,
  hostId: number,
  titleId: number,
): Promise<HostSoftwareState | null> {
  const res = await request.get(apiUrl(`hosts/${hostId}/software`), {
    headers: authHeaders(),
    params: { available_for_install: 'true', per_page: '100' },
  });
  await expectOk(res, `Failed to list installable software on host ${hostId}`);
  const row = ((await res.json()).software ?? []).find((s: { id: number }) => s.id === titleId) as
    | {
        status: HostSoftwareStatus;
        installed_versions: Array<{ version: string }> | null;
        software_package: { version: string } | null;
        app_store_app: { version: string } | null;
      }
    | undefined;
  if (!row) return null;
  return {
    status: row.status ?? null,
    installedVersions: (row.installed_versions ?? []).map((v) => v.version),
    libraryVersion: row.software_package?.version ?? row.app_store_app?.version ?? null,
  };
}

/**
 * How many titles a host's Library offers it — the `count` behind the Library
 * card's "N items", from the same request the card makes
 * (`available_for_install`).
 */
export async function countHostLibraryTitles(request: APIRequestContext, hostId: number): Promise<number> {
  const res = await request.get(apiUrl(`hosts/${hostId}/software`), {
    headers: authHeaders(),
    params: { available_for_install: 'true', per_page: '1' },
  });
  await expectOk(res, `Failed to count the Library of host ${hostId}`);
  return (await res.json()).count as number;
}

/**
 * Waits for a host's install or uninstall of a title to reach `status`. A shared
 * VM works through one queue — scripts, installs, uninstalls — so the budget
 * covers another spec's work landing first. `interval` is how often the status is
 * read; shorten it only where what follows has to be read right after the result.
 */
export async function waitForHostSoftwareStatus(
  request: APIRequestContext,
  hostId: number,
  titleId: number,
  status: HostSoftwareStatus,
  timeout = 300_000,
  interval = 5_000,
): Promise<HostSoftwareState> {
  let state: HostSoftwareState | null = null;
  await expect
    .poll(
      async () => {
        state = await getHostSoftwareState(request, hostId, titleId);
        return state?.status;
      },
      { message: `title ${titleId} never reached ${status} on host ${hostId}`, timeout, intervals: [interval] },
    )
    .toBe(status);
  return state!;
}

/**
 * What the host printed during its newest install or uninstall of a title: the
 * install's output (`software/install/<uuid>/results`), or the uninstall
 * script's. Fleet's status says only that one failed; why is in what the host's
 * package manager said, so a wait that ends on a failure can quote it. Empty
 * when the host has no such activity on record.
 */
export async function lastSoftwareActionOutput(
  request: APIRequestContext,
  hostId: number,
  softwareTitle: string,
  action: 'install' | 'uninstall',
): Promise<string> {
  const type = action === 'install' ? 'installed_software' : 'uninstalled_software';
  const activity = (await listHostActivities(request, hostId)).find(
    (a) => a.type === type && a.details.software_title === softwareTitle,
  );
  if (!activity) return '';
  if (action === 'uninstall') {
    const executionId = activity.details.script_execution_id as string | undefined;
    return executionId ? (await getScriptResult(request, executionId)).output : '';
  }
  const uuid = activity.details.install_uuid as string | undefined;
  if (!uuid) return '';
  const res = await request.get(apiUrl(`software/install/${uuid}/results`), { headers: authHeaders() });
  await expectOk(res, `Failed to read the result of install ${uuid}`);
  return ((await res.json()).results?.output as string | null) ?? '';
}

/**
 * Takes a title off a host and out of the fleet's library — the cleanup every
 * install spec ends with, and the pre-clean for a fixed-name fixture a dead run
 * may have left installed. Uninstalls first when the host still has it, since
 * deleting a title from the library leaves whatever it installed on the host.
 *
 * As cleanup it waits for the uninstall only, not for the host to re-report:
 * the refetch is hygiene for the *next* run, whose own pre-clean
 * ({@link ensureNotInstalled}) already handles a stale inventory, and on a VM
 * other specs are queueing work on it can cost minutes a `finally` doesn't have.
 */
export async function removeTitleFromHost(
  request: APIRequestContext,
  fleetId: number,
  hostId: number,
  titleId: number,
  opts: { settleInventory?: boolean } = {},
): Promise<void> {
  await ensureNotInstalled(request, hostId, titleId, { settleInventory: opts.settleInventory ?? false });
  await deleteSoftwareTitle(request, fleetId, titleId);
}

/**
 * Uninstalls a title from a host if the host has it, and waits until the host's
 * inventory agrees it's gone.
 *
 * Waiting on the inventory, not just the uninstall's status, is what lets the
 * next run start clean: until the host re-reports, its Library row keeps showing
 * the old installed version, and a spec that then expects "Install" finds
 * "Reinstall". Also the pre-clean for software a dead run left on a host after
 * its title was deleted — adding the title back is what makes the install
 * visible again.
 */
export async function ensureNotInstalled(
  request: APIRequestContext,
  hostId: number,
  titleId: number,
  opts: { settleInventory?: boolean } = {},
): Promise<void> {
  const state = await getHostSoftwareState(request, hostId, titleId);
  if (!state || (state.status !== 'installed' && state.installedVersions.length === 0)) return;
  await uninstallSoftwareOnHost(request, hostId, titleId);
  if (opts.settleInventory === false) {
    await waitForHostSoftwareStatus(request, hostId, titleId, null);
  } else {
    await waitForSoftwareSettled(request, hostId, titleId, null);
  }
}

/**
 * Fleet's version order (`compareVersions` in the frontend, which picks the
 * Library's Update vs Reinstall): segment by segment, a missing segment reads as
 * 0 — so Windows' `2.7032.0.0` is `2.7032.0`. Negative, zero or positive.
 */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

const sameVersion = (a: string, b: string): boolean => compareVersions(a, b) === 0;

/**
 * Waits for an install or uninstall to finish *and* for the host's software
 * inventory to reflect it — the state the Library's Installed version and the
 * Inventory tab are built from.
 *
 * Three steps, in this order:
 *
 *  1. The status settles.
 *  2. A collection runs after that: wait out any refetch already outstanding,
 *     then baseline `detail_updated_at`, ask for a refetch, wait for it to move.
 *     Fleet queues a refetch after every install and uninstall, and one queued
 *     by the previous action on this host can still be running on data from
 *     before this one — a refetch asked for meanwhile merges into it, and its
 *     landing would pass for this one's. A baseline taken before the action could be
 *     overtaken by a routine collection landing mid-install; and it's
 *     `detail_updated_at`, not `software_updated_at`, because the latter only
 *     moves when the inventory changes — never after a failed uninstall, say
 *     (see `HostCollectedAtField` in hosts.ts). A refetch is asked for rather than
 *     waited out, since the next unprompted collection can be an hour away.
 *  3. The inventory shows what the status implies: present after `installed`
 *     or `failed_uninstall`, absent after a clean uninstall or `failed_install`.
 *     The detail results of a refetch can be stored seconds before its software
 *     results, so step 2 alone can return a beat early. If the inventory still
 *     disagrees a minute after the collection, steps 2–3 run once more.
 *
 * Pass `version` when the host already had the title — an update — so the
 * wait is for that version, not for any. Pass `inventoryName` for a title Fleet
 * may not have tied to what the host reports (see {@link getHostInventoryVersions}):
 * an unlinked title's installed versions stay empty, so step 3 also reads the
 * host's inventory by the name the host uses, and counts the software as listed
 * if either reading shows it.
 */
export async function waitForSoftwareSettled(
  request: APIRequestContext,
  hostId: number,
  titleId: number,
  status: HostSoftwareStatus,
  opts: { timeout?: number; inventory?: 'present' | 'absent'; version?: string; inventoryName?: string } = {},
): Promise<HostSoftwareState> {
  await waitForHostSoftwareStatus(request, hostId, titleId, status, opts.timeout);

  const inventory =
    opts.inventory ?? (status === 'installed' || status === 'failed_uninstall' ? 'present' : 'absent');
  let state: HostSoftwareState | null = null;
  const agrees = async (): Promise<boolean> => {
    state = await getHostSoftwareState(request, hostId, titleId);
    if (opts.version) return state?.installedVersions.some((v) => sameVersion(v, opts.version!)) ?? false;
    const listed =
      (state?.installedVersions.length ?? 0) > 0 ||
      (!!opts.inventoryName && (await getHostInventoryVersions(request, hostId, opts.inventoryName)).length > 0);
    return listed === (inventory === 'present');
  };

  // The refetch Fleet queued after the previous install or uninstall on this
  // host may still be running on data from before this one, so it lands first.
  // A second round covers a routine collection that was already in flight.
  await waitForNoPendingRefetch(request, hostId);
  for (let round = 1; round <= 2; round++) {
    const since = await getHostCollectedAt(request, hostId, 'detail_updated_at');
    await waitForHostRefetch(request, hostId, { since, refetch: true });
    const settled = await expect
      .poll(agrees, { timeout: 60_000, intervals: [5_000] })
      .toBe(true)
      .then(() => true)
      .catch(() => false);
    if (settled) return state!;
  }
  throw new Error(
    `host ${hostId}'s inventory never showed ${opts.inventoryName ?? `title ${titleId}`} ` +
      `${opts.version ?? inventory} after ${status}, over two collections`,
  );
}

/**
 * Waits until the host's inventory lists a title (`listed`) or no longer does
 * (`gone`), once its install or uninstall has settled. The cheaper sibling of
 * {@link waitForSoftwareSettled}, for a title whose inventory is known to
 * disagree at the start: a package the host never had, then one it has.
 *
 * Fleet asks the host for fresh vitals itself when an install or uninstall
 * succeeds, and that collection normally carries the change, so this only
 * watches the inventory. It asks for a refetch of its own only when none has
 * been outstanding for 20 seconds while the inventory still disagrees: Fleet's
 * request can merge into a collection that was already under way, and a
 * refetch's software results can land seconds after its vitals. One collection
 * a call, where `waitForSoftwareSettled` waits out one and then makes another.
 *
 * Not for a title that may already be in the state asked for (a durable
 * fixture read before anything was done to it): there the inventory can agree
 * for the wrong reason, and `waitForSoftwareSettled` is the one that proves a
 * collection ran afterwards.
 */
export async function waitForInventoryToFollow(
  request: APIRequestContext,
  hostId: number,
  titleId: number,
  expected: 'listed' | 'gone',
  timeout = 300_000,
): Promise<HostSoftwareState> {
  let state: HostSoftwareState | null = null;
  // Consecutive reads, 5 s apart, with no refetch outstanding.
  let quiet = 0;
  await expect
    .poll(
      async () => {
        state = await getHostSoftwareState(request, hostId, titleId);
        // Deleted, or no longer offered: its inventory can't be read, and an
        // empty answer would pass for "gone".
        if (!state) throw new Error(`title ${titleId} isn't offered to host ${hostId}, so its inventory can't be followed`);
        if ((state.installedVersions.length > 0) === (expected === 'listed')) return true;
        quiet = (await getHostRefetchRequested(request, hostId)) ? 0 : quiet + 1;
        if (quiet >= 4) {
          await requestHostRefetch(request, hostId);
          quiet = 0;
        }
        return false;
      },
      {
        message: `host ${hostId}'s inventory never ${expected === 'listed' ? 'listed' : 'dropped'} title ${titleId}`,
        timeout,
        intervals: [5_000],
      },
    )
    .toBe(true);
  return state!;
}

/**
 * Versions of `name` in the host's own software inventory, by the name the host
 * reports — independent of any library title. Needed where Fleet hasn't tied a
 * title to what the host reports: a new `.exe` title is named from the
 * installer's ProductName ("7-Zip") while Windows lists the program by its
 * DisplayName ("7-Zip 26.01 (x64)"), so the title shows no installed version
 * until something links them.
 */
export async function getHostInventoryVersions(
  request: APIRequestContext,
  hostId: number,
  name: string,
): Promise<string[]> {
  const res = await request.get(apiUrl(`hosts/${hostId}/software`), {
    headers: authHeaders(),
    params: { query: name, per_page: '50' },
  });
  await expectOk(res, `Failed to read the software inventory of host ${hostId}`);
  const rows = ((await res.json()).software ?? []) as Array<{
    name: string;
    installed_versions: Array<{ version: string }> | null;
  }>;
  return rows.filter((r) => r.name === name).flatMap((r) => (r.installed_versions ?? []).map((v) => v.version));
}

/** An installer in a fleet's library, as a cleanup sweep needs to recognise it. */
export interface InstallableTitle {
  titleId: number;
  name: string;
  /** The installer's file name — for a Fleet-maintained app, the one Fleet fetched. */
  packageName: string;
  fleetMaintained: boolean;
}

/** Every installer in a fleet's library (packages and Fleet-maintained apps). */
export async function listInstallableTitles(
  request: APIRequestContext,
  fleetId: number,
): Promise<InstallableTitle[]> {
  const res = await request.get(apiUrl('software/titles'), {
    headers: authHeaders(),
    params: { fleet_id: String(fleetId), available_for_install: 'true', per_page: '200' },
  });
  await expectOk(res, `Failed to list installable titles on fleet ${fleetId}`);
  const titles = ((await res.json()).software_titles ?? []) as Array<{
    id: number;
    name: string;
    packages?: Array<{ name: string; fleet_maintained_app_id?: number | null }> | null;
  }>;
  return titles.flatMap((t) => {
    const pkg = t.packages?.[0];
    return pkg
      ? [{ titleId: t.id, name: t.name, packageName: pkg.name, fleetMaintained: !!pkg.fleet_maintained_app_id }]
      : [];
  });
}

/** Names in a host's software inventory that contain `query` (Fleet's own search). */
export async function listHostSoftwareNames(
  request: APIRequestContext,
  hostId: number,
  query: string,
): Promise<string[]> {
  const res = await request.get(apiUrl(`hosts/${hostId}/software`), {
    headers: authHeaders(),
    params: { query, per_page: '100' },
  });
  await expectOk(res, `Failed to read the software inventory of host ${hostId}`);
  return (((await res.json()).software ?? []) as Array<{ name: string }>).map((r) => r.name);
}

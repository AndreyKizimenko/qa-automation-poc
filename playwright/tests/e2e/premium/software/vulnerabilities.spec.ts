/**
 * Software vulnerability flows on premium — list, version, CVE detail, and
 * host-level vulnerable software click-through.
 *
 * Scope: Unassigned only (the premium variant of a tier-agnostic flow;
 * a Workstations variant isn't included because vulnerability data is
 * surfaced from osquery hosts, not from team-scoped uploads).
 *
 * Every test here drives Fleet's `vulnerable=true` software-titles query, which
 * is by far the slowest the suite issues — 8-15s per page on the QA instances
 * against 0.5s unfiltered — and it degrades sharply when requests overlap: four
 * at once measured ~60s each. Under the project's `fullyParallel` these tests
 * would be split across workers and spend that cost on each other, so the file
 * runs in one worker. `default` rather than `serial` keeps them independent, so
 * one failure doesn't skip the rest.
 */
import { test, expect } from '@fixtures';
import type { Page } from '@playwright/test';
import type { SoftwareTitlesPage } from '@pages';
import {
  getApiToken,
  findHostByPlatform,
  findVulnerableSoftwareBySources,
  findRenderableCve,
  hostVulnerableVersions,
  listHostCves,
  listVulnerabilities,
  listVulnerabilityHosts,
  requireRealHost,
  type HostRef,
  type SoftwareTitleRef,
} from '@helpers/api';
import { fleetIdFromUrl } from '@helpers/team-scope';
import { expectRowHasVulnData, expectSingleCve, assertVulnTooltip } from '@helpers/vuln';

test.describe.configure({ mode: 'default' });

// Even unopposed, a flow that applies the filter and turns three pages spends
// most of a minute waiting on the server, which is the whole project default.
test.beforeEach(() => {
  test.setTimeout(180_000);
});

const OS_KEYS = ['macos', 'deb', 'windows'] as const;
type OsKey = typeof OS_KEYS[number];

const OS_SOURCES: Record<OsKey, string[]> = {
  macos: ['apps'],
  deb: ['deb_packages'],
  windows: ['programs', 'chocolatey_packages'],
};

const OS_LABELS: Record<OsKey, string> = {
  macos: 'macOS',
  deb: 'Linux (deb)',
  windows: 'Windows',
};

let softwareByOS: Partial<Record<OsKey, SoftwareTitleRef>> = {};
const hostByOS: Partial<Record<OsKey, HostRef>> = {};

test.beforeAll(async () => {
  // findVulnerableSoftwareBySources walks the `vulnerable=true` list, up to ten
  // pages, one after another. A page takes from 0.1 s to a second or two idle and
  // more beside a sibling worker. Sequential is deliberate (the query degrades
  // sharply under concurrency), so the budget has to cover the walk; at the 60s
  // hook default a slow instance takes down every test in the file.
  test.setTimeout(240_000);

  const baseURL = process.env.FLEET_URL!;
  const token = await getApiToken(baseURL);

  // Scoped to Unassigned, which is where every title-path test below navigates.
  softwareByOS = await findVulnerableSoftwareBySources(baseURL, token, OS_SOURCES, {
    fleetId: 0,
  });

  const [macHost, linuxHost, winHost] = await Promise.all([
    findHostByPlatform(baseURL, token, 'darwin'),
    findHostByPlatform(baseURL, token, 'linux'),
    findHostByPlatform(baseURL, token, 'windows'),
  ]);

  if (macHost) hostByOS.macos = macHost;
  if (linuxHost) hostByOS.deb = linuxHost;
  if (winHost) hostByOS.windows = winHost;
});

/** Opens the vulnerable-filtered title list for Unassigned. */
async function openVulnerableTitles(
  softwareTitles: SoftwareTitlesPage,
  page: Page,
): Promise<void> {
  await softwareTitles.goto();
  await softwareTitles.teamDropdown.select('Unassigned');
  await softwareTitles.filter.applyVulnerable();
  await expect(page).toHaveURL(/vulnerable=true/);
}

// `vulnerable=true` is fleet-scoped (fleetdm/fleet#50059): a title whose only
// vulnerable version is on a host in another fleet stays out of Unassigned's
// list, so every row it lists carries CVEs for this scope, never "---". Free has
// a single scope, so its counterpart can't catch a leak between fleets.
test(
  'Software Titles — every vulnerable-filtered row reports vulnerability data',
  async ({ softwareTitles, page }) => {
    await openVulnerableTitles(softwareTitles, page);

    const rows = softwareTitles.table.table.locator('tbody tr');
    const rowCount = await rows.count();
    for (let i = 0; i < rowCount; i++) {
      await expectRowHasVulnData(page, rows.nth(i));
    }
  },
);

test('Software Titles — vulnerable filter, pagination, and column checks', async ({
  softwareTitles,
  page,
}) => {
  await openVulnerableTitles(softwareTitles, page);

  const multiRow = await softwareTitles.table.findRowByColumnPattern('Vulnerabilities', /^\d+ vulnerabilities$/);
  if (multiRow) {
    await assertVulnTooltip(page, multiRow);
  }

  const singleRow = await softwareTitles.table.findRowByColumnPattern('Vulnerabilities', /^CVE-\d{4}-\d+$/);
  if (singleRow) {
    await expectSingleCve(page, singleRow);
  }

  if (await softwareTitles.pagination.nextIfEnabled(softwareTitles.table)) {
    await softwareTitles.pagination.nextIfEnabled(softwareTitles.table);
    await softwareTitles.pagination.previousIfEnabled(softwareTitles.table);
  }
});

for (const osKey of OS_KEYS) {
  test(`${OS_LABELS[osKey]} — software titles → version → CVE detail flow`, async ({
    softwareTitles,
    softwareTitleDetail,
    softwareVersionDetail,
    cveDetail,
    page,
    request,
  }) => {
    test.skip(!softwareByOS[osKey], `No ${OS_LABELS[osKey]} software found`);
    const ref = softwareByOS[osKey]!;

    await softwareTitles.goto();
    await softwareTitles.teamDropdown.select('Unassigned');
    await softwareTitles.filter.applyVulnerable();
    await softwareTitles.searchByName(ref.name);
    await softwareTitles.clickSoftwareTitle(ref.name);

    await softwareTitleDetail.waitForReady();
    await softwareTitleDetail.clickFirstVersionWithVulnerabilities();

    await softwareVersionDetail.waitForReady();
    // Fleet links every CVE it has matched to this version, but its detail
    // page shows nothing for one not yet in its host counts, and the newest
    // match sorts to the top. Drill into one the detail
    // endpoint can serve, so this covers the click-through rather than racing
    // Fleet's aggregation. The probe also says whether the page shows an NVD
    // link (not for a CVE NVD hasn't published), and the macOS variant, which
    // follows the link out to NVD, takes a CVE that has one.
    const clickNvdLink = osKey === 'macos';
    const cve = await findRenderableCve(
      request,
      await softwareVersionDetail.cveNames(),
      fleetIdFromUrl(page.url()),
      { withNvdLink: clickNvdLink },
    );
    test.skip(
      !cve,
      clickNvdLink
        ? 'No CVE on this version has a renderable detail page with an NVD link yet'
        : 'No CVE on this version has a renderable detail page yet',
    );
    await softwareVersionDetail.clickCve(cve!.cve);

    await expect(page).toHaveURL(/\/software\/vulnerabilities\/CVE-/);
    await cveDetail.assertOk(cve!, { clickNvdLink });
  });
}

test('Vulnerabilities tab — search narrows to a single CVE', async ({
  softwareTitles,
  vulnerabilitiesList,
}) => {
  await softwareTitles.goto();
  await softwareTitles.teamDropdown.select('Unassigned');
  await softwareTitles.gotoVulnerabilitiesTab();

  // Searching a full CVE id (unique) must collapse the list to that one row.
  const cveName = await vulnerabilitiesList.firstCveName();
  await vulnerabilitiesList.search.fill(cveName);
  await expect(vulnerabilitiesList.table.table.locator('tbody tr')).toHaveCount(1);
  await expect(vulnerabilitiesList.table.firstRowPrimaryLink).toHaveText(cveName, {
    useInnerText: true,
  });
});

/**
 * The exploited filter lists the CVEs CISA reports as exploited, and each row
 * says so with an icon beside its Probability of exploit. Fleet draws the icon
 * only beside a score (`ProbabilityOfExploit`: no EPSS, no icon), so the
 * expectation per row comes from the API's `epss_probability` rather than
 * "every row" — Fleet's own feeds can leave a known exploit unscored. The load
 * fleet's templated inventory carries ~100 of them (96 on 2026-10-03).
 */
test('Vulnerabilities tab — exploited-vulnerabilities filter', async ({
  softwareTitles,
  vulnerabilitiesList,
  request,
  page,
}) => {
  await softwareTitles.goto();
  await softwareTitles.teamDropdown.select('Unassigned');
  await softwareTitles.gotoVulnerabilitiesTab();

  await vulnerabilitiesList.selectExploitedFilter('Exploited vulnerabilities');
  await expect(page).toHaveURL(/exploit=true/);
  await expect(vulnerabilitiesList.table.firstRowWithLink).toBeVisible();

  const exploited = new Map(
    (await listVulnerabilities(request, { fleetId: 0, exploit: true })).map((v) => [v.cve, v]),
  );
  const marks = await vulnerabilitiesList.exploitMarks();
  expect(marks.size, 'CVEs listed under the filter').toBeGreaterThan(0);
  for (const [cve, marked] of marks) {
    const listed = exploited.get(cve);
    expect(listed, `${cve} is one the API lists as exploited`).toBeDefined();
    expect(listed!.cisaKnownExploit, `${cve} is a CISA known exploit`).toBe(true);
    expect(marked, `${cve}'s exploit icon`).toBe(listed!.epssProbability !== null);
  }

  const marked = [...marks].find(([, hasIcon]) => hasIcon)?.[0];
  expect(marked, 'a listed CVE with a score, so its icon renders').toBeDefined();
  await vulnerabilitiesList.hoverExploitIcon(marked!);
  await expect(vulnerabilitiesList.exploitTooltip).toContainText('Cybersecurity and Infrastructure Security Agency (CISA)');
});

/**
 * A CVE's count and hosts are its fleet's: the count differs by fleet, and a
 * row's "View all hosts" opens the Hosts list filtered by the CVE. On the VMs
 * fleet: its hosts are the pool's real VMs plus whatever a
 * label-targeting spec borrows for a minute, so the hosts behind a CVE are a
 * set small enough to compare whole.
 *
 * The CVE is chosen through the API as one of the real Linux VM's own whose
 * count on the VMs fleet differs from All fleets' — one the simulations on
 * Unassigned share — rather than by moving hosts to make a difference. It comes
 * from the VM's own software, not from the fleet's CVE list: that list is the
 * hourly vulnerabilities job's, and it also counts a simulation a label spec had
 * borrowed onto the fleet while the job ran, so its CVE may have no live host on
 * the fleet by the time the Hosts list is read. The real VM never leaves the
 * fleet. The counts are the hourly job's, so each is compared with the API's
 * figure for the same scope (re-read until they agree, in case the job runs
 * between the two). The Hosts list is computed live, so it is compared with the
 * live API host list, never with the count.
 */
test("Vulnerabilities — a CVE's host count and hosts are its fleet's", { tag: '@vm-linux' }, async ({
  dashboard,
  softwareTitles,
  vulnerabilitiesList,
  hostsList,
  vmsFleetId,
  request,
  page,
}) => {
  const linuxVm = await requireRealHost(request, 'linux');
  expect(linuxVm.fleetId, `${linuxVm.displayName} is on the VMs fleet`).toBe(vmsFleetId);
  let picked: { cve: string } | undefined;
  for (const candidate of (await listHostCves(request, linuxVm.id)).slice(0, 20)) {
    const inVms = (await listVulnerabilities(request, { fleetId: vmsFleetId, query: candidate })).find(
      (v) => v.cve === candidate,
    );
    if (!inVms?.hostsCount) continue;
    const all = (await listVulnerabilities(request, { query: candidate })).find((a) => a.cve === candidate);
    if (all && all.hostsCount !== inVms.hostsCount) {
      picked = { cve: candidate };
      break;
    }
  }
  expect(picked, `a CVE of ${linuxVm.displayName}'s that hosts on Unassigned share`).toBeDefined();
  const { cve } = picked!;

  const countIn = async (fleetId?: number) =>
    (await listVulnerabilities(request, { fleetId, query: cve })).find((v) => v.cve === cve)?.hostsCount;
  const expectRowCount = async (fleetId?: number) => {
    await vulnerabilitiesList.search.fill(cve);
    await expect(vulnerabilitiesList.row(cve)).toBeVisible();
    await expect(vulnerabilitiesList.table.table.locator('tbody').getByRole('row')).toHaveCount(1);
    await expect(async () => {
      expect(await vulnerabilitiesList.hostsCount(cve)).toBe(await countIn(fleetId));
    }).toPass({ timeout: 30_000 });
    return vulnerabilitiesList.hostsCount(cve);
  };

  await dashboard.goto();
  await dashboard.navbar.goToSoftware();
  await softwareTitles.teamDropdown.selectByLabel('VMs');
  await softwareTitles.gotoVulnerabilitiesTab();
  const vmsCount = await expectRowCount(vmsFleetId);

  await softwareTitles.teamDropdown.select('All fleets');
  const allCount = await expectRowCount(undefined);
  expect(allCount, 'All fleets counts the hosts outside the VMs fleet too').not.toBe(vmsCount);

  await softwareTitles.teamDropdown.selectByLabel('VMs');
  await vulnerabilitiesList.search.fill(cve);
  await vulnerabilitiesList.viewAllHostsFor(cve);

  const url = new URL(page.url());
  expect(url.searchParams.get('vulnerability')).toBe(cve);
  expect(url.searchParams.get('fleet_id')).toBe(String(vmsFleetId));
  await expect(hostsList.filterPill).toContainText(cve);
  await expect(hostsList.table.rowOrEmpty()).toBeVisible();
  await expect(async () => {
    const expected = (await listVulnerabilityHosts(request, cve, vmsFleetId)).map((h) => h.displayName).sort();
    expect(expected.length, `hosts on the VMs fleet affected by ${cve}`).toBeGreaterThan(0);
    expect((await hostsList.hostNames()).sort()).toEqual(expected);
  }).toPass({ timeout: 30_000 });
});

test('Vulnerabilities tab — list, pagination, and CVE detail flow', async ({
  softwareTitles,
  vulnerabilitiesList,
  cveDetail,
  page,
  request,
}) => {
  await softwareTitles.goto();
  await softwareTitles.teamDropdown.select('Unassigned');
  await softwareTitles.gotoVulnerabilitiesTab();

  const cveName = await vulnerabilitiesList.firstCveName();

  if (await vulnerabilitiesList.pagination.nextIfEnabled(vulnerabilitiesList.table)) {
    await vulnerabilitiesList.pagination.nextIfEnabled(vulnerabilitiesList.table);
  }

  await vulnerabilitiesList.vulnerabilitiesTab.click();
  await expect(vulnerabilitiesList.table.firstRowPrimaryLink).toHaveText(cveName, { useInnerText: true });

  const clickedCve = await vulnerabilitiesList.clickFirstCve();
  expect(clickedCve).toBe(cveName);

  await expect(page).toHaveURL(/\/software\/vulnerabilities\/CVE-/);
  // Read the CVE from the endpoint the page renders, for the NVD link it should
  // show. The list holds only CVEs Fleet has counted hosts for, so it renders.
  const cve = await findRenderableCve(request, [cveName], fleetIdFromUrl(page.url()));
  expect(cve, `${cveName} is listed, so its detail page should render`).not.toBeNull();
  await cveDetail.assertOk(cve!);
});

for (const osKey of OS_KEYS) {
  test(`${OS_LABELS[osKey]} host — vulnerable software → version → CVE flow`, async ({
    hostDetails,
    softwareTitleDetail,
    softwareVersionDetail,
    cveDetail,
    page,
    request,
  }) => {
    test.skip(!hostByOS[osKey], `No ${OS_LABELS[osKey]} host with vulnerable software`);
    const host = hostByOS[osKey]!;

    await hostDetails.goto(host.id);
    await hostDetails.openSoftwareTab();
    // macOS hosts open on the "App (macOS)" type, which hides packages and
    // extensions (most vulnerable items); switch to every type.
    await hostDetails.showFullInventory();

    // Retrying waits, not `isVisible()` reads. The host is chosen via the API
    // *because* it reports vulnerable software, so an empty table here is a real
    // failure — and a one-shot `isVisible()` can catch the previous view's empty
    // state mid-refetch and skip the test on a false negative, which is how this
    // silently stopped covering anything.
    await expect(hostDetails.table.firstRow).toBeVisible();

    await hostDetails.applyVulnerableFilter();
    await expect(hostDetails.table.firstRow).toBeVisible();

    const softwareName = await hostDetails.clickFirstSoftware();

    await softwareTitleDetail.waitForReady();
    // Follow the version this host has. The title page lists every version in
    // the fleet's scope, and a fleet-scoped list can still carry a version whose
    // hosts only passed through (a simulation a label-targeting spec borrowed
    // onto the fleet): its first vulnerable row isn't necessarily this host's.
    const [version] = await hostVulnerableVersions(request, host.id, softwareName);
    expect(version, `${host.displayName} should report a vulnerable version of ${softwareName}`).toBeDefined();
    await softwareTitleDetail.clickVersion(version);

    await softwareVersionDetail.waitForReady();
    // Fleet links every CVE it has matched to this version, but its detail
    // page shows nothing for one not yet in its host counts, and the newest
    // match sorts to the top. Drill into one the detail
    // endpoint can serve, so this covers the click-through rather than racing
    // Fleet's aggregation. The probe also says whether the page shows an NVD
    // link: not for a CVE NVD hasn't published.
    const cve = await findRenderableCve(
      request,
      await softwareVersionDetail.cveNames(),
      fleetIdFromUrl(page.url()),
    );
    test.skip(
      !cve,
      'No CVE on this version has a renderable detail page yet',
    );
    await softwareVersionDetail.clickCve(cve!.cve);

    await expect(page).toHaveURL(/\/software\/vulnerabilities\/CVE-/);
    await cveDetail.assertOk(cve!);
  });
}

/**
 * A CVE's "Vulnerable software" table hands off to the hosts running each
 * affected version. The count on the row and the count on the hosts list come
 * from different endpoints, so they can disagree — that agreement is the
 * assertion, together with the filter pill naming the version.
 *
 * The CVE is resolved through `findRenderableCve`, not read off the top of the
 * list: Fleet matches CVEs faster than it counts their hosts and shows an empty
 * detail page for any it hasn't counted yet, with the newest match sorting
 * first. It is the first one with a software row (`affects: 'software'`), and
 * the row is read from the "Vulnerable software" card: a CVE that also affects
 * an OS (WebKit's affect macOS and Safari) shows a "Vulnerable OS" card above
 * it, whose rows hand off by OS version instead (the next test).
 *
 * Summing every row's host count and comparing it to "Affected hosts" is not a
 * contract — a host running two affected versions is counted once in the CVE
 * total and twice in the sum — so it isn't asserted.
 */
test('Vulnerabilities — a CVE hands off to the hosts running each affected version', async ({
  softwareTitles,
  vulnerabilitiesList,
  cveDetail,
  hostsList,
  request,
  page,
}) => {
  await softwareTitles.goto();
  await softwareTitles.teamDropdown.select('Unassigned');
  await softwareTitles.gotoVulnerabilitiesTab();

  const listed = await vulnerabilitiesList.cveNames();
  const cve = await findRenderableCve(request, listed, fleetIdFromUrl(page.url()), { affects: 'software' });
  test.skip(!cve, 'No listed CVE that affects software has a renderable detail page yet');

  await cveDetail.goto(cve!.cve);
  await expect(cveDetail.vulnerableSoftwareHeading).toBeVisible();
  await expect(cveDetail.softwareTable.firstRow).toBeVisible();

  // Affected hosts is a real figure, not a placeholder — the table below lists
  // what makes it up.
  expect(await cveDetail.affectedHostCount()).toBeGreaterThan(0);

  const row = cveDetail.softwareTable.firstRow;
  const software = await cveDetail.softwareRowValues(row);
  expect(software.hosts, `expected "${software.name}" to report affected hosts`).toBeGreaterThan(0);

  await cveDetail.viewAllHostsFor(row);

  // TODO(fleetdm/fleet#62954): the pill is drawn when the filtered hosts arrive,
  // and Fleet takes about 2 ms longer for each CVE of the version: 8 to 10 s for
  // an old Chrome, which this row is on some days.
  await expect(hostsList.filterPill).toBeVisible({ timeout: 30_000 });
  await expect(hostsList.filterPill).toContainText(software.name);
  await expect(hostsList.filterPill).toContainText(software.version);
  await expect(page).toHaveURL(/software_version_id=\d+/);

  // The hand-off lands on a populated list. The two counts are read from the
  // shared host population seconds apart, and sibling specs delete and transfer
  // hosts while this runs, so they are not required to agree exactly — the
  // filter contract above is the behaviour, and a non-zero result is what
  // proves the version id resolved to real hosts.
  await expect.poll(() => hostsList.hostCount()).toBeGreaterThan(0);
});

/**
 * A CVE's "Vulnerable OS" table hands off to the hosts running each affected
 * OS version: "View all hosts" filters the Hosts list by `os_version_id`, the
 * pill names the version ("macOS 14.1.2"), and every host on the page runs it.
 * Fleet renders this card above "Vulnerable software" when a CVE affects an
 * operating system, so the row is read from the card, not from the page's
 * first table.
 *
 * The CVE is the first listed one whose page has an OS row (`affects: 'os'`).
 * On 2026-12-10, three of the first 20 on Unassigned had one, all macOS WebKit
 * CVEs that affect Safari too; none affected an OS alone.
 */
test('Vulnerabilities — a CVE hands off to the hosts running each affected OS version', async ({
  softwareTitles,
  vulnerabilitiesList,
  cveDetail,
  hostsList,
  request,
  page,
}) => {
  await softwareTitles.goto();
  await softwareTitles.teamDropdown.select('Unassigned');
  await softwareTitles.gotoVulnerabilitiesTab();

  const listed = await vulnerabilitiesList.cveNames();
  const cve = await findRenderableCve(request, listed, fleetIdFromUrl(page.url()), { affects: 'os' });
  test.skip(!cve, 'No listed CVE that affects an OS has a renderable detail page yet');

  await cveDetail.goto(cve!.cve);
  await expect(cveDetail.vulnerableOsHeading).toBeVisible();
  await expect(cveDetail.osTable.firstRow).toBeVisible();

  const row = cveDetail.osTable.firstRow;
  const os = await cveDetail.osRowValues(row);
  const osVersion = `${os.name} ${os.version}`;
  expect(os.hosts, `expected "${osVersion}" to report affected hosts`).toBeGreaterThan(0);

  await cveDetail.viewAllHostsFor(row);

  await expect(hostsList.filterPill).toBeVisible();
  await expect(hostsList.filterPill).toContainText(osVersion);
  await expect(page).toHaveURL(/os_version_id=\d+/);

  await expect.poll(() => hostsList.hostCount()).toBeGreaterThan(0);
  // The list is filtered to one OS version, so no host on it runs another.
  expect(new Set(await hostsList.table.columnTexts('Operating system'))).toEqual(new Set([osVersion]));
});

/**
 * The vulnerable-software filter's severity dropdown, which is premium-only
 * (`SoftwareFiltersModal` renders it behind `isPremiumTier`, collapsed under
 * "Advanced"). Fleet builds the list from `SEVERITY_DROPDOWN_OPTIONS` — "Any"
 * first, then the CVSS bands from Critical down — and each option carries its
 * band as help text. A custom range is typed into the min/max score fields,
 * which always show, so "Custom" is never an option: it only labels a saved
 * range that matches no band.
 * The whole list is asserted in order, because the ordering *is* the behaviour:
 * a band appearing out of sequence would still pass a membership check.
 *
 * Nothing is applied; the modal is cancelled, so the list underneath is left
 * unfiltered for whatever runs next.
 */
const SEVERITY_OPTIONS = [
  'Any severity CVSS score 0-10',
  'Critical severity CVSS score 9.0-10',
  'High severity CVSS score 7.0-8.9',
  'Medium severity CVSS score 4.0-6.9',
  'Low severity CVSS score 0.1-3.9',
];

test('Software Titles — the severity filter lists the CVSS bands from Critical down', async ({
  softwareTitles,
}) => {
  await softwareTitles.goto();
  await softwareTitles.teamDropdown.select('Unassigned');

  await softwareTitles.filter.open();
  await expect(softwareTitles.filter.modal).toBeVisible();
  await softwareTitles.filter.showAdvanced();

  // The severity controls only become usable once the list is narrowed to
  // vulnerable software — Fleet passes `disabled={!vulnSoftwareFilterEnabled}`.
  await expect(softwareTitles.filter.severityTrigger).toHaveClass(/is-disabled/);
  await softwareTitles.filter.vulnerableSwitch.click();
  await expect(softwareTitles.filter.severityTrigger).not.toHaveClass(/is-disabled/);
  await expect(softwareTitles.filter.severityValue).toHaveText('Any severity');

  expect(await softwareTitles.filter.severityOptions()).toEqual(SEVERITY_OPTIONS);

  await softwareTitles.filter.cancel();
});

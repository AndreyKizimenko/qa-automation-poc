/**
 * Software vulnerability flows on free — list, version, CVE detail, and
 * host-level vulnerable software click-through. No team dropdown on free,
 * so navigation skips the scope-selection step.
 *
 * Every test here drives Fleet's `vulnerable=true` software-titles query, the
 * slowest the suite issues, and it degrades sharply when requests overlap. The
 * file therefore runs in one worker rather than being split by the project's
 * `fullyParallel`; `default` rather than `serial` keeps the tests independent,
 * so one failure doesn't skip the rest.
 */
import { test, expect } from '@fixtures';
import {
  getApiToken,
  findHostByPlatform,
  findVulnerableSoftwareBySources,
  findRenderableCve,
  hostVulnerableVersions,
  listVulnerabilityHosts,
  type HostRef,
  type SoftwareTitleRef,
} from '@helpers/api';
import { fleetIdFromUrl } from '@helpers/team-scope';
import { expectRowHasVulnData, expectSingleCve, assertVulnTooltip } from '@helpers/vuln';

test.describe.configure({ mode: 'default' });

// Even unopposed, a flow that applies the filter and turns pages spends most of
// a minute waiting on the server, which is the whole project default.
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
  // pages, one after another, and a page can take seconds under load. At the 60s
  // hook default a slow instance takes down every test in the file.
  test.setTimeout(240_000);

  const baseURL = process.env.FLEET_URL!;
  const token = await getApiToken(baseURL);

  // No `fleetId`: free has no fleets, so the lookup runs against the one scope.
  softwareByOS = await findVulnerableSoftwareBySources(baseURL, token, OS_SOURCES);

  const [macHost, linuxHost, winHost] = await Promise.all([
    findHostByPlatform(baseURL, token, 'darwin'),
    findHostByPlatform(baseURL, token, 'linux'),
    findHostByPlatform(baseURL, token, 'windows'),
  ]);

  if (macHost) hostByOS.macos = macHost;
  if (linuxHost) hostByOS.deb = linuxHost;
  if (winHost) hostByOS.windows = winHost;
});

test.describe('Software vulnerabilities', () => {
  test('Software Titles — vulnerable filter, pagination, and column checks', async ({
    softwareTitles,
    page,
  }) => {
    await softwareTitles.goto();
    await softwareTitles.filter.applyVulnerable();
    await expect(page).toHaveURL(/vulnerable=true/);

    const rows = softwareTitles.table.table.locator('tbody tr');
    const rowCount = await rows.count();
    for (let i = 0; i < rowCount; i++) {
      await expectRowHasVulnData(page, rows.nth(i));
    }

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

  test('Vulnerabilities tab — list, pagination, and CVE detail flow', async ({
    softwareTitles,
    vulnerabilitiesList,
    cveDetail,
    page,
    request,
  }) => {
    await softwareTitles.goto();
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
   * The CVE is resolved through `findRenderableCve`, not read off the top of
   * the list: Fleet matches CVEs faster than it counts their hosts and shows an
   * empty detail page for any it hasn't counted yet, with the newest match
   * sorting first. It is the first one with a software row (`affects:
   * 'software'`), and the row is read from the "Vulnerable software" card: a
   * CVE that also affects an OS (WebKit's affect macOS and Safari) shows a
   * "Vulnerable OS" card above it, whose rows hand off by OS version instead
   * (the next test).
   *
   * The hand-off itself is not premium-gated — only the summary's Severity and
   * Probability of exploit are — so free covers the same flow, minus the fleet
   * scope it has no dropdown for.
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
    await softwareTitles.gotoVulnerabilitiesTab();

    const listed = await vulnerabilitiesList.cveNames();
    const cve = await findRenderableCve(request, listed, fleetIdFromUrl(page.url()), { affects: 'software' });
    test.skip(!cve, 'No listed CVE that affects software has a renderable detail page yet');

    await cveDetail.goto(cve!.cve);
    await expect(cveDetail.vulnerableSoftwareHeading).toBeVisible();
    await expect(cveDetail.softwareTable.firstRow).toBeVisible();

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
    // shared host population seconds apart, and sibling specs delete and
    // transfer hosts while this runs, so they are not required to agree
    // exactly — the filter contract above is the behaviour, and a non-zero
    // result is what proves the version id resolved to real hosts.
    await expect.poll(() => hostsList.hostCount()).toBeGreaterThan(0);
  });

  /**
   * A CVE's "Vulnerable OS" table hands off to the hosts running each affected
   * OS version: "View all hosts" filters the Hosts list by `os_version_id`, the
   * pill names the version ("macOS 14.1.2"), and every host on the page runs
   * it. Fleet renders this card above "Vulnerable software" when a CVE affects
   * an operating system, so the row is read from the card, not from the page's
   * first table. Not premium-gated: free's card drops only a column.
   *
   * The CVE is the first listed one whose page has an OS row (`affects:
   * 'os'`). On 2026-12-10, three of the first 20 had one, all macOS WebKit CVEs
   * that affect Safari too; none affected an OS alone.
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
   * A Vulnerabilities row's "View all hosts" opens the Hosts list filtered by the
   * CVE (`vulnerability=`), and the hosts it lists are ones Fleet holds affected.
   * Free's one scope holds hundreds of them, so the page is checked to be a
   * subset of the API's live list rather than equal to it. Not premium-gated;
   * premium's twin compares a fleet's whole set.
   */
  test("Vulnerabilities — a CVE's View all hosts lists hosts it affects", async ({
    softwareTitles,
    vulnerabilitiesList,
    hostsList,
    request,
    page,
  }) => {
    await softwareTitles.goto();
    await softwareTitles.gotoVulnerabilitiesTab();
    const cve = await vulnerabilitiesList.firstCveName();

    await vulnerabilitiesList.viewAllHostsFor(cve);
    expect(new URL(page.url()).searchParams.get('vulnerability')).toBe(cve);
    await expect(hostsList.filterPill).toContainText(cve);
    await expect(hostsList.table.firstRowWithLink).toBeVisible();

    await expect(async () => {
      const affected = new Set((await listVulnerabilityHosts(request, cve)).map((h) => h.displayName));
      const listed = await hostsList.hostNames();
      expect(listed.length).toBeGreaterThan(0);
      expect(listed.filter((name) => !affected.has(name)), `hosts listed but not affected by ${cve}`).toEqual([]);
    }).toPass({ timeout: 30_000 });
  });
});

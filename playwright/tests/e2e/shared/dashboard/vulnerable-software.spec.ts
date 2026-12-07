/**
 * Dashboard • Vulnerable software. The dashboard's one table of software: the
 * versions with a known vulnerability that the most hosts run, four to a page.
 * Identical on both tiers at the scope they share (All fleets on premium, the
 * whole instance on free):
 *
 *  1. a page's rows are the API's page — the name, version and host count of
 *     the most-installed vulnerable versions — and the card pages by number:
 *     "Page 2" brings the next four and moves the range to "5–8 of N";
 *  2. a row opens the hosts list filtered to the hosts running that version;
 *  3. "View all software" opens the software inventory with its Vulnerable
 *     software filter on.
 *
 * **Every expectation comes from the card's own request.** Which versions lead
 * the list changes with the simulations' daily refresh and Fleet's hourly
 * counts, so a case reads the `/software/versions` response the card drew from
 * (`softwarePageRequestedBy`) and compares the card with it, rather than naming
 * a title that may not be there tomorrow. The rows are matched as a set, each
 * by its three values: the card sorts its page again, and versions tied on host
 * count (the four leading ones are, on both instances) come out reversed.
 *
 * **Lists are waited for by their response, not by 10 s.** On premium the
 * dashboard's exposure chart keeps the server busy for seconds after the test
 * has moved on, and the hosts and software lists these links open are slow
 * beside it (`fleet-traps.md` → Waiting; fleetdm/fleet#58928).
 *
 * Premium's fleet scope, where both links carry the fleet, is in
 * `premium/dashboard/fleet-scoped-cards.spec.ts`.
 *
 * Grounded in frontend/pages/DashboardPage (SoftwareCard: vulnerable versions
 * by `hosts_count`, four a page, the "View all software" link),
 * cards/Software (SoftwareTableConfig's three columns, `handleRowSelect`),
 * components/Pagination (numbered mode: "Page N" and the "a–b of n" range) and
 * ManageHostsPage's HostsFilterBlock (the version's filter pill).
 */
import { test, expect } from '@fixtures';
import type { DashboardPage } from '@pages';

/** Opens the dashboard at the scope both tiers share. */
const openDashboard = async (dashboard: DashboardPage): Promise<void> => {
  await dashboard.goto();
  await dashboard.teamDropdown.select('All fleets');
};

test.describe('Dashboard • Vulnerable software', () => {
  test('the card lists the most-installed vulnerable versions, four to a numbered page', async ({
    dashboard,
  }) => {
    const first = await dashboard.softwarePageRequestedBy(() => openDashboard(dashboard));
    expect(
      first.count,
      'the card needs more than one page of vulnerable versions to page through',
    ).toBeGreaterThan(4);

    await expect(dashboard.softwareHeading).toBeVisible();
    await expect(dashboard.softwareRows).toHaveCount(4);
    for (const version of first.versions) await expect(dashboard.softwareRow(version)).toBeVisible();
    const total = first.count.toLocaleString('en-US');
    await expect(dashboard.softwareRange).toHaveText(`1–4 of ${total}`);

    const second = await dashboard.softwarePageRequestedBy(
      () => dashboard.softwarePageButton(2).click(),
      { pageIndex: 1 },
    );
    await expect(dashboard.softwareRange).toHaveText(
      `5–${Math.min(8, first.count)} of ${total}`,
    );
    await expect(dashboard.softwareRows).toHaveCount(second.versions.length);
    for (const version of second.versions) await expect(dashboard.softwareRow(version)).toBeVisible();
  });

  test('a row opens the hosts running that version', async ({ dashboard, hostsList }) => {
    const { versions } = await dashboard.softwarePageRequestedBy(() => openDashboard(dashboard));
    const [version] = versions;
    expect(version, 'the instance reports no vulnerable software version').toBeDefined();
    await expect(dashboard.softwareRow(version)).toBeVisible();

    const hostsListed = dashboard.page.waitForResponse(
      (res) =>
        res.url().includes('/fleet/hosts?') &&
        res.url().includes(`software_version_id=${version.id}`) &&
        res.status() === 200,
      { timeout: 60_000 },
    );
    await dashboard.softwareRow(version).click();

    // The row's own id in the URL is what pins the link to this version.
    await expect(dashboard.page).toHaveURL(
      new RegExp(`/hosts/manage\\?(.*&)?software_version_id=${version.id}(&|$)`),
    );
    await hostsListed;
    await expect(hostsList.filterPill).toContainText(version.version);
    await expect(hostsList.table.firstRowWithLink).toBeVisible();
  });

  test('"View all software" opens the inventory with its vulnerable filter on', async ({
    dashboard,
    softwareTitles,
  }) => {
    await openDashboard(dashboard);
    await expect(dashboard.viewAllSoftwareButton).toBeVisible();

    await softwareTitles.vulnerableListRequestedBy(() => dashboard.viewAllSoftwareButton.click());

    await expect(dashboard.page).toHaveURL(/\/software\/inventory\?(.*&)?vulnerable=true(&|$)/);
    // The button reads "Add filters" until a filter is on: the one the link carried.
    await expect(softwareTitles.filter.openButton).toHaveText('Filtered');
    await expect(softwareTitles.table.firstRow).toBeVisible();
  });
});

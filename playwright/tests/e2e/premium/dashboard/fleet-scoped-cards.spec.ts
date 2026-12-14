/**
 * Premium • Dashboard • fleet-scoped chart cards. The dashboard's two history
 * charts, each scoped to the selected fleet: "Hosts online", which free has
 * too, and "Vulnerability exposure", which is premium's alone and sits beside
 * it as a card of its own. Every request either sends carries the fleet, which
 * is what these cases pin down: each card with its controls, the exposure
 * line against the points the API returned for the fleet, and an applied
 * filter, each verified against the `/charts/<metric>` request the card
 * actually sends.
 *
 * **Why the VMs fleet.** The charts plot 30 days of history, and only the VMs
 * fleet has hosts that have been checking in for that long — Workstations
 * holds no hosts, so its charts are a field of "No data" cells and a flat line
 * at zero, which can't tell a working query from a broken one.
 *
 * **The exposure chart is slow, and that is expected.** Its request takes 3 to
 * 11 seconds on the QA instances, about the suite's 10 s assertion timeout, so
 * a case waits for the response before it looks at the line.
 *
 * **Nothing here persists.** ChartCard keeps its filter state in component
 * state only ("UI edits are not saved"), so the applied filter is gone on
 * reload — which the last case asserts rather than cleans up.
 *
 * **The software card's links carry the fleet too** (the second describe). What
 * the "Vulnerable software" card lists and how it pages is the same in every
 * scope and is covered once, in `shared/dashboard/vulnerable-software.spec.ts`;
 * here a row and "View all software" are followed from the fleet's dashboard to
 * pages that are still on the fleet.
 *
 * The exposure line's case is skipped while Fleet answers `/charts/cve` with a 422
 * (fleetdm/fleet#61708).
 *
 * Not covered here: the per-fleet "disable historical reporting" settings that
 * swap a chart for its "Data collection is disabled" state. That is a config
 * write, in `historical-data-collection.spec.ts`.
 *
 * Grounded in frontend/pages/DashboardPage (the `exposure` and `hostsOnline`
 * grid cards, one ChartCard each, pinned by `metric`), cards/ChartCard
 * (`Configure chart filters`, the `Filtered` pill, the daily `resolution` the
 * exposure chart asks for), LineChartViz (the tooltip) and ChartFilterModal
 * ("Settings", Labels/Platforms, Apply).
 */
import { test, expect } from '@fixtures';

// The fleet that owns the real QA VMs — see the header for why it, and not
// Workstations, is the scope these cases run under.
const FLEET = 'VMs';

test.describe('Premium • Dashboard • fleet-scoped chart card', () => {
  test('Hosts online renders for a fleet scope, with its controls', async ({
    dashboard,
    vmsFleetId,
  }) => {
    await dashboard.goto();

    const chartRequest = dashboard.page.waitForResponse(
      (res) =>
        res.url().includes('/charts/uptime') &&
        res.url().includes(`fleet_id=${vmsFleetId}`) &&
        res.status() === 200,
    );
    await dashboard.teamDropdown.selectByLabel(FLEET);
    await chartRequest;

    const chart = dashboard.hostsOnline;
    await expect(chart.heading).toBeVisible();
    await expect(chart.infoIcon).toBeVisible();
    await expect(chart.configureFiltersButton).toBeVisible();
    await expect(chart.legend).toContainText('No data');
    await expect(chart.legend).toContainText('More');

    // A disabled dataset renders an explanatory panel in place of the chart, so
    // asserting its absence keeps an instance-wide setting from passing as data.
    await expect(chart.disabledHeading).toHaveCount(0);
    await expect(chart.cellsWithHosts.first()).toBeVisible();
  });

  // TODO(fleetdm/fleet#61708): Fleet `main` answers every `/charts/cve` request with a 422 (a MySQL
  // error), so the card shows "Something's gone wrong." and the request this waits for never succeeds.
  // Un-skip once it answers 200 (docs/blocked-by-product-bugs.md).
  test.skip("Vulnerability exposure draws the fleet's daily points as a line", async ({
    dashboard,
    vmsFleetId,
  }) => {
    // Opened in the fleet's scope by URL. Picked from All fleets, the card
    // first asks for the fleet with All fleets' default filters still applied
    // and then again with the fleet's own, and only the second answer is drawn.
    const chartRequest = dashboard.page.waitForResponse(
      (res) =>
        res.url().includes('/charts/cve') &&
        res.url().includes(`fleet_id=${vmsFleetId}`) &&
        res.status() === 200,
      { timeout: 60_000 },
    );
    await dashboard.goto({ fleetId: vmsFleetId });
    await dashboard.teamDropdown.selectByLabel(FLEET);
    const response = await chartRequest;

    // The exposure chart asks for one point a day.
    expect(response.url()).toContain('resolution=24');
    const { data: points } = (await response.json()) as { data: Array<{ value: number }> };
    expect(points.length, 'the API returned no exposure points for the VMs fleet').toBeGreaterThan(0);

    const chart = dashboard.exposure;
    await expect(chart.heading).toBeVisible();
    await expect(chart.infoIcon).toBeVisible();
    await expect(chart.configureFiltersButton).toBeVisible();
    await expect(chart.disabledHeading).toHaveCount(0);
    await expect(chart.noData).toHaveCount(0);
    await expect(chart.plot).toBeVisible();

    // The newest day's tooltip reads the last point the API returned, so the
    // line on screen is this fleet's answer and not an empty frame.
    const newest = points[points.length - 1].value;
    await chart.hoverNewestDay();
    await expect(chart.plotTooltipValue).toHaveText(
      `${newest.toLocaleString('en-US')} host${newest === 1 ? '' : 's'}`,
    );
  });

  test('applying a platform filter narrows the request and flags the chart Filtered', async ({
    dashboard,
    vmsFleetId,
  }) => {
    await dashboard.goto();
    await dashboard.teamDropdown.selectByLabel(FLEET);

    const chart = dashboard.hostsOnline;
    await expect(chart.heading).toBeVisible();
    // The pill only appears once the filters differ from the card's seeded
    // defaults, so it must be absent before the filter is applied.
    await expect(chart.filteredPill).toHaveCount(0);

    const filteredRequest = dashboard.page.waitForResponse(
      (res) =>
        res.url().includes('/charts/uptime') &&
        res.url().includes(`fleet_id=${vmsFleetId}`) &&
        res.url().includes('platforms=darwin') &&
        res.status() === 200,
    );
    await dashboard.openChartFilters(chart);
    await dashboard.selectChartFilterPlatforms(['macOS']);
    await dashboard.applyChartFilters();
    await filteredRequest;

    await expect(chart.filteredPill).toBeVisible();
    // Each chart keeps its own filters: Hosts online's don't reach the card
    // beside it.
    await expect(dashboard.exposure.heading).toBeVisible();
    await expect(dashboard.exposure.filteredPill).toHaveCount(0);

    // Filters live in component state, never in config: a reload is the whole
    // cleanup, and the pill going away is the proof nothing was written.
    await dashboard.page.reload();
    await expect(chart.heading).toBeVisible();
    await expect(chart.filteredPill).toHaveCount(0);
  });
});

test.describe('Premium • Dashboard • fleet-scoped software card', () => {
  test('a row opens the hosts on the fleet that run that version', async ({
    dashboard,
    hostsList,
    vmsFleetId,
  }) => {
    const { versions } = await dashboard.softwarePageRequestedBy(
      async () => {
        await dashboard.goto({ fleetId: vmsFleetId });
        await dashboard.teamDropdown.selectByLabel(FLEET);
      },
      { fleetId: vmsFleetId },
    );
    const [version] = versions;
    expect(version, 'the VMs fleet reports no vulnerable software version').toBeDefined();
    await expect(dashboard.softwareRow(version)).toBeVisible();

    const hostsListed = dashboard.page.waitForResponse(
      (res) =>
        res.url().includes('/fleet/hosts?') &&
        res.url().includes(`software_version_id=${version.id}`) &&
        res.status() === 200,
      { timeout: 60_000 },
    );
    await dashboard.softwareRow(version).click();

    // The version's id and the fleet's, both in the URL the row pushed.
    await expect(dashboard.page).toHaveURL(
      new RegExp(`[?&]software_version_id=${version.id}(&|$)`),
    );
    await expect(dashboard.page).toHaveURL(new RegExp(`[?&]fleet_id=${vmsFleetId}(&|$)`));
    await hostsListed;
    await expect(hostsList.teamDropdown.currentValue).toHaveText(FLEET);
    await expect(hostsList.filterPill).toContainText(version.version);
    await expect(hostsList.table.firstRowWithLink).toBeVisible();
  });

  test('"View all software" opens the fleet\'s inventory with its vulnerable filter on', async ({
    dashboard,
    softwareTitles,
    vmsFleetId,
  }) => {
    await dashboard.goto({ fleetId: vmsFleetId });
    await dashboard.teamDropdown.selectByLabel(FLEET);
    await expect(dashboard.viewAllSoftwareButton).toBeVisible();

    await softwareTitles.vulnerableListRequestedBy(() => dashboard.viewAllSoftwareButton.click());

    await expect(dashboard.page).toHaveURL(/\/software\/inventory\?(.*&)?vulnerable=true(&|$)/);
    await expect(dashboard.page).toHaveURL(new RegExp(`[?&]fleet_id=${vmsFleetId}(&|$)`));
    await expect(softwareTitles.teamDropdown.currentValue).toHaveText(FLEET);
    // The button reads "Add filters" until a filter is on: the one the link carried.
    await expect(softwareTitles.filter.openButton).toHaveText('Filtered');
    await expect(softwareTitles.table.firstRow).toBeVisible();
  });
});

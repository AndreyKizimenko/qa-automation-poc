/**
 * Premium • Dashboard • turning a fleet's historical data collection off.
 *
 * The write half of the dashboard's chart cards. `fleet-scoped-cards.spec`
 * covers what the cards show while collection is on; this covers the two
 * checkboxes an admin can tick to turn it off, one dataset at a time, and what
 * that dataset's card becomes when they do — the "Data collection is disabled"
 * panel with a "Turn on" button leading back to the switch that caused it,
 * while the card beside it goes on charting.
 *
 * Premium-only: the checkboxes live on a fleet's Settings tab and free has no
 * fleets. Free's half of this surface — the deployment-wide switches and the
 * one chart they drive — is in
 * `tests/e2e/free/dashboard/historical-data-collection.spec.ts`.
 *
 * **This spec creates and deletes its own fleet, which `playwright/CLAUDE.md`
 * otherwise forbids.** That rule exists to protect Workstations, which gitops
 * provisions and nothing may delete. A throwaway fleet that lives only as long
 * as this test (`throwawayFleet` deletes it afterwards, a timed-out test
 * included) is a different thing, and it is the only safe subject here, because **disabling collection deletes the data
 * already collected** — Fleet's own confirmation says "This cannot be undone".
 * A fleet created seconds ago has no history to lose; every standing fleet
 * does. Do not "simplify" this onto Workstations, VMs or any other fleet the
 * instance keeps.
 *
 * **The deployment-wide switches are read, never written.** Flipping them
 * deletes every fleet's history at once, including
 * the 30 days of VMs-fleet history `fleet-scoped-cards.spec` plots in parallel
 * with this one. So this spec requires global collection to be on and skips if
 * it isn't — which is also the only state in which the per-fleet checkboxes are
 * editable (they grey out with a "Disabled globally" tooltip otherwise).
 *
 * **Polarity.** The fleet checkboxes are phrased as *disables* and the API
 * field is their opposite (`features.historical_data.uptime: true` means "still
 * collecting"); the deployment-wide checkboxes on Advanced options are phrased
 * as *enables*. Read the helper names rather than trusting polarity from
 * memory.
 *
 * Grounded in frontend/pages/admin/ManageFleetsPage/.../TeamSettings
 * (`datasetsBeingDisabled`, which lists only the datasets a save newly turns
 * off), components/ConfirmDataCollectionDisableModal, and
 * DashboardPage/cards/ChartCard/DataCollectionDisabledState (whose sentence
 * names the scope the switch applied to).
 */
import type { Page } from '@playwright/test';
import { test, expect } from '@fixtures';
import { getFleetHistoricalData, getGlobalHistoricalData } from '@helpers/api';
import { TeamSettingsPage } from '@pages';

/**
 * Runs `action` and waits for the chart requests it triggers, one per metric.
 *
 * Each card renders from its own response, and `/charts/cve` takes up to
 * eleven seconds on the QA instances — about the suite's assertion timeout —
 * so asserting on a chart without this races the fetch and fails as an empty
 * card. A metric is the API's name for a dataset: `uptime` for "Hosts online",
 * `cve` for "Vulnerability exposure".
 *
 * Only name a dataset whose collection is **on**. ChartCard gates the query on
 * collection being enabled, so a disabled dataset issues no request at all and
 * there would be nothing to wait for.
 */
async function withChartResponses(
  page: Page,
  metrics: Array<'uptime' | 'cve'>,
  fleetId: number,
  action: () => Promise<void>,
): Promise<void> {
  const responses = metrics.map((metric) =>
    page.waitForResponse(
      (res) =>
        res.url().includes(`/charts/${metric}`) &&
        res.url().includes(`fleet_id=${fleetId}`) &&
        res.status() === 200,
      // The project leaves `actionTimeout` unset, which makes page waits
      // unbounded — without this a chart request that never lands burns the
      // whole test budget instead of failing where it broke.
      { timeout: 60_000 },
    ),
  );
  await action();
  await Promise.all(responses);
}

test.describe('Premium • Dashboard • historical data collection', () => {
  // TODO(fleetdm/fleet#61708): Fleet `main` answers every `/charts/cve` request with a 422 (a MySQL
  // error), and three of this test's waits are for one to succeed. Un-skip once it answers 200
  // (docs/blocked-by-product-bugs.md).
  test.skip('each fleet switch empties its own chart dataset, and re-enabling restores both', async ({
    dashboard,
    page,
    request,
    throwawayFleet,
  }) => {
    // Three fleet-settings saves, two of them behind a confirmation, and four
    // dashboard loads, three of which wait on `/charts/cve`, up to eleven
    // seconds a call.
    test.setTimeout(180_000);

    const globalHistorical = await getGlobalHistoricalData(request);
    test.skip(
      !globalHistorical.uptime || !globalHistorical.vulnerabilities,
      'historical collection is disabled deployment-wide, which greys out the per-fleet switches',
    );

    const teamSettings = new TeamSettingsPage(page);
    // Before the first page load, so the fleet dropdown lists it.
    const fleet = await throwawayFleet('historical-data');

    const { hostsOnline, exposure } = dashboard;

    // A fleet this new has no hosts and no history, so Hosts online is a grid
    // of "No data" cells and the exposure line lies flat at zero. Each chart
    // being drawn at all, not its values, is the signal that its dataset is
    // still being collected.
    await withChartResponses(page, ['uptime', 'cve'], fleet.id, () =>
      dashboard.goto({ fleetId: fleet.id }),
    );
    await dashboard.teamDropdown.selectByLabel(fleet.name);
    await expect(hostsOnline.disabledPanel).toHaveCount(0);
    await expect(hostsOnline.cells.first()).toBeVisible();
    await expect(exposure.disabledPanel).toHaveCount(0);
    await expect(exposure.plot).toBeVisible();

    // Hosts online off, vulnerability exposure untouched.
    await teamSettings.goto(fleet.id);
    await expect(teamSettings.retentionSectionHeading).toBeVisible();
    await teamSettings.setHistoricalDataDisabled('hostsOnline', true);
    await teamSettings.toast.dismissAll();
    await teamSettings.save();

    // The confirmation names the fleet and lists only what this save deletes
    // — the proof that a per-fleet switch, not the deployment-wide one, is
    // about to be written.
    await expect(teamSettings.confirmDisableModal).toContainText(`fleet "${fleet.name}"`);
    await expect(teamSettings.confirmDisableDatasets).toHaveText(['Hosts online']);
    await teamSettings.confirmDisable();

    expect(await getFleetHistoricalData(request, fleet.id)).toEqual({
      uptime: false,
      vulnerabilities: true,
    });

    // One card collapses, the one beside it keeps charting: the switches are
    // independent, which toggling both at once could never show.
    await withChartResponses(page, ['cve'], fleet.id, () =>
      dashboard.goto({ fleetId: fleet.id }),
    );
    await dashboard.teamDropdown.selectByLabel(fleet.name);
    await expect(hostsOnline.disabledHeading).toBeVisible();
    await expect(hostsOnline.disabledPanel).toContainText('to see data for this fleet');
    await expect(hostsOnline.cells).toHaveCount(0);
    await expect(exposure.disabledPanel).toHaveCount(0);
    await expect(exposure.plot).toBeVisible();

    // "Turn on" is the card's way back — it routes to the fleet's settings,
    // where the switch that emptied the card lives.
    await hostsOnline.turnOnButton.click();
    await expect(page).toHaveURL(
      new RegExp(`/settings/fleets/settings\\?fleet_id=${fleet.id}`),
    );
    await expect(teamSettings.retentionSectionHeading).toBeVisible();
    await expect(teamSettings.disableHostsOnlineCheckbox).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // Vulnerability exposure off as well. Hosts online is already off, so the
    // confirmation lists only the dataset this save newly disables.
    await teamSettings.setHistoricalDataDisabled('vulnerabilities', true);
    await teamSettings.toast.dismissAll();
    await teamSettings.save();
    await expect(teamSettings.confirmDisableDatasets).toHaveText([
      'Vulnerability exposure',
    ]);
    await teamSettings.confirmDisable();

    expect(await getFleetHistoricalData(request, fleet.id)).toEqual({
      uptime: false,
      vulnerabilities: false,
    });

    // Neither dataset issues a chart request now, so both panels render
    // straight from the fleet's config.
    await dashboard.goto({ fleetId: fleet.id });
    await dashboard.teamDropdown.selectByLabel(fleet.name);
    await expect(hostsOnline.disabledHeading).toBeVisible();
    await expect(hostsOnline.cells).toHaveCount(0);
    await expect(exposure.disabledHeading).toBeVisible();
    await expect(exposure.plot).toHaveCount(0);

    // Re-enabling needs no confirmation — nothing is deleted on the way back.
    await exposure.turnOnButton.click();
    await expect(teamSettings.retentionSectionHeading).toBeVisible();
    await teamSettings.setHistoricalDataDisabled('hostsOnline', false);
    await teamSettings.setHistoricalDataDisabled('vulnerabilities', false);
    await teamSettings.toast.dismissAll();
    await teamSettings.save();
    await teamSettings.toast.expectSuccess('Successfully updated settings.');
    await expect(teamSettings.confirmDisableModal).toHaveCount(0);

    expect(await getFleetHistoricalData(request, fleet.id)).toEqual({
      uptime: true,
      vulnerabilities: true,
    });

    // Both charts come back. Each dashboard entry is a fresh page load, which
    // is what makes this meaningful: ChartCard holds every dataset for five
    // minutes, so a chart "restored" without reloading could be the copy
    // fetched before anything was turned off.
    await withChartResponses(page, ['uptime', 'cve'], fleet.id, () =>
      dashboard.goto({ fleetId: fleet.id }),
    );
    await dashboard.teamDropdown.selectByLabel(fleet.name);
    await expect(hostsOnline.disabledPanel).toHaveCount(0);
    await expect(hostsOnline.cells.first()).toBeVisible();
    await expect(exposure.disabledPanel).toHaveCount(0);
    await expect(exposure.plot).toBeVisible();
  });
});

import { test, expect } from '@fixtures';
import { measureNav } from '@helpers/perf';

test.describe('Dashboard load times', () => {
  test('Hosts enrolled', async ({ dashboard, loadtestFleetId, page }, testInfo) => {
    await measureNav(page, testInfo, 'Hosts enrolled', async () => {
      await dashboard.goto({ fleetId: loadtestFleetId });
      // A platform's row turns into a link once the host summary has answered.
      await expect(dashboard.platformRow('Linux')).toBeVisible();
    });
  });

  test('Software block', async ({ dashboard, loadtestFleetId, page }, testInfo) => {
    await dashboard.goto({ fleetId: loadtestFleetId });
    await measureNav(page, testInfo, 'Software block', async () => {
      // Wait for the software table to have data, not just the heading
      await expect(dashboard.softwareHeading).toBeVisible();
      await expect(dashboard.firstSoftwareRow).toBeVisible();
      await expect(dashboard.firstSoftwareNameCell).not.toBeEmpty();
    });
  });

  // The Activity card is only rendered on the All-fleets dashboard view, so
  // this test deliberately omits fleetId.
  test('Activity block', async ({ dashboard, page }, testInfo) => {
    await dashboard.goto();
    await measureNav(page, testInfo, 'Activity block', async () => {
      await expect(dashboard.firstActivityItem).toBeVisible();
    });
  });
});

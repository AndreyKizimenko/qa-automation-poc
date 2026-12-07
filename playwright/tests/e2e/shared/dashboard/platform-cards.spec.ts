/**
 * Dashboard • platform cards. What the dashboard does with the instance's
 * platforms, identical on both tiers:
 *
 *  1. a link to a platform's former view (/dashboard/mac | /dashboard/windows |
 *     /dashboard/linux | /dashboard/chrome) lands on the one dashboard, every
 *     platform still listed. Fleet 5 has no "Platform:" filter: the
 *     per-platform views went with it, and so did what only they or the
 *     aggregate view showed (the "Operating systems" card, the host-count
 *     cards). The old paths redirect so a bookmark keeps opening something;
 *  2. a platform row in the "Hosts enrolled" chart links to the hosts list
 *     filtered by that platform's built-in label, enrolled hosts only.
 *
 * ChromeOS is covered because each instance carries a ChromeOS host, the
 * device lab's ChromeOS Flex VM (`lab-hosts.json`): its row in Hosts enrolled
 * is a link only while the instance has one. iOS, iPadOS and Android have no
 * host on either instance, so their rows are inert text and aren't covered.
 *
 * Shared rather than tier-split because nothing here is fleet-scoped or
 * paywalled: premium adds the "Vulnerability exposure" chart and a fleet
 * dropdown, neither of which these cases touch. That chart is covered in
 * `premium/dashboard/fleet-scoped-cards.spec.ts`.
 *
 * **Host membership is deliberately not asserted.** The QA pools are
 * osquery-perf simulations that answer every built-in label query, so the
 * "macOS" label holds Ubuntu rows on both instances — a green "every row is a
 * Mac" assertion would prove nothing and a red one would be the fixture's
 * fault, not Fleet's. What is asserted instead is the link's contract: the
 * hosts list opens scoped to the label named for the platform that was
 * clicked.
 *
 * Grounded in frontend/router (the `dashboard/:platform` redirect) and
 * frontend/pages/DashboardPage/cards/HostsEnrolledCard (ClickableYAxisTick,
 * which names each clickable tick "<platform> hosts" and pushes
 * MANAGE_HOSTS_LABEL(labelId) with status=enrolled).
 */
import { test, expect } from '@fixtures';
import type { DashboardPlatformLabel, RetiredDashboardPlatform } from '@pages';

interface PlatformCase {
  label: DashboardPlatformLabel;
  /** The path segment of the platform's former dashboard view. */
  formerView: RetiredDashboardPlatform;
}

// The four platforms both QA instances carry hosts for (the header).
const PLATFORMS: PlatformCase[] = [
  { label: 'macOS', formerView: 'mac' },
  { label: 'Windows', formerView: 'windows' },
  { label: 'Linux', formerView: 'linux' },
  { label: 'ChromeOS', formerView: 'chrome' },
];

test.describe('Dashboard • platform cards', () => {
  test("a platform's former view lands on the one dashboard, every platform still listed", async ({
    dashboard,
  }) => {
    for (const { formerView } of PLATFORMS) {
      await dashboard.gotoRetiredPlatformView(formerView);
      await expect(dashboard.page).toHaveURL(/\/dashboard(\?|$)/);

      // Every platform's row is there: this is the dashboard for all of them,
      // not a page narrowed to the platform the old path named.
      for (const { label } of PLATFORMS) await expect(dashboard.platformRow(label)).toBeVisible();
    }
  });

  for (const { label } of PLATFORMS) {
    test(`the ${label} row in Hosts enrolled opens its enrolled hosts`, async ({
      dashboard,
      hostsList,
    }) => {
      await dashboard.goto();
      await expect(dashboard.hostsEnrolledHeading).toBeVisible();

      await dashboard.platformRow(label).click();

      // MANAGE_HOSTS_LABEL(labelId) + status=enrolled — the label id is
      // resolved by Fleet from the built-in platform labels, so the URL shape
      // and the filter's own label are what pin the link to the right platform.
      await expect(dashboard.page).toHaveURL(/\/hosts\/manage\/labels\/\d+/);
      await expect(dashboard.page).toHaveURL(/status=enrolled/);
      await expect(hostsList.labelFilter.trigger).toHaveText(label);
      await expect(hostsList.table.rowOrEmpty()).toBeVisible();
    });
  }
});

import { Page, Locator, Response, expect } from '@playwright/test';
import { Navbar } from './components/Navbar';
import { TeamDropdown } from './components/TeamDropdown';
import { MdmCommandDetailsModal } from './components/MdmCommandDetailsModal';

/**
 * /dashboard — the Fleet dashboard: a grid of cards under the fleet dropdown
 * (premium) or the organization's name (free).
 *
 *   Vulnerability exposure   premium only: a line chart, one point a day
 *   Vulnerable software      the most-installed vulnerable versions, four to a
 *                            numbered page
 *   Activity                 All fleets only: a fleet scope has no feed
 *   Hosts enrolled           a bar per platform
 *   Hosts online             a cell per three hours over 30 days
 *   Mobile device management (MDM)
 *
 * There is no platform filter: the per-platform routes (/dashboard/mac,
 * /dashboard/linux, …) redirect to /dashboard.
 *
 * **The page arrives invisible.** Fleet holds the content at `opacity: 0` with
 * no pointer events until its first requests go quiet, three seconds at most
 * (on premium the exposure chart's request usually outlasts that), then fades
 * the cards in row by row. Playwright calls an element
 * at `opacity: 0` visible and a click waits for pointer events, so nothing here
 * waits on the entrance. A full-page screenshot replays it and catches the
 * cards transparent; a viewport one doesn't.
 */

/** A row of the "Hosts enrolled" chart. */
export type DashboardPlatformLabel =
  | 'macOS'
  | 'Windows'
  | 'Linux'
  | 'ChromeOS'
  | 'iOS'
  | 'iPadOS'
  | 'Android';

/** The path segment of a platform's former dashboard view, which now redirects. */
export type RetiredDashboardPlatform =
  | 'mac'
  | 'windows'
  | 'linux'
  | 'chrome'
  | 'ios'
  | 'ipados'
  | 'android';

/** The dashboard's two history charts, by heading. */
export type DashboardChartTitle = 'Hosts online' | 'Vulnerability exposure';

/** A row of the "Vulnerable software" card, as `GET /software/versions` returns it. */
export interface DashboardSoftwareVersion {
  id: number;
  name: string;
  version: string;
  hosts_count: number;
}

/** One page of the "Vulnerable software" card: its rows in order, of `count` versions in all. */
export interface DashboardSoftwarePage {
  versions: DashboardSoftwareVersion[];
  count: number;
}

/** The activity feed's date filter (`ActivityFeedFilters`' DATE_FILTER_OPTIONS). */
export type ActivityDateFilter =
  | 'All time'
  | 'Today'
  | 'Yesterday'
  | 'Last 7 days'
  | 'Last 30 days'
  | 'Last 3 months'
  | 'Last 12 months';

export type ActivitySort = 'Sort by newest' | 'Sort by oldest';

/**
 * One of the dashboard's history charts. Both are Fleet's ChartCard pinned to a
 * dataset, side by side on premium, so each has its own heading, info tooltip,
 * "Filtered" pill and filter button, and each turns into its own "Data
 * collection is disabled" panel when its collection is off.
 *
 * "Hosts online" (both tiers) is a grid of cells; "Vulnerability exposure"
 * (premium) is a line. The members below say which chart they belong to.
 */
export class DashboardChart {
  readonly title: DashboardChartTitle;
  /** The card's heading. On free, the exposure chart's doesn't exist. */
  readonly heading: Locator;
  readonly card: Locator;
  readonly infoIcon: Locator;
  /** Shown once the applied filters differ from the ones the card loaded with. */
  readonly filteredPill: Locator;
  readonly configureFiltersButton: Locator;

  readonly disabledHeading: Locator;
  /**
   * What replaces the chart while its dataset's collection is off. Its sentence
   * names the scope the switch applies to ("this fleet" or "all fleets"), which
   * is how a spec tells the per-fleet switch from the deployment-wide one.
   */
  readonly disabledPanel: Locator;
  readonly turnOnButton: Locator;

  /** Hosts online: the "No data … Less … More" scale under the cells. */
  readonly legend: Locator;
  /** Hosts online: every cell, reporting or not. */
  readonly cells: Locator;
  /**
   * Hosts online: the cells for hours that reported. A grid of "No data" cells
   * alone can't tell a working query from a broken one.
   */
  readonly cellsWithHosts: Locator;

  /** Vulnerability exposure: the drawn chart, axes included. */
  readonly plot: Locator;
  /** Vulnerability exposure: the box shown beside the pointer, a day over a host count. */
  readonly plotTooltip: Locator;
  /**
   * Vulnerability exposure: the tooltip's count alone ("6 hosts"). The day
   * sits directly before it with no space between, so the tooltip's whole text
   * reads "Dec 76 hosts" and can't be matched for a number.
   */
  readonly plotTooltipValue: Locator;
  /** Either chart: shown in the plot's place when the API returned no points. */
  readonly noData: Locator;

  constructor(page: Page, title: DashboardChartTitle) {
    this.title = title;
    this.heading = page.getByRole('heading', { name: title, level: 2, exact: true });
    // ChartCard has no role or label of its own and both charts are the same
    // component, so a card is its class, told apart by the heading it holds.
    this.card = page.locator('.chart-card').filter({ has: this.heading });
    this.infoIcon = this.card.getByTestId('info-icon');
    this.filteredPill = this.card.getByRole('button', { name: 'Filtered' });
    this.configureFiltersButton = this.card.getByRole('button', {
      name: 'Configure chart filters',
    });

    this.disabledHeading = this.card.getByRole('heading', {
      name: 'Data collection is disabled',
    });
    // No role or text wraps the panel itself, so it's reached by its class.
    this.disabledPanel = this.card.locator('.data-collection-disabled-state');
    this.turnOnButton = this.disabledPanel.getByRole('button', { name: 'Turn on' });

    // The legend is a plain `div` of CheckerboardViz; each cell is a
    // role="img" named "<day>, <hour>: N hosts" or "…: No data".
    this.legend = this.card.locator('.checkerboard-viz__legend');
    this.cells = this.card.getByRole('img', { name: /: (\d[\d,]* hosts?|No data)$/ });
    this.cellsWithHosts = this.card.getByRole('img', { name: /: \d[\d,]* hosts?$/ });

    // recharts draws the line into an SVG it gives role="application".
    this.plot = this.card.getByRole('application');
    // The tooltip is a `div` recharts positions over the plot, with no role,
    // and its two lines are plain `div`s told apart only by class.
    this.plotTooltip = this.card.locator('.chart-card__tooltip');
    this.plotTooltipValue = this.plotTooltip.locator('.chart-card__tooltip-value');
    this.noData = this.card.getByText('No chart data available yet.');
  }

  /**
   * Vulnerability exposure: hovers the plot's right edge, where the newest day
   * is, until the tooltip opens. Fleet computes the newest day first, so that
   * point exists whenever the chart has any. The pointer can land while the
   * card is still rising into place, which leaves it over nothing, so the hover
   * is repeated until it takes.
   */
  async hoverNewestDay(): Promise<void> {
    await expect(async () => {
      const box = await this.plot.boundingBox();
      if (!box) throw new Error(`the ${this.title} plot isn't laid out yet`);
      await this.plot.hover({ position: { x: box.width - 3, y: box.height * 0.4 } });
      await expect(this.plotTooltip).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
  }
}

export class DashboardPage {
  readonly page: Page;
  readonly navbar: Navbar;
  readonly teamDropdown: TeamDropdown;

  /**
   * "Hosts enrolled" — the per-platform bar chart. It renders on both tiers and
   * in every scope, before any of its data, which makes its heading the page's
   * anchor.
   */
  readonly hostsEnrolledHeading: Locator;
  /**
   * The chart's rows that link to their hosts: one per platform the scope has
   * hosts of, so none until the host summary has answered.
   */
  readonly platformRows: Locator;

  readonly hostsOnline: DashboardChart;
  /** Premium only: free has no exposure chart, so its `heading` has count 0 there. */
  readonly exposure: DashboardChart;

  // The "Settings" modal either chart's filter button opens. The exposure
  // chart's has two tabs, Hosts and Software; Hosts online's has the host
  // filters alone, with no tabs.
  readonly chartFilterModal: Locator;
  readonly chartFilterApplyButton: Locator;

  // "Vulnerable software" — hidden while a scope has no software at all.
  readonly softwareHeading: Locator;
  readonly softwareCard: Locator;
  /** The card's data rows, four to a page. Clicking one opens the hosts running that version. */
  readonly softwareRows: Locator;
  readonly firstSoftwareRow: Locator;
  readonly firstSoftwareNameCell: Locator;
  /** "1–4 of 815": the rows shown, of every vulnerable version in scope. */
  readonly softwareRange: Locator;
  readonly viewAllSoftwareButton: Locator;

  readonly activityHeading: Locator;
  readonly activityFeedCard: Locator;
  readonly firstActivityItem: Locator;
  readonly activityNext: Locator;
  readonly activityPrevious: Locator;
  /** Every activity row on the feed's current page: up to 8, as many as fit the card. */
  readonly activityItems: Locator;
  /** Prefix match on the actor's name or email; the server does the filtering. */
  readonly activitySearch: Locator;
  readonly activityEmptyState: Locator;
  /**
   * A custom MDM command's details, raised by clicking its "ran … as a custom MDM
   * command on HOST." row: the request, the host's answer, and a status line
   * naming the actor, the command and the host's MDM hostname.
   */
  readonly mdmCommandDetailsModal: MdmCommandDetailsModal;

  // "Manage automations" — streams the activity feed to a destination URL.
  readonly automationsButton: Locator;
  readonly automationsModal: Locator;
  /**
   * Fleet's `Slider` renders a `role="switch"` with **no** accessible name, so
   * it's reached through the modal and its state read from `aria-checked`.
   */
  readonly automationsToggle: Locator;
  readonly automationsUrlInput: Locator;
  readonly automationsSaveButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.navbar = new Navbar(page);
    this.teamDropdown = new TeamDropdown(page);

    this.hostsEnrolledHeading = page.getByRole('heading', { name: 'Hosts enrolled', level: 2 });
    // The dashboard's cards share one class and have no role; a card is told
    // from the others by the heading it holds.
    this.platformRows = page
      .locator('.dashboard-page__grid-card')
      .filter({ has: this.hostsEnrolledHeading })
      .getByRole('button');

    this.hostsOnline = new DashboardChart(page, 'Hosts online');
    this.exposure = new DashboardChart(page, 'Vulnerability exposure');
    this.chartFilterModal = page.locator('.chart-filter-modal');
    this.chartFilterApplyButton = this.chartFilterModal.getByRole('button', { name: 'Apply' });

    this.softwareHeading = page.getByRole('heading', {
      name: 'Vulnerable software',
      level: 2,
      exact: true,
    });
    // The MDM card below holds a table too, so the rows have to be the
    // software card's own.
    this.softwareCard = page
      .locator('.dashboard-page__grid-card')
      .filter({ has: this.softwareHeading });
    // The header row is a row too, so the data rows are the table body's.
    this.softwareRows = this.softwareCard.locator('tbody').getByRole('row');
    this.firstSoftwareRow = this.softwareRows.first();
    this.firstSoftwareNameCell = this.firstSoftwareRow.locator('td').first();
    this.softwareRange = this.softwareCard.getByText(/^\d[\d,]*–\d[\d,]* of \d[\d,]*$/);
    this.viewAllSoftwareButton = this.softwareCard.getByRole('button', {
      name: 'View all software',
    });

    this.activityHeading = page.getByRole('heading', { name: 'Activity' });

    // Scopes the activity feed via class — no role/text anchor uniquely
    // identifies this card amongst the other dashboard widgets, and a "Next"
    // looked up across the page also matches the software card's "Next page".
    this.activityFeedCard = page.locator('.activity-feed-card');

    // Activity rows are buttons whose accessible name ends with "ago" —
    // filter by that to avoid matching the filter dropdowns or the
    // pagination controls inside the same card.
    this.firstActivityItem = this.activityFeedCard
      .getByRole('button', { name: /\bago\b/ })
      .first();
    // Exact: every activity row in the card is a button too, and one can name
    // something with "next" or "previous" in it.
    this.activityNext = this.activityFeedCard.getByRole('button', { name: 'Next', exact: true });
    this.activityPrevious = this.activityFeedCard.getByRole('button', { name: 'Previous', exact: true });
    this.activityItems = this.activityFeedCard.getByRole('button', { name: /\bago\b/ });
    this.activitySearch = this.activityFeedCard.getByRole('textbox', {
      name: "Search activities by user's name or email",
    });
    this.activityEmptyState = this.activityFeedCard.getByText('No activities match the current criteria');
    this.mdmCommandDetailsModal = new MdmCommandDetailsModal(page);

    this.automationsButton = page.getByRole('button', { name: 'Manage automations', exact: true });
    // The modal class is on both the container and its inner form div, so the
    // container is pinned by the shared modal-container class as well.
    this.automationsModal = page.locator(
      '.activity-feed-automations-modal.modal__modal_container',
    );
    this.automationsToggle = this.automationsModal.getByRole('switch');
    // The URL field is tooltip-wrapped, so it's reached by placeholder rather
    // than label (see TeamSettingsPage for the same pattern).
    this.automationsUrlInput = this.automationsModal.getByPlaceholder(
      'https://server.com/example',
    );
    this.automationsSaveButton = this.automationsModal.getByRole('button', {
      name: 'Save',
      exact: true,
    });
  }

  /**
   * Narrows the feed to one activity type, by its filter label ("Added report",
   * "User login: success"; `ACTIVITY_TYPE_TO_FILTER_LABEL`), or back to "All
   * types". Fleet's own react-select (prefix `activity-type-select`) renders its
   * options with no role and opens from its wrapper, so classes are the handle.
   */
  async selectActivityType(label: string): Promise<void> {
    const filters = this.activityFeedCard.locator('.activity-feed-filters');
    const control = filters.locator('.activity-type-select__control');
    await control.click();
    await this.page.locator('.activity-type-select__option').getByText(label, { exact: true }).click();
    await expect(control).toContainText(label);
  }

  /** Sets the feed's date filter. */
  async selectActivityDate(label: ActivityDateFilter): Promise<void> {
    await this.selectActivityDropdown('Filter by date', label);
  }

  /** Sets the feed's sort order. */
  async selectActivitySort(label: ActivitySort): Promise<void> {
    await this.selectActivityDropdown('Filter by activity age', label);
  }

  /**
   * The date and sort filters are DropdownWrapper (react-select v5). Their
   * combobox is react-select's hidden dummy input, named by `aria-label`, so the
   * visible control holding it is what gets clicked; options carry Fleet's
   * `dropdown-option` test id.
   */
  private async selectActivityDropdown(name: string, label: string): Promise<void> {
    const control = this.activityFeedCard
      .locator('.react-select__control')
      .filter({ has: this.page.getByRole('combobox', { name, exact: true }) });
    await control.click();
    await this.page.getByTestId('dropdown-option').filter({ hasText: new RegExp(`^${label}$`) }).click();
    await expect(control).toHaveText(label);
  }

  /**
   * A platform's row in the "Hosts enrolled" chart. The y-axis tick is a
   * `role="button"` named "<platform> hosts" only while the platform has hosts
   * and a built-in label to link to — a platform with none renders as inert
   * text, so `toHaveCount(0)` is how "not clickable" reads. The name is matched
   * whole: the activity feed on the same page holds buttons whose sentence
   * contains it ("… setup experience software for Linux hosts that enroll …").
   */
  platformRow(label: DashboardPlatformLabel): Locator {
    return this.page.getByRole('button', { name: `${label} hosts`, exact: true });
  }

  /** A dashboard card by its heading ("Hosts enrolled", "Mobile device management (MDM)", …). */
  cardHeading(name: string): Locator {
    return this.page.getByRole('heading', { name, level: 2, exact: true });
  }

  /**
   * The software card's row for one version. A row's accessible name is its
   * cells in order, "<name> <version> <hosts>" (the fourth holds only an icon),
   * so the three values the API returned are what find it.
   */
  softwareRow({ name, version, hosts_count }: DashboardSoftwareVersion): Locator {
    return this.softwareCard.getByRole('row', {
      name: `${name} ${version} ${hosts_count}`,
      exact: true,
    });
  }

  /**
   * A page of the software card, by its number. The card pages by number
   * ("Page 2"), where the activity feed keeps Previous and Next; the name is
   * matched whole, since "Page 2" is also the start of "Page 204".
   */
  softwarePageButton(pageNumber: number): Locator {
    return this.softwareCard.getByRole('button', { name: `Page ${pageNumber}`, exact: true });
  }

  /**
   * Runs `action` and returns the page of vulnerable versions the software card
   * then asks the API for: `pageIndex` counts from 0, and `fleetId` is the scope
   * the dashboard is in (none on All fleets and on free).
   *
   * The card draws these rows, so a spec compares the card with them instead of
   * naming a title: which versions lead changes with the simulations' daily
   * refresh. Compare them as a set ({@link softwareRow}): the card sorts its
   * page again, and versions tied on host count come out in the reverse of the
   * API's order. The wait is on the response and long, because on premium the
   * server answers it beside the exposure chart's requests.
   */
  async softwarePageRequestedBy(
    action: () => Promise<void>,
    opts: { pageIndex?: number; fleetId?: number } = {},
  ): Promise<DashboardSoftwarePage> {
    const pageIndex = opts.pageIndex ?? 0;
    const requested = this.page.waitForResponse(
      (res: Response) => {
        const url = new URL(res.url());
        return (
          url.pathname.endsWith('/software/versions') &&
          url.searchParams.get('vulnerable') === 'true' &&
          url.searchParams.get('per_page') === '4' &&
          url.searchParams.get('page') === String(pageIndex) &&
          url.searchParams.get('fleet_id') === (opts.fleetId === undefined ? null : String(opts.fleetId)) &&
          res.status() === 200
        );
      },
      { timeout: 60_000 },
    );
    await action();
    const body = (await (await requested).json()) as {
      software: DashboardSoftwareVersion[] | null;
      count: number;
    };
    return { versions: body.software ?? [], count: body.count };
  }

  /** Opens a chart's "Settings" filter modal. */
  async openChartFilters(chart: DashboardChart): Promise<void> {
    await chart.configureFiltersButton.click();
    await expect(this.chartFilterModal).toBeVisible();
  }

  /**
   * Pick platforms in the chart filter modal's multi-select. The field is
   * Fleet's legacy `Dropdown` (react-select v1): the closed control shows its
   * "All platforms" placeholder, and each open option is a real `role="option"`
   * carrying the platform as its accessible name.
   */
  async selectChartFilterPlatforms(labels: string[]): Promise<void> {
    await this.chartFilterModal.getByText('All platforms', { exact: true }).click();
    for (const label of labels) {
      await this.chartFilterModal.getByRole('option', { name: label, exact: true }).click();
    }
  }

  /** Applies the chart filter modal and waits for it to close. */
  async applyChartFilters(): Promise<void> {
    await this.chartFilterApplyButton.click();
    await expect(this.chartFilterModal).toBeHidden();
  }

  /** Opens the "Manage automations" modal from the activity feed header. */
  async openAutomations(): Promise<void> {
    await this.automationsButton.click();
    await expect(this.automationsModal).toBeVisible();
  }

  /** Flips the activity-automations switch, reading current state from aria-checked. */
  async setAutomationsEnabled(enabled: boolean): Promise<void> {
    const checked = (await this.automationsToggle.getAttribute('aria-checked')) === 'true';
    if (checked !== enabled) await this.automationsToggle.click();
    await expect(this.automationsToggle).toHaveAttribute('aria-checked', String(enabled));
  }

  /** Saves the automations modal and waits for it to close. */
  async saveAutomations(): Promise<void> {
    await this.automationsSaveButton.click();
    await expect(this.automationsModal).toBeHidden();
  }

  /**
   * Opens the dashboard, in a fleet's scope when `fleetId` is given.
   *
   * Anchored on "Hosts enrolled", the one card every tier and scope renders. It
   * is there before any card has data, so a caller waits for what it reads: the
   * feed (`expectActivities` does), a chart's response, a software row. The
   * exposure chart is never part of the anchor: its request takes 3 to 11
   * seconds on the QA instances.
   */
  async goto(opts: { fleetId?: number } = {}): Promise<void> {
    const params = new URLSearchParams();
    if (opts.fleetId !== undefined) params.set('fleet_id', String(opts.fleetId));
    const qs = params.toString();
    await this.page.goto(`/dashboard${qs ? '?' + qs : ''}`);
    await expect(this.hostsEnrolledHeading).toBeVisible();
  }

  /**
   * Follows a link to a platform's former dashboard view (/dashboard/mac, …),
   * which Fleet redirects to the one dashboard.
   */
  async gotoRetiredPlatformView(platform: RetiredDashboardPlatform): Promise<void> {
    await this.page.goto(`/dashboard/${platform}`);
    await expect(this.hostsEnrolledHeading).toBeVisible();
  }

  // Activity rows in the dashboard feed are buttons whose accessible name
  // embeds the actor, action, target, and a "X ago" timestamp. Specs filter
  // by the target portion (typically a Date.now()-stamped name) so the match
  // doesn't collide with unrelated buttons elsewhere on the page.
  activityRows(matcher: string | RegExp): Locator {
    return this.activityFeedCard.getByRole('button', { name: matcher });
  }

  /**
   * Click "Next" on the activity feed and wait until the next page has loaded.
   *
   * The feed shows as many of a page's 8 activities as fit the card, and Next
   * starts the next page right after the last one shown, so a page can start
   * partway through the API's blocks of 8 and be put together from two
   * requests. The feed disables Previous and Next until every request has
   * answered (fleetdm/fleet#60573). Every page after the first has one before
   * it, so Previous is enabled again once the page is in: only then are the
   * rows and Next's state the new page's. Waiting for the first response
   * first keeps the still-enabled Previous of the page being left from
   * passing the wait.
   */
  private async paginateActivityNext(): Promise<void> {
    const responsePromise = this.page.waitForResponse(
      (r) => /\/activities\?.*page=/.test(r.url()) && r.status() === 200,
      { timeout: 10_000 },
    );
    await this.activityNext.click();
    await responsePromise;
    await expect(this.activityPrevious).toBeEnabled();
  }

  /**
   * Walk the feed forward once (up to 8 rows a page, as many as fit the card;
   * bounded by `maxPages`), removing every matcher that is present on the way,
   * and return the matchers still missing. Reads the currently-rendered feed —
   * call after it has loaded.
   */
  private async findMissingActivities(
    matchers: Array<string | RegExp>,
    maxPages: number,
  ): Promise<Array<string | RegExp>> {
    const remaining = matchers.slice();
    for (let page = 0; page < maxPages && remaining.length > 0; page++) {
      // Walk backwards so splice doesn't disturb iteration indices.
      for (let i = remaining.length - 1; i >= 0; i--) {
        if ((await this.activityRows(remaining[i]).count()) > 0) {
          remaining.splice(i, 1);
        }
      }
      if (remaining.length === 0) break;
      // The page has loaded (on arrival, or by paginateActivityNext), so a
      // disabled Next is the end of the feed, not a page still loading.
      if (!(await this.activityNext.isEnabled())) break;
      await this.paginateActivityNext();
    }
    return remaining;
  }

  /**
   * Assert the activity feed contains a row matching every matcher in
   * `matchers`. {@link expectActivity} is the single-matcher shorthand.
   *
   * Activity records are written asynchronously after the action that triggers
   * them, and the feed is fetched only on load — so a matcher missing from the
   * first walk reloads the dashboard and re-walks (bounded by `reloadAttempts`),
   * letting a not-yet-propagated activity be re-fetched rather than asserted
   * against a stale render. Found matchers carry over between attempts, so each
   * reload only re-hunts what's still missing.
   *
   * Matcher uniqueness is the caller's contract — specs stamp resource names
   * with `Date.now()`, so any row whose accessible name matches is by
   * construction from the current run.
   */
  async expectActivities(
    matchers: Array<string | RegExp>,
    opts: { maxPages?: number; reloadAttempts?: number } = {},
  ): Promise<void> {
    const maxPages = opts.maxPages ?? 15;
    // Activity propagation latency rises with concurrent load, so allow a wider
    // reload window; the fast path (activity already present) still returns on
    // the first walk without reloading.
    const reloadAttempts = opts.reloadAttempts ?? 10;
    let remaining = matchers.slice();

    for (let attempt = 0; attempt < reloadAttempts && remaining.length > 0; attempt++) {
      // Re-fetch the feed so an activity that hadn't propagated at load appears;
      // reload preserves the URL, keeping the current team scope.
      if (attempt > 0) await this.page.reload();
      // The feed's rows arrive after the page's anchor does, so every walk
      // waits for them: one that reads an unloaded feed finds nothing and
      // spends a reload.
      await expect(this.firstActivityItem).toBeVisible({ timeout: 15_000 });
      remaining = await this.findMissingActivities(remaining, maxPages);
    }

    if (remaining.length > 0) {
      // Surface the first un-matched matcher via toBeVisible() so the
      // failure carries Playwright's standard locator + screenshot context.
      await expect(this.activityRows(remaining[0]).first()).toBeVisible();
    }
  }

  /** Single-matcher shorthand for {@link expectActivities}. */
  async expectActivity(
    matcher: string | RegExp,
    opts: { maxPages?: number } = {},
  ): Promise<void> {
    await this.expectActivities([matcher], opts);
  }
}

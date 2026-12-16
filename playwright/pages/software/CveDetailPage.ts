import { Page, Locator, expect } from '@playwright/test';
import type { RenderableCve } from '@helpers/api/software';
import { clickHoverAction } from '../components/clickHoverAction';
import { DataSet } from '../components/DataSet';
import { DataTable } from '../components/DataTable';
import { Navbar } from '../components/Navbar';

/**
 * /software/vulnerabilities/:cve — detail page for a specific CVE.
 * Shows CVE metadata (severity, probability, published/detected dates),
 * a link to the NVD page when NVD has published the CVE, and up to two tables
 * of what the CVE affects: a "Vulnerable OS" card, when it affects an operating
 * system, above a "Vulnerable software" card, when it affects software. A CVE
 * in WebKit, say, has both (macOS and Safari).
 */
export class CveDetailPage {
  readonly page: Page;
  readonly navbar: Navbar;
  /** The "Vulnerable OS" card's table: one row per OS version. "View all hosts" filters by `os_version_id`. */
  readonly osTable: DataTable;
  /** The "Vulnerable software" card's table: one row per software version. "View all hosts" filters by `software_version_id`. */
  readonly softwareTable: DataTable;

  /** Summary term/value pairs — Severity, Probability of exploit, Detected, Affected hosts. */
  readonly summary: DataSet;

  readonly detectedLabel: Locator;
  readonly affectedHostsLabel: Locator;
  readonly description: Locator;
  readonly nvdLink: Locator;
  readonly vulnerableOsHeading: Locator;
  readonly vulnerableSoftwareHeading: Locator;

  constructor(page: Page) {
    this.page = page;
    this.navbar = new Navbar(page);
    // Each card is a role-less `Card` wrapper; its component's base class is the
    // only thing that separates the two tables, which share their columns.
    this.osTable = new DataTable(page, page.locator('.software-vuln-os-versions'));
    this.softwareTable = new DataTable(page, page.locator('.software-vuln-software-versions'));

    this.summary = new DataSet(page);

    this.detectedLabel = page.getByText('Detected');
    this.affectedHostsLabel = page.getByText('Affected hosts');
    // Premium-only.
    this.description = page.locator('.software-vuln-summary__description');
    this.nvdLink = page.getByRole('link', { name: 'Visit NVD page' });
    this.vulnerableOsHeading = page.getByRole('heading', {
      level: 2,
      name: 'Vulnerable OS',
      exact: true,
    });
    this.vulnerableSoftwareHeading = page.getByRole('heading', {
      level: 2,
      name: 'Vulnerable software',
      exact: true,
    });
  }

  /**
   * How many hosts Fleet reports as affected by this CVE. The value cell also
   * carries an "Updated N mins ago" note, so the number is parsed out rather
   * than compared as text.
   */
  async affectedHostCount(): Promise<number> {
    const text = (await this.summary.value('Affected hosts').innerText()).trim();
    const match = text.match(/[\d,]+/);
    if (!match) throw new Error(`Unexpected affected-hosts value: "${text}"`);
    return Number(match[0].replace(/,/g, ''));
  }

  /** Name, Version and Hosts of one row of the Vulnerable software table. */
  async softwareRowValues(row: Locator): Promise<AffectedRow> {
    return rowValues(this.softwareTable, row);
  }

  /** Name ("macOS"), Version ("14.1.2") and Hosts of one row of the Vulnerable OS table. */
  async osRowValues(row: Locator): Promise<AffectedRow> {
    return rowValues(this.osTable, row);
  }

  /**
   * Follows a row of either table out to the Hosts list, filtered to the
   * hosts running that version; which filter (`software_version_id` or
   * `os_version_id`) is the caller's to assert. "View all hosts" is a
   * `row-hover-button` Fleet keeps hidden until the row is hovered, so the
   * click goes through `clickHoverAction` to survive a hover lost to a
   * re-render.
   */
  async viewAllHostsFor(row: Locator): Promise<void> {
    await clickHoverAction(row, row.getByText('View all hosts'));
    await expect(this.page).toHaveURL(/\/hosts\/manage\?/);
  }

  async goto(cve: string): Promise<void> {
    await this.page.goto(`/software/vulnerabilities/${cve}`);
    await this.waitForReady(cve);
  }

  heading(cve: string): Locator {
    return this.page.getByRole('heading', { name: cve, level: 1 });
  }

  async waitForReady(cve: string): Promise<void> {
    // Extended timeout — the page hydrates from an enrichment API that's
    // slow on a cold cache.
    await expect(this.heading(cve)).toBeVisible({ timeout: 10000 });
  }

  /**
   * Checks the page renders the CVE: heading, summary, NVD link, and a row of
   * what it affects. Fleet shows "Visit NVD page" only for a CVE with an NVD
   * publish date, so the link is expected exactly when the detail endpoint's
   * `details_link` is set: pass the CVE as `findRenderableCve` returns it.
   * `clickNvdLink` follows the link out to NVD (slow) and needs a CVE that has
   * one (`findRenderableCve`'s `withNvdLink`); by default only its href is checked.
   */
  async assertOk(cve: RenderableCve, opts: { clickNvdLink?: boolean } = {}): Promise<void> {
    if (opts.clickNvdLink && !cve.detailsLink) {
      throw new Error(`${cve.cve} has no NVD link to click: choose it with findRenderableCve's withNvdLink`);
    }
    await this.waitForReady(cve.cve);

    await expect(this.detectedLabel).toBeVisible();
    await expect(this.affectedHostsLabel).toBeVisible();

    if (!cve.detailsLink) {
      // The heading and the link render together from one response, so with the
      // heading and summary up, a missing link is the page's answer, not a page
      // still loading.
      await expect(this.nvdLink).toHaveCount(0);
    } else {
      await expect(this.nvdLink).toBeVisible();
      await expect(this.nvdLink).toHaveAttribute(
        'href',
        `https://nvd.nist.gov/vuln/detail/${cve.cve}`,
      );
    }

    if (opts.clickNvdLink) {
      const [newPage] = await Promise.all([
        this.page.context().waitForEvent('page'),
        this.nvdLink.click(),
      ]);
      // NVD 301-redirects the CVE path to lowercase, so the landed URL doesn't
      // carry the identifier's original case.
      await expect(newPage).toHaveURL(
        new RegExp(`nvd\\.nist\\.gov/vuln/detail/${cve.cve}`, 'i'),
      );
      await newPage.close();
    }

    // A CVE lists what it affects in one card or both.
    await expect(this.osTable.firstRow.or(this.softwareTable.firstRow).first()).toBeVisible();
  }
}

/** One row of either "affected" table: both have Name, Version and Hosts columns. */
export interface AffectedRow {
  name: string;
  version: string;
  hosts: number;
}

async function rowValues(table: DataTable, row: Locator): Promise<AffectedRow> {
  const read = async (column: string): Promise<string> =>
    (await (await table.cellByColumn(row, column)).innerText()).trim();
  const hosts = await read('Hosts');
  return {
    name: await read('Name'),
    version: await read('Version'),
    hosts: Number(hosts.replace(/,/g, '')),
  };
}

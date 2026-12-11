import { Page, Locator, expect } from '@playwright/test';

/**
 * Fleet's DataTable renders `.loading-overlay` only while its request is in
 * flight, as a sibling of the `<table>` inside `.data-table-block`, so it can't
 * be reached from a table locator. It has no role of its own.
 */
export const tableLoadingOverlay = (page: Page): Locator =>
  page.locator('.data-table-block .loading-overlay');

/**
 * Blocks while any list on the page is fetching. The overlay covers the table
 * for the full round trip and the previous result stays visible beneath it, so
 * this is what separates "the new data is on screen" from "the old data still
 * is". The budget is server time, not render time: the vulnerable-filtered
 * software-titles query costs 8-15s idle on the QA instances and tens of
 * seconds when workers overlap on it.
 */
export async function waitForTableSettled(page: Page, timeout = 90_000): Promise<void> {
  await expect(tableLoadingOverlay(page)).toHaveCount(0, { timeout });
}

/**
 * Reusable component object for Fleet's DataTable — the `<table>` used on
 * hosts, software, versions, vulnerabilities, and every other list page.
 *
 * Exposes three row signals:
 *   - `firstRow`          — any first row (the table shell has rendered a row)
 *   - `firstRowWithLink`  — the first row that contains a link (actual data
 *                           has rendered, not just the skeleton). Use this for
 *                           perf timing and for pages that load data async.
 *   - `rowOrEmpty()`      — firstRow OR the empty-state container, for pages
 *                           that might have zero data.
 *
 * Also provides:
 *   - `rowWith(text)`     — find a row by its textual content
 *   - `cellByColumn(row, header)` — find a cell by visible column header text
 *
 * For waiting after pagination, use `Pagination.nextIfEnabled(table)` /
 * `previousIfEnabled(table)` — they settle the table, then assert the first
 * row's link text (or, on a link-less table, the row's text) changed. After a tab switch or filter change, call
 * `waitForSettled()` before any read: Fleet leaves the previous result on
 * screen under a translucent overlay for the whole request, so a read taken
 * mid-fetch reports stale rows rather than an empty table.
 *
 * A page that renders more than one table passes the container of the one it
 * means as `scope` (the CVE page's "Vulnerable OS" and "Vulnerable software"
 * cards). Its rows, headers and empty state are then that container's; the
 * loading overlay stays page-wide, since `waitForSettled` waits for every list.
 */
export class DataTable {
  readonly page: Page;
  readonly table: Locator;
  readonly firstRow: Locator;
  readonly firstRowWithLink: Locator;
  /**
   * The first link in the first data row — the row's primary entity link
   * (host display name, software title, CVE ID, report name, …). Skips
   * leading checkbox-only cells since those contain no link. Prefer this
   * over hand-assembling row → cell → link locators in specs.
   */
  readonly firstRowPrimaryLink: Locator;
  readonly emptyState: Locator;
  /** Present only while the table's request is in flight. */
  readonly loadingOverlay: Locator;

  constructor(page: Page, scope: Page | Locator = page) {
    this.page = page;
    this.table = scope.getByRole('table');
    const tbodyRow = this.table.locator('tbody').getByRole('row');
    this.firstRow = tbodyRow.first();
    // Rooted at the page: `filter({ has })` resolves it inside each row.
    this.firstRowWithLink = tbodyRow.filter({ has: page.getByRole('link') }).first();
    this.firstRowPrimaryLink = this.firstRowWithLink.getByRole('link').first();
    // EmptyState wrapper has no role.
    this.emptyState = scope.locator('.empty-state');
    this.loadingOverlay = tableLoadingOverlay(page);
  }

  /** See {@link waitForTableSettled}. */
  async waitForSettled(timeout?: number): Promise<void> {
    await waitForTableSettled(this.page, timeout);
  }

  /** firstRow OR empty-state — use when the page might have no data. */
  rowOrEmpty(): Locator {
    return this.firstRow.or(this.emptyState);
  }

  /** Find a row by its visible text (anywhere in the row). */
  rowWith(text: string | RegExp): Locator {
    return this.table.getByRole('row').filter({ hasText: text });
  }

  /**
   * Trimmed visible text of the first row's primary link. Use as the input
   * for any "did the first row identity change" wait — pair with
   * `expect.poll(...)` to compare against a captured `before` value.
   * Reads via `innerText`, so injected `<style>` tags from tooltip widgets
   * don't pollute the result.
   */
  async firstRowPrimaryLinkText(): Promise<string> {
    return (await this.firstRowPrimaryLink.innerText()).trim();
  }

  /**
   * Find the cell in `row` that corresponds to the visible column header.
   * Resolves the column position from the header once; works regardless of
   * column order or column-count changes.
   */
  async cellByColumn(row: Locator, header: string): Promise<Locator> {
    // Exclude the `.active-selection` thead Fleet overlays during row-selection mode,
    // so the column index resolves against the real header row.
    const headers = this.table.locator('thead:not(.active-selection) th');
    const count = await headers.count();
    for (let i = 0; i < count; i++) {
      const text = (await headers.nth(i).innerText()).trim();
      if (text === header) return row.locator('td').nth(i);
    }
    throw new Error(`Column "${header}" not found in table headers`);
  }

  /**
   * The visible text of one column on the current page, in row order. Cells
   * carry no column name of their own, so the column is found by its header's
   * position, read once, and every row's cell at that position is taken with
   * `nth-child`: one read for the page rather than a header scan per cell.
   * Waits for the table to settle first, so the rows are the current query's;
   * a caller asserting on the result after a change wraps it in `expect.poll`.
   */
  async columnTexts(header: string): Promise<string[]> {
    await this.waitForSettled();
    const headers = this.table.locator('thead:not(.active-selection) th');
    const headerTexts = (await headers.allInnerTexts()).map((t) => t.trim());
    const index = headerTexts.indexOf(header);
    if (index === -1) throw new Error(`Column "${header}" not found in table headers: ${headerTexts.join(', ')}`);
    const cells = this.table.locator(`tbody tr > td:nth-child(${index + 1})`);
    return (await cells.allInnerTexts()).map((t) => t.trim());
  }

  /**
   * Find the first row whose given column text matches the regex.
   * Returns the row locator, or `null` if no matching row is on the current page.
   */
  async findRowByColumnPattern(header: string, pattern: RegExp): Promise<Locator | null> {
    const rows = this.table.locator('tbody tr');
    const count = await rows.count();
    for (let i = 0; i < count; i++) {
      const row = rows.nth(i);
      const cell = await this.cellByColumn(row, header);
      const text = (await cell.innerText()).trim();
      if (pattern.test(text)) return row;
    }
    return null;
  }
}

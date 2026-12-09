import { Page, Locator, expect } from '@playwright/test';
import { waitForTableSettled } from './DataTable';

/**
 * Fleet's host picker (`TargetsInput`): a search box over one table. It is the
 * manual label form's Hosts field and the "Target specific hosts" search on a
 * live report's or policy's Select targets page.
 *
 * Without a search, the table lists the selected hosts, each with a Remove
 * button. With one, it lists the hosts the search found that aren't selected,
 * then the selected hosts the search matches, still with Remove, so a host is
 * never offered twice. Clicking a host that isn't selected selects it and ends
 * the search; a selected row doesn't react to a click. While a search loads,
 * the previous results stay under the table's loading overlay and don't react
 * either.
 *
 * The table has no accessible name, so its wrapper's class is the handle. A
 * host's cell shows its display name, with a warning icon beside it for an
 * offline or slow host, so a row is matched by an element whose text is exactly
 * the name.
 *
 * Grounded in frontend/components/TargetsInput/TargetsInput.tsx.
 */
export class TargetsInput {
  readonly page: Page;
  readonly search: Locator;
  /** Every row the table shows: the selected hosts, or what the search found. */
  readonly rows: Locator;

  constructor(page: Page) {
    this.page = page;
    const root = page.locator('.targets-input');
    this.search = root.getByRole('searchbox');
    this.rows = root.locator('.targets-input__hosts-table tbody').getByRole('row');
  }

  /** Rooted at the page so `filter({ has })` looks inside each row. */
  private removeButton(): Locator {
    return this.page.getByRole('button', { name: 'Remove', exact: true });
  }

  /** A host's row, selected or not, by display name. */
  row(displayName: string): Locator {
    return this.rows.filter({ has: this.page.getByText(displayName, { exact: true }) });
  }

  /** A selected host's row: the one with a Remove button. */
  selectedRow(displayName: string): Locator {
    return this.row(displayName).filter({ has: this.removeButton() });
  }

  /** A search result that can be added: a row without a Remove button. */
  addableRow(displayName: string): Locator {
    return this.row(displayName).filter({ hasNot: this.removeButton() });
  }

  /**
   * Searches and waits for the results to load. The previous results stay on
   * screen under the loading overlay until then.
   */
  async searchFor(text: string): Promise<void> {
    await this.search.fill(text);
    await waitForTableSettled(this.page);
  }

  /**
   * Selects a host by searching for its display name and clicking its result,
   * then waits for the search to end and the host to be listed as selected. A
   * click that lands while a search is still loading doesn't take, so it is
   * repeated until the search box empties.
   */
  async add(displayName: string): Promise<void> {
    await this.search.fill(displayName);
    const result = this.addableRow(displayName);
    await expect(result).toHaveCount(1);
    await expect(async () => {
      if ((await this.search.inputValue()) !== '') {
        await waitForTableSettled(this.page);
        await result.click({ timeout: 5_000 });
      }
      await expect(this.search).toHaveValue('', { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect(this.selectedRow(displayName)).toHaveCount(1);
  }

  /** Unselects a host with its row's Remove button. */
  async remove(displayName: string): Promise<void> {
    const row = this.selectedRow(displayName);
    await row.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(row).toHaveCount(0);
  }

  /**
   * The display names of the selected hosts, read with no search in the box. It
   * reads the table once, as it stands, so wrap it in `expect.poll` to wait for
   * a list.
   */
  async selectedNames(): Promise<string[]> {
    await expect(this.search).toHaveValue('');
    // The display name sits beside an optional warning icon and its tooltip, so
    // it is read from its own cell, which DataTable gives the class
    // `<column id>__cell`.
    const cells = this.rows.filter({ has: this.removeButton() }).locator('.display_name__cell');
    return (await cells.allInnerTexts()).map((t) => t.trim());
  }
}

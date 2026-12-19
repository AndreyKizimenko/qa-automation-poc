import { expect, Locator } from '@playwright/test';
import { clickHoverAction } from './clickHoverAction';

/** `text` with every character a RegExp treats as special escaped. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A pattern that matches `text` whole and nothing more, its special characters escaped. */
export function exactText(text: string): RegExp {
  return new RegExp(`^${escapeRegExp(text)}$`);
}

/**
 * One of Fleet's `DropdownWrapper` dropdowns (react-select v5, class prefix
 * `react-select`), found inside `root`, the caller's container for it.
 *
 * react-select's combobox is a hidden dummy input that never takes a click, so
 * the visible control (`.react-select__control`) opens it and the chosen value
 * reads from `.react-select__single-value`: classes, because nothing else
 * names them. The options carry Fleet's `dropdown-option` test id and are
 * picked by their whole text, so "iOS" can't pick "iPadOS".
 */
export class ReactSelect {
  readonly control: Locator;
  readonly value: Locator;

  constructor(private readonly root: Locator) {
    this.control = root.locator('.react-select__control');
    this.value = root.locator('.react-select__single-value');
  }

  /** Picks `label` (nothing, when it is already chosen) and waits until the control shows it. */
  async select(label: string): Promise<void> {
    await expect(this.control).toBeVisible();
    // `count()` first: a dropdown still showing its placeholder has no value
    // element, and `textContent()` would wait for one until the test times out.
    if ((await this.value.count()) && (await this.value.textContent())?.trim() === label) return;
    await this.control.click();
    await this.root.page().getByTestId('dropdown-option').filter({ hasText: exactText(label) }).click();
    await expect(this.value).toHaveText(label);
  }
}

/**
 * A menu Fleet's `ActionsDropdown` opens from a button of its own: the `primary`
 * variant (Host details' Actions, the Users page's Add user) and the icon
 * trigger (the Hosts page's settings gear). The trigger is a real button, named
 * by its label or its `aria-label`, and says whether the menu is open
 * (`aria-expanded`). The options keep no role, so they're found by their class
 * and their label: an option's text is its label, then its help text in a span
 * of its own where it has one (Add user's "Regular user" goes on "A human with
 * access to Fleet").
 *
 * Behind the trigger, react-select keeps its own control mounted, hidden at
 * 1 px, so the menu can be worked from the keyboard (fleetdm/fleet#61901). The
 * first press on an option moves focus from the trigger into that control's
 * input. When the page has scrolled the trigger out of view by then, the
 * browser scrolls back to show the input, and the option leaves the pointer
 * before the button is released: the release lands on something else, the click
 * goes to an element holding both, and nothing is chosen. The menu stays open. A pick made as soon as the menu appears meets
 * this; one made a few hundred milliseconds later doesn't (on 2026-12-18, 0 of 8
 * went through without a pause and 8 of 8 after a second's), so a person never
 * does and a test nearly always does. {@link pick} clicks again while the menu
 * stays open: by then the input has focus, and nothing moves.
 */
export class ButtonMenu {
  readonly options: Locator;
  private readonly helpText: Locator;
  /** The trigger while its menu is open: none once the menu has closed, or the trigger has gone with its page. */
  private readonly openTrigger: Locator;

  constructor(readonly trigger: Locator) {
    this.options = trigger.page().locator('.actions-dropdown__option');
    this.helpText = trigger.page().locator('.actions-dropdown__help-text');
    this.openTrigger = trigger.and(trigger.page().locator('[aria-expanded="true"]'));
  }

  /**
   * One option by its label, with or without help text. Assert it visible, or
   * `toHaveCount(0)` once another option is visible, while the menu is open.
   */
  option(label: string): Locator {
    return this.options
      .filter({ hasText: exactText(label) })
      .or(this.options.filter({ has: this.helpText, hasText: new RegExp(`^${escapeRegExp(label)}`) }));
  }

  /** Opens the menu and waits for its options. */
  async open(): Promise<void> {
    await this.trigger.click();
    await expect(this.trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(this.options.first()).toBeVisible();
  }

  /**
   * Picks `label` from the open menu and waits for the menu to close, which it
   * does once an option is chosen (an option that leaves the page, as Add
   * user's do, takes the trigger with it). A click the menu lost (above) leaves
   * it open, so the option is clicked again.
   */
  async pick(label: string): Promise<void> {
    const option = this.option(label);
    // Asserted first: a click on an option the menu doesn't offer would wait out the test.
    await expect(option, `"${label}" in the menu`).toBeVisible();
    await expect(async () => {
      // A count for one instant, which is safe here: the first pass follows the option
      // shown in the open menu, and every later one a second's wait for the menu to close.
      if (await this.openTrigger.count()) await option.click({ timeout: 2_000 });
      await expect(this.openTrigger).toHaveCount(0, { timeout: 1_000 });
    }).toPass({ timeout: 10_000 });
  }

  /** Opens the menu and picks `label`. */
  async choose(label: string): Promise<void> {
    await this.open();
    await this.pick(label);
  }
}

/**
 * A table row's Actions menu: Fleet's `ActionsDropdown` (react-select, class
 * prefix `actions-dropdown-select`). Its control has no accessible name and
 * shows only while the row is hovered, so it is clicked through
 * `clickHoverAction`; its options carry the `dropdown-option` test id.
 */
export class ActionsMenu {
  constructor(private readonly row: Locator) {}

  /** Opens the menu and picks `action` by its whole text, failing fast when it isn't offered. */
  async choose(action: string): Promise<void> {
    await expect(this.row).toBeVisible();
    await clickHoverAction(this.row, this.row.locator('.actions-dropdown-select__control'));
    const option = this.row.page().getByTestId('dropdown-option').filter({ hasText: exactText(action) });
    await expect(option).toBeVisible();
    await option.click();
  }
}

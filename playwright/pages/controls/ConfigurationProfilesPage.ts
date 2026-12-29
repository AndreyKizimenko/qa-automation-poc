import { Page, Locator, expect, Download } from '@playwright/test';
import { clickHoverAction } from '../components/clickHoverAction';
import { ContentList } from '../components/ContentList';
import { fleetModal, modalCloseButton } from '../components/Modal';
import { Navbar } from '../components/Navbar';
import { TargetLabelSelector, type LabelMode } from '../components/TargetLabelSelector';
import { TeamDropdown } from '../components/TeamDropdown';
import { Toast } from '../components/Toast';

/**
 * A profile's custom target, as the Add / Edit profile page sets it. Omit it for
 * "All hosts". Profiles exclude "any" of their Exclude labels; there is no mode.
 */
export interface ProfileTarget {
  include?: { labels: string[]; mode?: LabelMode };
  exclude?: string[];
}

/**
 * `/controls/os-settings/configuration-profiles` — the list of custom MDM
 * configuration profiles uploaded for a fleet (.mobileconfig for Apple,
 * .json for Apple/Android, .xml for Windows).
 *
 * Adding and editing happen on a page of their own, not in a modal:
 * "Add profile" opens `configuration-profiles/new` and a row's "Edit <name>"
 * opens `configuration-profiles/<uuid>`, both rendering `ProfileForm` below a
 * "Back to profiles" button. Only the Edit page has a heading ("Edit
 * profile"); the Add page opens straight onto the form. Its file input has the
 * id `upload-profile` (the FileUploader used elsewhere in the app uses
 * `upload-file`); choosing a file loads it into the form's editor without
 * submitting, and the bottom bar's "Add profile" / "Update profile" button
 * submits. A saved form, and Back to profiles, return to the list.
 *
 * Each profile row is a `.profile-list-item` with details, edit, download
 * and trash buttons, each named for the profile ("Edit <name>"); the trash
 * opens a confirmation modal titled "Delete configuration profile". On
 * premium a targeted row also shows "N labels", with a warning icon when one
 * of them is broken.
 *
 * On premium the bottom bar's "Edit targets" opens a modal holding the label
 * target — see {@link TargetLabelSelector}. Its Done copies the choice back to
 * the form, which the bar sums up as "Applies to all hosts" or "Applies to
 * hosts in custom targets"; nothing is stored until the form is submitted. Free
 * has no Edit targets.
 */
export class ConfigurationProfilesPage {
  readonly page: Page;
  readonly navbar: Navbar;
  readonly list: ContentList;
  readonly teamDropdown: TeamDropdown;
  readonly toast: Toast;

  readonly heading: Locator;
  readonly addProfileButton: Locator;
  /**
   * The AI profile builder's way to the upload form. Add profile opens the
   * builder whenever AI features are on, gitops mode is off and Apple or Windows
   * MDM is on (`ProfileFormPage.tsx`'s `showAIView`); this leads to `/new/manual`.
   */
  readonly createManuallyLink: Locator;
  readonly listItem: Locator;

  /** The Add / Edit profile page's form. */
  readonly profileForm: Locator;
  /** The Edit profile page's heading. The Add page has none. */
  readonly editHeading: Locator;
  readonly backToProfilesButton: Locator;
  readonly uploadInput: Locator;
  readonly addProfileSubmitButton: Locator;
  readonly updateProfileButton: Locator;
  /** The bottom bar's summary of the form's target ("Applies to all hosts for VMs."). */
  readonly appliesTo: Locator;
  readonly editTargetsButton: Locator;
  /** The Edit targets modal, where the target is chosen before Done hands it to the form. */
  readonly targetsModal: Locator;
  readonly targetsDoneButton: Locator;
  readonly targetsCancelButton: Locator;
  /** The target inside {@link targetsModal}; open it with {@link openTargets} first. */
  readonly formTargets: TargetLabelSelector;

  readonly deleteModal: Locator;
  readonly deleteConfirmButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.navbar = new Navbar(page);
    this.list = new ContentList(page);
    this.teamDropdown = new TeamDropdown(page);
    this.toast = new Toast(page);

    // Exact: a fleet with no profiles also shows a "No configuration profiles" heading.
    this.heading = page.getByRole('heading', { name: 'Configuration profiles', exact: true });
    // The "Add profile" button label is shared between the empty-state card
    // and the populated-list heading; both open the Add profile page.
    this.addProfileButton = page.getByRole('button', { name: 'Add profile' }).first();
    // A link styled as a button (Fleet's `ArrowLink`), so its role is link.
    this.createManuallyLink = page.getByRole('link', { name: 'Create manually', exact: true });
    this.listItem = page.locator('.profile-list-item');

    // A <form> has no role without an accessible name and Fleet gives this one
    // none, so its class (`ProfileForm`'s base) is the scope. It keeps the
    // submit button apart from the list's "Add profile" button of the same name.
    this.profileForm = page.locator('form.profile-form');
    this.editHeading = page.getByRole('heading', { name: 'Edit profile', exact: true, level: 1 });
    this.backToProfilesButton = page.getByRole('button', { name: 'Back to profiles' });
    this.uploadInput = this.profileForm.locator('input#upload-profile');
    this.addProfileSubmitButton = this.profileForm.getByRole('button', { name: 'Add profile', exact: true });
    this.updateProfileButton = this.profileForm.getByRole('button', { name: 'Update profile', exact: true });
    this.appliesTo = this.profileForm.getByText(/^Applies to /);
    this.editTargetsButton = this.profileForm.getByRole('button', { name: 'Edit targets', exact: true });
    // Fleet's Modal renders its title in a role-less <span> (no role="dialog"),
    // so the container is scoped by class and title. It mounts outside the form.
    this.targetsModal = page.locator('.modal__modal_container').filter({ hasText: 'Edit targets' });
    this.targetsDoneButton = this.targetsModal.getByRole('button', { name: 'Done', exact: true });
    this.targetsCancelButton = this.targetsModal.getByRole('button', { name: 'Cancel', exact: true });
    this.formTargets = new TargetLabelSelector(this.targetsModal);

    this.deleteModal = page.locator('.modal__modal_container').filter({ hasText: 'Delete configuration profile' });
    this.deleteConfirmButton = this.deleteModal.getByRole('button', { name: 'Delete', exact: true });
  }

  /** `fleetId=0` targets "No team". Omit to use the current fleet. */
  async goto(opts: { fleetId?: number } = {}): Promise<void> {
    const qs = opts.fleetId !== undefined ? `?fleet_id=${opts.fleetId}` : '';
    await this.page.goto(`/controls/os-settings/configuration-profiles${qs}`);
    await expect(this.heading).toBeVisible();
  }

  itemByName(name: string): Locator {
    // Match the row whose title span equals `name` exactly. `hasText` would
    // substring-match on full row content (name + platform tag + date),
    // letting a sibling row match when the platform tag or adjacent text
    // happens to share a substring with another profile's name.
    return this.listItem.filter({ has: this.page.getByText(name, { exact: true }) });
  }

  /**
   * Opens the upload form from the list. Add profile opens the AI profile
   * builder when the instance offers it, and the builder's "Create manually"
   * leads on to the form; with AI off the form opens directly. The form has no
   * heading, so it and its submit button are the anchor.
   */
  async openAddProfile(): Promise<void> {
    await this.addProfileButton.click();
    await expect(this.page).toHaveURL(/\/configuration-profiles\/new/);
    await expect(this.profileForm.or(this.createManuallyLink)).toBeVisible();
    if (await this.createManuallyLink.isVisible()) {
      await this.createManuallyLink.click();
      await expect(this.page).toHaveURL(/\/configuration-profiles\/new\/manual/);
    }
    await expect(this.profileForm).toBeVisible();
    await expect(this.addProfileSubmitButton).toBeVisible();
  }

  /**
   * Chooses `filePath` on the open Add profile page. The submit button stays
   * disabled until the form has read the file, so its enabling is the wait.
   */
  private async chooseProfileFile(filePath: string): Promise<void> {
    await this.uploadInput.setInputFiles(filePath);
    await expect(this.addProfileSubmitButton).toBeEnabled();
  }

  /**
   * Uploads a profile through the Add profile page, custom-targeted when
   * `target` is given (premium only), and waits to be back on the list.
   */
  async uploadProfile(filePath: string, target?: ProfileTarget): Promise<void> {
    await this.openAddProfile();
    await this.chooseProfileFile(filePath);
    if (target) await this.applyTarget(target);
    await this.addProfileSubmitButton.click();
    await this.toast.expectSuccess('Successfully uploaded.');
    await this.expectBackOnList();
  }

  /** The form is gone and the list's heading shows: a save or Back to profiles returned to the list. */
  private async expectBackOnList(): Promise<void> {
    await expect(this.profileForm).toBeHidden();
    await expect(this.heading).toBeVisible();
  }

  /** Leaves the Add / Edit profile page through Back to profiles, saving nothing. */
  async leaveProfileForm(): Promise<void> {
    await this.backToProfilesButton.click();
    await this.expectBackOnList();
  }

  /** Opens the Edit targets modal from the form's bottom bar (premium). */
  async openTargets(): Promise<void> {
    await this.editTargetsButton.click();
    await expect(this.targetsModal).toBeVisible();
  }

  /** Closes the Edit targets modal through Cancel, leaving the form's target as it was. */
  async cancelTargets(): Promise<void> {
    await this.targetsCancelButton.click();
    await expect(this.targetsModal).toBeHidden();
  }

  /**
   * Chooses `target` in the Edit targets modal and hands it to the form with
   * Done, which the bottom bar's summary then reflects. `replace` unticks the
   * labels the target already has first, so a new target isn't merged with
   * the old one. The form still has to be submitted to store it.
   */
  private async applyTarget(target: ProfileTarget | 'All hosts', opts: { replace?: boolean } = {}): Promise<void> {
    await this.openTargets();
    if (target === 'All hosts') {
      await this.formTargets.chooseAllHosts();
    } else {
      if (opts.replace) await this.clearTicked(this.formTargets);
      await this.setTarget(this.formTargets, target);
    }
    await this.targetsDoneButton.click();
    await expect(this.targetsModal).toBeHidden();
    await expect(this.appliesTo).toContainText(target === 'All hosts' ? 'all hosts' : 'hosts in custom targets');
  }

  private async setTarget(selector: TargetLabelSelector, target: ProfileTarget): Promise<void> {
    await selector.chooseCustom();
    if (target.include) await selector.include(target.include.labels, target.include.mode);
    if (target.exclude) await selector.exclude(target.exclude);
  }

  /** The row's "N labels" count — premium, targeted profiles only. */
  labelCount(name: string): Locator {
    return this.itemByName(name).getByText(/^\d+ labels?$/);
  }

  /** The warning icon a row shows beside its label count when a label is broken. */
  brokenLabelWarning(name: string): Locator {
    // Icon renders an unnamed <svg>; its test id is the only handle.
    return this.itemByName(name).getByTestId('warning-icon');
  }

  /**
   * One of a profile row's action buttons, by the name `ProfileListItem` gives
   * it: "Edit <name>", "Download <name>", "Delete <name>". (The row itself opens
   * its status: {@link openStatus}.) They render only while the row is
   * hovered, so hover `itemByName(name)` before reading one.
   */
  rowButton(name: string, action: 'Edit' | 'Download' | 'Delete'): Locator {
    return this.itemByName(name).getByRole('button', { name: `${action} ${name}`, exact: true });
  }

  /** A profile's status modal (`ConfigProfileStatusModal`): titled with its name, its delivery counts below. */
  statusModal(name: string): Locator {
    return fleetModal(this.page, name);
  }

  /**
   * Opens a profile's status modal the way a user does, by clicking its row: no
   * action button opens it. The click lands on the name, clear of the action
   * buttons, which keep their own clicks from reaching the row.
   */
  async openStatus(name: string): Promise<void> {
    await this.itemByName(name).getByText(name, { exact: true }).click();
    await expect(this.statusModal(name)).toBeVisible();
  }

  /** Closes a profile's status modal with its Close button. */
  async closeStatus(name: string): Promise<void> {
    const modal = this.statusModal(name);
    await modalCloseButton(modal).click();
    await expect(modal).toBeHidden();
  }

  /**
   * Opens a profile's Edit profile page, where its target is read and changed.
   * Like download and delete, the button only renders while the row is hovered.
   */
  async openEdit(name: string): Promise<void> {
    const row = this.itemByName(name);
    await clickHoverAction(row, row.getByRole('button', { name: `Edit ${name}`, exact: true }));
    await expect(this.editHeading).toBeVisible();
    await expect(this.profileForm).toBeVisible();
  }

  /** Replaces the open Edit page's target with `target`, saves it, and waits to be back on the list. */
  async updateTarget(target: ProfileTarget | 'All hosts'): Promise<void> {
    await this.applyTarget(target, { replace: true });
    await this.updateProfileButton.click();
    await this.toast.expectSuccess('Successfully updated profile.');
    await this.expectBackOnList();
  }

  /**
   * Unticks every label on both tabs, so a new target isn't merged with the old
   * one. Reads the ticked names first and unticks each once, so a checkbox that
   * refuses the click fails its assertion instead of looping.
   */
  private async clearTicked(selector: TargetLabelSelector): Promise<void> {
    await selector.chooseCustom();
    for (const tab of ['Include', 'Exclude'] as const) {
      await (tab === 'Include' ? selector.includeTab : selector.excludeTab).click();
      const names = await selector
        .panel(tab)
        .getByRole('checkbox', { checked: true })
        .evaluateAll((boxes) => boxes.map((b) => b.getAttribute('aria-label') ?? ''));
      for (const name of names) {
        const box = selector.labelCheckbox(name, tab);
        await box.click();
        await expect(box).not.toBeChecked();
      }
    }
  }

  /**
   * Chooses a profile on the Add profile page and submits without asserting
   * success — for negative-path uploads where the caller asserts the
   * rejection message Fleet toasts. A refused upload leaves the page open.
   */
  async submitProfileUpload(filePath: string): Promise<void> {
    await this.openAddProfile();
    await this.chooseProfileFile(filePath);
    await this.addProfileSubmitButton.click();
  }

  /** Triggers a download for the profile and returns the Download handle. */
  async downloadProfile(name: string): Promise<Download> {
    const row = this.itemByName(name);
    const downloadPromise = this.page.waitForEvent('download');
    await clickHoverAction(row, row.getByTestId('download-icon'));
    return downloadPromise;
  }

  async deleteProfile(name: string): Promise<void> {
    const row = this.itemByName(name);
    await clickHoverAction(row, row.getByTestId('trash-icon'));
    await expect(this.deleteModal).toBeVisible();
    await this.deleteConfirmButton.click();
    await this.toast.expectSuccess('Successfully deleted.');
    await expect(row).toBeHidden();
  }

  /**
   * Delete `name` if the list has it. Waits for the list to have rendered
   * — rows or the empty state — before looking: a check that runs ahead of the
   * list's fetch sees nothing, skips the delete, and the upload that follows is
   * refused as a duplicate ("a profile with this name already exists"), which
   * is how a serial group's retry fails after a leftover from its first attempt.
   */
  async deleteIfExists(name: string): Promise<void> {
    await expect(this.list.firstItem.or(this.list.emptyState)).toBeVisible();
    if (await this.itemByName(name).isVisible()) {
      await this.deleteProfile(name);
    }
  }
}

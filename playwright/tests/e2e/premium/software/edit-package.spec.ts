/**
 * Premium • Software • Edit custom package (Unassigned).
 *
 * Round-trips the Self-service setting on a custom package: upload → open the
 * Edit-software modal from the Library accordion row → flip the Self-service
 * slider → Save, which saves without a "Save changes?" dialog → verify it
 * persisted via the API → delete. On premium a custom package is a
 * multi-package title, so the edit modal is titled "Edit version" and opens from
 * the accordion row (not the summary Actions dropdown). Self-service and the
 * categories it reveals are the two changes that reach no host, so Fleet saves
 * them without asking (`hasChangeSideEffects` in its `EditSoftwareModal/helpers.tsx`);
 * the save fails if Fleet asks.
 *
 * Scope: Unassigned only. The add/delete lifecycle across scopes and package
 * kinds is covered by library.spec; the concern unique to this spec is the
 * in-UI edit round-trip, which is scope-agnostic. Premium-only — the Add
 * software paths are paywalled on free.
 *
 * Fixture: sublime-text (.deb) — the one custom-package fixture library.spec
 * does not upload, so its title ("Sublime Text") cannot collide with a
 * parallel library.spec worker on the same Unassigned scope.
 */
import * as path from 'path';
import { test, expect } from '@fixtures';
import { assertActivity, deleteLibraryTitlesWhere, getSoftwarePackage } from '@helpers/api';
import { activityCopy, displayedSoftwareName } from '@helpers/activity-copy';

const SCOPE = 'Unassigned' as const;
const FLEET_ID = 0;
const FIXTURE = 'linux/software/sublime-text_build-4200_amd64.deb';

test.describe('Software edit — custom package self-service (Unassigned)', () => {
  test.describe.configure({ mode: 'serial' });

  let titleId: number;
  let titleName: string;
  // The name the dashboard feed gives the title, built from what its add
  // activity records (`displayedSoftwareName`).
  let feedName: string;

  test('add', async ({
    dashboard,
    softwareTitles,
    softwareCustomPackage,
    softwareTitleDetail,
    request,
  }, testInfo) => {
    // Server-side installer processing plus the activity read can edge past the
    // 60s default under worker load; matches library.spec's headroom.
    test.setTimeout(90_000);

    // A retry starts the serial describe over from here, in a library the
    // failed attempt may already have added to: `delete` was skipped, and Fleet
    // refuses a second copy of the same package ("already added (same SHA-256
    // hash)"), so the retry would fail before reaching the step that failed.
    // The first attempt removes nothing: `cleanup-setup` has emptied the
    // library, and a title found then is a finding, not residue.
    if (testInfo.retry > 0) {
      const removed = await deleteLibraryTitlesWhere(
        request,
        FLEET_ID,
        (t) => t.package?.name === path.basename(FIXTURE),
      );
      if (removed) {
        testInfo.annotations.push({
          type: 'retry-cleanup',
          description: `removed ${removed} title(s) the failed attempt left in the library`,
        });
      }
    }

    await dashboard.goto();
    await dashboard.navbar.goToSoftware();
    await softwareTitles.teamDropdown.select(SCOPE);
    await softwareTitles.clickAddSoftware();

    await softwareCustomPackage.openTab();
    const fixturePath = path.resolve(__dirname, '../../../../test-data', FIXTURE);
    titleId = await softwareCustomPackage.uploadPackage(fixturePath);

    await expect(softwareTitleDetail.installerCard.card).toBeVisible();
    titleName = await softwareTitleDetail.displayName();
    expect(titleName.length).toBeGreaterThan(0);

    const activity = await assertActivity(
      request,
      'added_software',
      (d) => d.software_title === titleName,
    );
    const details = activity.details as { software_title?: string; software_display_name?: string };
    feedName = displayedSoftwareName(details.software_title ?? '', details.software_display_name);
    expect(feedName.length).toBeGreaterThan(0);
  });

  test('edit — enabling Self-service persists', async ({ softwareTitleDetail, request }) => {
    await softwareTitleDetail.goto({ titleId, fleetId: FLEET_ID });
    await expect(softwareTitleDetail.installerCard.card).toBeVisible();

    await softwareTitleDetail.installerCard.openEdit();
    await softwareTitleDetail.editSoftwareModal.expectOpen();
    expect(await softwareTitleDetail.editSoftwareModal.isSelfServiceOn()).toBe(false);

    await softwareTitleDetail.editSoftwareModal.toggleSelfService();
    // Self-service changes nothing on the hosts, so Fleet saves it without asking.
    await softwareTitleDetail.editSoftwareModal.save({ confirm: false });

    // Verify persistence via the API — a reopened modal renders stale config.
    const pkg = await getSoftwarePackage(request, FLEET_ID, titleId);
    expect(pkg?.selfService).toBe(true);
  });

  test('delete', async ({ softwareTitleDetail, request }) => {
    await softwareTitleDetail.goto({ titleId, fleetId: FLEET_ID });
    await softwareTitleDetail.installerCard.delete();
    await assertActivity(request, 'deleted_software', (d) => d.software_title === titleName);
  });

  test('activity feed shows add → edit → delete', async ({ dashboard }) => {
    await dashboard.goto();
    await dashboard.expectActivities([
      activityCopy.software.added({ name: feedName, scope: SCOPE }),
      activityCopy.software.edited({ name: feedName, scope: SCOPE }),
      activityCopy.software.deleted({ name: feedName, scope: SCOPE }),
    ]);
  });
});

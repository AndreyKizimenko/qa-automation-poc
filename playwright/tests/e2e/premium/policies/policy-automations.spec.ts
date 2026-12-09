/**
 * Premium • Policies • automations, both ways the policies list sets them:
 *
 *   - **Scope-wide** — the "Manage automations" button's modal enables the
 *     global failing-policies webhook with a destination URL, a global policy's
 *     own modal chooses "Send webhook" as its automation (stored on the policy as
 *     its `automation_type`, and the row's cell reads "Webhook"), and the
 *     scope-wide modal turns it off again — keeping the URL and the policy's
 *     automation, which the cell goes on naming: Fleet labels the cell from the
 *     policy's `automation_type`, and the scope's settings only choose "Webhook"
 *     or "Ticket". This mutates GLOBAL config
 *     (webhook_settings.failing_policies_webhook): the original is snapshotted
 *     and restored via the config helper, and a global policy is seeded so the
 *     button is enabled (it's disabled until the scope has ≥1 policy). With no
 *     ticket integration on the instance, choosing Ticket offers "Add
 *     integration", which leads to Settings › Integrations.
 *   - **A fleet's own** — the same modal at a fleet's scope saves the fleet's
 *     failing-policies webhook through the fleet, not global config, and leaves
 *     the fleet's other webhooks as they were: the save carries only the
 *     failing-policies webhook, and Fleet replaces only the webhooks a save
 *     carries. On a throwaway fleet, where the test can turn the fleet's
 *     host-status webhook on first and nothing else writes the fleet's settings;
 *     on Workstations `team-host-status-webhook.spec.ts` writes that webhook.
 *   - **One policy's** — a row's Automation cell opens that policy's own
 *     "Manage automations" modal (Fleet's ManageAutomationsModal, around
 *     PolicyAutomationsFields), where an **Automation** dropdown chooses the
 *     policy's one automation (fleetdm/fleet#52900). Install software with
 *     Continuous is saved, stored and reopened; then Run script replaces it, and
 *     the policy holds only the script. On **Workstations**, which has no hosts,
 *     with a script and a package made for the run — so nothing the automations
 *     point at ever runs. Whether they *run* is `policy-automation-runs.spec.ts`
 *     and `install-on-host.spec.ts`, on the Ubuntu VM.
 *
 * Grounded in frontend/pages/policies/ManagePoliciesPage — AutomationsModal /
 * OtherWorkflowsModal, ManageAutomationsModal, PoliciesTableConfig's
 * AutomationsCell (toast "Successfully updated policy automations." for both).
 */
import { test, expect } from '@fixtures';
import { withStaticUser } from '@helpers/auth';
import { inertDeb } from '@helpers/deb';
import { ownName } from '@helpers/own-name';
import { runNonce } from '@helpers/profiles';
import { toastCopy } from '@helpers/toast-copy';
import {
  createPolicy,
  deletePolicies,
  deleteSoftwareTitle,
  getAppConfig,
  getFleetPolicy,
  getFleetWebhookSettings,
  getGlobalPolicy,
  patchAppConfig,
  setFleetWebhookSettings,
  uploadSoftwarePackageBuffer,
  type FailingPoliciesWebhook,
} from '@helpers/api';
import { PoliciesListPage } from '@pages';

test.describe('Premium • Policies • automations', () => {
  // Both cases drive the same global config key, and each restores it in
  // afterEach — running them in parallel lets one test's restore land between
  // the other's save and its read-back. Serial keeps the two hook cycles from
  // interleaving.
  test.describe.configure({ mode: 'serial' });

  let original: FailingPoliciesWebhook;
  let policyId: number;
  let policyName: string;

  test.beforeEach(async ({ request }) => {
    original = (await getAppConfig(request)).webhook_settings?.failing_policies_webhook ?? {};
    policyName = `pw-policy-auto-${runNonce()}`;
    ({ id: policyId } = await createPolicy(request, { name: policyName }));
  });

  // The policy's own webhook choice goes with the policy, which this hook
  // deletes, so only the scope's switch and URL are restored.
  test.afterEach(async ({ request }) => {
    await patchAppConfig(request, {
      webhook_settings: {
        failing_policies_webhook: {
          enable_failing_policies_webhook: original.enable_failing_policies_webhook ?? false,
          destination_url: original.destination_url ?? '',
        },
      },
    });
    await deletePolicies(request, [policyId]);
  });

  test("the failing-policies webhook is enabled, sent for one policy, and turned off again", async ({
    policiesList,
    request,
  }) => {
    const webhookUrl = 'https://example.com/pw-policy-webhook';
    const stored = async (): Promise<FailingPoliciesWebhook> =>
      (await getAppConfig(request)).webhook_settings?.failing_policies_webhook ?? {};

    await test.step('enable it with a destination URL', async () => {
      await policiesList.goto();
      await policiesList.teamDropdown.select('All fleets');

      await policiesList.openAutomations();
      await policiesList.setPolicyAutomations(true);
      await policiesList.selectWebhookWorkflow();
      await policiesList.policyWebhookUrlInput.fill(webhookUrl);
      await policiesList.saveAutomations();
      await policiesList.toast.expectSuccess(toastCopy.policies.automationsUpdated);

      const webhook = await stored();
      expect(webhook.enable_failing_policies_webhook).toBe(true);
      expect(webhook.destination_url).toBe(webhookUrl);
    });

    await test.step("choose Send webhook as the policy's automation in its own modal", async () => {
      // `SELECT 1;` passes on every host, so the webhook never has a failure to send.
      await policiesList.openPolicyAutomations(policyName);
      await expect(policiesList.policyAutomationsModal).toContainText(
        `Manage automations for the ${policyName} policy on All fleets.`,
      );
      await policiesList.policyAutomations.chooseAutomation('webhook_or_ticket');
      await policiesList.savePolicyAutomations();
      // The previous save's toast can still be showing, so poll the stored state.
      await expect.poll(async () => (await getGlobalPolicy(request, policyId)).automationType).toBe('webhook_or_ticket');
      await expect(policiesList.automationsCell(policyName)).toHaveAccessibleName('Edit automation: Webhook');
    });

    await test.step("turn it off, keeping the URL and the policy's automation", async () => {
      await policiesList.openAutomations();
      await policiesList.setPolicyAutomations(false);
      await policiesList.saveAutomations();
      await expect.poll(async () => (await stored()).enable_failing_policies_webhook).toBe(false);
      expect((await stored()).destination_url).toBe(webhookUrl);
      expect((await getGlobalPolicy(request, policyId)).automationType).toBe('webhook_or_ticket');
      // The cell names the policy's automation whether or not the scope's
      // webhook is on: the switch decides only whether failures are sent. Read
      // on a freshly loaded list, so the cell is what Fleet renders from the
      // stored state, not the one drawn before the switch.
      await policiesList.goto();
      await policiesList.teamDropdown.select('All fleets');
      await policiesList.narrowTo(policyName);
      await expect(policiesList.automationsCell(policyName)).toHaveAccessibleName('Edit automation: Webhook');
    });
  });

  test('the automations form locks itself while the save is in flight', async ({
    policiesList,
    page,
  }) => {
    // Hold Fleet's config PATCH open until the in-flight assertions have run,
    // then release it. Holding the response rather than sleeping keeps the
    // window as long as the assertions need and no longer.
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/\/api\/[^/]+\/fleet\/config$/, async (route) => {
      if (route.request().method() !== 'PATCH') {
        await route.fallback();
        return;
      }
      await held;
      await route.continue();
    });

    await policiesList.goto();
    await policiesList.teamDropdown.select('All fleets');

    await policiesList.openAutomations();
    await policiesList.setPolicyAutomations(true);
    await policiesList.selectWebhookWorkflow();
    await policiesList.policyWebhookUrlInput.fill('https://example.com/pw-policy-webhook-inflight');
    await policiesList.saveAutomationsButton.click();

    // Fleet passes `isUpdating` down as the Modal's `isContentDisabled`, which
    // both disables the submit button and lays an overlay over the form. The
    // overlay is a bare div with no role or text, so the modifier class its
    // wrapper gains is the only way to see it.
    await expect(policiesList.saveAutomationsButton).toBeDisabled();
    await expect(
      policiesList.automationsModal.locator('.modal__content-wrapper-disabled'),
    ).toBeVisible();

    release();
    await expect(policiesList.automationsModal).toBeHidden();
    await policiesList.toast.expectSuccess(toastCopy.policies.automationsUpdated);
  });

  // On a fleet's list, an inherited (All fleets) policy's automations are global
  // writes, which Fleet reserves for global admins, so a fleet admin is offered
  // Send webhook disabled, with the reason (fleetdm/fleet#54623). With the global
  // webhook on, that reason is the role and nothing else. The global webhook is
  // the tests above's, hence this describe.
  test("a fleet admin can't add an inherited policy to the global webhook", async ({
    browser,
    request,
    workstationsFleetId,
  }) => {
    await patchAppConfig(request, {
      webhook_settings: {
        failing_policies_webhook: {
          enable_failing_policies_webhook: true,
          destination_url: 'https://example.com/pw-policy-webhook-fleet-admin',
        },
      },
    });

    await withStaticUser(browser, 'team-admin', async (page) => {
      const list = new PoliciesListPage(page);
      await list.goto({ fleetId: workstationsFleetId });
      await list.teamDropdown.select('Workstations');
      await list.openPolicyAutomations(policyName);
      await expect(list.policyAutomationsModal).toContainText(
        `Manage automations for the ${policyName} policy on All fleets.`,
      );
      await list.policyAutomations.openAutomationMenu();
      await list.policyAutomations.expectOptionDisabled('webhook_or_ticket', true);
      await expect(await list.policyAutomations.optionTooltip('webhook_or_ticket')).toHaveText(
        'Only admins can turn the webhook or ticket automation on or off.',
      );
    });
  });
});

test.describe('Premium • Policies • the automation filter by scope', () => {
  // The options follow the scope, not the role (`getValidAutomationTypesForTeam` in
  // ManagePoliciesPage), so the admin reads them: All fleets' policies take only
  // webhooks or tickets, Unassigned's everything but calendar events (a
  // fleet-only feature), a fleet's every type.
  const TYPES = [
    'Software',
    'Patch',
    'Scripts',
    'Profiles',
    'Calendar',
    'Conditional access',
    'Webhooks or tickets',
  ] as const;
  const OFFERED: { scope: 'All fleets' | 'Unassigned' | 'Workstations'; types: readonly string[] }[] = [
    { scope: 'All fleets', types: ['Webhooks or tickets'] },
    { scope: 'Unassigned', types: TYPES.filter((t) => t !== 'Calendar') },
    { scope: 'Workstations', types: TYPES },
  ];

  let policyId: number | undefined;

  test.afterEach(async ({ request }) => {
    if (policyId !== undefined) await deletePolicies(request, [policyId]);
    policyId = undefined;
  });

  test('offers only the automation types the scope supports', async ({
    policiesList,
    request,
    workstationsFleetId,
  }) => {
    // The filter is disabled on a scope with no policies; a global one is
    // listed on All fleets and inherited by every other scope.
    ({ id: policyId } = await createPolicy(request, { name: `pw-policy-filter-${runNonce()}` }));

    for (const { scope, types } of OFFERED) {
      await test.step(scope, async () => {
        const fleetId = scope === 'All fleets' ? undefined : scope === 'Unassigned' ? 0 : workstationsFleetId;
        await policiesList.goto({ fleetId });
        await policiesList.teamDropdown.select(scope);
        await policiesList.automationFilter.click();
        // "All automations" first, so the absences below are read off an open menu.
        await expect(policiesList.automationFilterOption('All automations')).toBeVisible();
        for (const type of TYPES) {
          await expect(policiesList.automationFilterOption(type)).toHaveCount(types.includes(type) ? 1 : 0);
        }
        await policiesList.page.keyboard.press('Escape');
      });
    }
  });
});

test.describe("Premium • Policies • one policy's automation", () => {
  test('install software with continuous, chosen from the row, is stored and reopens, and run script then replaces it', async ({
    dashboard,
    policiesList,
    workstationsFleetId,
    request,
    seed,
    cleanup,
  }) => {
    const script = await seed.script('policy-automation', {
      fleetId: workstationsFleetId,
      content: '#!/bin/sh\necho "pw: never runs"\n',
    });
    const packageName = `fleet-${ownName('policy-automation')}`;
    const { titleId } = await uploadSoftwarePackageBuffer(
      request,
      workstationsFleetId,
      `${packageName}_1.0.0_all.deb`,
      inertDeb(packageName, '1.0.0'),
    );
    cleanup.add(`delete title ${packageName}`, (r) => deleteSoftwareTitle(r, workstationsFleetId, titleId));
    // Seeded last, so its cleanup runs first: Fleet won't delete a title an install policy points at.
    const policy = await seed.policy('policy-automation', {
      fleetId: workstationsFleetId,
      query: 'SELECT 1;',
      platform: 'linux',
    });
    const fields = policiesList.policyAutomations;
    const stored = () => getFleetPolicy(request, workstationsFleetId, policy.id);

    await test.step('Install software, with Continuous, is stored on the policy', async () => {
      await dashboard.goto();
      await dashboard.navbar.goToPolicies();
      await policiesList.teamDropdown.select('Workstations');
      // Narrowed first: Workstations lists inherited global policies too, and the list pages at 20.
      await policiesList.search.fill(policy.name);
      await expect(policiesList.automationsCell(policy.name)).toHaveAccessibleName('Add automation');

      await policiesList.openPolicyAutomations(policy.name);
      await expect(policiesList.policyAutomationsModal).toContainText(
        `Manage automations for the ${policy.name} policy on Workstations.`,
      );
      await fields.installSoftware(packageName);
      await fields.setContinuous(true);
      await policiesList.savePolicyAutomations();
      await policiesList.toast.expectSuccess(toastCopy.policies.automationsUpdated);

      const saved = await stored();
      expect(saved.automationType).toBe('software');
      expect(saved.installSoftwareTitleId).toBe(titleId);
      expect(saved.runScript).toBeNull();
      expect(saved.continuousAutomationsEnabled).toBe(true);
      await expect(policiesList.automationsCell(policy.name)).toHaveAccessibleName(`Edit automation: ${packageName}`);
    });

    await test.step('the modal reopens on it', async () => {
      await policiesList.openPolicyAutomations(policy.name);
      await fields.expectAutomation('software');
      await expect(fields.selectedValue('software')).toHaveText(packageName);
      await expect(fields.continuousCheckbox).toHaveAttribute('aria-checked', 'true');
    });

    await test.step("Run script replaces it: the policy keeps one automation, and Continuous, a setting, stays", async () => {
      await fields.runScript(script.name);
      await policiesList.savePolicyAutomations();
      // The first save's toast can still be showing, so poll the stored state.
      await expect.poll(async () => (await stored()).automationType).toBe('script');
      const saved = await stored();
      expect(saved.runScript?.id).toBe(script.id);
      expect(saved.installSoftwareTitleId).toBeNull();
      expect(saved.continuousAutomationsEnabled).toBe(true);
      await expect(policiesList.automationsCell(policy.name)).toHaveAccessibleName(`Edit automation: ${script.name}`);

      await policiesList.openPolicyAutomations(policy.name);
      await fields.expectAutomation('script');
      await expect(fields.selectedValue('script')).toHaveText(script.name);
      await policiesList.cancelPolicyAutomations();
    });
  });
});

test.describe('Premium • Policies • automations with no ticket integration', () => {
  test('choosing Ticket offers "Add integration", which leads to Settings › Integrations', async ({
    dashboard,
    policiesList,
    integrationsPage,
    request,
  }) => {
    // The instances carry no Jira or Zendesk integration: gitops doesn't declare
    // `integrations`, so every apply clears them, and no spec adds one. Checked
    // first so a configured integration fails here, not as a missing button.
    const { integrations } = await getAppConfig(request);
    expect(integrations?.jira ?? [], 'no Jira integration on the instance').toHaveLength(0);
    expect(integrations?.zendesk ?? [], 'no Zendesk integration on the instance').toHaveLength(0);

    // The Manage automations button stays disabled until the scope has a policy.
    const { id: policyId } = await createPolicy(request, { name: `pw-policy-no-integration-${runNonce()}` });
    try {
      await dashboard.goto();
      await dashboard.navbar.goToPolicies();
      await policiesList.teamDropdown.select('All fleets');

      // Nothing is saved: the slider and the radio are only switched in the form.
      await policiesList.openAutomations();
      await policiesList.setPolicyAutomations(true);
      await policiesList.selectTicketWorkflow();
      await expect(policiesList.noIntegrationsMessage).toBeVisible();
      await expect(policiesList.addIntegrationButton).toBeEnabled();

      await policiesList.addIntegrationButton.click();
      await expect(policiesList.page).toHaveURL(/\/settings\/integrations/);
      await expect(integrationsPage.ticketingHeading).toBeVisible();
    } finally {
      await deletePolicies(request, [policyId]);
    }
  });
});

test.describe("Premium • Policies • a fleet's failing-policies webhook", () => {
  test("enabling it at a fleet's scope stores it on that fleet, not in global config, and keeps the fleet's host-status webhook", async ({
    policiesList,
    throwawayFleet,
    seed,
    request,
  }) => {
    const webhookUrl = 'https://example.com/pw-fleet-policy-webhook';
    const hostStatusWebhook = {
      enable_host_status_webhook: true,
      destination_url: 'https://example.com/pw-fleet-host-status',
      host_percentage: 5,
      days_count: 3,
    };

    // A fleet of the test's own: the save below is the fleet's, and no other
    // spec writes this fleet's settings.
    const fleet = await throwawayFleet('fleet-webhook');
    // The Manage automations button stays disabled until the scope has a policy.
    await seed.policy('fleet-webhook', { fleetId: fleet.id, query: 'SELECT 1;', platform: 'linux' });
    // A webhook the modal doesn't manage, on before the modal saves.
    await setFleetWebhookSettings(request, fleet.id, { host_status_webhook: hostStatusWebhook });

    // Straight to the fleet's list by id: a menu of similarly named throwaway
    // fleets (another worker's, or batch runs') is where picking by label slips.
    await policiesList.goto({ fleetId: fleet.id });
    await expect(policiesList.teamDropdown.currentValue).toHaveText(fleet.name);

    await policiesList.openAutomations();
    await expect(policiesList.automationsModal.getByRole('heading', { name: 'Webhooks or tickets' })).toBeVisible();
    await policiesList.setPolicyAutomations(true);
    await policiesList.selectWebhookWorkflow();
    await policiesList.policyWebhookUrlInput.fill(webhookUrl);
    await policiesList.saveAutomations();
    await policiesList.toast.expectSuccess(toastCopy.policies.automationsUpdated);

    const settings = await getFleetWebhookSettings(request, fleet.id);
    const stored = settings.failing_policies_webhook as FailingPoliciesWebhook | undefined;
    expect(stored?.enable_failing_policies_webhook).toBe(true);
    expect(stored?.destination_url).toBe(webhookUrl);
    // The modal's save carried only the failing-policies webhook, and Fleet
    // replaces only the webhooks a save carries.
    expect(settings.host_status_webhook, "the save changed the fleet's host-status webhook").toEqual(
      hostStatusWebhook,
    );
    // Global config never sees this URL. (The global webhook itself may be on:
    // the serial describe above drives it from another worker.)
    const global = (await getAppConfig(request)).webhook_settings?.failing_policies_webhook ?? {};
    expect(global.destination_url).not.toBe(webhookUrl);

    // And the modal reopens on the fleet's webhook.
    await policiesList.openAutomations();
    await expect(policiesList.policyAutomationsToggle).toHaveAttribute('aria-checked', 'true');
    await expect(policiesList.policyWebhookUrlInput).toHaveValue(webhookUrl);
  });
});

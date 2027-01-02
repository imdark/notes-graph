/**
 * Running an agent or an automation from Cmd/Ctrl+K leaves the note's
 * selection as it was (PERSONAL-644, PERSONAL-727). Automations live on a
 * server, which this suite has none of, so its replies are stubbed.
 */
import { test } from '@notesgraph-test/kit/playwright';
import { openHomePage } from '@notesgraph-test/kit/utils/load-page';
import {
  clickNewPageButton,
  waitForEditorLoad,
} from '@notesgraph-test/kit/utils/page-logic';
import { expect, type Page } from '@playwright/test';

const AGENT = 'Selection keeper';
const AUTOMATION = 'Selection automaton';

async function createAgent(page: Page) {
  await page.evaluate(() => {
    history.pushState(
      null,
      '',
      location.pathname.replace(/^(\/workspace\/[^/]+).*/, '$1/agents')
    );
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await page.getByText('Create your first agent').click();
  await page.getByTestId('new-agent').click();
  await page.getByText('Shared with the workspace').click();
  await page.getByTestId('agent-editor-name').fill(AGENT);
  await page.getByTestId('agent-editor-instructions').fill('Say hello.');
  await page.getByTestId('agent-editor-save').click();
  await expect(page.getByTestId('agent-row')).toContainText(AGENT);
  await expect(page.getByTestId('agent-editor-save')).toBeHidden();
  // The settings ignore Escape until the editor above them has closed.
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('settings-sidebar')).toBeHidden({
      timeout: 1000,
    });
  }).toPass();
}

/** The editor's own selection, and the text the browser has highlighted. */
const readSelection = (page: Page) =>
  page.evaluate(() => {
    const host = document.querySelector('editor-host') as any;
    return {
      editor: host.std.selection.value.map((s: any) => s.toJSON()),
      highlighted: document.getSelection()?.toString() ?? '',
    };
  });

async function runAgentFromPalette(page: Page) {
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByTestId('cmdk-quick-search');
  await expect(palette).toBeVisible();
  await page.keyboard.type(AGENT);
  await page
    .locator('[cmdk-item]')
    .filter({ hasText: `Run agent: ${AGENT}` })
    .first()
    .click();
  await expect(palette).toBeHidden();
  // The run opened the side panel; a selection lost late is lost by then.
  await expect(page.getByTestId('sidebar-tab-content-agents')).toBeVisible();
  await page.waitForTimeout(500);
}

/** Answers the automations API with one automation, and records its runs. */
async function stubAutomation(page: Page) {
  await page.waitForFunction(
    () =>
      (document.querySelector('notesgraph-agent-assign-widget') as any)
        ?._framework
  );
  await page.evaluate(async name => {
    const framework = (
      document.querySelector('notesgraph-agent-assign-widget') as any
    )._framework;
    const identifierName = [...framework.collection.components.values()]
      .flatMap((services: any) => [...services.keys()])
      .find((key: string) => /^AutomationsService(?![a-z])/i.test(key));
    const service = framework.get({ identifierName, variant: 'default' });
    const automation = {
      id: 'keeper',
      name,
      enabled: true,
      triggers: [{ type: 'manual' }],
      deployments: [{ target: 'cloud', versionId: 'v1', deployedAt: 0 }],
    };
    const runs: unknown[] = ((window as any).automationRuns = []);
    service.fetchService = () => ({
      fetchRaw: async (path: string, init: RequestInit) => {
        if (!path.endsWith('/keeper/run')) {
          return Response.json({ automations: [automation] });
        }
        runs.push(JSON.parse(String(init.body)).input);
        return Response.json({ run: { id: 'run-1', status: 'queued' } });
      },
    });
    await service.revalidate();
  }, AUTOMATION);
}

async function runAutomationFromPalette(page: Page) {
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByTestId('cmdk-quick-search');
  await expect(palette).toBeVisible();
  await page.keyboard.type(AUTOMATION);
  await page
    .locator('[cmdk-item]')
    .filter({ hasText: `Run automation: ${AUTOMATION}` })
    .first()
    .click();
  await expect(palette).toBeHidden();
  // The toast comes after the run started; a selection lost late is lost by
  // then.
  await expect(page.getByText(`Started ${AUTOMATION}`)).toBeVisible();
  await page.waitForTimeout(500);
}

const automationRuns = (page: Page) =>
  page.evaluate(() => (window as any).automationRuns);

test.beforeEach(async ({ page }) => {
  await openHomePage(page);
  await waitForEditorLoad(page);
  await createAgent(page);
  await clickNewPageButton(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Alpha');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Beta');
});

test('selected text stays selected', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+a');
  await expect
    .poll(async () => (await readSelection(page)).highlighted)
    .toBe('Beta');
  const before = await readSelection(page);

  await runAgentFromPalette(page);

  expect(await readSelection(page)).toEqual(before);
});

test('text selected across lines stays selected', async ({ page }) => {
  const lines = page.locator('notesgraph-paragraph rich-text');
  const first = (await lines.nth(0).boundingBox())!;
  const last = (await lines.nth(1).boundingBox())!;
  await page.mouse.move(first.x + 1, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(last.x + 100, last.y + last.height / 2, { steps: 10 });
  await page.mouse.up();
  // The editor records the drag a moment after the browser highlights it.
  await expect
    .poll(async () => {
      const { editor, highlighted } = await readSelection(page);
      return editor[0]?.to ? highlighted : '';
    })
    .toMatch(/^Alpha\s+Beta/);
  const before = await readSelection(page);

  await runAgentFromPalette(page);

  expect(await readSelection(page)).toEqual(before);
});

test('selected blocks stay selected', async ({ page }) => {
  for (let i = 0; i < 3; i++) await page.keyboard.press('ControlOrMeta+a');
  await expect
    .poll(async () => (await readSelection(page)).editor.length)
    .toBeGreaterThan(1);
  const before = await readSelection(page);

  await runAgentFromPalette(page);

  expect((await readSelection(page)).editor).toEqual(before.editor);
  // Keys still act on them.
  await page.keyboard.press('Backspace');
  await expect(page.locator('editor-host')).not.toContainText('Alpha');
});

test('closing the palette with Escape keeps the selection too', async ({
  page,
}) => {
  await page.keyboard.press('ControlOrMeta+a');
  await expect
    .poll(async () => (await readSelection(page)).highlighted)
    .toBe('Beta');
  const before = await readSelection(page);

  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByTestId('cmdk-quick-search');
  await expect(palette).toBeVisible();
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();

  await expect.poll(() => readSelection(page)).toEqual(before);
});

test('a note created from the palette gets the focus, not the old one', async ({
  page,
}) => {
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByTestId('cmdk-quick-search')).toBeVisible();
  await page.keyboard.type('Gamma');
  await page
    .locator('[cmdk-item]')
    .filter({ hasText: 'New "Gamma" page' })
    .first()
    .click();
  await expect(page.locator('doc-title')).toContainText('Gamma');
  await page.waitForTimeout(500);

  await page.keyboard.type('zzz');
  await expect(page.locator('editor-host')).not.toContainText('Beta');
  await page.goBack();
  await expect(page.locator('notesgraph-paragraph').nth(1)).toContainText(
    'Beta'
  );
  await expect(page.locator('editor-host')).not.toContainText('zzz');
});

test('the caret stays where it was, ready to type', async ({ page }) => {
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(200);

  await runAgentFromPalette(page);

  await page.keyboard.type('-');
  await expect(page.locator('notesgraph-paragraph').nth(1)).toContainText(
    'Be-ta'
  );
});

test('selected text stays selected after running an automation', async ({
  page,
}) => {
  await stubAutomation(page);
  await page.keyboard.press('ControlOrMeta+a');
  await expect
    .poll(async () => (await readSelection(page)).highlighted)
    .toBe('Beta');
  const before = await readSelection(page);

  await runAutomationFromPalette(page);

  expect(await readSelection(page)).toEqual(before);
  expect(await automationRuns(page)).toMatchObject([
    { source: 'palette', text: 'Beta' },
  ]);
  // Keys still act on it.
  await page.keyboard.type('Delta');
  await expect(page.locator('notesgraph-paragraph').nth(1)).toContainText(
    'Delta'
  );
  await expect(page.locator('editor-host')).not.toContainText('Beta');
});

test('selected blocks stay selected after running an automation', async ({
  page,
}) => {
  await stubAutomation(page);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ControlOrMeta+a');
  await expect
    .poll(async () => (await readSelection(page)).editor.length)
    .toBeGreaterThan(1);
  const before = await readSelection(page);

  await runAutomationFromPalette(page);

  expect((await readSelection(page)).editor).toEqual(before.editor);
  await page.keyboard.press('Backspace');
  await expect(page.locator('editor-host')).not.toContainText('Alpha');
});

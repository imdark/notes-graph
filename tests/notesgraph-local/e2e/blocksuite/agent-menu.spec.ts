/**
 * The "Assign to agent" menu a line's agent pill opens, with more agents than
 * fit on the screen (PERSONAL-685, 2026-12-31).
 */
import { test } from '@notesgraph-test/kit/playwright';
import {
  expectInside,
  FORTY_AGENTS,
  seedAgentsAndTasks,
  taskLine,
} from '@notesgraph-test/kit/utils/agents';
import { openHomePage } from '@notesgraph-test/kit/utils/load-page';
import {
  clickNewPageButton,
  waitForEditorLoad,
} from '@notesgraph-test/kit/utils/page-logic';
import { expect, type Page } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 700 } });

const TASKS = 14;

const menuOf = (page: Page) => page.locator('notesgraph-menu');
const bodyOf = (page: Page) => page.locator('.notesgraph-menu-body');
const searchOf = (page: Page) => page.getByPlaceholder('Search agents');
const agentsIn = (page: Page) =>
  menuOf(page)
    .locator('notesgraph-menu-button')
    .filter({ hasText: /Agent \d|Zebra/ });

async function openMenu(page: Page, task: number) {
  await taskLine(page, task).hover();
  await taskLine(page, task).getByTestId('agent-assign-button').click();
  await expect(menuOf(page)).toBeVisible();
  // It is placed a moment after it is added.
  await expect
    .poll(async () => (await menuOf(page).boundingBox())?.x)
    .toBeGreaterThan(0);
}

const expectRunFor = (page: Page, agent: string) =>
  expect(page.getByTestId('sidebar-tab-content-agents')).toContainText(agent);

/** A picked line gets a status chip before its text, and nothing after it. */
const expectUntouched = async (page: Page, task: number) => {
  const lines = page.locator('notesgraph-list');
  await expect(lines).toHaveCount(TASKS);
  await expect(lines.nth(task - 1).locator('.inline-editor')).toHaveText(
    new RegExp(`Task ${task}$`)
  );
};

const setup = async (page: Page, agents: string[]) => {
  await openHomePage(page);
  await waitForEditorLoad(page);
  await clickNewPageButton(page);
  await waitForEditorLoad(page);
  await seedAgentsAndTasks(page, { agents, tasks: TASKS });
};

test('a short list shows whole, at its own height', async ({ page }) => {
  await setup(page, FORTY_AGENTS.slice(0, 2));
  await openMenu(page, 2);
  const menu = await menuOf(page).boundingBox();
  await expectInside(page, menu);
  const last = await menuOf(page).getByText('Monitor…').boundingBox();
  await expectInside(page, last, menu);
  expect(menu!.y + menu!.height - last!.y - last!.height).toBeLessThan(40);
  const { scrolls } = await bodyOf(page).evaluate(body => ({
    scrolls: body.scrollHeight > body.clientHeight + 1,
  }));
  expect(scrolls).toBe(false);
});

test('a long list stays on the screen and scrolls to its end', async ({
  page,
}) => {
  await setup(page, FORTY_AGENTS);
  // The first, a middle and the lowest line on the screen.
  for (const task of [1, 6, 14]) {
    await openMenu(page, task);
    await expectInside(page, await menuOf(page).boundingBox());
    await page.keyboard.press('Escape');
    await expect(menuOf(page)).toBeHidden();
  }

  await openMenu(page, 6);
  const last = agentsIn(page).last();
  await expect(last).not.toBeInViewport();
  await agentsIn(page).nth(2).hover();
  await page.mouse.wheel(0, 5000);
  await expect(last).toBeInViewport({ ratio: 1 });
  await expectInside(
    page,
    await menuOf(page).getByText('Monitor…').boundingBox(),
    await menuOf(page).boundingBox()
  );

  await last.click();
  await expect(menuOf(page)).toBeHidden();
  await expectRunFor(page, 'Zebra Scribe');
});

test('it scrolls in a window with room for a few rows', async ({ page }) => {
  await setup(page, FORTY_AGENTS);
  await page.setViewportSize({ width: 1280, height: 420 });
  await openMenu(page, 1);
  await expectInside(page, await menuOf(page).boundingBox());
  await agentsIn(page).first().hover();
  await page.mouse.wheel(0, 5000);
  await expect(menuOf(page).getByText('Monitor…')).toBeInViewport({ ratio: 1 });
});

test('the search narrows the list, and what is left can be picked', async ({
  page,
}) => {
  await setup(page, FORTY_AGENTS);
  await openMenu(page, 14);
  await expect(searchOf(page)).toBeVisible();
  const before = await searchOf(page).boundingBox();

  await searchOf(page).click();
  await page.keyboard.type('agent 37');
  await expect(agentsIn(page)).toHaveText(['Agent 37']);
  await searchOf(page).fill('zebra');
  await expect(agentsIn(page)).toHaveText(['Zebra Scribe']);
  // The box stays under the hands of whoever is typing in it.
  expect(await searchOf(page).boundingBox()).toEqual(before);

  await agentsIn(page).click();
  await expect(menuOf(page)).toBeHidden();
  await expectRunFor(page, 'Zebra Scribe');
  await expectUntouched(page, 14);
});

test('a search with no match lists nobody, and clearing it lists all', async ({
  page,
}) => {
  await setup(page, FORTY_AGENTS);
  await openMenu(page, 3);
  await expect(agentsIn(page)).toHaveText(FORTY_AGENTS);
  await page.keyboard.type('nobody');
  await expect(agentsIn(page)).toHaveCount(0);
  await expect(menuOf(page)).toContainText('No Results');
  await page.keyboard.press('Enter');
  await expect(menuOf(page)).toBeVisible();
  for (let i = 0; i < 'nobody'.length; i++) {
    await page.keyboard.press('Backspace');
  }
  await expect(agentsIn(page)).toHaveText(FORTY_AGENTS);

  await page.keyboard.type('agent 12');
  await expect(agentsIn(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(menuOf(page)).toBeHidden();
  await openMenu(page, 3);
  await expect(searchOf(page)).toHaveValue('');
  await expect(agentsIn(page)).toHaveText(FORTY_AGENTS);
});

test('the keyboard searches, moves and picks', async ({ page }) => {
  await setup(page, FORTY_AGENTS);
  await taskLine(page, 4).locator('rich-text').click();
  await openMenu(page, 4);
  const picked = menuOf(page).locator('.notesgraph-menu-button.focused');

  // No click in the menu: it takes the keys as it opens.
  for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowDown');
  await expect(picked).toHaveCount(1);
  await expectInside(
    page,
    await picked.boundingBox(),
    await bodyOf(page).boundingBox()
  );

  await page.keyboard.type('agent 2');
  await expect(agentsIn(page)).toHaveCount(10);
  await expect(picked).toHaveText('Agent 20');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
  await expect(picked).toHaveText('Agent 25');
  await page.keyboard.press('Enter');
  await expect(menuOf(page)).toBeHidden();
  await expectRunFor(page, 'Agent 25');
  // None of it went into the note.
  await expectUntouched(page, 4);
});

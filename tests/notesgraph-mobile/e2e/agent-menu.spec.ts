/**
 * The "Assign to agent" sheet on a phone, with more agents than fit on the
 * screen (PERSONAL-685, 2026-12-31).
 */
import { test } from '@notesgraph-test/kit/mobile';
import {
  expectInside,
  FORTY_AGENTS,
  seedAgentsAndTasks,
  taskLine,
} from '@notesgraph-test/kit/utils/agents';
import { expect } from '@playwright/test';

import { openTab } from './utils';

test('the sheet scrolls to the last agent, and searches', async ({ page }) => {
  await openTab(page, 'New Page');
  await page.waitForURL(/fromTab/);
  await expect(page.locator('notesgraph-paragraph').first()).toBeVisible();
  await seedAgentsAndTasks(page, { agents: FORTY_AGENTS, tasks: 3 });

  await taskLine(page, 2).locator('rich-text').click();
  await taskLine(page, 2).getByTestId('agent-assign-button').click();
  const sheet = page.locator('mobile-menu');
  const body = sheet.locator('.mobile-menu-body');
  const search = sheet.getByPlaceholder('Search agents');
  const agents = sheet
    .locator('mobile-menu-button')
    .filter({ hasText: /Agent \d|Zebra/ });
  await expect(agents).toHaveText(FORTY_AGENTS);
  await expectInside(page, await sheet.boundingBox());
  // Focused, it would open the keyboard over the agents.
  await expect(search).not.toBeFocused();

  await expect(agents.last()).not.toBeInViewport();
  await expect(body).toHaveCSS('overflow-y', 'auto');
  await body.evaluate(el => el.scrollTo(0, el.scrollHeight));
  await expect(agents.last()).toBeInViewport({ ratio: 1 });
  await expect(search).toBeInViewport({ ratio: 1 });

  await search.click();
  await page.keyboard.type('nobody');
  await expect(agents).toHaveCount(0);
  await expect(sheet).toContainText('No Results');
  await search.fill('agent 37');
  await expect(agents).toHaveText(['Agent 37']);
  await expectInside(page, await agents.boundingBox());
  await agents.click();
  await expect(sheet).toBeHidden();
  await expect(page.locator('notesgraph-list')).toHaveCount(3);
});

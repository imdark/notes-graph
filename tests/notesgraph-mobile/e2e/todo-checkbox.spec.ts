import { test } from '@notesgraph-test/kit/mobile';
import { expect, type Locator, type Page } from '@playwright/test';

import { openTab } from './utils';

const listItem = (page: Page, text: string) =>
  page.locator('notesgraph-list').filter({ hasText: text });

const checkbox = (item: Locator) =>
  item.locator('.notesgraph-list-block__todo-prefix');

// A real touch. locator.tap() first asks what is under the point, and that alone
// brings up the line's assign button, which it then reports as in the way.
async function touch(page: Page, target: Locator) {
  const box = await target.boundingBox();
  if (!box) throw new Error('nothing to tap');
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

const checkedMark = (item: Locator) =>
  item.locator('.notesgraph-list--checked');

// What brings up the phone's keyboard, and what shows the user is editing.
const editingState = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement;
    return {
      focused: active instanceof HTMLElement && active.isContentEditable,
      caret: (document.getSelection()?.rangeCount ?? 0) > 0,
      toolbar: !!document.querySelector('notesgraph-keyboard-toolbar'),
    };
  });

const caretBlockText = (page: Page) =>
  page.evaluate(() => {
    const node = document.getSelection()?.anchorNode;
    const el = node instanceof Element ? node : node?.parentElement;
    return el?.closest('[data-block-id]')?.textContent?.trim() ?? null;
  });

const NOT_EDITING = { focused: false, caret: false, toolbar: false };

async function createNote(page: Page, lines: string[]) {
  await openTab(page, 'New Page');
  await page.waitForURL(/fromTab/);
  // A new note opens with its title focused. Give it one: a note with an empty
  // title takes focus every time it opens.
  await expect.poll(async () => (await editingState(page)).focused).toBe(true);
  await page.keyboard.type('Groceries');
  for (const line of lines) {
    await page.keyboard.press('Enter');
    await page.keyboard.type(line);
  }
  await expect(page.locator('notesgraph-list')).toHaveCount(lines.length);
}

// Open the note afresh, so nothing in it is focused yet.
async function reopenNote(page: Page, text: string) {
  // The last keystrokes are saved a moment after they are typed.
  await page.waitForTimeout(1000);
  await page.reload();
  await expect(listItem(page, text)).toBeVisible({ timeout: 20_000 });
  expect(await editingState(page)).toEqual(NOT_EDITING);
}

test('tapping a to-do checkbox ticks it without starting to edit', async ({
  page,
}) => {
  await createNote(page, ['[] Buy milk', 'Walk dog']);
  await reopenNote(page, 'Buy milk');
  const item = listItem(page, 'Buy milk');

  await touch(page, checkbox(item));
  await expect(checkedMark(item)).toHaveCount(1);
  // Focus and the toolbar land shortly after the tap, so give them time to.
  await page.waitForTimeout(500);
  expect(await editingState(page)).toEqual(NOT_EDITING);

  await touch(page, checkbox(item));
  await expect(checkedMark(item)).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(await editingState(page)).toEqual(NOT_EDITING);

  // The text still starts editing.
  await item.locator('rich-text').tap();
  await expect
    .poll(() => editingState(page))
    .toEqual({ focused: true, caret: true, toolbar: true });
});

test('tapping a to-do checkbox while editing leaves the caret where it is', async ({
  page,
}) => {
  await createNote(page, ['[] Buy milk', 'Walk dog']);
  await listItem(page, 'Walk dog').locator('rich-text').tap();
  await expect.poll(() => caretBlockText(page)).toBe('Walk dog');

  const item = listItem(page, 'Buy milk');
  await touch(page, checkbox(item));
  await expect(checkedMark(item)).toHaveCount(1);
  await page.waitForTimeout(500);
  expect(await caretBlockText(page)).toBe('Walk dog');
  expect((await editingState(page)).focused).toBe(true);

  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect(listItem(page, 'Walk dog!')).toHaveCount(1);
});

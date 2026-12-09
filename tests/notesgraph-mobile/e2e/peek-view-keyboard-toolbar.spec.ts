import { test } from '@notesgraph-test/kit/mobile';
import { expect, type Page } from '@playwright/test';

import { openTab } from './utils';

// The element a tap at the centre of the toolbar's first button would hit,
// so a toolbar that is in the DOM but painted under the peek view's overlay
// counts as hidden.
async function toolbarButtonIsOnTop(page: Page) {
  return page.evaluate(() => {
    const button = document.querySelector(
      'notesgraph-keyboard-toolbar icon-button'
    );
    if (!button) return false;
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2
    );
    return !!hit?.closest('notesgraph-keyboard-toolbar');
  });
}

test('keyboard toolbar shows and works when editing in the peek view', async ({
  page,
}) => {
  // "How to use folder and Tags" has "Getting Started" as its parent; the
  // parent chip in the banner opens it in the peek view.
  await openTab(page, 'all');
  await page
    .getByTestId('doc-list-item')
    .filter({ hasText: 'How to use folder and Tags' })
    .first()
    .click();
  const peekParent = page.getByTestId('peek-parent').first();
  await expect(peekParent).toBeVisible();
  await peekParent.tap();

  const peek = page.getByTestId('peek-view-modal');
  await expect(peek).toBeVisible();
  await peek.getByText('Welcome to NotesGraph!').tap();

  await expect(page.locator('notesgraph-keyboard-toolbar')).toBeAttached();
  await expect.poll(() => toolbarButtonIsOnTop(page)).toBe(true);

  // The first button opens the block panel. Tapping it must not count as a
  // tap outside the peek view's dialog, which would close the peek view.
  const panelItems = page.locator(
    'notesgraph-keyboard-tool-panel .keyboard-tool-panel-item'
  );
  await expect(panelItems).toHaveCount(0);
  await page.locator('notesgraph-keyboard-toolbar icon-button').first().tap();
  await expect(panelItems.first()).toBeVisible();
  // The peek view closes with a fade, so give a dismissal time to land.
  await page.waitForTimeout(1000);
  await expect(peek).toBeVisible();

  // A tap on the overlay above the peek view still closes it.
  await page.touchscreen.tap(200, 20);
  await expect(peek).toBeHidden();
});

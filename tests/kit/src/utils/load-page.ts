import process from 'node:process';

import type { Page } from '@playwright/test';

// PLAYWRIGHT_CORE_URL points a suite at another dev server, such as the one
// `scripts/verify-app.sh e2e` runs it against.
export let coreUrl = process.env.PLAYWRIGHT_CORE_URL || 'http://localhost:8080';

export function setCoreUrl(url: string) {
  coreUrl = url;
}

export async function openHomePage(page: Page) {
  await page.goto(coreUrl);
}

export async function open404Page(page: Page) {
  await page.goto(`${coreUrl}/404`);
}

export async function confirmCreateJournal(page: Page) {
  const confirmButton = page.getByTestId('confirm-create-journal-button');
  await confirmButton.click();
}

export async function openJournalsPage(page: Page) {
  const { expect } = await import('@playwright/test');
  await page.getByTestId('slider-bar-journals-button').click();
  await confirmCreateJournal(page);
  await expect(
    page.locator('.doc-title-container:has-text("Today")')
  ).toBeVisible();
}

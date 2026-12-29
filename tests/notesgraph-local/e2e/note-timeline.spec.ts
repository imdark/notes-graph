// Banked from a verify-notes-graph drive (PERSONAL-611, 2026-12-28): the
// Timeline tab of a person's note. The notes are filled through the editor's
// store, as an agent's edit would; the live edit is typed.
import { test } from '@notesgraph-test/kit/playwright';
import {
  confirmCreateJournal,
  openHomePage,
} from '@notesgraph-test/kit/utils/load-page';
import {
  clickNewPageButton,
  waitForEditorLoad,
} from '@notesgraph-test/kit/utils/page-logic';
import { openRightSideBar } from '@notesgraph-test/kit/utils/sidebar';
import { expect, type Page } from '@playwright/test';

/** A line: text, with `@` where it links to the person; lines under it. */
type Line = { text: string; under?: Line[] };

const docId = (page: Page) => new URL(page.url()).pathname.split('/').pop()!;

async function addLines(page: Page, lines: Line[], person = '') {
  await page.evaluate(
    ({ lines, person }) => {
      const { store } = document.querySelector('editor-host') as any;
      const note = store.getBlocksByFlavour('notesgraph:note')[0].model;
      const Text = store.root.props.title.constructor;
      const add = (line: any, parent: any) => {
        const delta = line.text
          .split(/(@)/)
          .filter(Boolean)
          .map((part: string) =>
            part === '@'
              ? {
                  insert: ' ',
                  attributes: {
                    reference: { type: 'LinkedPage', pageId: person },
                  },
                }
              : { insert: part }
          );
        const id = store.addBlock(
          'notesgraph:list',
          { type: 'bulleted', text: new Text(delta) },
          parent
        );
        for (const child of line.under ?? []) {
          add(child, store.getBlock(id).model);
        }
      };
      for (const line of lines) add(line, note);
    },
    { lines, person }
  );
}

async function newNote(page: Page, title: string) {
  await clickNewPageButton(page, title);
  await waitForEditorLoad(page);
  return docId(page);
}

const entries = (page: Page) => page.getByTestId('note-timeline-entry');

const openNote = async (page: Page, id: string) => {
  await page.goto(page.url().replace(/[^/]+$/, id));
  await waitForEditorLoad(page);
};

test('a person’s dated facts, earlier values and mentions, oldest first', async ({
  page,
}) => {
  await openHomePage(page);
  await waitForEditorLoad(page);
  const cosmo = await newNote(page, 'Cosmo');
  await addLines(page, [
    {
      text: 'Cosmo is 7 (as of 2025-10-02, said, seen 2 times)',
      under: [{ text: 'earlier: Cosmo is 6 (as of 2024-09-01)' }],
    },
    { text: 'Likes trains' },
    { text: 'Started school (as of 2025-01-15)' },
  ]);

  await newNote(page, 'Family');
  await addLines(
    page,
    [
      {
        text: '@ lives in Oslo (as of 2025-03-03)',
        under: [{ text: 'earlier: lives in Rome (as of 2023-02-02)' }],
      },
      { text: 'Zoo trip with @ went well' },
      { text: 'Nothing about anyone' },
    ],
    cosmo
  );
  // A note that only files others says nothing about the person.
  await newNote(page, 'Index of people');
  await addLines(page, [{ text: '@' }], cosmo);

  await page.getByTestId('slider-bar-journals-button').click();
  await confirmCreateJournal(page);
  await waitForEditorLoad(page);
  await addLines(page, [{ text: 'Called @ after dinner' }], cosmo);
  await openRightSideBar(page);
  await expect(page.getByTestId('sidebar-tab-outline')).toBeVisible();
  await expect(page.getByTestId('sidebar-tab-timeline')).toHaveCount(0);

  await openNote(page, cosmo);
  await page.getByTestId('sidebar-tab-timeline').click();
  await expect(entries(page)).toHaveCount(7);
  await expect(entries(page)).toContainText([
    /lives in Rome.*Earlier value.*Now: Cosmo lives in Oslo.*In Family/s,
    /Cosmo is 6.*Earlier value.*Now: Cosmo is 7/s,
    'Started school',
    /Cosmo lives in Oslo.*In Family/s,
    /Cosmo is 7.*Stated 2 times/s,
    /Zoo trip with Cosmo went well|Called Cosmo after dinner/,
    /Zoo trip with Cosmo went well|Called Cosmo after dinner/,
  ]);
  const timeline = page.getByTestId('note-timeline');
  await expect(
    timeline.getByText('Called Cosmo after dinner', { exact: true })
  ).toBeVisible();
  await expect(timeline).not.toContainText('Likes trains');
  await expect(timeline).not.toContainText('Index of people');
  await expect(timeline).not.toContainText('Nothing about anyone');

  // One more tab leaves the panel's close button on screen.
  const close = await page.getByTestId('right-sidebar-close').boundingBox();
  expect(close!.x + close!.width).toBeLessThanOrEqual(
    page.viewportSize()!.width
  );

  // A click goes to the line, in the note it is in.
  await entries(page).filter({ hasText: 'Zoo trip' }).click();
  await expect(page.locator('doc-title')).toContainText('Family');
  expect(page.url()).toContain('blockIds=');
});

test('a fact typed in the note joins its timeline; an empty one says how', async ({
  page,
}) => {
  await openHomePage(page);
  await waitForEditorLoad(page);
  await newNote(page, 'Flora');
  await openRightSideBar(page);
  await page.getByTestId('sidebar-tab-timeline').click();
  await expect(page.getByTestId('note-timeline-empty')).toContainText(
    'No dated facts or mentions yet.'
  );

  await page.locator('notesgraph-note .inline-editor').first().click();
  await page.keyboard.type('Flora moved to Lima (as of 2025-05-05)', {
    delay: 15,
  });
  await expect(entries(page)).toHaveCount(1);
  await expect(entries(page)).toContainText('Flora moved to Lima');
  await expect(page.getByTestId('note-timeline-empty')).toHaveCount(0);
});

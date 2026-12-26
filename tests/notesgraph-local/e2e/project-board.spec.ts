// Banked from a verify-notes-graph drive (PERSONAL-586, 2026-12-24): each
// project's board and Gantt chart, filled from the to-dos under its heading in
// the journal. The to-dos are added through the editor's store, as typing a
// dozen of them with their dates is slow; the live edit is typed.
import { test } from '@notesgraph-test/kit/playwright';
import {
  confirmCreateJournal,
  openHomePage,
} from '@notesgraph-test/kit/utils/load-page';
import { waitForEditorLoad } from '@notesgraph-test/kit/utils/page-logic';
import { expect, type Locator, type Page } from '@playwright/test';

type Task = { text: string; checked?: boolean };

const day = (offset: number) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

async function addProject(page: Page, name: string) {
  await page.getByTestId('navigation-panel-bar-add-project-button').click();
  await page.getByTestId('rename-modal-input').fill(name);
  await page.keyboard.press('Enter');
  await expect(projectNode(page, name)).toBeVisible();
}

/** The project in the sidebar's Projects section; Notes lists it as well. */
const projectNode = (page: Page, name: string) =>
  page
    .getByTestId('navigation-panel-projects')
    .locator('[data-testid^="navigation-panel-project-"]')
    .filter({ has: page.getByText(name, { exact: true }) });

const boardRow = (page: Page, name: string) =>
  projectNode(page, name).locator('[data-testid^="project-board-"]');

async function openJournal(page: Page) {
  await page.getByTestId('slider-bar-journals-button').click();
}

/** Adds to-dos under the project's heading in the note that is open. */
async function addTasks(page: Page, project: string, tasks: Task[]) {
  await page.evaluate(
    ({ project, tasks }) => {
      const { store } = document.querySelector('editor-host') as any;
      const heading = store
        .getBlocksByFlavour('notesgraph:paragraph')
        .map((block: any) => block.model)
        .find((model: any) => model.text.toString().trim() === project);
      const Text = heading.text.constructor;
      for (const { text, checked = false } of tasks) {
        store.addBlock(
          'notesgraph:list',
          { type: 'todo', checked, text: new Text(text) },
          heading
        );
      }
    },
    { project, tasks }
  );
}

async function openBoard(page: Page, project: string) {
  const row = boardRow(page, project);
  if (!(await row.isVisible())) {
    await projectNode(page, project)
      .getByText(project, { exact: true })
      .click();
  }
  await row.click();
  await expect(page.locator('doc-title')).toContainText(`${project} board`);
}

const openTab = (page: Page, name: string) =>
  page
    .locator('notesgraph-database')
    .getByText(name, { exact: true })
    .first()
    .click();

const lane = (page: Page, name: string) =>
  page.locator('notesgraph-data-view-kanban-group').filter({
    has: page.locator('.group-header').getByText(name, { exact: true }),
  });

const cards = (page: Page, laneName: string) =>
  lane(page, laneName).locator('notesgraph-data-view-kanban-card');

const bar = (page: Page, title: string) =>
  page.locator('.gantt-bar').filter({ hasText: title });

async function box(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  const rect = await locator.boundingBox();
  if (!rect) throw new Error('not on screen');
  return rect;
}

async function drag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number }
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 8 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

/** A to-do in the open note, with its status and date chips, as JSON. */
const taskSource = (page: Page, title: string) =>
  page.evaluate(
    title =>
      JSON.stringify(
        (document.querySelector('editor-host') as any).store
          .getBlocksByFlavour('notesgraph:list')
          .map((block: any) => block.model.text)
          .find((text: any) => text.toString().includes(title))
          ?.toDelta()
      ) ?? '',
    title
  );

const stampIn = (source: string, keyword: string) =>
  source.split(keyword)[1]?.match(/\d{4}-\d{2}-\d{2}/)?.[0];

test.beforeEach(async ({ page }) => {
  await openHomePage(page);
  await waitForEditorLoad(page);
  await addProject(page, 'Rocket');
  await addProject(page, 'Garden');
  await openJournal(page);
  await confirmCreateJournal(page);
  await expect(page.locator('editor-host')).toContainText('Garden');
  await addTasks(page, 'Rocket', [
    { text: 'plan the launch' },
    {
      text: `pick a supplier STARTED: [${day(-6)}] CLOSED: [${day(-3)}]`,
      checked: true,
    },
    { text: `BLOCKED sign the lease STARTED: [${day(-4)}]` },
    {
      text: `static fire test SCHEDULED: <${day(1)}> DEADLINE: <${day(4)}>`,
    },
  ]);
  await addTasks(page, 'Garden', [{ text: 'secure the hose' }]);
});

test('each project has a board of its own tasks, by status', async ({
  page,
}) => {
  await openBoard(page, 'Rocket');
  await expect(cards(page, 'Todo')).toHaveCount(2);
  await expect(cards(page, 'Todo')).toContainText([
    'plan the launch',
    'static fire test',
  ]);
  await expect(cards(page, 'In Progress')).toHaveCount(0);
  await expect(cards(page, 'Blocked')).toContainText(['sign the lease']);
  await expect(cards(page, 'Done')).toContainText(['pick a supplier']);

  await openBoard(page, 'Garden');
  await expect(page.locator('notesgraph-data-view-kanban-card')).toContainText([
    'secure the hose',
  ]);
  await expect(page.locator('notesgraph-data-view-kanban-card')).toHaveCount(1);
});

test('the Gantt chart has a bar per task, as long as its dates', async ({
  page,
}) => {
  await openBoard(page, 'Rocket');
  await openTab(page, 'Gantt chart');
  await expect(page.locator('.gantt-bar')).toHaveCount(4);

  // Scheduled for four days. A one-day bar is drawn wider than a day.
  const oneDay = (await box(bar(page, 'static fire test'))).width / 4;
  const days = async (title: string) =>
    Math.round((await box(bar(page, title))).width / oneDay);
  expect(await days('pick a supplier')).toBe(4);
  // Under way with no deadline: from its start until today.
  expect(await days('sign the lease')).toBe(5);
  expect(await days('plan the launch')).toBe(1);
});

test('a card moved to another lane changes the to-do in the journal', async ({
  page,
}) => {
  await openBoard(page, 'Rocket');
  await expect(cards(page, 'Todo')).toHaveCount(2);
  const card = await box(
    cards(page, 'Todo').filter({ hasText: 'plan the launch' })
  );
  const target = await box(lane(page, 'In Progress'));
  await drag(
    page,
    { x: card.x + card.width / 2, y: card.y + 12 },
    { x: target.x + target.width / 2, y: target.y + 60 }
  );
  await expect(cards(page, 'In Progress')).toContainText(['plan the launch']);
  await expect(cards(page, 'Todo')).toHaveCount(1);
  // The lane for tasks with no status stays hidden after a move.
  await expect(page.locator('notesgraph-data-view-kanban-group')).toHaveCount(
    4
  );

  await openJournal(page);
  await expect(page.locator('editor-host')).toContainText('secure the hose');
  const source = await taskSource(page, 'plan the launch');
  expect(source).toContain('[-]');
  expect(stampIn(source, 'STARTED')).toBe(day(0));
});

test('a bar moved on the Gantt chart plans the to-do', async ({ page }) => {
  await openBoard(page, 'Rocket');
  await openTab(page, 'Gantt chart');
  const from = await box(bar(page, 'static fire test'));
  const oneDay = from.width / 4;
  const start = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  await drag(page, start, { x: start.x + 2 * oneDay, y: start.y });
  await expect
    .poll(async () => Math.round((await box(bar(page, 'static fire test'))).x))
    .toBeGreaterThan(Math.round(from.x + oneDay));

  await openJournal(page);
  await expect(page.locator('editor-host')).toContainText('secure the hose');
  const source = await taskSource(page, 'static fire test');
  expect(stampIn(source, 'SCHEDULED')).toBe(day(3));
  expect(stampIn(source, 'DEADLINE')).toBe(day(6));
});

test('a to-do typed in the journal joins the board; an empty one says how', async ({
  page,
}) => {
  await addProject(page, 'Boat');
  await openBoard(page, 'Boat');
  await expect(page.getByTestId('project-board-hint')).toContainText(
    'No tasks yet'
  );

  await openJournal(page);
  await page
    .locator('notesgraph-list')
    .filter({ hasText: 'secure the hose' })
    .locator('.inline-editor')
    .first()
    .click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('prune the lemon tree', { delay: 20 });

  await openBoard(page, 'Garden');
  await expect(cards(page, 'Todo')).toContainText([
    'secure the hose',
    'prune the lemon tree',
  ]);
  await expect(page.getByTestId('project-board-hint')).toHaveCount(0);
});

test('the board follows its project’s name, and goes when it is deleted', async ({
  page,
}) => {
  await openBoard(page, 'Garden');
  await expect(cards(page, 'Todo')).toHaveCount(1);
  // Under its project, so not in Inbox as well.
  await expect(
    page.getByTestId('navigation-panel-notes-inbox')
  ).not.toContainText('Garden board');

  const menu = async (project: string) => {
    const row = projectNode(page, project).getByText(project, { exact: true });
    await row.click({ button: 'right' });
  };
  await menu('Garden');
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  // Renamed while the menu is still closing, the page stops taking clicks (as
  // it did before boards); nobody types that fast.
  await page.waitForTimeout(1000);
  await page.getByTestId('rename-modal-input').fill('Yard');
  await page.keyboard.press('Enter');
  await expect(page.locator('doc-title')).toContainText('Yard board');

  await menu('Yard');
  await page.getByTestId('project-delete-button').click();
  await expect(projectNode(page, 'Yard')).toHaveCount(0);
  await page.getByTestId('trash-page').click();
  await expect(page.getByText('Yard board').first()).toBeVisible();
});

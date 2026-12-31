import { expect, type Page } from '@playwright/test';

/**
 * Fill the open note with to-do lines and the workspace with agents that work
 * on a block. Through the page's own services: making 40 agents in the agent
 * editor takes minutes.
 */
export async function seedAgentsAndTasks(
  page: Page,
  { agents, tasks }: { agents: string[]; tasks: number }
) {
  await page.evaluate(
    async ({ agents, tasks }) => {
      const host = document.querySelector('editor-host') as any;
      const { store } = host.std;
      const note = store.root.children.find(
        (child: any) => child.flavour === 'notesgraph:note'
      );
      const Text = note.children[0].text.constructor;
      for (let i = 1; i <= tasks; i++) {
        store.addBlock(
          'notesgraph:list',
          { type: 'todo', text: new Text(`Task ${i}`) },
          note
        );
      }
      const find = async <T>(read: () => T) => {
        for (;;) {
          const found = read();
          if (found) return found;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
      };
      const framework = await find(
        () =>
          (document.querySelector('notesgraph-agent-assign-widget') as any)
            ?._framework
      );
      const name = [...framework.collection.components.values()]
        .flatMap((services: any) => [...services.keys()])
        .find((key: string) => /^AgentsService(?![a-z])/i.test(key));
      const service = framework.get({
        identifierName: name,
        variant: 'default',
      });
      for (const name of agents) {
        service.create('workspace', {
          ...service.newDraft(),
          name,
          instructions: 'Say hello.',
        });
      }
    },
    { agents, tasks }
  );
}

export const taskLine = (page: Page, n: number) =>
  page
    .locator('notesgraph-list')
    .filter({ hasText: new RegExp(`^\\s*Task ${n}\\s*$`) });

/** Agent 01 to Agent 39, then one with a name of its own. */
export const FORTY_AGENTS = [
  ...Array.from(
    { length: 39 },
    (_, i) => `Agent ${String(i + 1).padStart(2, '0')}`
  ),
  'Zebra Scribe',
];

/** Fails unless every one of `inner` is wholly inside `outer`. */
export async function expectInside(
  page: Page,
  inner: { x: number; y: number; width: number; height: number } | null,
  outer?: { x: number; y: number; width: number; height: number } | null
) {
  const box = outer ?? { x: 0, y: 0, ...page.viewportSize()! };
  expect(inner).not.toBeNull();
  expect(inner!.x).toBeGreaterThanOrEqual(box.x - 1);
  expect(inner!.y).toBeGreaterThanOrEqual(box.y - 1);
  expect(inner!.x + inner!.width).toBeLessThanOrEqual(box.x + box.width + 1);
  expect(inner!.y + inner!.height).toBeLessThanOrEqual(box.y + box.height + 1);
}

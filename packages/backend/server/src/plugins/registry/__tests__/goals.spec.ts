import test from 'ava';

import { AgentMemoryService } from '../agent-memory';
import { goalId, goalsSection, goalText, isOpen } from '../goals';

test('a goal is named by its #id prop', t => {
  t.is(goalId(['project:atlas', 'id:Marathon']), 'marathon');
  t.is(goalId(['project:atlas']), null);
});

test('a goal line reads without its tags, props and status word', t => {
  t.is(
    goalText('TODO Run a half marathon by June #goal #id:marathon'),
    'Run a half marathon by June'
  );
});

test('only open goals are active', t => {
  t.true(isOpen('todo'));
  t.true(isOpen('in-progress'));
  t.false(isOpen('done'));
  t.false(isOpen(''));
});

test('the prompt section lists goals with their tag to use, or nothing', t => {
  t.is(goalsSection([]), '');
  const section = goalsSection([
    { docId: 'd', blockId: 'b1', text: 'Run a half marathon', id: 'marathon' },
    { docId: 'd', blockId: 'b2', text: 'Read 20 books', id: null },
  ]);
  t.true(section.includes('- Run a half marathon (#goal:marathon)\n'));
  t.true(section.includes('- Read 20 books\n'));
  t.true(section.includes('tag it with the goal'));
});

test('active goals come from the index: open, tagged, and readable', async t => {
  const node = (
    blockId: string,
    content: string,
    status: string,
    docId = 'd1',
    tags = ['goal']
  ) => ({
    fields: {
      docId: [docId],
      blockId: [blockId],
      content: [content],
      orgStatus: [status],
      tags,
      props: content.includes('#id:') ? ['id:marathon'] : [],
    },
  });
  const searched: any[] = [];
  const service = new AgentMemoryService(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {
      user: () => ({
        workspace: () => ({
          doc: (docId: string) => ({ can: async () => docId !== 'secret' }),
        }),
      }),
    } as any,
    {} as any,
    {
      search: async (input: any) => {
        searched.push(input);
        return {
          nodes: [
            node('g1', 'Run a half marathon #goal #id:marathon', 'todo'),
            node('g2', 'Learn Spanish #goal', 'done'),
            node('g3', 'Private goal #goal', 'todo', 'secret'),
            node('g4', 'Not a goal #goals', 'todo', 'd1', ['goals']),
          ],
        };
      },
    } as any
  );
  const goals = await service.activeGoals('ws', 'u1');
  t.deepEqual(goals, [
    { docId: 'd1', blockId: 'g1', text: 'Run a half marathon', id: 'marathon' },
  ]);
  t.is(searched[0].table, 'block');
});

test('without an index there are no goals, and no error', async t => {
  const service = new AgentMemoryService(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any
  );
  t.deepEqual(await service.activeGoals('ws', 'u1'), []);
});

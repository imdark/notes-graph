import test from 'ava';

import {
  cleanDescription,
  DESCRIBE_AGENT_MODEL,
  describeJobBody,
  MAX_DESCRIPTION_CHARS,
} from '../describe-run';
import { AutomationService } from '../service';

const AUTOMATION = {
  id: 'a-1',
  workspaceId: 'ws',
  createdBy: 'maker',
  name: 'Morning digest',
  description: null as string | null,
  runtime: 'node',
  triggers: [{ type: 'cron', expr: '0 7 * * *' }],
};

/** The service over a job service that records what it is asked to queue. */
function service(opts: { fails?: string } = {}) {
  const enqueued: {
    workspaceId: string;
    userId: string;
    device: string;
    body: Record<string, unknown>;
  }[] = [];
  const jobs = {
    enqueue: async (
      workspaceId: string,
      userId: string,
      device: string,
      body: Record<string, unknown>
    ) => {
      if (opts.fails) throw new Error(opts.fails);
      enqueued.push({ workspaceId, userId, device, body });
      return { id: 'job-describe' };
    },
  };
  return {
    automations: new AutomationService({} as any, jobs as any),
    enqueued,
  };
}

test('a description is stored as one capped paragraph, or not at all', t => {
  t.is(cleanDescription('  Sends\n\n the   digest. '), 'Sends the digest.');
  t.is(cleanDescription('   '), null);
  t.is(cleanDescription(undefined), null);
  t.is(cleanDescription('x'.repeat(2000))?.length, MAX_DESCRIPTION_CHARS);
});

test('the describing run is given the code and told where to save what it writes', t => {
  const body = describeJobBody(AUTOMATION, 'return input.text;');

  t.is(body.model, DESCRIBE_AGENT_MODEL);
  t.is(body.title, 'Describe "Morning digest"');
  t.regex(
    String(body.instructions),
    /set_automation_description \{automationId: "a-1"/
  );
  t.regex(String(body.instructions), /Do not run the automation/);
  t.regex(String(body.context), /Written in: node/);
  t.regex(String(body.context), /"expr":"0 7 \* \* \*"/);
  t.regex(String(body.context), /return input\.text;/);
});

test('code too long for the run is cut, and says so', t => {
  const body = describeJobBody(AUTOMATION, 'a'.repeat(50_000));

  t.true(String(body.context).length < 31_000);
  t.regex(String(body.context), /cut: 20000 more characters/);
});

test('an automation made without a description gets an agent run on the cloud runner, as its maker', async t => {
  const { automations, enqueued } = service();

  const jobId = await automations.describeWithAgent(
    AUTOMATION as any,
    'return 1;'
  );

  t.is(jobId, 'job-describe');
  t.is(enqueued.length, 1);
  t.like(enqueued[0], { workspaceId: 'ws', userId: 'maker', device: 'cloud' });
  t.is(enqueued[0].body.model, DESCRIBE_AGENT_MODEL);
});

test('no run for one that has a description, or no code yet', async t => {
  const { automations, enqueued } = service();

  t.is(
    await automations.describeWithAgent(
      { ...AUTOMATION, description: 'Sends the digest.' } as any,
      'return 1;'
    ),
    null
  );
  t.is(await automations.describeWithAgent(AUTOMATION as any, '  '), null);
  t.deepEqual(enqueued, []);
});

test('a workspace with nowhere to run it keeps the description empty, without failing', async t => {
  const { automations } = service({
    fails: "No device 'cloud' in this workspace",
  });

  t.is(
    await automations.describeWithAgent(AUTOMATION as any, 'return 1;'),
    null
  );
});

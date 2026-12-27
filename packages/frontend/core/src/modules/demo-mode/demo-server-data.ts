import type { Monitor, MonitorReading } from '../agents/services/monitors';
import type { PlanRun, PlanTemplate } from '../agents/services/plans';

/**
 * What the server would answer for plans and monitors, for the demo
 * workspace: it is local, so there is no server to ask. Made up, about the
 * same Atlas launch the seeded notes are about, and fixed so a recording
 * shows the same page every time.
 */

const MINUTE = 60;
const HOUR = 60 * MINUTE;

/** The plan the demo shows drawn: research, a draft, a check, a person's yes. */
export const DEMO_PLAN_TEMPLATE: PlanTemplate = {
  id: 'demo-plan-launch-post',
  name: 'Launch post',
  description:
    'Research what the beta found, draft the launch post, check it, then ask before it goes out.',
  steps: [
    { id: 'research', kind: 'agent', role: 'researcher', needs: [] },
    { id: 'draft', kind: 'agent', role: 'writer', needs: ['research'] },
    {
      id: 'check',
      kind: 'agent',
      role: 'reviewer',
      needs: ['draft'],
      sendsBack: ['draft'],
      maxRounds: 2,
    },
    {
      id: 'approve',
      kind: 'gate',
      role: null,
      needs: ['check'],
      question: 'Publish the launch post?',
      options: ['Publish', 'Send back'],
      redoes: ['draft'],
    },
  ],
};

type StepState = Pick<
  PlanRun['steps'][number],
  'status' | 'attempt' | 'output' | 'startedAt' | 'finishedAt'
> & { rounds?: number };

function steps(states: Record<string, StepState>): PlanRun['steps'] {
  return (DEMO_PLAN_TEMPLATE.steps ?? []).map(shape => ({
    ...shape,
    jobId: null,
    error: null,
    branch: null,
    ...states[shape.id],
  }));
}

/** One plan going now (its check sent the draft back once) and one done. */
export function demoPlanRuns(nowMs: number): PlanRun[] {
  const now = Math.floor(nowMs / 1000);
  const done = (start: number, end: number, output: string): StepState => ({
    status: 'done',
    attempt: 1,
    output,
    startedAt: now - start,
    finishedAt: now - end,
  });
  return [
    {
      id: 'demo-plan-run-launch-post',
      name: 'Launch post',
      status: 'running',
      error: null,
      goal: 'Write the Atlas launch post from what the beta found',
      deviceKey: 'cloud',
      docId: null,
      blockId: null,
      planDocId: null,
      createdBy: 'demo',
      createdAt: now - 26 * MINUTE,
      finishedAt: null,
      steps: steps({
        research: done(26 * MINUTE, 18 * MINUTE, 'Beta findings'),
        draft: {
          ...done(18 * MINUTE, 6 * MINUTE, 'Launch post draft'),
          attempt: 2,
        },
        check: {
          status: 'running',
          attempt: 2,
          output: null,
          rounds: 1,
          startedAt: now - 5 * MINUTE,
          finishedAt: null,
        },
        approve: {
          status: 'pending',
          attempt: 0,
          output: null,
          startedAt: null,
          finishedAt: null,
        },
      }),
    },
    {
      id: 'demo-plan-run-release-notes',
      name: 'Launch post',
      status: 'done',
      error: null,
      goal: 'Release notes for beta build 0.9',
      deviceKey: 'cloud',
      docId: null,
      blockId: null,
      planDocId: null,
      createdBy: 'demo',
      createdAt: now - 2 * 24 * HOUR,
      finishedAt: now - 2 * 24 * HOUR + 41 * MINUTE,
      steps: steps({
        research: done(48 * HOUR, 48 * HOUR - 9 * MINUTE, 'What changed'),
        draft: done(48 * HOUR - 9 * MINUTE, 48 * HOUR - 22 * MINUTE, 'Notes'),
        check: done(48 * HOUR - 22 * MINUTE, 48 * HOUR - 30 * MINUTE, 'OK'),
        approve: done(
          48 * HOUR - 30 * MINUTE,
          48 * HOUR - 41 * MINUTE,
          'Publish'
        ),
      }),
    },
  ];
}

interface DemoMonitor {
  id: string;
  name: string;
  docId: string;
  kind: Monitor['kind'];
  source: Monitor['source'];
  spec: Monitor['spec'];
  intervalMinutes: number;
  condition: Monitor['condition'];
  /** Readings, oldest first; the last is the current value. */
  values: string[];
}

const DEMO_MONITORS: DemoMonitor[] = [
  {
    id: 'demo-monitor-crash-free',
    name: 'Crash-free sessions',
    docId: 'demo-crash-reporting',
    kind: 'check',
    source: 'url',
    spec: {
      url: 'https://crash.example.com/api/atlas/crash-free',
      extract: { type: 'number' },
    },
    intervalMinutes: 60,
    condition: { type: 'below', value: 99 },
    values: ['98.4', '98.7', '98.6', '98.9', '99.0', '98.8', '99.1', '99.2'],
  },
  {
    id: 'demo-monitor-beta-signups',
    name: 'Beta sign-ups',
    docId: 'demo-beta-invites',
    kind: 'check',
    source: 'url',
    spec: {
      url: 'https://atlas.example.com/api/waitlist/count',
      extract: { type: 'number' },
    },
    intervalMinutes: 30,
    condition: { type: 'change' },
    values: ['212', '240', '263', '301', '338', '359', '402', '431'],
  },
  {
    id: 'demo-monitor-store-reviews',
    name: 'Store reviews digest',
    docId: 'demo-store-preview',
    kind: 'agent',
    source: null,
    spec: {
      instructions:
        'Read the new App Store reviews of the beta and sum up what people ask for.',
    },
    intervalMinutes: 24 * 60,
    condition: { type: 'always' },
    values: ['Three new reviews: offline maps praised, two ask for dark mode.'],
  },
];

/** The demo's monitors, last read a few minutes ago. */
export function demoMonitors(nowMs: number): Monitor[] {
  const now = Math.floor(nowMs / 1000);
  return DEMO_MONITORS.map(monitor => ({
    id: monitor.id,
    name: monitor.name,
    docId: monitor.docId,
    blockId: '',
    kind: monitor.kind,
    source: monitor.source,
    deviceKey: monitor.kind === 'agent' ? 'cloud' : null,
    spec: monitor.spec,
    intervalMinutes: monitor.intervalMinutes,
    condition: monitor.condition,
    alerts: { inApp: true, push: true },
    enabled: true,
    nextRunAt: now + monitor.intervalMinutes * MINUTE - 4 * MINUTE,
    lastRunAt: now - 4 * MINUTE,
    lastValue: monitor.values.at(-1) ?? null,
    lastError: null,
    pending: false,
  }));
}

/** A demo monitor's readings, one per interval up to its last. */
export function demoMonitorReadings(
  id: string,
  nowMs: number
): MonitorReading[] | null {
  const monitor = DEMO_MONITORS.find(m => m.id === id);
  if (!monitor) return null;
  const last = Math.floor(nowMs / 1000) - 4 * MINUTE;
  const { values } = monitor;
  return values.map((value, i) => ({
    value,
    error: null,
    changed: i === 0 || value !== values[i - 1],
    alerted: false,
    at: last - (values.length - 1 - i) * monitor.intervalMinutes * MINUTE,
  }));
}

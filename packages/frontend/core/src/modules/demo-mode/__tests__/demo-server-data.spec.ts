import { describe, expect, test } from 'vitest';

import { monitorTrend } from '../../agents/services/monitor-trend';
import {
  DEMO_PLAN_TEMPLATE,
  demoMonitorReadings,
  demoMonitors,
  demoPlanRuns,
} from '../demo-server-data';

const NOW = Date.UTC(2026, 11, 25, 12);

describe('demo server data', () => {
  test('one plan run is going and one is done, both with every step of the plan', () => {
    const runs = demoPlanRuns(NOW);
    expect(runs.map(run => run.status)).toEqual(['running', 'done']);
    for (const run of runs) {
      expect(run.steps.map(step => step.id)).toEqual(
        DEMO_PLAN_TEMPLATE.steps?.map(step => step.id)
      );
    }
    expect(runs[0].steps.map(step => step.status)).toEqual([
      'done',
      'done',
      'running',
      'pending',
    ]);
  });

  test('each monitor has readings ending at its current value', () => {
    for (const monitor of demoMonitors(NOW)) {
      const readings = demoMonitorReadings(monitor.id, NOW);
      expect(readings?.at(-1)?.value).toBe(monitor.lastValue);
      expect(readings?.at(-1)?.at).toBe(monitor.lastRunAt);
    }
    expect(demoMonitorReadings('not-a-demo-monitor', NOW)).toBeNull();
  });

  test('the number monitors draw a trend', () => {
    const trend = monitorTrend(
      demoMonitorReadings('demo-monitor-beta-signups', NOW) ?? []
    );
    expect(trend?.points).toHaveLength(8);
    expect(trend?.latest).toBe(431);
  });
});

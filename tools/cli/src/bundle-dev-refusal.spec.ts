import { afterEach, describe, expect, test, vi } from 'vitest';

import { BundleCommand } from './bundle';
import type { CliContext } from './context';

// clipanion's ESM build does not load under vitest; the command only needs
// its base class and option defaults here.
vi.mock('clipanion', () => ({
  Command: class {},
  Option: {
    Boolean: (_names: string, initial?: boolean) => initial ?? false,
    String: () => undefined,
    Array: () => undefined,
  },
}));

// Each app's own `dev` script is `notesgraph bundle --dev`, so
// `yarn workspace @notesgraph/web dev` reaches the bundler without going
// through `notesgraph dev`. The switch has to hold there too.
function bundleDev() {
  const command = new BundleCommand();
  command.context = {
    workspace: { getPackage: (name: string) => ({ name }) },
  } as unknown as CliContext;
  command.dev = true;
  Object.assign(command, { packageNameOrAlias: '@notesgraph/web' });
  return command.execute();
}

describe('notesgraph bundle --dev', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test('refuses when NOTESGRAPH_NO_DEV_SERVER is set', async () => {
    vi.stubEnv('NOTESGRAPH_NO_DEV_SERVER', '1');
    const dev = vi.spyOn(BundleCommand, 'dev').mockResolvedValue(undefined);
    expect(await bundleDev()).toBe(1);
    expect(dev).not.toHaveBeenCalled();
  });

  test('starts the dev server when it is not set', async () => {
    vi.stubEnv('NOTESGRAPH_NO_DEV_SERVER', '');
    const dev = vi.spyOn(BundleCommand, 'dev').mockResolvedValue(undefined);
    expect(await bundleDev()).toBe(0);
    expect(dev).toHaveBeenCalledOnce();
  });
});

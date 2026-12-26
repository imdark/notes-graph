import { registerPlugin } from '@capacitor/core';

import type { ReadAloudPlugin } from './definitions';

const ReadAloud = registerPlugin<ReadAloudPlugin>('ReadAloud');

export * from './definitions';
export { ReadAloud };

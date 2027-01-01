import { type Store, Text } from '@blocksuite/notesgraph/store';
import { TestWorkspace } from '@blocksuite/notesgraph/store/test';
import { getStoreManager } from '@notesgraph/core/blocksuite/manager/store';
import { LiveData } from '@notesgraph/infra';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { AutomationsService } from '../agents/services/automations';
import type { DocsService } from '../doc';
import { WhatsAppNotes, whatsAppNotesOf } from './services/whatsapp-notes';
import type { VirtualView, VirtualViewsStore } from './stores/virtual-views';
import {
  OldWhatsAppReaderError,
  readSync,
  type WhatsAppSyncChat,
  type WhatsAppSyncRequest,
} from './whatsapp';

vi.mock('./whatsapp', async original => ({
  ...(await original<object>()),
  readSync: vi.fn(),
}));

const extensions = getStoreManager().config.init().value.get('store');
const SAM = '15550001@s.whatsapp.net';
const CLUB = '222@g.us';
const PAGE = 2;

/** What WhatsApp on the Mac holds, by chat. Cursors count messages. */
let mac: Map<string, { texts: string[]; deleted: string[] }>;
let view: VirtualView | null;
let records: Map<
  string,
  { id: string; title: string; trashed: boolean; store: Store }
>;
let listReady: boolean;
let workspace: TestWorkspace;

const viewsStore = {
  getView: () => view && { ...view },
  listViews: () => (view ? [view] : []),
  updateView: (_id: string, patch: Partial<VirtualView>) => {
    if (view) view = { ...view, ...patch };
  },
} as unknown as VirtualViewsStore;

const recordOf = (id: string) => {
  const record = records.get(id);
  return (
    record && {
      id,
      title$: new LiveData(record.title),
      trash$: new LiveData(record.trashed),
    }
  );
};
const docs = {
  list: {
    get docs$() {
      return new LiveData([...records.keys()].map(recordOf));
    },
    // eslint-disable-next-line rxjs/finnish -- stubs DocsService.list.doc$
    doc$: (id: string) => new LiveData(recordOf(id)),
    get isReady$() {
      return new LiveData(listReady);
    },
  },
  createDoc: ({ title }: { title: string }) => {
    const id = `doc${records.size + 1}`;
    const store = workspace.createDoc(id).getStore({ extensions });
    store.load();
    const pageId = store.addBlock('notesgraph:page', { title: new Text('') });
    store.addBlock('notesgraph:note', {}, pageId);
    records.set(id, { id, title, trashed: false, store });
    return { id };
  },
  open: (id: string) => ({
    doc: {
      addPriorityLoad: () => () => {},
      waitForSyncReady: async () => {},
      blockSuiteDoc: records.get(id)!.store,
    },
    release: () => {},
  }),
} as unknown as DocsService;

const automations = {
  templates: vi.fn(async () => [{ id: 'whatsapp-chats', code: 'new code' }]),
  saveCode: vi.fn(async () => {}),
  deploy: vi.fn(async () => {}),
};
const saved = vi.fn(async (_docId: string, _signal: AbortSignal) => {});
const newPage = () =>
  new WhatsAppNotes(
    viewsStore,
    automations as unknown as AutomationsService,
    docs,
    saved
  );

const answer = async (
  _automations: unknown,
  _config: unknown,
  wanted: WhatsAppSyncRequest[]
): Promise<WhatsAppSyncChat[]> =>
  wanted.map(({ jid, after }) => {
    const chat = mac.get(jid);
    if (!chat) return { jid, missing: true };
    const start = Number(after ?? 0);
    const end = Math.min(start + PAGE, chat.texts.length);
    return {
      jid,
      name: jid,
      messages: chat.texts.slice(start, end).map((text, i) => ({
        id: `${jid}-${start + i}`,
        at: new Date(2026, 0, 1, 9, start + i).getTime(),
        fromMe: false,
        from: 'Sam',
        text,
        media: false,
        caption: null,
      })),
      deleted: chat.deleted,
      cursor: String(end),
      more: end < chat.texts.length,
    };
  });

const text = (docId: string) =>
  records
    .get(docId)!
    .store.getModelsByFlavour('notesgraph:paragraph')
    .map(block => block.text!.toString());
const notes = () => whatsAppNotesOf(view?.config);

beforeEach(() => {
  workspace = new TestWorkspace({ id: 'test' });
  workspace.meta.initialize();
  records = new Map();
  listReady = true;
  mac = new Map([
    [SAM, { texts: ['one', 'two', 'three', 'four', 'five'], deleted: [] }],
    [CLUB, { texts: ['first move'], deleted: [] }],
  ]);
  view = {
    id: 'v1',
    type: 'whatsapp',
    name: 'WhatsApp',
    config: { automationId: 'a1', target: 'laptop' },
    createdAt: 0,
  };
  vi.clearAllMocks();
  vi.mocked(readSync).mockImplementation(answer as typeof readSync);
});

describe('syncing WhatsApp chats to notes', () => {
  test('nothing is read or written until a chat is turned on', async () => {
    await newPage().sync('v1');
    expect(readSync).not.toHaveBeenCalled();
    expect(records.size).toBe(0);
  });

  test('a chat turned on gets its whole history, page by page; the others stay out', async () => {
    const page = newPage();
    const docId = await page.turnOn('v1', SAM, 'Sam');
    await page.sync('v1');

    expect(records.get(docId)!.title).toBe('WhatsApp: Sam');
    expect(text(docId)).toEqual([
      '2026-01-01',
      '09:00 Sam: one',
      '09:01 Sam: two',
      '09:02 Sam: three',
      '09:03 Sam: four',
      '09:04 Sam: five',
    ]);
    expect(readSync).toHaveBeenCalledTimes(3);
    expect(notes()).toEqual({ [SAM]: { docId, cursor: '5' } });
    expect(records.size).toBe(1);
    expect(view!.config).toMatchObject({
      automationId: 'a1',
      target: 'laptop',
    });
  });

  test('the next sync asks from the cursor on and adds what is new', async () => {
    const page = newPage();
    const docId = await page.turnOn('v1', SAM, 'Sam');
    await page.sync('v1');
    mac.get(SAM)!.texts.push('six');
    await page.sync('v1');

    expect(vi.mocked(readSync).mock.lastCall![2]).toEqual([
      { jid: SAM, after: '5' },
    ]);
    expect(text(docId)).toHaveLength(7);
    expect(text(docId).at(-1)).toBe('09:05 Sam: six');
  });

  test('a deletion with no new message reaches the note', async () => {
    const page = newPage();
    const docId = await page.turnOn('v1', CLUB, 'Go club');
    await page.sync('v1');
    mac.get(CLUB)!.deleted = [`${CLUB}-0`];
    await page.sync('v1');
    expect(text(docId).join()).not.toContain('first move');
  });

  test("an imported export's note is used; a second chat of that name gets its own", async () => {
    const imported = docs.createDoc({ title: 'WhatsApp: Sam' }).id;
    const page = newPage();
    expect(await page.turnOn('v1', SAM, 'Sam')).toBe(imported);
    expect(await page.turnOn('v1', CLUB, 'Sam')).not.toBe(imported);
  });

  test('turned off, a chat stops and its note stays', async () => {
    const page = newPage();
    const docId = await page.turnOn('v1', CLUB, 'Go club');
    await page.sync('v1');
    page.turnOff('v1', CLUB);
    mac.get(CLUB)!.texts.push('second move');
    await page.sync('v1');
    expect(text(docId)).toEqual(['2026-01-01', '09:00 Sam: first move']);
    expect(notes()).toEqual({});
  });

  test('turned off and on during a read, the half that was read is not taken for the whole', async () => {
    const page = newPage();
    const docId = await page.turnOn('v1', SAM, 'Sam');
    await page.sync('v1');
    mac.get(SAM)!.texts.push('six');
    vi.mocked(readSync).mockImplementationOnce(async (...args) => {
      page.turnOff('v1', SAM);
      await page.turnOn('v1', SAM, 'Sam');
      return answer(...args);
    });
    await page.sync('v1');
    expect(notes()[SAM]).toEqual({ docId });
    await page.sync('v1');
    expect(notes()[SAM].cursor).toBe('6');
    expect(text(docId)).toHaveLength(7);
  });

  test('the cursor stays until the note is saved', async () => {
    let save = () => {};
    saved.mockImplementationOnce(() => new Promise(done => (save = done)));
    const page = newPage();
    const docId = await page.turnOn('v1', CLUB, 'Go club');
    const syncing = page.sync('v1');
    await vi.waitFor(() => expect(text(docId)).toHaveLength(2));
    await vi.waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    expect(saved.mock.lastCall![0]).toBe(docId);
    expect(notes()[CLUB]).toEqual({ docId });
    save();
    await syncing;
    expect(notes()[CLUB].cursor).toBe('1');
  });

  test('a note that could not be saved is read again, with nothing twice', async () => {
    saved.mockRejectedValueOnce(new Error('signal timed out'));
    const page = newPage();
    const docId = await page.turnOn('v1', CLUB, 'Go club');
    await expect(page.sync('v1')).rejects.toThrow(/not saved yet/);
    expect(notes()[CLUB]).toEqual({ docId });
    await page.sync('v1');
    expect(notes()[CLUB].cursor).toBe('1');
    expect(text(docId)).toEqual(['2026-01-01', '09:00 Sam: first move']);
  });

  test('turned off and on while the note is saved, the chat starts over', async () => {
    const page = newPage();
    const docId = await page.turnOn('v1', CLUB, 'Go club');
    await page.sync('v1');
    mac.get(CLUB)!.texts.push('second move');
    saved.mockImplementationOnce(async () => {
      page.turnOff('v1', CLUB);
      await page.turnOn('v1', CLUB, 'Go club');
    });
    await page.sync('v1');
    expect(notes()[CLUB]).toEqual({ docId });
  });

  test('a note in the trash ends the sync', async () => {
    const page = newPage();
    const docId = await page.turnOn('v1', CLUB, 'Go club');
    records.get(docId)!.trashed = true;
    await page.sync('v1');
    expect(notes()).toEqual({});
    expect(readSync).not.toHaveBeenCalled();
  });

  test('a lost note is an error for that chat only, and only once the notes are loaded', async () => {
    const page = newPage();
    const lost = await page.turnOn('v1', SAM, 'Sam');
    const docId = await page.turnOn('v1', CLUB, 'Go club');
    records.delete(lost);
    listReady = false;
    await page.sync('v1');
    listReady = true;
    await expect(page.sync('v1')).rejects.toThrow(/lost its note/);
    expect(notes()[SAM]).toEqual({ docId: lost });
    expect(text(docId)).toContain('09:00 Sam: first move');
  });

  test('a chat that is not on this Mac is left as it is', async () => {
    const page = newPage();
    const docId = await page.turnOn('v1', SAM, 'Sam');
    mac.delete(SAM);
    await page.sync('v1');
    expect(notes()).toEqual({ [SAM]: { docId } });
  });

  test('a reader from before notes is updated once, then read again', async () => {
    vi.mocked(readSync).mockRejectedValueOnce(new OldWhatsAppReaderError());
    const page = newPage();
    const docId = await page.turnOn('v1', CLUB, 'Go club');
    await page.sync('v1');
    expect(automations.saveCode).toHaveBeenCalledExactlyOnceWith(
      'a1',
      'new code'
    );
    expect(automations.deploy).toHaveBeenCalledExactlyOnceWith('a1', 'laptop');
    expect(text(docId)).toHaveLength(2);
  });
});

describe('two pages on one workspace', () => {
  test('while the first syncs, the second leaves it to it', async () => {
    const first = newPage();
    await first.turnOn('v1', CLUB, 'Go club');
    vi.mocked(readSync).mockImplementationOnce(async (...args) => {
      await newPage().sync('v1');
      return answer(...args);
    });
    await first.sync('v1');
    expect(readSync).toHaveBeenCalledTimes(1);
  });

  test('once the first is done, a page that was just loaded syncs at once', async () => {
    const first = newPage();
    const docId = await first.turnOn('v1', CLUB, 'Go club');
    await first.sync('v1');
    mac.get(CLUB)!.texts.push('second move');
    await newPage().sync('v1');
    expect(text(docId)).toHaveLength(3);
  });

  test('a sync that failed is not in the way of the next page', async () => {
    const first = newPage();
    const docId = await first.turnOn('v1', CLUB, 'Go club');
    vi.mocked(readSync).mockRejectedValueOnce(new Error('the Mac is asleep'));
    await expect(first.sync('v1')).rejects.toThrow('the Mac is asleep');
    await newPage().sync('v1');
    expect(text(docId)).toHaveLength(2);
  });

  test('it takes over when the first was closed in the middle', async () => {
    const first = newPage();
    const docId = await first.turnOn('v1', CLUB, 'Go club');
    vi.mocked(readSync).mockImplementationOnce(() => new Promise(() => {}));
    void first.sync('v1');
    await vi.waitFor(() => expect(readSync).toHaveBeenCalledTimes(1));
    await newPage().sync('v1');
    expect(readSync).toHaveBeenCalledTimes(1);
    vi.useFakeTimers({ now: Date.now() + 10 * 60 * 1000, toFake: ['Date'] });
    try {
      await newPage().sync('v1');
    } finally {
      vi.useRealTimers();
    }
    expect(text(docId)).toHaveLength(2);
  });

  test('when the user turns a chat on in the second, the first stops before it writes', async () => {
    const first = newPage();
    const second = newPage();
    const docId = await first.turnOn('v1', CLUB, 'Go club');
    let done: Promise<void> | undefined;
    vi.mocked(readSync).mockImplementationOnce(async (...args) => {
      const chats = await answer(...args);
      done = second.sync('v1', { take: true });
      await vi.waitFor(() => expect(readSync).toHaveBeenCalledTimes(2));
      return chats;
    });
    const write = vi.spyOn(docs, 'open');
    await first.sync('v1');
    await done;
    expect(write).toHaveBeenCalledTimes(1);
    expect(text(docId)).toEqual(['2026-01-01', '09:00 Sam: first move']);
    write.mockRestore();
  });
});

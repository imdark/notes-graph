import {
  constants,
  createCipheriv,
  publicEncrypt,
  randomBytes,
} from 'node:crypto';
import { gzipSync } from 'node:zlib';

import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { AutomationsService } from '../agents/services/automations';
import {
  chatToItem,
  OldWhatsAppReaderError,
  openSealed,
  readChats,
  readSync,
  resetSealKeyForTests,
  type Sealed,
  sealKey,
  type WhatsAppChat,
} from './whatsapp';

/** Seal as the Mac does (read_whatsapp.py's seal, with openssl's settings). */
function sealLikeTheMac(value: unknown, publicKeyPem: string): Sealed {
  const key = randomBytes(32);
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  const data = Buffer.concat([
    cipher.update(gzipSync(Buffer.from(JSON.stringify(value), 'utf8'))),
    cipher.final(),
  ]);
  const wrapped = publicEncrypt(
    {
      key: publicKeyPem,
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    },
    key
  );
  return {
    key: wrapped.toString('base64'),
    iv: iv.toString('base64'),
    data: data.toString('base64'),
  };
}

const memoryStorage = () => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    map,
  };
};

const CHAT: WhatsAppChat = {
  jid: '222@g.us',
  name: 'Go club',
  group: true,
  at: 1_766_000_000_000,
  unread: 0,
  archived: false,
  last: 'first move',
  from: 'Lee',
};

beforeEach(() => resetSealKeyForTests());

describe('sealing', () => {
  test("what the Mac seals for this browser's key opens here", async () => {
    const key = await sealKey(memoryStorage());
    expect(key.publicKey).toMatch(/^-----BEGIN PUBLIC KEY-----\n/);
    const value = { chats: [CHAT], text: 'שלום 👋' };
    await expect(
      openSealed(sealLikeTheMac(value, key.publicKey), key.privateKey)
    ).resolves.toEqual(value);
  });

  test('the key is kept: a reload opens what was sealed before it', async () => {
    const storage = memoryStorage();
    const first = await sealKey(storage);
    const sealed = sealLikeTheMac({ ok: 1 }, first.publicKey);
    resetSealKeyForTests();
    const again = await sealKey(storage);
    expect(again.publicKey).toBe(first.publicKey);
    await expect(openSealed(sealed, again.privateKey)).resolves.toEqual({
      ok: 1,
    });
  });

  test("another browser's answer does not open, and says why", async () => {
    const mine = await sealKey(memoryStorage());
    resetSealKeyForTests();
    const theirs = await sealKey(memoryStorage());
    await expect(
      openSealed(sealLikeTheMac({ ok: 1 }, theirs.publicKey), mine.privateKey)
    ).rejects.toThrow(/another browser's key/);
  });
});

describe('chats as items', () => {
  test('a group chat shows who wrote its last message', () => {
    expect(chatToItem(CHAT)).toEqual({
      externalId: '222@g.us',
      title: 'Go club',
      url: '',
      snippet: 'Lee: first move',
      publishedAt: 1_766_000_000_000,
    });
  });

  test('a chat with no last message has no snippet', () => {
    const item = chatToItem({ ...CHAT, last: null, from: null, at: null });
    expect(item.snippet).toBeUndefined();
    expect(item.publishedAt).toBeUndefined();
  });
});

describe('reading from the Mac', () => {
  const config = { automationId: 'a1', target: 'laptop' };

  function automations(finish: (input: any) => Partial<any>) {
    let input: any;
    const service = {
      runNow: vi.fn(async (_id: string, given: unknown) => {
        input = given;
        return { id: 'r1' };
      }),
      waitForRun: vi.fn(async () => ({
        status: 'succeeded',
        error: null,
        output: null,
        ...finish(input),
      })),
    };
    return service as unknown as AutomationsService & typeof service;
  }

  test("the run carries this browser's public key, and the chats come back opened", async () => {
    globalThis.localStorage?.clear?.();
    const service = automations(input => ({
      output: {
        mode: 'chats',
        sealed: sealLikeTheMac({ chats: [CHAT] }, input.publicKey),
      },
    }));
    await expect(readChats(service, config)).resolves.toEqual([CHAT]);
    expect(service.runNow).toHaveBeenCalledWith(
      'a1',
      expect.objectContaining({ mode: 'chats', publicKey: expect.any(String) }),
      'laptop'
    );
  });

  test('a sync asks for the chats from their cursors on', async () => {
    const page = [{ jid: '222@g.us', missing: true }];
    const service = automations(input => ({
      output: {
        mode: input.mode,
        sealed: sealLikeTheMac({ chats: page }, input.publicKey),
      },
    }));
    const chats = [{ jid: '222@g.us', after: 'u:7' }];
    await expect(readSync(service, config, chats)).resolves.toEqual(page);
    expect(service.runNow).toHaveBeenCalledWith(
      'a1',
      expect.objectContaining({ mode: 'sync', chats }),
      'laptop'
    );
  });

  test('a reader that answers a sync with the chat list is too old', async () => {
    const service = automations(input => ({
      output: {
        mode: 'chats',
        sealed: sealLikeTheMac({ chats: [CHAT] }, input.publicKey),
      },
    }));
    await expect(
      readSync(service, config, [{ jid: '222@g.us' }])
    ).rejects.toThrow(OldWhatsAppReaderError);
  });

  test("a failed run's error is what the view shows", async () => {
    const service = automations(() => ({
      status: 'failed',
      error: 'turn on Full Disk Access for the program running this automation',
    }));
    await expect(readChats(service, config)).rejects.toThrow(
      /Full Disk Access/
    );
  });
});

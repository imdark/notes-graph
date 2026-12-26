import { Zip } from '@blocksuite/notesgraph/widgets/linked-doc';
import { describe, expect, test } from 'vitest';

import {
  chatNameFromFileName,
  isWhatsAppExportShare,
  readWhatsAppExports,
} from '../whatsapp/import';

// Synthetic chats, not real ones.
const IOS_CHAT = [
  '[31/12/25, 21:41:05] Alex: Hello',
  '[31/12/25, 21:42:00] Sam: ‎<attached: 00000042-PHOTO-2025-12-31-21-42-00.jpg>',
].join('\n');
const ANDROID_CHAT = '31/12/25, 21:41 - Alex: Hello';

async function zipOf(name: string, files: Record<string, string | Blob>) {
  const zip = new Zip();
  for (const [path, content] of Object.entries(files)) {
    await zip.file(path, content);
  }
  return new File([await zip.generate()], name, { type: 'application/zip' });
}

describe('chatNameFromFileName', () => {
  test('takes the chat from Android and iOS file names', () => {
    expect(chatNameFromFileName('WhatsApp Chat with Mom.txt')).toBe('Mom');
    expect(chatNameFromFileName('WhatsApp Chat - Family Trip.zip')).toBe(
      'Family Trip'
    );
    expect(chatNameFromFileName('WhatsApp Chat with Mom (1).zip')).toBe('Mom');
    expect(chatNameFromFileName('WhatsApp Chat mit Oma.txt')).toBe('Oma');
    expect(chatNameFromFileName('_chat.txt')).toBeNull();
  });
});

describe('readWhatsAppExports', () => {
  test('finds the chat and its media in an iOS zip', async () => {
    const photo = new Blob([new Uint8Array([1, 2, 3])]);
    const zip = await zipOf('WhatsApp Chat - Family.zip', {
      // a .txt someone sent stays an attachment
      'notes.txt': 'not a chat',
      '_chat.txt': IOS_CHAT,
      '00000042-PHOTO-2025-12-31-21-42-00.jpg': photo,
    });

    const [exp] = await readWhatsAppExports([zip]);

    expect(exp.chatName).toBe('Family');
    expect(exp.text).toBe(IOS_CHAT);
    expect([...exp.media.keys()].sort()).toEqual([
      '00000042-PHOTO-2025-12-31-21-42-00.jpg',
      'notes.txt',
    ]);
    // typed by extension, so it is shown as an image
    expect(exp.media.get('00000042-PHOTO-2025-12-31-21-42-00.jpg')?.type).toBe(
      'image/jpeg'
    );
  });

  test('names a chat after the txt inside an Android zip', async () => {
    const zip = await zipOf('export.zip', {
      'WhatsApp Chat with Sam.txt': ANDROID_CHAT,
    });

    const [exp] = await readWhatsAppExports([zip]);

    expect(exp.chatName).toBe('Sam');
    expect(exp.text).toBe(ANDROID_CHAT);
  });

  test('reads a bare txt, with loose media picked beside it', async () => {
    const txt = new File([ANDROID_CHAT], 'WhatsApp Chat with Sam.txt', {
      type: 'text/plain',
    });
    const voice = new File([new Uint8Array([1])], 'PTT-20260102-WA0002.opus');

    const [exp] = await readWhatsAppExports([txt, voice]);

    expect(exp).toMatchObject({ chatName: 'Sam', text: ANDROID_CHAT });
    expect(exp.media.get('PTT-20260102-WA0002.opus')?.type).toBe('audio/ogg');
  });

  test('tells a shared chat export from another shared text file', async () => {
    const chat = new File([ANDROID_CHAT], 'WhatsApp Chat with Sam.txt', {
      type: 'text/plain',
    });
    const notes = new File(['milk, eggs'], 'list.txt', { type: 'text/plain' });
    const zip = new File([new Uint8Array([0x50, 0x4b])], 'export.zip', {
      type: 'application/zip',
    });

    expect(await isWhatsAppExportShare([chat])).toBe(true);
    expect(await isWhatsAppExportShare([zip])).toBe(true);
    expect(await isWhatsAppExportShare([notes])).toBe(false);
  });

  test('refuses a zip with no chat in it', async () => {
    const zip = await zipOf('photos.zip', { 'a.txt': 'hello' });
    await expect(readWhatsAppExports([zip])).rejects.toThrow(
      'photos.zip has no WhatsApp chat in it'
    );
  });
});

import { extMimeMap } from '@blocksuite/notesgraph/store';
import { Unzip } from '@blocksuite/notesgraph/widgets/linked-doc';

import type { DocsService } from '../../doc';
import {
  looksLikeWhatsAppChat,
  parseWhatsAppChat,
  type WhatsAppChat,
} from './parse';
import { type WriteChatOptions, writeWhatsAppChat } from './write';

/**
 * A WhatsApp "Export chat" as picked or shared: one chat's text, and the
 * media files that came with it. Android shares `WhatsApp Chat with Mom.txt`,
 * or a .zip of it with the media; iOS shares `WhatsApp Chat - Mom.zip` holding
 * `_chat.txt` and the media.
 */
export interface WhatsAppExport {
  fileName: string;
  /** From the file name; null when it doesn't say (a bare `_chat.txt`). */
  chatName: string | null;
  text: string;
  /** Attachment file name → contents. */
  media: Map<string, Blob>;
}

export interface WhatsAppImportResult {
  docId: string;
  title: string;
  /** Whether the chat got a new note, rather than going into its old one. */
  created: boolean;
  added: number;
  existing: number;
}

// extMimeMap has no "jpg" or "opus", which WhatsApp names all photos and voice
// notes with.
const MEDIA_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  '3gp': 'video/3gpp',
  mov: 'video/quicktime',
  opus: 'audio/ogg',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  mp3: 'audio/mpeg',
  pdf: 'application/pdf',
  vcf: 'text/vcard',
  txt: 'text/plain',
};

function withType(name: string, blob: Blob): Blob {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  const type =
    MEDIA_TYPES[ext] ??
    extMimeMap.get(ext) ??
    (blob.type || 'application/octet-stream');
  return blob.type === type ? blob : new File([blob], name, { type });
}

const CHAT_NAME_PREFIXES = [
  /^WhatsApp Chat\s*-\s*/i, // iOS
  /^WhatsApp Chat (?:with|mit|avec|con|com|met|med|z)\s+/i,
  /^Chat de WhatsApp con\s+/i,
  /^Conversa do WhatsApp com\s+/i,
];

function baseName(fileName: string) {
  return (
    fileName
      .replace(/^.*[\\/]/, '')
      .replace(/\.(txt|zip)$/i, '')
      // a second download of the same file: "… (1).zip"
      .replace(/\s\(\d+\)$/, '')
      .trim()
  );
}

/** The chat in a name WhatsApp gave the file, else null. */
function whatsAppChatName(fileName: string): string | null {
  const base = baseName(fileName);
  const prefix = CHAT_NAME_PREFIXES.find(p => p.test(base));
  return prefix ? base.replace(prefix, '').trim() || null : null;
}

/** "WhatsApp Chat with Mom.txt" → "Mom"; "_chat.txt" → null. */
export function chatNameFromFileName(fileName: string): string | null {
  const base = baseName(fileName);
  if (!base || /^_?chat$/i.test(base)) return null;
  return whatsAppChatName(fileName) ?? base;
}

/**
 * A name for a chat whose file doesn't give one. iOS opens each chat with an
 * encryption notice "from" the chat itself; otherwise go by who wrote.
 */
function chatNameFromMessages(chat: WhatsAppChat): string {
  const notice = chat.messages.find(
    m =>
      m.author &&
      m.parts[0]?.type === 'text' &&
      /^Messages and calls are end-to-end encrypted/i.test(m.parts[0].text)
  );
  if (notice?.author) return notice.author;
  const authors = [
    ...new Set(chat.messages.map(m => m.author).filter(a => a !== null)),
  ];
  return authors.slice(0, 3).join(', ') || 'Chat';
}

const isZip = (file: File) =>
  /\.zip$/i.test(file.name) || /zip/.test(file.type);
const isText = (file: File) =>
  /\.txt$/i.test(file.name) || file.type === 'text/plain';

async function readZip(file: File): Promise<WhatsAppExport> {
  const unzip = new Unzip();
  await unzip.load(file);
  const texts: Array<{ name: string; content: Blob }> = [];
  const media = new Map<string, Blob>();
  for (const { path, content } of unzip) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (!name) continue; // a folder
    if (/\.txt$/i.test(name)) texts.push({ name, content });
    media.set(name, withType(name, content));
  }
  // The chat is `_chat.txt` (iOS) or named after the chat (Android); any
  // other .txt is a document someone sent.
  texts.sort(
    (a, b) => Number(isChatFileName(b.name)) - Number(isChatFileName(a.name))
  );
  for (const { name, content } of texts) {
    const text = await content.text();
    if (!looksLikeWhatsAppChat(text)) continue;
    media.delete(name);
    return {
      fileName: file.name,
      // The name WhatsApp gave the txt holds even if the zip was renamed.
      chatName:
        whatsAppChatName(name) ??
        chatNameFromFileName(file.name) ??
        chatNameFromFileName(name),
      text,
      media,
    };
  }
  throw new Error(`${file.name} has no WhatsApp chat in it`);
}

function isChatFileName(name: string) {
  return name === '_chat.txt' || /^WhatsApp/i.test(name);
}

/**
 * Whether files shared to the app are a WhatsApp chat export: a .zip (only
 * chat exports are taken from the share menu), or a .txt that reads like a
 * chat. Another text file is left to the plain text share.
 */
export async function isWhatsAppExportShare(files: File[]): Promise<boolean> {
  for (const file of files) {
    if (isZip(file)) return true;
    if (
      isText(file) &&
      looksLikeWhatsAppChat(await file.slice(0, 4096).text())
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Sort picked or shared files into chat exports: each .zip is one, and each
 * .txt is one, with any loose media files beside it.
 */
export async function readWhatsAppExports(
  files: File[]
): Promise<WhatsAppExport[]> {
  const exports: WhatsAppExport[] = [];
  const texts: File[] = [];
  const media = new Map<string, Blob>();
  for (const file of files) {
    if (isZip(file)) exports.push(await readZip(file));
    else if (isText(file)) texts.push(file);
    else media.set(file.name, withType(file.name, file));
  }
  for (const file of texts) {
    exports.push({
      fileName: file.name,
      chatName: chatNameFromFileName(file.name),
      text: await file.text(),
      media,
    });
  }
  return exports;
}

/**
 * Import WhatsApp chat exports, one note per chat titled "WhatsApp: <chat>".
 * A chat that already has its note gets only the messages it lacks. Every
 * file is checked before anything is written.
 */
export async function importWhatsAppExports(
  docsService: DocsService,
  files: File[],
  options: WriteChatOptions = {}
): Promise<WhatsAppImportResult[]> {
  const exports = await readWhatsAppExports(files);
  if (exports.length === 0) {
    throw new Error('Pick a WhatsApp chat export: its .txt file or .zip');
  }
  const chats = exports.map(exp => {
    const chat = parseWhatsAppChat(exp.text, {
      mediaNames: new Set(exp.media.keys()),
    });
    if (chat.messages.length === 0) {
      throw new Error(`${exp.fileName} is not a WhatsApp chat export`);
    }
    const title = `WhatsApp: ${exp.chatName ?? chatNameFromMessages(chat)}`;
    return { exp, chat, title };
  });

  const results: WhatsAppImportResult[] = [];
  for (const { exp, chat, title } of chats) {
    const existing = docsService.list.docs$.value.find(
      record => !record.trash$.value && record.title$.value === title
    );
    const record = existing ?? docsService.createDoc({ title });
    const { doc, release } = docsService.open(record.id);
    try {
      const disposePriorityLoad = doc.addPriorityLoad(10);
      await doc.waitForSyncReady();
      disposePriorityLoad();
      const store = doc.blockSuiteDoc;
      const noteId =
        store.getModelsByFlavour('notesgraph:note')[0]?.id ??
        store.addBlock('notesgraph:note', {}, store.root?.id);
      const written = await writeWhatsAppChat(
        store,
        noteId,
        chat,
        exp.media,
        options
      );
      results.push({
        docId: record.id,
        title,
        created: !existing,
        ...written,
      });
    } finally {
      release();
    }
  }
  return results;
}

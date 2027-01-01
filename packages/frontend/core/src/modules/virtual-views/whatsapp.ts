/**
 * The WhatsApp view: chats read from WhatsApp for Mac by the
 * `whatsapp-chats` automation on a wf device (see whatsapp-template.ts on
 * the server). A run's input and output are kept on the server, so the app
 * sends a public key with each run and the device seals its answer for it:
 * gzip, AES-256-CBC under a fresh key, that key wrapped with RSA-OAEP
 * (SHA-256). The private key stays in this browser's localStorage, like the
 * crawler secrets' key (crawlers/crypto.ts). Another device makes its own.
 *
 * The chat list becomes the view's items, which sync with the workspace
 * like any view's. A chat's messages are read when it is opened and kept
 * only on screen, unless the user syncs that chat to a note
 * (services/whatsapp-notes.ts): then they are stored like any note's text.
 */
import type {
  AutomationRun,
  AutomationsService,
} from '../agents/services/automations';
import type { CrawledItem } from './crawlers/def';

export const WHATSAPP_VIEW_TYPE = 'whatsapp';
export const WHATSAPP_TEMPLATE_ID = 'whatsapp-chats';
/** How often an open sidebar reads the chats again. */
export const WHATSAPP_REFRESH_MS = 2 * 60 * 1000;

export interface WhatsAppConfig {
  automationId: string;
  /** The device (wf) that has WhatsApp for Mac. */
  target: string;
}

export interface WhatsAppChat {
  jid: string;
  name: string;
  group: boolean;
  at: number | null;
  unread: number;
  archived: boolean;
  last: string | null;
  from: string | null;
}

export interface WhatsAppMessage {
  id: number;
  at: number | null;
  fromMe: boolean;
  from: string | null;
  text: string;
  system: boolean;
}

export interface WhatsAppMessages {
  jid: string;
  name: string;
  group: boolean;
  messages: WhatsAppMessage[];
}

/** One of the chats a sync reads, from its cursor on (from the start without). */
export interface WhatsAppSyncRequest {
  jid: string;
  after?: string;
}

export type WhatsAppSyncChat =
  | { jid: string; missing: true }
  | {
      jid: string;
      missing?: undefined;
      name: string;
      messages: {
        id: string;
        at: number;
        fromMe: boolean;
        from: string;
        text: string;
        media: boolean;
        caption: string | null;
      }[];
      /** Ids of the chat's deleted messages, newest first, at most 500. */
      deleted: string[];
      cursor: string;
      /** Whether messages after the cursor were left for another read. */
      more: boolean;
    };

/** The automation on the Mac was made before chats could sync to notes. */
export class OldWhatsAppReaderError extends Error {
  constructor() {
    super("The WhatsApp reader on the Mac can't sync chats to notes yet.");
  }
}

export interface Sealed {
  key: string;
  iv: string;
  data: string;
}

export function whatsAppConfig(
  config: Record<string, unknown>
): WhatsAppConfig | null {
  const { automationId, target } = config;
  return typeof automationId === 'string' && typeof target === 'string'
    ? { automationId, target }
    : null;
}

// --- the key this browser opens sealed answers with ---------------------

const KEY_STORAGE = 'notesgraph:whatsapp:key';
const RSA = {
  name: 'RSA-OAEP',
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: 'SHA-256',
} as const;

export interface SealKey {
  /** PEM (SPKI): what goes to the device with each run. */
  publicKey: string;
  privateKey: CryptoKey;
}

const toBase64 = (bytes: ArrayBuffer | Uint8Array) => {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i += 0x8000) {
    binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};

const fromBase64 = (value: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

const pem = (spki: ArrayBuffer) =>
  `-----BEGIN PUBLIC KEY-----\n${(toBase64(spki).match(/.{1,64}/g) ?? []).join(
    '\n'
  )}\n-----END PUBLIC KEY-----\n`;

let keyPromise: Promise<SealKey> | null = null;

/** This browser's key pair, made the first time it is needed. */
export function sealKey(
  storage:
    | Pick<Storage, 'getItem' | 'setItem'>
    | undefined = globalThis.localStorage
): Promise<SealKey> {
  keyPromise ??= (async () => {
    const saved = storage?.getItem(KEY_STORAGE);
    if (saved) {
      try {
        const { publicKey, privateKey } = JSON.parse(saved) as {
          publicKey: string;
          privateKey: JsonWebKey;
        };
        return {
          publicKey,
          privateKey: await crypto.subtle.importKey(
            'jwk',
            privateKey,
            RSA,
            false,
            ['decrypt']
          ),
        };
      } catch {
        // A damaged key is replaced: the next run is sealed for the new one.
      }
    }
    const pair = await crypto.subtle.generateKey(RSA, true, [
      'encrypt',
      'decrypt',
    ]);
    const publicKey = pem(
      await crypto.subtle.exportKey('spki', pair.publicKey)
    );
    const privateKey = await crypto.subtle.exportKey('jwk', pair.privateKey);
    storage?.setItem(KEY_STORAGE, JSON.stringify({ publicKey, privateKey }));
    return { publicKey, privateKey: pair.privateKey };
  })();
  keyPromise.catch(() => {
    keyPromise = null;
  });
  return keyPromise;
}

/** For tests: forget the key held in memory. */
export function resetSealKeyForTests() {
  keyPromise = null;
}

/** Open what the device sealed for this browser. */
export async function openSealed(
  sealed: Sealed,
  privateKey: CryptoKey
): Promise<unknown> {
  let raw: ArrayBuffer;
  try {
    raw = await crypto.subtle.decrypt(
      { name: 'RSA-OAEP' },
      privateKey,
      fromBase64(sealed.key)
    );
  } catch {
    throw new Error(
      "This answer was sealed for another browser's key: refresh the view to read it again."
    );
  }
  const key = await crypto.subtle.importKey('raw', raw, 'AES-CBC', false, [
    'decrypt',
  ]);
  const gz = await crypto.subtle.decrypt(
    { name: 'AES-CBC', iv: fromBase64(sealed.iv) },
    key,
    fromBase64(sealed.data)
  );
  const text = await new Response(
    new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))
  ).text();
  return JSON.parse(text);
}

// --- chats as view items --------------------------------------------------

/** A chat as the view's item: its name, and its last message as the snippet. */
export function chatToItem(chat: WhatsAppChat): CrawledItem {
  const last = chat.last ?? '';
  const snippet = chat.from && last ? `${chat.from}: ${last}` : last;
  return {
    externalId: chat.jid,
    title: chat.name,
    // Opened inside the app (the chat's messages), not as a link.
    url: '',
    snippet: snippet.slice(0, 300) || undefined,
    publishedAt: chat.at ?? undefined,
  };
}

// --- running the automation ------------------------------------------------

/** How long a read may take before the view gives up on the device. */
const RUN_DEADLINE_MS = 3 * 60 * 1000;

const failed = (run: AutomationRun) => {
  const why = run.error?.trim();
  if (run.status === 'timed_out') return 'The Mac took too long to answer.';
  if (run.status === 'cancelled') return 'The read was cancelled.';
  return why || 'The read failed on the Mac.';
};

/**
 * Run the automation on its device and open its sealed answer. Rejects with
 * the run's own error (Full Disk Access, WhatsApp not set up) when it fails.
 */
export async function readWhatsApp(
  automations: AutomationsService,
  config: WhatsAppConfig,
  request:
    | { mode: 'chats' }
    | { mode: 'messages'; jid: string; limit?: number }
    | { mode: 'sync'; chats: WhatsAppSyncRequest[] },
  { signal }: { signal?: AbortSignal } = {}
): Promise<unknown> {
  const key = await sealKey();
  const run = await automations.runNow(
    config.automationId,
    { ...request, publicKey: key.publicKey },
    config.target
  );
  const deadline = AbortSignal.timeout(RUN_DEADLINE_MS);
  const ended = await automations.waitForRun(config.automationId, run.id, {
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    intervalMs: 1000,
  });
  if (ended.status !== 'succeeded') throw new Error(failed(ended));
  const output = ended.output as { mode?: string; sealed?: Sealed } | null;
  // A reader that doesn't know 'sync' answers it with the chat list.
  if (request.mode === 'sync' && output?.mode !== 'sync') {
    throw new OldWhatsAppReaderError();
  }
  if (!output?.sealed) throw new Error('The Mac sent back nothing to read.');
  return openSealed(output.sealed, key.privateKey);
}

export async function readChats(
  automations: AutomationsService,
  config: WhatsAppConfig
): Promise<WhatsAppChat[]> {
  const { chats } = (await readWhatsApp(automations, config, {
    mode: 'chats',
  })) as { chats: WhatsAppChat[] };
  return chats;
}

/** The next page of what the chats have gained since their cursors. */
export async function readSync(
  automations: AutomationsService,
  config: WhatsAppConfig,
  chats: WhatsAppSyncRequest[]
): Promise<WhatsAppSyncChat[]> {
  const page = (await readWhatsApp(automations, config, {
    mode: 'sync',
    chats,
  })) as { chats: WhatsAppSyncChat[] };
  return page.chats;
}

export async function readMessages(
  automations: AutomationsService,
  config: WhatsAppConfig,
  jid: string,
  options: { limit?: number; signal?: AbortSignal } = {}
): Promise<WhatsAppMessages> {
  return (await readWhatsApp(
    automations,
    config,
    { mode: 'messages', jid, limit: options.limit ?? 100 },
    { signal: options.signal }
  )) as WhatsAppMessages;
}

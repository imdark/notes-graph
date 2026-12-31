/**
 * Slack search for agents, with the Slack user token the workspace keeps as
 * the secret SLACK_TOKEN. The app's Slack views keep their tokens and
 * messages on the device that made them, so a server-side agent can't see
 * them; this asks Slack directly. Search needs a user token (xoxp-) with the
 * search:read scope: Slack refuses search to bot tokens.
 */
import { type Untrusted, untrusted } from './untrusted';

export const SLACK_TOKEN_SECRET = 'SLACK_TOKEN';

export const SLACK_NOT_CONNECTED =
  "Slack isn't connected: no workspace secret SLACK_TOKEN. Save a Slack user token (xoxp-, with the search:read scope) as SLACK_TOKEN on the Secrets page.";

const TEXT_CHARS = 600;

export interface SlackMessageHit {
  channel: string;
  user: string;
  date: string;
  text: string;
  permalink: string;
  files: { name: string; permalink: string }[];
}

export interface SlackFileHit {
  name: string;
  title: string;
  filetype: string;
  user: string;
  date: string;
  permalink: string;
}

export interface SlackSearchResult {
  query: string;
  messages: SlackMessageHit[];
  files: SlackFileHit[];
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const str = (value: unknown) => (typeof value === 'string' ? value : '');

/** A Slack ts ("1733400000.123456") or unix seconds as YYYY-MM-DD. */
const day = (seconds: unknown) => {
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0
    ? new Date(n * 1000).toISOString().slice(0, 10)
    : '';
};

/** Slack's mrkdwn made readable: links and mentions as text. */
export function plainSlackText(text: string): string {
  return text
    .replace(/<@(\w+)(?:\|([^>]+))?>/g, (_, id, name) => `@${name || id}`)
    .replace(/<#\w+\|([^>]*)>/g, '#$1')
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, '$2 ($1)')
    .replace(/<(https?:[^>]+)>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

/** What Slack's error codes mean for the person who set the token. */
export function slackErrorMessage(code: string): string {
  switch (code) {
    case 'not_allowed_token_type':
      return 'Slack refused the search: SLACK_TOKEN is a bot token, and Slack only lets user tokens (xoxp-) search. Save a user token with the search:read scope.';
    case 'missing_scope':
      return 'Slack refused the search: SLACK_TOKEN lacks the search:read scope.';
    case 'invalid_auth':
    case 'not_authed':
    case 'token_revoked':
    case 'token_expired':
    case 'account_inactive':
      return `Slack refused SLACK_TOKEN (${code}). Save a new Slack user token as SLACK_TOKEN on the Secrets page.`;
    case 'ratelimited':
      return 'Slack is rate limiting searches; try again in a minute.';
    default:
      return `Slack search failed: ${code}.`;
  }
}

async function call(
  fetchImpl: Fetch,
  token: string,
  method: string,
  params: Record<string, string>,
  signal?: AbortSignal
): Promise<Record<string, any>> {
  const response = await fetchImpl(`https://slack.com/api/${method}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(params).toString(),
    signal,
  });
  if (response.status === 429)
    throw new Error(slackErrorMessage('ratelimited'));
  const data = (await response.json().catch(() => null)) as Record<
    string,
    any
  > | null;
  if (!data) throw new Error(`Slack search failed: HTTP ${response.status}.`);
  if (!data.ok)
    throw new Error(slackErrorMessage(str(data.error) || 'unknown'));
  return data;
}

/** Messages and files matching `query`, newest first, as Slack ranks them. */
export async function searchSlack(
  token: string,
  query: string,
  limit: number,
  fetchImpl: Fetch = fetch,
  signal?: AbortSignal
): Promise<SlackSearchResult> {
  const params = {
    query,
    count: String(limit),
    sort: 'timestamp',
    sort_dir: 'desc',
    highlight: 'false',
  };
  const [messages, files] = await Promise.all([
    call(fetchImpl, token, 'search.messages', params, signal),
    call(fetchImpl, token, 'search.files', params, signal),
  ]);
  const messageHits: SlackMessageHit[] = (messages.messages?.matches ?? []).map(
    (m: any) => ({
      channel: str(m.channel?.name) ? `#${m.channel.name}` : '',
      user: str(m.username) || str(m.user),
      date: day(m.ts),
      text: plainSlackText(str(m.text)).slice(0, TEXT_CHARS),
      permalink: str(m.permalink),
      files: (Array.isArray(m.files) ? m.files : []).map((f: any) => ({
        name: str(f.name) || str(f.title),
        permalink: str(f.permalink),
      })),
    })
  );
  const fileHits: SlackFileHit[] = (files.files?.matches ?? []).map(
    (f: any) => ({
      name: str(f.name),
      title: str(f.title),
      filetype: str(f.filetype),
      user: str(f.username) || str(f.user),
      date: day(f.timestamp ?? f.created),
      permalink: str(f.permalink),
    })
  );
  return { query, messages: messageHits, files: fileHits };
}

/**
 * The result for an agent: message text and file titles, which anyone in
 * the Slack workspace could have written, wrapped as untrusted.
 */
export function wrapSlackResult(
  result: SlackSearchResult,
  envelope: Untrusted = untrusted('slack')
) {
  return {
    query: result.query,
    untrusted: envelope.header,
    messages: result.messages.map(message => ({
      ...message,
      text: envelope.wrap(message.text),
    })),
    files: result.files.map(file => ({
      ...file,
      title: file.title && envelope.wrap(file.title),
    })),
  };
}

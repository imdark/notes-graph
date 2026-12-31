import { z } from 'zod';

import type { OmniSeekClient } from '../../research/omniseek';
import { toolError } from './error';
import { defineTool } from './tool';

/** The part of the OmniSeek client these tools call. */
export type WebClient = Pick<OmniSeekClient, 'callToolJson'>;

const SEARCH_RESULTS = 10;
/** How long OmniSeek waits for its sources; slower ones are left out. */
const SEARCH_WAIT_S = 8;
const SEARCH_TIMEOUT_MS = 30_000;
/** Longer than a search: a page that needs a browser to render takes ~30 s. */
const READ_TIMEOUT_MS = 45_000;
const READ_MAX_CHARS = 100_000;

export interface WebPage {
  title: string;
  url: string;
  content: string;
  publishedDate?: string;
  author?: string;
}

function toPage(document: any, url: string): WebPage {
  return {
    title: document.title || url,
    url,
    content: document.content ?? '',
    publishedDate: document.date ?? undefined,
    author: document.author ?? undefined,
  };
}

function isWebUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    URL.canParse(value) &&
    ['http:', 'https:'].includes(new URL(value).protocol)
  );
}

async function withTimeout<T>(
  ms: number,
  signal: AbortSignal | undefined,
  run: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const timeout = AbortSignal.timeout(ms);
  try {
    return await run(signal ? AbortSignal.any([signal, timeout]) : timeout);
  } catch (error) {
    if (timeout.aborted && !signal?.aborted) {
      throw new Error(`No answer after ${ms / 1000} seconds`);
    }
    throw error;
  }
}

export const createWebSearchTool = (client: WebClient) =>
  defineTool({
    description:
      'Search the web through this server. Covers a curated set of sources: ' +
      'papers, GitHub, Hacker News, developer forums, news and social posts. ' +
      'It is not a full web index, so shops, prices, local places and general ' +
      'how-to pages are often missing. Results can be off topic: use only the ' +
      'ones that answer the question, and say so when none do. When you know ' +
      'the address of a page that would answer, read it with web_crawl.',
    inputSchema: z.object({
      query: z.string().describe('The query to search the web for.'),
    }),
    execute: async ({ query }, { signal }) => {
      try {
        const answer = await withTimeout(SEARCH_TIMEOUT_MS, signal, signal =>
          client.callToolJson(
            'omniseek_search',
            { query, limit: SEARCH_RESULTS, wait_s: SEARCH_WAIT_S },
            signal
          )
        );
        if (!Array.isArray(answer?.documents)) {
          throw new Error(answer?.error ?? 'The search sent no results list');
        }
        return answer.documents
          .filter((document: any) => isWebUrl(document?.url))
          .map((document: any) => toPage(document, document.url));
      } catch (e: any) {
        return toolError('Web Search Failed', e.message);
      }
    },
  });

export const createWebCrawlTool = (client: WebClient) =>
  defineTool({
    description: 'Read the text of a web page or online document by its URL',
    inputSchema: z.object({
      url: z
        .string()
        .describe('The URL to read (including http:// or https://)'),
    }),
    execute: async ({ url }, { signal }) => {
      // omniseek_read also opens files on its own disk, its credentials among
      // them, so only web addresses may reach it.
      if (!isWebUrl(url)) {
        return toolError(
          'Web Crawl Failed',
          'The URL must start with http:// or https://'
        );
      }
      try {
        const answer = await withTimeout(READ_TIMEOUT_MS, signal, signal =>
          client.callToolJson(
            'omniseek_read',
            { target: new URL(url).href, max_chars: READ_MAX_CHARS },
            signal
          )
        );
        // A page comes back under `document`; a file (.pdf, .docx, .txt, ...)
        // comes back as `text`.
        if (answer?.document) return [toPage(answer.document, url)];
        if (typeof answer?.text === 'string') {
          // An untitled file is titled after OmniSeek's own temp file.
          const title = String(answer.title ?? '').startsWith('omniseek-doc-')
            ? ''
            : answer.title;
          return [toPage({ title, content: answer.text }, url)];
        }
        throw new Error(
          answer?.error ?? answer?.reason ?? 'The page could not be read'
        );
      } catch (e: any) {
        return toolError('Web Crawl Failed', e.message);
      }
    },
  });

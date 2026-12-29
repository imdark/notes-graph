import Exa, { type BaseSearchOptions } from 'exa-js';
import { z } from 'zod';

import { Config } from '../../../base';
import { toolError } from './error';
import {
  callExa,
  exaAnswer,
  exaCount,
  exaErrorMessage,
  exaStrings,
} from './exa';
import { defineTool } from './tool';

const DEFAULT_RESULTS = 10;
const MAX_RESULTS = 100;

export const createExaSearchTool = (config: Config) => {
  return defineTool({
    description:
      'Search the web using Exa, one of the best web search APIs for AI. Returns the passages of each page that best match the query, not the whole page: when they are not enough, read the best URLs with web_crawl_exa. The answer is the list of results, or {notices, results} when Exa has something to say about how it found them.',
    inputSchema: z.object({
      query: z
        .string()
        .describe(
          'The query to search the web for. Describe the ideal page rather than listing keywords.'
        ),
      mode: z
        .enum(['MUST', 'AUTO'])
        .optional()
        .describe(
          'AUTO (the default) uses cached pages. MUST fetches every page live, which is slower: only for content that changes by the hour.'
        ),
      numResults: z
        .number()
        .optional()
        .describe(
          `How many results to return, at most ${MAX_RESULTS}. Default ${DEFAULT_RESULTS}.`
        ),
      category: z
        .enum([
          'company',
          'people',
          'news',
          'publication',
          'personal site',
          'financial report',
        ])
        .optional()
        .describe(
          'Only this kind of page. company and people cannot be combined with publishedAfter, nor people with excludeDomains.'
        ),
      includeDomains: z
        .array(z.string())
        .optional()
        .describe('Only results from these domains, e.g. ["arxiv.org"].'),
      excludeDomains: z
        .array(z.string())
        .optional()
        .describe('No results from these domains.'),
      publishedAfter: z
        .string()
        .optional()
        .describe('Only pages published after this date, as YYYY-MM-DD.'),
    }),
    execute: async (args, { signal }) => {
      try {
        const { query, mode, category, publishedAfter } = args;
        const includeDomains = exaStrings(args.includeDomains);
        const excludeDomains = exaStrings(args.excludeDomains);
        const after = publishedAfter ? new Date(publishedAfter) : null;
        if (after && Number.isNaN(after.getTime())) {
          return toolError(
            'Exa Search Failed',
            `publishedAfter must be a date as YYYY-MM-DD, not "${publishedAfter}".`
          );
        }

        const { key } = config.copilot.exa;
        const exa = new Exa(key);
        const response = await callExa(
          () =>
            exa.search(query, {
              contents: {
                highlights: true,
                ...(mode === 'MUST' ? { maxAgeHours: 0 } : {}),
              },
              numResults: exaCount(
                args.numResults,
                DEFAULT_RESULTS,
                MAX_RESULTS
              ),
              // exa-js 2.4.0 does not list "publication" yet.
              ...(category
                ? { category: category as BaseSearchOptions['category'] }
                : {}),
              ...(includeDomains.length ? { includeDomains } : {}),
              ...(excludeDomains.length ? { excludeDomains } : {}),
              ...(after ? { startPublishedDate: after.toISOString() } : {}),
            }),
          signal
        );
        return exaAnswer(
          response,
          response.results.map(data => ({
            title: data.title,
            url: data.url,
            content: (data.highlights ?? []).join('\n'),
            favicon: data.favicon,
            publishedDate: data.publishedDate,
            author: data.author,
          }))
        );
      } catch (e) {
        return toolError('Exa Search Failed', exaErrorMessage(e));
      }
    },
  });
};

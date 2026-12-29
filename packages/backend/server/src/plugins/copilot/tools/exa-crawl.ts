import Exa from 'exa-js';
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

const DEFAULT_CHARACTERS = 3000;
const MAX_CHARACTERS = 100_000;

export const createExaCrawlTool = (config: Config) => {
  return defineTool({
    description:
      'Read web pages as clean text, several in one call. Use it for URLs the user gives, or after web_search_exa when its passages are not enough. A page cut at maxCharacters is marked truncated: ask for it again with a higher maxCharacters if the rest matters. The answer is the list of pages, or {errors, results} when some could not be read.',
    inputSchema: z.object({
      urls: z
        .array(z.string())
        .describe('The URLs to read (including http:// or https://)'),
      maxCharacters: z
        .number()
        .optional()
        .describe(
          `How many characters to return per page, at most ${MAX_CHARACTERS}. Default ${DEFAULT_CHARACTERS}.`
        ),
      livecrawl: z
        .boolean()
        .optional()
        .describe(
          'True to fetch the pages live instead of from the cache, which is slower. Only when the user needs what the page says right now.'
        ),
    }),
    execute: async (args, { signal }) => {
      try {
        const urls = exaStrings(args.urls);
        if (!urls.length) {
          return toolError(
            'Exa Crawl Failed',
            'Pass at least one URL in urls.'
          );
        }
        const maxCharacters = exaCount(
          args.maxCharacters,
          DEFAULT_CHARACTERS,
          MAX_CHARACTERS
        );

        const { key } = config.copilot.exa;
        const exa = new Exa(key);
        const response = await callExa(
          () =>
            exa.getContents(urls, {
              text: { maxCharacters },
              ...(args.livecrawl === true ? { maxAgeHours: 0 } : {}),
            }),
          signal
        );
        const answer = exaAnswer(
          response,
          response.results.map(data => ({
            title: data.title,
            url: data.url,
            content: data.text,
            ...(data.text?.length >= maxCharacters ? { truncated: true } : {}),
            favicon: data.favicon,
            publishedDate: data.publishedDate,
            author: data.author,
          }))
        );
        if (!response.results.length && 'errors' in answer && answer.errors) {
          return toolError('Exa Crawl Failed', answer.errors.join('; '));
        }
        return answer;
      } catch (e) {
        return toolError('Exa Crawl Failed', exaErrorMessage(e));
      }
    },
  });
};

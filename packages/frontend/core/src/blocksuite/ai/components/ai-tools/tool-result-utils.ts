import type { ToolError } from './type';

export const isToolError = (result: unknown): result is ToolError =>
  !!result &&
  typeof result === 'object' &&
  'type' in result &&
  (result as ToolError).type === 'error';

export const getToolErrorDisplayName = (
  result: ToolError | null,
  fallback: string,
  overrides: Record<string, string> = {}
) => {
  if (!result) return fallback;
  return overrides[result.name] ?? result.name;
};

export interface WebPageResult {
  title: string | null;
  url: string;
  content: string;
  favicon?: string;
  publishedDate?: string;
  author?: string;
}

export type WebToolResult =
  | WebPageResult[]
  | { notices?: string[]; errors?: string[]; results: WebPageResult[] }
  | ToolError
  | null;

/**
 * The pages a web tool answered with, or null when it failed. They come as a
 * bare list, or beside the notices and errors when there are any.
 */
export const webToolPages = (result: WebToolResult): WebPageResult[] | null => {
  if (Array.isArray(result)) return result;
  if (!result || isToolError(result)) return null;
  return Array.isArray(result.results) ? result.results : null;
};

/** The sites a crawl reads. Chats from before it took several hold one `url`. */
export const webCrawlSites = (args: { urls?: string[]; url?: string }) => {
  const urls = [args.urls ?? args.url ?? []].flat();
  return urls.length > 1
    ? `${urls.length} websites`
    : `the website "${urls[0] ?? ''}"`;
};

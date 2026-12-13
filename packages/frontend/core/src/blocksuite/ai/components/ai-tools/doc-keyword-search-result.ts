import { WithDisposable } from '@blocksuite/global/lit';
import { PageIcon, SearchIcon } from '@blocksuite/icons/lit';
import { ShadowlessElement } from '@blocksuite/std';
import type { PeekViewService } from '@notesgraph/core/modules/peek-view';
import type { Signal } from '@preact/signals-core';
import { html, nothing } from 'lit';
import { property } from 'lit/decorators.js';

import type { ToolResult } from './tool-result-card';
import { getToolErrorDisplayName, isToolError } from './tool-result-utils';
import type { ToolError } from './type';

interface DocKeywordSearchToolCall {
  type: 'tool-call';
  toolCallId: string;
  toolName: string;
  args: DocSearchArgs;
}

interface DocKeywordSearchToolResult {
  type: 'tool-result';
  toolCallId: string;
  toolName: string;
  args: DocSearchArgs;
  result: DocHit[] | DocList | ToolError | null;
}

interface DocHit {
  title: string;
  docId: string;
}

/** What doc_list answers: every match counted, the first of them listed. */
interface DocList {
  total: number;
  notes: DocHit[];
}

/** doc_keyword_search sends a query; doc_list a title filter, or neither. */
interface DocSearchArgs {
  query?: string;
  title?: string;
  untitled?: boolean;
}

/** The card's words for a call and for its result. */
export function docSearchLabels(
  toolName: string,
  args: DocSearchArgs | undefined,
  found?: { total: number; shown: number }
) {
  if (toolName !== 'doc_list') {
    return {
      call: `Searching workspace documents for "${args?.query ?? ''}"`,
      result: `Found ${found?.total ?? 0} pages for "${args?.query ?? ''}"`,
    };
  }
  const kind = args?.untitled ? 'untitled notes' : 'notes';
  const titled = args?.title?.trim() ? ` titled "${args.title.trim()}"` : '';
  const total = found?.total ?? 0;
  const count =
    total === 1 ? `1 ${kind.replace(/s$/, '')}` : `${total} ${kind}`;
  const shown = found && found.shown < total ? `, showing ${found.shown}` : '';
  return {
    call: `Listing ${kind}${titled}`,
    result: `Found ${count}${titled}${shown}`,
  };
}

export class DocKeywordSearchResult extends WithDisposable(ShadowlessElement) {
  @property({ attribute: false })
  accessor data!: DocKeywordSearchToolCall | DocKeywordSearchToolResult;

  @property({ attribute: false })
  accessor width: Signal<number | undefined> | undefined;

  @property({ attribute: false })
  accessor onOpenDoc!: (docId: string, sessionId?: string) => void;

  @property({ attribute: false })
  accessor peekViewService!: PeekViewService;

  renderToolCall() {
    return html`<tool-call-card
      .name=${docSearchLabels(this.data.toolName, this.data.args).call}
      .icon=${SearchIcon()}
      .width=${this.width}
    ></tool-call-card>`;
  }

  renderToolResult() {
    if (this.data.type !== 'tool-result') {
      return nothing;
    }
    const result = this.data.result;
    if (!result || isToolError(result)) {
      return html`<tool-call-failed
        .name=${getToolErrorDisplayName(
          isToolError(result) ? result : null,
          'Document search failed',
          {
            'Workspace Sync Required':
              'Enable workspace sync to search documents',
          }
        )}
        .icon=${SearchIcon()}
      ></tool-call-failed>`;
    }
    const hits = Array.isArray(result) ? result : (result.notes ?? []);
    const total = Array.isArray(result) ? result.length : result.total;
    let results: ToolResult[] = [];
    try {
      results = hits.map(item => ({
        title: item.title,
        icon: PageIcon(),
        onClick: () => {
          this.peekViewService.peekView
            .open({
              type: 'doc',
              docRef: { docId: item.docId },
            })
            .catch(console.error);
        },
      }));
    } catch (err) {
      console.error('Failed to parse result', err);
    }
    return html`<tool-result-card
      .name=${docSearchLabels(this.data.toolName, this.data.args, {
        total,
        shown: hits.length,
      }).result}
      .icon=${SearchIcon()}
      .width=${this.width}
      .results=${results}
    ></tool-result-card>`;
  }

  protected override render() {
    if (this.data.type === 'tool-call') {
      return this.renderToolCall();
    }
    return this.renderToolResult();
  }
}

import { WebIcon } from '@blocksuite/icons/lit';
import { WithDisposable } from '@blocksuite/notesgraph/global/lit';
import { ShadowlessElement } from '@blocksuite/notesgraph/std';
import type { Signal } from '@preact/signals-core';
import { html, nothing } from 'lit';
import { property } from 'lit/decorators.js';

import {
  webCrawlSites,
  webToolPages,
  type WebToolResult,
} from './tool-result-utils';

interface WebCrawlToolCall {
  type: 'tool-call';
  toolCallId: string;
  toolName: string;
  args: { urls?: string[]; url?: string };
}

interface WebCrawlToolResult {
  type: 'tool-result';
  toolCallId: string;
  toolName: string;
  args: { urls?: string[]; url?: string };
  result: WebToolResult;
}

export class WebCrawlTool extends WithDisposable(ShadowlessElement) {
  @property({ attribute: false })
  accessor data!: WebCrawlToolCall | WebCrawlToolResult;

  @property({ attribute: false })
  accessor width: Signal<number | undefined> | undefined;

  renderToolCall() {
    return html`
      <tool-call-card
        .name=${`Reading ${webCrawlSites(this.data.args)}`}
        .icon=${WebIcon()}
      ></tool-call-card>
    `;
  }

  renderToolResult() {
    if (this.data.type !== 'tool-result') {
      return nothing;
    }

    const pages = webToolPages(this.data.result);
    if (pages?.length) {
      return html`
        <tool-result-card
          .name=${pages.length > 1
            ? `The reading is complete, and these ${pages.length} webpages have been read`
            : 'The reading is complete, and this webpage has been read'}
          .icon=${WebIcon()}
          .footerIcons=${pages.map(page => page.favicon).filter(Boolean)}
          .results=${pages.map(({ title, url, favicon, content }) => ({
            title: title || url,
            icon: favicon || WebIcon(),
            content,
            href: url,
          }))}
          .width=${this.width}
        ></tool-result-card>
      `;
    }

    return html`
      <tool-call-failed
        .name=${'Web reading failed'}
        .icon=${WebIcon()}
      ></tool-call-failed>
    `;
  }

  protected override render() {
    const { data } = this;

    if (data.type === 'tool-call') {
      return this.renderToolCall();
    }
    if (data.type === 'tool-result') {
      return this.renderToolResult();
    }
    return nothing;
  }
}

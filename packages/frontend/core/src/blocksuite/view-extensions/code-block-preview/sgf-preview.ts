import { CodeBlockPreviewExtension } from '@blocksuite/notesgraph/blocks/code';
import {
  SignalWatcher,
  WithDisposable,
} from '@blocksuite/notesgraph/global/lit';
import type { CodeBlockModel } from '@blocksuite/notesgraph/model';
import { unsafeCSSVarV2 } from '@blocksuite/notesgraph/shared/theme';
import { ShadowlessElement } from '@blocksuite/std';
import { css, html, nothing, type PropertyValues } from 'lit';
import { property, query, state } from 'lit/decorators.js';

import type {
  SgfBoardMessage,
  SgfBoardTheme,
} from '../../../modules/ai-local/utils/besogo-embed';

/**
 * A code block marked `sgf` shows its game record as a Go board, from the
 * start (the Preview toggle goes back to the text).
 */
export const CodeBlockSgfPreview = CodeBlockPreviewExtension(
  'sgf',
  model =>
    html`<notesgraph-sgf-preview .model=${model}></notesgraph-sgf-preview>`,
  { previewByDefault: true }
);

/** Typing in the SGF redraws the board once the typing stops. */
const REDRAW_DELAY_MS = 400;

export class SgfPreview extends SignalWatcher(
  WithDisposable(ShadowlessElement)
) {
  static override styles = css`
    .sgf-preview-iframe {
      display: block;
      width: 100%;
      max-width: 760px;
      height: 480px;
      border: none;
      background: transparent;
    }

    .sgf-preview-status {
      color: ${unsafeCSSVarV2('text/placeholder')};
      font-family: 'IBM Plex Mono';
      font-size: 12px;
      padding: 4px 0;
    }
  `;

  @property({ attribute: false })
  accessor model: CodeBlockModel | null = null;

  @state()
  accessor loading = true;

  @query('iframe')
  accessor iframe!: HTMLIFrameElement;

  /** The SGF the board was last drawn from, or last wrote into the block. */
  private _shown: string | null = null;

  private _redrawTimer: ReturnType<typeof setTimeout> | null = null;

  /** The theme the board was last drawn in. */
  private _theme: SgfBoardTheme = 'light';

  /** The app's light or dark theme, as the Mermaid preview reads it. */
  private _appTheme(): SgfBoardTheme {
    const themed =
      this.closest('[data-theme]') ??
      document.querySelector('[data-theme]') ??
      document.documentElement;
    return (themed as HTMLElement).dataset.theme === 'dark' ? 'dark' : 'light';
  }

  private readonly _onMessage = (event: MessageEvent) => {
    if (!this.iframe || event.source !== this.iframe.contentWindow) return;
    const message = event.data as SgfBoardMessage;
    if (message?.type === 'notesgraph-sgf:height') {
      const height = Math.max(32, Math.ceil(message.height));
      this.iframe.style.height = `${height}px`;
    } else if (message?.type === 'notesgraph-sgf:sgf') {
      this._writeBack(message.sgf);
    }
  };

  override connectedCallback() {
    super.connectedCallback();
    window.addEventListener('message', this._onMessage);
    this.disposables.add(() =>
      window.removeEventListener('message', this._onMessage)
    );
    this.disposables.add(() => {
      if (this._redrawTimer) clearTimeout(this._redrawTimer);
    });
    // Switching the app between light and dark redraws the board.
    const themeObserver = new MutationObserver(() => {
      if (this._appTheme() !== this._theme) this._draw().catch(console.error);
    });
    for (const target of new Set<Element>([
      document.documentElement,
      ...document.querySelectorAll('[data-theme]'),
    ])) {
      themeObserver.observe(target, {
        attributes: true,
        attributeFilter: ['data-theme'],
      });
    }
    this.disposables.add(() => themeObserver.disconnect());
  }

  override firstUpdated(changed: PropertyValues) {
    super.firstUpdated(changed);
    this._draw().catch(console.error);
    if (this.model) {
      this.disposables.add(
        this.model.props.text$.subscribe(() => {
          // The board's own edit coming back: it already shows it.
          if (this._text() === this._shown) return;
          if (this._redrawTimer) clearTimeout(this._redrawTimer);
          this._redrawTimer = setTimeout(() => {
            this._draw().catch(console.error);
          }, REDRAW_DELAY_MS);
        })
      );
    }
  }

  private _text() {
    return this.model?.props.text.toString() ?? '';
  }

  private async _draw() {
    const sgf = this._text();
    this._shown = sgf;
    const { buildSgfBoardHtml } =
      await import('../../../modules/ai-local/utils/besogo-embed');
    if (!this.iframe) return;
    this._theme = this._appTheme();
    // The same scheme inside and out keeps the frame see-through around
    // the board's rounded card.
    this.iframe.style.colorScheme = this._theme;
    this.iframe.srcdoc = buildSgfBoardHtml(sgf, this._theme);
    this.loading = false;
  }

  /** An edit made on the board becomes the block's text. */
  private _writeBack(sgf: string) {
    const model = this.model;
    if (!model || model.store.readonly) return;
    if (sgf === this._text()) return;
    this._shown = sgf;
    const text = model.props.text;
    model.store.transact(() => {
      text.replace(0, text.length, sgf);
    });
  }

  override render() {
    return html`
      ${this.loading
        ? html`<div class="sgf-preview-status">Drawing the board…</div>`
        : nothing}
      <iframe
        class="sgf-preview-iframe"
        title="Go board"
        sandbox="allow-scripts"
      ></iframe>
    `;
  }
}

export function effects() {
  customElements.define('notesgraph-sgf-preview', SgfPreview);
}

declare global {
  interface HTMLElementTagNameMap {
    'notesgraph-sgf-preview': SgfPreview;
  }
}

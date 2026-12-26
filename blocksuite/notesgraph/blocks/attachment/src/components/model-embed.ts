import { WithDisposable } from '@blocksuite/global/lit';
import { unsafeCSSVarV2 } from '@blocksuite/notesgraph-shared/theme';
import { stopPropagation } from '@blocksuite/notesgraph-shared/utils';
import { css, html, LitElement, nothing, type PropertyValues } from 'lit';
import { property, state } from 'lit/decorators.js';

// model-viewer brings three.js with it (about 1 MB), so it is loaded the
// first time a model is shown rather than with the editor.
let modelViewer: Promise<unknown> | null = null;
function loadModelViewer() {
  modelViewer ??= import('@google/model-viewer').catch(error => {
    modelViewer = null;
    throw error;
  });
  return modelViewer;
}

/**
 * An interactive view of a glTF model (.glb, or a self-contained .gltf):
 * drag to turn it, scroll or pinch to zoom.
 */
export class AttachmentModelEmbed extends WithDisposable(LitElement) {
  static override styles = css`
    :host {
      position: relative;
      display: block;
      width: 100%;
      height: 100%;
      min-height: 360px;
      background: ${unsafeCSSVarV2('layer/background/secondary')};
    }

    model-viewer {
      width: 100%;
      height: 100%;
      min-height: inherit;
      --progress-bar-color: ${unsafeCSSVarV2('button/primary')};
    }

    model-viewer:focus-visible {
      outline: 2px solid ${unsafeCSSVarV2('button/primary')};
      outline-offset: -2px;
    }

    .status {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      text-align: center;
      font-size: 14px;
      line-height: 22px;
      color: ${unsafeCSSVarV2('text/secondary')};
      pointer-events: none;
    }

    .status.error {
      color: ${unsafeCSSVarV2('status/error')};
    }
  `;

  override connectedCallback() {
    super.connectedCallback();
    // The viewer's own keys (arrows turn the model) must not move the
    // editor's selection.
    this.disposables.addFromEvent(this, 'keydown', stopPropagation);
  }

  override willUpdate(changed: PropertyValues<this>) {
    if (!changed.has('src')) return;
    this._state = 'loading';
    const src = this.src;
    loadModelViewer().catch(error => {
      console.error(error);
      if (this.src === src) this._state = 'error';
    });
  }

  override render() {
    return html`
      <model-viewer
        src=${this.src}
        alt=${`3D model ${this.name}`}
        camera-controls
        touch-action="pan-y"
        @load=${() => (this._state = 'ready')}
        @error=${() => (this._state = 'error')}
      ></model-viewer>
      ${this._state === 'loading'
        ? html`<div class="status">Loading 3D model…</div>`
        : this._state === 'error'
          ? html`<div class="status error">
              Couldn't show this 3D model. A .gltf that uses separate .bin or
              texture files can't be shown on its own: export it as .glb.
            </div>`
          : nothing}
    `;
  }

  @state()
  private accessor _state: 'loading' | 'ready' | 'error' = 'loading';

  @property({ attribute: false })
  accessor src!: string;

  @property({ attribute: false })
  accessor name = '';
}

declare global {
  interface HTMLElementTagNameMap {
    'notesgraph-attachment-model-embed': AttachmentModelEmbed;
  }
}

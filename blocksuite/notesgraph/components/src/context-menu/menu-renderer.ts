import { IS_MOBILE } from '@blocksuite/global/env';
import { SignalWatcher, WithDisposable } from '@blocksuite/global/lit';
import {
  ArrowLeftBigIcon,
  ArrowLeftSmallIcon,
  CloseIcon,
  SearchIcon,
} from '@blocksuite/icons/lit';
import {
  unsafeCSSVar,
  unsafeCSSVarV2,
} from '@blocksuite/notesgraph-shared/theme';
import { ShadowlessElement } from '@blocksuite/std';
import { RANGE_SYNC_EXCLUDE_ATTR } from '@blocksuite/std/inline';
import {
  autoPlacement,
  autoUpdate,
  computePosition,
  type Middleware,
  offset,
  type Placement,
  type ReferenceElement,
  shift,
  size,
} from '@floating-ui/dom';
import { css, html, nothing, unsafeCSS } from 'lit';
import { property } from 'lit/decorators.js';
import { createRef, ref } from 'lit/directives/ref.js';
import { styleMap } from 'lit/directives/style-map.js';

import type { MenuFocusable } from './focusable.js';
import { Menu, type MenuConfig, type MenuOptions } from './menu.js';
import type { MenuComponentInterface } from './types.js';

const MAX_HEIGHT = 700;
/** The room below or above a menu's target; set by `popMenu`. */
const AVAILABLE_HEIGHT = '--notesgraph-menu-available-height';

/**
 * Lets the side of the target be chosen by the height the menu would have
 * uncut. By the height it was cut to, it fits wherever it already is, and
 * stays on the side with less room.
 */
const byFullHeight: Middleware = {
  name: 'byFullHeight',
  fn: ({ rects, elements, middlewareData }) => {
    if (middlewareData.byFullHeight) return {};
    const body = elements.floating.querySelector('.notesgraph-menu-body');
    const hidden = body ? body.scrollHeight - body.clientHeight : 0;
    const height = Math.min(MAX_HEIGHT, rects.floating.height + hidden);
    return {
      data: { done: true },
      reset: {
        rects: { ...rects, floating: { ...rects.floating, height } },
      },
    };
  },
};

const searchStyles = css`
  .notesgraph-menu-search-container {
    border-radius: 4px;
    display: flex;
    align-items: center;
    padding: 4px 10px;
    gap: 8px;
    border: 1px solid ${unsafeCSSVarV2('input/border/default')};
  }

  .notesgraph-menu-search {
    flex: 1;
    min-width: 0;
    outline: none;
    font-size: 14px;
    line-height: 22px;
    border: none;
    background-color: transparent;
  }

  .notesgraph-menu-search-icon {
    font-size: 20px;
    display: flex;
    align-items: center;
    color: var(--notesgraph-text-secondary-color);
  }

  .no-results {
    font-size: 12px;
    line-height: 20px;
    color: var(--notesgraph-text-secondary-color);
    display: flex;
    align-items: center;
    justify-content: center;
    margin-top: 8px;
  }
`;

export class MenuComponent
  extends SignalWatcher(WithDisposable(ShadowlessElement))
  implements MenuComponentInterface
{
  static override styles = [
    searchStyles,
    css`
      notesgraph-menu {
        font-family: var(--notesgraph-font-family);
        display: flex;
        flex-direction: column;
        user-select: none;
        min-width: 320px;
        max-width: 320px;
        max-height: min(
          ${MAX_HEIGHT}px,
          var(${unsafeCSS(AVAILABLE_HEIGHT)}, 100vh)
        );
        box-shadow: ${unsafeCSSVar('overlayPanelShadow')};
        border-radius: 4px;
        background-color: ${unsafeCSSVarV2('layer/background/overlayPanel')};
        padding: 8px;
        position: absolute;
        z-index: 999;
        gap: 8px;
        border: 0.5px solid ${unsafeCSSVarV2('layer/insideBorder/border')};
        color: ${unsafeCSSVarV2('text/primary')};
      }

      /* The margins put the scrollbar at the menu's edge and leave room for
         the outline of the row picked with the arrow keys. */
      .notesgraph-menu-body {
        display: flex;
        flex-direction: column;
        gap: 4px;
        min-height: 0;
        overflow-y: auto;
        margin: -1px -8px;
        padding: 1px 8px;
      }

      .notesgraph-menu-body > * {
        flex-shrink: 0;
      }
    `,
  ];

  private readonly _clickContainer = (e: MouseEvent) => {
    e.stopPropagation();
    this.focusInput();
    this.menu.closeSubMenu();
  };

  private readonly searchRef = createRef<HTMLInputElement>();

  override firstUpdated() {
    const input = this.searchRef.value;
    if (input) {
      requestAnimationFrame(() => {
        this.focusInput();
      });
      const length = input.value.length;
      input.setSelectionRange(length, length);
      this.disposables.addFromEvent(input, 'keydown', e => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          this.menu.close();
          return;
        }
        const onBack = this.menu.options.title?.onBack;
        if (e.key === 'Backspace' && onBack && !this.menu.showSearch$.value) {
          const result = onBack(this.menu);
          if (result !== false) {
            this.menu.close();
          }
          return;
        }
        if (e.key === 'Enter' && !e.isComposing) {
          this.menu.pressEnter();
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          this.menu.focusPrev();
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          this.menu.focusNext();
          return;
        }
      });

      this.disposables.addFromEvent(input, 'copy', e => {
        e.stopPropagation();
      });
      this.disposables.addFromEvent(input, 'cut', e => {
        e.stopPropagation();
      });
      this.disposables.addFromEvent(this, 'click', this._clickContainer);
    }
  }

  focusInput() {
    this.searchRef.value?.focus();
  }

  focusTo(ele?: MenuFocusable) {
    this.menu.setFocusOnly(ele);
    ele?.scrollIntoView({ block: 'nearest' });
    this.focusInput();
  }

  private readonly _onSearch = (e: Event) => {
    const name = (e.target as HTMLInputElement).value;
    // Fewer rows must not move the search box, or flip the menu to the
    // other side of its target, while it is typed in.
    if (this.menu.options.search && !this.style.height) {
      this.style.height = `${this.offsetHeight}px`;
    }
    this.menu.searchName$.value = name;
    // The row picked with the arrow keys may be filtered out now, and Enter
    // must not act on a row that isn't shown.
    this.menu.setFocusOnly();
    if (!this.menu.options.search || !name) return;
    this.updateComplete
      .then(() => {
        const first = this.getFirstFocusableElement();
        this.menu.setFocusOnly((first as MenuFocusable | null) ?? undefined);
      })
      .catch(console.error);
  };

  getFirstFocusableElement(): HTMLElement | null {
    return this.querySelector('[data-focusable="true"]');
  }

  getFocusableElements(): HTMLElement[] {
    return Array.from(this.querySelectorAll('[data-focusable="true"]'));
  }

  override render() {
    const result = this.menu.renderItems(this.menu.options.items);
    return html`
      ${this.renderTitle()} ${this.renderSearch()}
      <div class="notesgraph-menu-body">
        ${result.length === 0 && this.menu.enableSearch
          ? html` <div class="no-results">No Results</div>`
          : ''}
        ${result}
      </div>
    `;
  }

  renderSearch() {
    const config = this.menu.options.search;
    const showSearch = this.menu.showSearch$.value || config?.placeholder;
    const searchStyle = styleMap({
      opacity: showSearch ? '1' : '0',
      height: showSearch ? undefined : '0',
      overflow: showSearch ? undefined : 'hidden',
      position: showSearch ? undefined : 'absolute',
      pointerEvents: showSearch ? undefined : 'none',
    });
    return html` <div
      style=${searchStyle}
      class="notesgraph-menu-search-container"
    >
      <div class="notesgraph-menu-search-icon">${SearchIcon()}</div>
      <input
        autocomplete="off"
        class="notesgraph-menu-search"
        placeholder="${config?.placeholder ?? ''}"
        data-1p-ignore
        ${ref(this.searchRef)}
        type="text"
        value="${this.menu.searchName$.value}"
        @input="${this._onSearch}"
      />
    </div>`;
  }

  renderTitle() {
    const title = this.menu.options.title;
    if (!title) {
      return;
    }
    return html`
      <div
        style="display:flex;align-items:center;gap: 4px;padding:3px 4px 3px 2px"
        @mouseenter="${() => this.menu.closeSubMenu()}"
      >
        ${title.onBack
          ? html` <div
              @click="${() => {
                const result = title.onBack?.(this.menu);
                if (result !== false) {
                  this.menu.close();
                }
              }}"
              class="dv-icon-20 dv-hover dv-pd-2 dv-round-4"
              style="display:flex;"
            >
              ${ArrowLeftBigIcon()}
            </div>`
          : nothing}
        <div
          style="flex:1;font-weight:500;font-size: 14px;line-height: 22px;color: var(--notesgraph-text-primary-color)"
        >
          ${title.text}
        </div>
        ${title.postfix?.()}
        ${title.onClose
          ? html` <div
              @click="${title.onClose}"
              class="dv-icon-20 dv-hover dv-pd-2 dv-round-4"
              style="display:flex;"
            >
              ${CloseIcon()}
            </div>`
          : nothing}
      </div>
    `;
  }

  @property({ attribute: false })
  accessor menu!: Menu;
}

declare global {
  interface HTMLElementTagNameMap {
    'notesgraph-menu': MenuComponent;
  }
}

export class MobileMenuComponent
  extends SignalWatcher(WithDisposable(ShadowlessElement))
  implements MenuComponentInterface
{
  static override styles = [
    searchStyles,
    css`
      mobile-menu {
        height: 100%;
        font-family: var(--notesgraph-font-family);
        display: flex;
        flex-direction: column;
        user-select: none;
        width: 100%;
        background-color: ${unsafeCSSVarV2('layer/background/secondary')};
        padding: calc(8px + env(safe-area-inset-top, 0px)) 8px
          calc(8px + env(safe-area-inset-bottom, 0px)) 8px;
        position: absolute;
        z-index: 999;
        color: ${unsafeCSSVarV2('text/primary')};
      }

      .mobile-menu-body {
        display: flex;
        flex-direction: column;
        padding: 24px 16px;
        gap: 16px;
        flex: 1;
        overflow-y: auto;
      }

      .mobile-menu-search {
        padding: 8px 16px 0;
      }

      .mobile-menu-search .notesgraph-menu-search-container {
        padding: 8px 12px;
        border-radius: 12px;
        background-color: ${unsafeCSSVarV2('layer/background/primary')};
      }

      /* Under 16px iOS zooms the page in on focus. */
      .mobile-menu-search .notesgraph-menu-search {
        font-size: 16px;
      }
    `,
  ];

  onClose = () => {
    const close = this.menu.options.title?.onClose;
    if (close) {
      close();
    } else {
      this.menu.close();
    }
  };

  focusTo(ele?: MenuFocusable) {
    this.menu.setFocusOnly(ele);
  }

  getFirstFocusableElement(): HTMLElement | null {
    return this.querySelector('[data-focusable="true"]');
  }

  getFocusableElements(): HTMLElement[] {
    return Array.from(this.querySelectorAll('[data-focusable="true"]'));
  }

  override render() {
    const result = this.menu.renderItems(this.menu.options.items);
    return html`
      ${this.renderTitle()} ${this.renderSearch()}
      <div class="mobile-menu-body">
        ${result.length === 0 && this.menu.showSearch$.value
          ? html`<div class="no-results">No Results</div>`
          : nothing}
        ${result}
      </div>
    `;
  }

  /**
   * Shown only when the menu asks for it, and not focused: that would open
   * the keyboard over the rows.
   */
  renderSearch() {
    const search = this.menu.options.search;
    if (!search) return nothing;
    return html`<div class="mobile-menu-search">
      <div class="notesgraph-menu-search-container">
        <div class="notesgraph-menu-search-icon">${SearchIcon()}</div>
        <input
          autocomplete="off"
          class="notesgraph-menu-search"
          placeholder=${search.placeholder ?? ''}
          type="text"
          @keydown=${(e: Event) => e.stopPropagation()}
          @input=${(e: Event) =>
            (this.menu.searchName$.value = (
              e.target as HTMLInputElement
            ).value)}
        />
      </div>
    </div>`;
  }

  renderTitle() {
    const title = this.menu.options.title;
    return html`
      <div
        style="display:flex;align-items:center;height: 44px;"
        @mouseenter="${() => this.menu.closeSubMenu()}"
      >
        <div style="width: 50px;flex-shrink: 0;margin-left: 10px;">
          ${title?.onBack
            ? html` <div
                @click="${() => {
                  title.onBack?.(this.menu);
                  this.menu.close();
                }}"
                style="
                display:flex;
                font-size: 24px;
                align-items:center;
"
              >
                ${ArrowLeftSmallIcon()}
              </div>`
            : nothing}
        </div>
        <div
          style="
          flex:1;
          font-size: 17px;
          font-style: normal;
          font-weight: 500;
          line-height: 22px;
          color: var(--notesgraph-text-primary-color);
          display: flex;
          justify-content: center;
"
        >
          ${title?.text}
        </div>
        <div
          @click="${this.onClose}"
          style="
          display:flex;
          font-weight: 500;
          font-size: 17px;
          color: ${unsafeCSSVarV2('button/primary')};
          width: 50px;
          flex-shrink: 0;
          margin-right: 10px;
         "
        >
          Done
        </div>
      </div>
    `;
  }

  @property({ attribute: false })
  accessor menu!: Menu;
}

declare global {
  interface HTMLElementTagNameMap {
    'mobile-menu': MobileMenuComponent;
  }
}

export const getDefaultModalRoot = (ele: HTMLElement) => {
  const host: HTMLElement | null =
    ele.closest('editor-host') ?? ele.closest('.data-view-popup-container');
  if (host) {
    return host;
  }
  return document.body;
};
export const createModal = (container: HTMLElement = document.body) => {
  const div = document.createElement('div');
  div.setAttribute(RANGE_SYNC_EXCLUDE_ATTR, 'true');
  div.style.pointerEvents = 'auto';
  div.style.position = 'absolute';
  div.style.left = '0';
  div.style.top = '0';
  div.style.width = '100%';
  div.style.height = '100%';
  div.style.zIndex = '1001';
  div.style.fontFamily = 'var(--notesgraph-font-family)';
  container.append(div);
  return div;
};
export type PopupTarget = {
  targetRect: ReferenceElement;
  root: HTMLElement;
  popupStart: () => () => void;
};
export const popupTargetFromElement = (element: HTMLElement): PopupTarget => {
  let rect = element.getBoundingClientRect();
  let count = 0;
  let isActive = false;
  return {
    targetRect: {
      getBoundingClientRect: () => {
        if (element.isConnected) {
          return (rect = element.getBoundingClientRect());
        }
        return rect;
      },
    },
    root: getDefaultModalRoot(element),
    popupStart: () => {
      if (!count) {
        isActive = element.classList.contains('active');
        if (!isActive) {
          element.classList.add('active');
        }
      }
      count++;
      return () => {
        count--;
        if (!count && !isActive) {
          element.classList.remove('active');
        }
      };
    },
  };
};
export const createPopup = (
  target: PopupTarget,
  content: HTMLElement,
  options?: {
    onClose?: () => void;
    middleware?: Array<Middleware | null | undefined | false>;
    container?: HTMLElement;
    placement?: Placement;
  }
) => {
  const close = () => {
    modal.remove();
    options?.onClose?.();
  };
  const modal = createModal(target.root);
  autoUpdate(target.targetRect, content, () => {
    computePosition(target.targetRect, content, {
      placement: options?.placement,
      middleware: options?.middleware ?? [shift({ crossAxis: true })],
    })
      .then(({ x, y }) => {
        Object.assign(content.style, {
          left: `${x}px`,
          top: `${y}px`,
        });
      })
      .catch(console.error);
  });
  modal.append(content);

  modal.onpointerdown = ev => {
    if (ev.target === modal) {
      close();
    }
  };

  modal.onmousedown = ev => {
    if (ev.target === modal) {
      close();
    }
  };

  modal.oncontextmenu = ev => {
    ev.preventDefault();
    if (ev.target === modal) {
      close();
    }
  };

  return close;
};

export type MenuHandler = {
  close: () => void;
  menu: Menu;
  reopen: () => void;
};

const popMobileMenu = (options: MenuOptions): MenuHandler => {
  const model = createModal(document.body);
  model.style.position = 'fixed';
  const menu = new Menu({
    ...options,
    onClose: () => {
      closePopup();
    },
  });
  model.append(menu.menuElement);
  const closePopup = () => {
    model.remove();
    options.onClose?.();
  };
  return {
    close: () => {
      menu.close();
    },
    menu,
    reopen: () => {
      menu.close();
      popMobileMenu(options);
    },
  };
};

export const popMenu = (
  target: PopupTarget,
  props: {
    options: MenuOptions;
    middleware?: Array<Middleware | null | undefined | false>;
    container?: HTMLElement;
    placement?: Placement;
  }
): MenuHandler => {
  if (IS_MOBILE) {
    return popMobileMenu(props.options);
  }
  const popupEnd = target.popupStart();
  const onClose = () => {
    props.options.onClose?.();
    popupEnd();
    closePopup();
  };
  const menu = new Menu({
    ...props.options,
    onClose: onClose,
  });
  const closePopup = createPopup(target, menu.menuElement, {
    onClose: () => {
      menu.close();
    },
    middleware: props.middleware ?? [
      byFullHeight,
      autoPlacement({
        allowedPlacements: [
          'bottom-start',
          'bottom-end',
          'top-start',
          'top-end',
        ],
      }),
      offset(4),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply: ({ availableHeight, elements }) =>
          elements.floating.style.setProperty(
            AVAILABLE_HEIGHT,
            `${Math.floor(availableHeight)}px`
          ),
      }),
    ],
    container: props.container,
    placement: props.placement,
  });
  return {
    close: closePopup,
    menu,
    reopen: () => {
      popMenu(target, props);
    },
  };
};
export const popFilterableSimpleMenu = (
  target: PopupTarget,
  options: MenuConfig[],
  onClose?: () => void,
  placement: Placement = 'bottom-start'
) => {
  popMenu(target, {
    options: {
      items: options,
      onClose,
    },
    placement,
  });
};

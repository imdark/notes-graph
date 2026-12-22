import { IS_MOBILE } from '@blocksuite/global/env';
import {
  BulletedList01Icon,
  BulletedList02Icon,
  BulletedList03Icon,
  BulletedList04Icon,
  CheckBoxCheckSolidIcon,
  CheckBoxUnIcon,
  ToggleDownIcon,
  ToggleRightIcon,
} from '@blocksuite/icons/lit';
import type { ListBlockModel } from '@blocksuite/notesgraph-model';
import { getNumberPrefix } from '@blocksuite/notesgraph-shared/utils';
import { html } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';

/**
 * A list prefix (bullet, number, checkbox, toggle, zoom handle) is
 * contenteditable=false on desktop. On a phone it is left to the page's
 * editability, unselectable by its CSS (user-select: none) instead.
 *
 * Android moves the caret under its drag handle by hit-testing that point.
 * Dragged past the start of a list line, the point lands on the prefix; a
 * non-editable prefix gives no caret position there, so the WebView drops
 * the selection, the editor loses it and the keyboard closes. An
 * unselectable but editable prefix lets the caret settle at the start of
 * the line's text, as it does on a paragraph.
 */
const prefixEditable = IS_MOBILE ? undefined : 'false';

/**
 * That editable prefix takes focus when tapped: the mousedown before the click
 * puts the caret in the line and the keyboard opens. Ticking a to-do or folding
 * a toggle is not editing, so cancel the mousedown. Dragging the caret handle
 * sends no mouse events and is not affected.
 */
const onPrefixMouseDown = (e: MouseEvent) => {
  if (IS_MOBILE) e.preventDefault();
};

const getListDeep = (model: ListBlockModel): number => {
  let deep = 0;
  let parent = model.store.getParent(model);
  while (parent?.flavour === model.flavour) {
    deep++;
    parent = model.store.getParent(parent);
  }
  return deep;
};

const BulletIcons = [
  BulletedList01Icon({ width: '24px', height: '24px' }),
  BulletedList02Icon({ width: '24px', height: '24px' }),
  BulletedList03Icon({ width: '24px', height: '24px' }),
  BulletedList04Icon({ width: '24px', height: '24px' }),
];

export function getListIcon(
  model: ListBlockModel,
  showChildren: boolean,
  onClick: (e: MouseEvent) => void
) {
  const deep = getListDeep(model);
  switch (model.props.type) {
    case 'bulleted':
      return html`<div
        contenteditable=${ifDefined(prefixEditable)}
        class="notesgraph-list-block__prefix"
        @click=${onClick}
      >
        ${BulletIcons[deep % BulletIcons.length]}
      </div>`;
    case 'numbered':
      return html`<div
        contenteditable=${ifDefined(prefixEditable)}
        class="notesgraph-list-block__prefix notesgraph-list-block__numbered"
        @click=${onClick}
      >
        ${model.props.order ? getNumberPrefix(model.props.order, deep) : '1.'}
      </div>`;
    case 'todo':
      // The hover bullet left of the checkbox is the outline-zoom handle —
      // bulleted/numbered markers zoom on click, but a todo's prefix click
      // must keep toggling the checkbox, so todos get this separate,
      // hover-revealed affordance instead. Click handling lives with the
      // outline-zoom feature (frontend), keyed off the class.
      return html`<div
          contenteditable=${ifDefined(prefixEditable)}
          class="notesgraph-list-block__zoom-handle"
        >
          ${BulletIcons[deep % BulletIcons.length]}
        </div>
        <div
          contenteditable=${ifDefined(prefixEditable)}
          class=${`notesgraph-list-block__prefix notesgraph-list-block__todo-prefix ${model.store.readonly ? 'readonly' : ''}`}
          @mousedown=${onPrefixMouseDown}
          @click=${onClick}
        >
          ${model.props.checked
            ? CheckBoxCheckSolidIcon({ style: 'color: #1E96EB' })
            : CheckBoxUnIcon()}
        </div>`;
    case 'toggle':
      return html`<div
        contenteditable=${ifDefined(prefixEditable)}
        class="notesgraph-list-block__prefix"
        @mousedown=${onPrefixMouseDown}
        @click=${onClick}
      >
        ${showChildren ? ToggleDownIcon() : ToggleRightIcon()}
      </div>`;
    default:
      console.error('Unknown list type', model.props.type, model);
      return null;
  }
}

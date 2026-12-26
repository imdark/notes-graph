import besogoJs from '../vendor/besogo/besogo.all.min.js.txt';
import besogoCss from '../vendor/besogo/besogo.css.txt';

/**
 * Build a self-contained HTML document that embeds the vendored
 * [besogo](https://github.com/yewang/besogo) SGF editor, seeded with `sgf`.
 *
 * Rendered through NotesGraph's `notesgraph:code` HTML-preview block (the same iframe
 * the AI HTML-artifact uses): the iframe is sandboxed with `allow-scripts`, so
 * the inline `<script>` runs, but external scripts are at the remote
 * container's mercy — hence besogo's JS + CSS are **inlined**, not pulled from a
 * CDN. besogo draws the board as SVG (flat stones, no image assets), so the
 * widget is fully offline and self-contained.
 *
 * Edits (add/remove stones, navigate variations) happen live inside the widget;
 * the user exports the result via besogo's "Save" button (file panel). Edits do
 * not write back into the NotesGraph block model.
 *
 * @param sgf  An SGF string (e.g. from {@link boardToSgf}).
 * @param size Board size (9/13/19). Passed to `besogo.create` so the editor is
 *   built at the detected size up front, rather than defaulting to 19 and then
 *   loading a smaller position.
 */
export function buildBesogoHtml(sgf: string, size: number): string {
  // Embed the SGF as a JS string literal. JSON.stringify handles quotes,
  // newlines and backslashes; escaping `<` additionally prevents any `</script>`
  // sequence in the SGF from breaking out of the inline script.
  const sgfLiteral = JSON.stringify(sgf).replace(/</g, '\\u003c');
  const sizeLiteral = JSON.stringify(size);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
html, body { margin: 0; padding: 0; height: 100%; background: #fff; }
#besogo-goban { width: 100%; box-sizing: border-box; }
${besogoCss}
</style>
</head>
<body>
<div id="besogo-goban"></div>
<script>${besogoJs}</script>
<script>
(function () {
  var el = document.getElementById('besogo-goban');
  if (!el || !window.besogo || typeof window.besogo.create !== 'function') return;
  try {
    window.besogo.create(el, {
      sgf: ${sgfLiteral},
      size: ${sizeLiteral},
      panels: 'control+tool+tree+file',
      tool: 'auto',
      coord: 'western'
    });
  } catch (e) {
    el.textContent = 'Could not render the Go board: ' + (e && e.message || e);
  }
})();
</script>
</body>
</html>`;
}

/** What the board page posts to the editor that holds it. */
export type SgfBoardMessage =
  | { type: 'notesgraph-sgf:height'; height: number }
  | { type: 'notesgraph-sgf:sgf'; sgf: string }
  | { type: 'notesgraph-sgf:error'; message: string };

export type SgfBoardTheme = 'light' | 'dark';

/** The card around the board, in the app's light and dark colours. */
const PALETTES: Record<SgfBoardTheme, Record<string, string>> = {
  light: {
    card: '#f7f6f3',
    border: 'rgba(0, 0, 0, 0.08)',
    fg: '#1f1f1f',
    muted: '#8e8d91',
    hover: 'rgba(0, 0, 0, 0.06)',
    chip: '#ffffff',
    accent: '#1e96eb',
    error: '#c4302b',
  },
  dark: {
    card: '#1e1e21',
    border: 'rgba(255, 255, 255, 0.1)',
    fg: '#e6e6e6',
    muted: '#77757d',
    hover: 'rgba(255, 255, 255, 0.08)',
    chip: '#2a2a2e',
    accent: '#3fa2ff',
    error: '#ff6b62',
  },
};

/**
 * NotesGraph's look over besogo's: a rounded card in the app's colours, a
 * wood board with shaded stones, quiet icon buttons, and the editing tools
 * hidden until Edit is on.
 */
const BOARD_CSS = `
html, body { margin: 0; padding: 0; background: transparent; }
body {
  font: 13px/1.45 -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif;
  color: var(--fg);
}
.sgf-error {
  font: 12px/1.5 'IBM Plex Mono', ui-monospace, monospace;
  color: var(--error);
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 8px 12px;
}

/* The card is besogo's parent: besogo sizes itself to its parent's width,
   so padding on besogo's own element would push it past the frame. */
#sgf-card {
  /* content-box: besogo reads the computed width, which must be the
     space inside the padding. */
  box-sizing: content-box;
  max-width: 758px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 10px;
}
.besogo-container { background: transparent !important; }
.besogo-board { border-radius: 6px; overflow: hidden; }
.besogo-svg-board { fill: url(#sgf-wood); }
.besogo-svg-lines { stroke: #4a3a22; stroke-width: 2.2; }
.besogo-svg-hoshi { stroke: #3a2c18; stroke-width: 10; }
.besogo-svg-blackStone { fill: url(#sgf-black); stroke: #111; stroke-width: 1.5; }
.besogo-svg-whiteStone { fill: url(#sgf-white); stroke: #b9b4aa; stroke-width: 1.5; }
.besogo-svg-greyStone { fill: #8a8680; stroke: none; }
.besogo-board text { font-family: inherit; }
/* The coordinates (besogo draws them at 32): a wood brown. Labels on the
   board keep besogo's colours, white on a black stone. */
.besogo-board text[font-size='32'] { fill: #5c4a2e; }
/* A coloured label (the last move's blue, a variation's red) gets a white
   outline, so it reads on a black stone too. */
.besogo-board text:not([font-size='32']):not([fill='white']):not([fill='black']) {
  paint-order: stroke; stroke: #fff; stroke-width: 7px; stroke-linejoin: round;
}

.besogo-panels { padding: 0 0 0 10px !important; gap: 8px; }
.besogo-container[style*='column'] .besogo-panels { padding: 10px 0 0 !important; }
.besogo-panels > * { margin: 0 !important; }

.besogo-container button {
  width: 28px; height: 28px;
  background: transparent;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}
.besogo-container button:hover { background: var(--hover); }
.besogo-container button svg { width: 18px; height: 18px; }
/* Icons drawn in black follow the text colour; the black stone among the
   tools (a filled circle) stays black. */
.besogo-control :is(polygon, path, rect, text)[fill='black'],
.besogo-tool :is(polygon, path, rect, text, line)[fill='black'] { fill: var(--fg); }
.besogo-control [stroke='black'],
.besogo-tool :not(circle)[stroke='black'],
.besogo-tool circle[fill='none'][stroke='black'] { stroke: var(--fg); }
.besogo-control text, .besogo-tool text { fill: var(--fg); }
.besogo-container polygon[fill='#929591'] { fill: var(--muted); opacity: 0.5; }

.besogo-container input[type='button'] {
  font-family: inherit;
  font-size: 12px;
  line-height: 1;
  color: var(--fg);
  background: var(--chip);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 5px 9px;
  cursor: pointer;
}
.besogo-container input[type='button']:hover { background: var(--hover); }
.besogo-container input[type='text'], .besogo-container textarea {
  font: inherit;
  color: var(--fg);
  background: var(--chip);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 3px 6px;
}
.besogo-control { justify-content: flex-start !important; gap: 2px; }
.besogo-control .sgf-edit { margin-left: auto; }
.besogo-control .sgf-edit[data-on] {
  background: var(--accent) !important; border-color: var(--accent); color: #fff;
}

.besogo-playerInfo { font-family: inherit; gap: 6px; }
.besogo-blackInfo, .besogo-whiteInfo {
  color: var(--fg) !important;
  background: var(--chip) !important;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 5px 10px !important;
  text-align: left !important;
  display: flex;
  align-items: center;
  gap: 6px;
}
.besogo-blackInfo { order: 0; }
.besogo-whiteInfo { order: 1; }
.besogo-blackInfo::before, .besogo-whiteInfo::before {
  content: ''; width: 10px; height: 10px; border-radius: 50%; flex: none;
}
.besogo-blackInfo::before { background: #1a1a1a; box-shadow: 0 0 0 1px var(--border); }
.besogo-whiteInfo::before { background: #f4f2ec; box-shadow: 0 0 0 1px #b9b4aa; }
.besogo-blackCaps, .besogo-whiteCaps { float: none !important; order: 2; margin-left: auto; color: var(--muted); }

.besogo-comment {
  font-family: inherit !important;
  font-size: 13px !important;
  color: var(--fg);
  min-height: 2.5em;
}
/* In edit mode the comment's buttons sit on a row of their own above it. */
.sgf-comment-actions { display: none; gap: 4px; margin-bottom: 6px; }
.sgf-editing .sgf-comment-actions { display: flex; }
.besogo-comment input[type='button'] { float: none !important; }
.besogo-gameInfo td { border-color: var(--border) !important; }

.besogo-tool { display: none !important; gap: 2px; }
.sgf-editing .besogo-tool { display: flex !important; }
.besogo-tree {
  background: var(--chip);
  border: 1px solid var(--border);
  border-radius: 8px;
  min-height: 48px;
}
/* The tree on the card's own colour, not on wood; its lines quiet, and the
   current move a soft rounded highlight in place of besogo's turquoise. */
.besogo-tree .besogo-svg-backer { fill: transparent; }
.besogo-tree path[stroke='black'] { stroke: var(--muted); }
.besogo-tree rect[fill='#06c2ac'] { fill: var(--accent); fill-opacity: 0.22; rx: 30px; }
/* The label tool shows the label it puts next. */
.besogo-tool .sgf-next-label text { font-weight: 600; }
.besogo-tool .sgf-label-ring { fill: none; stroke: var(--fg); stroke-width: 6; }
`;

/** Gradients the stylesheet fills the board and stones with. */
const BOARD_DEFS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<linearGradient id="sgf-wood" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#e8c27a"/><stop offset="1" stop-color="#d4a85a"/>
</linearGradient>
<radialGradient id="sgf-black" cx="0.35" cy="0.3" r="0.75">
  <stop offset="0" stop-color="#5a5a5a"/><stop offset="0.45" stop-color="#202020"/><stop offset="1" stop-color="#050505"/>
</radialGradient>
<radialGradient id="sgf-white" cx="0.35" cy="0.3" r="0.8">
  <stop offset="0" stop-color="#ffffff"/><stop offset="0.6" stop-color="#f1eee6"/><stop offset="1" stop-color="#cfc9bb"/>
</radialGradient>
</defs></svg>`;

/**
 * The page behind an `sgf` code block's Go board: besogo seeded with the
 * block's SGF, run in a sandboxed `srcdoc` iframe (scripts only, an opaque
 * origin, no network). It opens on the game's last position and only
 * navigates until Edit is on; it posts its height as it changes, and the
 * game record again after each edit (a move, setup stones, markup, a
 * comment) so the block's text follows the board.
 */
export function buildSgfBoardHtml(
  sgf: string,
  theme: SgfBoardTheme = 'light'
): string {
  const sgfLiteral = JSON.stringify(sgf).replace(/</g, '\\u003c');
  const vars = Object.entries(PALETTES[theme])
    .map(([name, value]) => `--${name}: ${value};`)
    .join(' ');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
${besogoCss}
:root { ${vars} color-scheme: ${theme}; }
${BOARD_CSS}
</style>
</head>
<body>
${BOARD_DEFS}
<div id="sgf-card"><div id="besogo-goban"></div></div>
<script>${besogoJs}</script>
<script>
(function () {
  var el = document.getElementById('besogo-goban');
  function post(message) { parent.postMessage(message, '*'); }
  function reportHeight() {
    // The content's own height: the document's scrollHeight never drops
    // below the frame's, so the frame could never shrink to fit.
    post({ type: 'notesgraph-sgf:height', height: Math.ceil(card.getBoundingClientRect().height) });
  }
  var card = document.getElementById('sgf-card');
  new ResizeObserver(reportHeight).observe(card);

  var sgf = ${sgfLiteral};
  function fail(message) {
    card.className = 'sgf-error';
    card.textContent = message;
    post({ type: 'notesgraph-sgf:error', message: message });
    reportHeight();
  }
  if (!window.besogo) return fail('The Go board could not load.');
  var size = 19;
  try {
    var root = window.besogo.parseSgf(sgf);
    var sz = (root.props || []).filter(function (p) { return p.id === 'SZ'; })[0];
    if (sz && sz.values && sz.values[0]) size = sz.values[0];
  } catch (e) {
    return fail('This is not a valid SGF game record: ' + (e && e.message || e));
  }
  try {
    window.besogo.create(el, {
      sgf: sgf,
      size: size,
      panels: 'control+names+comment+tool+tree',
      tool: 'navOnly',
      coord: 'western',
      nowheel: true,
      maxwidth: 760,
      landratio: 175,
      minpanelswidth: 250,
      transwidth: 520
    });
  } catch (e) {
    return fail('Could not draw the Go board: ' + (e && e.message || e));
  }
  var editor = el.besogoEditor;
  if (!editor) return;
  // A game record opens on its last position; a diagram has only its root.
  editor.nextNode(-1);

  // Clicking the board only moves through the game until Edit is on, so a
  // stray click can't change the note.
  var control = el.querySelector('.besogo-control');
  if (control) {
    var edit = document.createElement('input');
    edit.type = 'button';
    edit.value = 'Edit';
    edit.className = 'sgf-edit';
    edit.title = 'Play moves, place stones and add marks';
    edit.onclick = function () {
      var on = !el.classList.contains('sgf-editing');
      el.classList.toggle('sgf-editing', on);
      edit.toggleAttribute('data-on', on);
      edit.value = on ? 'Done' : 'Edit';
      editor.setTool(on ? 'auto' : 'navOnly');
    };
    control.appendChild(edit);
  }

  // The comment's buttons go in a row of their own above its text.
  var comment = el.querySelector('.besogo-comment');
  if (comment) {
    var actions = document.createElement('div');
    actions.className = 'sgf-comment-actions';
    comment.querySelectorAll(':scope > input[type="button"]').forEach(function (button) {
      actions.appendChild(button);
    });
    comment.insertBefore(actions, comment.firstChild);
  }

  // The label tool's button shows the label it puts next ("1", or "A"),
  // not besogo's fixed "A1".
  var labelTool = el.querySelector('.besogo-tool button[title="Label"]');
  if (labelTool) {
    labelTool.classList.add('sgf-next-label');
    var labelInput = labelTool.parentNode.querySelector('input[type="text"]');
    if (labelInput) {
      labelInput.title = 'The next label';
      labelInput.placeholder = editor.getLabel();
    }
    function showLabel() {
      var next = editor.getLabel();
      var numbers = /^-?d+$/.test(next);
      var text = labelTool.querySelector('text');
      if (text) {
        var shown = next.length > 3 ? next.slice(0, 2) + '\u2026' : next;
        text.textContent = shown;
        text.setAttribute('font-size', String(shown.length === 1 ? 64 : shown.length === 2 ? 48 : 34));
        // A stone outline around it: a number put on a stone.
        if (!labelTool.querySelector('.sgf-label-ring')) {
          var ring = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          ring.setAttribute('class', 'sgf-label-ring');
          ring.setAttribute('cx', '0');
          ring.setAttribute('cy', '0');
          ring.setAttribute('r', '44');
          text.parentNode.insertBefore(ring, text);
        }
      }
      labelTool.title =
        'Label stones ' + (numbers ? '1, 2, 3' : 'A, B, C') + '; next: ' + next +
        '. Click again for ' + (numbers ? 'letters' : 'numbers') + '.';
      if (labelInput) labelInput.placeholder = next;
    }
    showLabel();
    editor.addListener(function (change) {
      if (change.label !== undefined || change.tool !== undefined) showLabel();
    });
  }

  // besogo writes an unknown rank as "(?)" after each name.
  function tidyNames() {
    el.querySelectorAll('.besogo-blackInfo, .besogo-whiteInfo').forEach(function (info) {
      info.childNodes.forEach(function (node) {
        if (node.nodeType === 3 && node.nodeValue.indexOf(' (?)') !== -1) {
          node.nodeValue = node.nodeValue.replace(' (?)', '');
        }
      });
    });
  }
  tidyNames();
  editor.addListener(tidyNames);

  var last = window.besogo.composeSgf(editor);
  editor.addListener(function (change) {
    if (!(change.treeChange || change.stoneChange || change.markupChange || change.comment !== undefined || change.gameInfo !== undefined)) return;
    var next = window.besogo.composeSgf(editor);
    if (next === last) return;
    last = next;
    post({ type: 'notesgraph-sgf:sgf', sgf: next });
  });
  reportHeight();
})();
</script>
</body>
</html>`;
}

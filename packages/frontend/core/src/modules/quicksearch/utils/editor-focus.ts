import { type EditorHost, TextSelection } from '@blocksuite/notesgraph/std';

/**
 * Notes which editor is taking the keys, before the palette does, and returns
 * a function that gives them back once the palette is gone.
 *
 * The editor keeps its own record of the selection while the palette is open,
 * but the browser's caret and highlight are lost with the focus. The record is
 * read on the way back, not on the way in, so a command that moved the
 * selection or cleared it has the last word.
 */
export function rememberEditorFocus(): () => void {
  const focused = document.activeElement;
  const host = Array.from(
    document.querySelectorAll<EditorHost>('editor-host')
  ).find(host => host.std.event.active);
  if (!host) return () => {};

  return () => {
    // The command put the focus somewhere (a dialog, a new note's title).
    const active = document.activeElement;
    if (active && active !== document.body) return;
    if (!host.isConnected) return;

    const text = host.std.selection.find(TextSelection);
    if (text) {
      if (focused instanceof HTMLElement && host.contains(focused)) {
        focused.focus({ preventScroll: true });
      }
      host.std.range.syncTextSelectionToRange(text);
    } else if (host.std.selection.value.length === 0) {
      return;
    }
    // Selected blocks have no caret, and focusing the page would give it one
    // in their place, so the editor is told directly.
    host.std.event.active = true;
  };
}

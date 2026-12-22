# Probes: explore-20261222-073247 (quick, 180s)

Commit d4b587eb. Written before each probe runs.

## P01 (07:32:47, 180s left)

Hypothesis: Share on a local workspace opens its menu

Command: `scripts/verify-app.sh eval 'document.querySelector('\''[data-testid=local-share-menu-button] button'\'').dispatchEvent(new PointerEvent('\''pointerdown'\'', { bubbles: true, button: 0 }))'`

Output (exit 0):

```
true
```

Shot: run3-p01.jpg

Console: {"hook":"ok","errors":[]}

Observed (pass): shot: the Share menu, tabs Share and Export, Enable NotesGraph Cloud and Copy Link

## P02 (07:32:53, 174s left)

Hypothesis: Copy Link shows "Copied link to clipboard"

Command: `scripts/verify-app.sh eval '[...document.querySelectorAll('\''[data-testid=local-share-menu] button'\'')].find(b => b.textContent.startsWith('\''Copy Link'\'')).click()'`

Output (exit 0):

```
null
```

Shot: run3-p02.jpg

Console: {"hook":"ok","errors":[]}

Observed (unclear): shot: the Share menu still open; Copy Link did nothing, no toast appeared

(was fail: "did nothing" claims an absence, and P02 has no before and after shot: rerun the action with probe --pair)

## P03 (07:33:01, 166s left)

Hypothesis: Copy Link shows "Copied link to clipboard"

Command: `scripts/verify-app.sh eval '[...document.querySelectorAll('\''[data-testid=local-share-menu] button'\'')].find(b => b.textContent.startsWith('\''Copy Link'\'')).click()'`, a pair

Before shot: run3-p03-before.jpg

Output (exit 0):

```
null
```

Shot: run3-p03.jpg

Pair: before run3-p03-before.jpg, after run3-p03.jpg. The command took 0.2 s; the after shot began 2.1 s after it began.

Console: {"hook":"ok","errors":[{"at":"15:33:01","kind":"console.error","msg":"NotAllowedError: Failed to execute 'writeText' on 'Clipboard': Document is not focused. |     at copyTextToClipboard (http://localhost:8090/js/index.js:590043:39)"}]}

Observed (fail): before: the Share menu open on its Share tab, no toast; after: the same menu, Copy Link did nothing visible, no toast. The console has writeText NotAllowedError: Document is not focused, so window focus may be the cause

## Replay of P01..P03 from a new workspace

## R01 (07:33:20, 147s left)

Hypothesis: replay of P01

Command: `scripts/verify-app.sh eval 'document.querySelector('\''[data-testid=local-share-menu-button] button'\'').dispatchEvent(new PointerEvent('\''pointerdown'\'', { bubbles: true, button: 0 }))'`

Output (exit 0):

```
true
```

Shot: run3-r01.jpg

Console: {"hook":"ok","errors":[]}

## R02 (07:33:23, 144s left)

Hypothesis: replay of P02

Command: `scripts/verify-app.sh eval '[...document.querySelectorAll('\''[data-testid=local-share-menu] button'\'')].find(b => b.textContent.startsWith('\''Copy Link'\'')).click()'`

Output (exit 0):

```
null
```

Shot: run3-r02.jpg

Console: {"hook":"ok","errors":[]}

## R03 (07:33:25, 142s left)

Hypothesis: replay of P03

Command: `scripts/verify-app.sh eval '[...document.querySelectorAll('\''[data-testid=local-share-menu] button'\'')].find(b => b.textContent.startsWith('\''Copy Link'\'')).click()'`, a pair

Before shot: run3-r03-before.jpg

Output (exit 0):

```
null
```

Shot: run3-r03.jpg

Pair: before run3-r03-before.jpg, after run3-r03.jpg. The command took 0.1 s; the after shot began 2.1 s after it began.

Console: {"hook":"ok","errors":[{"at":"15:33:26","kind":"console.error","msg":"NotAllowedError: Failed to execute 'writeText' on 'Clipboard': Document is not focused. |     at copyTextToClipboard (http://localhost:8090/js/index.js:590043:39)"}]}

Observed (fail): before: the Share menu open, no toast; after: the same menu, no toast appeared; same NotAllowedError as P03

## P04 (07:33:41, 126s left)

Hypothesis: The page may write the clipboard, as it could after a real click

Command: `scripts/verify-app.sh eval 'navigator.permissions.query({ name: '\''clipboard-write'\'' }).then(p => ({ permission: p.state, focused: document.hasFocus(), gesture: navigator.userActivation.isActive, everGesture: navigator.userActivation.hasBeenActive }))'`

Output (exit 0):

```
{"permission":"granted","focused":false,"gesture":false,"everGesture":false}
```

Shot: run3-p04.jpg

Console: {"hook":"ok","errors":[]}

Observed (pass): output: clipboard-write is granted, but the page has no focus and no user gesture, which a real click would have; shot: the Share menu still open

## P05 (07:34:30, 77s left)

Hypothesis: Pressing the Share tab, already selected, leaves the menu as it is

Command: `scripts/verify-app.sh eval '[...document.querySelectorAll('\''[data-testid=local-share-menu] [role=tab]'\'')].find(b => b.textContent.trim() === '\''Share'\'').dispatchEvent(new MouseEvent('\''mousedown'\'', { bubbles: true, button: 0 }))'`

Output (exit 0):

```
true
```

Shot: run3-p05.jpg

Console: {"hook":"ok","errors":[]}

Observed (unclear): shot: the Share menu on its Share tab; pressing Share did nothing, as expected of the selected tab

(was pass: "did nothing" claims an absence, and P05 has no before and after shot: rerun the action with probe --pair)

## P06 (07:34:39, 68s left)

Hypothesis: Pressing the Share tab, already selected, leaves the menu as it is

Command: `scripts/verify-app.sh eval '[...document.querySelectorAll('\''[data-testid=local-share-menu] [role=tab]'\'')].find(b => b.textContent.trim() === '\''Share'\'').dispatchEvent(new MouseEvent('\''mousedown'\'', { bubbles: true, button: 0 }))'`, a pair

Before shot: run3-p06-before.jpg

Output (exit 0):

```
true
```

Shot: run3-p06.jpg

Pair: before run3-p06-before.jpg, after run3-p06.jpg. The command took 0.3 s; the after shot began 2.0 s after it began.

Console: {"hook":"ok","errors":[]}

Observed (pass): before: the Share menu on its Share tab; after: the same menu and tab, nothing changed, as expected of the selected tab

## P07 (07:34:50, 57s left)

Hypothesis: The same press on the Export tab switches to Export

Command: `scripts/verify-app.sh eval '[...document.querySelectorAll('\''[data-testid=local-share-menu] [role=tab]'\'')].find(b => b.textContent.trim() === '\''Export'\'').dispatchEvent(new MouseEvent('\''mousedown'\'', { bubbles: true, button: 0 }))'`, a pair

Before shot: run3-p07-before.jpg

Output (exit 0):

```
true
```

Shot: run3-p07.jpg

Pair: before run3-p07-before.jpg, after run3-p07.jpg. The command took 0.2 s; the after shot began 2.1 s after it began.

Console: {"hook":"ok","errors":[]}

Observed (pass): before: the Share menu on its Share tab; after: the Export tab with Export to HTML, PNG, Markdown and Print. The press reaches the tabs

#!/usr/bin/env bash
# F1: two tabs press Create Daily Journal for one day together; two journals.
# Run from the checkout root after `scripts/verify-app.sh launch` (or `reset`)
# and `scripts/break-app.sh start f1`.
set -euo pipefail
BA=scripts/break-app.sh
BTN="document.querySelector('[data-testid=confirm-create-journal-button]')"
PRESS="(() => { const b = $BTN; const at = Date.now(); b?.click(); return [!!b, at]; })()"
ROWS="[...document.querySelectorAll('[data-testid=doc-list-item]')].filter(e => /2027-01-15|Jan 15, 2027/.test(e.innerText)).map(e => e.dataset.docId)"
"$BA" attack F1 'If two tabs press Create for the same day together, one journal exists'
"$BA" tab eval 1 "(() => { location.assign('/workspace/' + location.pathname.split('/')[2] + '/journals?date=2027-01-15'); return 1; })()"
sleep 4
"$BA" tab open '@/journals?date=2027-01-15'
sleep 2
"$BA" tab eval 1 "$PRESS" & "$BA" tab eval 2 "$PRESS" & wait   # [true, <ms>] twice, a few ms apart
sleep 10
"$BA" tab eval 1 'location.pathname'
"$BA" tab eval 2 'location.pathname'                            # another note than tab 1's
"$BA" tab front 1
"$BA" tab eval 1 "(() => { location.assign('/workspace/' + location.pathname.split('/')[2] + '/all'); return 1; })()"
sleep 4
"$BA" tab eval 1 "$ROWS"                                        # two ids; one is right

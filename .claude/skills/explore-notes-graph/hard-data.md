# Hard data for notes

Believable values that break layouts and text handling, adapted from gstack's
worst-case values (MIT) to notes. Use one value per probe. Type short ones
with `verify-app.sh type` (real key events, so input rules fire); paste long
ones with `explore-app.sh paste` or `lines`.

`type` sends one UTF-16 unit per key, so an emoji outside the basic plane
(🌻, 👩‍👩‍👧‍👦) arrives as U+FFFD marks: that is the tool, not the app. Put
emoji in with `paste` (seen 2026-12-15).

## Titles

- Long, no spaces to break on: `Benachrichtigungseinstellungenverwaltungsübersicht`
- Long with spaces (about 300 characters): `Customer Experience and Platform Reliability Engineering ` five times
- File-like: `Q4 board deck FINAL revised v7 (2).pdf`
- Padded: `Design Review` with two spaces before it and one after
- One character: `O`
- Only an emoji: `🌻`
- Empty: no title at all

## Scripts and characters

- CJK: `王小明的会议记录`, `佐藤 健太郎のメモ`, `김민준 회의록`
- RTL: `محمد عبد الرحمن`, `נועה כהן`
- Mixed direction: `تقرير Q4 Revenue النهائي`
- Emoji with joiners: `👩‍👩‍👧‍👦 Okafor family trip`, `Ana 🌻`
- Decomposed accent: `Muñoz` with `n` + U+0303
- Accents and apostrophes: `Siobhán O'Sullivan-Ní Bhriain`

## Note content

- 500 blocks: `explore-app.sh lines 500`
- One very long paragraph (2,000+ characters, no line break)
- A long URL: `https://workspace.example.test/projects/2026/q4/customer-onboarding-redesign/files?view=grid&sort=modified`
- An IDN URL: `https://bücher.example.test/katalog`
- Markdown shortcuts that should fire: `- [ ] `, `# `, `> `, `1. `
- Text that looks like markdown but is not meant to be: `2 * 3 * 4`, `#not-a-tag`

## Numbers and dates in text

- `0`, `1`, `2`, `11`, `21`, `101` (plurals: "1 note" / "2 notes")
- `1,234,567`, `2,147,483,647`, `-1,250.75`, `245%`
- `1.234.567,89 €`, `₹12,34,567.00`, `١٬٢٣٤٬٥٦٧`
- `Wednesday, 29 September 2027`, `29 de septiembre de 2027`

## Collections

- An empty workspace: `verify-app.sh reset`, then delete or skip the
  Getting Started note. Every list should have an empty state.
- One item: singular wording, no trailing divider.
- Many: 50 notes in a list, 51 tags on one note (seed small: creating
  hundreds of docs over CDP hangs the tab).
- Duplicates: two notes with the same title.

## What usually breaks

- Flex children without `min-width: 0`, fixed widths, text without
  `overflow-wrap`: long titles push buttons off screen.
- Truncation with no way to see the full value.
- Physical margins (`margin-left`) instead of logical ones: RTL text sits
  on the wrong side.
- `charAt(0)` initials split an emoji or a decomposed accent.
- Hard-coded plurals ("1 notes").

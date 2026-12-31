import { parseHTML } from 'linkedom';
import { describe, expect, test } from 'vitest';

import { type MdNode, nodeToMarkdown } from './markdown';

const md = (html: string, images = true) => {
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  return nodeToMarkdown(document.querySelector('body') as unknown as MdNode, {
    baseUrl: 'https://example.com/a/',
    images,
  });
};

describe('nodeToMarkdown', () => {
  test('headings, paragraphs and marks', () => {
    expect(
      md(
        '<h2>Title  here</h2><p>Some <b>bold </b>and <em>soft</em>\n text.</p><p>Next<br>line</p>'
      )
    ).toBe('## Title here\n\nSome **bold** and *soft* text.\n\nNext\nline');
  });

  test('links are absolute; anchors and scripts are only their text', () => {
    expect(
      md(
        '<p><a href="../b_(c)">one</a> <a href="#x">two</a> <a href="javascript:x()">three</a></p>'
      )
    ).toBe('[one](https://example.com/b_%28c%29) two three');
  });

  test('nested and numbered lists', () => {
    expect(
      md(
        '<ol start="3"><li>a</li><li><p>b</p><ul><li>c</li><li>d</li></ul></li></ol>'
      )
    ).toBe('3. a\n4. b\n   - c\n   - d');
  });

  test('quotes and code keep their lines', () => {
    expect(
      md(
        '<blockquote><p>one</p><p>two</p></blockquote><pre><code class="language-js">if (a) {\n  b*c*d;\n}\n</code></pre><p>use <code>a_*b*</code></p>'
      )
    ).toBe(
      '> one\n>\n> two\n\n```js\nif (a) {\n  b*c*d;\n}\n```\n\nuse `a_*b*`'
    );
  });

  test('tables, and one-column layout tables as text', () => {
    expect(
      md(
        '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1|2</td><td><p>x</p><p>y</p></td></tr></tbody></table>'
      )
    ).toBe('| A | B |\n| --- | --- |\n| 1\\|2 | x y |');
    expect(md('<table><tr><td><p>just text</p></td></tr></table>')).toBe(
      'just text'
    );
  });

  test('a pipe in a cell never ends it, whatever is before it', () => {
    const row = (cell: string) =>
      md(
        `<table><tr><th>A</th><th>B</th></tr><tr><td>${cell}</td><td>x</td></tr></table>`
      )
        .split('\n')
        .at(-1);
    expect(row('a\\|b')).toBe('| a\\\\\\|b | x |');
    expect(row('<code>a\\|b</code>')).toBe('| `a\\\\\\|b` | x |');
    expect(row('<code>a|b</code>')).toBe('| `a\\|b` | x |');
  });

  test('images stand on their own line, out of their link', () => {
    const html =
      '<p>before <a href="/full"><img src="/i.png" alt="A  cat"></a> after</p>';
    expect(md(html)).toBe(
      'before\n\n![A cat](https://example.com/i.png)\n\nafter'
    );
    expect(md(html, false)).toBe('before after');
  });

  test('plain text that looks like markup stays text', () => {
    expect(md('<p># not a heading</p><p>1. no [list] *here*</p>')).toBe(
      '\\# not a heading\n\n1\\. no \\[list\\] \\*here\\*'
    );
  });

  test('blocks inside inline elements stay apart', () => {
    expect(md('<span><p>one</p><p>two</p></span>')).toBe('one\n\ntwo');
  });
});

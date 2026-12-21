import type { BundledLanguageInfo, LanguageRegistration } from 'shiki';

/**
 * SGF (Smart Game Format), the file format of Go game records. shiki has no
 * grammar for it, and a code block clears a language it can't find, so a
 * block marked `sgf` needs this entry to keep its language (and with it the
 * Go board preview).
 */
const sgfGrammar: LanguageRegistration = {
  name: 'sgf',
  scopeName: 'source.sgf',
  patterns: [
    { include: '#property' },
    { include: '#value' },
    { match: ';', name: 'punctuation.separator.node.sgf' },
    { match: '[()]', name: 'punctuation.section.gametree.sgf' },
  ],
  repository: {
    property: {
      match: '[A-Z]{1,2}(?=\\s*\\[)',
      name: 'keyword.other.property.sgf',
    },
    value: {
      begin: '\\[',
      end: '\\]',
      name: 'string.quoted.other.sgf',
      patterns: [{ match: '\\\\.', name: 'constant.character.escape.sgf' }],
    },
  },
};

export const sgfLanguageInfo: BundledLanguageInfo = {
  id: 'sgf',
  name: 'SGF (Go game)',
  aliases: ['go-game'],
  import: () => Promise.resolve({ default: [sgfGrammar] }),
};

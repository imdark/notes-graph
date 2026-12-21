import test from 'ava';

import { underBlockItems } from '../controller';

test('a code item keeps its text whole, line breaks included', t => {
  t.deepEqual(
    underBlockItems([{ code: { text: '(;SZ[9]\nAB[ee])', language: 'sgf' } }]),
    [{ text: '', code: { text: '(;SZ[9]\nAB[ee])', language: 'sgf' } }]
  );
});

test('a code item may leave out its language', t => {
  t.deepEqual(underBlockItems([{ code: { text: 'echo hi' } }]), [
    { text: '', code: { text: 'echo hi' } },
  ]);
});

test('lines and code items mix', t => {
  const items = underBlockItems([
    'Board from the photo:',
    { code: { text: '(;SZ[19])', language: 'sgf' } },
  ]);
  t.is(items[0].text, 'Board from the photo:');
  t.is(items[1].code?.language, 'sgf');
});

test('an empty code item, an odd language or an overlong code is refused', t => {
  t.throws(() => underBlockItems([{ code: { text: '  ' } }]));
  t.throws(() => underBlockItems([{ code: 'text' }]));
  t.throws(() =>
    underBlockItems([{ code: { text: 'x', language: 'sgf; rm -rf' } }])
  );
  t.throws(() => underBlockItems([{ code: { text: 'x'.repeat(500_001) } }]));
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unsupportedNumbers, numbersIn, entities, classify, firstSentences } from '../src/text.js';
import { parseRss, parseAtom, parseUsgs, htmlToText } from '../src/feeds.js';
import { SOURCES } from '../src/sources.js';

test('number guard accepts numbers present in the sources, in any common form', () => {
  const src = 'The fund is worth $1,200,000 and covers 12 towns; prices rose 0.3 percent. Two officials spoke.';
  assert.deepEqual(unsupportedNumbers('It covers 12 towns and 1,200,000 dollars; prices rose 0.3%.', src), []);
  assert.deepEqual(unsupportedNumbers('two officials', src), []);
  assert.deepEqual(unsupportedNumbers('1.2 million dollars', src), []);
});

test('number guard rejects any number that is not in the sources', () => {
  const src = 'The fund covers 12 towns.';
  assert.deepEqual(unsupportedNumbers('It covers 13 towns.', src), ['13']);
  assert.deepEqual(unsupportedNumbers('In 2025 it covered 12 towns.', src), ['2025']);
  assert.deepEqual(unsupportedNumbers('three towns', src), ['three']);
  assert.ok(numbersIn('5 million').has('5000000'));
});

test('feeds: HTML is reduced to text and scripts are dropped', () => {
  const t = htmlToText('<p>Hello <b>world</b></p><script>alert(1)</script><p>Two &amp; three</p>');
  assert.equal(t, 'Hello world\n\nTwo & three');
  assert.ok(!htmlToText('&lt;script&gt;x&lt;/script&gt;ok').includes('script'));
});

test('feeds: unsafe links are dropped and images only kept where licensed', () => {
  const src = SOURCES.find((s) => s.id === 'nasa-news');
  const items = parseRss(`<rss><channel>
    <item><title>A</title><link>javascript:alert(1)</link><description>x</description></item>
    <item><title>B</title><link>https://example.org/b</link><description>y</description><enclosure url="https://example.org/b.jpg" type="image/jpeg"/></item>
  </channel></rss>`, src);
  assert.equal(items.length, 1);
  assert.equal(items[0].image, 'https://example.org/b.jpg');
  const gv = SOURCES.find((s) => s.id === 'global-voices');
  assert.equal(parseRss('<rss><item><title>B</title><link>https://e.org/b</link><enclosure url="https://e.org/b.jpg" type="image/jpeg"/></item></rss>', gv)[0].image, '');
});

test('feeds: Atom and USGS GeoJSON parse; malformed input yields nothing', () => {
  const src = SOURCES.find((s) => s.id === 'gov-uk');
  const a = parseAtom('<feed><entry><title>T &amp; U</title><link href="https://www.gov.uk/x"/><updated>2026-12-20T10:00:00Z</updated><summary>S</summary></entry></feed>', src);
  assert.equal(a[0].title, 'T & U');
  assert.equal(a[0].published, '2026-12-20T10:00:00.000Z');
  const q = SOURCES.find((s) => s.id === 'usgs-quakes');
  assert.deepEqual(parseUsgs('{not json', q), []);
  assert.deepEqual(parseUsgs({ features: [{ properties: { mag: 'x' } }] }, q), []);
});

test('entities, sections and sentence trimming', () => {
  assert.ok(entities('Officials in New Delhi met the World Health Organization on Monday.').includes('New Delhi'));
  assert.equal(classify('inflation and interest rate decision by the central bank', 'World'), 'Economy');
  assert.equal(classify('a quiet day', 'Science'), 'Science');
  assert.equal(firstSentences('One two. Three four. Five six.', 3), 'One two.');
});

test('sentences keep decimals, times and abbreviations whole', async () => {
  const { sentences } = await import('../src/text.js');
  assert.deepEqual(sentences('A magnitude 6.2 earthquake hit. Its depth was 10 km.'), ['A magnitude 6.2 earthquake hit.', 'Its depth was 10 km.']);
  assert.deepEqual(sentences('It launched at 6:02 a.m. Eastern with the U.S. Navy. Then it flew.'), ['It launched at 6:02 a.m. Eastern with the U.S. Navy.', 'Then it flew.']);
  assert.equal(firstSentences('The range is 3.5 to 3.75 percent. More text here.', 8), 'The range is 3.5 to 3.75 percent.');
});

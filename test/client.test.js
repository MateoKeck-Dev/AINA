// Client logic that must hold without a browser: stripping removed stories
// from an offline edition, and "since you were last here".
import { test } from 'node:test';
import assert from 'node:assert/strict';

const memory = { store: {}, getItem(k) { return this.store[k] ?? null; }, setItem(k, v) { this.store[k] = String(v); }, clear() { this.store = {}; } };
Object.defineProperty(globalThis, 'localStorage', { value: memory, configurable: true, writable: true });
if (!globalThis.navigator) Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
const core = await import('../public/js/core.js');

const ed = {
  stories: { a: { id: 'a', rev: 1 }, b: { id: 'b', rev: 2 }, c: { id: 'c', rev: 1 } },
  frontPage: ['a', 'b'], briefing: ['b', 'c'], scroll: ['a', 'c'], unverified: [],
  sections: [{ name: 'World', stories: ['a'] }, { name: 'Science', stories: ['c'] }],
  following: [{ term: 'x', stories: ['a'] }],
};

test('removed stories are stripped from every list of an offline edition', () => {
  const out = core.stripEdition(ed, new Set(['a']));
  assert.ok(!('a' in out.stories));
  assert.deepEqual(out.frontPage, ['b']);
  assert.deepEqual(out.scroll, ['c']);
  assert.deepEqual(out.sections.map((s) => s.name), ['Science']);
  assert.deepEqual(out.following, []);
});

test('purge removes saved copies and pending sync additions', () => {
  core.state.saved = { a: { id: 'a' }, b: { id: 'b' } };
  core.state.pending.add = [{ id: 'a' }];
  assert.equal(core.purge(['a']), 1);
  assert.deepEqual(Object.keys(core.state.saved), ['b']);
  assert.deepEqual(core.state.pending.add, []);
});

test('since you were last here: new and updated stories, from story revisions', () => {
  core.state.lastSeen = null;
  const first = core.sinceLastVisit(ed);
  assert.equal(first.first, true);
  core.markSeen(first.current);
  const next = { ...ed, stories: { ...ed.stories, b: { id: 'b', rev: 3 }, d: { id: 'd', rev: 1 } } };
  const s = core.sinceLastVisit(next);
  assert.deepEqual(s.fresh, ['d']);
  assert.deepEqual(s.updated, ['b']);
});

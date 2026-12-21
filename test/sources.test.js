import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOURCES, licenceOk, enabledSources } from '../src/sources.js';

test('every enabled source has a complete licence record that allows adaptation', () => {
  for (const s of SOURCES.filter((x) => x.enabled)) {
    assert.ok(licenceOk(s.licence), `${s.id} is enabled without a usable licence record`);
  }
});

test('mainstream publishers are listed but disabled until a licence is recorded', () => {
  for (const id of ['bbc-news', 'reuters', 'ap-news', 'guardian', 'npr']) {
    const s = SOURCES.find((x) => x.id === id);
    assert.ok(s, `${id} should be in the registry`);
    assert.equal(s.enabled, false);
    assert.equal(s.licence, null);
  }
});

test('no-derivatives licences never count as usable', () => {
  assert.equal(licenceOk({ name: 'CC BY-ND 4.0', url: 'https://creativecommons.org/licenses/by-nd/4.0/', adaptation: false, recorded: '2026-01-01' }), false);
  assert.equal(licenceOk({ name: 'x', url: 'http://insecure', adaptation: true, recorded: '2026-01-01' }), false);
  assert.equal(licenceOk(null), false);
});

test('a source switched on without a licence is still never fetched', () => {
  const s = SOURCES.find((x) => x.id === 'bbc-news');
  s.enabled = true;
  try {
    assert.ok(!enabledSources().some((x) => x.id === 'bbc-news'));
  } finally {
    s.enabled = false;
  }
});

test('source ids are unique and every source has an owner for independence checks', () => {
  const ids = SOURCES.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of SOURCES) assert.ok(s.owner && ['official', 'data', 'newsroom'].includes(s.type), s.id);
});

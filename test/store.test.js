import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../src/store.js';
import { tempDir } from './helpers.js';

test('a damaged file is set aside and never written over', async () => {
  const dir = await tempDir();
  await fs.writeFile(path.join(dir, 'library.json'), '{ this is not json');
  const logs = [];
  const store = new Store(dir, { log: (l, m) => logs.push(m) });
  assert.deepEqual(await store.read('library', { ok: true }), { ok: true });
  const files = await fs.readdir(dir);
  const aside = files.find((f) => f.startsWith('library.json.damaged-'));
  assert.ok(aside, 'damaged copy kept');
  assert.equal(await fs.readFile(path.join(dir, aside), 'utf8'), '{ this is not json');
  await store.write('library', { fresh: 1 });
  assert.equal(await fs.readFile(path.join(dir, aside), 'utf8'), '{ this is not json');
  assert.ok(logs.some((m) => m.includes('set aside')));
  await fs.rm(dir, { recursive: true, force: true });
});

test('updates to one file are serialized', async () => {
  const dir = await tempDir();
  const store = new Store(dir);
  await Promise.all(Array.from({ length: 25 }, () => store.update('counter', { n: 0 }, (d) => { d.n += 1; })));
  assert.equal((await new Store(dir).read('counter', { n: 0 })).n, 25);
  await fs.rm(dir, { recursive: true, force: true });
});

test('store names cannot escape the data directory', async () => {
  const store = new Store(await tempDir());
  assert.throws(() => store.file('../etc/passwd'));
  assert.throws(() => store.file('a/b'));
});

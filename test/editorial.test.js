// Editorial safety: controls exist only with ADMIN_TOKEN, removals reach every
// copy without depending on clocks, the public record never names removals,
// invites are hashed and revocable, and sync is opt-in and tied to sign-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { startApp, NOW } from './helpers.js';

const ADMIN = { authorization: 'Bearer editor-token-123' };

test('without ADMIN_TOKEN the editorial endpoints do not exist', async () => {
  const a = await startApp();
  for (const p of ['/api/admin/stories', '/api/admin/costs', '/api/admin/invites']) {
    assert.equal((await a.req(p, { headers: ADMIN })).status, 404);
  }
  assert.equal((await a.req('/api/admin/stories/s_00000000000000/remove', { method: 'POST', body: {}, headers: ADMIN })).status, 404);
  await a.close();
});

test('with ADMIN_TOKEN a wrong or missing token is refused', async () => {
  const a = await startApp({ env: { ADMIN_TOKEN: 'editor-token-123' } });
  assert.equal((await a.req('/api/admin/stories')).status, 401);
  assert.equal((await a.req('/api/admin/stories', { headers: { authorization: 'Bearer nope' } })).status, 401);
  assert.equal((await a.req('/api/admin/stories', { headers: ADMIN })).status, 200);
  await a.close();
});

test('corrections show on the story and in the record; lifting is recorded too', async () => {
  const a = await startApp({ env: { ADMIN_TOKEN: 'editor-token-123' } });
  const list = (await a.req('/api/admin/stories', { headers: ADMIN })).json.stories;
  const s = list.find((x) => /central bank/.test(x.headline));
  assert.equal((await a.req(`/api/admin/stories/${s.id}/correct`, { method: 'POST', body: { text: '' }, headers: ADMIN })).status, 400);
  const c = await a.req(`/api/admin/stories/${s.id}/correct`, { method: 'POST', body: { text: 'An earlier version gave the wrong committee name.' }, headers: ADMIN });
  assert.equal(c.status, 200);
  const story = (await a.req(`/api/story/${s.id}`)).json;
  assert.equal(story.corrections[0].text, 'An earlier version gave the wrong committee name.');
  const rec = (await a.req('/api/corrections')).json;
  assert.match(rec.entries[0].text, /central bank/);
  assert.equal(rec.days, 90);
  await a.req(`/api/admin/stories/${s.id}/corrections/${c.json.id}/lift`, { method: 'POST', body: {}, headers: ADMIN });
  assert.equal((await a.req(`/api/story/${s.id}`)).json.corrections, undefined);
  assert.equal((await a.req('/api/corrections')).json.entries[0].kind, 'correction-lifted');
  await a.close();
});

test('removal: gone from editions, stories, search and sync; recorded without naming it; restorable', async () => {
  const a = await startApp({ env: { ADMIN_TOKEN: 'editor-token-123' } });
  const ed = (await a.req('/api/edition', { method: 'POST', body: { profile: {} } })).json;
  const target = ed.stories[ed.frontPage[0]];
  // A reader has it saved and synced.
  await a.req('/api/sync', { method: 'PUT', body: { add: [{ id: target.id, headline: target.headline, section: target.section, label: target.label, url: target.sources[0].url }] } });
  assert.equal((await a.req('/api/sync')).json.saved.length, 1);
  // Correct it first so the record would otherwise name it.
  await a.req(`/api/admin/stories/${target.id}/correct`, { method: 'POST', body: { text: 'A detail was fixed.' }, headers: ADMIN });
  const before = (await a.req('/api/removals')).json.rev;
  assert.equal((await a.req(`/api/admin/stories/${target.id}/remove`, { method: 'POST', body: {}, headers: ADMIN })).status, 200);
  const after = (await a.req('/api/removals')).json;
  assert.ok(after.rev > before, 'a server revision, not a clock, marks the change');
  assert.ok(after.removed.includes(target.id));
  const ed2 = (await a.req('/api/edition', { method: 'POST', body: { profile: {} } })).json;
  assert.ok(!(target.id in ed2.stories));
  assert.ok(!ed2.frontPage.includes(target.id));
  const gone = await a.req(`/api/story/${target.id}`);
  assert.equal(gone.status, 404);
  assert.equal(gone.json.removed, true);
  assert.equal((await a.req('/api/sync')).json.saved.length, 0);
  // A device that tries to re-add it from an old offline copy cannot.
  await a.req('/api/sync', { method: 'PUT', body: { add: [{ id: target.id, headline: 'x' }] } });
  assert.equal((await a.req('/api/sync')).json.saved.length, 0);
  const record = JSON.stringify((await a.req('/api/corrections')).json);
  assert.ok(!record.includes(target.headline), 'the record never names a removed story');
  assert.ok(!record.includes(target.id));
  assert.match(record, /A story was removed/);
  await a.req(`/api/admin/stories/${target.id}/restore`, { method: 'POST', body: {}, headers: ADMIN });
  assert.equal((await a.req(`/api/story/${target.id}`)).status, 200);
  await a.close();
});

test('removals do not depend on the server or a device clock moving forward', async () => {
  let t = NOW;
  const a = await startApp({ env: { ADMIN_TOKEN: 'editor-token-123' }, now: () => t });
  const ed = (await a.req('/api/edition', { method: 'POST', body: { profile: {} } })).json;
  const id = ed.frontPage[1];
  const r1 = (await a.req('/api/removals')).json.rev;
  t = NOW - 86400000 * 3; // the clock jumps backwards
  await a.req(`/api/admin/stories/${id}/remove`, { method: 'POST', body: {}, headers: ADMIN });
  const r2 = (await a.req('/api/removals')).json;
  assert.ok(r2.rev > r1);
  assert.ok(r2.removed.includes(id));
  await a.close();
});

test('blocking a publisher removes its stories and the record does not name it', async () => {
  const a = await startApp({ env: { ADMIN_TOKEN: 'editor-token-123' } });
  assert.equal((await a.req('/api/admin/sources/not-a-source/block', { method: 'POST', body: {}, headers: ADMIN })).status, 404);
  await a.req('/api/admin/sources/federal-reserve/block', { method: 'POST', body: {}, headers: ADMIN });
  const ed = (await a.req('/api/edition', { method: 'POST', body: { profile: {} } })).json;
  assert.ok(!Object.values(ed.stories).some((s) => /central bank/.test(s.headline)));
  const rec = JSON.stringify((await a.req('/api/corrections')).json);
  assert.ok(!/Federal Reserve/i.test(rec));
  await a.req('/api/admin/sources/federal-reserve/unblock', { method: 'POST', body: {}, headers: ADMIN });
  const ed2 = (await a.req('/api/edition', { method: 'POST', body: { profile: {} } })).json;
  assert.ok(Object.values(ed2.stories).some((s) => /central bank/.test(s.headline)));
  await a.close();
});

test('invites: shown once, only a hash stored, last-opened date only, revocable with data deleted', async () => {
  const a = await startApp({ env: { ADMIN_TOKEN: 'editor-token-123', ACCESS_CODE: 'shared-code', SESSION_SECRET: 'x'.repeat(40), PODCAST_FEED: '1' } });
  const inv = (await a.req('/api/admin/invites', { method: 'POST', body: { label: 'Sam' }, headers: ADMIN })).json;
  assert.match(inv.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const onDisk = await fs.readFile(path.join(a.dir, 'invites.json'), 'utf8');
  assert.ok(!onDisk.includes(inv.code) && !onDisk.includes(inv.code.replace(/-/g, '')), 'the code itself is never stored');
  const listed = (await a.req('/api/admin/invites', { headers: ADMIN })).json.invites;
  assert.ok(!('hash' in listed[0]) && !('code' in listed[0]));
  // Sign in with the code, typed loosely.
  assert.equal((await a.req('/api/login', { method: 'POST', body: { code: inv.code.toLowerCase().replace(/-/g, ' ') } })).status, 200);
  assert.equal((await a.req('/api/me')).json.canSync, true);
  await a.req('/api/edition', { method: 'POST', body: { profile: {} } });
  const opened = (await a.req('/api/admin/invites', { headers: ADMIN })).json.invites[0];
  assert.equal(opened.lastOpened, '2026-12-21');
  assert.deepEqual(Object.keys(opened).sort(), ['createdAt', 'id', 'label', 'lastOpened', 'revokedAt']);
  // Sync is off until turned on.
  assert.equal((await a.req('/api/sync')).json.enabled, false);
  await a.req('/api/sync', { method: 'PUT', body: { settings: { theme: 'dark', textSize: 130, bogus: 1 }, add: [] } });
  const synced = (await a.req('/api/sync')).json;
  assert.equal(synced.enabled, true);
  assert.deepEqual(synced.settings, { theme: 'dark', textSize: 130 });
  const feed = (await a.req('/api/podcast', { method: 'POST', body: { profile: {} } })).json.url;
  const feedPath = new URL(feed).pathname;
  assert.equal((await a.req(feedPath, { cookie: false })).status, 200);
  // Revoke: the session ends, synced data and the private feed are deleted.
  assert.equal((await a.req(`/api/admin/invites/${inv.id}/revoke`, { method: 'POST', body: {}, headers: ADMIN })).status, 200);
  assert.equal((await a.req('/api/me')).status, 401);
  const sync = JSON.parse(await fs.readFile(path.join(a.dir, 'sync.json'), 'utf8'));
  assert.deepEqual(sync.readers, {});
  assert.equal((await a.req(feedPath, { cookie: false })).status, 404);
  assert.equal((await a.req('/api/login', { method: 'POST', body: { code: inv.code }, cookie: false })).status, 401);
  await a.close();
});

test('sync: switching it off deletes the synced copy; the shared code cannot sync', async () => {
  const a = await startApp({ env: { ACCESS_CODE: 'shared-code', SESSION_SECRET: 'x'.repeat(40) } });
  await a.req('/api/login', { method: 'POST', body: { code: 'shared-code' } });
  assert.equal((await a.req('/api/sync')).status, 403);
  await a.close();
  const b = await startApp();
  await b.req('/api/sync', { method: 'PUT', body: { add: [{ id: 's_0123456789abcd', headline: 'h' }] } });
  assert.equal((await b.req('/api/sync')).json.saved.length, 1);
  await b.req('/api/sync', { method: 'DELETE' });
  assert.equal((await b.req('/api/sync')).json.enabled, false);
  const data = JSON.parse(await fs.readFile(path.join(b.dir, 'sync.json'), 'utf8'));
  assert.deepEqual(data.readers, {});
  // Junk in a sync request is dropped, not stored.
  await b.req('/api/sync', { method: 'PUT', body: { add: [{ id: '../x' }, { id: 's_0123456789abcd', url: 'javascript:alert(1)', headline: 'h' }], remove: [{}] } });
  const saved = (await b.req('/api/sync')).json.saved;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].url, '');
  await b.close();
});

test('cost report counts readers and compares with the targets', async () => {
  const a = await startApp({ env: { ADMIN_TOKEN: 'editor-token-123' } });
  await a.req('/api/edition', { method: 'POST', body: { profile: {} } });
  await new Promise((r) => setTimeout(r, 30));
  const r = (await a.req('/api/admin/costs', { headers: ADMIN })).json;
  assert.equal(r.activeReaders, 1);
  assert.equal(r.targets.freePerUserMonth, 0.2);
  assert.equal(r.targets.premiumPerUserMonth, 2);
  assert.equal(r.withinFreeTarget, true);
  const active = await fs.readFile(path.join(a.dir, 'active.json'), 'utf8');
  assert.ok(!active.includes('local'), 'reader ids are hashed in the activity count');
  await a.close();
});

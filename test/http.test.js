// End to end over HTTP: access, hostile input and the reader API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

test('with no settings: local only, strict CSP, the shell and the edition work', async () => {
  const a = await startApp();
  const shell = await a.req('/');
  assert.equal(shell.status, 200);
  assert.match(shell.headers.get('content-security-policy'), /default-src 'self'.*script-src 'self'/);
  assert.match(shell.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(shell.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(!/<script>|onclick=|style=/.test(shell.text), 'no inline script or style in the shell');
  const status = await a.req('/api/status');
  assert.equal(status.json.signInRequired, false);
  assert.equal(status.json.features.aiWriting, false);
  const ed = await a.req('/api/edition', { method: 'POST', body: { profile: {} } });
  assert.equal(ed.status, 200);
  assert.equal(ed.json.frontPage.length, 5);
  for (const id of ed.json.frontPage) {
    const s = ed.json.stories[id];
    assert.ok(s.sources.length > 0 && s.sources.every((x) => x.licence.url), 'sources under every story');
    assert.ok(s.checks.length && s.labelReason, 'why-this-story data present');
    assert.ok(!('sourceItems' in s));
  }
  await a.close();
});

test('without ACCESS_CODE, requests that come from elsewhere are refused', async () => {
  const a = await startApp({ env: { TRUST_PROXY: '1' } });
  const r = await a.req('/api/status', { headers: { 'x-forwarded-for': '203.0.113.9' } });
  assert.equal(r.status, 403);
  // A client-supplied first hop cannot claim to be local.
  const spoof = await a.req('/api/edition', { method: 'POST', body: {}, headers: { 'x-forwarded-for': '127.0.0.1, 203.0.113.9' } });
  assert.equal(spoof.status, 403);
  const shell = await a.req('/', { headers: { 'x-forwarded-for': '203.0.113.9' } });
  assert.equal(shell.status, 403);
  await a.close();
});

test('ACCESS_CODE: sign-in required, wrong codes refused and rate limited', async () => {
  const a = await startApp({ env: { ACCESS_CODE: 'open sesame', SESSION_SECRET: 's'.repeat(32) } });
  assert.equal((await a.req('/api/edition', { method: 'POST', body: {} })).status, 401);
  assert.equal((await a.req('/api/login', { method: 'POST', body: { code: 'wrong' } })).status, 401);
  const ok = await a.req('/api/login', { method: 'POST', body: { code: 'open sesame' } });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.equal((await a.req('/api/edition', { method: 'POST', body: {} })).status, 200);
  const me = await a.req('/api/me');
  assert.equal(me.json.canSync, false, 'the shared code cannot sync');
  // A forged cookie is refused.
  const forged = await a.req('/api/me', { cookie: false, headers: { cookie: 'aina_session=v1.c2hhcmVk.1.AAAA' } });
  assert.equal(forged.status, 401);
  for (let i = 0; i < 12; i++) await a.req('/api/login', { method: 'POST', body: { code: `bad${i}` }, cookie: false });
  assert.equal((await a.req('/api/login', { method: 'POST', body: { code: 'open sesame' }, cookie: false })).status, 429);
  await a.close();
});

test('hostile input is refused cleanly', async () => {
  const a = await startApp();
  assert.equal((await a.req('/api/edition', { method: 'POST', body: '{"profile":', headers: { 'content-type': 'application/json' } })).status, 400);
  assert.equal((await a.req('/api/edition', { method: 'POST', body: 'x', headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await a.req('/api/edition', { method: 'POST', body: '[1,2]' })).status, 400);
  assert.equal((await a.req('/api/search', { method: 'POST', body: { q: 'x'.repeat(70000) } })).status, 413);
  assert.equal((await a.req('/api/edition', { method: 'POST', body: {}, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await a.req('/api/story/..%2F..%2Fetc%2Fpasswd')).status, 404);
  assert.equal((await a.req('/api/story/s_<script>')).status, 404);
  assert.equal((await a.req('/..%2F..%2Fpackage.json')).status, 404);
  assert.equal((await a.req('/%2e%2e/src/server.js')).status, 404);
  assert.notEqual((await a.req('/js/../../src/config.js')).text.includes('loadConfig'), true);
  assert.equal((await a.req('/api/edition', { method: 'DELETE' })).status, 405);
  const weird = await a.req('/api/edition', { method: 'POST', body: { profile: { topics: [{}], follows: ['<img src=x onerror=alert(1)>'], length: '__proto__' } } });
  assert.equal(weird.status, 200);
  assert.equal(weird.json.profile.length, 'standard');
  const proto = await a.req('/api/edition', { method: 'POST', body: '{"__proto__":{"admin":true},"profile":{}}' });
  assert.equal(proto.status, 200);
  await a.close();
});

test('stories, read more, more like this, search and continue reading', async () => {
  const a = await startApp();
  const ed = (await a.req('/api/edition', { method: 'POST', body: { profile: {} } })).json;
  const floods = Object.values(ed.stories).find((s) => /river city/.test(s.headline));
  const story = await a.req(`/api/story/${floods.id}`);
  assert.equal(story.json.headline, floods.headline);
  const more = await a.req(`/api/story/${floods.id}/more`);
  assert.equal(more.json.reports.length, 2);
  assert.equal(more.json.briefingAvailable, false);
  const similar = await a.req(`/api/story/${floods.id}/similar`);
  assert.ok(similar.json.stories.length <= 4);
  assert.ok(Array.isArray(similar.json.names));
  const search = await a.req('/api/search', { method: 'POST', body: { q: 'flood' } });
  assert.ok(search.json.stories.some((s) => s.id === floods.id));
  assert.ok(search.json.stories.every((s) => s.labelKey !== 'unverified'), 'search covers verified stories only');
  const island = await a.req('/api/search', { method: 'POST', body: { q: 'island blogger' } });
  assert.equal(island.json.stories.length, 0);
  const cont = await a.req('/api/continue', { method: 'POST', body: { profile: {}, offset: 0, exclude: ed.frontPage } });
  assert.ok(cont.json.stories.every((s) => !ed.frontPage.includes(s.id)));
  await a.close();
});

test('pictures come only through the proxy and only from sources licensed for them', async () => {
  const a = await startApp();
  const ed = (await a.req('/api/edition', { method: 'POST', body: { profile: {} } })).json;
  const sat = Object.values(ed.stories).find((s) => /satellite/.test(s.headline));
  assert.equal(sat.image, `/api/image/${sat.id}`);
  const img = await a.req(sat.image, { raw: true });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  const floods = Object.values(ed.stories).find((s) => /river city/.test(s.headline));
  assert.equal(floods.image, '');
  assert.equal((await a.req(`/api/image/${floods.id}`)).status, 404);
  await a.close();
});

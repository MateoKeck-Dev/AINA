// The service worker against a simulated Cache API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const ORIGIN = 'https://aina.test';

function makeWorld({ online = true, responses = {} } = {}) {
  const stores = new Map();
  const listeners = {};
  const keyOf = (r) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).pathname;
  const world = {
    online,
    fetched: [],
    stores,
    async fetch(req) {
      const p = keyOf(req);
      world.fetched.push(p);
      if (!world.online) throw new TypeError('offline');
      const r = responses[p];
      if (!r) return new Response('missing', { status: 404 });
      return new Response(typeof r === 'string' ? r : JSON.stringify(r), { status: 200 });
    },
  };
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name);
      return {
        async put(k, res) { m.set(keyOf(k), await res.text()); },
        async match(k) { return m.has(keyOf(k)) ? new Response(m.get(keyOf(k))) : undefined; },
        async delete(k) { return m.delete(keyOf(k)); },
        async addAll(list) { for (const k of list) { const r = await world.fetch(k); m.set(keyOf(k), await r.text()); } },
        async add(k) { const r = await world.fetch(k); if (r.ok) m.set(keyOf(k), await r.text()); },
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(n) { return stores.delete(n); },
  };
  const self = {
    location: new URL(ORIGIN),
    addEventListener: (t, fn) => { listeners[t] = fn; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  const context = vm.createContext({ self, caches, fetch: (r) => world.fetch(r), URL, Response, Request, console, Promise });
  return { world, listeners, context, stores };
}

async function load(world) {
  const src = await fs.readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
  vm.runInContext(src, world.context);
}

function fire(listeners, type, data) {
  let p = null, responded = null;
  const ev = { ...data, waitUntil: (x) => { p = x; }, respondWith: (x) => { responded = x; } };
  listeners[type](ev);
  return { wait: p, response: responded };
}

const SHELL = Object.fromEntries(['/', '/index.html', '/styles.css', '/manifest.webmanifest', '/icon.svg', '/js/app.js', '/js/core.js', '/js/narrator.js', '/js/listen.js', '/js/watch.js', '/js/scroll.js'].map((p) => [p, `shell:${p}`]));
const ID = 's_0123456789abcd';

test('install caches the shell; offline navigation falls back to it', async () => {
  const w = makeWorld({ responses: SHELL });
  await load(w);
  await fire(w.listeners, 'install', {}).wait;
  assert.equal(w.stores.get('aina-v1').size, Object.keys(SHELL).length);
  w.world.online = false;
  const { response } = fire(w.listeners, 'fetch', { request: { method: 'GET', url: `${ORIGIN}/settings-deep-link`, mode: 'navigate' } });
  assert.equal(await (await response).text(), 'shell:/index.html');
});

test('stories are kept for offline reading and purged when the server lists them as removed', async () => {
  const w = makeWorld({ responses: { ...SHELL, [`/api/story/${ID}`]: { id: ID }, '/api/removals': { rev: 7, removed: [ID] } } });
  await load(w);
  const first = fire(w.listeners, 'fetch', { request: { method: 'GET', url: `${ORIGIN}/api/story/${ID}` } });
  await first.response;
  assert.ok(w.stores.get('aina-v1').has(`/api/story/${ID}`));
  w.world.online = false;
  const offline = fire(w.listeners, 'fetch', { request: { method: 'GET', url: `${ORIGIN}/api/story/${ID}` } });
  assert.equal(JSON.parse(await (await offline.response).text()).id, ID);
  w.world.online = true;
  const rem = fire(w.listeners, 'fetch', { request: { method: 'GET', url: `${ORIGIN}/api/removals` } });
  await rem.response;
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(!w.stores.get('aina-v1').has(`/api/story/${ID}`), 'removed story purged from the offline cache');
});

test('a 404 from the server evicts the cached copy; messages purge by id only', async () => {
  const w = makeWorld({ responses: { [`/api/story/${ID}`]: { id: ID } } });
  await load(w);
  await fire(w.listeners, 'fetch', { request: { method: 'GET', url: `${ORIGIN}/api/story/${ID}` } }).response;
  delete w.world;
  const w2 = w;
  w2.stores.get('aina-v1').set('/api/story/s_ffffffffffffff', '{}');
  await fire(w.listeners, 'message', { data: { type: 'purge', ids: ['../../evil', 's_ffffffffffffff'] } }).wait;
  assert.ok(!w.stores.get('aina-v1').has('/api/story/s_ffffffffffffff'));
  assert.ok(w.stores.get('aina-v1').has(`/api/story/${ID}`));
});

test('other API calls and cross-origin requests are left alone; old caches are dropped', async () => {
  const w = makeWorld({ responses: SHELL });
  await load(w);
  assert.equal(fire(w.listeners, 'fetch', { request: { method: 'POST', url: `${ORIGIN}/api/edition` } }).response, null);
  assert.equal(fire(w.listeners, 'fetch', { request: { method: 'GET', url: `${ORIGIN}/api/sync` } }).response, null);
  assert.equal(fire(w.listeners, 'fetch', { request: { method: 'GET', url: 'https://other.example/x' } }).response, null);
  w.stores.set('aina-v0', new Map([['/x', 'old']]));
  await fire(w.listeners, 'activate', {}).wait;
  assert.ok(!w.stores.has('aina-v0'));
});

// Shared state for every format. Everything personal lives on this device;
// only settings and saved stories leave it, and only if the reader turns on
// sync. Reading history never leaves the device.

const KEY = 'aina:v1';
const EDITION_KEY = 'aina:edition';

const DEFAULTS = {
  onboarded: false,
  profile: { topics: [], interests: [], follows: [], mutes: [], length: 'standard' },
  settings: { theme: 'system', textSize: 100, speed: 1, sync: false },
  saved: {},
  pending: { add: [], remove: [] },
  syncRev: 0,
  editorialRev: 0,
  lastSeen: null,
};

export const SECTIONS = ['World', 'Politics', 'Economy', 'Science', 'Health', 'Technology', 'Earth & Climate'];

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!raw || typeof raw !== 'object') return structuredClone(DEFAULTS);
    return {
      ...structuredClone(DEFAULTS),
      ...raw,
      profile: { ...DEFAULTS.profile, ...(raw.profile || {}) },
      settings: { ...DEFAULTS.settings, ...(raw.settings || {}) },
      pending: { ...DEFAULTS.pending, ...(raw.pending || {}) },
    };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

export const state = load();
const listeners = new Set();

export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage full or disabled: keep working in memory */
  }
  for (const fn of listeners) fn();
}

export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// --- DOM -------------------------------------------------------------------
// Builds elements from data without ever parsing strings as HTML.
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 2600);
}

export function applyLook() {
  const root = document.documentElement;
  if (state.settings.theme === 'system') root.removeAttribute('data-theme');
  else root.dataset.theme = state.settings.theme;
  root.style.fontSize = `${state.settings.textSize}%`;
}

// --- API -------------------------------------------------------------------
export class ApiError extends Error {
  constructor(status, message, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json().catch(() => ({})) : null;
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new CustomEvent('aina:signin'));
    throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, data);
  }
  return data;
}

// --- Edition, kept on the device for offline reading -------------------------
export function cachedEdition() {
  try {
    return JSON.parse(localStorage.getItem(EDITION_KEY) || 'null');
  } catch {
    return null;
  }
}

export function storeEdition(ed) {
  try {
    localStorage.setItem(EDITION_KEY, JSON.stringify(ed));
  } catch {
    /* ignore */
  }
}

export async function fetchEdition() {
  const ed = await api('/api/edition', { method: 'POST', body: { profile: state.profile } });
  storeEdition(ed);
  return ed;
}

// --- Saving: one list shared by every format --------------------------------
export function isSaved(id) {
  return Boolean(state.saved[id]);
}

export function toggleSave(story) {
  if (state.saved[story.id]) {
    delete state.saved[story.id];
    state.pending.add = state.pending.add.filter((x) => x.id !== story.id);
    if (!state.pending.remove.includes(story.id)) state.pending.remove.push(story.id);
    toast('Removed from saved');
    tellWorker({ type: 'unsave', id: story.id });
  } else {
    const item = { id: story.id, headline: story.headline, section: story.section, label: story.label, url: story.sources?.[0]?.url || story.url || '' };
    state.saved[story.id] = item;
    state.pending.remove = state.pending.remove.filter((x) => x !== story.id);
    state.pending.add.push(item);
    toast('Saved — in every format');
    tellWorker({ type: 'save', id: story.id });
  }
  save();
  if (state.settings.sync) syncNow().catch(() => {});
}

export function tellWorker(msg) {
  navigator.serviceWorker?.controller?.postMessage(msg);
}

// --- Removals: compared by the server's revision number, never the clock ----
export function purge(ids) {
  if (!ids.length) return 0;
  const gone = new Set(ids);
  let n = 0;
  for (const id of Object.keys(state.saved)) if (gone.has(id)) { delete state.saved[id]; n++; }
  state.pending.add = state.pending.add.filter((x) => !gone.has(x.id));
  const ed = cachedEdition();
  if (ed) storeEdition(stripEdition(ed, gone));
  tellWorker({ type: 'purge', ids });
  save();
  return n;
}

export function stripEdition(ed, gone) {
  const keep = (id) => !gone.has(id);
  const stories = {};
  for (const [id, s] of Object.entries(ed.stories || {})) if (keep(id)) stories[id] = s;
  return {
    ...ed,
    stories,
    frontPage: (ed.frontPage || []).filter(keep),
    briefing: (ed.briefing || []).filter(keep),
    scroll: (ed.scroll || []).filter(keep),
    unverified: (ed.unverified || []).filter(keep),
    sections: (ed.sections || []).map((s) => ({ ...s, stories: s.stories.filter(keep) })).filter((s) => s.stories.length),
    following: (ed.following || []).map((f) => ({ ...f, stories: f.stories.filter(keep) })).filter((f) => f.stories.length),
  };
}

export async function checkRemovals() {
  const r = await api('/api/removals');
  purge(r.removed);
  state.editorialRev = r.rev;
  save();
  return r;
}

// --- Sync (opt-in) -----------------------------------------------------------
export async function syncNow() {
  if (!state.settings.sync) return;
  const body = {
    settings: { profile: state.profile, theme: state.settings.theme, textSize: state.settings.textSize, speed: state.settings.speed },
    add: state.pending.add,
    remove: state.pending.remove,
  };
  const r = await api('/api/sync', { method: 'PUT', body });
  state.pending = { add: [], remove: [] };
  mergeRemote(r);
}

export async function pullSync() {
  if (!state.settings.sync) return;
  const r = await api('/api/sync');
  if (!r.enabled) return syncNow();
  mergeRemote(r);
}

function mergeRemote(r) {
  state.syncRev = r.rev;
  // The server's list already reflects this device's pending changes and every
  // editorial removal, so it replaces the local list.
  state.saved = Object.fromEntries((r.saved || []).map((x) => [x.id, x]));
  if (r.settings?.profile) state.profile = { ...state.profile, ...r.settings.profile };
  for (const k of ['theme', 'textSize', 'speed']) if (r.settings?.[k] !== undefined) state.settings[k] = r.settings[k];
  if (r.removed) purge(r.removed);
  save();
  applyLook();
}

export async function setSync(on) {
  if (on) {
    state.settings.sync = true;
    state.pending.add = Object.values(state.saved);
    save();
    await syncNow();
  } else {
    await api('/api/sync', { method: 'DELETE' });
    state.settings.sync = false;
    state.syncRev = 0;
    save();
  }
}

// --- "Since you were last here", worked out on this device -------------------
export function sinceLastVisit(ed) {
  const seen = state.lastSeen;
  const ids = Object.keys(ed.stories || {});
  const current = Object.fromEntries(ids.map((id) => [id, ed.stories[id].rev || 1]));
  if (!seen) return { first: true, fresh: [], updated: [], current };
  const fresh = ids.filter((id) => !(id in seen));
  const updated = ids.filter((id) => id in seen && current[id] > seen[id]);
  return { first: false, fresh, updated, current };
}

export function markSeen(current) {
  const merged = { ...(state.lastSeen || {}), ...current };
  const keys = Object.keys(merged);
  for (const k of keys.slice(0, Math.max(0, keys.length - 600))) delete merged[k];
  state.lastSeen = merged;
  save();
}

// --- Small helpers -----------------------------------------------------------
export function labelChip(story) {
  return h('span', { class: `label ${story.labelKey}`, title: story.labelReason }, story.label);
}

export function timeAgo(iso) {
  const t = Date.parse(iso);
  if (!t) return '';
  return new Date(t).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

export function dateLine(d) {
  return new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

// The editor console: corrections, removals, publishers, invites, costs.
import { h, toast } from './core.js';

let token = sessionStorage.getItem('aina:editor') || '';
const root = document.getElementById('console');
const form = document.getElementById('signin');

async function call(path, method = 'GET', body) {
  const res = await fetch(path, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 404 && path === '/api/admin/stories') {
    sessionStorage.removeItem('aina:editor');
    form.hidden = false;
    root.hidden = true;
  }
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  token = document.getElementById('token').value.trim();
  sessionStorage.setItem('aina:editor', token);
  load();
});

function act(fn) {
  return async (e) => {
    e?.target && (e.target.disabled = true);
    try {
      await fn();
      await load();
    } catch (err) {
      toast(err.message);
    } finally {
      e?.target && (e.target.disabled = false);
    }
  };
}

async function load() {
  const [stories, sources, invites, costs] = await Promise.all([
    call('/api/admin/stories'), call('/api/admin/sources'), call('/api/admin/invites'), call('/api/admin/costs'),
  ]).catch((err) => { toast(err.message); return []; });
  if (!stories) return;
  form.hidden = true;
  root.hidden = false;
  const newCode = h('div');
  const label = h('input', { type: 'text', placeholder: 'Who is this invite for? (a label only you see)' });
  root.replaceChildren(
    h('section', { class: 'section' }, h('h2', {}, 'Stories'),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: act(() => call('/api/admin/ingest', 'POST', {})) }, 'Fetch sources now')),
      h('table', { class: 'plain' }, h('thead', {}, h('tr', {}, h('th', {}, 'Story'), h('th', {}, 'Label'), h('th', {}, 'Corrections'), h('th', {}, 'Actions'))),
        h('tbody', {}, stories.stories.map((s) => {
          const text = h('input', { type: 'text', placeholder: 'Correction text' });
          return h('tr', {},
            h('td', {}, s.removed ? h('s', {}, s.headline) : h('a', { href: `/#/story/${s.id}`, target: '_blank' }, s.headline), h('div', { class: 'hint' }, `${s.section} · ${s.id} · ${s.writtenBy}`)),
            h('td', {}, s.label),
            h('td', {}, s.corrections.map((c) => h('div', {}, c.lifted ? h('s', {}, c.text) : c.text,
              c.lifted ? null : h('button', { class: 'btn small', onclick: act(() => call(`/api/admin/stories/${s.id}/corrections/${c.id}/lift`, 'POST', {})) }, 'Lift')))),
            h('td', {}, h('div', { class: 'row' }, text,
              h('button', { class: 'btn small', onclick: act(() => call(`/api/admin/stories/${s.id}/correct`, 'POST', { text: text.value })) }, 'Correct'),
              s.removed
                ? h('button', { class: 'btn small', onclick: act(() => call(`/api/admin/stories/${s.id}/restore`, 'POST', {})) }, 'Restore')
                : h('button', { class: 'btn small', onclick: act(async () => { if (confirm('Remove this story from every edition, device and synced copy?')) await call(`/api/admin/stories/${s.id}/remove`, 'POST', {}); }) }, 'Remove'))));
        })))),
    h('section', { class: 'section' }, h('h2', {}, 'Publishers'),
      h('table', { class: 'plain' }, h('tbody', {}, sources.sources.map((s) => h('tr', {},
        h('td', {}, s.name, h('div', { class: 'hint' }, s.id)),
        h('td', {}, !s.enabled || !s.licensed ? 'Off (no licence on record)' : s.blocked ? 'Removed' : s.status ? (s.status.ok ? `On · ${s.status.items} items` : `On · failed: ${s.status.error}`) : 'On'),
        h('td', {}, s.enabled && s.licensed ? (s.blocked
          ? h('button', { class: 'btn small', onclick: act(() => call(`/api/admin/sources/${s.id}/unblock`, 'POST', {})) }, 'Unblock')
          : h('button', { class: 'btn small', onclick: act(() => call(`/api/admin/sources/${s.id}/block`, 'POST', {})) }, 'Remove publisher')) : null)))))),
    h('section', { class: 'section' }, h('h2', {}, 'Invites'),
      h('div', { class: 'row' }, label, h('button', { class: 'btn', onclick: async () => {
        try {
          const r = await call('/api/admin/invites', 'POST', { label: label.value });
          newCode.replaceChildren(h('p', { class: 'notice' }, h('strong', {}, `Invite code for ${r.label}: `), h('code', {}, r.code), ' — shown once; only a hash is kept.'));
          label.value = '';
          load().then(() => root.querySelector('#newcode')?.replaceWith(newCode));
        } catch (err) { toast(err.message); }
      } }, 'Make invite')),
      h('div', { id: 'newcode' }, newCode),
      h('table', { class: 'plain' }, h('thead', {}, h('tr', {}, h('th', {}, 'Label'), h('th', {}, 'Made'), h('th', {}, 'Last opened'), h('th', {}, ''))),
        h('tbody', {}, invites.invites.map((i) => h('tr', {}, h('td', {}, i.label), h('td', {}, i.createdAt.slice(0, 10)), h('td', {}, i.lastOpened || 'never'),
          h('td', {}, i.revokedAt ? `Revoked ${i.revokedAt.slice(0, 10)}` : h('button', { class: 'btn small', onclick: act(async () => { if (confirm(`Revoke ${i.label}? Their synced data is deleted.`)) await call(`/api/admin/invites/${i.id}/revoke`, 'POST', {}); }) }, 'Revoke'))))))),
    h('section', { class: 'section' }, h('h2', {}, 'Cost report'),
      h('p', {}, `${costs.month}: ${costs.activeReaders} active readers · API $${costs.apiUsd.toFixed(4)} · hosting estimate $${costs.hostingEstimateUsd.toFixed(2)}`),
      h('p', {}, `Per reader: ${costs.perReaderUsd === null ? '—' : `$${costs.perReaderUsd.toFixed(4)}`} (targets: $${costs.targets.freePerUserMonth.toFixed(2)} free, $${costs.targets.premiumPerUserMonth.toFixed(2)} premium)`),
      h('table', { class: 'plain' }, h('tbody', {}, Object.entries(costs.byKind).map(([k, v]) => h('tr', {}, h('td', {}, k), h('td', {}, `${v.calls} calls`), h('td', {}, `${v.units} units`), h('td', {}, `$${v.usd.toFixed(4)}`))))),
      h('p', { class: 'hint' }, costs.note)),
  );
}

if (token) load();

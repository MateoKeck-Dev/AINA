// AINA in the browser: routing, Read, stories, saved, search, settings.
import {
  state, save, h, toast, api, ApiError, applyLook, cachedEdition, fetchEdition, storeEdition, isSaved, toggleSave,
  checkRemovals, pullSync, setSync, sinceLastVisit, markSeen, labelChip, timeAgo, dateLine, SECTIONS, syncNow,
} from './core.js';
import { playClip, stopClip } from './narrator.js';

const main = document.getElementById('main');
const notices = document.getElementById('notices');
export const app = { edition: null, status: null, me: null, offline: !navigator.onLine, views: {} };

// --- Segments shared with Listen, Watch and Scroll ---------------------------
export function segmentFor(story) {
  const label = story.labelKey === 'confirmed' ? '' : ` ${story.label}.`;
  const corr = story.corrections?.length ? ` A correction has been made to this story: ${story.corrections[0].text}` : '';
  const text = `${story.script || `${story.headline}. ${story.summary}`}${label}${corr}`;
  const voiced = app.status?.features?.naturalVoice && app.status.features.naturalVoice !== 'device';
  return { kind: 'story', storyId: story.id, title: story.headline, text, audio: voiced ? `/api/voice/${story.id}` : null };
}

// --- Routing -------------------------------------------------------------------
const routes = [
  [/^#?\/?$/, () => renderRead()],
  [/^#\/story\/(s_[0-9a-f]{14})$/, (m) => renderStory(m[1])],
  [/^#\/section\/(.+)$/, (m) => renderSection(decodeURIComponent(m[1]))],
  [/^#\/listen$/, () => lazy('listen')],
  [/^#\/watch$/, () => lazy('watch')],
  [/^#\/scroll$/, () => lazy('scroll')],
  [/^#\/saved$/, () => renderSaved()],
  [/^#\/search$/, () => renderSearch()],
  [/^#\/settings$/, () => renderSettings()],
  [/^#\/welcome$/, () => renderOnboarding()],
  [/^#\/corrections$/, () => renderCorrections()],
  [/^#\/sources$/, () => renderSources()],
  [/^#\/about$/, () => renderAbout()],
  [/^#\/signin$/, () => renderSignIn()],
];

async function lazy(name) {
  const mod = await import(`./${name}.js`);
  await mod.render(main, app);
}

let leaving = null;
export function onLeave(fn) {
  leaving = fn;
}

async function route() {
  if (leaving) {
    try { leaving(); } catch { /* ignore */ }
    leaving = null;
  }
  stopClip();
  const hash = location.hash || '#/';
  const nav = hash.split('/')[1] || 'read';
  for (const a of document.querySelectorAll('[data-nav]')) {
    const on = a.dataset.nav === (['', 'story', 'section'].includes(nav) ? 'read' : nav);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  if (!state.onboarded && !['#/welcome', '#/signin', '#/about', '#/corrections', '#/sources'].includes(hash)) {
    location.replace('#/welcome');
    return;
  }
  for (const [re, fn] of routes) {
    const m = re.exec(hash);
    if (m) {
      main.replaceChildren(h('p', { class: 'loading' }, 'Loading…'));
      try {
        await fn(m);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        main.replaceChildren(h('div', { class: 'story' }, h('h1', {}, 'Something went wrong'), h('p', {}, err.message), h('p', {}, h('a', { href: '#/' }, 'Back to the front page'))));
      }
      main.focus({ preventScroll: true });
      window.scrollTo(0, 0);
      return;
    }
  }
  main.replaceChildren(h('div', { class: 'story' }, h('h1', {}, 'Not found'), h('p', {}, h('a', { href: '#/' }, 'Back to the front page'))));
}

// --- Edition loading, online and offline ---------------------------------------
export async function edition({ fresh = false } = {}) {
  if (app.edition && !fresh) return app.edition;
  if (navigator.onLine) {
    try {
      app.edition = await fetchEdition();
      app.offline = false;
      return app.edition;
    } catch (err) {
      if (err instanceof ApiError) throw err;
    }
  }
  const cached = cachedEdition();
  if (!cached) throw new Error('You are offline and no edition has been saved on this device yet.');
  app.offline = true;
  showOffline();
  app.edition = cached;
  return cached;
}

function showOffline() {
  if (document.getElementById('offline-note')) return;
  notices.append(h('div', { class: 'notice offline', id: 'offline-note' }, 'You are offline. This is the last edition saved on this device; the live edition will load when the connection returns.'));
}

window.addEventListener('offline', () => {
  app.offline = true;
  showOffline();
});
window.addEventListener('online', async () => {
  document.getElementById('offline-note')?.remove();
  app.offline = false;
  try {
    await checkRemovals();
    await pullSync();
  } catch { /* stay quiet */ }
  app.edition = null;
  toast('Back online — loading the live edition');
  route();
});

window.addEventListener('aina:signin', () => {
  if (location.hash !== '#/signin') location.hash = '#/signin';
});

// --- Story cards ---------------------------------------------------------------
export function card(s, { lead = false, showSummary = true } = {}) {
  return h('article', { class: 'card' },
    lead && s.image ? h('img', { class: 'lead-img', src: s.image, alt: '', loading: 'lazy' }) : null,
    h('div', {}, h('span', { class: 'kicker' }, s.section), labelChip(s)),
    h(lead ? 'h2' : 'h3', {}, h('a', { href: `#/story/${s.id}` }, s.headline)),
    showSummary ? h('p', { class: lead ? 'summary' : 'summary' }, s.summary) : null,
    s.corrections?.length ? h('p', { class: 'hint' }, 'Corrected') : null,
  );
}

function sinceBanner(ed) {
  const since = sinceLastVisit(ed);
  markSeen(since.current);
  if (since.first || (!since.fresh.length && !since.updated.length)) return null;
  const parts = [];
  if (since.fresh.length) parts.push(`${since.fresh.length} new ${since.fresh.length === 1 ? 'story' : 'stories'}`);
  if (since.updated.length) parts.push(`${since.updated.length} updated`);
  const first = [...since.fresh, ...since.updated].map((id) => ed.stories[id]).filter(Boolean).slice(0, 3);
  return h('div', { class: 'notice' }, h('strong', {}, 'Since you were last here: '), parts.join(', '), '.',
    first.length ? h('span', {}, ' ', ...first.flatMap((s, i) => [i ? ' · ' : '', h('a', { href: `#/story/${s.id}` }, s.headline)])) : null);
}

// --- Read: the front page --------------------------------------------------------
async function renderRead() {
  const ed = await edition();
  const S = (id) => ed.stories[id];
  const front = ed.frontPage.map(S).filter(Boolean);
  const parts = [
    h('div', { class: 'masthead' },
      h('div', { class: 'dateline' }, dateLine(ed.date)),
      h('h1', {}, app.status?.app || 'AINA'),
      h('div', { class: 'dateline' }, `${ed.totalVerified} verified ${ed.totalVerified === 1 ? 'story' : 'stories'} today · updated ${timeAgo(ed.lastIngest) || 'soon'}`)),
    sinceBanner(ed),
  ];
  if (!front.length) {
    parts.push(h('div', { class: 'story' }, h('h2', {}, 'No verified stories yet'),
      h('p', {}, ed.lastIngest ? 'The newsroom has checked its sources but nothing has passed verification today yet.' : 'The newsroom is gathering today’s reports from its open-licence sources. This takes a minute on first start.'),
      h('button', { class: 'btn', onclick: () => { app.edition = null; route(); } }, 'Check again')));
  } else {
    parts.push(h('section', { class: 'front', 'aria-label': 'Front page' },
      h('div', { class: 'lead' }, card(front[0], { lead: true })),
      h('div', { class: 'side' }, front.slice(1).map((s) => card(s)))));
  }
  if (ed.heldBack) {
    parts.push(h('p', { class: 'notice' }, `${ed.heldBack} ${ed.heldBack === 1 ? 'story was' : 'stories were'} held back because you asked for fewer about ${ed.profile.mutes.join(', ')}. `, h('a', { href: '#/settings' }, 'Change this')));
  }
  if (ed.following.length) {
    parts.push(h('section', { class: 'section' }, h('h2', {}, 'Following'),
      ...ed.following.map((f) => h('div', {}, h('h3', { class: 'sans' }, f.term), h('div', { class: 'grid' }, f.stories.map(S).filter(Boolean).map((s) => card(s, { showSummary: false })))))));
  }
  for (const sec of ed.sections) {
    parts.push(h('section', { class: 'section' }, h('h2', {}, h('a', { href: `#/section/${encodeURIComponent(sec.name)}` }, sec.name)),
      h('div', { class: 'grid' }, sec.stories.map(S).filter(Boolean).map((s) => card(s)))));
  }
  if (ed.unverified.length) {
    parts.push(h('section', { class: 'section apart', 'aria-label': 'Not yet verified' },
      h('h2', {}, 'Not yet verified'),
      h('p', { class: 'hint' }, 'Shown apart. These reports have not passed every check, so AINA does not treat them as established.'),
      h('div', { class: 'grid' }, ed.unverified.map(S).filter(Boolean).map((s) => h('div', {}, card(s, { showSummary: false }), h('p', { class: 'reason' }, s.labelReason))))));
  }
  parts.push(continueBlock(ed));
  main.replaceChildren(...parts.filter(Boolean));
}

// "Continue reading": only when asked, eight at a time, with a plain end.
function continueBlock(ed) {
  const shown = new Set([...ed.frontPage, ...ed.sections.flatMap((s) => s.stories)]);
  const wrap = h('section', { class: 'section' });
  let offset = 0;
  const list = h('div', { class: 'grid' });
  const btn = h('button', { class: 'btn', onclick: more }, 'Continue reading');
  const end = h('p', { class: 'end-mark', hidden: true }, 'That is every verified story today. You’re up to date.');
  async function more() {
    btn.disabled = true;
    try {
      const r = await api('/api/continue', { method: 'POST', body: { profile: state.profile, offset, exclude: [...shown] } });
      for (const s of r.stories) list.append(card(s));
      offset = r.nextOffset;
      if (r.end) { btn.hidden = true; end.hidden = false; }
    } catch (err) {
      toast(err.message);
    } finally {
      btn.disabled = false;
    }
  }
  if (!ed.moreAvailable) {
    end.hidden = false;
    btn.hidden = true;
  }
  wrap.append(h('h2', {}, 'The rest of today'), list, h('div', { class: 'row' }, btn), end);
  return wrap;
}

async function renderSection(name) {
  const ed = await edition();
  const sec = ed.sections.find((s) => s.name === name);
  const stories = sec ? sec.stories.map((id) => ed.stories[id]).filter(Boolean) : [];
  main.replaceChildren(h('section', { class: 'section' }, h('h2', {}, name),
    stories.length ? h('div', { class: 'grid' }, stories.map((s) => card(s))) : h('p', { class: 'muted' }, 'Nothing in this section in your edition today.'),
    h('p', {}, h('a', { href: '#/' }, '← Front page'))));
}

// --- A full story ------------------------------------------------------------------
async function loadStory(id) {
  const fromEdition = app.edition?.stories?.[id];
  try {
    return await api(`/api/story/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) throw new Error(err.body?.removed ? 'This story was removed by the editors.' : 'This story is no longer available.');
    if (fromEdition) return fromEdition;
    throw err;
  }
}

function whyPanel(s) {
  const ed = app.edition;
  const reasons = [];
  if (ed?.frontPage.includes(s.id)) reasons.push('It is one of today’s most important verified stories, so it is on everyone’s front page.');
  if (state.profile.topics.includes(s.section)) reasons.push(`You chose ${s.section} as a topic.`);
  for (const f of [...state.profile.follows, ...state.profile.interests]) {
    if (`${s.headline} ${s.summary} ${s.entities.join(' ')} ${s.topics.join(' ')}`.toLowerCase().includes(f.toLowerCase())) reasons.push(`You follow “${f}”.`);
  }
  if (!reasons.length) reasons.push('It ranked highly on importance and verification among today’s stories.');
  return h('section', { class: 'box', 'aria-label': 'Why this story?' }, h('h2', {}, 'Why this story?'),
    h('ul', {}, reasons.map((r) => h('li', {}, r))),
    h('p', {}, h('strong', {}, `${s.label}: `), s.labelReason),
    h('ul', { class: 'checks' }, s.checks.map((c) => h('li', { class: c.ok ? '' : 'no' }, c.name, c.detail ? ` (${c.detail})` : ''))),
    h('p', { class: 'hint' }, 'AINA ranks only by importance and verification and your stated choices. It never uses what you open, how long you stay, or anything else you do. Everyone gets the same words.'));
}

async function renderStory(id) {
  const s = await loadStory(id);
  const saveBtn = h('button', { class: 'btn', 'aria-pressed': String(isSaved(s.id)), onclick: () => { toggleSave(s); saveBtn.setAttribute('aria-pressed', String(isSaved(s.id))); saveBtn.textContent = isSaved(s.id) ? 'Saved' : 'Save'; } }, isSaved(s.id) ? 'Saved' : 'Save');
  const original = s.sources[0]?.url;
  const listenBtn = h('button', { class: 'btn', onclick: () => { const on = playClip(segmentFor(s)); listenBtn.textContent = on ? 'Stop' : 'Listen'; } }, 'Listen');
  const extra = h('div');
  const moreBtn = h('button', { class: 'btn', onclick: () => readMore(s, extra, moreBtn) }, 'Read more about this');
  const likeBtn = h('button', { class: 'btn', onclick: () => moreLike(s, extra, likeBtn) }, 'More like this');
  main.replaceChildren(h('article', { class: 'story' },
    h('div', {}, h('span', { class: 'kicker' }, s.section), labelChip(s)),
    h('h1', {}, s.headline),
    h('p', { class: 'meta' }, `First reported ${timeAgo(s.published)} · ${s.writtenBy === 'ai' ? 'Written by AINA’s central desk with AI from the sources below, checked for figures not in the sources' : 'In the source’s own words'}`),
    s.corrections?.length ? h('section', { class: 'box correction' }, h('h2', {}, 'Correction'), s.corrections.map((c) => h('p', {}, c.text, h('span', { class: 'hint' }, ` (${timeAgo(c.at)})`)))) : null,
    s.image ? h('img', { class: 'lead-img', src: s.image, alt: '' }) : null,
    h('p', { class: 'standfirst' }, s.summary),
    s.takeaways.length ? h('ul', { class: 'takeaways' }, s.takeaways.map((t) => h('li', {}, t))) : null,
    h('div', { class: 'body' }, s.body.map((p) => h('p', {}, p))),
    h('div', { class: 'row' }, saveBtn, listenBtn, shareBtn(s, original), original ? copyBtn(original) : null),
    h('section', { class: 'box sources', 'aria-label': 'Sources' }, h('h2', {}, 'Sources'),
      h('ol', {}, s.sources.map((src) => h('li', {}, h('a', { href: src.url, rel: 'noopener noreferrer', target: '_blank' }, src.title), h('div', { class: 'lic' }, `${src.publisher} · ${timeAgo(src.published)} · `, h('a', { href: src.licence.url, rel: 'noopener noreferrer', target: '_blank' }, src.licence.name)))))),
    whyPanel(s),
    h('div', { class: 'row' }, moreBtn, likeBtn, fewerBtn(s)),
    extra,
    h('p', {}, h('a', { href: '#/' }, '← Front page'))));
}

function shareBtn(s, url) {
  if (!navigator.share || !url) return null;
  return h('button', { class: 'btn', onclick: () => navigator.share({ title: s.headline, url }).catch(() => {}) }, 'Share');
}

function copyBtn(url) {
  return h('button', { class: 'btn', onclick: async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast('Link to the original report copied');
    } catch {
      prompt('Copy this link to the original report:', url);
    }
  } }, 'Copy link');
}

function fewerBtn(s) {
  const wrap = h('span', { class: 'row' });
  const btn = h('button', { class: 'btn', onclick: () => {
    btn.hidden = true;
    const subjects = [s.section, ...s.entities.slice(0, 4)];
    wrap.append(h('span', { class: 'hint' }, 'Fewer stories about: '), ...subjects.map((t) => h('button', { class: 'btn small', onclick: () => mute(t) }, t)));
  } }, 'See fewer like this');
  wrap.append(btn);
  return wrap;
}

export function follow(term) {
  if (!state.profile.follows.some((f) => f.toLowerCase() === term.toLowerCase())) state.profile.follows.push(term);
  state.profile.mutes = state.profile.mutes.filter((m) => m.toLowerCase() !== term.toLowerCase());
  save();
  app.edition = null;
  toast(`Following ${term}`);
  syncNow().catch(() => {});
}

export function mute(term) {
  if (!state.profile.mutes.some((f) => f.toLowerCase() === term.toLowerCase())) state.profile.mutes.push(term);
  state.profile.follows = state.profile.follows.filter((m) => m.toLowerCase() !== term.toLowerCase());
  save();
  app.edition = null;
  toast(`Fewer stories about ${term}. The front page stays the same for everyone.`);
  syncNow().catch(() => {});
}

async function readMore(s, into, btn) {
  btn.disabled = true;
  try {
    const r = await api(`/api/story/${s.id}/more`);
    into.replaceChildren(h('section', { class: 'box' }, h('h2', {}, 'Everything we hold on this story'),
      r.briefing ? h('div', {}, h('h3', { class: 'sans' }, 'Deeper briefing'), r.briefing.background.map((p) => h('p', {}, p)),
        r.briefing.whatToWatch.length ? h('div', {}, h('h4', { class: 'sans' }, 'What to watch'), h('ul', {}, r.briefing.whatToWatch.map((w) => h('li', {}, w)))) : null) : null,
      !r.briefingAvailable ? h('p', { class: 'hint' }, 'A deeper AI briefing appears here when the newsroom has an AI key. Below are the full reports.') : null,
      ...r.reports.map((rep) => h('div', {}, h('h3', { class: 'sans' }, rep.publisher), h('p', {}, h('a', { href: rep.url, target: '_blank', rel: 'noopener noreferrer' }, rep.title)), ...String(rep.text || '').split(/\n\n+/).map((p) => h('p', {}, p)))),
      r.related.length ? h('div', {}, h('h3', { class: 'sans' }, 'Earlier and related coverage'), h('div', { class: 'grid' }, r.related.map((x) => card(x, { showSummary: false })))) : null));
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false;
  }
}

async function moreLike(s, into, btn) {
  btn.disabled = true;
  try {
    const r = await api(`/api/story/${s.id}/similar`);
    into.replaceChildren(h('section', { class: 'box' }, h('h2', {}, 'More like this'),
      r.stories.length ? h('div', { class: 'grid' }, r.stories.map((x) => card(x, { showSummary: false }))) : h('p', { class: 'muted' }, 'Nothing similar today.'),
      r.names.length ? h('div', {}, h('h3', { class: 'sans' }, 'Follow a name from this story'), h('div', { class: 'chips' }, r.names.map((n) => h('button', { class: 'btn small', onclick: () => follow(n) }, `Follow ${n}`)))) : null));
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false;
  }
}

// --- Saved ---------------------------------------------------------------------
function renderSaved() {
  const items = Object.values(state.saved);
  main.replaceChildren(h('section', { class: 'story' }, h('h1', {}, 'Saved'),
    h('p', { class: 'hint' }, 'Saved in one format means saved in all. ', state.settings.sync ? 'Synced between your devices.' : 'Kept on this device.'),
    items.length ? h('ul', {}, items.map((x) => h('li', {}, h('a', { href: `#/story/${x.id}` }, x.headline), h('span', { class: 'hint' }, ` · ${x.section} · ${x.label}`)))) : h('p', { class: 'muted' }, 'Nothing saved yet.')));
}

// --- Search: today’s verified stories only; nothing is kept --------------------------
function renderSearch() {
  const results = h('div', { class: 'grid' });
  const input = h('input', { type: 'search', name: 'q', autocomplete: 'off', 'aria-label': 'Search today’s verified stories', placeholder: 'Search today’s verified stories' });
  const form = h('form', { class: 'stack', role: 'search', onsubmit: async (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (q.length < 2) return;
    try {
      const r = await api('/api/search', { method: 'POST', body: { q } });
      results.replaceChildren(...(r.stories.length ? r.stories.map((s) => card(s)) : [h('p', { class: 'muted' }, 'No verified story today matches that.')]));
    } catch (err) {
      toast(err.message);
    }
  } }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Search'));
  main.replaceChildren(h('section', { class: 'section' }, h('h2', {}, 'Search'), form,
    h('p', { class: 'hint' }, 'Searches today’s verified stories only. Nothing about what you search for is kept.'), results));
  input.focus();
}

// --- Onboarding and settings -----------------------------------------------------------
function profileForm(onDone, { full = false } = {}) {
  const p = state.profile;
  const topics = h('fieldset', {}, h('legend', {}, 'Topics'), ...SECTIONS.map((t) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'topic', value: t, checked: p.topics.includes(t) }), t)));
  const interests = h('input', { type: 'text', name: 'interests', value: p.interests.join(', '), placeholder: 'e.g. NASA, inflation, Kenya' });
  const lengths = h('fieldset', {}, h('legend', {}, 'Briefing length'),
    ...[['short', 'Short — 5 stories'], ['standard', 'Standard — 8 stories'], ['long', 'Long — 12 stories']].map(([v, l]) => h('label', { class: 'check' }, h('input', { type: 'radio', name: 'length', value: v, checked: p.length === v }), l)));
  const follows = h('input', { type: 'text', name: 'follows', value: p.follows.join(', ') });
  const mutes = h('input', { type: 'text', name: 'mutes', value: p.mutes.join(', ') });
  const list = (v) => v.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 30);
  return h('form', { class: 'stack', onsubmit: (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    state.profile.topics = fd.getAll('topic');
    state.profile.interests = list(interests.value).slice(0, 20);
    state.profile.length = fd.get('length') || 'standard';
    if (full) {
      state.profile.follows = list(follows.value);
      state.profile.mutes = list(mutes.value);
    }
    save();
    app.edition = null;
    syncNow().catch(() => {});
    onDone();
  } },
  topics,
  h('label', {}, h('span', { class: 'sans' }, 'Interests'), interests, h('p', { class: 'hint' }, 'Names, places or subjects, separated by commas. They change which stories you get first, never what the stories say.')),
  lengths,
  full ? h('label', {}, h('span', { class: 'sans' }, 'Following'), follows) : null,
  full ? h('label', {}, h('span', { class: 'sans' }, 'Fewer stories about'), mutes, h('p', { class: 'hint' }, 'These leave your sections, briefing and Scroll. The front page stays the same for everyone.')) : null,
  h('button', { class: 'btn primary', type: 'submit' }, full ? 'Save' : 'Start reading'));
}

function renderOnboarding() {
  main.replaceChildren(h('section', { class: 'story' },
    h('h1', {}, 'Welcome to AINA'),
    h('p', { class: 'standfirst' }, 'One daily edition, four ways: Read, Listen, Watch and Scroll. It ends when you’re up to date.'),
    h('p', {}, 'No infinite feed, no comments, no followers, no streaks. Every story is written once for everyone; your choices only change which stories you get and their order.'),
    profileForm(() => {
      state.onboarded = true;
      save();
      location.hash = '#/';
    })));
}

async function renderSettings() {
  const s = state.settings;
  const theme = h('select', { name: 'theme', onchange: (e) => { s.theme = e.target.value; save(); applyLook(); syncNow().catch(() => {}); } },
    ...[['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => h('option', { value: v, selected: s.theme === v }, l)));
  const size = h('select', { name: 'textSize', onchange: (e) => { s.textSize = Number(e.target.value); save(); applyLook(); syncNow().catch(() => {}); } },
    ...[90, 100, 115, 130, 150].map((v) => h('option', { value: v, selected: s.textSize === v }, `${v}%`)));
  const canSync = app.me?.canSync;
  const syncBox = h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.sync, disabled: !canSync, onchange: async (e) => {
    try {
      await setSync(e.target.checked);
      toast(e.target.checked ? 'Sync on' : 'Sync off — your synced copy was deleted');
    } catch (err) {
      e.target.checked = !e.target.checked;
      toast(err.message);
    }
  } }), 'Sync settings and saved stories between my devices');
  const podcast = h('div');
  if (app.status?.features?.podcastFeed && canSync) {
    podcast.append(h('button', { class: 'btn', onclick: async () => {
      const r = await api('/api/podcast', { method: 'POST', body: { profile: state.profile } });
      podcast.replaceChildren(h('p', {}, 'Your private feed address (do not share it): '), h('input', { type: 'text', readonly: true, value: r.url }),
        r.voice === 'device' ? h('p', { class: 'hint' }, 'Episodes will list the stories but carry no audio until the server has a voice key.') : null,
        h('button', { class: 'btn small', onclick: async () => { await api('/api/podcast', { method: 'DELETE' }); podcast.replaceChildren(h('p', {}, 'Feed switched off.')); } }, 'Switch the feed off'));
    } }, 'Get my private podcast feed'));
  }
  main.replaceChildren(h('section', { class: 'story' }, h('h1', {}, 'Settings'),
    h('h2', { class: 'sans' }, 'Your edition'),
    profileForm(() => toast('Saved. Your next edition will reflect this.'), { full: true }),
    h('h2', { class: 'sans' }, 'Look'),
    h('form', { class: 'stack' }, h('label', {}, h('span', { class: 'sans' }, 'Colour theme'), theme), h('label', {}, h('span', { class: 'sans' }, 'Reading text size'), size)),
    h('h2', { class: 'sans' }, 'Devices'),
    syncBox,
    h('p', { class: 'hint' }, canSync ? 'Off by default. Only your settings and saved stories are synced; reading history never leaves this device. Switching off deletes the synced copy.' : 'Sync needs a personal invite code.'),
    podcast,
    app.status?.signInRequired ? h('p', {}, h('button', { class: 'btn', onclick: async () => { await api('/api/logout', { method: 'POST', body: {} }); location.hash = '#/signin'; } }, 'Sign out')) : null,
    h('h2', { class: 'sans' }, 'On this device'),
    h('p', {}, h('button', { class: 'btn', onclick: () => { if (confirm('Clear everything AINA keeps on this device?')) { localStorage.clear(); location.reload(); } } }, 'Clear this device'))));
}

// --- Sign-in ----------------------------------------------------------------------
function renderSignIn() {
  const input = h('input', { type: 'password', name: 'code', autocomplete: 'current-password', required: true, 'aria-label': 'Access code' });
  const msg = h('p', { class: 'hint', role: 'alert' });
  main.replaceChildren(h('section', { class: 'story' }, h('h1', {}, 'Sign in'),
    h('p', {}, 'Enter your access code or personal invite code.'),
    h('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api('/api/login', { method: 'POST', body: { code: input.value } });
        app.me = await api('/api/me');
        location.hash = state.onboarded ? '#/' : '#/welcome';
      } catch (err) {
        msg.textContent = err.message;
      }
    } }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Sign in'), msg)));
  input.focus();
}

// --- Record, sources, about -------------------------------------------------------------
async function renderCorrections() {
  const r = await api('/api/corrections');
  main.replaceChildren(h('section', { class: 'story' }, h('h1', {}, 'Corrections and changes'),
    h('p', { class: 'hint' }, `Every correction and editorial change from the last ${r.days} days. When a story is removed the record says so without naming it.`),
    r.entries.length ? h('ul', {}, r.entries.map((e) => h('li', {}, h('span', { class: 'hint' }, `${new Date(e.at).toLocaleString()} — `), e.text))) : h('p', { class: 'muted' }, 'No corrections or changes in this period.')));
}

async function renderSources() {
  const r = await api('/api/sources');
  main.replaceChildren(h('section', { class: 'story' }, h('h1', {}, 'Sources and licences'),
    h('p', {}, 'AINA uses only sources whose licence allows reuse and adaptation. Publishers without a recorded licence are listed but switched off.'),
    h('table', { class: 'plain' }, h('thead', {}, h('tr', {}, h('th', {}, 'Source'), h('th', {}, 'Licence'), h('th', {}, 'Status'))),
      h('tbody', {}, r.sources.map((s) => h('tr', {}, h('td', {}, s.name), h('td', {}, s.licence ? h('a', { href: s.licence.url, target: '_blank', rel: 'noopener noreferrer' }, s.licence.name) : 'No licence on record'),
        h('td', {}, s.enabled ? (s.status ? (s.status.ok ? `On · ${s.status.items} items` : `On · last fetch failed`) : 'On') : 'Off')))))));
}

function renderAbout() {
  main.replaceChildren(h('section', { class: 'story' }, h('h1', {}, 'How AINA works'),
    h('p', {}, 'AINA gathers reports from open-licence sources, groups reports about the same event, checks them, and writes each story once for everyone. Your choices change which stories you get and their order — never their facts or wording.'),
    h('h2', { class: 'sans' }, 'Trust labels'),
    h('ul', {},
      h('li', {}, h('span', { class: 'label confirmed' }, 'Confirmed'), ' — two or more independent newsrooms agree and every check passes.'),
      h('li', {}, h('span', { class: 'label direct' }, 'Direct from source'), ' — an official body speaking for itself.'),
      h('li', {}, h('span', { class: 'label analysis' }, 'Analysis'), ' — interpretation rather than reporting.'),
      h('li', {}, h('span', { class: 'label data' }, 'Official data'), ' — official statistics or measurements.'),
      h('li', {}, h('span', { class: 'label unverified' }, 'Not yet verified'), ' — shown apart, with the reason.')),
    h('h2', { class: 'sans' }, 'What AINA never does'),
    h('p', {}, 'It does not measure clicks, watch time or engagement, and never uses what you open or linger on. There is no infinite feed, no comments, no followers and no streaks. AI-written text is rejected if it contains a number that is not in the sources.')));
}

// --- Start -----------------------------------------------------------------------
async function start() {
  applyLook();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  try {
    app.status = await api('/api/status');
    document.title = app.status.app;
  } catch {
    app.status = null;
  }
  if (navigator.onLine) {
    try {
      app.me = await api('/api/me');
      await checkRemovals();
      await pullSync();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        location.hash = '#/signin';
      }
    }
  }
  window.addEventListener('hashchange', route);
  route();
}

start();

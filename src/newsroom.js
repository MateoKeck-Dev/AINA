// The central newsroom: ingest -> cluster -> verify -> content library.
// Each story is written once, for everyone. Ranking inputs are importance and
// verification only; nothing here knows or cares what any reader opened.
import crypto from 'node:crypto';
import { enabledSources, sourceById, licenceOk } from './sources.js';
import { fetchSource } from './feeds.js';
import { vector, cosine, tokens, entities, classify, firstSentences } from './text.js';

export const LABELS = {
  confirmed: 'Confirmed',
  direct: 'Direct from source',
  analysis: 'Analysis',
  data: 'Official data',
  unverified: 'Not yet verified',
};

const WINDOW_HOURS = 48;
const KEEP_DAYS = 7;
const CLUSTER_THRESHOLD = 0.42;
const MIN_QUAKE_MAGNITUDE = 5.0;

export function itemVector(it) {
  return vector(`${it.title} ${it.title} ${firstSentences(it.text, 50)}`);
}

// Greedy single-pass clustering on title-weighted bag-of-words cosine.
// Measurements (earthquakes) never merge unless they are the same event URL.
export function cluster(items) {
  const clusters = [];
  for (const it of items) {
    const v = itemVector(it);
    let best = null, bestScore = 0;
    for (const c of clusters) {
      if (it.data || c.items[0].data) {
        if (c.items.some((x) => x.url === it.url)) { best = c; bestScore = 1; break; }
        continue;
      }
      const score = cosine(v, c.vec);
      if (score > bestScore) { best = c; bestScore = score; }
    }
    if (best && bestScore >= CLUSTER_THRESHOLD) {
      if (!best.items.some((x) => x.url === it.url)) best.items.push(it);
      for (const [k, n] of v) best.vec.set(k, (best.vec.get(k) || 0) + n);
    } else {
      clusters.push({ items: [it], vec: new Map(v) });
    }
  }
  return clusters.map((c) => c.items);
}

function isAnalysis(it) {
  return /^(analysis|opinion|explainer|commentary|op-ed|perspective)\b[:\s]/i.test(it.title) ||
    it.categories.some((c) => /^(opinion|analysis|commentary|editorial)$/i.test(c));
}

// Returns { label, labelKey, reason, checks }.
export function verify(items, now) {
  const sources = items.map((it) => sourceById(it.sourceId)).filter(Boolean);
  const newest = Math.max(...items.map((it) => Date.parse(it.published) || 0));
  const newsroomOwners = new Set(sources.filter((s) => s.type === 'newsroom').map((s) => s.owner));
  const allOwners = new Set(sources.map((s) => s.owner));
  const checks = [
    { name: 'Licence on record allows reuse', ok: sources.length === items.length && sources.every((s) => licenceOk(s.licence)) },
    { name: 'Links to the original report', ok: items.every((it) => /^https?:\/\//.test(it.url)) },
    { name: `Published in the last ${WINDOW_HOURS} hours`, ok: newest > 0 && now - newest < WINDOW_HOURS * 3600000 && newest - now < 3600000 },
    { name: 'Has enough text to report', ok: items.some((it) => (it.text || '').length >= 40 || it.data) },
    { name: 'Independent newsrooms reporting', ok: newsroomOwners.size >= 2, detail: `${newsroomOwners.size}` },
  ];
  const failed = checks.slice(0, 4).find((c) => !c.ok);
  let key, reason = '';
  if (failed) {
    key = 'unverified';
    reason = `Check not passed: ${failed.name.toLowerCase()}.`;
  } else if (items.some(isAnalysis)) {
    key = 'analysis';
    reason = 'This piece interprets events rather than reporting them.';
  } else if (newsroomOwners.size >= 2) {
    key = 'confirmed';
    reason = `${newsroomOwners.size} independent newsrooms report this and every check passed.`;
  } else if (sources.some((s) => s.type === 'data')) {
    key = 'data';
    reason = 'Published as official statistics or measurements.';
  } else if (sources.some((s) => s.type === 'official')) {
    key = 'direct';
    reason = allOwners.size > 1 ? 'Statements from the official bodies involved.' : 'A statement from the official body itself, not independent reporting.';
  } else {
    key = 'unverified';
    reason = 'Only one newsroom has reported this so far.';
  }
  return { labelKey: key, label: LABELS[key], reason, checks };
}

export function importance(items, verdict, now) {
  const sources = items.map((it) => sourceById(it.sourceId)).filter(Boolean);
  let score = Math.max(...sources.map((s) => ({ official: 40, data: 35, newsroom: 30 })[s.type] || 25), 25);
  const owners = new Set(sources.map((s) => s.owner)).size;
  score += Math.min(owners - 1, 3) * 12;
  const q = items.find((it) => it.data?.kind === 'earthquake')?.data;
  if (q) {
    score = 20 + Math.max(0, q.magnitude - 4.5) * 14;
    score += { yellow: 15, orange: 25, red: 35 }[q.alert] || 0;
    if (q.tsunami) score += 10;
  }
  score += { confirmed: 15, data: 5, direct: 5, analysis: 0, unverified: -30 }[verdict.labelKey];
  const newest = Math.max(...items.map((it) => Date.parse(it.published) || 0));
  if (newest) score -= Math.min(20, Math.max(0, (now - newest) / 7200000));
  return Math.round(Math.max(0, Math.min(100, score)));
}

function storyId(items) {
  const first = [...items].map((it) => it.url).sort()[0];
  return 's_' + crypto.createHash('sha256').update(first).digest('hex').slice(0, 14);
}

// The source's own words: used whenever no AI key is set, or AI text failed.
export function sourceWords(items) {
  const lead = items[0];
  const summary = firstSentences(lead.text || lead.title, 60);
  const body = [];
  for (const it of items.slice(0, 4)) {
    const src = sourceById(it.sourceId);
    const paras = (it.text || '').split(/\n\n+/).filter(Boolean).slice(0, 3);
    if (!paras.length) continue;
    body.push(...paras.map((p, i) => (i === 0 && items.length > 1 ? `${src?.name || 'Source'}: ${p}` : p)));
  }
  // Do not repeat the summary as the first paragraph.
  if (body[0] && body[0].startsWith(summary)) {
    const rest = body[0].slice(summary.length).trim();
    if (rest) body[0] = rest;
    else body.shift();
  }
  const script = `${lead.title}. ${summary}`;
  return { headline: lead.title, summary, takeaways: [], body: body.slice(0, 8), script };
}

export class Newsroom {
  constructor({ store, writer, editorial, log = () => {}, now = () => Date.now(), fetchImpl } = {}) {
    this.store = store;
    this.writer = writer;
    this.editorial = editorial;
    this.log = log;
    this.now = now;
    this.fetchImpl = fetchImpl;
    this.running = null;
  }

  async library() {
    return this.store.read('library', { stories: {}, itemIndex: {}, sourceStatus: {}, lastIngest: null, rev: 0 });
  }

  // Runs one ingest; concurrent calls share the same run.
  ingest() {
    if (!this.running) this.running = this.run().finally(() => { this.running = null; });
    return this.running;
  }

  async run() {
    const now = this.now();
    const st = await this.editorial.state();
    const sources = enabledSources(st.blockedPublishers);
    const status = {};
    const results = await Promise.all(
      sources.map(async (s) => {
        try {
          const items = await fetchSource(s, this.fetchImpl ? { fetchImpl: this.fetchImpl } : {});
          status[s.id] = { ok: true, at: new Date(now).toISOString(), items: items.length };
          return items;
        } catch (err) {
          status[s.id] = { ok: false, at: new Date(now).toISOString(), error: String(err.message).slice(0, 200) };
          this.log('warn', `ingest: ${s.id}: ${err.message}`);
          return [];
        }
      }),
    );
    let items = results.flat().filter((it) => {
      const t = Date.parse(it.published);
      if (it.data?.kind === 'earthquake' && it.data.magnitude < MIN_QUAKE_MAGNITUDE && !it.data.alert && !it.data.tsunami) return false;
      return !t || now - t < WINDOW_HOURS * 3600000;
    });
    // Newest first, so clusters lead with the latest report.
    items.sort((a, b) => (Date.parse(b.published) || 0) - (Date.parse(a.published) || 0));

    const lib = await this.library();
    const groups = cluster(items);
    let written = 0;
    for (const group of groups) {
      const known = group.map((it) => lib.itemIndex[it.url]).find(Boolean);
      const id = known || this.matchExisting(lib, group) || storyId(group);
      const prev = lib.stories[id];
      // Keep every source the story already had, add the new ones.
      const merged = [...group];
      for (const s of prev?.sourceItems || []) if (!merged.some((m) => m.url === s.url)) merged.push(s);
      const sameSources = prev && prev.sourceItems.length === merged.length && merged.every((m) => prev.sourceItems.some((p) => p.url === m.url));
      const verdict = verify(merged, now);
      if (sameSources) {
        Object.assign(prev, { label: verdict.label, labelKey: verdict.labelKey, labelReason: verdict.reason, checks: verdict.checks, importance: importance(merged, verdict, now) });
        continue;
      }
      lib.stories[id] = await this.writeStory(id, merged, verdict, prev, now);
      for (const it of merged) lib.itemIndex[it.url] = id;
      written++;
    }
    // Forget stories older than a week.
    for (const [id, s] of Object.entries(lib.stories)) {
      if (now - Date.parse(s.published) > KEEP_DAYS * 86400000) {
        delete lib.stories[id];
        for (const it of s.sourceItems) delete lib.itemIndex[it.url];
      }
    }
    lib.sourceStatus = status;
    lib.lastIngest = new Date(now).toISOString();
    lib.rev = (lib.rev || 0) + 1;
    await this.store.write('library', lib);
    this.log('info', `ingest: ${items.length} items, ${groups.length} clusters, ${written} stories written`);
    return { items: items.length, clusters: groups.length, written };
  }

  matchExisting(lib, group) {
    if (group[0].data) return null;
    const v = itemVector(group[0]);
    let best = null, score = 0;
    for (const s of Object.values(lib.stories)) {
      if (s.data) continue;
      const sc = cosine(v, vector(`${s.sourceItems[0].title} ${s.sourceItems[0].title} ${firstSentences(s.sourceItems[0].text, 50)}`));
      if (sc > score) { best = s.id; score = sc; }
    }
    return score >= CLUSTER_THRESHOLD + 0.1 ? best : null;
  }

  async writeStory(id, items, verdict, prev, now) {
    const sources = items.map((it) => {
      const src = sourceById(it.sourceId);
      return { sourceId: it.sourceId, publisher: src.name, owner: src.owner, type: src.type, title: it.title, url: it.url, published: it.published, licence: { name: src.licence.name, url: src.licence.url }, text: it.text };
    });
    let words = null, aiRejected = null;
    const ai = await this.writer?.writeStory(sources);
    if (ai && !ai.rejected) words = ai;
    if (ai?.rejected) aiRejected = ai.reason;
    const writtenBy = words ? 'ai' : 'source';
    if (!words) words = sourceWords(items);
    const all = `${words.headline} ${words.summary} ${words.body.join(' ')}`;
    const lead = items.find((it) => sourceById(it.sourceId)?.section) || items[0];
    const section = lead.data?.kind === 'earthquake' ? 'Earth & Climate' : classify(all, sourceById(lead.sourceId)?.section || 'World');
    return {
      id,
      rev: (prev?.rev || 0) + 1,
      headline: words.headline,
      summary: words.summary,
      takeaways: words.takeaways,
      body: words.body,
      script: words.script,
      writtenBy,
      ...(aiRejected ? { aiRejected } : {}),
      section,
      topics: [...new Set([section, ...items.flatMap((it) => it.categories)])].slice(0, 8),
      entities: entities(`${items.map((it) => it.title).join('. ')}. ${items.map((it) => it.text).join(' ')}`),
      label: verdict.label,
      labelKey: verdict.labelKey,
      labelReason: verdict.reason,
      checks: verdict.checks,
      importance: importance(items, verdict, now),
      published: new Date(Math.min(...items.map((it) => Date.parse(it.published) || now))).toISOString(),
      updated: new Date(now).toISOString(),
      geo: items.find((it) => it.geo)?.geo || null,
      data: items.find((it) => it.data)?.data || null,
      image: items.find((it) => it.image)?.image || '',
      sources: sources.map(({ text, ...s }) => ({ ...s, excerpt: firstSentences(text || '', 40) })),
      sourceItems: items,
    };
  }
}

// What readers receive: no raw source text beyond excerpts.
export function publicStory(s) {
  if (!s) return null;
  const { sourceItems, ...rest } = s;
  return { ...rest, image: s.image ? `/api/image/${s.id}` : '' };
}

export function storyText(s) {
  return `${s.headline} ${s.summary} ${s.takeaways.join(' ')} ${s.body.join(' ')} ${s.entities.join(' ')}`;
}

export function similarStories(story, pool, n = 4) {
  const v = vector(storyText(story));
  return pool
    .filter((s) => s.id !== story.id)
    .map((s) => ({ s, score: cosine(v, vector(storyText(s))) }))
    .filter((x) => x.score > 0.12)
    .sort((a, b) => b.score - a.score || b.s.importance - a.s.importance)
    .slice(0, n)
    .map((x) => x.s);
}

export { tokens };

// Reader, editorial, podcast and sync routes.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError, sendText } from './http.js';
import { buildEdition, continueReading, todays, cleanProfile, matches } from './edition.js';
import { publicStory, similarStories, storyText } from './newsroom.js';
import { introText, OUTRO, segmentText } from './voice.js';
import { SOURCES, licenceOk } from './sources.js';
import { vector, cosine, tokens } from './text.js';
import { newInviteCode, normalizeCode, sha256 } from './auth.js';
import { cleanText } from './editorial.js';

const ID = /^s_[0-9a-f]{14}$/;

export function readerRoutes(router, ctx) {
  const { newsroom, editorial, voice, writer, costs, store, cfg } = ctx;
  const now = () => (ctx.now ? ctx.now() : Date.now());

  async function day() {
    const [lib, st] = await Promise.all([newsroom.library(), editorial.state()]);
    return { lib, st };
  }

  async function story(id) {
    if (!ID.test(id)) throw new HttpError(404, 'No such story.');
    const { lib, st } = await day();
    const s = editorial.apply(lib.stories[id], st);
    if (!s) throw new HttpError(404, 'This story is not available.', { removed: Boolean(st.removed[id]) });
    return { s, lib, st };
  }

  router.add('POST', '/api/edition', 'reader', async ({ body, reader }) => {
    const { lib, st } = await day();
    costs.active(reader.id).catch(() => {});
    return buildEdition({ lib, st, editorial, profile: body.profile, now: now() });
  });

  router.add('POST', '/api/continue', 'reader', async ({ body }) => {
    const { lib, st } = await day();
    return continueReading({ lib, st, editorial, profile: body.profile, now: now(), offset: body.offset, exclude: Array.isArray(body.exclude) ? body.exclude : [] });
  });

  router.add('GET', '/api/story/:id', 'reader', async ({ params }) => publicStory((await story(params.id)).s));

  // "Read more about this": everything the newsroom holds on the story.
  router.add('GET', '/api/story/:id/more', 'reader', async ({ params }) => {
    const { s, lib, st } = await story(params.id);
    const all = Object.values(lib.stories).map((x) => editorial.apply(x, st)).filter(Boolean);
    const related = similarStories(s, all, 6);
    let briefing = null;
    if (writer.enabled) {
      const cache = await store.read('briefings', {});
      const k = `${s.id}:${s.rev}`;
      briefing = cache[k] || null;
      if (!briefing) {
        briefing = await writer.deeperBriefing(s, related.slice(0, 3));
        if (briefing) await store.update('briefings', {}, (c) => {
          c[k] = briefing;
          const keys = Object.keys(c);
          for (const old of keys.slice(0, Math.max(0, keys.length - 500))) delete c[old];
        });
      }
    }
    return {
      story: publicStory(s),
      reports: (lib.stories[s.id].sourceItems || []).map((it) => ({ publisher: s.sources.find((x) => x.url === it.url)?.publisher || it.sourceId, title: it.title, url: it.url, published: it.published, text: it.text })),
      related: related.map(publicStory),
      briefing,
      briefingAvailable: writer.enabled,
    };
  });

  // "More like this": up to four similar stories, and names to follow.
  router.add('GET', '/api/story/:id/similar', 'reader', async ({ params }) => {
    const { s, lib, st } = await story(params.id);
    const { verified } = todays(lib, st, editorial, now());
    return { stories: similarStories(s, verified, 4).map(publicStory), names: s.entities.slice(0, 6) };
  });

  // Search today's verified stories only. Nothing about the query is kept.
  router.add('POST', '/api/search', 'reader', async ({ body }) => {
    const q = cleanText(body.q, 120);
    if (q.length < 2) return { query: q, stories: [] };
    const { lib, st } = await day();
    const { verified } = todays(lib, st, editorial, now());
    const qv = vector(q);
    const qt = tokens(q);
    const hits = verified
      .map((s) => {
        const tv = vector(storyText(s));
        let score = cosine(qv, tv);
        if (matches(s, q)) score += 1;
        if (qt.length && qt.every((t) => tv.has(t))) score += 0.5;
        return { s, score };
      })
      .filter((x) => x.score > 0.15)
      .sort((a, b) => b.score - a.score || b.s.importance - a.s.importance)
      .slice(0, 20)
      .map((x) => publicStory(x.s));
    return { query: q, stories: hits };
  });

  router.add('GET', '/api/corrections', 'reader', async () => {
    const st = await editorial.state();
    return { days: 90, entries: editorial.publicRecord(st) };
  });

  // Removals as a revision-numbered list: devices purge by revision, not clock.
  router.add('GET', '/api/removals', 'reader', async () => {
    const st = await editorial.state();
    return { rev: st.rev, removed: Object.keys(st.removed) };
  });

  router.add('GET', '/api/sources', 'reader', async () => {
    const lib = await newsroom.library();
    const st = await editorial.state();
    return {
      lastIngest: lib.lastIngest,
      sources: SOURCES.map((s) => ({
        id: s.id, name: s.name, type: s.type, url: s.url,
        enabled: s.enabled && licenceOk(s.licence) && !st.blockedPublishers.includes(s.id),
        licence: s.licence ? { name: s.licence.name, url: s.licence.url } : null,
        status: lib.sourceStatus?.[s.id] || null,
      })),
    };
  });

  // Narration rundown for this reader's briefing.
  router.add('POST', '/api/rundown', 'reader', async ({ body }) => {
    const { lib, st } = await day();
    const ed = buildEdition({ lib, st, editorial, profile: body.profile, now: now() });
    const segments = [
      { kind: 'intro', title: 'Welcome', text: introText(ed.date, cfg.appName) },
      ...ed.briefing.map((id) => ({ kind: 'story', storyId: id, title: ed.stories[id].headline, text: segmentText(ed.stories[id]) })),
      { kind: 'outro', title: 'You are up to date', text: OUTRO },
    ];
    for (const seg of segments) {
      seg.audio = voice.provider === 'device' ? null : `/api/voice/${seg.kind === 'story' ? seg.storyId : seg.kind}?date=${ed.date}`;
    }
    return { date: ed.date, provider: voice.provider, downloadable: voice.provider !== 'device', segments, stories: ed.stories, briefing: ed.briefing };
  });

  async function segmentFor(name, date) {
    if (name === 'intro') return introText(/^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date(now()).toISOString().slice(0, 10), cfg.appName);
    if (name === 'outro') return OUTRO;
    return segmentText((await story(name)).s);
  }

  router.add('GET', '/api/voice/:name', 'reader', async ({ params, query, res }) => {
    const text = await segmentFor(params.name, query.get('date'));
    const key = await voice.voice(text);
    if (!key) throw new HttpError(404, 'No server voice for this segment; the device voice will read it.');
    res.writeHead(200, { 'Content-Type': voice.ext === 'mp3' ? 'audio/mpeg' : 'audio/wav', 'Cache-Control': 'private, max-age=86400' });
    res.end(await voice.read(key));
  });

  router.add('POST', '/api/episode', 'reader', async ({ body, res }) => {
    if (voice.provider === 'device') throw new HttpError(404, 'Downloadable audio needs a server voice (OPENAI_API_KEY or ELEVENLABS_API_KEY).');
    const { lib, st } = await day();
    const ed = buildEdition({ lib, st, editorial, profile: body.profile, now: now() });
    const audio = await episodeAudio(ed);
    res.writeHead(200, {
      'Content-Type': voice.ext === 'mp3' ? 'audio/mpeg' : 'audio/wav',
      'Content-Disposition': `attachment; filename="${cfg.appName.replace(/[^\w-]/g, '')}-briefing-${ed.date}.${voice.ext}"`,
      'Cache-Control': 'no-store',
    });
    res.end(audio);
  });

  async function episodeAudio(ed) {
    const texts = [introText(ed.date, cfg.appName), ...ed.briefing.map((id) => segmentText(ed.stories[id])), OUTRO];
    const keys = [];
    for (const t of texts) {
      const k = await voice.voice(t);
      if (k) keys.push(k);
    }
    if (!keys.length) throw new HttpError(503, 'Narration is not available right now.');
    return voice.join(keys);
  }
  ctx.episodeAudio = episodeAudio;

  // Pictures come only from sources whose licence covers them, through this
  // proxy so the page's Content-Security-Policy can stay 'self'.
  router.add('GET', '/api/image/:id', 'reader', async ({ params, res }) => {
    const { s, lib } = await story(params.id);
    const raw = lib.stories[s.id];
    const src = raw.sourceItems.find((it) => it.image);
    if (!src || !SOURCES.find((x) => x.id === src.sourceId)?.images) throw new HttpError(404, 'No picture.');
    const dir = path.join(cfg.dataDir, 'images');
    const file = path.join(dir, `${crypto.createHash('sha256').update(src.image).digest('hex').slice(0, 32)}`);
    let data, type;
    try {
      const meta = JSON.parse(await fs.readFile(`${file}.json`, 'utf8'));
      data = await fs.readFile(file);
      type = meta.type;
    } catch {
      const r = await (ctx.fetchImpl || fetch)(src.image, { signal: AbortSignal.timeout(15000), redirect: 'follow' });
      type = String(r.headers.get('content-type') || '').split(';')[0].trim();
      if (!r.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) throw new HttpError(404, 'No picture.');
      data = Buffer.from(await r.arrayBuffer());
      if (data.length > 3 * 1024 * 1024) throw new HttpError(404, 'No picture.');
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(file, data);
      await fs.writeFile(`${file}.json`, JSON.stringify({ type }));
    }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "default-src 'none'" });
    res.end(data);
  });
}

// ---------------------------------------------------------------------------
// Sync: opt-in, per signed-in reader, settings and saved stories only.
// Conflicts are resolved by server revision numbers, never device clocks.

const SYNC_EMPTY = { readers: {} };
const MAX_SAVED = 300;

export function syncRoutes(router, ctx) {
  const { store, editorial } = ctx;

  function ensure(reader) {
    if (reader.kind === 'shared') throw new HttpError(403, 'Sync needs a personal invite code, so your saved stories are yours alone.');
  }

  async function view(readerId) {
    const [data, st] = await Promise.all([store.read('sync', SYNC_EMPTY), editorial.state()]);
    const rec = data.readers[readerId];
    if (!rec) return { enabled: false, rev: 0, editorialRev: st.rev };
    // Removed stories leave every synced copy, whatever is stored.
    const saved = rec.saved.filter((x) => !st.removed[x.id]);
    return { enabled: true, rev: rec.rev, settings: rec.settings, saved, editorialRev: st.rev, removed: Object.keys(st.removed) };
  }

  router.add('GET', '/api/sync', 'reader', async ({ reader }) => {
    ensure(reader);
    return view(reader.id);
  });

  router.add('PUT', '/api/sync', 'reader', async ({ reader, body }) => {
    ensure(reader);
    const st = await editorial.state();
    await store.update('sync', SYNC_EMPTY, (data) => {
      const rec = (data.readers[reader.id] ||= { rev: 0, settings: {}, saved: [] });
      if (body.settings && typeof body.settings === 'object') rec.settings = cleanSettings(body.settings);
      const remove = new Set((Array.isArray(body.remove) ? body.remove : []).filter((x) => typeof x === 'string' && ID.test(x)));
      rec.saved = rec.saved.filter((x) => !remove.has(x.id) && !st.removed[x.id]);
      for (const a of Array.isArray(body.add) ? body.add.slice(0, MAX_SAVED) : []) {
        const item = cleanSaved(a);
        if (!item || st.removed[item.id] || rec.saved.some((x) => x.id === item.id)) continue;
        rec.saved.unshift(item);
      }
      rec.saved = rec.saved.slice(0, MAX_SAVED);
      rec.rev += 1;
    });
    return view(reader.id);
  }, 256 * 1024);

  router.add('DELETE', '/api/sync', 'reader', async ({ reader }) => {
    ensure(reader);
    await store.update('sync', SYNC_EMPTY, (data) => {
      delete data.readers[reader.id];
    });
    return { enabled: false };
  });
}

function cleanSettings(s) {
  const out = {};
  if (s.profile) out.profile = cleanProfile(s.profile);
  if (['light', 'dark', 'system'].includes(s.theme)) out.theme = s.theme;
  if ([90, 100, 115, 130, 150].includes(s.textSize)) out.textSize = s.textSize;
  if ([0.75, 1, 1.25, 1.5, 1.75, 2].includes(s.speed)) out.speed = s.speed;
  return out;
}

function cleanSaved(a) {
  if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !ID.test(a.id)) return null;
  const url = typeof a.url === 'string' && /^https?:\/\//.test(a.url) ? a.url.slice(0, 500) : '';
  return { id: a.id, headline: cleanText(a.headline, 200), section: cleanText(a.section, 40), label: cleanText(a.label, 40), url };
}

// ---------------------------------------------------------------------------
// Private podcast feed of each reader's daily briefing.

export function podcastToken(cfg, readerId) {
  return crypto.createHmac('sha256', cfg.sessionSecret).update(`podcast:${readerId}`).digest('base64url').slice(0, 32);
}

function xml(s) {
  return String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
}

export function podcastRoutes(router, ctx) {
  const { cfg, store, newsroom, editorial, voice, auth } = ctx;
  const now = () => (ctx.now ? ctx.now() : Date.now());
  if (!cfg.podcastFeed) return;

  router.add('POST', '/api/podcast', 'reader', async ({ reader, body, req }) => {
    if (reader.kind === 'shared') throw new HttpError(403, 'A private feed needs a personal invite code.');
    const profile = cleanProfile(body.profile);
    await store.update('podcast', { readers: {} }, (d) => {
      d.readers[reader.id] = { profile };
    });
    const base = cfg.publicUrl || `http://${req.headers.host}`;
    return { url: `${base}/podcast/${podcastToken(cfg, reader.id)}/feed.xml`, voice: voice.provider };
  });

  router.add('DELETE', '/api/podcast', 'reader', async ({ reader }) => {
    await store.update('podcast', { readers: {} }, (d) => {
      delete d.readers[reader.id];
    });
    return { ok: true };
  });

  async function readerFor(token) {
    const d = await store.read('podcast', { readers: {} });
    for (const [id, rec] of Object.entries(d.readers)) {
      const t = podcastToken(cfg, id);
      if (t.length === token.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(token))) {
        if (id.startsWith('inv_')) {
          const inv = (await store.read('invites', { invites: [] })).invites.find((i) => i.id === id);
          if (!inv || inv.revokedAt) return null;
          await auth.touch(id);
        }
        return { id, profile: rec.profile };
      }
    }
    return null;
  }

  // Feeds are fetched by podcast apps without cookies: the token is the key.
  router.add('GET', '/podcast/:token/feed.xml', 'public', async ({ params, res, req }) => {
    const r = await readerFor(params.token);
    if (!r) throw new HttpError(404, 'Not found.');
    const [lib, st] = await Promise.all([newsroom.library(), editorial.state()]);
    const ed = buildEdition({ lib, st, editorial, profile: r.profile, now: now() });
    const base = cfg.publicUrl || `http://${req.headers.host}`;
    const desc = ed.briefing.map((id, i) => `${i + 1}. ${ed.stories[id].headline} (${ed.stories[id].label})`).join('\n');
    const enclosure = voice.provider === 'device' ? '' : `<enclosure url="${xml(`${base}/podcast/${params.token}/${ed.date}.${voice.ext}`)}" type="${voice.ext === 'mp3' ? 'audio/mpeg' : 'audio/wav'}" length="0"/>`;
    const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
<channel>
<title>${xml(cfg.appName)} — your daily briefing</title>
<link>${xml(base)}</link>
<description>${xml('Stay informed, not addicted. A private feed: do not share its address.')}</description>
<language>en</language>
<itunes:block>Yes</itunes:block>
<item>
<title>${xml(`Briefing for ${ed.date}`)}</title>
<guid isPermaLink="false">${xml(`${params.token.slice(0, 8)}-${ed.date}-${ed.libraryRev}-${ed.editorialRev}`)}</guid>
<pubDate>${new Date(now()).toUTCString()}</pubDate>
<description>${xml(desc || 'No verified stories yet today.')}</description>
${enclosure}
</item>
</channel>
</rss>`;
    sendText(res, 200, body, 'application/rss+xml; charset=utf-8', { 'X-Robots-Tag': 'noindex' });
  });

  router.add('GET', '/podcast/:token/:file', 'public', async ({ params, res }) => {
    const r = await readerFor(params.token);
    if (!r || !/^\d{4}-\d{2}-\d{2}\.(mp3|wav)$/.test(params.file)) throw new HttpError(404, 'Not found.');
    if (voice.provider === 'device') throw new HttpError(404, 'Not found.');
    const [lib, st] = await Promise.all([newsroom.library(), editorial.state()]);
    const ed = buildEdition({ lib, st, editorial, profile: r.profile, now: now() });
    const audio = await ctx.episodeAudio(ed);
    res.writeHead(200, { 'Content-Type': voice.ext === 'mp3' ? 'audio/mpeg' : 'audio/wav', 'Content-Length': audio.length, 'Cache-Control': 'private, no-store' });
    res.end(audio);
  });
}

// ---------------------------------------------------------------------------
// Editorial controls. These routes exist only when ADMIN_TOKEN is set.

export function adminRoutes(router, ctx) {
  const { store, newsroom, editorial, costs } = ctx;
  const now = () => (ctx.now ? ctx.now() : Date.now());

  router.add('GET', '/api/admin/stories', 'admin', async () => {
    const [lib, st] = await Promise.all([newsroom.library(), editorial.state()]);
    return {
      editorialRev: st.rev,
      stories: Object.values(lib.stories)
        .sort((a, b) => Date.parse(b.published) - Date.parse(a.published))
        .map((s) => ({
          id: s.id, headline: s.headline, section: s.section, label: s.label, importance: s.importance, published: s.published,
          writtenBy: s.writtenBy, removed: Boolean(st.removed[s.id]),
          corrections: (st.corrections[s.id] || []).map(({ id, text, at, lifted }) => ({ id, text, at, lifted: Boolean(lifted) })),
          sources: s.sources.map((x) => ({ sourceId: x.sourceId, publisher: x.publisher, url: x.url })),
        })),
    };
  });

  async function known(id) {
    if (!ID.test(id)) throw new HttpError(404, 'No such story.');
    const lib = await newsroom.library();
    if (!lib.stories[id]) throw new HttpError(404, 'No such story.');
    return lib.stories[id];
  }

  router.add('POST', '/api/admin/stories/:id/correct', 'admin', async ({ params, body }) => {
    const s = await known(params.id);
    try {
      return await editorial.correct(s.id, s.headline, body.text);
    } catch (err) {
      throw new HttpError(400, err.message);
    }
  });

  router.add('POST', '/api/admin/stories/:id/corrections/:cid/lift', 'admin', async ({ params }) => {
    await known(params.id);
    try {
      return await editorial.liftCorrection(params.id, params.cid);
    } catch (err) {
      throw new HttpError(404, err.message);
    }
  });

  router.add('POST', '/api/admin/stories/:id/remove', 'admin', async ({ params }) => {
    if (!ID.test(params.id)) throw new HttpError(404, 'No such story.');
    const e = await editorial.remove(params.id);
    // Remove it from every synced copy too.
    await store.update('sync', SYNC_EMPTY, (data) => {
      for (const rec of Object.values(data.readers)) {
        const before = rec.saved.length;
        rec.saved = rec.saved.filter((x) => x.id !== params.id);
        if (rec.saved.length !== before) rec.rev += 1;
      }
    });
    return { ok: true, changed: Boolean(e) };
  });

  router.add('POST', '/api/admin/stories/:id/restore', 'admin', async ({ params }) => {
    if (!ID.test(params.id)) throw new HttpError(404, 'No such story.');
    const e = await editorial.restore(params.id);
    return { ok: true, changed: Boolean(e) };
  });

  router.add('GET', '/api/admin/sources', 'admin', async () => {
    const [lib, st] = await Promise.all([newsroom.library(), editorial.state()]);
    return {
      sources: SOURCES.map((s) => ({
        id: s.id, name: s.name, type: s.type, enabled: s.enabled, licensed: licenceOk(s.licence),
        blocked: st.blockedPublishers.includes(s.id), status: lib.sourceStatus?.[s.id] || null,
      })),
    };
  });

  router.add('POST', '/api/admin/sources/:id/block', 'admin', async ({ params }) => {
    try {
      const e = await editorial.blockPublisher(params.id);
      return { ok: true, changed: Boolean(e) };
    } catch (err) {
      throw new HttpError(404, err.message);
    }
  });

  router.add('POST', '/api/admin/sources/:id/unblock', 'admin', async ({ params }) => {
    const e = await editorial.unblockPublisher(params.id);
    return { ok: true, changed: Boolean(e) };
  });

  router.add('GET', '/api/admin/invites', 'admin', async () => {
    const d = await store.read('invites', { invites: [] });
    return { invites: d.invites.map(({ hash, ...rest }) => rest) };
  });

  // The code is returned once, here. Only its hash is stored.
  router.add('POST', '/api/admin/invites', 'admin', async ({ body }) => {
    const label = cleanText(body.label, 80) || 'Reader';
    const code = newInviteCode();
    const inv = { id: `inv_${crypto.randomBytes(8).toString('hex')}`, label, hash: sha256(normalizeCode(code)), createdAt: new Date(now()).toISOString(), lastOpened: null, revokedAt: null };
    await store.update('invites', { invites: [] }, (d) => {
      d.invites.push(inv);
    });
    const { hash, ...rest } = inv;
    return { ...rest, code, note: 'This code is shown once. Only a hash of it is kept.' };
  });

  router.add('POST', '/api/admin/invites/:id/revoke', 'admin', async ({ params }) => {
    let found = false;
    await store.update('invites', { invites: [] }, (d) => {
      const inv = d.invites.find((i) => i.id === params.id);
      if (inv && !inv.revokedAt) {
        inv.revokedAt = new Date(now()).toISOString();
        found = true;
      }
    });
    if (!found) throw new HttpError(404, 'No such active invite.');
    // Revoking deletes the reader's synced data and private feed.
    await store.update('sync', SYNC_EMPTY, (d) => {
      delete d.readers[params.id];
    });
    await store.update('podcast', { readers: {} }, (d) => {
      delete d.readers[params.id];
    });
    return { ok: true };
  });

  router.add('GET', '/api/admin/costs', 'admin', async () => costs.report());

  router.add('POST', '/api/admin/ingest', 'admin', async () => newsroom.ingest());
}

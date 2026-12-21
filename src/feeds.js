// Feed reading without dependencies: RSS 2.0, Atom and USGS GeoJSON.
// The parser is deliberately forgiving about structure and strict about
// output: every field is plain text, every link is http(s).

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…' };

export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function unCdata(s) {
  return String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

// HTML to plain text: drop scripts/styles, keep paragraph breaks.
export function htmlToText(html) {
  let s = unCdata(html);
  // Feeds often entity-encode their HTML; decode once if it looks that way.
  if (/&lt;\/?[a-z]/i.test(s)) s = decodeEntities(s);
  s = s
    .replace(/<(script|style|iframe|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, '\n\n')
    .replace(/<[^>]*>/g, ' ');
  s = decodeEntities(s);
  return s
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n');
}

function tag(block, name) {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i');
  const m = re.exec(block);
  return m ? m[1] : '';
}

function attr(block, tagName, attrName, where = () => true) {
  const re = new RegExp(`<${tagName}\\b([^>]*)/?>`, 'gi');
  let m;
  while ((m = re.exec(block))) {
    const attrs = parseAttrs(m[1]);
    if (where(attrs) && attrs[attrName]) return attrs[attrName];
  }
  return '';
}

function parseAttrs(s) {
  const out = {};
  const re = /([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(s))) out[m[1].toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? '');
  return out;
}

export function safeUrl(u) {
  try {
    const url = new URL(String(u).trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
  } catch {
    return '';
  }
}

function date(s) {
  const t = Date.parse(htmlToText(s));
  return Number.isFinite(t) ? new Date(t).toISOString() : '';
}

const MAX_TEXT = 6000;

function clean(item, source) {
  const title = htmlToText(item.title).slice(0, 300);
  const text = htmlToText(item.text).slice(0, MAX_TEXT);
  const url = safeUrl(item.url);
  if (!title || !url) return null;
  return {
    sourceId: source.id,
    title,
    text,
    url,
    published: item.published || '',
    categories: (item.categories || []).map((c) => htmlToText(c).slice(0, 60)).filter(Boolean).slice(0, 8),
    image: source.images ? safeUrl(item.image || '') : '',
    geo: item.geo || null,
    data: item.data || null,
  };
}

export function parseRss(xml, source) {
  const items = [];
  const re = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(xml)) && items.length < 100) {
    const b = m[1];
    const cats = [];
    const cre = /<category\b[^>]*>([\s\S]*?)<\/category>/gi;
    let c;
    while ((c = cre.exec(b))) cats.push(c[1]);
    const encoded = tag(b, 'content:encoded');
    const it = clean(
      {
        title: tag(b, 'title'),
        text: tag(b, 'description') || encoded,
        url: htmlToText(tag(b, 'link')) || htmlToText(tag(b, 'guid')),
        published: date(tag(b, 'pubDate') || tag(b, 'dc:date')),
        categories: cats,
        image:
          attr(b, 'media:content', 'url', (a) => !a.medium || a.medium === 'image') ||
          attr(b, 'media:thumbnail', 'url') ||
          attr(b, 'enclosure', 'url', (a) => /^image\//.test(a.type || '')),
      },
      source,
    );
    if (it) items.push(it);
  }
  return items;
}

export function parseAtom(xml, source) {
  const items = [];
  const re = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let m;
  while ((m = re.exec(xml)) && items.length < 100) {
    const b = m[1];
    const cats = [];
    const cre = /<category\b([^>]*)\/?>/gi;
    let c;
    while ((c = cre.exec(b))) {
      const a = parseAttrs(c[1]);
      if (a.term || a.label) cats.push(a.label || a.term);
    }
    const it = clean(
      {
        title: tag(b, 'title'),
        text: tag(b, 'summary') || tag(b, 'content'),
        url: attr(b, 'link', 'href', (a) => !a.rel || a.rel === 'alternate'),
        published: date(tag(b, 'published') || tag(b, 'updated')),
        categories: cats,
      },
      source,
    );
    if (it) items.push(it);
  }
  return items;
}

export function parseUsgs(json, source) {
  let data;
  try {
    data = typeof json === 'string' ? JSON.parse(json) : json;
  } catch {
    return [];
  }
  const items = [];
  for (const f of (data && Array.isArray(data.features) ? data.features : []).slice(0, 100)) {
    const p = f && f.properties;
    const coords = f && f.geometry && Array.isArray(f.geometry.coordinates) ? f.geometry.coordinates : null;
    if (!p || typeof p.mag !== 'number' || !p.place || !p.time) continue;
    const mag = Math.round(p.mag * 10) / 10;
    const depth = coords && typeof coords[2] === 'number' ? Math.round(coords[2]) : null;
    const when = new Date(p.time).toISOString();
    const parts = [`A magnitude ${mag} earthquake was recorded ${p.place}.`];
    if (depth !== null) parts.push(`Its depth was ${depth} km.`);
    if (p.tsunami === 1) parts.push('The event was flagged for possible tsunami information.');
    if (typeof p.felt === 'number' && p.felt > 0) parts.push(`${p.felt} people reported feeling it to USGS.`);
    if (p.alert) parts.push(`USGS PAGER alert level: ${p.alert}.`);
    const it = clean(
      {
        title: `Magnitude ${mag} earthquake ${p.place}`,
        text: parts.join(' '),
        url: p.url,
        published: when,
        categories: ['earthquake'],
        geo: coords ? { lon: coords[0], lat: coords[1], place: String(p.place).slice(0, 120) } : null,
        data: { kind: 'earthquake', magnitude: mag, depthKm: depth, alert: p.alert || null, tsunami: p.tsunami === 1 },
      },
      source,
    );
    if (it) items.push(it);
  }
  return items;
}

export function parseFeed(body, source) {
  if (source.kind === 'usgs-geojson') return parseUsgs(body, source);
  if (source.kind === 'atom' || /<feed\b[^>]*xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/.test(body)) return parseAtom(body, source);
  return parseRss(body, source);
}

// Fetch with a timeout and a size cap. fetchImpl is injectable for tests.
export async function fetchSource(source, { fetchImpl = fetch, timeoutMs = 15000, maxBytes = 5 * 1024 * 1024 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(source.url, {
      signal: ctl.signal,
      headers: { 'User-Agent': 'AINA-news-reader/0.1 (+open-licence feeds only)', Accept: 'application/rss+xml, application/atom+xml, application/xml, application/json;q=0.9, */*;q=0.5' },
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const len = Number(res.headers.get('content-length') || 0);
    if (len > maxBytes) throw new Error('feed too large');
    const text = await res.text();
    if (text.length > maxBytes) throw new Error('feed too large');
    return parseFeed(text, source);
  } finally {
    clearTimeout(timer);
  }
}

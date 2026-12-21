// Test helpers. The feed bodies below are test fixtures only: they exist to
// exercise the parser and pipeline and are never shown by the app.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build } from '../src/server.js';

export const NOW = Date.parse('2026-12-21T12:00:00Z');
const iso = (hoursAgo) => new Date(NOW - hoursAgo * 3600000).toISOString();
const rfc = (hoursAgo) => new Date(NOW - hoursAgo * 3600000).toUTCString();

export const FEEDS = {
  'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson': JSON.stringify({
    type: 'FeatureCollection',
    features: [
      { properties: { mag: 6.2, place: '40 km SW of Testville, Fixtureland', time: NOW - 3 * 3600000, url: 'https://earthquake.usgs.gov/earthquakes/eventpage/test0001', alert: 'orange', tsunami: 0, felt: 120 }, geometry: { coordinates: [140.1, 35.2, 10] } },
      { properties: { mag: 4.6, place: '10 km N of Small, Fixtureland', time: NOW - 2 * 3600000, url: 'https://earthquake.usgs.gov/earthquakes/eventpage/test0002', alert: null, tsunami: 0 }, geometry: { coordinates: [10, 10, 33] } },
    ],
  }),
  'https://www.nasa.gov/news-release/feed/': `<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>t</title>
    <item><title>Test fixture: agency launches a weather satellite</title><link>https://www.nasa.gov/test/launch</link><pubDate>${rfc(5)}</pubDate>
      <description><![CDATA[<p>The agency launched its satellite at 6:02 a.m. carrying 4 instruments.</p><p>The mission will last 10 years.</p><script>alert(1)</script>]]></description>
      <media:content url="https://www.nasa.gov/test/launch.jpg" medium="image"/></item>
    <item><title>Old fixture item</title><link>https://www.nasa.gov/test/old</link><pubDate>${rfc(100)}</pubDate><description>Too old to use.</description></item>
    <item><title>Bad link fixture</title><link>javascript:alert(1)</link><pubDate>${rfc(1)}</pubDate><description>Should be dropped.</description></item>
  </channel></rss>`,
  'https://www.federalreserve.gov/feeds/press_all.xml': `<rss version="2.0"><channel>
    <item><title>Test fixture: central bank holds interest rate steady</title><link>https://www.federalreserve.gov/test/rates</link><pubDate>${rfc(4)}</pubDate>
      <description>The committee decided to maintain the target range for the federal funds rate at 3.5 to 3.75 percent.</description></item>
  </channel></rss>`,
  'https://www.gov.uk/search/news-and-communications.atom': `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
    <entry><title>Test fixture: minister announces flood defence funding</title><link rel="alternate" href="https://www.gov.uk/test/flood"/><updated>${iso(6)}</updated>
      <summary>The government will spend &#163;200 million on flood defences in 12 towns, the minister said.</summary></entry>
    <entry><title>Analysis: what the fixture budget means</title><link href="https://www.gov.uk/test/analysis"/><updated>${iso(7)}</updated>
      <summary>An explanation of the fixture budget and its likely effects on households across the country.</summary></entry>
  </feed>`,
  'https://globalvoices.org/feed/': `<rss version="2.0"><channel>
    <item><title>Test fixture: river city floods after record rainfall</title><link>https://globalvoices.org/test/floods</link><pubDate>${rfc(3)}</pubDate>
      <description>Heavy rainfall flooded the river city on Sunday, forcing 3,000 residents to leave their homes, local officials said.</description></item>
    <item><title>Test fixture: blogger profile from a small island</title><link>https://globalvoices.org/test/island</link><pubDate>${rfc(8)}</pubDate>
      <description>A profile of an island blogger writing about local fishing traditions and their history.</description></item>
  </channel></rss>`,
  'https://en.wikinews.org/w/index.php?title=Special:NewsFeed&feed=atom&categories=Published&namespace=0&count=30': `<feed xmlns="http://www.w3.org/2005/Atom">
    <entry><title>Test fixture: record rainfall floods river city, residents leave homes</title><link href="https://en.wikinews.org/wiki/Test_floods"/><published>${iso(2)}</published>
      <summary>Record rainfall flooded the river city, and 3,000 residents left their homes, officials in the river city said.</summary></entry>
  </feed>`,
  'https://www.bls.gov/feed/bls_latest.rss': `<rss version="2.0"><channel>
    <item><title>Test fixture: consumer prices rose 0.3 percent in November</title><link>https://www.bls.gov/test/cpi</link><pubDate>${rfc(5)}</pubDate>
      <description>The Consumer Price Index rose 0.3 percent in November on a seasonally adjusted basis, the bureau reported.</description></item>
  </channel></rss>`,
  'https://www.nih.gov/news-releases/feed.xml': `<rss version="2.0"><channel>
    <item><title>Test fixture: study links sleep and memory in older adults</title><link>https://www.nih.gov/test/sleep</link><pubDate>${rfc(9)}</pubDate>
      <description>Researchers found that older adults who slept 7 hours performed better on memory tests, the institute said.</description></item>
  </channel></rss>`,
};

// A stand-in for fetch: feeds above, a picture, and the paid AI and voice APIs.
export function fakeFetch({ claude, tts, calls = [] } = {}) {
  return async (url, opts = {}) => {
    url = String(url);
    calls.push({ url, opts });
    if (url === 'https://api.anthropic.com/v1/messages') {
      const body = JSON.parse(opts.body);
      const out = claude ? claude(body) : { stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }], usage: { input_tokens: 10, output_tokens: 5 } };
      return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url === 'https://api.openai.com/v1/audio/speech' || url.startsWith('https://api.elevenlabs.io/')) {
      if (tts) return tts(url, opts);
      const text = JSON.parse(opts.body).input || JSON.parse(opts.body).text;
      return new Response(Buffer.concat([Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00', 'latin1'), Buffer.from(`FAKE-MP3-FRAMES:${text}`.padEnd(200, '.'))]), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    }
    if (url === 'https://www.nasa.gov/test/launch.jpg') {
      return new Response(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }
    if (url in FEEDS) return new Response(FEEDS[url], { status: 200 });
    return new Response('nope', { status: 500 });
  };
}

export async function tempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'aina-test-'));
}

export async function startApp({ env = {}, fetchImpl = fakeFetch(), now = () => NOW, ingest = true, execImpl } = {}) {
  const dir = await tempDir();
  const quiet = () => {};
  const { server, ctx } = await build({ env: { DATA_DIR: dir, INGEST_INTERVAL_MINUTES: '0', NODE_ENV: 'production', ...env }, fetchImpl, now, logger: quiet, execImpl });
  ctx.fetchImpl = fetchImpl;
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  if (ingest) await ctx.newsroom.ingest();
  const jar = { cookie: '' };
  async function req(p, { method = 'GET', body, headers = {}, raw = false, cookie = true } = {}) {
    const res = await fetch(base + p, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie && jar.cookie ? { cookie: jar.cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set && cookie) jar.cookie = set.split(';')[0];
    if (raw) return res;
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, headers: res.headers, json, text };
  }
  return {
    base, ctx, server, dir, req, jar,
    async close() {
      await new Promise((r) => server.close(r));
      await new Promise((r) => setTimeout(r, 20));
      await ctx.store.idle();
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}

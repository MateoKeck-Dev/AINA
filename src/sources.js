// The source registry. A source may be enabled only when its licence is
// recorded here and that licence allows reuse and adaptation. Mainstream
// publisher feeds are listed but disabled until a licence is on record;
// test/sources.test.js fails if one is switched on without it.
//
// kind:  how the feed is read (rss, atom, usgs-geojson)
// type:  official  - a government body speaking for itself  -> "Direct from source"
//        data      - official statistics or measurements      -> "Official data"
//        newsroom  - independent reporting                    -> counts towards "Confirmed"
// owner: who controls the newsroom; two sources with the same owner are not independent.
// images: whether the licence also covers the feed's pictures.

const OGL3 = { name: 'Open Government Licence v3.0', url: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/', adaptation: true, recorded: '2026-12-21' };
const USPD = (url) => ({ name: 'Public domain (work of the U.S. federal government, 17 U.S.C. §105)', url, adaptation: true, recorded: '2026-12-21' });
const CCBY = (v, url) => ({ name: `Creative Commons Attribution ${v}`, url, adaptation: true, recorded: '2026-12-21' });

export const SOURCES = [
  {
    id: 'usgs-quakes',
    name: 'U.S. Geological Survey — earthquakes M4.5+ (past day)',
    owner: 'usgs',
    type: 'data',
    kind: 'usgs-geojson',
    url: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson',
    section: 'Earth & Climate',
    licence: USPD('https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits'),
    images: false,
    enabled: true,
  },
  {
    id: 'nasa-news',
    name: 'NASA news releases',
    owner: 'nasa',
    type: 'official',
    kind: 'rss',
    url: 'https://www.nasa.gov/news-release/feed/',
    section: 'Science',
    licence: USPD('https://www.nasa.gov/nasa-brand-center/images-and-media/'),
    images: true,
    enabled: true,
  },
  {
    id: 'federal-reserve',
    name: 'Federal Reserve press releases',
    owner: 'federal-reserve',
    type: 'official',
    kind: 'rss',
    url: 'https://www.federalreserve.gov/feeds/press_all.xml',
    section: 'Economy',
    licence: USPD('https://www.federalreserve.gov/disclaimer.htm'),
    images: false,
    enabled: true,
  },
  {
    id: 'bls-latest',
    name: 'U.S. Bureau of Labor Statistics — latest releases',
    owner: 'bls',
    type: 'data',
    kind: 'rss',
    url: 'https://www.bls.gov/feed/bls_latest.rss',
    section: 'Economy',
    licence: USPD('https://www.bls.gov/opub/copyright-information.htm'),
    images: false,
    enabled: true,
  },
  {
    id: 'nih-news',
    name: 'National Institutes of Health news releases',
    owner: 'nih',
    type: 'official',
    kind: 'rss',
    url: 'https://www.nih.gov/news-releases/feed.xml',
    section: 'Health',
    licence: USPD('https://www.nih.gov/web-policies-notices'),
    images: false,
    enabled: true,
  },
  {
    id: 'state-dept',
    name: 'U.S. Department of State press releases',
    owner: 'state-dept',
    type: 'official',
    kind: 'rss',
    url: 'https://www.state.gov/rss-feed/press-releases/feed/',
    section: 'World',
    licence: USPD('https://www.state.gov/copyright-information/'),
    images: false,
    enabled: true,
  },
  {
    id: 'gov-uk',
    name: 'GOV.UK news and communications',
    owner: 'uk-government',
    type: 'official',
    kind: 'atom',
    url: 'https://www.gov.uk/search/news-and-communications.atom',
    section: 'Politics',
    licence: OGL3,
    images: false,
    enabled: true,
  },
  {
    id: 'global-voices',
    name: 'Global Voices',
    owner: 'global-voices',
    type: 'newsroom',
    kind: 'rss',
    url: 'https://globalvoices.org/feed/',
    section: 'World',
    licence: CCBY('3.0', 'https://globalvoices.org/about/global-voices-attribution-policy/'),
    images: false,
    enabled: true,
  },
  {
    id: 'wikinews',
    name: 'Wikinews (English)',
    owner: 'wikinews',
    type: 'newsroom',
    kind: 'atom',
    url: 'https://en.wikinews.org/w/index.php?title=Special:NewsFeed&feed=atom&categories=Published&namespace=0&count=30',
    section: 'World',
    licence: CCBY('2.5', 'https://creativecommons.org/licenses/by/2.5/'),
    images: false,
    enabled: true,
  },

  // Mainstream publishers: kept in the registry, disabled until a licence
  // permitting reuse and adaptation is recorded.
  ...[
    ['bbc-news', 'BBC News', 'bbc', 'https://feeds.bbci.co.uk/news/rss.xml'],
    ['reuters', 'Reuters', 'thomson-reuters', 'https://www.reuters.com/arc/outboundfeeds/news-sitemap/'],
    ['ap-news', 'Associated Press', 'associated-press', 'https://apnews.com/hub/ap-top-news'],
    ['guardian', 'The Guardian', 'guardian-media-group', 'https://www.theguardian.com/world/rss'],
    ['npr', 'NPR', 'npr', 'https://feeds.npr.org/1001/rss.xml'],
    ['dw', 'Deutsche Welle', 'deutsche-welle', 'https://rss.dw.com/rdf/rss-en-all'],
    ['al-jazeera', 'Al Jazeera', 'al-jazeera', 'https://www.aljazeera.com/xml/rss/all.xml'],
    // CC BY-ND / BY-NC-ND forbid adaptation, so these stay off even though they carry a CC licence.
    ['the-conversation', 'The Conversation (CC BY-ND — no adaptation)', 'the-conversation', 'https://theconversation.com/global/articles.atom'],
    ['propublica', 'ProPublica (CC BY-NC-ND — no adaptation)', 'propublica', 'https://www.propublica.org/feeds/propublica/main'],
  ].map(([id, name, owner, url]) => ({
    id,
    name,
    owner,
    type: 'newsroom',
    kind: url.endsWith('.atom') ? 'atom' : 'rss',
    url,
    section: 'World',
    licence: null,
    images: false,
    enabled: false,
  })),
];

// A licence record is usable only if it is complete and allows adaptation.
export function licenceOk(licence) {
  return Boolean(
    licence &&
      typeof licence.name === 'string' && licence.name.length > 3 &&
      typeof licence.url === 'string' && /^https:\/\//.test(licence.url) &&
      licence.adaptation === true &&
      /^\d{4}-\d{2}-\d{2}$/.test(licence.recorded || ''),
  );
}

export function enabledSources(blockedPublishers = []) {
  const blocked = new Set(blockedPublishers);
  return SOURCES.filter((s) => s.enabled && licenceOk(s.licence) && !blocked.has(s.id));
}

export function sourceById(id) {
  return SOURCES.find((s) => s.id === id) || null;
}

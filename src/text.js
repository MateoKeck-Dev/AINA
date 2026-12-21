// Language helpers shared by clustering, sections, search and the number guard.

const STOP = new Set(
  ('a an and are as at be been but by for from has have he her his how i in into is it its new of on or our over said says she ' +
    'that the their them they this to up was we were what when where which who will with would you your after before about ' +
    'also than then there these those more most some such not no can could may might must should all any each other out ' +
    'one two three first last year years today week day time us u.s mr ms dr')
    .split(/\s+/),
);

export function tokens(text) {
  return String(text)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOP.has(t) && !/^\d+$/.test(t))
    .map(stem);
}

function stem(t) {
  if (t.length > 5 && t.endsWith('ies')) return t.slice(0, -3) + 'y';
  if (t.length > 4 && t.endsWith('es') && !t.endsWith('ses')) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  return t;
}

export function vector(text) {
  const v = new Map();
  for (const t of tokens(text)) v.set(t, (v.get(t) || 0) + 1);
  return v;
}

export function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (const [k, x] of a) {
    na += x * x;
    const y = b.get(k);
    if (y) dot += x * y;
  }
  for (const y of b.values()) nb += y * y;
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

// Capitalised word runs that are not sentence openers: people, places, bodies.
const NOT_NAMES = new Set('The A An This That These Those In On At For And But Its It He She They We Our Their His Her Magnitude Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December N S E W NE NW SE SW NNE ENE ESE SSE SSW WSW WNW NNW Test'.split(' '));

export function entities(text, limit = 8) {
  const counts = new Map();
  for (const sentence of sentences(text)) {
    const raw = sentence.split(/\s+/).filter(Boolean);
    const words = raw.map((w) => w.replace(/^["“‘(]+|[.,;:!?)"”’]+$/g, ''));
    const breaks = raw.map((w) => /[,;:!?)"”]$|[.](?!\w)$/.test(w));
    let run = [];
    const JOIN = /^(of|the|and|de|von|for)$/;
    const flush = () => {
      while (run.length && (NOT_NAMES.has(run[0]) || JOIN.test(run[0]))) run.shift();
      while (run.length && (NOT_NAMES.has(run[run.length - 1]) || JOIN.test(run[run.length - 1]))) run.pop();
      if (run.length) {
        const name = run.join(' ').replace(/['’]s$/, '');
        if (name.length >= 3 && !(run.length === 1 && STOP.has(name.toLowerCase()))) counts.set(name, (counts.get(name) || 0) + 1);
      }
      run = [];
    };
    words.forEach((w, i) => {
      const cap = /^[A-Z][a-zA-Z'’-]*$/.test(w) && !(i === 0 && !/^[A-Z]{2,}$/.test(w) && w.length < 4);
      const joiner = run.length && /^(of|the|and|de|von|for)$/.test(w) && i + 1 < words.length && /^[A-Z]/.test(words[i + 1]);
      if ((cap && !(i === 0 && NOT_NAMES.has(w))) || joiner) {
        if (i === 0 && !/^[A-Z]{2,}$/.test(w) && !words[1]?.match(/^[A-Z]/)) return; // a lone sentence opener
        run.push(w);
        if (breaks[i]) flush();
      } else flush();
    });
    flush();
  }
  return [...counts.entries()]
    .filter(([n]) => !/^(of|the|and)\b/i.test(n))
    .sort((a, b) => b[1] - a[1] || b[0].split(' ').length - a[0].split(' ').length || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([n]) => n);
}

export const SECTIONS = ['World', 'Politics', 'Economy', 'Science', 'Health', 'Technology', 'Earth & Climate'];

const SECTION_WORDS = {
  Politics: 'minister government parliament election president congress senate policy law bill vote secretary prime cabinet council court ruling',
  Economy: 'economy inflation interest rate bank market jobs employment unemployment price prices trade gdp wage wages tariff budget federal reserve labor',
  Science: 'nasa space mission research scientist telescope moon mars orbit launch astronaut discovery study physics spacecraft satellite',
  Health: 'health disease vaccine hospital patients medical virus cancer nih drug clinical outbreak mental care',
  Technology: 'technology software internet cyber data digital artificial intelligence computer online security chip',
  'Earth & Climate': 'earthquake climate weather storm flood wildfire volcano emissions environment hurricane drought tsunami heat energy ocean',
  World: 'international foreign war conflict united nations embassy refugees summit treaty country countries',
};
const SECTION_VECTORS = Object.fromEntries(Object.entries(SECTION_WORDS).map(([k, v]) => [k, new Set(tokens(v))]));

export function classify(text, fallback = 'World') {
  const ts = tokens(text);
  let best = fallback, score = 0;
  for (const [section, words] of Object.entries(SECTION_VECTORS)) {
    const s = ts.filter((t) => words.has(t)).length;
    if (s > score) {
      best = section;
      score = s;
    }
  }
  // One stray keyword is not enough to move a story out of its source's section.
  return score >= 2 ? best : fallback;
}

// --- The number guard -------------------------------------------------------
// AI-written text is rejected if it contains a number that is not in the
// sources. Numbers are compared after normalising thousands separators,
// trailing zeros and number words up to twenty.

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const SCALE = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };

export function numbersIn(text) {
  const out = new Set();
  const s = String(text).toLowerCase();
  const re = /(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s*(thousand|million|billion|trillion)\b)?/g;
  let m;
  while ((m = re.exec(s))) {
    const raw = m[1].replace(/,/g, '');
    const n = Number(raw);
    if (!Number.isFinite(n)) continue;
    out.add(canon(n));
    if (m[2]) out.add(canon(n * SCALE[m[2]]));
  }
  WORDS.forEach((w, i) => {
    if (new RegExp(`\\b${w}\\b`).test(s)) out.add(canon(i));
  });
  return out;
}

function canon(n) {
  return String(Math.round(n * 1000) / 1000);
}

// Returns the numbers in `written` that do not appear in `sources`.
// Small counting words (zero to twenty) written as words are allowed when
// the source has the digit, and vice versa. Ordinals and years are numbers too.
export function unsupportedNumbers(written, sourcesText) {
  const have = numbersIn(sourcesText);
  const s = String(written).toLowerCase();
  const bad = [];
  const re = /(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s*(thousand|million|billion|trillion)\b)?/g;
  let m;
  while ((m = re.exec(s))) {
    const n = Number(m[1].replace(/,/g, ''));
    const scaled = m[2] ? n * SCALE[m[2]] : n;
    if (!have.has(canon(n)) && !have.has(canon(scaled))) bad.push(m[0]);
  }
  WORDS.forEach((w, i) => {
    // "one of the" and similar are not quantities; only flag 2 and above.
    if (i >= 2 && new RegExp(`\\b${w}\\b`).test(s) && !have.has(canon(i))) bad.push(w);
  });
  return bad;
}

// Splits into sentences without breaking decimals ("6.2"), times ("6:02 a.m.")
// or common abbreviations ("U.S.", "Dr.").
export function sentences(text) {
  const s = String(text).replace(/\s+/g, ' ').trim();
  if (!s) return [];
  const out = [];
  let start = 0;
  const re = /[.!?]+(?=\s+["“‘(]?[A-Z0-9])/g;
  let m;
  while ((m = re.exec(s))) {
    const end = m.index + m[0].length;
    const before = s.slice(start, end);
    if (/(^|\s)([A-Za-z]|Mr|Mrs|Ms|Dr|St|No|Gen|Sen|Rep|Gov|Jr|Sr|Inc|Co|vs|U\.S|U\.K|a\.m|p\.m|e\.g|i\.e)\.$/.test(before)) continue;
    out.push(before.trim());
    start = end;
  }
  if (start < s.length) out.push(s.slice(start).trim());
  return out.filter(Boolean);
}

export function firstSentences(text, maxWords) {
  const out = [];
  let words = 0;
  for (const sentence of sentences(text)) {
    const w = sentence.split(/\s+/).length;
    if (out.length && words + w > maxWords) break;
    out.push(sentence);
    words += w;
  }
  const joined = out.join(' ');
  const all = joined.split(/\s+/);
  return all.length > maxWords * 1.5 ? all.slice(0, maxWords).join(' ') + '…' : joined;
}

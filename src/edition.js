// The personal editor. It chooses which of the day's shared stories a reader
// gets and in what order. It never changes a story's words, and its only
// inputs are the stories' importance and verification and the reader's own
// stated choices (topics, follows, fewer-of). Nothing about what anyone
// opened or how long they stayed exists for it to use.
import { SECTIONS } from './text.js';
import { publicStory } from './newsroom.js';

export const LENGTHS = {
  short: { briefing: 5, scroll: 8, perSection: 3 },
  standard: { briefing: 8, scroll: 12, perSection: 4 },
  long: { briefing: 12, scroll: 16, perSection: 6 },
};
export const SCROLL_MAX = 20;
export const FRONT_PAGE = 5;
export const CONTINUE_PAGE = 8;
export const DAY_HOURS = 36;

function cleanList(v, max, len = 60) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const x of v) {
    if (typeof x !== 'string') continue;
    const s = x.replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, len);
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

export function cleanProfile(p) {
  p = p && typeof p === 'object' ? p : {};
  return {
    topics: cleanList(p.topics, SECTIONS.length).filter((t) => SECTIONS.includes(t)),
    interests: cleanList(p.interests, 20),
    follows: cleanList(p.follows, 30),
    mutes: cleanList(p.mutes, 30),
    length: Object.hasOwn(LENGTHS, p.length) ? p.length : 'standard',
  };
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function matches(story, term) {
  const t = term.toLowerCase();
  if (story.topics.some((x) => x.toLowerCase() === t) || story.section.toLowerCase() === t) return true;
  if (story.entities.some((e) => e.toLowerCase() === t)) return true;
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(t)}($|[^\\p{L}\\p{N}])`, 'iu');
  return re.test(`${story.headline} ${story.summary}`);
}

// The day's stories after editorial state, split into verified and not.
export function todays(lib, st, editorial, now) {
  const verified = [], unverified = [];
  for (const raw of Object.values(lib.stories)) {
    const s = editorial.apply(raw, st);
    if (!s) continue;
    if (now - Date.parse(s.published) > DAY_HOURS * 3600000 && now - Date.parse(s.updated) > DAY_HOURS * 3600000) continue;
    (s.labelKey === 'unverified' ? unverified : verified).push(s);
  }
  const byImportance = (a, b) => b.importance - a.importance || Date.parse(b.published) - Date.parse(a.published) || a.id.localeCompare(b.id);
  verified.sort(byImportance);
  unverified.sort(byImportance);
  return { verified, unverified };
}

export function personalScore(story, profile) {
  let score = story.importance;
  if (profile.topics.includes(story.section)) score += 20;
  if ([...profile.follows, ...profile.interests].some((t) => matches(story, t))) score += 30;
  return score;
}

export function buildEdition({ lib, st, editorial, profile, now }) {
  profile = cleanProfile(profile);
  const size = LENGTHS[profile.length];
  const { verified, unverified } = todays(lib, st, editorial, now);
  const muted = (s) => profile.mutes.some((t) => matches(s, t));

  // The front page is the same for everyone and is never muted.
  const frontPage = verified.slice(0, FRONT_PAGE);
  const front = new Set(frontPage.map((s) => s.id));

  const heldBackIds = new Set(verified.filter((s) => muted(s) && !front.has(s.id)).map((s) => s.id));
  const pool = verified
    .filter((s) => !muted(s))
    .map((s) => ({ s, score: personalScore(s, profile) }))
    .sort((a, b) => b.score - a.score || a.s.id.localeCompare(b.s.id))
    .map((x) => x.s);

  const briefing = pool.slice(0, size.briefing);
  const scroll = pool.slice(0, Math.min(size.scroll, SCROLL_MAX));

  const order = [...profile.topics, ...SECTIONS.filter((x) => !profile.topics.includes(x))];
  const sections = order
    .map((name) => ({ name, stories: pool.filter((s) => s.section === name && !front.has(s.id)).slice(0, size.perSection) }))
    .filter((x) => x.stories.length);

  const following = profile.follows
    .map((term) => ({ term, stories: pool.filter((s) => matches(s, term)).slice(0, 4).map((s) => s.id) }))
    .filter((f) => f.stories.length);

  const included = new Set([...frontPage, ...briefing, ...scroll, ...sections.flatMap((x) => x.stories), ...unverified].map((s) => s.id));
  for (const f of following) f.stories.forEach((id) => included.add(id));
  const all = [...verified, ...unverified];
  const stories = {};
  for (const s of all) if (included.has(s.id)) stories[s.id] = publicStory(s);

  const shown = new Set([...frontPage, ...briefing, ...sections.flatMap((x) => x.stories)].map((s) => s.id));
  return {
    date: new Date(now).toISOString().slice(0, 10),
    generatedAt: new Date(now).toISOString(),
    libraryRev: lib.rev || 0,
    editorialRev: st.rev,
    lastIngest: lib.lastIngest,
    profile,
    frontPage: frontPage.map((s) => s.id),
    sections: sections.map((x) => ({ name: x.name, stories: x.stories.map((s) => s.id) })),
    briefing: briefing.map((s) => s.id),
    scroll: scroll.map((s) => s.id),
    following,
    unverified: unverified.map((s) => s.id),
    heldBack: heldBackIds.size,
    moreAvailable: pool.filter((s) => !shown.has(s.id)).length,
    totalVerified: verified.length,
    stories,
  };
}

// "Continue reading": the rest of the day's verified stories, eight at a time,
// with a plain end. Same exclusions as the edition.
export function continueReading({ lib, st, editorial, profile, now, offset = 0, exclude = [] }) {
  profile = cleanProfile(profile);
  const { verified } = todays(lib, st, editorial, now);
  const skip = new Set(exclude.filter((x) => typeof x === 'string').slice(0, 200));
  const rest = verified.filter((s) => !skip.has(s.id) && !profile.mutes.some((t) => matches(s, t)));
  const start = Math.max(0, Math.min(Number.isInteger(offset) ? offset : 0, rest.length));
  const page = rest.slice(start, start + CONTINUE_PAGE);
  return {
    stories: page.map(publicStory),
    nextOffset: start + page.length,
    end: start + page.length >= rest.length,
    remaining: Math.max(0, rest.length - start - page.length),
  };
}

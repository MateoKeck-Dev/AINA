# Architecture

AINA is a plain Node HTTP server (ES modules, zero npm dependencies) and a vanilla-JS installable web app. There is no build step.

```
sources ──► ingest ──► cluster ──► verify ──► content library ──► personal editor ──► edition
 (RSS, Atom,   (feeds.js)  (newsroom.js)          (each story        (edition.js)        Read · Scroll
  open data)                                     written once)                              │
                                                       │                                   ▼
                                                       └──────────► narration rundown ──► Listen · Watch
                                                                    (voice.js, each        · Scroll clips
                                                                     segment voiced once)  · podcast
```

## Server (`src/`)

| File | Role |
|---|---|
| `server.js` | Entry point. `build()` wires everything with injectable clock, fetch and process runner (used by the tests); `schedule()` runs ingest at start and every `INGEST_INTERVAL_MINUTES`. |
| `config.js` | Reads environment variables. `features()` reports which upgrades are on, never their values. |
| `app.js` | Router, access control (public / reader / admin), Origin check on writes, static files, error handling. |
| `http.js` | Security headers (strict CSP: `'self'` only, no inline script or style), JSON bodies with size and type limits, static serving that cannot leave `public/`. |
| `auth.js` | Local-only mode, shared access code, personal invites (hash only), HMAC-signed session cookies, login rate limit, admin token (constant-time compare). |
| `store.js` | JSON files under `DATA_DIR`. Atomic writes (temp + rename), per-file write queue, damaged files renamed aside and never written over. |
| `sources.js` | The source registry with licence records. `enabledSources()` refuses any source without a complete licence that allows adaptation. |
| `feeds.js` | RSS, Atom and USGS GeoJSON parsing to plain text; unsafe links dropped; pictures kept only where the licence covers them. |
| `text.js` | Tokens, cosine similarity, names, sections, sentence splitting and the **number guard**. |
| `newsroom.js` | Ingest, clustering, verification and labels, importance, and writing each story once (Claude or the source's words). |
| `ai.js` | Claude over raw HTTPS with structured JSON output. Every result goes through the number guard before use. |
| `editorial.js` | Corrections, removals, blocked publishers and the 90-day public record, all versioned by a server revision counter. |
| `edition.js` | The personal editor: front page (same for everyone), briefing, sections, Scroll, following, held-back count, Continue reading. |
| `voice.js` | Narration segments, server voices (OpenAI, ElevenLabs, macOS `say` in development), cache by text hash, daily cap, MP3/WAV joining. |
| `cost.js` | Cost records per call and the monthly report against the $0.20 / $2.00 targets. |
| `routes.js` | Reader, sync, podcast and editorial routes. |

### Data files (`DATA_DIR`)

| File | Contents |
|---|---|
| `library.json` | Stories (with their source items), the URL → story index, per-source fetch status, a library revision. |
| `editorial.json` | `rev`, removed story ids, blocked publishers, corrections, the public log (pruned to 90 days). |
| `invites.json` | Invite id, label, SHA-256 of the code, created, last-opened day, revoked. |
| `sync.json` | Per invite: revision, settings, saved story ids with headline/section/label/link. |
| `podcast.json` | Per invite with a feed: their stated profile. |
| `costs.json`, `active.json` | Daily cost totals; hashed monthly active-reader ids for the per-reader figure. |
| `voice.json`, `audio/`, `images/`, `briefings.json` | Voice usage today, cached narration, cached licensed pictures, cached deeper briefings. |

### Trust labels

`verify()` runs four checks on every cluster (licence on record, link to the original, published in the last 48 hours, enough text) and counts independent newsroom owners. In order: a failed check → **Not yet verified** with the check named; analysis or opinion → **Analysis**; two or more independent newsroom owners → **Confirmed**; official statistics → **Official data**; an official body → **Direct from source**; a single newsroom → **Not yet verified** ("Only one newsroom has reported this so far").

### Ranking

`importance()` uses only source type, the number of independent owners, recency, measured magnitude (for earthquakes) and the label. `personalScore()` adds the reader's stated topics and follows. There is no input for anything a reader did: the server is never told what was opened, played or lingered on.

### Removals reach every copy

Every editorial change increments `editorial.rev`. `/api/removals` returns the current revision and removed ids. The app checks it at start and whenever it comes back online, and purges saved stories, the stored offline edition and service-worker caches. The service worker also purges on its own whenever it sees a `/api/removals` response, and evicts any cached story that now answers 404. Synced copies are filtered on the server at write and read time, and the remove endpoint deletes the id from every synced list. Nothing compares timestamps, so no device clock can keep a removed story alive.

## Browser app (`public/`)

| File | Role |
|---|---|
| `index.html`, `styles.css` | The shell: no inline script or style, light and dark themes, reading text size. |
| `js/core.js` | Device state (profile, settings, saved, pending sync changes, last-seen story revisions), API calls, offline edition, saving, removals, opt-in sync, "since you were last here". |
| `js/app.js` | Router and views: onboarding, Read, story, Saved, Search, Settings, sign-in, Corrections, Sources, About. |
| `js/narrator.js` | One playback engine: server audio when present, otherwise `speechSynthesis`, otherwise a reading-time timer. |
| `js/listen.js`, `js/watch.js`, `js/scroll.js` | The other three formats. Watch draws on a 1280×720 canvas and records with `MediaRecorder`. |
| `js/editor.js`, `editor.html` | The editor console at `/editor`. |
| `sw.js` | Shell cache, network-first story and picture cache, removal purging. |

## Tests (`test/`)

`node --test` runs end-to-end HTTP tests, editorial safety and hostile input, the pipeline with fixture feeds, the personal editor, the service worker against a simulated Cache API, client logic, and the paid AI and voice paths against stand-in servers. Fixture feeds in `test/helpers.js` exist only for tests. No test depends on two clock readings being equal.

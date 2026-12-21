# AINA

**Stay informed, not addicted.**

AINA is one personalized daily edition, experienced four ways from the same shared stories:

- **Read** — a digital newspaper: front page, sections, full stories, and the sources under every article.
- **Listen** — a narrated episode with chapters, speed control and (with a server voice) a downloadable audio file.
- **Watch** — a TV-style programme drawn in the browser from story data: lower thirds, charts, maps, licensed photos and captions. It can be saved as a video file. No footage is generated.
- **Scroll** — about a dozen cards, never more than twenty, with a progress bar. Then it ends.

Saving a story in one format saves it in all. There is no infinite feed, no comments, no followers and no streaks.

## Start

Node 20.12 or newer. No dependencies, no build step, no keys.

```bash
npm start
```

Open <http://localhost:3000>. With no settings, AINA answers only the machine it runs on, writes each story in the source's own words and narrates with your device's voice. The first edition appears once the newsroom has fetched its sources (about a minute).

```bash
npm test
```

## Settings

Everything optional is an environment variable. Keys only upgrade the app; nothing needs one.

| Variable | Effect | Without it |
|---|---|---|
| `ACCESS_CODE` | Opens the app to other devices; readers sign in with this shared code or a personal invite code. | Only the local machine can connect. |
| `ANTHROPIC_API_KEY` | Claude writes each story's headline, summary, takeaways, body and narration script once, centrally, plus a deeper briefing on request. Text containing a number not in the sources is rejected. `ANTHROPIC_MODEL` overrides the model (default `claude-opus-5-5`). | Each story shows the source's own words. |
| `OPENAI_API_KEY` or `ELEVENLABS_API_KEY` | Natural narration, voiced once per story and cached, with a daily character cap (`VOICE_DAILY_CHAR_CAP`, default 60000). Enables the audio download and podcast audio. | The Mac system voice in development (`NODE_ENV` not `production`, macOS), otherwise the device's own voice. |
| `ADMIN_TOKEN` | Editorial controls: `/editor` in the browser and `npm run editor`. | The editorial endpoints do not exist. |
| `PODCAST_FEED` | `1` lets readers with a personal invite get a private podcast feed of their briefing. | No feed. |
| `PUBLIC_URL` | Base address used in podcast feed links. | The request's own host. |
| `SESSION_SECRET` | Keeps sign-ins and podcast feed addresses valid across restarts. | A random secret per process. |
| `TRUST_PROXY` | `1` behind a reverse proxy: trust the last `X-Forwarded-For` hop and `X-Forwarded-Proto`. | Client addresses come from the socket. |
| `DATA_DIR` | Where the JSON data files live. | `./data` |
| `PORT`, `HOST` | Listening address. | `3000`; `127.0.0.1` (or `0.0.0.0` when `ACCESS_CODE` is set). |
| `APP_NAME` | The name shown to readers. | `AINA` |
| `INGEST_INTERVAL_MINUTES` | How often sources are fetched; `0` fetches once at start. | `60` |

## Editorial controls

With `ADMIN_TOKEN` set:

```bash
ADMIN_TOKEN=... npm run editor -- stories
```

```bash
ADMIN_TOKEN=... npm run editor -- correct s_0123456789abcd "An earlier version misnamed the committee."
```

Commands: `stories`, `correct`, `lift`, `remove`, `restore`, `sources`, `block`, `unblock`, `invites`, `invite`, `revoke`, `costs`, `ingest`. The same controls are in the browser at `/editor`. The command-line tool talks to the running server (`AINA_URL`, default `http://127.0.0.1:$PORT`).

Every correction and change is kept in a public **Corrections and changes** record for 90 days. A removal is recorded without naming what was removed.

## What the rules are

- **No demo or fictional data.** Sources are public-domain government feeds, Open Government Licence material, Creative Commons Attribution newsrooms and official open data. Mainstream publishers are in the registry but switched off until a licence is recorded; a test fails if one is switched on without it. See [docs/SOURCES.md](docs/SOURCES.md).
- **Written once, for everyone.** Personalization changes which stories you get and their order, never facts or wording, and never tailors facts to a political view.
- **Ranked by importance and verification only.** Nothing measures clicks, watch time or engagement. What a reader opens or lingers on is never used — the server never learns it.
- **Trust labels:** Confirmed (two or more independent newsrooms agree and every check passes), Direct from source, Analysis, Official data, Not yet verified (shown apart, with the reason). Every story ends with its sources and a "Why this story?" panel.

## Privacy

Personal choices (topics, follows, fewer-of, saved stories, "since you were last here") live on the device. Sync of settings and saved stories is opt-in, needs a personal invite, and is deleted when switched off or when the invite is revoked. Reading history never leaves the device. Search covers today's verified stories and nothing about a search is kept. Invite codes are shown once and only a hash is stored; the server records the day an invite was last opened, never what was read.

## Documents

- [ARCHITECTURE.md](ARCHITECTURE.md) — how it fits together.
- [docs/SOURCES.md](docs/SOURCES.md) — sources and licences.
- [docs/MEDIA.md](docs/MEDIA.md) — what was built for Listen and Watch, and which tools are worth connecting next.
- [docs/DEPLOY.md](docs/DEPLOY.md) — running it for other people.

## Known limits

- **Sources.** Only open-licence feeds are on, so coverage leans towards official bodies (U.S. federal agencies, GOV.UK) plus Global Voices and Wikinews. "Confirmed" needs two independent newsrooms, so it is rare until more licensed newsrooms are added. The feed addresses were written from each publisher's documentation and could not be fetched from the build environment; check `/sources` after the first run.
- **Verification** checks licence, link, recency, text and independence. It does not fact-check claims against each other beyond clustering reports of the same event.
- **Clustering and names** use word overlap, not a language model, so related reports are sometimes split and the "names to follow" can include odd phrases.
- **Watch** draws maps as a latitude/longitude grid with a marker (no coastline data is shipped), and photos appear only from sources whose licence covers them (NASA today).
- **Audio download** needs a server voice. With the device's voice the episode plays in the browser but there is no file, and a saved Watch video has no sound.
- **Search** is word matching over today's verified stories.
- **One process.** Data lives in JSON files with one writer. Run one instance per `DATA_DIR`; `npm run ingest` is for when the server is stopped.
- **Not verified here:** real API keys (Claude, OpenAI, ElevenLabs), a real phone install, a public deployment, and live fetching of the real feeds. The paid paths are tested against stand-ins.

# Deploying AINA

AINA is one Node process with JSON files on disk. Any small server or container host works. It has not been deployed publicly as part of this build; these notes are how it is meant to run.

## Checklist

1. **Node 20.12+** or the container image.
2. **Persistent `DATA_DIR`.** Back it up; it holds invites (hashes), editorial state, sync data and caches.
3. **`ACCESS_CODE`** — without it nobody but the machine itself can open the app.
4. **`SESSION_SECRET`** — a long random string, so sign-ins and podcast feed addresses survive restarts.
5. **HTTPS** in front (a reverse proxy such as Caddy or nginx, or the host's TLS), with **`TRUST_PROXY=1`** so AINA sees the real client address and marks cookies `Secure`.
6. **`ADMIN_TOKEN`** if editors need controls — a long random string, shared only with editors.
7. Optional: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `ELEVENLABS_API_KEY`, `PODCAST_FEED=1` with `PUBLIC_URL=https://your.domain`.

Generate secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

## Container

```bash
docker build -t aina .
```

```bash
docker run -d --name aina -p 3000:3000 -v aina-data:/data -e ACCESS_CODE=... -e SESSION_SECRET=... -e TRUST_PROXY=1 aina
```

The image runs as the unprivileged `node` user, listens on `0.0.0.0:3000` inside the container and keeps data in the `/data` volume. Without `ACCESS_CODE` it still answers only requests from inside the container, so an image started with no settings is not exposed.

## Reverse proxy (Caddy example)

```
news.example.org {
  reverse_proxy 127.0.0.1:3000
}
```

AINA sets its own security headers, including a strict Content-Security-Policy; the proxy does not need to add any.

## Operating it

- **Invites:** `ADMIN_TOKEN=... npm run editor -- invite "Sam"` prints a code once. `invites` lists last-opened days; `revoke <id>` ends access and deletes that reader's synced data and feed.
- **Corrections and removals:** `/editor` or `npm run editor -- correct|lift|remove|restore`.
- **Costs:** `npm run editor -- costs` or the editor console. Targets: about $0.20 per active reader per month without premium features and $2.00 with them. There are no payments, tiers or limits in this version; the voice character cap is the only spending brake.
- **Damaged data:** a JSON file that cannot be parsed is renamed `<name>.json.damaged-<time>` and a fresh one is started. Inspect and restore by hand if needed.
- **Scaling:** one process per `DATA_DIR`. For more readers, put a cache in front of the static files; the newsroom work happens once per ingest, not per reader.

## Before going public

- Confirm each source feed fetches (`/#/sources`).
- Confirm your use matches each source's licence terms (see [SOURCES.md](SOURCES.md)), including attribution.
- Decide who holds `ADMIN_TOKEN` and how corrections are reviewed.
- Test on a real phone: install to the home screen, go offline, come back online.

## Outbound network

AINA fetches its sources and, with keys, calls the AI and voice APIs over HTTPS with Node's built-in `fetch`. Node 20 and 22 ignore `HTTPS_PROXY`; if the host must go through a proxy, use Node 24 with `NODE_USE_ENV_PROXY=1` or allow the source hosts listed in [SOURCES.md](SOURCES.md) directly.

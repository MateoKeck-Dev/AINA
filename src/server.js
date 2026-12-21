#!/usr/bin/env node
// Entry point: `npm start` runs AINA with no settings at all.
import { fileURLToPath } from 'node:url';
import { loadConfig, features } from './config.js';
import { Store } from './store.js';
import { createApp } from './app.js';
import { Auth } from './auth.js';
import { Costs } from './cost.js';
import { Writer } from './ai.js';
import { Editorial } from './editorial.js';
import { Newsroom } from './newsroom.js';
import { Voice } from './voice.js';
import { readerRoutes, syncRoutes, podcastRoutes, adminRoutes } from './routes.js';

export function log(level, msg) {
  const line = `${new Date().toISOString()} ${level.toUpperCase()} ${msg}`;
  (level === 'error' || level === 'warn' ? console.error : console.log)(line);
}

// Builds the whole application. Everything external is injectable for tests.
export async function build({ env = process.env, now, fetchImpl, execImpl, logger = log } = {}) {
  const cfg = loadConfig(env);
  const store = new Store(cfg.dataDir, { log: logger });
  await store.init();
  const opts = { log: logger, ...(now ? { now } : {}), ...(fetchImpl ? { fetchImpl } : {}) };
  const costs = new Costs(store, opts);
  const editorial = new Editorial(store, opts);
  const writer = new Writer(cfg, costs, opts);
  const newsroom = new Newsroom({ store, writer, editorial, ...opts });
  const voice = new Voice(cfg, store, costs, { ...opts, ...(execImpl ? { execImpl } : {}) });
  const ctx = { cfg, store, costs, editorial, writer, newsroom, voice, log: logger, now, fetchImpl };
  ctx.auth = new Auth(cfg, store, opts);
  ctx.modules = [readerRoutes, syncRoutes, podcastRoutes, ...(cfg.adminToken ? [adminRoutes] : [])];
  const server = createApp(ctx);
  return { server, ctx, cfg };
}

export function schedule(ctx) {
  const { cfg, newsroom, log: logger } = ctx;
  const run = () => newsroom.ingest().catch((err) => logger('error', `ingest failed: ${err.stack || err}`));
  run();
  if (!cfg.ingestIntervalMinutes) return null;
  const t = setInterval(run, cfg.ingestIntervalMinutes * 60000);
  t.unref();
  return t;
}

async function main() {
  const { server, ctx, cfg } = await build();
  server.listen(cfg.port, cfg.host, () => {
    const addr = server.address();
    log('info', `${cfg.appName} listening on http://${cfg.host === '0.0.0.0' ? 'localhost' : addr.address}:${addr.port}`);
    log('info', `features: ${JSON.stringify(features(cfg))}`);
    if (!cfg.accessCode) log('info', 'No ACCESS_CODE: only this machine can open the app.');
    if (cfg.accessCode && cfg.sessionSecretIsEphemeral) log('warn', 'SESSION_SECRET is not set: sign-ins and podcast feed addresses end when the server restarts.');
  });
  schedule(ctx);
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();

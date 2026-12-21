// The HTTP application: routing, access control and error handling.
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError, securityHeaders, sendJson, serveStatic, readBody, clientIp, isLoopback } from './http.js';
import { Auth } from './auth.js';
import { features } from './config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUBLIC_DIR = path.join(ROOT, 'public');

export class Router {
  constructor() {
    this.routes = [];
  }
  // access: 'public' (no sign-in), 'reader' (signed-in reader), 'admin' (ADMIN_TOKEN)
  add(method, pattern, access, handler, limit) {
    const keys = [];
    const re = new RegExp(
      '^' + pattern.replace(/:([a-zA-Z]+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$',
    );
    this.routes.push({ method, re, keys, access, handler, limit });
  }
  match(method, pathname) {
    let allowed = false;
    for (const r of this.routes) {
      const m = r.re.exec(pathname);
      if (!m) continue;
      if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) {
        allowed = true;
        continue;
      }
      const params = {};
      r.keys.forEach((k, i) => {
        try {
          params[k] = decodeURIComponent(m[i + 1]);
        } catch {
          params[k] = m[i + 1];
        }
      });
      return { route: r, params };
    }
    return allowed ? { methodNotAllowed: true } : null;
  }
}

export function createApp(ctx) {
  const { cfg, log = () => {} } = ctx;
  const auth = ctx.auth || new Auth(cfg, ctx.store, { now: ctx.now });
  ctx.auth = auth;
  const router = new Router();

  router.add('GET', '/api/status', 'public', async () => ({
    app: cfg.appName,
    motto: 'Stay informed, not addicted.',
    features: features(cfg),
    signInRequired: Boolean(cfg.accessCode),
  }));

  router.add('POST', '/api/login', 'public', async ({ req, res, body }) => {
    const reader = await auth.login(req, body.code);
    res.setHeader('Set-Cookie', auth.makeCookie(reader.id, isSecure(req, cfg)));
    return { ok: true, kind: reader.kind };
  });

  router.add('POST', '/api/logout', 'public', async ({ res }) => {
    res.setHeader('Set-Cookie', auth.clearCookie());
    return { ok: true };
  });

  router.add('GET', '/api/me', 'reader', async ({ reader }) => ({
    kind: reader.kind,
    canSync: reader.kind !== 'shared',
  }));

  for (const register of ctx.modules || []) register(router, ctx);

  const server = http.createServer(async (req, res) => {
    securityHeaders(res);
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      return sendJson(res, 400, { error: 'Bad request.' });
    }
    try {
      await handle(req, res, url);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) log('error', `${req.method} ${url.pathname}: ${err.stack || err}`);
      if (res.headersSent) return res.end();
      sendJson(res, status, { error: status === 500 ? 'Something went wrong.' : err.message, ...(err.extra || {}) });
    }
  });

  async function handle(req, res, url) {
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') checkOrigin(req);
    const found = router.match(method, url.pathname);
    if (found?.methodNotAllowed) throw new HttpError(405, 'Method not allowed.');
    if (found) {
      const { route, params } = found;
      const call = { req, res, url, params, ctx, query: url.searchParams };
      if (route.access === 'admin') {
        // Without ADMIN_TOKEN the editorial endpoints do not exist.
        if (!cfg.adminToken) throw new HttpError(404, 'Not found.');
        if (!cfg.accessCode && !isLoopback(clientIp(req, cfg.trustProxy))) throw new HttpError(404, 'Not found.');
        if (!auth.isAdmin(req)) throw new HttpError(401, 'Editor token required.');
      } else if (route.access === 'reader') {
        call.reader = await auth.reader(req);
      } else if (!cfg.accessCode && !isLoopback(clientIp(req, cfg.trustProxy))) {
        throw new HttpError(403, 'This AINA is private to the machine it runs on.');
      }
      if (method === 'POST' || method === 'PUT' || method === 'DELETE') call.body = await readBody(req, route.limit);
      const result = await route.handler(call);
      if (result === undefined || res.writableEnded || res.headersSent) return;
      return sendJson(res, 200, result);
    }
    if (url.pathname.startsWith('/api/')) throw new HttpError(404, 'Not found.');
    if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'Method not allowed.');
    // The app shell is public (it holds no news); data needs access.
    if (!cfg.accessCode && !isLoopback(clientIp(req, cfg.trustProxy))) {
      throw new HttpError(403, 'This AINA is private to the machine it runs on.');
    }
    const pathname = url.pathname === '/editor' ? '/editor.html' : url.pathname;
    if (await serveStatic(PUBLIC_DIR, pathname, res)) return;
    // Client-side routes fall back to the shell.
    if (!path.extname(url.pathname) && (await serveStatic(PUBLIC_DIR, '/index.html', res))) return;
    throw new HttpError(404, 'Not found.');
  }

  function checkOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return;
    let host;
    try {
      host = new URL(origin).host;
    } catch {
      throw new HttpError(403, 'Cross-site request refused.');
    }
    const expected = cfg.trustProxy && req.headers['x-forwarded-host'] ? req.headers['x-forwarded-host'] : req.headers.host;
    if (host !== expected) throw new HttpError(403, 'Cross-site request refused.');
  }

  server.ctx = ctx;
  server.router = router;
  return server;
}

function isSecure(req, cfg) {
  if (req.socket.encrypted) return true;
  return cfg.trustProxy && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

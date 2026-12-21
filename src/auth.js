// Access: without ACCESS_CODE only the local machine may connect. With it,
// readers sign in with the shared code or a personal invite code. Sessions are
// HMAC-signed cookies; personal invites are checked on every request so a
// revocation takes effect at once. Only a hash of each invite code is stored.
import crypto from 'node:crypto';
import { HttpError, clientIp, isLoopback, parseCookies } from './http.js';

const COOKIE = 'aina_session';
const SESSION_DAYS = 90;

export function sha256(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}

export function safeEqual(a, b) {
  const x = Buffer.from(sha256(a));
  const y = Buffer.from(sha256(b));
  // Comparing fixed-length digests keeps the comparison constant-time.
  return crypto.timingSafeEqual(x, y);
}

export function newInviteCode() {
  // 16 characters from an unambiguous alphabet, grouped for reading aloud.
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(16);
  let code = '';
  for (let i = 0; i < 16; i++) code += alphabet[bytes[i] % alphabet.length];
  return code.match(/.{4}/g).join('-');
}

export function normalizeCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export class Auth {
  constructor(cfg, store, { now = () => Date.now() } = {}) {
    this.cfg = cfg;
    this.store = store;
    this.now = now;
    this.attempts = new Map();
  }

  sign(payload) {
    return crypto.createHmac('sha256', this.cfg.sessionSecret).update(payload).digest('base64url');
  }

  makeCookie(readerId, secure) {
    const issued = Math.floor(this.now() / 1000);
    const payload = `v1.${Buffer.from(readerId).toString('base64url')}.${issued}`;
    const value = `${payload}.${this.sign(payload)}`;
    const attrs = [`${COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${SESSION_DAYS * 86400}`];
    if (secure) attrs.push('Secure');
    return attrs.join('; ');
  }

  clearCookie() {
    return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
  }

  parseSession(req) {
    const raw = parseCookies(req.headers.cookie)[COOKIE];
    if (!raw) return null;
    const parts = raw.split('.');
    if (parts.length !== 4 || parts[0] !== 'v1') return null;
    const payload = parts.slice(0, 3).join('.');
    const expected = this.sign(payload);
    const given = parts[3];
    if (given.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) return null;
    const issued = Number(parts[2]);
    if (!Number.isFinite(issued) || this.now() / 1000 - issued > SESSION_DAYS * 86400) return null;
    let readerId;
    try {
      readerId = Buffer.from(parts[1], 'base64url').toString('utf8');
    } catch {
      return null;
    }
    return { readerId, issued };
  }

  // Resolves the reader for a request, or throws 401/403.
  async reader(req) {
    if (!this.cfg.accessCode) {
      if (!isLoopback(clientIp(req, this.cfg.trustProxy))) {
        throw new HttpError(403, 'This AINA is private to the machine it runs on. Set ACCESS_CODE to open it to others.');
      }
      return { id: 'local', kind: 'local' };
    }
    const session = this.parseSession(req);
    if (!session) throw new HttpError(401, 'Sign in with your access code.');
    if (session.readerId === 'shared') return { id: 'shared', kind: 'shared' };
    if (session.readerId.startsWith('inv_')) {
      const invites = await this.store.read('invites', { invites: [] });
      const inv = invites.invites.find((i) => i.id === session.readerId);
      if (!inv || inv.revokedAt) throw new HttpError(401, 'This invite is no longer active.');
      // Session must postdate any re-issue of the invite.
      if (inv.sessionsAfter && session.issued < inv.sessionsAfter) throw new HttpError(401, 'Please sign in again.');
      await this.touch(inv.id);
      return { id: inv.id, kind: 'invite' };
    }
    throw new HttpError(401, 'Sign in with your access code.');
  }

  // Records the day an invite was last opened. Never what was read.
  async touch(id) {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    const invites = await this.store.read('invites', { invites: [] });
    const inv = invites.invites.find((i) => i.id === id);
    if (!inv || inv.lastOpened === day) return;
    await this.store.update('invites', { invites: [] }, (data) => {
      const target = data.invites.find((i) => i.id === id);
      if (target) target.lastOpened = day;
    });
  }

  rateLimit(ip) {
    const now = this.now();
    const windowMs = 15 * 60 * 1000;
    const rec = this.attempts.get(ip) || { count: 0, since: now };
    if (now - rec.since > windowMs) {
      rec.count = 0;
      rec.since = now;
    }
    rec.count++;
    this.attempts.set(ip, rec);
    if (this.attempts.size > 10000) this.attempts.clear();
    if (rec.count > 10) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  }

  async login(req, code) {
    if (!this.cfg.accessCode) return { id: 'local', kind: 'local' };
    this.rateLimit(clientIp(req, this.cfg.trustProxy));
    const given = normalizeCode(code);
    if (!given) throw new HttpError(401, 'That code was not recognised.');
    if (safeEqual(String(code || '').trim(), this.cfg.accessCode)) return { id: 'shared', kind: 'shared' };
    const hash = sha256(given);
    const invites = await this.store.read('invites', { invites: [] });
    const inv = invites.invites.find((i) => !i.revokedAt && safeEqual(i.hash, hash));
    if (!inv) throw new HttpError(401, 'That code was not recognised.');
    await this.touch(inv.id);
    return { id: inv.id, kind: 'invite' };
  }

  isAdmin(req) {
    if (!this.cfg.adminToken) return false;
    const header = String(req.headers.authorization || '');
    const m = /^Bearer\s+(.+)$/i.exec(header);
    return Boolean(m && safeEqual(m[1].trim(), this.cfg.adminToken));
  }
}

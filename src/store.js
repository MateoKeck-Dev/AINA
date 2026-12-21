// JSON files under DATA_DIR. Writes are atomic (temp file + rename) and
// serialized per file. A file that cannot be parsed is renamed aside as
// "<name>.damaged-<stamp>" and never written over; if it cannot be moved,
// writes to that name are refused until someone looks at it.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const NAME = /^[a-z0-9][a-z0-9._-]{0,80}$/;

export class Store {
  constructor(dir, { log = () => {} } = {}) {
    this.dir = dir;
    this.log = log;
    this.queues = new Map();
    this.locked = new Set();
    this.cache = new Map();
  }

  async init() {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
  }

  file(name) {
    if (!NAME.test(name) || name.includes('..')) throw new Error(`bad store name: ${name}`);
    return path.join(this.dir, `${name}.json`);
  }

  async read(name, fallback) {
    if (this.cache.has(name)) return structuredClone(this.cache.get(name));
    const file = this.file(name);
    let text;
    try {
      text = await fs.readFile(file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return structuredClone(fallback);
      throw err;
    }
    try {
      const value = JSON.parse(text);
      this.cache.set(name, value);
      return structuredClone(value);
    } catch {
      await this.setAside(name, file);
      return structuredClone(fallback);
    }
  }

  async setAside(name, file) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const aside = `${file}.damaged-${stamp}-${crypto.randomBytes(3).toString('hex')}`;
    try {
      await fs.rename(file, aside);
      this.log('warn', `store: ${name}.json could not be parsed; set aside as ${path.basename(aside)}`);
    } catch (err) {
      this.locked.add(name);
      this.log('error', `store: ${name}.json is damaged and could not be set aside (${err.code}); writes refused`);
    }
  }

  // Serialize writes per file so read-modify-write sequences never interleave.
  update(name, fallback, fn) {
    const prev = this.queues.get(name) || Promise.resolve();
    const next = prev.catch(() => {}).then(async () => {
      const current = await this.read(name, fallback);
      const result = await fn(current);
      const value = result === undefined ? current : result;
      await this.write(name, value);
      return value;
    });
    this.queues.set(name, next);
    return next;
  }

  // Resolves once every queued write has finished (used on shutdown and in tests).
  async idle() {
    while (true) {
      const pending = [...this.queues.values()];
      await Promise.allSettled(pending);
      if (pending.every((p) => [...this.queues.values()].includes(p)) && pending.length === this.queues.size) return;
    }
  }

  async write(name, value) {
    if (this.locked.has(name)) throw new Error(`store: ${name}.json is damaged; refusing to write`);
    const file = this.file(name);
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    const text = JSON.stringify(value, null, 1);
    await fs.writeFile(tmp, text, { mode: 0o600 });
    await fs.rename(tmp, file);
    this.cache.set(name, JSON.parse(text));
  }
}

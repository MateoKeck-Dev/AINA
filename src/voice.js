// Narration. One rundown of segments: an intro, one segment per story and an
// outro. Each segment is voiced once and cached by its text, then reused by
// Listen, Watch and Scroll clips and the podcast feed. With OPENAI_API_KEY or
// ELEVENLABS_API_KEY the server voices it (with a daily character cap); in
// development on a Mac it uses the system voice; otherwise the device voices
// it in the browser and there is no server audio file.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';

export function introText(date, appName = 'AINA') {
  const d = new Date(`${date}T12:00:00Z`);
  const day = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  return `This is ${appName}, your daily briefing for ${day}.`;
}

export const OUTRO = "That's your briefing. You're up to date. Stay informed, not addicted.";

export function segmentText(story) {
  const corr = story.corrections?.length ? ` A correction has been made to this story: ${story.corrections[0].text}` : '';
  const label = story.labelKey === 'confirmed' ? '' : ` ${story.label}.`;
  return `${story.script || `${story.headline}. ${story.summary}`}${label}${corr}`.replace(/\s+/g, ' ').trim();
}

export class Voice {
  constructor(cfg, store, costs, { fetchImpl = fetch, log = () => {}, now = () => Date.now(), execImpl = execFile } = {}) {
    this.cfg = cfg;
    this.store = store;
    this.costs = costs;
    this.fetch = fetchImpl;
    this.log = log;
    this.now = now;
    this.exec = execImpl;
    this.dir = path.join(cfg.dataDir, 'audio');
    this.pending = new Map();
  }

  get provider() {
    if (this.cfg.openaiKey) return 'openai';
    if (this.cfg.elevenlabsKey) return 'elevenlabs';
    if (this.cfg.devVoice) return 'system';
    return 'device';
  }

  get ext() {
    return this.provider === 'system' ? 'wav' : 'mp3';
  }

  key(text) {
    return crypto.createHash('sha256').update(`${this.provider}|${this.cfg.elevenlabsVoice}|${text}`).digest('hex').slice(0, 32);
  }

  file(key) {
    if (!/^[0-9a-f]{32}$/.test(key)) throw new Error('bad audio key');
    return path.join(this.dir, `${key}.${this.ext}`);
  }

  async cached(key) {
    try {
      await fs.access(this.file(key));
      return true;
    } catch {
      return false;
    }
  }

  // Returns the audio key for this text, voicing it if needed, or null when
  // the device should speak it (no provider, cap reached, provider failed).
  async voice(text) {
    if (this.provider === 'device' || !text) return null;
    const key = this.key(text);
    if (await this.cached(key)) return key;
    if (this.pending.has(key)) return this.pending.get(key);
    const p = this.synthesize(key, text).finally(() => this.pending.delete(key));
    this.pending.set(key, p);
    return p;
  }

  async synthesize(key, text) {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    const usage = await this.store.read('voice', { day, chars: 0 });
    const used = usage.day === day ? usage.chars : 0;
    if (this.provider !== 'system' && used + text.length > this.cfg.voiceDailyCharCap) {
      this.log('warn', 'voice: daily character cap reached; the device voice will be used');
      return null;
    }
    try {
      let audio;
      if (this.provider === 'openai') audio = await this.openai(text);
      else if (this.provider === 'elevenlabs') audio = await this.elevenlabs(text);
      else audio = await this.system(key, text);
      if (!audio || audio.length < 100) throw new Error('empty audio');
      await fs.mkdir(this.dir, { recursive: true });
      const tmp = `${this.file(key)}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      await fs.writeFile(tmp, audio);
      await fs.rename(tmp, this.file(key));
      if (this.provider !== 'system') {
        await this.store.update('voice', { day, chars: 0 }, (u) => (u.day === day ? { day, chars: u.chars + text.length } : { day, chars: text.length }));
        await this.costs?.record(`${this.provider}-tts`, text.length, { premium: true });
      }
      return key;
    } catch (err) {
      this.log('warn', `voice: ${this.provider} failed (${err.message}); the device voice will be used`);
      return null;
    }
  }

  async openai(text) {
    const res = await this.fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.cfg.openaiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-4o-mini-tts', voice: 'alloy', input: text, response_format: 'mp3' }),
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  async elevenlabs(text) {
    const voice = encodeURIComponent(this.cfg.elevenlabsVoice);
    const res = await this.fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': this.cfg.elevenlabsKey, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2' }),
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  // macOS `say`, development only. Text goes in as an argument, not via a shell.
  async system(key, text) {
    await fs.mkdir(this.dir, { recursive: true });
    const out = path.join(this.dir, `${key}.say.wav`);
    await new Promise((resolve, reject) =>
      this.exec('say', ['--file-format=WAVE', '--data-format=LEI16@22050', '-o', out, '--', text], { timeout: 60000 }, (err) => (err ? reject(err) : resolve())),
    );
    const buf = await fs.readFile(out);
    await fs.rm(out, { force: true });
    return buf;
  }

  async read(key) {
    return fs.readFile(this.file(key));
  }

  // One file from many segments. MP3 frames concatenate; WAV needs one header.
  async join(keys) {
    const parts = await Promise.all(keys.map((k) => this.read(k)));
    if (this.ext === 'mp3') return Buffer.concat(parts.map((p, i) => (i === 0 ? p : stripId3(p))));
    return joinWav(parts);
  }
}

export function stripId3(buf) {
  if (buf.length > 10 && buf.toString('latin1', 0, 3) === 'ID3') {
    const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
    return buf.subarray(10 + size);
  }
  return buf;
}

export function wavData(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
  let off = 12, fmt = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') fmt = buf.subarray(off + 8, off + 8 + size);
    if (id === 'data') return { fmt, data: buf.subarray(off + 8, Math.min(buf.length, off + 8 + size)) };
    off += 8 + size + (size % 2);
  }
  throw new Error('WAV has no data chunk');
}

export function joinWav(parts) {
  const decoded = parts.map(wavData);
  const fmt = decoded[0].fmt;
  const data = Buffer.concat(decoded.map((d) => d.data));
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(4 + 8 + fmt.length + 8 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  const fmtHead = Buffer.alloc(8);
  fmtHead.write('fmt ', 0, 'ascii');
  fmtHead.writeUInt32LE(fmt.length, 4);
  const dataHead = Buffer.alloc(8);
  dataHead.write('data', 0, 'ascii');
  dataHead.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, fmtHead, fmt, dataHead, data]);
}

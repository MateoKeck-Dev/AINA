// Every optional behaviour is switched on by an environment variable.
// With none set, AINA runs locally with no keys: loopback only, source
// wording instead of AI text, and the device's own voice for narration.
import path from 'node:path';
import crypto from 'node:crypto';

function str(env, name, fallback = '') {
  const v = env[name];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : fallback;
}

function int(env, name, fallback, min, max) {
  const raw = str(env, name);
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return n;
}

function bool(env, name) {
  return ['1', 'true', 'yes', 'on'].includes(str(env, name).toLowerCase());
}

export function loadConfig(env = process.env) {
  const accessCode = str(env, 'ACCESS_CODE');
  const host = str(env, 'HOST', accessCode ? '0.0.0.0' : '127.0.0.1');
  const dataDir = path.resolve(str(env, 'DATA_DIR', 'data'));
  const sessionSecret = str(env, 'SESSION_SECRET');
  const cfg = {
    appName: str(env, 'APP_NAME', 'AINA'),
    port: int(env, 'PORT', 3000, 0, 65535),
    host,
    dataDir,
    accessCode,
    adminToken: str(env, 'ADMIN_TOKEN'),
    trustProxy: bool(env, 'TRUST_PROXY'),
    // Without SESSION_SECRET a random one is made per process: sessions then
    // end on restart, which is safe but less convenient.
    sessionSecret: sessionSecret || crypto.randomBytes(32).toString('hex'),
    sessionSecretIsEphemeral: !sessionSecret,
    anthropicKey: str(env, 'ANTHROPIC_API_KEY'),
    anthropicModel: str(env, 'ANTHROPIC_MODEL', 'claude-opus-5-5'),
    openaiKey: str(env, 'OPENAI_API_KEY'),
    elevenlabsKey: str(env, 'ELEVENLABS_API_KEY'),
    elevenlabsVoice: str(env, 'ELEVENLABS_VOICE_ID', 'EXAVITQu4vr4xnSDxMaL'),
    voiceDailyCharCap: int(env, 'VOICE_DAILY_CHAR_CAP', 60000, 0, 10_000_000),
    podcastFeed: bool(env, 'PODCAST_FEED'),
    publicUrl: str(env, 'PUBLIC_URL').replace(/\/+$/, ''),
    ingestIntervalMinutes: int(env, 'INGEST_INTERVAL_MINUTES', 60, 0, 1440),
    devVoice: str(env, 'NODE_ENV') !== 'production' && process.platform === 'darwin',
  };
  return Object.freeze(cfg);
}

// A safe summary for logs and /api/status: which features are on, never values.
export function features(cfg) {
  return {
    privateAccess: Boolean(cfg.accessCode),
    aiWriting: Boolean(cfg.anthropicKey),
    naturalVoice: cfg.openaiKey ? 'openai' : cfg.elevenlabsKey ? 'elevenlabs' : cfg.devVoice ? 'system' : 'device',
    editorial: Boolean(cfg.adminToken),
    podcastFeed: cfg.podcastFeed,
  };
}

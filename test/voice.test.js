// The paid voice path against stand-ins: voiced once, cached, capped, and the
// device voice when there is no key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, fakeFetch } from './helpers.js';
import { joinWav, wavData, stripId3 } from '../src/voice.js';

function wav(samples) {
  const data = Buffer.alloc(samples * 2, 1);
  const b = Buffer.alloc(44);
  b.write('RIFF', 0, 'ascii'); b.writeUInt32LE(36 + data.length, 4); b.write('WAVE', 8, 'ascii');
  b.write('fmt ', 12, 'ascii'); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(22050, 24); b.writeUInt32LE(44100, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36, 'ascii'); b.writeUInt32LE(data.length, 40);
  return Buffer.concat([b, data]);
}

test('without a voice key the device reads, and no audio file is offered', async () => {
  const a = await startApp();
  const r = (await a.req('/api/rundown', { method: 'POST', body: { profile: {} } })).json;
  assert.equal(r.provider, 'device');
  assert.equal(r.downloadable, false);
  assert.equal(r.segments[0].kind, 'intro');
  assert.equal(r.segments.at(-1).kind, 'outro');
  assert.ok(r.segments.every((s) => s.audio === null && s.text));
  assert.equal((await a.req('/api/episode', { method: 'POST', body: { profile: {} } })).status, 404);
  await a.close();
});

test('with OPENAI_API_KEY each segment is voiced once, reused, costed and joined for download', async () => {
  const calls = [];
  const a = await startApp({ env: { OPENAI_API_KEY: 'sk-test' }, fetchImpl: fakeFetch({ calls }) });
  const r = (await a.req('/api/rundown', { method: 'POST', body: { profile: {} } })).json;
  assert.equal(r.provider, 'openai');
  const story = r.segments.find((s) => s.kind === 'story');
  const one = await a.req(story.audio, { raw: true });
  assert.equal(one.status, 200);
  assert.equal(one.headers.get('content-type'), 'audio/mpeg');
  await one.arrayBuffer();
  await a.req(story.audio, { raw: true }).then((x) => x.arrayBuffer());
  const ttsCalls = () => calls.filter((c) => c.url.includes('openai')).length;
  assert.equal(ttsCalls(), 1, 'the second play comes from the cache');
  const ep = await a.req('/api/episode', { method: 'POST', body: { profile: {} }, raw: true });
  assert.equal(ep.status, 200);
  assert.match(ep.headers.get('content-disposition'), /attachment; filename="AINA-briefing-2026-12-21.mp3"/);
  const buf = Buffer.from(await ep.arrayBuffer());
  assert.equal(buf.toString('latin1').split('ID3').length - 1, 1, 'only the first segment keeps its ID3 header');
  assert.equal(ttsCalls(), r.segments.length, 'every segment voiced exactly once');
  const auth = calls.find((c) => c.url.includes('openai')).opts.headers.authorization;
  assert.equal(auth, 'Bearer sk-test');
  assert.ok((await a.ctx.costs.report()).byKind['openai-tts'].units > 0);
  await a.close();
});

test('the daily character cap hands narration back to the device voice', async () => {
  const a = await startApp({ env: { ELEVENLABS_API_KEY: 'el-test', VOICE_DAILY_CHAR_CAP: '10' } });
  const r = (await a.req('/api/rundown', { method: 'POST', body: { profile: {} } })).json;
  assert.equal(r.provider, 'elevenlabs');
  const res = await a.req(r.segments[1].audio);
  assert.equal(res.status, 404);
  await a.close();
});

test('a failing voice provider falls back without breaking the briefing', async () => {
  const a = await startApp({ env: { OPENAI_API_KEY: 'sk' }, fetchImpl: fakeFetch({ tts: () => new Response('err', { status: 500 }) }) });
  const r = (await a.req('/api/rundown', { method: 'POST', body: { profile: {} } })).json;
  assert.equal((await a.req(r.segments[0].audio)).status, 404);
  await a.close();
});

test('the Mac system voice path (development) calls say without a shell and joins WAV files', async () => {
  const fs = await import('node:fs/promises');
  const calls = [];
  const execImpl = (cmd, args, opts, cb) => {
    calls.push([cmd, args]);
    fs.writeFile(args[args.indexOf('-o') + 1], wav(100)).then(() => cb(null), cb);
  };
  const a = await startApp({ execImpl });
  a.ctx.voice.cfg = { ...a.ctx.voice.cfg, devVoice: true };
  const key = await a.ctx.voice.voice('Hello; rm -rf / $(whoami)');
  assert.ok(key);
  assert.equal(calls[0][0], 'say');
  assert.equal(calls[0][1].at(-1), 'Hello; rm -rf / $(whoami)');
  assert.equal(calls[0][1].at(-2), '--');
  await a.close();
});

test('audio helpers: WAV join keeps one header; ID3 tags are stripped', () => {
  const joined = joinWav([wav(10), wav(20)]);
  assert.equal(wavData(joined).data.length, 60);
  assert.equal(joined.readUInt32LE(4), joined.length - 8);
  const tagged = Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 2]), Buffer.from([9, 9, 7, 7])]);
  assert.deepEqual([...stripId3(tagged)], [7, 7]);
});

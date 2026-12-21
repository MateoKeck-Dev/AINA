import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';
import { buildEdition, continueReading, SCROLL_MAX, cleanProfile } from '../src/edition.js';

async function setup() {
  const a = await startApp();
  const lib = await a.ctx.newsroom.library();
  const st = await a.ctx.editorial.state();
  const ed = (profile) => buildEdition({ lib, st, editorial: a.ctx.editorial, profile, now: a.ctx.now() });
  return { a, lib, st, ed };
}

test('personalization changes selection and order, never the words', async () => {
  const { a, ed } = await setup();
  const one = ed({ topics: ['Economy'] });
  const two = ed({ topics: ['Science'], follows: ['satellite'] });
  assert.notDeepEqual(one.briefing, two.briefing);
  for (const id of Object.keys(one.stories)) {
    if (two.stories[id]) assert.deepEqual(one.stories[id], two.stories[id], 'same story, same words, for every reader');
  }
  assert.deepEqual(one.frontPage, two.frontPage, 'the front page is the same for everyone');
  await a.close();
});

test('muted subjects leave sections, briefing and Scroll but never the front page', async () => {
  const { a, ed } = await setup();
  const base = ed({});
  const frontStory = base.stories[base.frontPage[0]];
  const muted = ed({ mutes: [frontStory.section] });
  assert.ok(muted.frontPage.includes(frontStory.id));
  assert.ok(!muted.briefing.some((id) => muted.stories[id].section === frontStory.section));
  assert.ok(!muted.scroll.some((id) => muted.stories[id].section === frontStory.section));
  assert.ok(!muted.sections.some((s) => s.name === frontStory.section));
  assert.ok(muted.heldBack >= 0);
  await a.close();
});

test('held-back count reflects stories muted outside the front page', async () => {
  const { a, ed } = await setup();
  const r = ed({ mutes: ['Politics', 'Health', 'Economy', 'Science'] });
  assert.ok(r.heldBack > 0);
  await a.close();
});

test('Scroll never exceeds twenty cards and unverified stories stay apart', async () => {
  const { a, ed } = await setup();
  for (const length of ['short', 'standard', 'long']) {
    const r = ed({ length });
    assert.ok(r.scroll.length <= SCROLL_MAX);
    assert.ok(r.scroll.every((id) => r.stories[id].labelKey !== 'unverified'));
    assert.ok(r.briefing.every((id) => r.stories[id].labelKey !== 'unverified'));
    assert.ok(r.unverified.every((id) => r.stories[id].labelKey === 'unverified'));
  }
  await a.close();
});

test('Continue reading pages eight at a time and ends plainly', async () => {
  const { a, lib, st } = await setup();
  const args = { lib, st, editorial: a.ctx.editorial, profile: {}, now: a.ctx.now() };
  const first = continueReading({ ...args, offset: 0 });
  assert.ok(first.stories.length <= 8);
  let offset = first.nextOffset, end = first.end, guard = 0;
  while (!end && guard++ < 20) {
    const r = continueReading({ ...args, offset });
    offset = r.nextOffset;
    end = r.end;
  }
  assert.equal(end, true);
  const past = continueReading({ ...args, offset: 9999 });
  assert.deepEqual(past.stories, []);
  assert.equal(past.end, true);
  await a.close();
});

test('profiles are cleaned: unknown topics, oversized lists and odd types are dropped', () => {
  const p = cleanProfile({ topics: ['Economy', 'Gossip', 5], follows: Array(100).fill('x').map((x, i) => `${x}${i}`), mutes: 'nope', length: 'huge', extra: 1 });
  assert.deepEqual(p.topics, ['Economy']);
  assert.equal(p.follows.length, 30);
  assert.deepEqual(p.mutes, []);
  assert.equal(p.length, 'standard');
  assert.ok(!('extra' in p));
});

test('the editor has no input for engagement: its only signature is stories, editorial state and the stated profile', () => {
  assert.equal(buildEdition.length, 1);
  const src = buildEdition.toString();
  for (const word of ['click', 'dwell', 'watchTime', 'engagement', 'opened', 'history']) assert.ok(!src.includes(word), word);
});

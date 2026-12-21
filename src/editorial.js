// Editorial state: corrections, removals, blocked publishers and the public
// "Corrections and changes" record. Every change bumps a server revision
// number. Devices and the service worker compare revisions, never clocks, so
// a removal reaches every copy whatever a device's clock says.
import crypto from 'node:crypto';
import { sourceById } from './sources.js';

const RECORD_DAYS = 90;
const EMPTY = { rev: 0, removed: {}, blockedPublishers: [], corrections: {}, log: [] };

export class Editorial {
  constructor(store, { now = () => Date.now() } = {}) {
    this.store = store;
    this.now = now;
  }

  async state() {
    return { ...structuredClone(EMPTY), ...(await this.store.read('editorial', EMPTY)) };
  }

  async change(fn) {
    let result;
    await this.store.update('editorial', EMPTY, (s) => {
      const st = { ...structuredClone(EMPTY), ...s };
      result = fn(st);
      st.log = st.log.filter((e) => this.now() - Date.parse(e.at) < RECORD_DAYS * 86400000);
      return st;
    });
    return result;
  }

  entry(st, kind, text, extra = {}) {
    st.rev += 1;
    const e = { id: crypto.randomBytes(6).toString('hex'), rev: st.rev, at: new Date(this.now()).toISOString(), kind, text, ...extra };
    st.log.unshift(e);
    return e;
  }

  async correct(storyId, headline, text) {
    text = cleanText(text, 1000);
    if (!text) throw new Error('A correction needs text.');
    return this.change((st) => {
      const list = (st.corrections[storyId] ||= []);
      const e = this.entry(st, 'correction', `Correction to “${cleanText(headline, 200)}”: ${text}`, { storyId });
      list.push({ id: e.id, text, at: e.at, rev: e.rev });
      return e;
    });
  }

  async liftCorrection(storyId, correctionId) {
    return this.change((st) => {
      const list = st.corrections[storyId] || [];
      const c = list.find((x) => x.id === correctionId && !x.lifted);
      if (!c) throw new Error('No such correction.');
      c.lifted = true;
      return this.entry(st, 'correction-lifted', 'A correction was lifted after review.', { storyId });
    });
  }

  async remove(storyId) {
    return this.change((st) => {
      if (st.removed[storyId]) return null;
      // Earlier entries that named the story would undo the anonymity of the removal.
      for (const old of st.log) {
        if (old.storyId === storyId && old.kind === 'correction') old.text = 'A correction was made to a story that has since been removed.';
      }
      const e = this.entry(st, 'removal', 'A story was removed.');
      st.removed[storyId] = { rev: e.rev };
      return e;
    });
  }

  async restore(storyId) {
    return this.change((st) => {
      if (!st.removed[storyId]) return null;
      delete st.removed[storyId];
      return this.entry(st, 'restore', 'A previously removed story was restored.');
    });
  }

  async blockPublisher(sourceId) {
    if (!sourceById(sourceId)) throw new Error('No such source.');
    return this.change((st) => {
      if (st.blockedPublishers.includes(sourceId)) return null;
      st.blockedPublishers.push(sourceId);
      return this.entry(st, 'publisher-removed', 'A publisher was removed from the sources.');
    });
  }

  async unblockPublisher(sourceId) {
    return this.change((st) => {
      if (!st.blockedPublishers.includes(sourceId)) return null;
      st.blockedPublishers = st.blockedPublishers.filter((s) => s !== sourceId);
      return this.entry(st, 'publisher-restored', 'A publisher was restored to the sources.');
    });
  }

  // Applies editorial state to a story for readers. Returns null if removed.
  apply(story, st) {
    if (!story || st.removed[story.id]) return null;
    if (story.sources.some((s) => st.blockedPublishers.includes(s.sourceId))) {
      const sources = story.sources.filter((s) => !st.blockedPublishers.includes(s.sourceId));
      if (!sources.length) return null;
      story = { ...story, sources };
    }
    const corrections = (st.corrections[story.id] || []).filter((c) => !c.lifted).map(({ id, text, at }) => ({ id, text, at }));
    return corrections.length ? { ...story, corrections } : story;
  }

  // The public record. Removal entries never name what was removed.
  publicRecord(st) {
    return st.log.map(({ rev, at, kind, text }) => ({ rev, at, kind, text }));
  }
}

export function cleanText(s, max) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

// One narration engine for Listen, Watch and Scroll clips. A segment plays
// from the server's voiced file when there is one, and otherwise the
// device's own voice reads the same words.

export class Narrator extends EventTarget {
  constructor() {
    super();
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.segments = [];
    this.index = -1;
    this.playing = false;
    this.rate = 1;
    this.mode = null;
    this.audio.addEventListener('ended', () => this.next());
    this.audio.addEventListener('timeupdate', () => {
      if (this.mode === 'audio' && this.audio.duration) this.emit('progress', { fraction: this.audio.currentTime / this.audio.duration });
    });
  }

  emit(type, detail = {}) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  load(segments) {
    this.stop();
    this.segments = segments;
    this.index = -1;
  }

  setRate(r) {
    this.rate = r;
    this.audio.playbackRate = r;
    if (this.mode === 'speech' && this.playing) this.playAt(this.index);
  }

  async playAt(i) {
    this.halt();
    if (i < 0 || i >= this.segments.length) {
      this.playing = false;
      this.index = this.segments.length;
      this.emit('end');
      return;
    }
    this.index = i;
    this.playing = true;
    const seg = this.segments[i];
    this.emit('segment', { index: i, segment: seg });
    if (seg.audio) {
      try {
        this.mode = 'audio';
        this.audio.src = seg.audio;
        this.audio.playbackRate = this.rate;
        await this.audio.play();
        return;
      } catch {
        /* fall back to the device voice */
      }
    }
    this.speak(seg.text);
  }

  speak(text) {
    this.mode = 'speech';
    if (!('speechSynthesis' in window)) {
      // No voice at all: advance on a reading-time timer so Watch still runs.
      const ms = (text.split(/\s+/).length / 2.6) * 1000 / this.rate;
      const start = performance.now();
      const tick = () => {
        if (this.mode !== 'speech' || !this.playing) return;
        const f = (performance.now() - start) / ms;
        this.emit('progress', { fraction: Math.min(1, f) });
        if (f >= 1) this.next();
        else this.timer = requestAnimationFrame(tick);
      };
      this.timer = requestAnimationFrame(tick);
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    u.rate = this.rate;
    u.lang = 'en-GB';
    const myIndex = this.index;
    u.onboundary = (e) => {
      if (typeof e.charIndex === 'number') this.emit('progress', { fraction: e.charIndex / text.length });
    };
    u.onend = () => {
      if (this.index === myIndex && this.playing && this.mode === 'speech') this.next();
    };
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }

  next() {
    if (!this.playing) return;
    this.playAt(this.index + 1);
  }

  prev() {
    this.playAt(Math.max(0, this.index - 1));
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    if (this.mode === 'audio') this.audio.pause();
    else if ('speechSynthesis' in window) speechSynthesis.pause();
    this.emit('pause');
  }

  resume() {
    if (this.playing) return;
    if (this.index < 0 || this.index >= this.segments.length) return this.playAt(0);
    this.playing = true;
    if (this.mode === 'audio') this.audio.play().catch(() => this.speak(this.segments[this.index].text));
    else if ('speechSynthesis' in window && speechSynthesis.paused) speechSynthesis.resume();
    else this.playAt(this.index);
    this.emit('resume');
  }

  halt() {
    this.audio.pause();
    cancelAnimationFrame(this.timer);
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    this.mode = null;
  }

  stop() {
    this.playing = false;
    this.halt();
  }
}

// A single segment, for a Scroll clip or one story.
let shared;
export function playClip(segment) {
  shared ||= new Narrator();
  if (shared.playing && shared.segments[0] === segment) {
    shared.stop();
    return false;
  }
  shared.load([segment]);
  shared.playAt(0);
  return true;
}

export function stopClip() {
  shared?.stop();
}

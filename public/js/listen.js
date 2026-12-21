// Listen: the narrated episode, with chapters, speed and a download.
import { state, save, h, api, toast, isSaved, toggleSave } from './core.js';
import { Narrator } from './narrator.js';
import { onLeave } from './app.js';

export async function render(main) {
  const r = await api('/api/rundown', { method: 'POST', body: { profile: state.profile } });
  const n = new Narrator();
  n.setRate(state.settings.speed || 1);
  n.load(r.segments);
  onLeave(() => n.stop());

  const now = h('p', { class: 'now' }, 'Press play to hear today’s briefing.');
  const transcript = h('p', { class: 'transcript' });
  const playBtn = h('button', { class: 'btn primary', onclick: () => (n.playing ? n.pause() : n.index < 0 ? n.playAt(0) : n.resume()) }, 'Play');
  const saveBtn = h('button', { class: 'btn', disabled: true, onclick: () => {
    const seg = r.segments[n.index];
    if (seg?.storyId) {
      toggleSave(r.stories[seg.storyId]);
      saveBtn.textContent = isSaved(seg.storyId) ? 'Saved' : 'Save this story';
    }
  } }, 'Save this story');
  const speed = h('select', { 'aria-label': 'Speed', onchange: (e) => { n.setRate(Number(e.target.value)); state.settings.speed = Number(e.target.value); save(); } },
    ...[0.75, 1, 1.25, 1.5, 1.75, 2].map((v) => h('option', { value: v, selected: v === (state.settings.speed || 1) }, `${v}×`)));
  const chapters = h('ol', { class: 'chapters' }, r.segments.map((seg, i) => h('li', { dataset: { i } }, h('button', { onclick: () => n.playAt(i) }, `${i + 1}. ${seg.title}`))));

  n.addEventListener('segment', (e) => {
    const { index, segment } = e.detail;
    now.textContent = segment.title;
    transcript.textContent = segment.text;
    playBtn.textContent = 'Pause';
    saveBtn.disabled = !segment.storyId;
    saveBtn.textContent = segment.storyId && isSaved(segment.storyId) ? 'Saved' : 'Save this story';
    for (const li of chapters.children) li.classList.toggle('current', Number(li.dataset.i) === index);
  });
  n.addEventListener('pause', () => (playBtn.textContent = 'Play'));
  n.addEventListener('resume', () => (playBtn.textContent = 'Pause'));
  n.addEventListener('end', () => {
    playBtn.textContent = 'Play again';
    now.textContent = 'That’s your briefing. You’re up to date.';
  });

  const download = h('button', { class: 'btn', onclick: async () => {
    download.disabled = true;
    download.textContent = 'Preparing audio…';
    try {
      const res = await fetch('/api/episode', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profile: state.profile }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Download failed');
      const blob = await res.blob();
      const a = h('a', { href: URL.createObjectURL(blob), download: `aina-briefing-${r.date}.${blob.type.includes('wav') ? 'wav' : 'mp3'}` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (err) {
      toast(err.message);
    } finally {
      download.disabled = false;
      download.textContent = 'Download audio';
    }
  } }, 'Download audio');

  main.replaceChildren(h('section', { class: 'player' },
    h('h1', {}, 'Listen'),
    h('p', { class: 'hint' }, `${r.briefing.length} stories · ${r.provider === 'device' ? 'read by your device’s voice' : 'narrated once for everyone and reused across formats'}`),
    now,
    h('div', { class: 'controls' },
      h('button', { class: 'btn', onclick: () => n.prev(), 'aria-label': 'Previous chapter' }, '⏮'),
      playBtn,
      h('button', { class: 'btn', onclick: () => n.next(), 'aria-label': 'Next chapter' }, '⏭'),
      speed, saveBtn,
      r.downloadable ? download : h('span', { class: 'hint' }, 'A downloadable file needs a server voice.')),
    transcript,
    h('h2', { class: 'sans' }, 'Chapters'),
    chapters));
}

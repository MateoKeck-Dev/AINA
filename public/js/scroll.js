// Scroll: about a dozen cards, never more than twenty, then it ends.
import { h, isSaved, toggleSave, labelChip } from './core.js';
import { playClip } from './narrator.js';
import { edition, segmentFor, onLeave } from './app.js';

export const MAX_CARDS = 20;

export async function render(main) {
  const ed = await edition();
  const stories = ed.scroll.map((id) => ed.stories[id]).filter(Boolean).slice(0, MAX_CARDS);
  const bar = h('span');
  const label = h('p', { class: 'hint' });
  const cards = stories.map((s, i) => {
    const saveBtn = h('button', { class: 'btn small', 'aria-pressed': String(isSaved(s.id)), onclick: () => { toggleSave(s); saveBtn.setAttribute('aria-pressed', String(isSaved(s.id))); saveBtn.textContent = isSaved(s.id) ? 'Saved' : 'Save'; } }, isSaved(s.id) ? 'Saved' : 'Save');
    const clip = h('button', { class: 'btn small', onclick: () => { clip.textContent = playClip(segmentFor(s)) ? 'Stop' : 'Play clip'; } }, 'Play clip');
    return h('article', { class: 'scard', dataset: { i } },
      h('div', {}, h('p', { class: 'count' }, `${i + 1} of ${stories.length}`), h('span', { class: 'kicker' }, s.section), labelChip(s)),
      h('div', {}, h('h2', {}, s.headline), h('p', {}, s.summary)),
      h('div', { class: 'row' }, clip, saveBtn, h('a', { class: 'btn small', href: `#/story/${s.id}` }, 'Full story')));
  });
  const end = h('article', { class: 'scard end', dataset: { i: stories.length } },
    h('h2', {}, 'That’s it.'),
    h('p', {}, 'You’re up to date. There is nothing more to scroll.'),
    h('p', { class: 'motto' }, 'Stay informed, not addicted.'));
  main.replaceChildren(h('section', { class: 'scroll-wrap' },
    h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Progress through today’s cards', 'aria-valuemin': 0, 'aria-valuemax': stories.length }, bar),
    label,
    h('div', { class: 'cards' }, cards, end)));
  const seen = new Set();
  const update = () => {
    const n = Math.min(seen.size, stories.length);
    bar.style.width = `${stories.length ? (n / stories.length) * 100 : 100}%`;
    bar.parentElement.setAttribute('aria-valuenow', n);
    label.textContent = `${n} of ${stories.length} read`;
  };
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) {
      const i = Number(e.target.dataset.i);
      for (let k = 0; k <= Math.min(i, stories.length - 1); k++) seen.add(k);
      if (i >= stories.length) for (let k = 0; k < stories.length; k++) seen.add(k);
    }
    update();
  }, { threshold: 0.6 });
  for (const c of [...cards, end]) io.observe(c);
  onLeave(() => io.disconnect());
  update();
}

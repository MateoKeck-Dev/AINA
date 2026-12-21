// Watch: a TV-style programme drawn in the browser from story data — lower
// thirds, charts, maps, licensed photos and captions. No generated footage.
// It can be saved as a video file with the browser's own recorder.
import { state, h, api, toast } from './core.js';
import { Narrator } from './narrator.js';
import { onLeave } from './app.js';

const W = 1280, H = 720;
const SECTION_COLOURS = {
  World: '#1d4f86', Politics: '#6b2c3e', Economy: '#0f6a6f', Science: '#3b3f8f', Health: '#1f6b3a', Technology: '#47506a', 'Earth & Climate': '#7a4b12',
};
const LABEL_COLOURS = { confirmed: '#3fa463', direct: '#4f8fd6', analysis: '#a77ad1', data: '#33b3b8', unverified: '#e07b39' };

export async function render(main) {
  const r = await api('/api/rundown', { method: 'POST', body: { profile: state.profile } });
  const canvas = h('canvas', { width: W, height: H, 'aria-label': 'AINA programme' });
  const g = canvas.getContext('2d');
  const n = new Narrator();
  n.setRate(state.settings.speed || 1);
  n.load(r.segments);
  const images = {};
  for (const id of r.briefing) {
    const s = r.stories[id];
    if (s.image) {
      const img = new Image();
      img.src = s.image;
      images[id] = img;
    }
  }
  let index = -1, fraction = 0, sceneStart = performance.now(), running = true, recorder = null;
  n.addEventListener('segment', (e) => { index = e.detail.index; fraction = 0; sceneStart = performance.now(); playBtn.textContent = 'Pause'; });
  n.addEventListener('progress', (e) => { fraction = e.detail.fraction; });
  n.addEventListener('end', () => { index = r.segments.length; playBtn.textContent = 'Play again'; if (recorder) recorder.stop(); });
  n.addEventListener('pause', () => (playBtn.textContent = 'Play'));
  n.addEventListener('resume', () => (playBtn.textContent = 'Pause'));

  function frame() {
    if (!running) return;
    draw(g, r, index, fraction, (performance.now() - sceneStart) / 1000, images);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  onLeave(() => { running = false; n.stop(); if (recorder?.state === 'recording') recorder.stop(); });

  const playBtn = h('button', { class: 'btn primary', onclick: () => (n.playing ? n.pause() : n.index < 0 || n.index >= r.segments.length ? n.playAt(0) : n.resume()) }, 'Play');
  const recBtn = h('button', { class: 'btn', onclick: record }, 'Save as video');
  const canRecord = typeof MediaRecorder !== 'undefined' && canvas.captureStream;

  async function record() {
    if (!canRecord) return toast('This browser cannot record video.');
    const stream = canvas.captureStream(30);
    if (r.provider !== 'device') {
      try {
        const ac = new AudioContext();
        const src = ac.createMediaElementSource(n.audio);
        const dest = ac.createMediaStreamDestination();
        src.connect(dest);
        src.connect(ac.destination);
        for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
      } catch { /* video without sound */ }
    }
    const type = ['video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const chunks = [];
    recorder = new MediaRecorder(stream, type ? { mimeType: type } : {});
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: recorder.mimeType || 'video/webm' });
      const a = h('a', { href: URL.createObjectURL(blob), download: `aina-programme-${r.date}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}` });
      document.body.append(a);
      a.click();
      a.remove();
      recorder = null;
      recBtn.disabled = false;
      recBtn.textContent = 'Save as video';
    };
    recorder.start(1000);
    recBtn.disabled = true;
    recBtn.textContent = 'Recording the programme…';
    n.playAt(0);
  }

  main.replaceChildren(h('section', {},
    h('h1', {}, 'Watch'),
    h('div', { class: 'screen' }, canvas),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => n.prev(), 'aria-label': 'Previous story' }, '⏮'), playBtn,
      h('button', { class: 'btn', onclick: () => n.next(), 'aria-label': 'Next story' }, '⏭'),
      canRecord ? recBtn : null),
    h('p', { class: 'hint' }, 'Drawn live from the stories’ own data. No footage is generated. ',
      r.provider === 'device' ? 'Saved video has no sound when your device’s voice reads the programme.' : 'Saved video includes the narration.')));
}

function wrap(g, text, x, y, maxW, lineH, maxLines) {
  const words = String(text).split(/\s+/);
  let line = '', lines = 0;
  for (let i = 0; i < words.length; i++) {
    const test = line ? `${line} ${words[i]}` : words[i];
    if (g.measureText(test).width > maxW && line) {
      if (lines === maxLines - 1) {
        g.fillText(`${line}…`, x, y + lines * lineH);
        return lines + 1;
      }
      g.fillText(line, x, y + lines * lineH);
      lines++;
      line = words[i];
    } else line = test;
  }
  if (line) g.fillText(line, x, y + lines * lineH);
  return lines + 1;
}

function draw(g, r, index, fraction, t, images) {
  const seg = r.segments[index];
  const story = seg?.storyId ? r.stories[seg.storyId] : null;
  const colour = story ? SECTION_COLOURS[story.section] || '#1d2a3a' : '#1d2a3a';
  const grad = g.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, colour);
  grad.addColorStop(1, '#0d1117');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  g.textBaseline = 'alphabetic';

  // Station bug and programme progress.
  g.fillStyle = 'rgba(255,255,255,.92)';
  g.font = '700 28px Georgia, serif';
  g.fillText('AINA', 40, 56);
  g.font = '16px system-ui, sans-serif';
  g.fillStyle = 'rgba(255,255,255,.7)';
  g.fillText(r.date, 120, 54);
  const total = r.segments.length;
  for (let i = 0; i < total; i++) {
    g.fillStyle = i < index ? 'rgba(255,255,255,.85)' : i === index ? '#e0b35a' : 'rgba(255,255,255,.25)';
    g.fillRect(W - 40 - (total - i) * 26, 44, 20, 6);
  }

  if (index < 0 || !seg) {
    g.fillStyle = '#fff';
    g.font = '700 84px Georgia, serif';
    g.fillText('AINA', 80, 330);
    g.font = '30px system-ui, sans-serif';
    g.fillText(`Your briefing · ${r.briefing.length} stories · press Play`, 84, 390);
    return;
  }
  if (index >= total || seg.kind === 'outro') {
    g.fillStyle = '#fff';
    g.font = '700 64px Georgia, serif';
    g.fillText('You’re up to date.', 80, 330);
    g.font = 'italic 30px Georgia, serif';
    g.fillText('Stay informed, not addicted.', 84, 390);
    return;
  }
  if (seg.kind === 'intro') {
    g.fillStyle = '#fff';
    g.font = '700 72px Georgia, serif';
    g.fillText('Today’s briefing', 80, 300);
    g.font = '28px system-ui, sans-serif';
    r.briefing.slice(0, 6).forEach((id, i) => g.fillText(`${i + 1}. ${r.stories[id].headline}`.slice(0, 80), 84, 370 + i * 40));
    return;
  }

  // Visual panel: licensed photo, else map, else chart, else takeaways.
  const px = 640, py = 90, pw = 600, ph = 340;
  const img = images[story.id];
  if (img?.complete && img.naturalWidth) {
    const s = Math.max(pw / img.naturalWidth, ph / img.naturalHeight);
    const iw = img.naturalWidth * s, ih = img.naturalHeight * s;
    g.save();
    g.beginPath();
    g.rect(px, py, pw, ph);
    g.clip();
    const drift = Math.min(1, t / 12) * 20;
    g.drawImage(img, px + (pw - iw) / 2 - drift, py + (ph - ih) / 2, iw, ih);
    g.restore();
    g.fillStyle = 'rgba(0,0,0,.55)';
    g.fillRect(px, py + ph - 26, pw, 26);
    g.fillStyle = '#fff';
    g.font = '14px system-ui, sans-serif';
    g.fillText(`Photo: ${story.sources[0]?.publisher || ''}`, px + 10, py + ph - 8);
  } else if (story.geo) {
    drawMap(g, story.geo, px, py, pw, ph, t);
  } else if (story.data?.kind === 'earthquake') {
    drawQuake(g, story.data, px, py, pw, ph, t);
  } else {
    g.fillStyle = 'rgba(255,255,255,.08)';
    g.fillRect(px, py, pw, ph);
    g.fillStyle = '#fff';
    g.font = '24px Georgia, serif';
    const lines = story.takeaways.length ? story.takeaways : [story.summary];
    let y = py + 50;
    for (const l of lines.slice(0, 3)) y += wrap(g, `• ${l}`, px + 24, y, pw - 48, 32, 3) * 32 + 14;
  }
  if (story.geo && story.data?.kind === 'earthquake') drawQuake(g, story.data, 40, 110, 560, 220, t);

  // Lower third.
  const ly = 470;
  g.fillStyle = 'rgba(0,0,0,.72)';
  g.fillRect(0, ly, W, 150);
  g.fillStyle = LABEL_COLOURS[story.labelKey] || '#fff';
  g.fillRect(0, ly, 12, 150);
  g.font = '600 18px system-ui, sans-serif';
  g.fillText(`${story.section.toUpperCase()} · ${story.label.toUpperCase()}`, 40, ly + 36);
  g.fillStyle = '#fff';
  g.font = '700 36px Georgia, serif';
  wrap(g, story.headline, 40, ly + 82, W - 80, 42, 2);

  // Captions: the sentence being read now.
  const sentences = seg.text.match(/[^.!?]+[.!?]*/g) || [seg.text];
  let acc = 0, current = sentences[0];
  const pos = fraction * seg.text.length;
  for (const s of sentences) {
    if (pos >= acc) current = s;
    acc += s.length;
  }
  g.fillStyle = 'rgba(0,0,0,.85)';
  g.fillRect(0, 630, W, 90);
  g.fillStyle = '#fff';
  g.font = '26px system-ui, sans-serif';
  wrap(g, current.trim(), 40, 668, W - 80, 32, 2);
}

function drawMap(g, geo, x, y, w, h, t) {
  g.fillStyle = '#0b2235';
  g.fillRect(x, y, w, h);
  g.strokeStyle = 'rgba(255,255,255,.15)';
  g.lineWidth = 1;
  for (let lon = -180; lon <= 180; lon += 30) {
    const px = x + ((lon + 180) / 360) * w;
    g.beginPath(); g.moveTo(px, y); g.lineTo(px, y + h); g.stroke();
  }
  for (let lat = -90; lat <= 90; lat += 30) {
    const py = y + ((90 - lat) / 180) * h;
    g.beginPath(); g.moveTo(x, py); g.lineTo(x + w, py); g.stroke();
  }
  g.strokeStyle = 'rgba(255,255,255,.35)';
  const eq = y + h / 2;
  g.beginPath(); g.moveTo(x, eq); g.lineTo(x + w, eq); g.stroke();
  const px = x + ((geo.lon + 180) / 360) * w;
  const py = y + ((90 - geo.lat) / 180) * h;
  const pulse = 8 + 10 * ((t * 1.2) % 1);
  g.strokeStyle = 'rgba(224,179,90,.8)';
  g.lineWidth = 3;
  g.beginPath(); g.arc(px, py, pulse, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#e0b35a';
  g.beginPath(); g.arc(px, py, 6, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#fff';
  g.font = '16px system-ui, sans-serif';
  g.fillText(`${geo.place} (${geo.lat.toFixed(1)}°, ${geo.lon.toFixed(1)}°)`.slice(0, 70), x + 12, y + h - 12);
}

function drawQuake(g, d, x, y, w, h, t) {
  g.fillStyle = 'rgba(255,255,255,.08)';
  g.fillRect(x, y, w, h);
  g.fillStyle = '#fff';
  g.font = '600 18px system-ui, sans-serif';
  g.fillText('Magnitude (USGS)', x + 20, y + 34);
  const bx = x + 20, bw = w - 40, by = y + 60, bh = 36;
  g.fillStyle = 'rgba(255,255,255,.15)';
  g.fillRect(bx, by, bw, bh);
  const grow = Math.min(1, t / 1.5);
  g.fillStyle = '#e0b35a';
  g.fillRect(bx, by, (d.magnitude / 10) * bw * grow, bh);
  g.fillStyle = '#fff';
  g.font = '14px system-ui, sans-serif';
  for (let m = 0; m <= 10; m += 2) g.fillText(String(m), bx + (m / 10) * bw - 4, by + bh + 20);
  g.font = '700 40px Georgia, serif';
  g.fillText(d.magnitude.toFixed(1), bx, by + bh + 80);
  g.font = '18px system-ui, sans-serif';
  const extra = [d.depthKm !== null && d.depthKm !== undefined ? `Depth ${d.depthKm} km` : '', d.alert ? `Alert: ${d.alert}` : '', d.tsunami ? 'Tsunami information issued' : ''].filter(Boolean).join(' · ');
  g.fillText(extra, bx + 90, by + bh + 74);
}

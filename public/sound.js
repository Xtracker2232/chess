// Sons du jeu, fabriqués à la volée avec Web Audio (aucun fichier à télécharger).
// play('move' | 'capture' | 'check' | 'drop' | 'start' | 'win' | 'lose' | 'draw' | 'notify')
let ctx = null, master = null;
let enabled = true, volume = 0.7;

export function setSound(on, vol = volume) {
  enabled = on; volume = vol;
  if (master) master.gain.value = volume;
}

function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
// Le navigateur n'autorise le son qu'après un geste de l'utilisateur
for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, () => { if (enabled) audio(); }, { once: true, capture: true });

// Petit claquement de bois : bruit filtré très court + note grave amortie
function knock(t, { freq = 900, q = 1.2, dur = 0.07, gain = 0.9, body = 180 } = {}) {
  const c = ctx;
  const len = Math.ceil(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  const src = c.createBufferSource(); src.buffer = buf;
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = q;
  const g = c.createGain(); g.gain.value = gain;
  src.connect(bp).connect(g).connect(master);
  src.start(t);
  const o = c.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(body, t); o.frequency.exponentialRampToValueAtTime(body * 0.6, t + 0.08);
  const og = c.createGain(); og.gain.setValueAtTime(gain * 0.5, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
  o.connect(og).connect(master); o.start(t); o.stop(t + 0.12);
}
function tone(t, freq, dur, { type = 'sine', gain = 0.25, attack = 0.01 } = {}) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.02);
}
function bell(t, freq, gain = 0.18) { // petite cloche (harmoniques)
  tone(t, freq, 0.9, { gain });
  tone(t, freq * 2.76, 0.4, { gain: gain * 0.35 });
  tone(t, freq * 5.4, 0.2, { gain: gain * 0.12 });
}

const SOUNDS = {
  move: (t) => knock(t),
  capture: (t) => { knock(t, { freq: 700, gain: 1, body: 140 }); knock(t + 0.06, { freq: 1300, gain: 0.5, dur: 0.05 }); },
  check: (t) => { knock(t); bell(t + 0.02, 880, 0.12); },
  drop: (t) => { knock(t, { freq: 1600, q: 3, dur: 0.05, gain: 0.6, body: 320 }); knock(t + 0.09, { freq: 1900, q: 3, dur: 0.04, gain: 0.25, body: 360 }); },
  start: (t) => { bell(t, 659); bell(t + 0.12, 988); },
  win: (t) => [523, 659, 784, 1047].forEach((f, i) => bell(t + i * 0.11, f, 0.16)),
  lose: (t) => [440, 392, 330].forEach((f, i) => tone(t + i * 0.16, f, 0.35, { type: 'triangle', gain: 0.14 })),
  draw: (t) => { bell(t, 587, 0.13); bell(t + 0.15, 587, 0.1); },
  notify: (t) => { bell(t, 1047, 0.14); bell(t + 0.1, 1319, 0.12); },
};

export function play(name) {
  if (!enabled || !volume || !SOUNDS[name]) return;
  const c = audio();
  if (!c || c.state !== 'running') return;
  SOUNDS[name](c.currentTime + 0.005);
}

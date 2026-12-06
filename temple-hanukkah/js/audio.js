// Small WebAudio synth: no audio files needed.
let ctx = null, master = null, musicGain = null, enabled = true, drone = null;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = enabled ? 0.8 : 0;
    master.connect(ctx.destination);
    musicGain = ctx.createGain();
    musicGain.gain.value = 0.18;
    musicGain.connect(master);
  } catch (e) { ctx = null; }
}

export function setSound(on) {
  enabled = on;
  if (master) master.gain.value = on ? 0.8 : 0;
}
export const soundOn = () => enabled;

function tone(freq, dur, { type = 'sine', vol = 0.2, at = 0, attack = 0.01, slide = 0, dest } = {}) {
  if (!ctx) return;
  const t0 = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * slide), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(dest || master);
  o.start(t0); o.stop(t0 + dur + 0.05);
}

let noiseBuf = null;
function noise(dur, { vol = 0.2, freq = 1200, q = 1, at = 0, type = 'bandpass' } = {}) {
  if (!ctx) return;
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t0 = ctx.currentTime + at;
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  s.connect(f); f.connect(g); g.connect(master);
  s.start(t0); s.stop(t0 + dur + 0.05);
}

export const sfx = {
  step(vol = 0.06) { noise(0.07, { vol, freq: 500 + Math.random() * 200, q: 0.8 }); },
  guardStep(vol) { noise(0.08, { vol, freq: 300, q: 1.2 }); },
  pickup() { [880, 1175, 1568].forEach((f, i) => tone(f, 0.25, { type: 'triangle', vol: 0.12, at: i * 0.07 })); },
  spit() { [659, 880, 1109, 1319].forEach((f, i) => tone(f, 0.4, { type: 'triangle', vol: 0.13, at: i * 0.09 })); },
  purify() {
    [392, 494, 587, 784].forEach((f, i) => tone(f, 0.9, { type: 'sine', vol: 0.14, at: i * 0.12 }));
    noise(0.8, { vol: 0.05, freq: 3000, q: 0.5, type: 'highpass' });
  },
  hold() { tone(300 + Math.random() * 40, 0.06, { type: 'square', vol: 0.02 }); },
  suspicious() { tone(523, 0.15, { type: 'triangle', vol: 0.1 }); tone(659, 0.2, { type: 'triangle', vol: 0.1, at: 0.13 }); },
  alert() { tone(196, 0.35, { type: 'sawtooth', vol: 0.12, slide: 1.5 }); noise(0.25, { vol: 0.18, freq: 150, q: 0.7 }); },
  caught() { tone(140, 0.6, { type: 'sine', vol: 0.3, slide: 0.5 }); noise(0.4, { vol: 0.2, freq: 120 }); },
  dreidel() { for (let i = 0; i < 16; i++) noise(0.05, { vol: 0.07, freq: 2000 + (i % 2) * 800, q: 4, at: i * 0.12 }); },
  throw() { noise(0.2, { vol: 0.08, freq: 900, q: 0.6 }); },
  bad() { tone(220, 0.3, { type: 'square', vol: 0.07 }); tone(185, 0.4, { type: 'square', vol: 0.07, at: 0.2 }); noise(0.3, { vol: 0.15, freq: 800 }); },
  deliver() { [523, 659, 784].forEach((f, i) => tone(f, 0.35, { type: 'triangle', vol: 0.12, at: i * 0.08 })); },
  door() { tone(110, 1.2, { type: 'sawtooth', vol: 0.05, slide: 1.3 }); [523, 784, 1047].forEach((f, i) => tone(f, 0.6, { vol: 0.1, at: 0.3 + i * 0.1 })); },
  ability() { tone(660, 0.3, { type: 'sine', vol: 0.1, slide: 1.5 }); },
  click() { tone(700, 0.05, { type: 'triangle', vol: 0.06 }); },
  win() {
    const seq = [392, 523, 659, 784, 659, 784, 1047];
    seq.forEach((f, i) => tone(f, 0.5, { type: 'triangle', vol: 0.14, at: i * 0.16 }));
  },
  candle(i) { tone(523 * Math.pow(2, i / 12 * 2), 0.6, { type: 'sine', vol: 0.12 }); },
  heartbeat() { tone(62, 0.16, { type: 'sine', vol: 0.32 }); tone(55, 0.2, { type: 'sine', vol: 0.26, at: 0.17 }); },
  whoosh() { noise(0.35, { vol: 0.14, freq: 700, q: 0.4 }); tone(300, 0.3, { type: 'sine', vol: 0.05, slide: 2.2 }); },
  beep() { tone(660, 0.14, { type: 'square', vol: 0.06 }); },
  go() { [523, 784, 1047].forEach((f, i) => tone(f, 0.35, { type: 'square', vol: 0.06, at: i * 0.06 })); },
  bonus() { [784, 988, 1175, 1568].forEach((f, i) => tone(f, 0.22, { type: 'square', vol: 0.05, at: i * 0.06 })); },
  candleOut() { tone(523, 0.25, { type: 'triangle', vol: 0.1 }); tone(392, 0.35, { type: 'triangle', vol: 0.1, at: 0.18 }); tone(262, 0.5, { type: 'triangle', vol: 0.1, at: 0.4 }); },
  objective() { [659, 988].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.11, at: i * 0.1 })); },
  pop() { tone(880, 0.08, { type: 'sine', vol: 0.08, slide: 1.6 }); },
};

// soft ambient drone, darker when the night is dark
export function startDrone(dark) {
  if (!ctx) return;
  stopDrone();
  const notes = dark ? [55, 82.4, 98] : [65.4, 98, 130.8];
  const nodes = notes.map((f, i) => {
    const o = ctx.createOscillator();
    o.type = i === 0 ? 'sine' : 'triangle';
    o.frequency.value = f;
    const g = ctx.createGain();
    g.gain.value = 0.0;
    g.gain.linearRampToValueAtTime(i === 0 ? 0.5 : 0.18, ctx.currentTime + 3);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07 + i * 0.05;
    const lg = ctx.createGain(); lg.gain.value = 0.08;
    lfo.connect(lg); lg.connect(g.gain);
    o.connect(g); g.connect(musicGain);
    o.start(); lfo.start();
    return [o, lfo, g];
  });
  drone = nodes;
}

export function stopDrone() {
  if (!drone || !ctx) return;
  for (const [o, lfo, g] of drone) {
    g.gain.cancelScheduledValues(ctx.currentTime);
    g.gain.setValueAtTime(g.gain.value, ctx.currentTime);
    g.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.8);
    o.stop(ctx.currentTime + 1); lfo.stop(ctx.currentTime + 1);
  }
  drone = null;
}

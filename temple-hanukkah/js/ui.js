// DOM overlays: HUD, toasts, info cards, indicators, end-of-night quiz.
import * as THREE from 'three';
import { QUESTIONS, NIGHTS, POINTS } from './data.js';
import { cx } from './world.js';
import { sfx } from './audio.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ORD = ['', 'הראשון', 'השני', 'השלישי', 'הרביעי', 'החמישי', 'השישי', 'השביעי', 'השמיני'];

export class UI {
  constructor(app) {
    this.app = app;
    this.isTouch = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    this.toastT = null; this.infoT = null;
    this.indPool = [];
    this.mapUntil = 0;
    this.lastAction = null;
    this.vec = new THREE.Vector3();
  }

  show(id) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('on', s.id === id));
  }
  hideScreens() { document.querySelectorAll('.screen').forEach((s) => s.classList.remove('on')); }

  // ---------------- HUD
  showHUD(game) {
    $('hud').classList.remove('hidden');
    $('finaleText').classList.add('hidden');
    const n = game.nightData;
    $('nightTitle').textContent = `לילה ${n.n}: ${n.title}`;
    const ch = game.me.ch;
    $('charBadge').innerHTML = `<i style="background:${ch.color}"></i>${esc(ch.name)}`;
    $('abilityName').textContent = ch.ability.name;
    $('btnAbility').classList.toggle('hidden', ch.ability.key === 'push');
    $('controls').classList.toggle('desk', !this.isTouch);
    $('keysHint').textContent = this.isTouch ? '' : 'תנועה: WASD / חיצים · ריצה: Shift · פעולה: E או רווח · סביבון: Q · יכולת: F · מצלמה: גרירה בעכבר';
    $('minimap').classList.add('hidden');
    this.setHold(0);
    this.setAction('', 'none');
  }
  hideHUD() { $('hud').classList.add('hidden'); }

  setObjectives(list, score, dreidels, spits) {
    $('objList').innerHTML = list.map((o) => {
      const done = !o.exit && o.n >= o.of;
      const cls = o.exit ? 'exit' : (done ? 'done' : (o.optional ? 'opt' : ''));
      const right = o.exit ? '' : `<b>${o.n}/${o.of}</b>`;
      return `<li class="${cls}"><span>${esc(o.text)}</span>${right}</li>`;
    }).join('');
    $('spits').innerHTML = Array.from({ length: 7 }, (_, i) => `<i class="${i < spits ? 'got' : ''}"></i>`).join('');
    this.setScore(score, dreidels);
  }

  setScore(score, dreidels) {
    $('score').textContent = score;
    $('dreidelCount').textContent = dreidels;
  }

  setAction(label, kind) {
    const key = label + kind;
    if (key === this.lastAction) return;
    this.lastAction = key;
    const b = $('btnAction');
    $('actionLabel').textContent = label || 'פעולה';
    b.classList.toggle('idle', !label || kind === 'none');
    b.classList.toggle('ready', !!label && kind !== 'none');
  }

  setHold(f) {
    $('holdRing').style.strokeDashoffset = String(283 * (1 - Math.max(0, Math.min(1, f))));
  }

  setAbility(me) {
    const ab = me.ch.ability;
    const el = $('abilityCd');
    let txt = '';
    if (ab.oncePerNight && me.cunningUsed) txt = me.abilityT > 0 ? Math.ceil(me.abilityT) : '✕';
    else if (me.abilityCd > 0) txt = String(Math.ceil(me.abilityCd));
    if (el.textContent !== txt) el.textContent = txt;
  }

  toast(text, secs = 2.5) {
    const t = $('toast');
    t.textContent = text;
    t.classList.add('on');
    clearTimeout(this.toastT);
    this.toastT = setTimeout(() => t.classList.remove('on'), secs * 1000);
  }

  info(text) {
    const t = $('info');
    t.textContent = text;
    t.classList.add('on');
    clearTimeout(this.infoT);
    this.infoT = setTimeout(() => t.classList.remove('on'), 5500);
  }

  flash() {
    const f = $('flash');
    f.classList.add('on');
    requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('on')));
  }

  showMap(game, dur) {
    this.mapUntil = performance.now() / 1000 + dur;
    $('minimap').classList.remove('hidden');
  }

  drawMap(game) {
    const cv = $('minimap'), w = game.world;
    if (performance.now() / 1000 > this.mapUntil) { cv.classList.add('hidden'); return; }
    const s = 10;
    if (cv.width !== w.W * s) { cv.width = w.W * s; cv.height = w.H * s; }
    const g = cv.getContext('2d');
    g.clearRect(0, 0, cv.width, cv.height);
    // the map is drawn mirrored so that east is on the right as seen from the spawn
    for (let r = 0; r < w.H; r++) for (let c = 0; c < w.W; c++) {
      const ch = w.cellAt(c, r);
      g.fillStyle = ch === '#' ? '#3a3248' : ch ? '#6a6070' : '#c9b893';
      g.fillRect(c * s, r * s, s, s);
    }
    for (const z of w.zones) if (z.lit) { g.fillStyle = 'rgba(255,200,90,0.45)'; g.beginPath(); g.arc(z.x * s / 2, z.z * s / 2, z.r * s / 2, 0, 7); g.fill(); }
    const dot = (x, z, col, r = 4) => { g.fillStyle = col; g.beginPath(); g.arc(x * s / 2, z * s / 2, r, 0, 7); g.fill(); };
    for (const e of w.entities) {
      if (!e.alive) continue;
      if (e.type === 'spit') dot(e.x, e.z, '#ffffff', 5);
      else if (e.type === 'vessel') dot(e.x, e.z, '#ffd24a', 4);
      else if (e.type === 'idol') dot(e.x, e.z, '#b07ae0', 5);
      else if (e.type === 'carry') dot(e.x, e.z, '#ff9a3c', 4);
      else if (e.type === 'dreidel') dot(e.x, e.z, '#8fb8ff', 3);
    }
    for (const gd of game.guards) dot(gd.x, gd.z, '#ff3b2f', 5);
    for (const p of game.players.values()) dot(p.x, p.z, p.ch.color, p.isLocal ? 6 : 5);
  }

  updateIndicators(game) {
    if (!game.me) return;
    if (!$('minimap').classList.contains('hidden')) this.drawMap(game);
    const cam = game.E.camera, W = window.innerWidth, H = window.innerHeight;
    const items = [];
    for (const g of game.guards) {
      const d = Math.hypot(g.x - game.me.x, g.z - game.me.z);
      if (d > 14 || !(g.state === 'chase' || g.state === 'suspicious' || g.state === 'investigate')) continue;
      items.push({ x: g.x, z: g.z, y: 2.6, cls: g.state === 'chase' ? 'guard' : 'guard q', txt: g.state === 'chase' ? '!' : '?' });
    }
    for (const p of game.players.values()) if (!p.isLocal) items.push({ x: p.x, z: p.z, y: 2.6, color: p.ch.color, txt: p.ch.name[0], mate: true });
    let k = 0;
    const m = 34;
    for (const it of items) {
      this.vec.set(it.x, it.y, it.z).project(cam);
      let sx = (this.vec.x * 0.5 + 0.5) * W, sy = (-this.vec.y * 0.5 + 0.5) * H;
      const behind = this.vec.z > 1;
      const onScreen = !behind && sx > m && sx < W - m && sy > m && sy < H - m;
      if (onScreen) continue;
      if (behind) { sx = W - sx; sy = H - sy; if (Math.abs(sy - H / 2) < H * 0.3) sy = H - m; }
      const dx = sx - W / 2, dy = sy - H / 2;
      const sc = Math.min((W / 2 - m) / Math.abs(dx || 1e-3), (H / 2 - m) / Math.abs(dy || 1e-3));
      sx = W / 2 + dx * Math.min(1, sc); sy = H / 2 + dy * Math.min(1, sc);
      let el = this.indPool[k];
      if (!el) { el = document.createElement('div'); $('indicators').appendChild(el); this.indPool.push(el); }
      el.className = 'ind ' + (it.cls || '');
      el.style.display = 'grid';
      el.style.left = sx + 'px'; el.style.top = sy + 'px';
      el.style.background = it.mate ? it.color : '';
      if (el.textContent !== it.txt) el.textContent = it.txt;
      k++;
    }
    for (; k < this.indPool.length; k++) this.indPool[k].style.display = 'none';
  }

  togglePause() { this.app.togglePause(); }

  // ---------------- end of night
  levelDone(game, stats) {
    this.hideHUD();
    const n = stats.n;
    const final = !!NIGHTS[n - 1].finale;
    $('endKicker').textContent = `לילה ${n} מתוך 8`;
    $('endTitle').textContent = final ? 'המנורה דולקת!' : `הלילה ${ORD[n]} הושלם!`;
    const candle = (lit) => `<svg viewBox="0 0 46 80"><rect x="15" y="34" width="16" height="44" rx="3" fill="${lit ? '#f3e8c8' : '#cfc4a8'}" stroke="#8a6d3b" stroke-width="2"/>${lit ? '<path d="M23 6 C30 16 31 24 23 30 C15 24 16 16 23 6 Z" fill="#ffb238"/><path d="M23 14 C27 20 27 24 23 27 C19 24 19 20 23 14 Z" fill="#fff1a8"/>' : '<line x1="23" y1="26" x2="23" y2="34" stroke="#555" stroke-width="2"/>'}</svg>`;
    $('endCandles').innerHTML = [1, 2, 3].map((i) => candle(i <= stats.candles)).join('');
    const mm = Math.floor(stats.time / 60), ss = String(stats.time % 60).padStart(2, '0');
    $('endStats').innerHTML = [
      ['ניקוד', stats.score], ['זמן', `${mm}:${ss}`], ['כלי שרת', `${stats.vessels}/${stats.vesselsTotal}`], ['נתפסנו', stats.caught],
    ].map(([a, b], i) => `<div class="statBox"><span>${a}</span><b dir="ltr" ${i === 0 ? 'id="endScore"' : ''}>${b}</b></div>`).join('');
    game.team.candles = game.team.candles || {};
    game.team.candles[n] = Math.max(game.team.candles[n] || 0, stats.candles);
    this.app.onNightComplete(stats);
    $('endNext').classList.add('hidden');
    $('endWait').textContent = '';
    this.show('sc-end');
    this.runQuiz(QUESTIONS[n] || [], (correct) => this.app.onQuizDone(correct, final));
  }

  runQuiz(qs, done) {
    const box = $('quiz');
    let i = 0, correct = 0;
    const next = () => {
      if (i >= qs.length) { box.innerHTML = qs.length ? `<p class="small">ענית נכון על ${correct} מתוך ${qs.length} שאלות (+${correct * POINTS.question} נקודות)</p>` : ''; done(correct); return; }
      const q = qs[i];
      box.innerHTML = `<div class="q"><p>שאלה ${i + 1}: ${esc(q.q)}</p><div class="opts">${q.a.map((a, k) => `<button data-k="${k}">${esc(a)}</button>`).join('')}</div><div class="fb"></div></div>`;
      box.querySelectorAll('.opts button').forEach((b) => b.addEventListener('click', () => {
        if (box.dataset.locked === '1') return;
        box.dataset.locked = '1';
        const k = Number(b.dataset.k);
        const ok = k === q.c;
        if (ok) correct++;
        b.classList.add(ok ? 'right' : 'wrong');
        box.querySelectorAll('.opts button')[q.c].classList.add('right');
        box.querySelector('.fb').textContent = ok ? 'נכון מאוד!' : 'לא בדיוק. התשובה הנכונה מסומנת בירוק.';
        if (ok) sfx.pickup(); else sfx.bad();
        setTimeout(() => { box.dataset.locked = '0'; i++; next(); }, ok ? 1300 : 2200);
      }));
    };
    box.dataset.locked = '0';
    next();
  }

  finaleText() { $('finaleText').classList.remove('hidden'); }
}

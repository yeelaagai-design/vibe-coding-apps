// DOM overlays: HUD, key bar, prompts, waypoint, toasts, callouts, quiz and badges.
import * as THREE from 'three';
import { QUESTIONS, NIGHTS, POINTS } from './data.js';
import { sfx } from './audio.js';
import { input, bindChip } from './input.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ORD = ['', 'הראשון', 'השני', 'השלישי', 'הרביעי', 'החמישי', 'השישי', 'השביעי', 'השמיני'];
const PAR = [0, 100, 170, 200, 200, 190, 210, 210, 220]; // seconds for the speed badge

export class UI {
  constructor(app) {
    this.app = app;
    this.isTouch = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    this.toastT = null; this.infoT = null; this.callT = null;
    this.indPool = [];
    this.mapUntil = 0;
    this.lastAction = null;
    this.vec = new THREE.Vector3();
    this.kb = {};
    this.lastCandles = '';
  }

  show(id) { document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('on', s.id === id)); }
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
    $('minimap').classList.add('hidden');
    this.buildKeybar(ch);
    this.lastCandles = '';
    this.objDone = undefined;
    const ob = $('objectives');
    ob.dataset.pinned = '0';
    if (!this.obBound) {
      this.obBound = true;
      ob.addEventListener('pointerdown', (e) => {
        if (!document.body.classList.contains('compact')) return;
        e.preventDefault(); e.stopPropagation();
        const pin = ob.dataset.pinned !== '1';
        ob.dataset.pinned = pin ? '1' : '0';
        ob.classList.toggle('open', pin);
      });
    }
    this.peekObjectives(5000);
    this.setHold(0);
    this.setAction('', 'none');
    this.setDanger(0, 0);
  }
  hideHUD() {
    $('hud').classList.add('hidden');
    this.clearMessages();
    this.setDanger(0, 0);
    $('prompt').classList.remove('on');
    $('waypoint').classList.remove('on');
  }

  buildKeybar(ch) {
    const push = ch.ability.key === 'push';
    // on a phone the big buttons already cover action, dreidel and ability: keep the bar short
    const chips = this.isTouch ? [
      ['run', '', 'ריצה'],
      ['cam', '', 'מצלמה לאחור'],
      ['act', '', 'פעולה'],
    ] : [
      ['move', '<kbd>W A S D</kbd><kbd>חיצים</kbd>', 'הליכה'],
      ['run', '<kbd>Shift</kbd>', 'ריצה'],
      ['act', '<kbd>E</kbd><kbd>רווח</kbd>', 'פעולה'],
      ['dreidel', '<kbd>Q</kbd>', 'סביבון'],
      push ? null : ['ability', '<kbd>F</kbd>', ch.ability.name],
      ['cam', '<kbd>עכבר</kbd>', 'מצלמה'],
      ['pause', '<kbd>Esc</kbd>', 'הפסקה'],
    ];
    $('keybar').innerHTML = chips.filter(Boolean).map(([k, keys, lbl]) => `<span class="kc" data-k="${k}">${keys}<span class="kl">${esc(lbl)}</span><b class="kx"></b></span>`).join('');
    this.kb = {};
    $('keybar').querySelectorAll('.kc').forEach((el) => {
      this.kb[el.dataset.k] = { el, lbl: el.querySelector('.kl'), x: el.querySelector('.kx'), state: '' };
      el.setAttribute('role', 'button');
      bindChip(el, el.dataset.k);
    });
  }

  chip(k, state, label, extra) {
    const c = this.kb[k];
    if (!c) return;
    if (c.state !== state) { c.el.className = 'kc ' + state; c.state = state; }
    if (label !== undefined && c.lbl.textContent !== label) c.lbl.textContent = label;
    const ex = extra === undefined ? '' : String(extra);
    if (c.x.textContent !== ex) c.x.textContent = ex;
  }

  setObjectives(list, score, dreidels, spits) {
    const req = list.filter((o) => !o.optional && !o.exit);
    const done = req.filter((o) => o.n >= o.of).length;
    const exit = list.some((o) => o.exit);
    $('objSum').textContent = exit ? 'לשער!' : `משימות ${done}/${req.length}`;
    // compact screens: the list folds away and opens for a moment when something is done
    if (this.objDone !== undefined && done > this.objDone) this.peekObjectives();
    this.objDone = done;
    $('objList').innerHTML = list.map((o) => {
      const done = !o.exit && o.n >= o.of;
      const cls = o.exit ? 'exit' : (done ? 'done' : (o.optional ? 'opt' : ''));
      const right = o.exit ? '' : `<b>${o.n}/${o.of}</b>`;
      return `<li class="${cls}"><span>${esc(o.text)}</span>${right}</li>`;
    }).join('');
    const old = $('spits').querySelectorAll('i.got').length;
    $('spits').innerHTML = Array.from({ length: 7 }, (_, i) => `<i class="${i < spits ? 'got' : ''}${i < spits && i >= old && old > 0 ? ' pop' : ''}"></i>`).join('');
    this.setScore(score, dreidels);
  }

  peekObjectives(ms = 3200) {
    const o = $('objectives');
    if (o.dataset.pinned === '1') return;
    o.classList.add('open');
    clearTimeout(this.peekT);
    this.peekT = setTimeout(() => { if (o.dataset.pinned !== '1') o.classList.remove('open'); }, ms);
  }

  // three candles of the night rating, live
  setNightCandles(c) {
    const key = c.join('');
    if (key === this.lastCandles) return;
    this.lastCandles = key;
    const names = ['השלמת המשימות', 'כל כלי השרת', 'בלי להיתפס'];
    $('nightCandles').innerHTML = c.map((lit, i) => `<span class="nc ${lit ? 'lit' : ''}" title="${names[i]}"><i></i><small>${names[i]}</small></span>`).join('');
  }

  setScore(score, dreidels) {
    const el = $('score');
    if (el.textContent !== String(score)) {
      el.textContent = score;
      el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
    }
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
    const v = Math.max(0, Math.min(1, f));
    $('holdRing').style.strokeDashoffset = String(283 * (1 - v));
    $('prompt').style.setProperty('--p', v);
  }

  // toasts and info cards share one queue: one message on screen at a time,
  // and nothing new appears while a big callout is playing
  toast(text, secs = 2.5) { this.enqueue({ el: 'toast', text, secs }); }

  enqueue(m) {
    this.queue = this.queue || [];
    if (this.current && this.current.text === m.text) return;
    if (this.queue.some((q) => q.text === m.text)) return;
    this.queue.push(m);
    if (this.queue.length > 3) this.queue.splice(this.queue.findIndex((q) => q.el === 'toast'), 1);
    this.pump();
  }

  pump() {
    clearTimeout(this.pumpT);
    if (this.current) return;
    const wait = (this.calloutUntil || 0) - performance.now();
    if (wait > 0) { this.pumpT = setTimeout(() => this.pump(), wait + 30); return; }
    const m = this.queue && this.queue.shift();
    if (!m) return;
    this.current = m;
    const el = $(m.el);
    el.textContent = m.text;
    el.classList.add('on');
    this.msgT = setTimeout(() => {
      el.classList.remove('on');
      this.current = null;
      this.pumpT = setTimeout(() => this.pump(), 250);
    }, m.secs * 1000);
  }

  clearMessages() {
    this.queue = []; this.current = null;
    clearTimeout(this.msgT); clearTimeout(this.pumpT);
    $('toast').classList.remove('on'); $('info').classList.remove('on');
  }

  // big gamer-style announcement in the middle of the screen
  callout(text, cls = '') {
    const c = $('callout');
    c.className = '';
    c.textContent = text;
    void c.offsetWidth;
    c.className = 'on ' + cls;
    this.calloutUntil = performance.now() + 1500;
    clearTimeout(this.callT);
    this.callT = setTimeout(() => { c.className = ''; }, 1900);
  }

  info(text) { this.enqueue({ el: 'info', text, secs: 4.8 }); }

  flash() {
    const f = $('flash');
    f.classList.add('on');
    requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('on')));
  }

  setDanger(level, kind) {
    const v = $('vignette');
    const cls = level <= 0 ? '' : (kind === 2 ? 'chase' : (kind === 3 ? 'safe' : 'sus'));
    if (v.dataset.c !== cls) { v.className = cls; v.dataset.c = cls; }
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

  // screen position of a 3D point
  project(x, y, z, cam) {
    this.vec.set(x, y, z).project(cam);
    const W = window.innerWidth, H = window.innerHeight;
    return { sx: (this.vec.x * 0.5 + 0.5) * W, sy: (-this.vec.y * 0.5 + 0.5) * H, behind: this.vec.z > 1, W, H };
  }

  // everything that changes every frame
  frame(game) {
    if (!game.me || !game.world) return;
    const me = game.me, cam = game.E.camera;
    if (!$('minimap').classList.contains('hidden')) this.drawMap(game);
    this.updateIndicators(game);

    // ---- key bar
    const t = game.curTarget;
    const act = t && t.kind !== 'none';
    this.chip('act', act ? 'hot' : (t ? 'off' : (this.isTouch ? 'gone' : '')), t && t.kind === 'hold' ? 'להחזיק' : 'פעולה');
    const near = game.dangerNear;
    this.chip('dreidel', me.dreidels <= 0 ? 'off' : (near >= 1 ? 'hot' : ''), undefined, me.dreidels);
    const ab = me.ch.ability;
    const used = ab.oncePerNight && me.cunningUsed;
    const ready = !used && me.abilityCd <= 0;
    this.chip('ability', ready ? (near >= 1 ? 'hot' : 'ready') : 'off', undefined, ready ? '' : (used ? (me.abilityT > 0 ? Math.ceil(me.abilityT) : 'נוצל') : Math.ceil(me.abilityCd)));
    const runLbl = me.running && game.noisyNear ? 'ריצה: שומעים אותך!' : (input.runLock ? 'ריצה: פועלת' : 'ריצה');
    this.chip('run', me.running && game.noisyNear ? 'warn' : (input.runLock ? 'lock' : ''), runLbl);
    const el = $('abilityCd');
    const txt = used ? (me.abilityT > 0 ? String(Math.ceil(me.abilityT)) : '✕') : (me.abilityCd > 0 ? String(Math.ceil(me.abilityCd)) : '');
    if (el.textContent !== txt) el.textContent = txt;

    // ---- world prompt over the thing we can use
    const pr = $('prompt');
    if (t && t.e && !game.finale) {
      const h = t.e.type === 'idol' ? 3.2 : (t.e.type === 'post' ? 3.9 : 2.3);
      const p = this.project(t.e.x, h, t.e.z, cam);
      if (!p.behind) {
        pr.classList.add('on');
        pr.classList.toggle('dim', t.kind === 'none');
        pr.classList.toggle('hold', t.kind === 'hold');
        pr.style.transform = `translate(-50%,-100%) translate(${p.sx}px,${p.sy}px)`;
        const keys = t.kind === 'none' ? '' : (this.isTouch ? 'פעולה' : 'E / רווח');
        if (pr.dataset.l !== t.label + keys + t.kind) {
          pr.dataset.l = t.label + keys + t.kind;
          pr.querySelector('.pk').textContent = keys;
          pr.querySelector('.pl').textContent = t.label;
          pr.querySelector('.ph').textContent = t.kind === 'hold' ? 'להחזיק' : '';
        }
      } else pr.classList.remove('on');
    } else pr.classList.remove('on');

    // ---- waypoint to the next goal
    const wp = $('waypoint');
    const goal = this.app.markers && !game.finale ? game.nextGoal() : null;
    if (goal) {
      const d = Math.hypot(goal.x - me.x, goal.z - me.z);
      if (d < 2.6 && t) { wp.classList.remove('on'); }
      else {
        const p = this.project(goal.x, goal.y || 2.4, goal.z, cam);
        const m = 46;
        // keep the marker inside the free play area: below the top HUD, above the buttons
        const top = $('hudHead').getBoundingClientRect().bottom + 34;
        const bottom = p.H - (this.isTouch ? 150 : 110);
        let { sx, sy } = p;
        const off = p.behind || sx < m || sx > p.W - m || sy < top || sy > bottom;
        if (p.behind) { sx = p.W - sx; sy = bottom; }
        if (off) {
          const cx = p.W / 2, cy = (top + bottom) / 2;
          const dx = sx - cx, dy = sy - cy;
          const k = Math.min((p.W / 2 - m) / Math.abs(dx || 1e-3), ((bottom - top) / 2) / Math.abs(dy || 1e-3), 1);
          sx = cx + dx * k; sy = cy + dy * k;
          wp.style.setProperty('--ang', Math.atan2(dy, dx) + 'rad');
        }
        wp.classList.add('on');
        wp.classList.toggle('edge', off);
        wp.style.transform = `translate(-50%,-50%) translate(${sx}px,${sy}px)`;
        const dt = `${Math.round(d)} מ'`;
        if (wp.dataset.d !== dt + goal.label) {
          wp.dataset.d = dt + goal.label;
          wp.querySelector('.wd').textContent = dt;
          wp.querySelector('.wt').textContent = goal.label;
        }
      }
    } else wp.classList.remove('on');

    // ---- safety and danger
    const safe = !!game.world.zoneAt(me.x, me.z);
    $('safeChip').classList.toggle('on', safe && !game.finale);
    if (game.dangerNear >= 2) this.setDanger(1, 2);
    else if (game.dangerNear >= 1) this.setDanger(1, 1);
    else if (safe) this.setDanger(1, 3);
    else this.setDanger(0, 0);
  }

  updateIndicators(game) {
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

  // 3, 2, 1, go
  countdown(done) {
    const el = $('countdown');
    const steps = ['3', '2', '1', 'יוצאים!'];
    let i = 0;
    const tick = () => {
      if (i >= steps.length) { el.className = ''; done(); return; }
      el.textContent = steps[i];
      el.className = '';
      void el.offsetWidth;
      el.className = i === steps.length - 1 ? 'on go' : 'on';
      if (i === steps.length - 1) sfx.go(); else sfx.beep();
      i++;
      setTimeout(tick, i === steps.length ? 650 : 620);
    };
    tick();
  }

  // ---------------- end of night
  levelDone(game, stats) {
    this.hideHUD();
    const n = stats.n;
    const final = !!NIGHTS[n - 1].finale;
    $('endKicker').textContent = `לילה ${n} מתוך 8`;
    $('endTitle').textContent = final ? 'המנורה דולקת!' : `הלילה ${ORD[n]} הושלם!`;
    const candle = (lit, i) => `<svg viewBox="0 0 46 80" style="animation-delay:${0.25 + i * 0.35}s" class="${lit ? 'lit' : ''}"><rect x="15" y="34" width="16" height="44" rx="3" fill="${lit ? '#f3e8c8' : '#cfc4a8'}" stroke="#8a6d3b" stroke-width="2"/>${lit ? '<path d="M23 6 C30 16 31 24 23 30 C15 24 16 16 23 6 Z" fill="#ffb238"/><path d="M23 14 C27 20 27 24 23 27 C19 24 19 20 23 14 Z" fill="#fff1a8"/>' : '<line x1="23" y1="26" x2="23" y2="34" stroke="#555" stroke-width="2"/>'}</svg>`;
    $('endCandles').innerHTML = [1, 2, 3].map((i) => candle(i <= stats.candles, i)).join('');
    for (let i = 0; i < stats.candles; i++) setTimeout(() => sfx.candle(i * 2), 250 + i * 350);
    const mm = Math.floor(stats.time / 60), ss = String(stats.time % 60).padStart(2, '0');
    $('endStats').innerHTML = [
      ['ניקוד', stats.score], ['זמן', `${mm}:${ss}`], ['כלי שרת', `${stats.vessels}/${stats.vesselsTotal}`], ['נתפסנו', stats.caught],
    ].map(([a, b], i) => `<div class="statBox"><span>${a}</span><b dir="ltr" ${i === 0 ? 'id="endScore"' : ''}>${b}</b></div>`).join('');
    game.team.candles = game.team.candles || {};
    game.team.candles[n] = Math.max(game.team.candles[n] || 0, stats.candles);
    this.badges = [];
    $('endBadges').innerHTML = '';
    if (stats.caught === 0) this.badges.push(['צל במקדש', 'אף אחד לא נתפס']);
    if (stats.vesselsTotal && stats.vessels >= stats.vesselsTotal) this.badges.push(['אספן כלים', 'כל כלי השרת נאספו']);
    if (stats.time <= PAR[n]) this.badges.push(['מהיר כמו מכבי', `סיימתם תוך פחות מ-${Math.round(PAR[n] / 60 * 10) / 10} דקות`]);
    if (stats.escapes >= 1) this.badges.push(['חמקמק', `ברחתם מחייל ${stats.escapes === 1 ? 'פעם אחת' : stats.escapes + ' פעמים'}`]);
    if (stats.dreidelHits >= 1) this.badges.push(['אמן הסביבון', 'סביבון הסיח את דעתו של חייל']);
    if (stats.silent >= 1) this.badges.push(['טיהור שקט', 'טיהרתם בלי שאף חייל חשד']);
    this.renderBadges();
    this.app.onNightComplete(stats);
    $('endNext').classList.add('hidden');
    $('endWait').textContent = '';
    this.show('sc-end');
    this.runQuiz(QUESTIONS[n] || [], (correct) => {
      if (correct === (QUESTIONS[n] || []).length && correct > 0) { this.badges.push(['חכמי החנוכה', 'כל התשובות נכונות']); this.renderBadges(); sfx.bonus(); }
      this.app.onQuizDone(correct, final);
    });
  }

  renderBadges() {
    const shown = $('endBadges').children.length;
    $('endBadges').innerHTML = this.badges.map(([t, d], i) => `<div class="badge" style="animation-delay:${i < shown ? 0 : (shown ? 0.1 : 0.9) + (i - shown) * 0.25}s;${i < shown ? 'animation:none' : ''}"><b>${esc(t)}</b><span>${esc(d)}</span></div>`).join('');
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
        box.querySelector('.fb').textContent = ok ? `נכון מאוד! +${POINTS.question}` : 'לא בדיוק. התשובה הנכונה מסומנת בירוק.';
        if (ok) sfx.pickup(); else sfx.bad();
        setTimeout(() => { box.dataset.locked = '0'; i++; next(); }, ok ? 1300 : 2200);
      }));
    };
    box.dataset.locked = '0';
    next();
  }

  finaleText() { $('finaleText').classList.remove('hidden'); }
}

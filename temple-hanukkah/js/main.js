// App shell: renderer, menus, lobby and the glue between Game, UI and Net.
import * as THREE from 'three';
import { CHARACTERS, charById, NIGHTS, POINTS } from './data.js';
import * as M from './models.js';
import { World } from './world.js';
import { Game } from './game.js';
import { UI } from './ui.js';
import { Net } from './net.js';
import { FX } from './fx.js';
import { input, initInput, resetInput, showJoystick } from './input.js';
import { initAudio, setSound, soundOn, stopDrone, sfx } from './audio.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// small portrait: head, headwear and robe in the character's colours
function avatar(c) {
  const hat = c.head === 'priest' ? '<rect x="15" y="5" width="14" height="7" rx="1" fill="#fbf8ef"/>'
    : c.head === 'veil' ? `<path d="M10 17 Q22 0 34 17 L36 34 L8 34 Z" fill="${c.trim}"/>`
    : c.head === 'band' ? `<rect x="13" y="10" width="18" height="3" rx="1.5" fill="${c.trim}"/>`
    : `<path d="M13 15 Q22 3 31 15 Z" fill="${c.trim}"/>`;
  const beard = c.beard ? `<path d="M17 20 Q22 31 27 20 Z" fill="${c.beard}"/>` : '';
  return `<svg viewBox="0 0 44 44" width="44" height="44"><path d="M9 44 L13 27 Q22 22 31 27 L35 44 Z" fill="${c.robe}" stroke="rgba(0,0,0,.25)"/>${c.head === 'veil' ? hat : ''}<circle cx="22" cy="16" r="7.5" fill="#d9a27a"/>${beard}${c.head !== 'veil' ? hat : ''}</svg>`;
}

const store = {
  get() { try { return JSON.parse(localStorage.getItem('mtm_progress') || '{}'); } catch (e) { return {}; } },
  set(v) { try { localStorage.setItem('mtm_progress', JSON.stringify(v)); } catch (e) { /* ignore */ } },
};

class App {
  constructor() {
    this.initEngine();
    this.ui = new UI(this);
    this.game = new Game(this.E, this.ui);
    this.net = null;
    this.mode = 'solo';
    this.night = 1;
    this.difficulty = 'family';
    this.myChar = null;
    this.lobby = [];
    this.team = { score: 0, spits: 0, vessels: 0, candles: {} };
    this.inGame = false;
    this.markers = store.get().markers !== false;
    this.updateCompact();
    window.addEventListener('resize', () => this.updateCompact());
    initInput(this.E.renderer.domElement);
    this.bindMenus();
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.inGame && !this.isMulti && !this.game.paused) this.togglePause(true); });
    this.buildBackdrop();
    this.loop();
    $('loading').classList.add('hidden');
    const join = new URLSearchParams(location.search).get('join');
    this.renderHanukkiah();
    if (join && /^\d{4}$/.test(join)) { $('joinCode').value = join; this.go('invited'); }
    else this.ui.show('sc-title');
  }

  // ------------------------------------------------ engine
  initEngine() {
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    $('stage').appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 400);
    const hemi = new THREE.HemisphereLight(0x8a90c8, 0x4a3a28, 1.0);
    const moon = new THREE.DirectionalLight(0x9fb2ff, 0.6);
    moon.position.set(-30, 60, -20);
    scene.add(hemi, moon, new THREE.AmbientLight(0x30283a, 0.8));
    M.initTextures();
    // sky: stars and moon ignore the fog
    const starGeo = new THREE.BufferGeometry();
    const pts = [];
    for (let i = 0; i < 900; i++) {
      const th = Math.random() * Math.PI * 2, ph = Math.random() * 0.45 * Math.PI;
      const r = 180;
      pts.push(Math.cos(th) * Math.cos(ph) * r, Math.sin(ph) * r + 10, Math.sin(th) * Math.cos(ph) * r);
    }
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xfff6dd, size: 1.4, sizeAttenuation: false, fog: false }));
    const moonS = M.sprite(M.TEX.glow, 40, 0xfff2cc);
    moonS.material.fog = false;
    moonS.position.set(-90, 110, -100);
    const sky = new THREE.Group();
    sky.add(stars, moonS);
    scene.add(sky);
    this.E = { renderer, scene, camera, hemi, moon, sky };
    this.E.fx = new FX(scene, camera);
    window.addEventListener('resize', () => {
      renderer.setSize(window.innerWidth, window.innerHeight);
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
    });
  }

  buildBackdrop() {
    this.backdrop = new World(NIGHTS[1]);
    this.backdrop.zones.slice(0, 2).forEach((z) => this.backdrop.litZone(z));
    this.E.scene.add(this.backdrop.group);
    this.E.scene.fog = new THREE.FogExp2(0x0d1430, 0.025);
    this.E.scene.background = new THREE.Color(0x0b1028);
    this.bdT = 0;
  }

  removeBackdrop() {
    if (!this.backdrop) return;
    this.E.scene.remove(this.backdrop.group);
    this.backdrop = null;
  }

  loop() {
    let last = performance.now();
    const frame = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (this.inGame) { this.game.update(dt); this.adaptResolution(dt); }
      else if (this.backdrop) {
        this.bdT += dt;
        this.backdrop.update(this.bdT);
        const a = this.bdT * 0.05;
        const c = { x: 22, z: 18 };
        this.E.camera.position.set(c.x + Math.sin(a) * 20, 9 + Math.sin(this.bdT * 0.2), c.z + Math.cos(a) * 20);
        this.E.camera.lookAt(c.x, 1.5, c.z);
      }
      this.E.sky.position.copy(this.E.camera.position);
      this.E.renderer.render(this.E.scene, this.E.camera);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // the title screen hanukkiah: one candle for every night completed, lit from the right
  renderHanukkiah() {
    const prog = store.get();
    const lit = new Set(Object.keys(prog.candles || {}).filter((k) => prog.candles[k] > 0).map(Number));
    const xs = [330, 295, 260, 225, 135, 100, 65, 30];
    const prev = this.prevLit || lit;
    const candle = (n, x) => {
      const on = lit.has(n), fresh = on && !prev.has(n);
      return `<g class="${fresh ? 'fresh' : ''}"><rect x="${x - 6}" y="62" width="12" height="30" rx="2" fill="${on ? '#f6eed6' : '#7d7563'}"/>`
        + (on ? `<path class="fl" d="M${x} 38 C${x + 8} 48 ${x + 7} 56 ${x} 60 C${x - 7} 56 ${x - 8} 48 ${x} 38 Z" fill="#ffae3a"/><path d="M${x} 47 C${x + 4} 52 ${x + 4} 56 ${x} 58 C${x - 4} 56 ${x - 4} 52 ${x} 47 Z" fill="#fff2b0"/>` : '')
        + `<text x="${x}" y="110" text-anchor="middle" font-size="11" fill="${on ? '#ffdb7a' : '#8f876f'}">${n}</text></g>`;
    };
    const svg = `<svg viewBox="0 0 360 120" role="img" aria-label="חנוכייה: ${lit.size} נרות דולקים">
      <rect x="14" y="92" width="332" height="7" rx="3" fill="#c9932a"/>
      <rect x="174" y="92" width="12" height="18" fill="#c9932a"/><rect x="150" y="108" width="60" height="8" rx="3" fill="#c9932a"/>
      ${xs.map((x, i) => candle(i + 1, x)).join('')}
      <rect x="172" y="34" width="16" height="58" rx="2" fill="#f6eed6"/>
      <path class="fl" d="M180 8 C190 20 189 28 180 32 C171 28 170 20 180 8 Z" fill="#ffae3a"/><path d="M180 18 C185 24 185 28 180 30 C175 28 175 24 180 18 Z" fill="#fff2b0"/>
    </svg>`;
    $('hanukkiah').innerHTML = svg + `<p>${lit.size ? `הדלקתם ${lit.size} ${lit.size === 1 ? 'נר' : 'נרות'} מתוך 8` : 'כל לילה שתסיימו ידליק כאן נר'}</p>`;
    this.prevLit = lit;
  }

  // phones and small windows get a lighter HUD
  updateCompact() {
    const touch = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    const compact = touch || window.innerHeight < 560 || window.innerWidth < 760;
    document.body.classList.toggle('compact', compact);
    document.body.classList.toggle('touch', touch);
    this.compact = compact;
  }

  goFullscreen(force) {
    const el = document.documentElement;
    const fs = document.fullscreenElement || document.webkitFullscreenElement;
    if (fs && !force) return;
    if (!this.ui.isTouch && !force) return;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!req) return;
    try {
      const p = req.call(el, { navigationUI: 'hide' });
      if (p && p.then) p.then(() => { try { screen.orientation.lock('landscape').catch(() => {}); } catch (e) { /* ignore */ } }).catch(() => {});
    } catch (e) { /* not allowed here */ }
  }

  toggleFullscreen() {
    const fs = document.fullscreenElement || document.webkitFullscreenElement;
    if (fs) { const ex = document.exitFullscreen || document.webkitExitFullscreen; if (ex) ex.call(document); }
    else this.goFullscreen(true);
  }

  // keep the frame rate up on slower phones by lowering the render resolution
  adaptResolution(dt) {
    if (!this.inGame || this.game.paused) return;
    this.frameAcc = (this.frameAcc || 0) + dt; this.frameN = (this.frameN || 0) + 1;
    if (this.frameAcc < 2) return;
    const avg = this.frameAcc / this.frameN;
    this.frameAcc = 0; this.frameN = 0;
    const max = Math.min(window.devicePixelRatio || 1, 1.6);
    let pr = this.E.renderer.getPixelRatio();
    if (avg > 0.028 && pr > 0.75) pr = Math.max(0.75, pr - 0.2);
    else if (avg < 0.018 && pr < max) pr = Math.min(max, pr + 0.1);
    else return;
    this.E.renderer.setPixelRatio(pr);
    this.E.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  // ------------------------------------------------ menus
  bindMenus() {
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-go]');
      if (b) {
        initAudio(); sfx.click();
        if (b.dataset.go === 'new' || b.dataset.go === 'invited') this.goFullscreen();
        this.go(b.dataset.go);
      }
    });
    document.querySelectorAll('.soundToggle').forEach((b) => b.addEventListener('click', () => {
      initAudio(); setSound(!soundOn()); this.refreshSoundLabels();
    }));
    $('diffSeg').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      this.difficulty = b.dataset.diff;
      $('diffSeg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    });
    $('nightsNext').addEventListener('click', () => { sfx.click(); this.afterNights(); });
    $('charsGo').addEventListener('click', () => { sfx.click(); this.charsGo(); });
    $('charsBack').addEventListener('click', () => { sfx.click(); this.leaveNet(); this.go(this.mode === 'guest' ? 'title' : 'nights'); });
    $('joinGo').addEventListener('click', () => { initAudio(); this.joinGame(); });
    $('joinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') this.joinGame(); });
    $('joinCode').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4); });
    $('introGo').addEventListener('click', () => { sfx.click(); this.goFullscreen(); this.beginPlay(); });
    $('fsToggle').addEventListener('click', () => this.toggleFullscreen());
    $('endNext').addEventListener('click', () => { sfx.click(); this.nextNight(); });
    $('pauseResume').addEventListener('click', () => this.togglePause(false));
    $('pauseQuit').addEventListener('click', () => this.quitToTitle());
    $('markerToggle').addEventListener('click', () => {
      this.markers = !this.markers;
      const prog = store.get(); prog.markers = this.markers; store.set(prog);
      this.refreshSoundLabels();
    });
  }

  refreshSoundLabels() {
    document.querySelectorAll('.soundToggle').forEach((b) => { b.textContent = soundOn() ? 'סאונד: פועל' : 'סאונד: כבוי'; });
    $('markerToggle').textContent = this.markers ? 'סימון היעד הבא: פועל' : 'סימון היעד הבא: כבוי';
  }

  go(where) {
    switch (where) {
      case 'title': this.quitToTitle(); break;
      case 'new': case 'mode': this.ui.show('sc-mode'); break;
      case 'solo': this.mode = 'solo'; this.showNights(); break;
      case 'friends': this.mode = 'host'; this.showNights(); break;
      case 'nights': this.showNights(); break;
      case 'invited': this.mode = 'guest'; $('joinMsg').textContent = ''; this.ui.show('sc-join'); setTimeout(() => $('joinCode').focus(), 50); break;
      default: break;
    }
  }

  showNights() {
    const prog = store.get();
    const max = Math.max(1, Math.min(8, prog.maxNight || 1));
    this.night = Math.min(max, this.night || 1);
    if (this.night < max && !this.pickedNight) this.night = max;
    const candles = prog.candles || {};
    $('nightGrid').innerHTML = NIGHTS.map((n) => {
      const locked = n.n > max;
      const flames = Array.from({ length: n.n }, (_, i) => `<i class="${candles[n.n] ? 'lit' : ''}"></i>`).join('');
      return `<button class="nightBtn ${n.n === this.night ? 'on' : ''}" data-n="${n.n}" ${locked ? 'disabled' : ''}><span class="flames">${flames}</span><b>לילה ${n.n}</b><small>${esc(n.title)}</small></button>`;
    }).join('');
    $('nightGrid').querySelectorAll('.nightBtn').forEach((b) => b.addEventListener('click', () => {
      this.night = Number(b.dataset.n); this.pickedNight = true;
      $('nightGrid').querySelectorAll('.nightBtn').forEach((x) => x.classList.toggle('on', x === b));
    }));
    this.ui.show('sc-nights');
  }

  afterNights() {
    this.myChar = null;
    this.team = this.freshTeam(this.night);
    if (this.mode === 'solo') { this.showChars(); return; }
    // host: open the room
    this.leaveNet();
    if (!Net.available()) { this.message('אין חיבור', 'משחק עם חברים צריך חיבור לאינטרנט. אפשר לשחק לבד.'); return; }
    this.net = new Net();
    this.lobby = [{ id: 'host', charId: null }];
    this.showChars();
    $('gameCode').textContent = '....';
    $('charsNote').textContent = 'פותחים חדר משחק...';
    this.net.onMessage = (from, msg) => this.hostMessage(from, msg);
    this.net.onJoin = (id) => {
      this.lobby.push({ id, charId: null }); this.sendLobby(); this.renderLobby();
      if (this.inGame) this.ui.toast('שחקן חדש הצטרף. הוא ייכנס בלילה הבא', 3);
    };
    this.net.onLeave = (id) => this.hostLeave(id);
    this.net.host((code) => {
      $('gameCode').textContent = code;
      const url = `${location.origin}${location.pathname}?join=${code}`;
      this.drawQR(url);
      $('charsNote').textContent = 'בוחרים דמות ומחכים לחברים. אפשר לצאת לדרך בכל רגע.';
    }, (err) => {
      $('charsNote').textContent = 'לא הצלחנו לפתוח חדר משחק. בדקו את החיבור לאינטרנט ונסו שוב.';
      console.warn(err);
    });
  }

  freshTeam(night) {
    const prog = store.get();
    // spits from earlier nights are assumed found when starting mid-way
    return { score: 0, spits: Math.max(0, night - 1), vessels: 0, candles: Object.assign({}, prog.candles || {}) };
  }

  drawQR(text) {
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(text); qr.make();
      $('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    } catch (e) { $('qr').textContent = ''; }
  }

  showChars() {
    const host = this.mode === 'host', guest = this.mode === 'guest';
    $('lobbyBox').classList.toggle('hidden', !host && !guest);
    $('charsTitle').textContent = guest ? 'בוחרים דמות' : 'בוחרים דמות';
    $('charsGo').classList.toggle('hidden', guest);
    $('charsGo').disabled = !this.myChar;
    $('charsNote').textContent = guest ? 'דמות אפורה כבר נבחרה על ידי שחקן אחר.' : '';
    if (guest) { $('gameCode').textContent = this.net ? this.net.code : ''; $('qr').innerHTML = ''; }
    this.renderChars();
    this.renderLobby();
    this.ui.show('sc-chars');
  }

  takenBy(charId) {
    const me = this.mode === 'guest' ? this.net && this.net.myId : 'host';
    const l = this.lobby.find((p) => p.charId === charId && p.id !== me);
    return l || null;
  }

  renderChars() {
    $('charGrid').innerHTML = CHARACTERS.map((c) => {
      const taken = this.mode !== 'solo' && this.takenBy(c.id);
      const on = this.myChar === c.id;
      return `<button class="charCard ${on ? 'on' : ''} ${taken ? 'taken' : ''}" data-c="${c.id}" ${taken ? 'disabled' : ''}>
        <span class="av" style="background:${c.color}">${avatar(c)}</span><b>${esc(c.name)}</b><span class="who">${esc(c.who)}</span>
        <span class="ab"><strong>${esc(c.ability.name)}:</strong> ${esc(c.ability.desc)}${c.passive ? '. ' + esc(c.passive) : ''}</span>
        ${taken ? '<span class="tag">תפוס</span>' : ''}</button>`;
    }).join('');
    $('charGrid').querySelectorAll('.charCard').forEach((b) => b.addEventListener('click', () => this.pickChar(b.dataset.c)));
  }

  renderLobby() {
    if (this.mode === 'solo') return;
    $('lobbyPlayers').innerHTML = this.lobby.map((p, i) => {
      const c = p.charId ? charById(p.charId) : null;
      const label = (p.id === 'host' ? 'המארח' : `שחקן ${i + 1}`) + (c ? `: ${c.name}` : ': בוחר דמות...');
      const mine = (this.mode === 'host' && p.id === 'host') || (this.mode === 'guest' && this.net && p.id === this.net.myId);
      return `<li><i style="background:${c ? c.color : '#bbb'}"></i>${esc(label)}${mine ? ' (את/ה)' : ''}</li>`;
    }).join('');
  }

  pickChar(id) {
    sfx.click();
    if (this.mode === 'guest') { this.net.toHost({ t: 'pick', charId: id }); return; }
    if (this.mode === 'host' && this.takenBy(id)) return;
    this.myChar = id;
    if (this.mode === 'host') { this.lobby[0].charId = id; this.sendLobby(); }
    this.renderChars(); this.renderLobby();
    $('charsGo').disabled = false;
  }

  charsGo() {
    if (!this.myChar) return;
    if (this.mode === 'solo') {
      this.startNight({ night: this.night, difficulty: this.difficulty, players: [{ id: 'me', charId: this.myChar }], localId: 'me', isHost: true, net: null, pureJar: Math.floor(Math.random() * 6) });
    } else if (this.mode === 'host') {
      this.hostStart(this.night);
    }
  }

  // ------------------------------------------------ hosting
  sendLobby() {
    if (!this.net) return;
    this.net.broadcast({ t: 'lobby', lobby: this.lobby, night: this.night, started: this.inGame });
  }

  hostMessage(from, msg) {
    const lp = this.lobby.find((p) => p.id === from);
    if (msg.t === 'hello') { this.sendLobby(); return; }
    if (msg.t === 'pick' && lp) {
      if (this.takenByOther(msg.charId, from)) { this.net.send(from, { t: 'pickFail' }); return; }
      lp.charId = msg.charId;
      this.sendLobby(); this.renderChars(); this.renderLobby();
      return;
    }
    if (msg.t === 'answers') {
      this.team.score += POINTS.question * Math.max(0, Math.min(3, msg.n | 0));
      this.net.broadcast({ t: 'score', sc: this.team.score });
      const es = $('endScore'); if (es) es.textContent = this.team.score;
      return;
    }
    if (this.inGame) this.game.onNet(from, msg);
  }

  takenByOther(charId, who) { return this.lobby.some((p) => p.charId === charId && p.id !== who); }

  hostLeave(id) {
    const lp = this.lobby.find((p) => p.id === id);
    this.lobby = this.lobby.filter((p) => p.id !== id);
    this.sendLobby(); this.renderChars(); this.renderLobby();
    if (this.inGame && this.game.players && this.game.players.has(id)) {
      const p = this.game.players.get(id);
      this.E.scene.remove(p.obj);
      this.game.players.delete(id);
      this.ui.toast(`${p.ch.name} יצא מהמשחק`, 3);
    } else if (lp && lp.charId) this.ui.toast(`${charById(lp.charId).name} יצא מהמשחק`, 3);
  }

  hostStart(night) {
    const players = this.lobby.filter((p) => p.charId).map((p) => ({ id: p.id, charId: p.charId }));
    if (!players.some((p) => p.id === 'host')) return;
    const cfg = { night, difficulty: this.difficulty, players, pureJar: Math.floor(Math.random() * 6), team: this.team };
    this.net.broadcast({ t: 'start', cfg });
    this.startNight({ ...cfg, localId: 'host', isHost: true, net: this.net });
  }

  // ------------------------------------------------ joining
  joinGame() {
    const code = $('joinCode').value.trim();
    if (!/^\d{4}$/.test(code)) { $('joinMsg').textContent = 'הקוד הוא 4 ספרות'; return; }
    if (!Net.available()) { $('joinMsg').textContent = 'אין חיבור לאינטרנט'; return; }
    this.leaveNet();
    this.mode = 'guest';
    $('joinMsg').textContent = 'מתחברים...';
    $('joinGo').disabled = true;
    this.net = new Net();
    this.net.onMessage = (from, msg) => this.guestMessage(msg);
    this.net.onLeave = () => { if (this.mode === 'guest') this.message('המשחק נגמר', 'המארח יצא מהמשחק או שהחיבור נקטע.'); };
    this.net.join(code, () => {
      $('joinGo').disabled = false;
      this.myChar = null; this.lobby = [];
      this.net.toHost({ t: 'hello' });
      this.showChars();
    }, (err) => {
      $('joinGo').disabled = false;
      $('joinMsg').textContent = err && err.type === 'peer-unavailable' ? 'לא מצאנו משחק עם הקוד הזה. בדקו את הקוד ונסו שוב.' : 'לא הצלחנו להתחבר. בדקו את החיבור לאינטרנט ונסו שוב.';
      this.leaveNet();
    });
  }

  guestMessage(msg) {
    if (msg.t === 'lobby') {
      this.lobby = msg.lobby;
      const me = this.lobby.find((p) => p.id === this.net.myId);
      this.myChar = me ? me.charId : null;
      if (!this.inGame) {
        this.renderChars(); this.renderLobby();
        $('charsNote').textContent = this.myChar
          ? (msg.started ? 'המשחק כבר התחיל. תצטרפו בלילה הבא.' : 'מחכים שהמארח יצא לדרך...')
          : 'דמות אפורה כבר נבחרה על ידי שחקן אחר.';
      }
      return;
    }
    if (msg.t === 'pickFail') { this.ui.toast('הדמות הזאת כבר תפוסה', 2); return; }
    if (msg.t === 'full') { this.message('המשחק מלא', 'כבר יש 4 שחקנים במשחק הזה.'); return; }
    if (msg.t === 'start') {
      const cfg = msg.cfg;
      if (!cfg.players.some((p) => p.id === this.net.myId)) return;
      this.team = cfg.team;
      this.startNight({ ...cfg, localId: this.net.myId, isHost: false, net: this.net });
      return;
    }
    if (msg.t === 'score') { this.team.score = msg.sc; const es = $('endScore'); if (es) es.textContent = msg.sc; return; }
    if (msg.t === 'next') { $('endWait').textContent = ''; return; }
    if (msg.t === 'go') { this.beginPlay(true); return; }
    if (this.inGame) this.game.onNet('host', msg);
  }

  // ------------------------------------------------ playing
  startNight(cfg) {
    initAudio();
    this.removeBackdrop();
    this.night = cfg.night;
    cfg.team = this.team;
    resetInput();
    this.game.start(cfg);
    this.game.paused = true;
    this.inGame = true;
    this.isMulti = !!cfg.net;
    const n = NIGHTS[cfg.night - 1];
    $('introKicker').textContent = `לילה ${n.n} מתוך 8`;
    $('introTitle').textContent = n.title;
    $('introGoal').textContent = n.goal;
    const ch = charById(cfg.players.find((p) => p.id === cfg.localId).charId);
    const rows = this.ui.isTouch
      ? [['ג\'ויסטיק בצד שמאל', 'הליכה (עד הסוף = ריצה)'], ['גרירה בצד ימין', 'סיבוב המצלמה'], ['כפתור הפעולה', 'לחיצה ארוכה ליד פסל'], ['סביבון', 'זורקים כדי להסיח את דעת החיילים'], [ch.ability.name, ch.ability.desc], ['הסרגל למעלה', 'אפשר ללחוץ על כל פעולה שכתובה בו']]
      : [['WASD / חיצים', 'הליכה'], ['Shift', 'ריצה (רועשת)'], ['E / רווח', 'פעולה (להחזיק ליד פסל)'], ['Q', 'זריקת סביבון'], ['F', `${ch.ability.name}: ${ch.ability.desc}`], ['גרירה בעכבר', 'סיבוב המצלמה'], ['הסרגל למעלה', 'אפשר גם ללחוץ עליו בעכבר']];
    $('introCtl').innerHTML = rows.map(([k, v]) => `<div><kbd>${esc(k)}</kbd><span>${esc(v)}</span></div>`).join('');
    $('introHelp').open = !this.compact;
    const guest = this.mode === 'guest';
    $('introGo').classList.toggle('hidden', guest);
    $('introWait').textContent = guest ? 'מחכים שהמארח יתחיל...' : (this.isMulti ? 'כולם יוצאים לדרך יחד כשהמארח לוחץ.' : '');
    this.ui.hideHUD();
    this.ui.show('sc-intro');
    // camera already behind the player
    this.game.renderCommon(0.016);
  }

  beginPlay(fromHost) {
    if (this.counting) return;
    if (this.mode === 'host' && this.net) this.net.broadcast({ t: 'go' });
    this.ui.hideScreens();
    this.game.ui.showHUD(this.game);
    this.game.updateObjectives();
    this.counting = true;
    this.ui.countdown(() => {
      this.counting = false;
      if (!this.inGame) return;
      this.game.paused = false;
      input.enabled = true;
      if (this.ui.isTouch) showJoystick(true);
    });
    if (this.ui.isTouch && window.innerHeight > window.innerWidth * 1.2 && this.night === 1) setTimeout(() => this.ui.toast('טיפ: נוח יותר לשחק כשהטלפון לרוחב', 4), 6500);
  }

  togglePause(force) {
    if (!this.inGame || this.game.done || this.game.finale || this.counting) return;
    const open = $('sc-pause').classList.contains('on');
    const want = force === undefined ? !open : force;
    if (want) {
      this.refreshSoundLabels();
      $('pauseNote').textContent = this.isMulti ? 'שימו לב: במשחק עם חברים המשחק ממשיך לרוץ.' : '';
      this.ui.show('sc-pause');
      if (!this.isMulti) this.game.paused = true;
      input.enabled = false;
      showJoystick(false);
    } else {
      this.ui.hideScreens();
      this.game.paused = false;
      input.enabled = true;
      if (this.ui.isTouch) showJoystick(true);
    }
  }

  onNightComplete(stats) {
    input.enabled = false;
    resetInput();
    showJoystick(false);
    const prog = store.get();
    prog.maxNight = Math.max(prog.maxNight || 1, Math.min(8, stats.n + 1));
    prog.candles = prog.candles || {};
    prog.candles[stats.n] = Math.max(prog.candles[stats.n] || 0, stats.candles);
    store.set(prog);
  }

  onQuizDone(correct, final) {
    if (this.mode === 'guest') this.net.toHost({ t: 'answers', n: correct });
    else this.team.score += POINTS.question * correct;
    if (this.mode === 'host' && this.net) this.net.broadcast({ t: 'score', sc: this.team.score });
    const es = $('endScore'); if (es) es.textContent = this.team.score;
    if (final) {
      setTimeout(() => this.showFinal(), 900);
      return;
    }
    if (this.mode === 'guest') { $('endWait').textContent = 'מחכים שהמארח ימשיך ללילה הבא...'; return; }
    $('endNext').classList.remove('hidden');
  }

  showFinal() {
    const c = this.team.candles || {};
    const total = Object.values(c).reduce((a, b) => a + b, 0);
    $('finalStats').innerHTML = [['ניקוד', this.team.score], ['נרות', `${total}/24`], ['כלי שרת', this.team.vessels || 0]]
      .map(([a, b]) => `<div class="statBox"><span>${a}</span><b dir="ltr">${b}</b></div>`).join('');
    this.ui.show('sc-final');
  }

  nextNight() {
    const n = this.night + 1;
    if (n > 8) { this.showFinal(); return; }
    if (this.mode === 'host') this.hostStart(n);
    else this.startNight({ night: n, difficulty: this.difficulty, players: [{ id: 'me', charId: this.myChar }], localId: 'me', isHost: true, net: null, pureJar: Math.floor(Math.random() * 6) });
  }

  message(title, text) {
    this.endGame();
    $('msgTitle').textContent = title;
    $('msgText').textContent = text;
    this.ui.show('sc-msg');
  }

  endGame() {
    this.inGame = false;
    input.enabled = false;
    showJoystick(false);
    stopDrone();
    this.game.cleanup();
    this.ui.hideHUD();
    if (!this.backdrop) this.buildBackdrop();
  }

  leaveNet() {
    if (this.net) { this.net.onLeave = null; this.net.close(); }
    this.net = null;
    this.lobby = [];
  }

  quitToTitle() {
    this.leaveNet();
    this.endGame();
    this.pickedNight = false;
    this.mode = 'solo';
    this.renderHanukkiah();
    this.ui.show('sc-title');
  }
}

window.addEventListener('error', (e) => { console.error('game error', e.message); });
window.app = new App();

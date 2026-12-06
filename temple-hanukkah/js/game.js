// Core gameplay: players, guards, interactions, objectives. The host (or the
// solo player) owns the rules; guests mirror events and snapshots.
import * as THREE from 'three';
import { charById, NIGHTS, POINTS, DIFFICULTY, PLAYER_SPEED, INFO, VESSELS } from './data.js';
import { World, cellOf, cx } from './world.js';
import * as M from './models.js';
import { input, pollKeyboard, consumeEdges, showJoystick } from './input.js';
import { sfx, startDrone } from './audio.js';

const STATE_CODE = { patrol: 0, suspicious: 1, investigate: 2, chase: 3, back: 4, frozen: 5, look: 6, spin: 7 };
const SPIN_TIME = { family: 6, maccabi: 4 };
const CODE_STATE = Object.fromEntries(Object.entries(STATE_CODE).map(([k, v]) => [v, k]));
const CONE_N = 14;
const HEAVY = new Set(['stone', 'curtain', 'jar']);
const CARRY_LABEL = { stone: 'אבן', bread: 'לחם', incense: 'קטורת', curtain: 'פרוכת', jar: 'פך שמן' };
const DELIVER_LABEL = {
  stone: 'אבני המזבח למחסן', bread: 'לחם הפנים לשולחן', incense: 'קטורת למזבח הזהב', curtain: 'פרוכת חדשה',
};

const lerpAngle = (a, b, t) => {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};
const angDiff = (a, b) => {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

export class Game {
  constructor(engine, ui) {
    this.E = engine;
    this.ui = ui;
    this.world = null;
    this.running = false;
    this.paused = false;
    this.time = 0;
    this.lampPool = [];
  }

  // ---------------------------------------------------------------- setup
  start(cfg) {
    this.cleanup();
    this.cfg = cfg;
    this.isHost = cfg.isHost;
    this.net = cfg.net || null;
    this.localId = cfg.localId;
    this.team = cfg.team;
    this.diff = DIFFICULTY[cfg.difficulty] || DIFFICULTY.family;
    this.nightData = NIGHTS[cfg.night - 1];
    this.world = new World(this.nightData);
    this.E.scene.add(this.world.group);
    this.setAtmosphere();

    // night 8: menorah already assembled, oil jar marked
    this.pureJar = cfg.pureJar ?? 0;
    if (this.nightData.finale && this.world.menorah) this.world.menorah.visible = true;

    this.players = new Map();
    const sp = this.world.spawns[0] || { x: 3, z: 3 };
    const offs = [[0, 0], [1.1, 0], [0, 1.1], [1.1, 1.1]];
    cfg.players.forEach((pl, i) => {
      const ch = charById(pl.charId);
      const obj = M.makeCharacter(ch);
      const [ox, oz] = offs[i % 4];
      const [x, z] = this.world.collide(sp.x + ox, sp.z + oz, 0.35);
      obj.position.set(x, 0, z);
      this.E.scene.add(obj);
      const isLocal = pl.id === this.localId;
      const arrow = M.makeArrow(ch.color, isLocal);
      obj.add(arrow);
      const lamp = new THREE.PointLight(0xffc27a, isLocal ? 16 : 9, this.world.dark ? 7.5 : 9.5, 1.5);
      lamp.position.set(0.2, 2.1, 0.3);
      obj.add(lamp);
      const carryHolder = new THREE.Group();
      carryHolder.position.set(0, 1.25, 0.45);
      obj.add(carryHolder);
      this.players.set(pl.id, {
        id: pl.id, ch, obj, arrow, lamp, carryHolder, isLocal,
        x, z, ry: Math.PI, tx: x, tz: z, try: Math.PI, speed: 0, moving: false, running: false,
        carrying: [], dreidels: 3,
        abilityCd: 0, abilityT: 0, cunningUsed: false, hiddenT: 0, shadowT: 0, dashT: 0, invuln: 2,
      });
    });
    this.me = this.players.get(this.localId);
    // face the direction with open space behind us (for the camera), leaning toward the map centre
    const midX = this.world.W * 1, midZ = this.world.H * 1;
    const toMid = Math.atan2(midX - sp.x, midZ - sp.z);
    let face = toMid, bestScore = -Infinity;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const back = this.world.solidRay(sp.x, sp.z, -Math.sin(a), -Math.cos(a), 6);
      const ahead = this.world.solidRay(sp.x, sp.z, Math.sin(a), Math.cos(a), 10);
      const sc = Math.min(back, 5) * 0.5 + Math.min(ahead, 12) * 0.6 + Math.cos(angDiff(a, toMid)) * 1.2;
      if (sc > bestScore) { bestScore = sc; face = a; }
    }
    for (const p of this.players.values()) { p.ry = p.try = face; }
    this.camYaw = face;
    this.camPos = new THREE.Vector3(this.me.x, 6, this.me.z + 6);

    this.guards = this.nightData.guards.map((gd, i) => this.makeGuard(gd, i));
    if (this.isHost) this.guards.forEach((g) => this.buildPatrol(g));

    // objective counters
    const ents = this.world.entities;
    this.totals = {
      idols: ents.filter((e) => e.type === 'idol').length,
      spit: ents.filter((e) => e.type === 'spit').length,
      posts: ents.filter((e) => e.type === 'post').length,
      vessels: ents.filter((e) => e.type === 'vessel').length,
      deliver: {},
    };
    ents.filter((e) => e.type === 'carry').forEach((e) => { this.totals.deliver[e.kind] = (this.totals.deliver[e.kind] || 0) + 1; });
    this.prog = { idols: 0, spit: 0, posts: 0, vessels: 0, deliver: {}, menorah: !!this.nightData.finale, jar: false, lit: false, exitOpen: false };
    this.stats = { caught: 0, start: 0, escapes: 0, dreidelHits: 0, silent: 0 };
    this.fx = this.E.fx;
    this.fx.clear();
    this.exitFx = [];
    this.dangerNear = 0; this.noisyNear = false; this.beatT = 0;
    this.curTarget = null;
    this.checkpoint = { x: sp.x, z: sp.z };
    this.noises = [];
    this.thrown = [];
    this.beams = [];
    this.time = 0;
    this.holdT = 0; this.holdId = null;
    this.snapT = 0; this.posT = 0;
    this.done = false;
    this.finale = null;
    this.tutorialStep = 0;
    this.remoteInputs = new Map();
    this.lastToast = '';
    this.ui.showHUD(this);
    this.updateObjectives();
    this.running = true;
    this.paused = false;
    startDrone(this.world.dark);
    if (this.nightData.tutorial) this.ui.toast(this.ui.isTouch ? 'הזיזו את הדמות עם הג\'ויסטיק בצד שמאל של המסך' : 'זזים עם המקשים WASD או החיצים. Shift לריצה', 6);
  }

  setAtmosphere() {
    const dark = this.world.dark;
    const s = this.E.scene;
    s.fog = new THREE.FogExp2(dark ? 0x07091a : 0x0d1430, dark ? 0.06 : 0.04);
    s.background = new THREE.Color(dark ? 0x05060f : 0x0b1028);
    this.E.hemi.intensity = dark ? 0.7 : 1.25;
    this.E.moon.intensity = dark ? 0.25 : 0.6;
  }

  cleanup() {
    if (this.E.fx) this.E.fx.clear();
    if (this.world) {
      this.E.scene.remove(this.world.group);
      this.world.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    }
    if (this.players) for (const p of this.players.values()) this.E.scene.remove(p.obj);
    if (this.guards) for (const g of this.guards) { this.E.scene.remove(g.obj); this.E.scene.remove(g.cone); }
    if (this.thrown) for (const t of this.thrown) this.E.scene.remove(t.obj);
    if (this.beams) for (const b of this.beams) this.E.scene.remove(b.obj);
    this.world = null;
    this.running = false;
  }

  makeGuard(gd, i) {
    const obj = M.makeGuard();
    const [c, r] = gd.path[0];
    const g = {
      i, obj, x: cx(c), z: cx(r), ry: gd.face || 0, tx: cx(c), tz: cx(r), try: gd.face || 0,
      face: gd.face, sentry: !!gd.sentry, blindT: 0,
      waypoints: gd.path.map((p) => p.slice()), loop: [], li: 0,
      path: null, pi: 0, state: 'patrol', susp: 0, stateT: 0, frozenT: 0,
      target: null, lastSeen: null, repathT: 0, speed: 0, lookT: 0,
    };
    obj.position.set(g.x, 0, g.z);
    this.E.scene.add(obj);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((CONE_N + 2) * 3), 3));
    const idx = [];
    for (let k = 1; k <= CONE_N; k++) idx.push(0, k, k + 1);
    geo.setIndex(idx);
    g.cone = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide }));
    g.cone.frustumCulled = false;
    this.E.scene.add(g.cone);
    return g;
  }

  buildPatrol(g) {
    const w = this.world;
    let pts = g.waypoints.filter(([c, r]) => w.isOpen(c, r) && !w.cellLit(c, r));
    if (!pts.length) {
      const near = w.nearestOpen(cellOf(g.x), cellOf(g.z), true);
      pts = [near];
    }
    const loop = [];
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k], b = pts[(k + 1) % pts.length];
      if (pts.length === 1) { loop.push(a); break; }
      const seg = w.findPath(a[0], a[1], b[0], b[1], true);
      if (seg) loop.push(...seg.slice(0, -1));
      else loop.push(a);
    }
    g.loop = loop.length ? loop : pts;
    // continue from the closest loop point
    let best = 0, bd = Infinity;
    g.loop.forEach(([c, r], k) => { const d = (cx(c) - g.x) ** 2 + (cx(r) - g.z) ** 2; if (d < bd) { bd = d; best = k; } });
    g.li = best;
    if (g.state === 'patrol') this.pathTo(g, g.loop[g.li]);
  }

  pathTo(g, cell) {
    const w = this.world;
    const c0 = cellOf(g.x), r0 = cellOf(g.z);
    const p = w.findPath(c0, r0, cell[0], cell[1], !w.cellLit(c0, r0));
    g.path = p ? p.map(([c, r]) => [cx(c), cx(r)]) : null;
    g.pi = g.path && g.path.length > 1 ? 1 : 0;
    return !!p;
  }

  // ---------------------------------------------------------------- loop
  update(dt) {
    if (!this.running) return;
    dt = Math.min(dt, 0.05);
    this.time += dt;
    this.world.update(this.time);
    if (this.finale) { this.updateFinale(dt); this.renderCommon(dt); return; }
    pollKeyboard();
    if (input.pauseEdge) { this.ui.togglePause(); }
    if (!this.paused && !this.done) {
      this.updateLocal(dt);
      if (this.isHost) this.updateHost(dt);
    }
    this.renderCommon(dt);
    consumeEdges();
  }

  updateLocal(dt) {
    const me = this.me, ch = me.ch;
    this.camYaw += input.camDX; input.camDX = 0;
    const fx = Math.sin(this.camYaw), fz = Math.cos(this.camYaw);
    const rx = -fz, rz = fx;
    let mvx = fx * input.my + rx * input.mx;
    let mvz = fz * input.my + rz * input.mx;
    const mag = Math.min(1, Math.hypot(mvx, mvz));
    me.moving = mag > 0.08;
    me.running = me.moving && (input.run || input.runLock);
    if (input.camReset) { input.camReset = false; this.camYaw = me.ry; input.lastManualCam = -10; }
    if (input.moveHint) { input.moveHint = false; this.ui.toast(this.ui.isTouch ? 'מזיזים את הדמות בג\'ויסטיק בצד שמאל של המסך' : 'זזים עם WASD או החיצים', 2.5); }
    me.abilityCd = Math.max(0, me.abilityCd - dt);
    me.abilityT = Math.max(0, me.abilityT - dt);
    me.dashT = Math.max(0, me.dashT - dt);
    if (!this.isHost) me.invuln = Math.max(0, me.invuln - dt); // the host ticks it in updateHost
    if (me.moving) {
      let sp = (me.running ? PLAYER_SPEED.run : PLAYER_SPEED.walk) * ch.speed * Math.min(1, mag);
      if (me.dashT > 0) sp *= 1.6;
      if (me.carrying.some((k) => HEAVY.has(k))) sp *= 0.85;
      const d = Math.hypot(mvx, mvz) || 1;
      mvx /= d; mvz /= d;
      const [nx, nz] = this.world.collide(me.x + mvx * sp * dt, me.z + mvz * sp * dt, 0.35);
      me.speed = Math.hypot(nx - me.x, nz - me.z) / dt;
      me.x = nx; me.z = nz;
      me.ry = lerpAngle(me.ry, Math.atan2(mvx, mvz), Math.min(1, dt * 12));
      // gentle auto-follow camera
      // the camera swings behind us only while we walk forward-ish, so walking sideways stays straight
      const now = performance.now() / 1000;
      if (now - input.lastManualCam > 1.2) {
        const diff = angDiff(this.camYaw, Math.atan2(mvx, mvz));
        const fwd = Math.cos(diff);
        if (fwd > 0.35) this.camYaw += diff * Math.min(1, dt * (this.ui.isTouch ? 2.4 : 1.4) * fwd * fwd);
      }
      me.stepT = (me.stepT || 0) + dt * sp;
      if (me.stepT > 1.6) { me.stepT = 0; sfx.step(me.running ? 0.09 : 0.04); }
      me.dustT = (me.dustT || 0) + dt;
      if ((me.running || me.dashT > 0) && me.dustT > 0.09) {
        me.dustT = 0;
        this.fx.burst(me.x - mvx * 0.4, 0.2, me.z - mvz * 0.4, { n: 2, puff: true, color: me.dashT > 0 ? 0x8a7ac8 : 0xb8a380, speed: 0.6, up: 0.5, life: 0.55, gravity: 0, drag: 2 });
      }
    } else me.speed = 0;

    this.updateInteraction(dt);

    if (input.dreidelEdge) this.throwDreidel();
    if (input.abilityEdge) this.useAbility();

    if (!this.isHost) {
      this.posT += dt;
      if (this.posT > 0.066) {
        this.posT = 0;
        this.net.toHost({ t: 'pos', x: +me.x.toFixed(2), z: +me.z.toFixed(2), ry: +me.ry.toFixed(2), mv: me.moving ? (me.running ? 2 : 1) : 0, dash: me.dashT > 0 ? 1 : 0 });
      }
    }
    this.tutorial();
    this.hints();
  }

  // one-time tips the first time a player meets a sentry or a heavy stone
  hints() {
    const me = this.me;
    if (!this.hintSentry) {
      const s = this.guards.find((g) => g.sentry && Math.hypot(g.x - me.x, g.z - me.z) < 13);
      if (s) {
        this.hintSentry = true;
        this.ui.callout('שומר קבוע!', 'red');
        setTimeout(() => this.ui.toast(this.ui.isTouch ? 'זורקים סביבון לכיוונו (כפתור הסביבון): הוא ילך אליו ויתהפנט לכמה שניות' : 'זורקים סביבון (Q) לכיוונו: הוא ילך אליו ויתהפנט לכמה שניות', 6), 1200);
      }
    }
    if (!this.hintBlock) {
      const b = this.world.entities.find((e) => e.type === 'block' && Math.hypot(e.x - me.x, e.z - me.z) < 7);
      if (b) {
        this.hintBlock = true;
        this.ui.toast(me.ch.id === 'yehuda' ? 'אבן כבדה! יהודה יכול להזיז אותה ולפתוח קיצור דרך' : 'את האבן המסומנת רק יהודה יכול להזיז', 4.5);
      }
    }
  }

  // nearest thing the action button would use
  currentTarget() {
    const me = this.me;
    let best = null, bd = Infinity;
    for (const e of this.world.entities) {
      if (!e.alive) continue;
      let range = 0, label = '', kind = '';
      if (e.type === 'idol') { range = 2.0; label = 'לסלק את הפסל'; kind = 'hold'; }
      else if (e.type === 'post' && !e.fixed) { range = 2.1; label = 'לתקן את השער'; kind = 'hold'; }
      else if (e.type === 'jar') { range = 1.6; label = 'לבדוק את הפך'; kind = 'press'; }
      else if (e.type === 'block') { range = 2.2; label = me.ch.id === 'yehuda' ? 'להזיז את האבן' : 'רק יהודה מזיז אבנים'; kind = me.ch.id === 'yehuda' ? 'press' : 'none'; }
      else if (e.type === 'stand' && this.nightData.n === 7 && !this.prog.menorahBuilt) {
        range = 2.4; kind = this.prog.spit ? 'press' : 'none'; label = this.prog.spit ? 'להרכיב את המנורה' : 'צריך את השפוד השביעי';
      } else if (e.type === 'stand' && this.nightData.finale && !this.prog.lit) {
        const has = me.carrying.includes('jar');
        const pure = this.prog.idols >= this.totals.idols;
        range = 2.4; kind = has && pure ? 'press' : 'none';
        label = !pure ? 'קודם מטהרים את כל הפסלים' : (has ? 'להדליק את המנורה' : 'צריך פך שמן טהור');
      } else continue;
      const d = Math.hypot(e.x - me.x, e.z - me.z);
      if (d < range && d < bd) { bd = d; best = { e, label, kind }; }
    }
    return best;
  }

  updateInteraction(dt) {
    const me = this.me;
    const w = this.world;
    // auto pickups and deliveries
    for (const e of w.entities) {
      if (!e.alive || e.pending) continue;
      const d = Math.hypot(e.x - me.x, e.z - me.z);
      if ((e.type === 'spit' || e.type === 'vessel' || e.type === 'dreidel') && d < 1.25) {
        e.pending = true; this.request({ a: 'pick', id: e.id });
      } else if (e.type === 'carry' && d < 1.3 && me.carrying.length < me.ch.carry) {
        e.pending = true; this.request({ a: 'pick', id: e.id });
      } else if (e.type === 'target' && d < 2.3 && me.carrying.includes(e.kind) && !(me.pendingDeliver > this.time)) {
        me.pendingDeliver = this.time + 0.6; this.request({ a: 'deliver', id: e.id });
      }
    }
    const t = this.currentTarget();
    this.curTarget = t;
    this.ui.setAction(t ? t.label : '', t ? t.kind : 'none');
    if (t && t.kind === 'hold' && input.action) {
      if (this.holdId !== t.e.id) { this.holdId = t.e.id; this.holdT = 0; }
      this.holdT += dt;
      const need = t.e.type === 'idol' ? 1.3 : 1.8;
      this.ui.setHold(this.holdT / need);
      if (Math.floor(this.holdT * 8) !== Math.floor((this.holdT - dt) * 8)) sfx.hold();
      if (this.holdT >= need && !t.e.pending) {
        t.e.pending = true;
        this.request({ a: t.e.type === 'idol' ? 'idol' : 'post', id: t.e.id });
        this.holdT = 0; this.ui.setHold(0);
      }
    } else {
      if (this.holdT > 0) this.ui.setHold(0);
      this.holdT = 0; this.holdId = null;
    }
    if (t && t.kind === 'press' && input.actionEdge) {
      const e = t.e;
      if (e.type === 'jar') { e.pending = true; this.request({ a: 'jar', id: e.id }); }
      else if (e.type === 'block') {
        const dx = e.x - me.x, dz = e.z - me.z;
        const dir = Math.abs(dx) > Math.abs(dz) ? [Math.sign(dx), 0] : [0, Math.sign(dz)];
        this.request({ a: 'push', id: e.id, dir });
      } else if (e.type === 'stand' && this.nightData.n === 7) this.request({ a: 'menorah' });
      else if (e.type === 'stand' && this.nightData.finale) this.request({ a: 'light' });
    } else if (t && t.kind === 'none' && input.actionEdge && t.label) this.ui.toast(t.label, 2);
  }

  throwDreidel() {
    const me = this.me;
    if (me.dreidels <= 0) { this.ui.toast('אין סביבונים. חפשו עוד בדרך', 2); return; }
    const dx = Math.sin(me.ry), dz = Math.cos(me.ry);
    const len = Math.min(7, this.world.solidRay(me.x, me.z, dx, dz, 7) - 0.6);
    const [x, z] = this.world.collide(me.x + dx * Math.max(1, len), me.z + dz * Math.max(1, len), 0.25);
    this.request({ a: 'dreidel', x, z });
  }

  useAbility() {
    const me = this.me, ab = me.ch.ability;
    if (ab.key === 'push') { this.ui.toast('יהודה מזיז אבנים עם כפתור הפעולה', 2.5); return; }
    if (ab.oncePerNight && me.cunningUsed) { this.ui.toast('כבר השתמשת בתושייה הלילה', 2); return; }
    if (me.abilityCd > 0) { this.ui.toast(`${ab.name}: עוד ${Math.ceil(me.abilityCd)} שניות`, 1.5); return; }
    me.abilityCd = ab.cooldown; me.abilityT = ab.duration;
    if (ab.oncePerNight) me.cunningUsed = true;
    sfx.ability();
    if (ab.key === 'dash') { sfx.whoosh(); this.fx.burst(me.x, 1, me.z, { n: 18, color: 0xb68cff, speed: 3, up: 1 }); }
    if (ab.key === 'cunning') this.fx.burst(me.x, 1.2, me.z, { n: 40, color: 0xff7ad0, speed: 2.5, up: 2.5, life: 1.4 });
    if (ab.key === 'shadow') this.fx.burst(me.x, 0.8, me.z, { n: 30, color: 0x3a3a6a, speed: 2, up: 1.5, puff: true, life: 1.2 });
    if (ab.key === 'seer') this.showBeams(ab.duration);
    else if (ab.key === 'map') this.ui.showMap(this, ab.duration);
    else if (ab.key === 'dash') me.dashT = ab.duration;
    this.request({ a: 'ability', key: ab.key });
    this.ui.toast(`${ab.name}!`, 1.5);
  }

  showBeams(dur) {
    const targets = this.world.entities.filter((e) => e.alive && (e.type === 'spit' || (e.type === 'jar' && e.idx === this.pureJar)));
    for (const e of targets) {
      const obj = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.6, 30, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0xfff0b0, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      obj.position.set(e.x, 15, e.z);
      this.E.scene.add(obj);
      this.beams.push({ obj, until: this.time + dur });
    }
  }

  request(action) {
    if (this.isHost) this.hostHandle(this.localId, action);
    else this.net.toHost({ t: 'act', ...action });
  }

  // ---------------------------------------------------------------- host rules
  emit(ev) {
    ev.sc = this.team.score;
    this.applyEvent(ev);
    if (this.net && this.isHost) this.net.broadcast({ t: 'ev', ev });
  }

  addScore(n) { this.team.score = Math.max(0, this.team.score + n); }

  hostHandle(pid, a) {
    const p = this.players.get(pid);
    if (!p || this.done) return;
    const w = this.world;
    const e = a.id ? w.byId.get(a.id) : null;
    const near = (ent, r) => ent && Math.hypot(ent.x - p.x, ent.z - p.z) < r;
    switch (a.a) {
      case 'idol':
        if (e && e.alive && e.type === 'idol' && near(e, 3.5)) {
          this.addScore(POINTS.idol);
          const silent = !this.guards.some((g) => ['suspicious', 'chase', 'investigate', 'look'].includes(g.state));
          if (silent) { this.addScore(25); this.stats.silent++; }
          this.emit({ e: 'idol', id: e.id, pid, silent: silent ? 1 : 0 });
        }
        else if (e) this.unpend(pid, e.id);
        break;
      case 'post':
        if (e && e.type === 'post' && !e.fixed && near(e, 3.5)) { this.addScore(POINTS.gate); this.emit({ e: 'post', id: e.id, pid }); }
        else if (e) this.unpend(pid, e.id);
        break;
      case 'pick': {
        if (!e || !e.alive || !near(e, 3)) { if (e) this.unpend(pid, e.id); break; }
        if (e.type === 'carry' && p.carrying.length >= p.ch.carry) { this.unpend(pid, e.id); break; }
        if (e.type === 'spit') this.addScore(POINTS.spit);
        if (e.type === 'vessel') this.addScore(POINTS.vessel);
        this.emit({ e: 'pick', id: e.id, pid });
        break;
      }
      case 'deliver': {
        if (!e || e.type !== 'target' || !p.carrying.includes(e.kind) || !near(e, 3.5)) break;
        this.addScore(POINTS.deliver);
        this.emit({ e: 'deliver', id: e.id, pid, kind: e.kind });
        break;
      }
      case 'jar': {
        if (!e || !e.alive || e.type !== 'jar' || !near(e, 3)) { if (e) this.unpend(pid, e.id); break; }
        if (p.carrying.length >= p.ch.carry) { this.unpend(pid, e.id); this.sendToast(pid, 'הידיים מלאות'); break; }
        if (e.idx === this.pureJar) { this.addScore(POINTS.jar); this.emit({ e: 'pick', id: e.id, pid, pure: 1 }); }
        else { this.emit({ e: 'jarBad', id: e.id, pid }); this.addNoise(e.x, e.z, 7, 2); }
        break;
      }
      case 'push': {
        if (!e || e.type !== 'block' || p.ch.id !== 'yehuda' || !near(e, 3)) break;
        const nc = e.c + a.dir[0], nr = e.r + a.dir[1];
        const occupied = [...this.players.values(), ...this.guards].some((o) => cellOf(o.x) === nc && cellOf(o.z) === nr);
        if (w.isOpen(nc, nr) && !occupied && !w.entities.some((o) => o.alive && o !== e && o.c === nc && o.r === nr)) this.emit({ e: 'block', id: e.id, c: nc, r: nr });
        else this.sendToast(pid, 'האבן תקועה מהצד הזה');
        break;
      }
      case 'menorah':
        if (this.nightData.n === 7 && this.prog.spit && !this.prog.menorahBuilt) { this.addScore(POINTS.menorah); this.emit({ e: 'menorah', pid }); }
        break;
      case 'light':
        if (this.nightData.finale && p.carrying.includes('jar') && !this.prog.lit) {
          if (this.prog.idols < this.totals.idols) { this.sendToast(pid, 'קודם מטהרים את כל הפסלים'); break; }
          this.addScore(POINTS.menorah); this.emit({ e: 'light', pid });
        }
        break;
      case 'dreidel':
        if (p.dreidels > 0) {
          this.emit({ e: 'dreidel', pid, x: a.x, z: a.z }); this.addNoise(a.x, a.z, 18, 4.5);
          const heard = this.guards.some((g) => g.state !== 'chase' && Math.hypot(g.x - a.x, g.z - a.z) < 18);
          if (!heard) setTimeout(() => this.sendToast(pid, 'אף חייל לא שמע את הסביבון. זורקים קרוב יותר אליהם'), 900);
        }
        break;
      case 'ability': {
        const ab = p.ch.ability;
        if (a.key === 'talk') {
          let best = null, bd = 5.5;
          for (const g of this.guards) { const d = Math.hypot(g.x - p.x, g.z - p.z); if (d < bd) { bd = d; best = g; } }
          if (best) { best.frozenT = ab.duration; best.state = 'frozen'; best.susp = 0; this.sendToast(pid, 'החייל עסוק בשיחה'); }
          else this.sendToast(pid, 'אין חייל קרוב לדבר איתו');
        } else if (a.key === 'shadow') p.shadowT = ab.duration;
        else if (a.key === 'cunning') p.hiddenT = ab.duration;
        else if (a.key === 'dash') p.dashT = ab.duration;
        break;
      }
      default: break;
    }
  }

  unpend(pid, id) {
    if (pid === this.localId) { const e = this.world.byId.get(id); if (e) e.pending = false; }
    else if (this.net) this.net.send(pid, { t: 'unpend', id });
  }

  sendToast(pid, text) {
    if (pid === this.localId) this.ui.toast(text, 2);
    else if (this.net) this.net.send(pid, { t: 'toast', text });
  }

  addNoise(x, z, radius, dur) { this.noises.push({ x, z, radius, until: this.time + dur }); }

  // ---------------------------------------------------------------- events (all peers)
  applyEvent(ev) {
    const w = this.world;
    if (!w) return;
    if (typeof ev.sc === 'number') this.team.score = ev.sc;
    const p = ev.pid ? this.players.get(ev.pid) : null;
    const mine = ev.pid === this.localId;
    const who = p ? p.ch.name : '';
    const e = ev.id ? w.byId.get(ev.id) : null;
    switch (ev.e) {
      case 'idol':
        if (e && e.alive) {
          w.removeEntity(e);
          w.litZone(e.zone);
          this.prog.idols++;
          this.checkpoint = { x: e.zone.x, z: e.zone.z + 1.5 };
          sfx.purify();
          this.fx.ring(e.x, e.z, 0xffd36a, e.zone.r * 1.05, 1.1);
          this.fx.ring(e.x, e.z, 0xfff3c0, e.zone.r * 0.6, 0.7, 0.15);
          this.fx.burst(e.x, 1.5, e.z, { n: 70, color: 0xffcf5a, speed: 5, up: 5, life: 1.5 });
          this.fx.burst(e.x, 1.6, e.z, { n: 18, color: 0x8f8a80, speed: 3.5, up: 4, puff: true, gravity: 9, life: 1 });
          this.fx.emitter(e.x, 1.25, e.z, { rate: 7, color: 0xff9a3c });
          this.fx.popup(e.x, 3, e.z, `+${POINTS.idol}`, 'gold');
          if (Math.hypot(e.x - this.me.x, e.z - this.me.z) < 14) this.fx.shake(0.35);
          if (ev.silent) { setTimeout(() => { this.ui.callout('טיהור שקט! +25', 'bonus'); sfx.bonus(); }, 350); this.fx.popup(e.x, 3.6, e.z, '+25', 'bonus'); }
          else this.ui.callout('האזור טוהר!', 'gold');
          if (!mine) this.ui.toast(`${who} טיהר אזור`, 2.5);
          if (this.isHost) this.onZoneLit();
        }
        break;
      case 'post':
        if (e && !e.fixed) {
          e.fixed = true;
          e.obj.userData.burnt.material = M.mat('#9b6b3a');
          this.prog.posts++;
          sfx.deliver();
          this.fx.burst(e.x, 2, e.z, { n: 40, color: 0xffc061, speed: 3.5, up: 4 });
          this.fx.ring(e.x, e.z, 0xffd36a, 4, 0.8);
          this.fx.popup(e.x, 3.8, e.z, `+${POINTS.gate}`, 'gold');
          this.ui.info(INFO.gate);
        }
        break;
      case 'pick':
        if (e && e.alive) {
          w.removeEntity(e);
          if (e.type === 'spit') {
            this.prog.spit++; this.team.spits = Math.min(7, (this.team.spits || 0) + 1); sfx.spit(); this.ui.info(INFO.spit);
            this.fx.burst(e.x, 1, e.z, { n: 50, color: 0xe8ecff, speed: 4, up: 5 });
            this.fx.ring(e.x, e.z, 0xdfe6ff, 3.5, 0.8);
            this.fx.popup(e.x, 2.2, e.z, `+${POINTS.spit}`, 'gold');
            this.ui.callout(`שפוד ${this.team.spits} מתוך 7!`, 'silver');
          } else if (e.type === 'vessel') {
            this.prog.vessels++; this.team.vessels = (this.team.vessels || 0) + 1; sfx.pickup(); this.ui.info(`${VESSELS[e.kind].name}: ${VESSELS[e.kind].info}`);
            this.fx.burst(e.x, 1, e.z, { n: 30, color: 0xffd060, speed: 3, up: 4 });
            this.fx.popup(e.x, 2.2, e.z, `+${POINTS.vessel}`, 'gold');
            if (this.prog.vessels >= this.totals.vessels) setTimeout(() => { this.ui.callout('כל כלי השרת נאספו! נר שני', 'gold'); sfx.bonus(); }, 300);
          } else if (e.type === 'dreidel') {
            if (p) p.dreidels++; sfx.pickup(); if (mine) this.ui.toast('סביבון! זורקים אותו כדי להסיח את דעת החיילים', 3);
            this.fx.burst(e.x, 1, e.z, { n: 20, color: 0x8fb8ff, speed: 3, up: 3 });
            this.fx.popup(e.x, 2, e.z, '+1 סביבון', 'blue');
          }
          else if (e.type === 'carry' && p) { e.carriedBy = p.id; this.carry(p, e.kind); sfx.pickup(); if (mine) this.ui.toast(`הרמת ${CARRY_LABEL[e.kind]}. מביאים ${this.deliverHint(e.kind)}`, 3); }
          else if (e.type === 'jar' && p) {
            e.carriedBy = p.id; e.kind = 'jar'; this.carry(p, 'jar'); this.prog.jar = true; sfx.spit(); this.ui.info(INFO.jarGood);
            this.fx.burst(e.x, 1, e.z, { n: 80, color: 0xffe08a, speed: 4.5, up: 6, life: 1.6 });
            this.fx.ring(e.x, e.z, 0xffe08a, 6, 1);
            this.fx.popup(e.x, 2.2, e.z, '+150', 'gold');
            this.ui.callout('פך טהור! למנורה!', 'gold');
          }
          if (e.type === 'carry') this.fx.burst(e.x, 0.8, e.z, { n: 14, color: 0xffb36a, speed: 2, up: 2 });
        }
        break;
      case 'deliver':
        if (p && p.carrying.includes(ev.kind)) {
          this.uncarry(p, ev.kind);
          const held = w.entities.find((o) => o.carriedBy === p.id && o.kind === ev.kind);
          if (held) { held.carriedBy = null; held.delivered = true; }
          this.prog.deliver[ev.kind] = (this.prog.deliver[ev.kind] || 0) + 1;
          sfx.deliver();
          if (e) { this.fx.burst(e.x, 1.4, e.z, { n: 35, color: 0xffd36a, speed: 3, up: 4 }); this.fx.popup(e.x, 2.6, e.z, `+${POINTS.deliver}`, 'gold'); }
          const info = { stone: INFO.stone, bread: INFO.bread, incense: INFO.incense, curtain: INFO.curtain }[ev.kind];
          if (info) this.ui.info(info);
          if (ev.kind === 'curtain' && w.curtainMesh) w.curtainMesh.visible = true;
          if (e && (ev.kind === 'bread' || ev.kind === 'incense')) {
            const item = M.makeCarry(ev.kind);
            item.position.set(e.x + (Math.random() - 0.5) * 0.8, ev.kind === 'bread' ? 1.05 : 1.12, e.z);
            w.group.add(item);
          }
        }
        break;
      case 'jarBad':
        if (e && e.alive) {
          w.removeEntity(e); sfx.bad(); if (mine) this.ui.info(INFO.jarBad); else this.ui.toast(`${who} מצא פך טמא`, 2);
          this.fx.burst(e.x, 0.6, e.z, { n: 25, color: 0x7a8a5a, speed: 3, up: 3, puff: true, gravity: 8 });
          this.fx.popup(e.x, 1.8, e.z, 'טמא!', 'red');
          if (mine) this.fx.shake(0.2);
        }
        break;
      case 'block':
        if (e) {
          if (w.solid[e.r][e.c] === 'B') w.solid[e.r][e.c] = null;
          e.c = ev.c; e.r = ev.r; e.x = cx(ev.c); e.z = cx(ev.r);
          w.solid[e.r][e.c] = 'B';
          e.obj.position.set(e.x, e.obj.position.y, e.z);
          sfx.throw();
          this.fx.burst(e.x, 0.3, e.z, { n: 16, color: 0xb8a380, puff: true, speed: 2.5, up: 1.2 });
          if (mine) this.ui.callout('המעבר נפתח!', 'gold');
          if (this.isHost) for (const g of this.guards) this.buildPatrol(g);
        }
        break;
      case 'menorah':
        this.prog.menorahBuilt = true;
        if (w.menorah) {
          w.menorah.visible = true;
          const mp = w.menorahPos;
          this.fx.burst(mp.x, 2.2, mp.z, { n: 90, color: 0xdfe6ff, speed: 4, up: 4, life: 1.6 });
          this.fx.ring(mp.x, mp.z, 0xffd36a, 7, 1.2);
          this.fx.shake(0.3);
          this.ui.callout('המנורה הורכבה!', 'gold');
        }
        sfx.purify();
        this.ui.info(INFO.menorah);
        break;
      case 'light':
        this.prog.lit = true;
        if (p) this.uncarry(p, 'jar');
        this.startFinale();
        break;
      case 'dreidel': {
        if (p) p.dreidels = Math.max(0, p.dreidels - 1);
        const obj = M.makeDreidel(false);
        const sx = p ? p.x : ev.x, sz = p ? p.z : ev.z;
        obj.position.set(sx, 1.2, sz);
        this.E.scene.add(obj);
        this.thrown.push({ obj, sx, sz, x: ev.x, z: ev.z, t: 0 });
        setTimeout(() => { if (this.fx && this.world) { this.fx.ring(ev.x, ev.z, 0x8fb8ff, 5.5, 1); this.fx.burst(ev.x, 0.3, ev.z, { n: 16, color: 0x8fb8ff, speed: 3, up: 2 }); } }, 450);
        sfx.throw();
        setTimeout(() => sfx.dreidel(), 450);
        break;
      }
      case 'caught':
        if (p) {
          p.carrying.slice().forEach((k) => this.uncarry(p, k));
          if (mine) {
            p.x = ev.x; p.z = ev.z; p.invuln = 4;
            this.ui.flash();
            this.ui.toast('נתפסת! חוזרים לנקודת הביקורת', 3);
            if (ev.sentry) this.ui.toast('השומר הקבוע לא זז ממקומו: עוקפים אותו או זורקים סביבון לכיוונו', 4.5);
            this.camYaw = p.ry;
          } else this.ui.toast(`${who} נתפס וחזר לנקודת הביקורת`, 2.5);
          if (ev.drop) ev.drop.forEach((d) => this.respawnCarry(d));
          sfx.caught();
          this.stats.caught++;
          this.fx.popup(p.x, 2.4, p.z, `${POINTS.caught}`, 'red');
          this.fx.burst(p.x, 1.2, p.z, { n: 30, color: 0xff4a3a, speed: 3, up: 3 });
          if (mine) this.fx.shake(0.7);
          if (this.stats.caught === 1) setTimeout(() => { this.ui.callout('נר כבה... נתפסתם', 'red'); sfx.candleOut(); }, 500);
        }
        break;
      case 'exitOpen':
        this.prog.exitOpen = true;
        for (const x of w.exits) {
          w.solid[x.r][x.c] = null;
          x.obj.userData.door.visible = false;
          x.obj.userData.portal.visible = true;
          this.fx.beam(x.x, x.z, 0xffe7a0, 30, 1.1);
          this.fx.emitter(x.x, 0.3, x.z, { rate: 14, color: 0xffd36a, spread: 1.6, up: 2.2, life: 1.8 });
          this.fx.ring(x.x, x.z, 0xffe7a0, 6, 1.2);
        }
        this.ui.callout('השער נפתח!', 'gold');
        sfx.door();
        this.ui.toast('השער נפתח! יוצאים דרכו ללילה הבא', 4);
        break;
      case 'bonus':
        if (p) {
          this.fx.popup(p.x, 2.6, p.z, `+${ev.pts}`, 'bonus');
          if (mine) { this.ui.callout(`התחמקות! +${ev.pts}`, 'bonus'); sfx.bonus(); }
          else this.ui.toast(`${who} התחמק מחייל!`, 2);
        }
        break;
      case 'levelDone':
        for (const pl of this.players.values()) this.fx.burst(pl.x, 1.5, pl.z, { n: 60, color: 0xffd36a, speed: 4, up: 6, life: 1.6 });
        this.done = true;
        this.ui.levelDone(this, ev.stats);
        break;
      default: break;
    }
    this.updateObjectives();
    if (this.isHost) this.checkObjectives();
  }

  deliverHint(kind) {
    return { stone: 'למחסן האבנים', bread: 'לשולחן הזהב', incense: 'למזבח הזהב', curtain: 'לקיר המערבי' }[kind] || '';
  }

  carry(p, kind) {
    p.carrying.push(kind);
    this.refreshCarry(p);
  }

  uncarry(p, kind) {
    const i = p.carrying.indexOf(kind);
    if (i >= 0) p.carrying.splice(i, 1);
    this.refreshCarry(p);
  }

  refreshCarry(p) {
    p.carryHolder.clear();
    p.carrying.forEach((k, i) => {
      const m = M.makeCarry(k);
      m.scale.setScalar(0.8);
      m.position.y = i * 0.45 - 0.2;
      p.carryHolder.add(m);
    });
  }

  respawnCarry(d) {
    const w = this.world;
    const e = w.byId.get(d.id);
    if (e && !e.alive) {
      e.alive = true; e.pending = false; e.carriedBy = null;
      if (e.type === 'jar') this.prog.jar = false;
      w.group.add(e.obj);
      if (e.solid) w.solid[e.r][e.c] = e.solid;
    }
  }

  onZoneLit() {
    for (const g of this.guards) {
      if (this.world.zoneAt(g.x, g.z)) {
        // step out of the light
        const out = this.world.nearestOpen(cellOf(g.x), cellOf(g.z), true);
        g.state = 'back'; g.susp = 0;
        g.path = [[cx(out[0]), cx(out[1])]]; g.pi = 0;
      }
      this.buildPatrol(g);
    }
  }

  objectivesDone() {
    const t = this.totals, pr = this.prog;
    if (pr.idols < t.idols || pr.spit < t.spit || pr.posts < t.posts) return false;
    for (const k of Object.keys(t.deliver)) if ((pr.deliver[k] || 0) < t.deliver[k]) return false;
    if (this.nightData.n === 7 && !pr.menorahBuilt) return false;
    if (this.nightData.finale && !pr.lit) return false;
    return true;
  }

  checkObjectives() {
    if (this.nightData.finale) return;
    if (!this.prog.exitOpen && this.objectivesDone()) this.emit({ e: 'exitOpen' });
  }

  updateObjectives() {
    const t = this.totals, pr = this.prog, list = [];
    if (t.idols) list.push({ text: 'טיהור פסלים', n: pr.idols, of: t.idols });
    if (t.spit) list.push({ text: 'שפוד ברזל', n: pr.spit, of: t.spit });
    if (t.posts) list.push({ text: 'עמודי השער', n: pr.posts, of: t.posts });
    for (const k of Object.keys(t.deliver)) list.push({ text: DELIVER_LABEL[k], n: pr.deliver[k] || 0, of: t.deliver[k] });
    if (this.nightData.n === 7) list.push({ text: 'הרכבת המנורה', n: pr.menorahBuilt ? 1 : 0, of: 1 });
    if (this.nightData.finale) {
      list.push({ text: 'פך שמן טהור', n: pr.jar ? 1 : 0, of: 1 });
      list.push({ text: 'הדלקת המנורה', n: pr.lit ? 1 : 0, of: 1 });
    }
    if (pr.exitOpen) list.push({ text: 'לצאת בשער', n: 0, of: 1, exit: true });
    if (t.vessels) list.push({ text: 'כלי שרת (רשות)', n: pr.vessels, of: t.vessels, optional: true });
    this.ui.setObjectives(list, this.team.score, this.me.dreidels, this.team.spits || 0);
    const doneAll = pr.exitOpen || this.objectivesDone();
    this.ui.setNightCandles([doneAll, t.vessels ? pr.vessels >= t.vessels : true, this.stats.caught === 0]);
    const doneCount = list.filter((o) => !o.optional && !o.exit && o.n >= o.of).length;
    if (this.lastDoneCount !== undefined && doneCount > this.lastDoneCount) sfx.objective();
    this.lastDoneCount = doneCount;
  }

  // ---------------------------------------------------------------- host simulation
  updateHost(dt) {
    const w = this.world;
    this.noises = this.noises.filter((n) => n.until > this.time);
    for (const p of this.players.values()) {
      p.hiddenT = Math.max(0, p.hiddenT - dt);
      p.shadowT = Math.max(0, p.shadowT - dt);
      p.invuln = Math.max(0, p.invuln - dt);
      if (!p.isLocal) p.dashT = Math.max(0, p.dashT - dt);
    }
    for (const g of this.guards) this.updateGuard(g, dt);

    // reaching the open gate ends the night
    if (this.prog.exitOpen && !this.done) {
      for (const p of this.players.values()) {
        if (w.exits.some((x) => Math.hypot(x.x - p.x, x.z - p.z) < 1.6)) { this.finishNight(); break; }
      }
    }

    this.snapT += dt;
    if (this.net && this.snapT > 0.066) {
      this.snapT = 0;
      this.net.broadcast({
        t: 'snap',
        p: [...this.players.values()].map((p) => [p.id, +p.x.toFixed(2), +p.z.toFixed(2), +p.ry.toFixed(2), p.moving ? (p.running ? 2 : 1) : 0, p.dreidels, p.carrying]),
        g: this.guards.map((g) => [+g.x.toFixed(2), +g.z.toFixed(2), +g.ry.toFixed(2), STATE_CODE[g.state] ?? 0, +g.susp.toFixed(2)]),
        sc: this.team.score,
      });
    }
  }

  finishNight() {
    const stats = this.makeStats();
    this.emit({ e: 'levelDone', stats });
  }

  makeStats() {
    const vesselsAll = this.prog.vessels >= this.totals.vessels;
    const candles = 1 + (vesselsAll ? 1 : 0) + (this.stats.caught === 0 ? 1 : 0);
    return { n: this.nightData.n, time: Math.round(this.time), caught: this.stats.caught, vessels: this.prog.vessels, vesselsTotal: this.totals.vessels, score: this.team.score, candles, escapes: this.stats.escapes, dreidelHits: this.stats.dreidelHits, silent: this.stats.silent };
  }

  visiblePlayers() { return [...this.players.values()]; }

  updateGuard(g, dt) {
    const w = this.world, D = this.diff;
    g.stateT += dt;
    if (g.state === 'frozen') {
      g.frozenT -= dt;
      g.speed = 0;
      if (g.frozenT <= 0) { g.state = 'back'; this.pathTo(g, g.loop[g.li] || [cellOf(g.x), cellOf(g.z)]); }
      return;
    }
    // ---- perception
    const fx = Math.sin(g.ry), fz = Math.cos(g.ry);
    let seen = null, rate = 0;
    g.blindT = Math.max(0, g.blindT - dt);
    const vis = this.visionOf(g);
    for (const p of this.players.values()) {
      if (p.invuln > 0 || p.hiddenT > 0 || g.blindT > 0) continue;
      if (w.zoneAt(p.x, p.z)) continue;
      const dx = p.x - g.x, dz = p.z - g.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.95 && g.state === 'chase') { this.catchPlayer(g, p); return; }
      if (d < vis.range) {
        const cosA = (dx * fx + dz * fz) / (d || 1);
        const inCone = cosA > Math.cos(vis.fov) || d < (g.state === 'spin' ? 0.9 : 1.3);
        if (inCone && w.lineOfSight(g.x, g.z, p.x, p.z)) {
          let r = D.detect * (1.15 - d / vis.range);
          if (d < 2.5) r *= 2.5;
          if (p.running) r *= 1.4;
          if (p.shadowT > 0) r *= 0.2;
          if (r > rate) { rate = r; seen = p; }
        }
      }
      // hearing running players
      const noisy = p.moving && p.running && !(p.dashT > 0);
      if (noisy && g.state !== 'chase' && d < D.hear * p.ch.noise) {
        g.heard = { x: p.x, z: p.z };
      }
    }
    for (const n of this.noises) {
      if (g.state !== 'chase' && Math.hypot(n.x - g.x, n.z - g.z) < n.radius) g.heard = { x: n.x, z: n.z, dreidel: true };
    }
    if (seen) {
      g.susp = Math.min(1.2, g.susp + rate * dt);
      g.lastSeen = { x: seen.x, z: seen.z, pid: seen.id };
      g.lostT = 0;
    } else if (g.state !== 'chase') g.susp = Math.max(0, g.susp - 0.3 * dt);

    // ---- state machine
    const prev = g.state;
    if (g.state === 'chase') {
      const p = this.players.get(g.lastSeen && g.lastSeen.pid);
      const valid = p && p.invuln <= 0 && p.hiddenT <= 0 && !w.zoneAt(p.x, p.z);
      if (!seen) g.lostT = (g.lostT || 0) + dt;
      if (!valid || g.lostT > 2.5) {
        if (p && p.invuln <= 0 && !this.done) {
          this.addScore(15); this.stats.escapes++;
          this.emit({ e: 'bonus', kind: 'escape', pid: p.id, pts: 15 });
        }
        g.state = 'investigate'; g.susp = 0.5;
        const ls = g.lastSeen;
        const cell = ls ? w.nearestOpen(cellOf(ls.x), cellOf(ls.z), true) : null;
        if (!cell || !this.pathTo(g, cell)) { g.state = 'back'; this.pathTo(g, g.loop[g.li]); }
      } else {
        g.repathT -= dt;
        if (g.repathT <= 0 || !g.path) {
          g.repathT = 0.35;
          const cell = [cellOf(p.x), cellOf(p.z)];
          if (!this.pathTo(g, cell)) g.path = [[p.x, p.z]];
        }
        if (seen) { g.path = w.lineOfSight(g.x, g.z, p.x, p.z) ? [[p.x, p.z]] : g.path; g.pi = 0; }
      }
    } else if (g.susp >= 1) {
      g.state = 'chase'; g.repathT = 0; g.lostT = 0;
    } else if (seen && g.susp > 0.3) {
      if (g.state !== 'suspicious') { g.state = 'suspicious'; g.stateT = 0; }
    } else if (g.heard && !(g.inv && Math.hypot(g.heard.x - g.inv.x, g.heard.z - g.inv.z) < 3 && (g.state === 'investigate' || g.state === 'look' || g.state === 'spin'))) {
      const h = g.heard; g.heard = null;
      const cell = w.nearestOpen(cellOf(h.x), cellOf(h.z), true);
      if (this.pathTo(g, cell)) { g.state = 'investigate'; g.stateT = 0; g.inv = { x: h.x, z: h.z, dreidel: !!h.dreidel }; if (h.dreidel) this.stats.dreidelHits++; }
    } else if (g.state === 'suspicious' && g.susp < 0.08) {
      g.state = 'back'; this.pathTo(g, g.loop[g.li]);
    }
    g.heard = null;

    // ---- movement
    let speed = D.guardSpeed;
    if (g.state === 'chase') speed = D.chaseSpeed;
    if (g.state === 'suspicious') {
      speed = 0;
      if (g.lastSeen) g.ry = lerpAngle(g.ry, Math.atan2(g.lastSeen.x - g.x, g.lastSeen.z - g.z), Math.min(1, dt * 4));
    }
    if (g.state === 'look') {
      speed = 0;
      g.ry += Math.sin(g.stateT * 2.2) * dt * 2.2;
      if (g.stateT > 3) { g.state = 'back'; this.pathTo(g, g.loop[g.li]); }
    }
    if (g.state === 'spin') {
      // hypnotised by the spinning dreidel
      speed = 0;
      if (g.inv) g.ry = lerpAngle(g.ry, Math.atan2(g.inv.x - g.x, g.inv.z - g.z), Math.min(1, dt * 5));
      if (g.stateT > (SPIN_TIME[this.cfg.difficulty] || 6)) { g.state = 'back'; g.inv = null; this.pathTo(g, g.loop[g.li]); }
    }
    if (speed > 0) {
      if (!g.path || g.pi >= g.path.length) {
        if (g.state === 'investigate') { g.state = g.inv && g.inv.dreidel ? 'spin' : 'look'; g.stateT = 0; speed = 0; }
        else if (g.state === 'back' || g.state === 'patrol') {
          g.state = 'patrol';
          if (g.loop.length > 1) { g.li = (g.li + 1) % g.loop.length; this.pathTo(g, g.loop[g.li]); }
          else if (g.face !== undefined) { speed = 0; g.ry = lerpAngle(g.ry, g.face + Math.sin(this.time * 0.5) * 0.35, Math.min(1, dt * 2)); }
          else { speed = 0; g.ry += dt * 0.7; }
        }
      }
      if (speed > 0 && g.path && g.pi < g.path.length) {
        const [tx, tz] = g.path[g.pi];
        const dx = tx - g.x, dz = tz - g.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.25) g.pi++;
        else {
          const step = Math.min(d, speed * dt);
          let nx = g.x + dx / d * step, nz = g.z + dz / d * step;
          [nx, nz] = w.collide(nx, nz, 0.38);
          if (w.zoneAt(nx, nz) && !w.zoneAt(g.x, g.z)) { g.state = 'back'; g.susp = 0; this.pathTo(g, g.loop[g.li]); }
          else {
            g.speed = Math.hypot(nx - g.x, nz - g.z) / dt;
            if (g.speed < 0.2 * speed) { g.stuckT = (g.stuckT || 0) + dt; if (g.stuckT > 1.2) { g.stuckT = 0; g.pi++; } } else g.stuckT = 0;
            g.x = nx; g.z = nz;
            g.ry = lerpAngle(g.ry, Math.atan2(dx, dz), Math.min(1, dt * 7));
          }
        }
      }
    } else g.speed = 0;
  }

  catchPlayer(g, p) {
    this.addScore(POINTS.caught);
    // carried items return to where they were found
    const drop = this.world.entities.filter((e) => e.carriedBy === p.id).map((e) => ({ id: e.id }));
    const cp = this.checkpoint;
    const [x, z] = this.world.collide(cp.x, cp.z, 0.4);
    this.emit({ e: 'caught', pid: p.id, x, z, drop, sentry: g.sentry ? 1 : 0 });
    if (!p.isLocal) { p.x = x; p.z = z; p.tx = x; p.tz = z; }
    p.invuln = 4;
    g.state = 'back'; g.susp = 0; g.lastSeen = null; g.blindT = 6;
    this.pathTo(g, g.loop[g.li]);
  }

  // ---------------------------------------------------------------- network in
  onNet(from, msg) {
    if (!this.running) return;
    if (this.isHost) {
      const p = this.players.get(from);
      if (!p) return;
      if (msg.t === 'pos') {
        p.tx = msg.x; p.tz = msg.z; p.try = msg.ry; p.moving = msg.mv > 0; p.running = msg.mv === 2; p.dashT = msg.dash ? 0.2 : p.dashT;
      } else if (msg.t === 'act') this.hostHandle(from, msg);
    } else {
      if (msg.t === 'snap') this.applySnap(msg);
      else if (msg.t === 'ev') this.applyEvent(msg.ev);
      else if (msg.t === 'toast') this.ui.toast(msg.text, 2);
      else if (msg.t === 'unpend') { const e = this.world.byId.get(msg.id); if (e) e.pending = false; }
    }
  }

  applySnap(s) {
    this.team.score = s.sc;
    for (const [id, x, z, ry, mv, dr, car] of s.p) {
      const p = this.players.get(id);
      if (!p) continue;
      p.dreidels = dr;
      if (JSON.stringify(car) !== JSON.stringify(p.carrying)) { p.carrying = car.slice(); this.refreshCarry(p); }
      if (p.isLocal) continue;
      p.tx = x; p.tz = z; p.try = ry; p.moving = mv > 0; p.running = mv === 2;
    }
    s.g.forEach(([x, z, ry, st, su], i) => {
      const g = this.guards[i];
      if (!g) return;
      g.tx = x; g.tz = z; g.try = ry; g.state = CODE_STATE[st] || 'patrol'; g.susp = su;
    });
    this.ui.setScore(this.team.score, this.me.dreidels);
  }

  // where the gold marker points: the nearest thing still needed
  nextGoal() {
    const w = this.world, me = this.me, pr = this.prog;
    const near = (list) => {
      let best = null, bd = Infinity;
      for (const e of list) { const d = Math.hypot(e.x - me.x, e.z - me.z); if (d < bd) { bd = d; best = e; } }
      return best;
    };
    const alive = (type) => w.entities.filter((e) => e.alive && !e.pending && e.type === type);
    const LBL = { idol: 'פסל', spit: 'שפוד', post: 'עמוד שער', carry: 'לאסוף', target: 'להביא לכאן', jar: 'פך שמן', stand: 'המנורה', exit: 'השער' };
    // carrying something: go deliver it
    const carried = me.carrying.find((k) => k !== 'jar');
    if (carried) {
      const t = near(w.entities.filter((e) => e.type === 'target' && e.kind === carried));
      if (t) return { x: t.x, z: t.z, label: LBL.target };
    }
    if (this.nightData.finale && me.carrying.includes('jar') && w.menorahPos && pr.idols >= this.totals.idols) return { x: w.menorahPos.x, z: w.menorahPos.z, y: 3, label: 'להדליק' };
    if (pr.exitOpen && w.exits.length) { const x = near(w.exits); return { x: x.x, z: x.z, y: 3, label: LBL.exit }; }
    const cands = [...alive('idol'), ...alive('spit'), ...w.entities.filter((e) => e.type === 'post' && !e.fixed)];
    if (me.carrying.length < me.ch.carry) cands.push(...alive('carry'));
    if (this.nightData.n === 7 && pr.spit && !pr.menorahBuilt && w.menorahPos) cands.push({ type: 'stand', x: w.menorahPos.x, z: w.menorahPos.z });
    if (this.nightData.finale && !pr.jar) {
      const jars = alive('jar');
      const pure = jars.find((j) => j.idx === this.pureJar);
      if (me.ch.id === 'matityahu' && pure) cands.push(pure); else cands.push(...jars);
    }
    const g = near(cands);
    if (!g) return null;
    return { x: g.x, z: g.z, y: g.type === 'idol' ? 3.4 : 2.4, label: LBL[g.type] || '' };
  }

  // ---------------------------------------------------------------- rendering helpers
  renderCommon(dt) {
    const w = this.world;
    if (!w) return;
    for (const p of this.players.values()) {
      if (!p.isLocal) {
        // smooth remote players (host also smooths guests' reported positions)
        const k = Math.min(1, dt * 12);
        const ox = p.x, oz = p.z;
        p.x += (p.tx - p.x) * k; p.z += (p.tz - p.z) * k;
        p.ry = lerpAngle(p.ry, p.try, k);
        p.speed = Math.hypot(p.x - ox, p.z - oz) / Math.max(dt, 1e-3);
      }
      p.obj.position.set(p.x, 0, p.z);
      p.obj.rotation.y = p.ry;
      M.animateWalker(p.obj, p.speed, dt, p.carrying.length > 0);
      p.arrow.position.y = (p.isLocal ? 2.75 : 2.6) + Math.sin(this.time * 4) * 0.08;
      p.arrow.rotation.y = -p.ry + this.time;
      const blink = p.invuln > 0 && Math.floor(this.time * 8) % 2 === 0;
      p.obj.visible = !blink;
    }
    for (const g of this.guards) {
      if (!this.isHost) {
        const k = Math.min(1, dt * 10);
        const ox = g.x, oz = g.z;
        g.x += (g.tx - g.x) * k; g.z += (g.tz - g.z) * k;
        g.ry = lerpAngle(g.ry, g.try, k);
        g.speed = Math.hypot(g.x - ox, g.z - oz) / Math.max(dt, 1e-3);
      }
      g.obj.position.set(g.x, 0, g.z);
      g.obj.rotation.y = g.ry;
      M.animateWalker(g.obj, g.speed, dt);
      if (!this.finale) this.updateCone(g);
      const icon = g.obj.userData.icon;
      if (this.finale) icon.visible = false;
      else if (g.state === 'chase') { icon.visible = true; icon.material.map = M.TEX.ex; }
      else if (g.state === 'frozen') { icon.visible = true; icon.material.map = M.TEX.talk; }
      else if (g.state === 'spin') { icon.visible = true; icon.material.map = M.TEX.spin; }
      else if (g.state === 'suspicious' || g.state === 'investigate' || g.state === 'look') { icon.visible = true; icon.material.map = M.TEX.q; }
      else icon.visible = false;
      if (g.shownState !== g.state) {
        const was = g.shownState;
        g.shownState = g.state;
        g.popT = 0.35;
        const dme = Math.hypot(g.x - this.me.x, g.z - this.me.z);
        if (g.state === 'chase' && !this.finale) { sfx.alert(); if (dme < 16) this.fx.shake(0.3); this.fx.burst(g.x, 2.6, g.z, { n: 14, color: 0xff4a3a, speed: 2, up: 2 }); }
        else if ((g.state === 'suspicious' || g.state === 'investigate') && was !== 'chase' && dme < 18) sfx.suspicious();
        else if (g.state === 'frozen') this.fx.ring(g.x, g.z, 0x7fd4ff, 3, 0.8);
      }
      g.popT = Math.max(0, (g.popT || 0) - dt);
      const ps = 0.6 * (1 + Math.sin((1 - g.popT / 0.35) * Math.PI) * (g.popT > 0 ? 0.7 : 0));
      icon.scale.set(ps, ps, ps);
      icon.position.y = 2.65 + Math.sin(this.time * 6) * 0.06;
      // guard footsteps near me
      const d = Math.hypot(g.x - this.me.x, g.z - this.me.z);
      g.stepT = (g.stepT || 0) + dt * g.speed;
      if (g.stepT > 1.5) { g.stepT = 0; if (d < 14) sfx.guardStep(0.12 * (1 - d / 14) * (g.state === 'chase' ? 1.6 : 1)); }
    }
    // thrown dreidels
    for (const t of this.thrown) {
      t.t += dt;
      const k = Math.min(1, t.t / 0.45);
      t.obj.position.set(t.sx + (t.x - t.sx) * k, 1.2 * (1 - k) + Math.sin(k * Math.PI) * 1.2, t.sz + (t.z - t.sz) * k);
      t.obj.rotation.y += dt * (k < 1 ? 8 : 22 * Math.max(0, 1 - (t.t - 0.45) / 4.5));
      t.obj.rotation.z = k < 1 ? 0 : Math.sin(t.t * 10) * 0.08 * Math.min(1, (t.t - 0.45) / 4);
      if (t.t > 6) { this.E.scene.remove(t.obj); t.dead = true; }
    }
    this.thrown = this.thrown.filter((t) => !t.dead);
    this.beams = this.beams.filter((b) => { if (b.until < this.time) { this.E.scene.remove(b.obj); return false; } b.obj.material.opacity = 0.25 + Math.sin(this.time * 5) * 0.1; return true; });
    // Mattathias always sees the pure jar shine
    if (this.me.ch.id === 'matityahu' && this.nightData.finale) {
      for (const e of w.entities) if (e.type === 'jar' && e.alive && e.idx === this.pureJar) e.obj.children.forEach((c) => { if (c.isSprite) c.scale.setScalar(1.6 + Math.sin(this.time * 4) * 0.3); });
    }
    // how much danger is around me (drives the vignette, heartbeat and key bar)
    let danger = 0, noisy = false;
    const me = this.me;
    for (const g of this.guards) {
      const d = Math.hypot(g.x - me.x, g.z - me.z);
      if (g.state === 'chase' && d < 16) danger = 2;
      else if ((g.state === 'suspicious' || g.state === 'investigate') && d < 12) danger = Math.max(danger, 1);
      if (d < this.diff.hear * me.ch.noise) noisy = true;
    }
    if (this.finale || this.done) danger = 0;
    this.dangerNear = danger; this.noisyNear = noisy;
    this.beatT -= dt;
    if (danger >= 2 && this.beatT <= 0 && !this.paused) { sfx.heartbeat(); this.beatT = 0.62; }
    // dim my lamp while hiding in the shadows
    if (me.abilityT > 0 && me.ch.ability.key === 'shadow') me.lamp.intensity = 4; else me.lamp.intensity = 16;
    this.fx.update(dt);
    if (!this.finale) this.updateCamera(dt);
    this.ui.frame(this);
  }

  visionOf(g) {
    const D = this.diff;
    if (g.state === 'spin') return { range: D.vision * 0.28, fov: 0.32 };
    return { range: D.vision, fov: D.fov };
  }

  updateCone(g) {
    const w = this.world;
    const vis = this.visionOf(g);
    const pos = g.cone.geometry.attributes.position;
    pos.setXYZ(0, g.x, 0.07, g.z);
    for (let k = 0; k <= CONE_N; k++) {
      const a = g.ry - vis.fov + (2 * vis.fov * k) / CONE_N;
      const dx = Math.sin(a), dz = Math.cos(a);
      const len = w.rayLength(g.x, g.z, dx, dz, vis.range, 0.4);
      pos.setXYZ(k + 1, g.x + dx * len, 0.07, g.z + dz * len);
    }
    pos.needsUpdate = true;
    g.cone.geometry.computeBoundingSphere();
    const col = g.state === 'chase' ? 0xff3b2f : ((g.state === 'frozen' || g.state === 'spin') ? 0x7fd4ff : (g.susp > 0.2 || g.state === 'investigate' || g.state === 'look') ? 0xff9a2f : 0xffe27a);
    g.cone.material.color.setHex(col);
    g.cone.material.opacity = g.state === 'frozen' ? 0.1 : 0.18 + Math.min(0.25, g.susp * 0.25);
  }

  updateCamera(dt) {
    const me = this.me, cam = this.E.camera;
    const fx = Math.sin(this.camYaw), fz = Math.cos(this.camYaw);
    const dist = 5.8, height = 3.3;
    // when a wall or pillar is behind us, rise above it instead of zooming into the back of the head
    const room = this.world.solidRay(me.x, me.z, -fx, -fz, dist + 0.4) - 0.4;
    const want = Math.max(0.7, Math.min(dist, room));
    this.camDist = this.camDist === undefined ? want : this.camDist + (want - this.camDist) * Math.min(1, dt * (want < this.camDist ? 12 : 3));
    const dd = this.camDist;
    const close = Math.max(0, Math.min(1, 1 - (dd - 0.7) / (dist - 0.7)));
    const target = new THREE.Vector3(me.x - fx * dd, height + close * 3.4, me.z - fz * dd);
    this.camPos.lerp(target, Math.min(1, dt * 10));
    cam.position.copy(this.camPos).add(this.fx.shakeVec);
    const ahead = 1.4 * (1 - close);
    cam.lookAt(me.x + fx * (ahead + close * 0.8), 1.4 - close * 1.2, me.z + fz * (ahead + close * 0.8));
  }

  // ---------------------------------------------------------------- tutorial (night 1)
  tutorial() {
    if (!this.nightData.tutorial) return;
    const s = this.tutorialStep, me = this.me;
    const g = this.guards[0];
    if (s === 0 && this.time > 7) {
      this.ui.toast(this.ui.isTouch ? 'גוררים אצבע בצד ימין של המסך כדי לסובב את המצלמה' : 'גוררים עם העכבר כדי לסובב את המצלמה', 5);
      this.tutorialStep = 1;
    } else if (s === 1 && g && Math.hypot(g.x - me.x, g.z - me.z) < 12) {
      this.ui.toast('זהירות, חייל! המשולש על הרצפה הוא מה שהוא רואה. מתחבאים מאחורי עמודים', 6);
      this.tutorialStep = 2;
    } else if (s === 2) {
      const idol = this.world.entities.find((e) => e.type === 'idol' && e.alive);
      if (idol && Math.hypot(idol.x - me.x, idol.z - me.z) < 4) {
        this.ui.toast(this.ui.isTouch ? 'לוחצים לחיצה ארוכה על כפתור הפעולה כדי לסלק את הפסל' : 'מחזיקים את המקש E ליד הפסל כדי לסלק אותו', 6);
        this.tutorialStep = 3;
      }
    } else if (s === 3 && this.prog.idols > 0) {
      this.ui.toast('באזור מואר החיילים לא יכולים לתפוס אתכם. עכשיו אספו את השפוד', 6);
      this.tutorialStep = 4;
    }
  }

  // ---------------------------------------------------------------- finale (night 8)
  startFinale() {
    this.finale = { t: 0, lit: 0 };
    this.ui.hideHUD();
    showJoystick(false);
    for (const g of this.guards) { g.cone.visible = false; g.obj.visible = false; }
    sfx.win();
  }

  updateFinale(dt) {
    const f = this.finale, w = this.world;
    f.t += dt;
    const mp = w.menorahPos;
    const cam = this.E.camera;
    if (f.base === undefined) {
      // look at the menorah from the most open side of the room
      let best = 0, bl = -1;
      for (let k = 0; k < 16; k++) { const ang = k / 16 * Math.PI * 2; const l = w.solidRay(mp.x, mp.z, Math.sin(ang), Math.cos(ang), 9); if (l > bl) { bl = l; best = ang; } }
      f.base = best;
    }
    const a = f.base + Math.sin(f.t * 0.35) * 0.5;
    const r = Math.max(2.5, Math.min(6.2, w.solidRay(mp.x, mp.z, Math.sin(a), Math.cos(a), 7) - 0.7));
    cam.position.set(mp.x + Math.sin(a) * r, 2.6 + r * 0.12, mp.z + Math.cos(a) * r);
    cam.lookAt(mp.x, 2.3, mp.z);
    const flames = w.menorah.userData.flames;
    const want = Math.min(7, Math.floor(f.t / 0.7));
    while (f.lit < want) {
      const fl = flames[[3, 2, 4, 1, 5, 0, 6][f.lit]];
      fl.visible = true; sfx.candle(f.lit); f.lit++;
      const wp = new THREE.Vector3(); fl.getWorldPosition(wp);
      this.fx.burst(wp.x, wp.y + 0.2, wp.z, { n: 24, color: 0xffc04a, speed: 1.6, up: 2.5, life: 1.2 });
      if (f.lit === 7) { this.fx.ring(mp.x, mp.z, 0xffd36a, 9, 1.6); this.fx.burst(mp.x, 3, mp.z, { n: 120, color: 0xffe08a, speed: 5, up: 7, life: 2 }); this.fx.emitter(mp.x, 2.7, mp.z, { rate: 16, color: 0xffc04a, spread: 2, up: 1.4 }); }
    }
    w.menorahLight.intensity = Math.min(60, f.t * 12);
    this.E.hemi.intensity = Math.min(1.3, 0.55 + f.t * 0.08);
    if (f.t > 1 && !f.shown) { f.shown = true; this.ui.finaleText(); }
    if (f.t > 9 && !f.done) {
      f.done = true;
      if (this.isHost) this.finishNight();
    }
  }
}

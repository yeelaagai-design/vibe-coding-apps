// Builds a night's 3D world from its ASCII map and answers spatial queries.
import * as THREE from 'three';
import { CELL, ZONE_RADIUS } from './data.js';
import * as M from './models.js';

// collision half-extent per solid map char (meters, cell is 2x2)
const EXTENT = { '#': 1, X: 1, A: 1, B: 0.92, H: 0.75, P: 0.62, I: 0.6, J: 0.33, M: 0.8, T: 0.92, t: 0.7 };
const BLOCKS_VISION = new Set(['#', 'X', 'A', 'B', 'H', 'P']);
const ROUND = new Set(['P', 'I', 'J', 'M', 't']);
const WALL_H = 4.6;

export const cx = (c) => c * CELL + CELL / 2;
export const cellOf = (x) => Math.floor(x / CELL);

export class World {
  constructor(night, opts = {}) {
    this.night = night;
    this.map = night.map;
    this.H = this.map.length;
    this.W = this.map[0].length;
    this.group = new THREE.Group();
    this.solid = []; // char or null per cell (dynamic)
    this.entities = [];
    this.byId = new Map();
    this.zones = [];
    this.spawns = [];
    this.exits = [];
    this.dark = !!night.dark;
    this.anim = [];
    this.build(opts);
  }

  build(opts) {
    const { W, H } = this;
    for (let r = 0; r < H; r++) {
      this.solid.push([]);
      for (let c = 0; c < W; c++) this.solid[r].push(null);
    }
    // floor
    const fw = W * CELL, fh = H * CELL;
    const tex = M.TEX.floor.clone();
    tex.needsUpdate = true;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(W / 2, H / 2);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(fw, fh), new THREE.MeshLambertMaterial({ map: tex }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(fw / 2, 0, fh / 2);
    this.group.add(floor);

    // count instanced things
    const walls = [], pillars = [], altars = [];
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      const ch = this.map[r][c];
      if (ch === '#') walls.push([c, r]);
      else if (ch === 'P') pillars.push([c, r]);
      else if (ch === 'A') altars.push([c, r]);
    }
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    if (walls.length) {
      const wm = new THREE.InstancedMesh(new THREE.BoxGeometry(CELL, WALL_H, CELL), new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), walls.length);
      walls.forEach(([c, r], i) => {
        dummy.position.set(cx(c), WALL_H / 2, cx(r));
        dummy.updateMatrix();
        wm.setMatrixAt(i, dummy.matrix);
        const v = 0.62 + Math.random() * 0.12;
        color.setRGB(v * 1.05, v * 0.95, v * 0.78);
        wm.setColorAt(i, color);
      });
      this.group.add(wm);
      // top caps for a crenellated silhouette
      const cap = new THREE.InstancedMesh(new THREE.BoxGeometry(CELL * 0.6, 0.5, CELL * 0.6), M.mat('#c9b993'), walls.length);
      walls.forEach(([c, r], i) => {
        dummy.position.set(cx(c), WALL_H + 0.25, cx(r));
        dummy.updateMatrix();
        cap.setMatrixAt(i, dummy.matrix);
      });
      this.group.add(cap);
    }
    if (pillars.length) {
      const pm = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.5, 0.55, 4.0, 10), M.mat('#d8cdb0'), pillars.length);
      const base = new THREE.InstancedMesh(new THREE.BoxGeometry(1.25, 0.35, 1.25), M.mat('#b9ab8c'), pillars.length * 2);
      pillars.forEach(([c, r], i) => {
        dummy.position.set(cx(c), 2.2, cx(r)); dummy.updateMatrix(); pm.setMatrixAt(i, dummy.matrix);
        dummy.position.set(cx(c), 0.17, cx(r)); dummy.updateMatrix(); base.setMatrixAt(i * 2, dummy.matrix);
        dummy.position.set(cx(c), 4.35, cx(r)); dummy.updateMatrix(); base.setMatrixAt(i * 2 + 1, dummy.matrix);
      });
      this.group.add(pm, base);
    }
    if (altars.length) {
      const am = new THREE.InstancedMesh(new THREE.BoxGeometry(CELL, 1.5, CELL), M.mat('#7f7867', { emissive: '#16220e' }), altars.length);
      altars.forEach(([c, r], i) => { dummy.position.set(cx(c), 0.75, cx(r)); dummy.updateMatrix(); am.setMatrixAt(i, dummy.matrix); });
      this.group.add(am);
    }

    let vesselIdx = 0, jarIdx = 0, idolIdx = 0;
    const carryMap = this.night.carry || {};
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      const ch = this.map[r][c];
      const x = cx(c), z = cx(r);
      if ('#PA'.includes(ch)) { this.solid[r][c] = ch; continue; }
      switch (ch) {
        case 'S': this.spawns.push({ x, z }); break;
        case 'I': {
          const e = this.addEntity('idol', c, r, M.makeIdol(), { solid: 'I' });
          const zone = { id: 'z' + idolIdx++, idol: e.id, x, z, r: ZONE_RADIUS, lit: false };
          zone.decal = M.floorDecal(M.TEX.zone, ZONE_RADIUS * 2.1, 0xffffff, 0);
          zone.decal.position.set(x, 0.04, z);
          zone.light = new THREE.PointLight(0xffb45a, 0, ZONE_RADIUS * 2.2, 1.4);
          zone.light.position.set(x, 2.6, z);
          this.group.add(zone.decal, zone.light);
          e.zone = zone;
          this.zones.push(zone);
          break;
        }
        case 'K': this.addEntity('spit', c, r, M.makeSpit()); break;
        case 'V': {
          const kind = this.night.vessels[vesselIdx++ % this.night.vessels.length];
          this.addEntity('vessel', c, r, M.makeVessel(kind), { kind });
          break;
        }
        case 'D': this.addEntity('dreidel', c, r, M.makeDreidel(true)); break;
        case 'X': {
          const d = M.makeDoor();
          // orient door along the wall
          const horiz = (r === 0 || r === H - 1);
          if (!horiz) d.rotation.y = Math.PI / 2;
          const e = this.addEntity('exit', c, r, d, { solid: 'X' });
          this.exits.push(e);
          // side wall pieces around the door frame
          break;
        }
        case 'B': this.addEntity('block', c, r, M.makeBlock(), { solid: 'B' }); break;
        case 'H': this.addEntity('post', c, r, M.makeGatePost(), { solid: 'H' }); break;
        case 'C': case 'c': {
          const kind = carryMap[ch];
          this.addEntity('carry', c, r, M.makeCarry(kind), { kind });
          break;
        }
        case 'T': case 't': {
          const kind = carryMap[ch];
          const obj = M.makeTarget(kind);
          const e = this.addEntity('target', c, r, obj, { kind, solid: ch });
          if (kind === 'curtain') obj.position.z -= 0;
          break;
        }
        case 'J': this.addEntity('jar', c, r, M.makeCarry('jar'), { solid: 'J', idx: jarIdx++ }); break;
        case 'M': {
          const e = this.addEntity('stand', c, r, M.makeStand(), { solid: 'M' });
          break;
        }
        default: break;
      }
    }
    // the menorah sits between the two M cells
    const stands = this.entities.filter((e) => e.type === 'stand');
    if (stands.length) {
      const mx = stands.reduce((s, e) => s + e.x, 0) / stands.length;
      const mz = stands.reduce((s, e) => s + e.z, 0) / stands.length;
      this.menorahPos = { x: mx, z: mz };
      this.menorah = M.makeMenorah(false);
      this.menorah.position.set(mx, 0.45, mz);
      this.menorah.visible = false;
      this.menorahLight = new THREE.PointLight(0xffc070, 0, 26, 1.2);
      this.menorahLight.position.set(mx, 3.2, mz);
      this.group.add(this.menorah, this.menorahLight);
    }
    // curtain visual for night 7
    const ct = this.entities.filter((e) => e.type === 'target' && e.kind === 'curtain');
    if (ct.length) {
      const zs = ct.map((e) => e.z);
      const z0 = Math.min(...zs) - 1, z1 = Math.max(...zs) + 1;
      const cur = new THREE.Mesh(new THREE.PlaneGeometry(z1 - z0, 4.2), new THREE.MeshLambertMaterial({ color: 0x3446a8, side: THREE.DoubleSide, emissive: 0x0b0f2e }));
      cur.rotation.y = Math.PI / 2;
      cur.position.set(ct[0].x + 0.3, 2.2, (z0 + z1) / 2);
      cur.visible = false;
      this.group.add(cur);
      this.curtainMesh = cur;
    }
  }

  addEntity(type, c, r, obj, extra = {}) {
    const id = type[0] + this.entities.length;
    const e = { id, type, c, r, x: cx(c), z: cx(r), obj, alive: true, ...extra };
    obj.position.set(e.x, obj.position.y, e.z);
    if (obj.userData.float) obj.position.y = 0.9;
    this.group.add(obj);
    if (extra.solid) this.solid[r][c] = extra.solid;
    this.entities.push(e);
    this.byId.set(id, e);
    return e;
  }

  removeEntity(e) {
    e.alive = false;
    if (e.obj) this.group.remove(e.obj);
    if (e.solid && this.solid[e.r][e.c] === e.solid) this.solid[e.r][e.c] = null;
  }

  cellAt(c, r) {
    if (c < 0 || r < 0 || c >= this.W || r >= this.H) return '#';
    return this.solid[r][c];
  }

  isOpen(c, r) { return !this.cellAt(c, r); }

  // push a circle (x,z,rad) out of solid cells; returns corrected position
  collide(x, z, rad) {
    const c0 = cellOf(x - rad - 1), c1 = cellOf(x + rad + 1);
    const r0 = cellOf(z - rad - 1), r1 = cellOf(z + rad + 1);
    for (let iter = 0; iter < 2; iter++) {
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const ch = this.cellAt(c, r);
        if (!ch) continue;
        const e = EXTENT[ch] ?? 1;
        const bx = cx(c), bz = cx(r);
        if (ROUND.has(ch)) {
          const dx = x - bx, dz = z - bz, d = Math.hypot(dx, dz), min = e + rad;
          if (d < min) {
            if (d > 1e-4) { x = bx + dx / d * min; z = bz + dz / d * min; }
            else x = bx + min;
          }
          continue;
        }
        const px = Math.max(bx - e, Math.min(x, bx + e));
        const pz = Math.max(bz - e, Math.min(z, bz + e));
        let dx = x - px, dz = z - pz;
        const d2 = dx * dx + dz * dz;
        if (d2 < rad * rad) {
          if (d2 > 1e-6) {
            const d = Math.sqrt(d2);
            x = px + (dx / d) * rad;
            z = pz + (dz / d) * rad;
          } else {
            // center inside box: push along smallest axis
            const ox = (x - bx), oz = (z - bz);
            if (Math.abs(ox) > Math.abs(oz)) x = bx + Math.sign(ox || 1) * (e + rad);
            else z = bz + Math.sign(oz || 1) * (e + rad);
          }
        }
      }
    }
    return [x, z];
  }

  blocksVisionAt(x, z) {
    const c = cellOf(x), r = cellOf(z);
    const ch = this.cellAt(c, r);
    if (!ch || !BLOCKS_VISION.has(ch)) return false;
    const e = EXTENT[ch] ?? 1;
    return Math.abs(x - cx(c)) <= e && Math.abs(z - cx(r)) <= e;
  }

  // distance along a ray until vision is blocked (max len)
  rayLength(x, z, dx, dz, len, step = 0.25) {
    for (let t = step; t < len; t += step) {
      if (this.blocksVisionAt(x + dx * t, z + dz * t)) return t;
    }
    return len;
  }

  lineOfSight(x0, z0, x1, z1) {
    const dx = x1 - x0, dz = z1 - z0;
    const d = Math.hypot(dx, dz);
    if (d < 0.01) return true;
    return this.rayLength(x0, z0, dx / d, dz / d, d) >= d - 0.01;
  }

  // movement ray for camera / throws (treats any solid as blocking)
  solidRay(x, z, dx, dz, len, step = 0.2) {
    for (let t = step; t < len; t += step) {
      const px = x + dx * t, pz = z + dz * t;
      const c = cellOf(px), r = cellOf(pz);
      const ch = this.cellAt(c, r);
      if (ch && BLOCKS_VISION.has(ch)) {
        const e = EXTENT[ch] ?? 1;
        if (Math.abs(px - cx(c)) <= e + 0.15 && Math.abs(pz - cx(r)) <= e + 0.15) return t;
      }
    }
    return len;
  }

  zoneAt(x, z) {
    for (const zn of this.zones) if (zn.lit && (x - zn.x) ** 2 + (z - zn.z) ** 2 < zn.r * zn.r) return zn;
    return null;
  }

  cellLit(c, r) { return !!this.zoneAt(cx(c), cx(r)); }

  // A* over cells. avoidLit: guards stay out of purified zones.
  findPath(c0, r0, c1, r1, avoidLit = true, maxIter = 4000) {
    const W = this.W, H = this.H;
    const key = (c, r) => r * W + c;
    const passable = (c, r) => this.isOpen(c, r) && !(avoidLit && this.cellLit(c, r));
    if (!passable(c1, r1)) return null;
    const open = [[c0, r0]];
    const g = new Map([[key(c0, r0), 0]]);
    const f = new Map([[key(c0, r0), Math.hypot(c1 - c0, r1 - r0)]]);
    const came = new Map();
    const closed = new Set();
    let it = 0;
    while (open.length && it++ < maxIter) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (f.get(key(...open[i])) < f.get(key(...open[bi]))) bi = i;
      const [c, r] = open.splice(bi, 1)[0];
      const k = key(c, r);
      if (c === c1 && r === r1) {
        const path = [[c, r]];
        let kk = k;
        while (came.has(kk)) { kk = came.get(kk); path.unshift([kk % W, Math.floor(kk / W)]); }
        return path;
      }
      closed.add(k);
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const nc = c + dc, nr = r + dr;
        if (nc < 0 || nr < 0 || nc >= W || nr >= H) continue;
        if (!passable(nc, nr)) continue;
        if (dc && dr && (!passable(c + dc, r) || !passable(c, r + dr))) continue;
        const nk = key(nc, nr);
        if (closed.has(nk)) continue;
        const ng = g.get(k) + (dc && dr ? 1.414 : 1);
        if (!g.has(nk) || ng < g.get(nk)) {
          g.set(nk, ng);
          f.set(nk, ng + Math.hypot(c1 - nc, r1 - nr));
          came.set(nk, k);
          if (!open.some(([oc, or]) => oc === nc && or === nr)) open.push([nc, nr]);
        }
      }
    }
    return null;
  }

  // nearest open cell to (c,r), optionally outside lit zones
  nearestOpen(c, r, avoidLit = false) {
    for (let rad = 0; rad < 12; rad++) {
      for (let dr = -rad; dr <= rad; dr++) for (let dc = -rad; dc <= rad; dc++) {
        if (Math.max(Math.abs(dc), Math.abs(dr)) !== rad) continue;
        const nc = c + dc, nr = r + dr;
        if (this.isOpen(nc, nr) && !(avoidLit && this.cellLit(nc, nr))) return [nc, nr];
      }
    }
    return [c, r];
  }

  litZone(zone) {
    zone.lit = true;
    zone.light.intensity = 26;
    zone.decal.material.opacity = 0.75;
    const br = M.makeBrazier();
    br.position.set(zone.x, 0, zone.z);
    this.group.add(br);
    this.anim.push(br.userData.flame);
    zone.brazier = br;
  }

  update(t) {
    for (const f of this.anim) {
      const s = 1 + Math.sin(t * 17 + f.id) * 0.08 + Math.sin(t * 31 + f.id * 2) * 0.05;
      f.scale.set(1, s, 1);
    }
    for (const e of this.entities) {
      if (!e.alive || !e.obj.userData.float) continue;
      e.obj.position.y = 0.9 + Math.sin(t * 2 + e.c) * 0.12;
      e.obj.rotation.y = t * 1.2 + e.r;
    }
    for (const zn of this.zones) if (zn.lit) zn.light.intensity = 25 + Math.sin(t * 9 + zn.x) * 2;
    if (this.menorah && this.menorah.visible) for (const f of this.menorah.userData.flames) if (f.visible) {
      const s = 1 + Math.sin(t * 15 + f.position.x * 7) * 0.1;
      f.scale.set(1, s, 1);
    }
  }
}

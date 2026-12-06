// Visual effects: particles, shock rings, light beams, floating numbers, screen shake.
import * as THREE from 'three';
import { TEX } from './models.js';

const MAX = 700;

class ParticleLayer {
  // glowing sparks use additive blending; smoke and dust fade with real alpha
  constructor(scene, size, max = MAX, smoke = false) {
    this.max = max;
    this.smoke = smoke;
    this.cs = smoke ? 4 : 3;
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * this.cs);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, this.cs));
    this.mat = new THREE.PointsMaterial({ size, map: smoke ? TEX.shadow : TEX.glow, vertexColors: true, transparent: true, depthWrite: false, blending: smoke ? THREE.NormalBlending : THREE.AdditiveBlending, sizeAttenuation: true });
    this.pts = new THREE.Points(this.geo, this.mat);
    this.pts.frustumCulled = false;
    scene.add(this.pts);
    this.p = Array.from({ length: max }, () => ({ life: 0 }));
    this.next = 0;
    for (let i = 0; i < max; i++) this.pos[i * 3 + 1] = -999;
  }

  spawn(x, y, z, vx, vy, vz, life, r, g, b, grav, drag) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    const q = this.p[i];
    q.x = x; q.y = y; q.z = z; q.vx = vx; q.vy = vy; q.vz = vz;
    q.life = life; q.max = life; q.r = r; q.g = g; q.b = b; q.grav = grav; q.drag = drag;
  }

  update(dt) {
    let any = false;
    for (let i = 0; i < this.max; i++) {
      const q = this.p[i];
      if (q.life <= 0) continue;
      any = true;
      q.life -= dt;
      const c = i * this.cs;
      if (q.life <= 0) { this.pos[i * 3 + 1] = -999; this.col[c] = this.col[c + 1] = this.col[c + 2] = 0; if (this.smoke) this.col[c + 3] = 0; continue; }
      q.vy -= q.grav * dt;
      const d = Math.max(0, 1 - q.drag * dt);
      q.vx *= d; q.vy *= d; q.vz *= d;
      q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
      if (q.y < 0.05) { q.y = 0.05; q.vy *= -0.3; }
      const f = Math.min(1, q.life / q.max * 1.6);
      this.pos[i * 3] = q.x; this.pos[i * 3 + 1] = q.y; this.pos[i * 3 + 2] = q.z;
      if (this.smoke) { this.col[c] = q.r; this.col[c + 1] = q.g; this.col[c + 2] = q.b; this.col[c + 3] = f * 0.8; }
      else { this.col[c] = q.r * f; this.col[c + 1] = q.g * f; this.col[c + 2] = q.b * f; }
    }
    if (any || this.dirty) {
      this.geo.attributes.position.needsUpdate = true;
      this.geo.attributes.color.needsUpdate = true;
      this.dirty = any;
    }
  }

  clear() {
    for (let i = 0; i < this.max; i++) { this.p[i].life = 0; this.pos[i * 3 + 1] = -999; }
    this.dirty = true;
  }
}

export class FX {
  constructor(scene, camera) {
    this.scene = scene;
    this.camera = camera;
    this.sparks = new ParticleLayer(scene, 0.28);
    this.puffs = new ParticleLayer(scene, 0.9, 300, true);
    this.rings = [];
    this.beams = [];
    this.emitters = [];
    this.popups = [];
    this.shakeAmp = 0;
    this.shakeVec = new THREE.Vector3();
    this.tmp = new THREE.Vector3();
    this.popBox = document.getElementById('popups');
    this.t = 0;
  }

  // n particles flying out of a point
  burst(x, y, z, o = {}) {
    const n = o.n ?? 30, speed = o.speed ?? 4, up = o.up ?? 3, life = o.life ?? 1.1;
    const c = new THREE.Color(o.color ?? 0xffd36a);
    const layer = o.puff ? this.puffs : this.sparks;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = speed * (0.35 + Math.random() * 0.65);
      const jitter = 0.85 + Math.random() * 0.3;
      layer.spawn(x + (Math.random() - 0.5) * (o.spread ?? 0.4), y + Math.random() * 0.3, z + (Math.random() - 0.5) * (o.spread ?? 0.4),
        Math.cos(a) * s, up * (0.5 + Math.random()), Math.sin(a) * s,
        life * (0.6 + Math.random() * 0.6), c.r * jitter, c.g * jitter, c.b * jitter, o.gravity ?? 6, o.drag ?? 1.5);
    }
  }

  ring(x, z, color = 0xffd36a, radius = 6, life = 0.9, y = 0.1) {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y, z);
    this.scene.add(m);
    this.rings.push({ m, t: 0, life, radius });
  }

  beam(x, z, color = 0xffe7a0, h = 26, r = 0.9) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.6, r, h, 14, 1, true), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    m.position.set(x, h / 2, z);
    this.scene.add(m);
    const b = { m, t: 0 };
    this.beams.push(b);
    return b;
  }

  emitter(x, y, z, o = {}) {
    const e = { x, y, z, rate: o.rate ?? 6, acc: 0, color: new THREE.Color(o.color ?? 0xff9a3c), spread: o.spread ?? 0.4, up: o.up ?? 1.6, life: o.life ?? 1.6 };
    this.emitters.push(e);
    return e;
  }

  popup(x, y, z, text, cls = '') {
    if (!this.popBox) return;
    const el = document.createElement('div');
    el.className = 'pop ' + cls;
    el.textContent = text;
    this.popBox.appendChild(el);
    this.popups.push({ el, x, y, z, t: 0, life: 1.4 });
  }

  shake(a) { this.shakeAmp = Math.min(0.9, Math.max(this.shakeAmp, a)); }

  clear() {
    this.sparks.clear(); this.puffs.clear();
    for (const r of this.rings) this.scene.remove(r.m);
    for (const b of this.beams) this.scene.remove(b.m);
    for (const p of this.popups) p.el.remove();
    this.rings = []; this.beams = []; this.emitters = []; this.popups = [];
    this.shakeAmp = 0;
  }

  removeBeam(b) { if (!b) return; this.scene.remove(b.m); this.beams = this.beams.filter((x) => x !== b); }

  update(dt) {
    this.t += dt;
    this.sparks.update(dt);
    this.puffs.update(dt);
    for (const e of this.emitters) {
      e.acc += dt * e.rate;
      while (e.acc >= 1) {
        e.acc -= 1;
        this.sparks.spawn(e.x + (Math.random() - 0.5) * e.spread, e.y, e.z + (Math.random() - 0.5) * e.spread,
          (Math.random() - 0.5) * 0.5, e.up * (0.6 + Math.random() * 0.8), (Math.random() - 0.5) * 0.5,
          e.life * (0.6 + Math.random() * 0.6), e.color.r, e.color.g, e.color.b, -0.3, 0.6);
      }
    }
    this.rings = this.rings.filter((r) => {
      r.t += dt;
      const k = r.t / r.life;
      if (k >= 1) { this.scene.remove(r.m); r.m.geometry.dispose(); return false; }
      const s = 0.4 + (1 - Math.pow(1 - k, 3)) * r.radius;
      r.m.scale.set(s, s, s);
      r.m.material.opacity = 1 - k;
      return true;
    });
    for (const b of this.beams) {
      b.t += dt;
      b.m.material.opacity = 0.26 + Math.sin(b.t * 4) * 0.08;
      b.m.rotation.y += dt * 0.6;
    }
    // floating numbers follow their 3D point
    const W = window.innerWidth, H = window.innerHeight;
    this.popups = this.popups.filter((p) => {
      p.t += dt;
      if (p.t >= p.life) { p.el.remove(); return false; }
      this.tmp.set(p.x, p.y + p.t * 1.1, p.z).project(this.camera);
      if (this.tmp.z > 1) { p.el.style.opacity = 0; return true; }
      const sx = (this.tmp.x * 0.5 + 0.5) * W, sy = (-this.tmp.y * 0.5 + 0.5) * H;
      const k = p.t / p.life;
      p.el.style.transform = `translate(-50%,-50%) translate(${sx}px,${sy}px) scale(${k < 0.15 ? 0.6 + k * 4 : 1.2 - k * 0.3})`;
      p.el.style.opacity = k < 0.7 ? 1 : (1 - k) / 0.3;
      return true;
    });
    this.shakeAmp = Math.max(0, this.shakeAmp - dt * 1.6);
    const a = this.shakeAmp * this.shakeAmp;
    this.shakeVec.set((Math.random() - 0.5) * a, (Math.random() - 0.5) * a, (Math.random() - 0.5) * a);
  }
}

// Low-poly models built from primitives (no external assets).
import * as THREE from 'three';

const matCache = new Map();
export function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache.has(key)) {
    matCache.set(key, new THREE.MeshLambertMaterial({ color, flatShading: true, ...opts }));
  }
  return matCache.get(key);
}

function mesh(geo, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  return m;
}

// ---------- canvas textures ----------
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export const TEX = {};
export function initTextures() {
  TEX.glow = canvasTex(128, 128, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.25, 'rgba(255,230,170,0.75)');
    gr.addColorStop(1, 'rgba(255,200,120,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  TEX.zone = canvasTex(256, 256, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,214,120,0.55)');
    gr.addColorStop(0.7, 'rgba(255,190,90,0.22)');
    gr.addColorStop(0.92, 'rgba(255,200,110,0.35)');
    gr.addColorStop(1, 'rgba(255,200,110,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  TEX.aura = canvasTex(128, 128, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(150,90,220,0.55)');
    gr.addColorStop(1, 'rgba(120,60,200,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  TEX.shadow = canvasTex(64, 64, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(0,0,0,0.55)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  TEX.floor = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#8f7f66'; g.fillRect(0, 0, w, h);
    const s = w / 4;
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const v = 120 + Math.floor(Math.random() * 30);
      g.fillStyle = `rgb(${v + 22},${v + 8},${v - 18})`;
      const off = (y % 2) * s / 2;
      g.fillRect(x * s + off + 2, y * s + 2, s - 4, s - 4);
      g.fillRect(x * s + off + 2 - w, y * s + 2, s - 4, s - 4);
    }
    for (let i = 0; i < 400; i++) {
      g.fillStyle = `rgba(60,45,30,${Math.random() * 0.12})`;
      g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
  });
  TEX.floor.wrapS = TEX.floor.wrapT = THREE.RepeatWrapping;
  const icon = (txt, color) => canvasTex(128, 128, (g, w, h) => {
    g.beginPath(); g.arc(w / 2, h / 2, 52, 0, Math.PI * 2);
    g.fillStyle = color; g.fill();
    g.lineWidth = 8; g.strokeStyle = 'rgba(0,0,0,0.6)'; g.stroke();
    g.fillStyle = '#1a1206'; g.font = 'bold 84px sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(txt, w / 2, h / 2 + 4);
  });
  TEX.q = icon('?', '#ffd54a');
  TEX.ex = icon('!', '#ff5a4a');
  TEX.talk = icon('...', '#9fe3ff');
  TEX.spin = icon('נ', '#8fb8ff');
}

export function sprite(tex, size, color = 0xffffff, additive = true) {
  const m = new THREE.SpriteMaterial({ map: tex, color, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
  const s = new THREE.Sprite(m);
  s.scale.set(size, size, size);
  return s;
}

export function floorDecal(tex, size, color = 0xffffff, opacity = 1) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: tex, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
  m.rotation.x = -Math.PI / 2;
  return m;
}

export function blobShadow(size = 1.1) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: TEX.shadow, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.02;
  return m;
}

export function flame(scale = 1) {
  const g = new THREE.Group();
  const outer = mesh(new THREE.ConeGeometry(0.09 * scale, 0.28 * scale, 6), new THREE.MeshBasicMaterial({ color: 0xffa531 }), 0, 0.14 * scale, 0);
  const inner = mesh(new THREE.ConeGeometry(0.045 * scale, 0.16 * scale, 5), new THREE.MeshBasicMaterial({ color: 0xfff2b0 }), 0, 0.09 * scale, 0);
  const glow = sprite(TEX.glow, 0.9 * scale, 0xffb050);
  glow.position.y = 0.14 * scale;
  g.add(outer, inner, glow);
  g.userData.flicker = [outer, glow];
  return g;
}

// ---------- characters ----------
const SKIN = '#d9a27a';

export function makeCharacter(ch) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const robe = mat(ch.robe), trim = mat(ch.trim), skin = mat(SKIN);
  const footMat = mat('#5a3d24');
  const footL = mesh(new THREE.BoxGeometry(0.14, 0.1, 0.3), footMat, -0.13, 0.05, 0.03);
  const footR = mesh(new THREE.BoxGeometry(0.14, 0.1, 0.3), footMat, 0.13, 0.05, 0.03);
  const skirt = mesh(new THREE.CylinderGeometry(0.27, 0.42, 1.05, 8), robe, 0, 0.62, 0);
  const torso = mesh(new THREE.CylinderGeometry(0.24, 0.29, 0.5, 8), robe, 0, 1.38, 0);
  const belt = mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.09, 8), trim, 0, 1.13, 0);
  const hem = mesh(new THREE.CylinderGeometry(0.43, 0.44, 0.07, 8), trim, 0, 0.12, 0);
  body.add(footL, footR, skirt, torso, belt, hem);
  const armGeo = new THREE.CylinderGeometry(0.07, 0.09, 0.58, 6);
  armGeo.translate(0, -0.29, 0);
  const armL = new THREE.Group(); armL.position.set(-0.33, 1.58, 0);
  const armR = new THREE.Group(); armR.position.set(0.33, 1.58, 0);
  armL.add(mesh(armGeo, robe)); armR.add(mesh(armGeo, robe));
  const handGeo = new THREE.IcosahedronGeometry(0.075, 0);
  armL.add(mesh(handGeo, skin, 0, -0.6, 0)); armR.add(mesh(handGeo, skin, 0, -0.6, 0));
  body.add(armL, armR);
  const head = mesh(new THREE.IcosahedronGeometry(0.2, 1), skin, 0, 1.82, 0);
  body.add(head);
  const eyeMat = mat('#20140c');
  body.add(mesh(new THREE.SphereGeometry(0.028, 5, 4), eyeMat, -0.07, 1.85, 0.18));
  body.add(mesh(new THREE.SphereGeometry(0.028, 5, 4), eyeMat, 0.07, 1.85, 0.18));
  if (ch.beard) {
    const beard = mesh(new THREE.ConeGeometry(0.15, 0.3, 6), mat(ch.beard), 0, 1.66, 0.11);
    beard.rotation.x = Math.PI;
    body.add(beard);
  }
  if (ch.head === 'priest') {
    body.add(mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.22, 8), mat('#fbf8ef'), 0, 2.02, 0));
    body.add(mesh(new THREE.CylinderGeometry(0.205, 0.205, 0.05, 8), trim, 0, 1.94, 0));
  } else if (ch.head === 'band') {
    body.add(mesh(new THREE.SphereGeometry(0.205, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), mat('#3a2616'), 0, 1.86, -0.01));
    const hb = mesh(new THREE.TorusGeometry(0.2, 0.035, 4, 10), trim, 0, 1.92, 0); hb.rotation.x = Math.PI / 2; body.add(hb);
  } else if (ch.head === 'wrap') {
    body.add(mesh(new THREE.SphereGeometry(0.22, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2.1), trim, 0, 1.86, -0.01));
  } else if (ch.head === 'veil') {
    body.add(mesh(new THREE.SphereGeometry(0.23, 8, 6, 0, Math.PI * 2, 0, Math.PI / 1.9), trim, 0, 1.84, -0.03));
    const veil = mesh(new THREE.ConeGeometry(0.3, 0.75, 8, 1, true), trim, 0, 1.5, -0.08);
    veil.material = mat(ch.trim, { side: THREE.DoubleSide });
    body.add(veil);
  }
  root.add(blobShadow(1.2));
  root.userData = { body, armL, armR, footL, footR, phase: Math.random() * 6 };
  return root;
}

export function makeGuard() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const tunic = mat('#566684'), bronze = mat('#b8873a'), red = mat('#b3312b'), skin = mat(SKIN);
  const legGeo = new THREE.CylinderGeometry(0.08, 0.07, 0.55, 6);
  const legL = mesh(legGeo, skin, -0.14, 0.3, 0), legR = mesh(legGeo, skin, 0.14, 0.3, 0);
  const greaveGeo = new THREE.CylinderGeometry(0.095, 0.085, 0.32, 6);
  legL.add(mesh(greaveGeo, bronze, 0, -0.08, 0)); legR.add(mesh(greaveGeo, bronze, 0, -0.08, 0));
  const skirt = mesh(new THREE.CylinderGeometry(0.3, 0.4, 0.45, 8), tunic, 0, 0.78, 0);
  const chest = mesh(new THREE.CylinderGeometry(0.27, 0.31, 0.6, 8), bronze, 0, 1.28, 0);
  body.add(legL, legR, skirt, chest);
  const armGeo = new THREE.CylinderGeometry(0.075, 0.09, 0.58, 6);
  armGeo.translate(0, -0.29, 0);
  const armL = new THREE.Group(); armL.position.set(-0.36, 1.52, 0);
  const armR = new THREE.Group(); armR.position.set(0.36, 1.52, 0);
  armL.add(mesh(armGeo, tunic)); armR.add(mesh(armGeo, tunic));
  const shield = mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.07, 12), bronze, -0.1, -0.35, 0.18);
  shield.rotation.z = Math.PI / 2; shield.rotation.y = 0.3;
  const rim = mesh(new THREE.TorusGeometry(0.38, 0.035, 4, 14), red); rim.rotation.x = Math.PI / 2; shield.add(rim);
  armL.add(shield);
  const spear = mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.3, 5), mat('#6b4a2a'), 0.02, -0.2, 0.12);
  spear.add(mesh(new THREE.ConeGeometry(0.06, 0.25, 5), mat('#c9c9c9'), 0, 1.25, 0));
  armR.add(spear);
  body.add(armL, armR);
  body.add(mesh(new THREE.IcosahedronGeometry(0.19, 1), skin, 0, 1.78, 0));
  body.add(mesh(new THREE.SphereGeometry(0.22, 8, 6, 0, Math.PI * 2, 0, Math.PI / 1.8), bronze, 0, 1.8, 0));
  body.add(mesh(new THREE.BoxGeometry(0.07, 0.22, 0.5), red, 0, 2.04, -0.02));
  const icon = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX.q, transparent: true, depthTest: false }));
  icon.scale.set(0.6, 0.6, 0.6); icon.position.y = 2.65; icon.visible = false;
  icon.renderOrder = 10;
  root.add(icon);
  root.add(blobShadow(1.2));
  root.userData = { body, armL, armR, footL: legL, footR: legR, icon, phase: Math.random() * 6 };
  return root;
}

export function animateWalker(obj, speed, dt, carrying = false) {
  const u = obj.userData;
  if (speed > 0.1) {
    u.phase += dt * (5 + speed * 1.6);
    const s = Math.sin(u.phase) * Math.min(1, speed / 3);
    u.footL.position.z = 0.03 + s * 0.22;
    u.footR.position.z = 0.03 - s * 0.22;
    u.armL.rotation.x = -s * 0.6;
    u.armR.rotation.x = carrying ? -1.2 : s * 0.6;
    u.body.position.y = Math.abs(Math.cos(u.phase)) * 0.05;
  } else {
    u.footL.position.z = u.footR.position.z = 0.03;
    u.armL.rotation.x *= 0.8;
    u.armR.rotation.x = carrying ? -1.2 : u.armR.rotation.x * 0.8;
    u.body.position.y *= 0.8;
  }
  if (carrying) u.armL.rotation.x = -1.2;
}

export function makeArrow(color, big) {
  const g = new THREE.Group();
  const s = big ? 1 : 0.7;
  const cone = mesh(new THREE.ConeGeometry(0.22 * s, 0.42 * s, 4), new THREE.MeshBasicMaterial({ color }), 0, 0, 0);
  cone.rotation.x = Math.PI;
  const glow = sprite(TEX.glow, 0.9 * s, new THREE.Color(color));
  g.add(cone, glow);
  g.position.y = big ? 2.75 : 2.6;
  return g;
}

// ---------- items ----------
const GOLD = () => mat('#e8b84a', { emissive: '#5a3a08' });

export function makeIdol() {
  const g = new THREE.Group();
  const marble = mat('#d9d4ca', { emissive: '#24123a' });
  g.add(mesh(new THREE.BoxGeometry(1.0, 0.5, 1.0), mat('#8b8579'), 0, 0.25, 0));
  g.add(mesh(new THREE.BoxGeometry(0.8, 0.12, 0.8), marble, 0, 0.56, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.22, 0.36, 1.2, 7), marble, 0, 1.22, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.45, 7), marble, 0, 2.0, 0));
  g.add(mesh(new THREE.IcosahedronGeometry(0.18, 0), marble, 0, 2.38, 0));
  const arm = mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.6, 5), marble, 0.28, 2.3, 0);
  arm.rotation.z = -0.5;
  g.add(arm);
  g.add(mesh(new THREE.ConeGeometry(0.09, 0.3, 4), mat('#c9b25a'), 0.43, 2.66, 0));
  const aura = floorDecal(TEX.aura, 3.2);
  aura.position.y = 0.03;
  g.add(aura);
  return g;
}

export function makeSpit() {
  const g = new THREE.Group();
  const rod = mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.1, 6), mat('#6f6f76', { emissive: '#1a1a22' }));
  rod.rotation.z = Math.PI / 2.6;
  rod.add(mesh(new THREE.ConeGeometry(0.06, 0.18, 6), mat('#9a9aa2'), 0, 0.62, 0));
  rod.add(mesh(new THREE.TorusGeometry(0.06, 0.02, 4, 8), GOLD(), 0, -0.5, 0));
  g.add(rod);
  const glow = sprite(TEX.glow, 1.6, 0xffe08a);
  g.add(glow);
  g.userData.float = true;
  return g;
}

export function makeVessel(kind) {
  const g = new THREE.Group();
  const gold = GOLD();
  if (kind === 'machta') {
    g.add(mesh(new THREE.CylinderGeometry(0.26, 0.2, 0.1, 8), gold));
    g.add(mesh(new THREE.BoxGeometry(0.06, 0.04, 0.5), gold, 0, 0.03, 0.4));
  } else if (kind === 'mizrak') {
    g.add(mesh(new THREE.SphereGeometry(0.25, 8, 5, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), gold));
    const lip = mesh(new THREE.TorusGeometry(0.25, 0.025, 4, 10), gold); lip.rotation.x = Math.PI / 2; g.add(lip);
  } else if (kind === 'chatzotzra') {
    const tube = mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.8, 6), mat('#d9dde3', { emissive: '#303438' }));
    tube.rotation.z = Math.PI / 2;
    tube.add(mesh(new THREE.ConeGeometry(0.13, 0.22, 8, 1, true), mat('#d9dde3', { emissive: '#303438', side: THREE.DoubleSide }), 0, -0.48, 0));
    g.add(tube);
  } else {
    g.add(mesh(new THREE.SphereGeometry(0.16, 8, 5, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), gold));
    g.add(mesh(new THREE.BoxGeometry(0.05, 0.04, 0.45), gold, 0, 0.0, 0.3));
  }
  g.add(sprite(TEX.glow, 1.3, 0xffd070));
  g.userData.float = true;
  return g;
}

export function makeDreidel(pickup = true) {
  const g = new THREE.Group();
  const blue = mat('#4f7fd9', { emissive: '#0d1a33' }), silver = mat('#e3e6ee');
  g.add(mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), blue, 0, 0.3, 0));
  const tip = mesh(new THREE.ConeGeometry(0.21, 0.22, 4), silver, 0, 0.04, 0);
  tip.rotation.x = Math.PI; tip.rotation.y = Math.PI / 4;
  g.add(tip);
  g.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.2, 5), silver, 0, 0.55, 0));
  if (pickup) { g.add(sprite(TEX.glow, 1.0, 0x8fb8ff)); g.userData.float = true; }
  return g;
}

export function makeCarry(kind) {
  const g = new THREE.Group();
  if (kind === 'stone') {
    g.add(mesh(new THREE.DodecahedronGeometry(0.32, 0), mat('#7d7a6e', { emissive: '#1d2a12' }), 0, 0.3, 0));
  } else if (kind === 'bread') {
    const b = mesh(new THREE.SphereGeometry(0.3, 8, 5), mat('#c98b45'), 0, 0.2, 0);
    b.scale.set(1.3, 0.55, 0.85);
    g.add(b);
  } else if (kind === 'incense') {
    g.add(mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.28, 8), GOLD(), 0, 0.15, 0));
    g.add(mesh(new THREE.ConeGeometry(0.18, 0.2, 8), mat('#8a5a3a'), 0, 0.38, 0));
  } else if (kind === 'curtain') {
    const r = mesh(new THREE.CylinderGeometry(0.16, 0.16, 1.4, 8), mat('#3d4fb0', { emissive: '#0c1030' }), 0, 0.2, 0);
    r.rotation.z = Math.PI / 2;
    r.add(mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.15, 8), mat('#b3312b')));
    g.add(r);
  } else if (kind === 'jar') {
    const pts = [];
    const prof = [[0, 0], [0.16, 0.02], [0.24, 0.2], [0.23, 0.42], [0.12, 0.56], [0.1, 0.66], [0.13, 0.7]];
    for (const [x, y] of prof) pts.push(new THREE.Vector2(x, y));
    g.add(mesh(new THREE.LatheGeometry(pts, 9), mat('#b56a3c')));
    g.add(mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.04, 9), mat('#e2c46a'), 0, 0.71, 0));
  }
  g.add(sprite(TEX.glow, 1.0, 0xffe2a0));
  return g;
}

export function makeTarget(kind) {
  const g = new THREE.Group();
  if (kind === 'stone') {
    g.add(mesh(new THREE.BoxGeometry(1.8, 0.25, 1.8), mat('#6f6a5e'), 0, 0.12, 0));
    for (let i = 0; i < 3; i++) g.add(mesh(new THREE.DodecahedronGeometry(0.28, 0), mat('#8a8578'), (i - 1) * 0.5, 0.4, 0.3 - i * 0.2));
  } else if (kind === 'bread') {
    const gold = GOLD();
    g.add(mesh(new THREE.BoxGeometry(1.9, 0.1, 1.1), gold, 0, 1.0, 0));
    for (const [x, z] of [[-0.85, -0.45], [0.85, -0.45], [-0.85, 0.45], [0.85, 0.45]]) g.add(mesh(new THREE.BoxGeometry(0.1, 1.0, 0.1), gold, x, 0.5, z));
  } else if (kind === 'incense') {
    const gold = GOLD();
    g.add(mesh(new THREE.BoxGeometry(0.9, 1.1, 0.9), gold, 0, 0.55, 0));
    for (const [x, z] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) g.add(mesh(new THREE.ConeGeometry(0.08, 0.2, 4), gold, x, 1.2, z));
  } else if (kind === 'curtain') {
    g.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 4.2, 6), mat('#8a6a3a'), 0, 2.1, 0));
  }
  return g;
}

export function makeMenorah(lit = false) {
  const g = new THREE.Group();
  const iron = mat('#7a7a82', { emissive: '#15151a' });
  g.add(mesh(new THREE.CylinderGeometry(0.45, 0.6, 0.3, 6), iron, 0, 0.15, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.2, 6), iron, 0, 1.4, 0));
  const tops = [0];
  [0.38, 0.7, 1.0].forEach((r) => {
    const arm = mesh(new THREE.TorusGeometry(r, 0.045, 5, 14, Math.PI), iron, 0, 2.45, 0);
    arm.rotation.z = Math.PI;
    g.add(arm);
    tops.push(-r, r);
  });
  const flames = [];
  tops.sort((a, b) => a - b).forEach((x) => {
    g.add(mesh(new THREE.CylinderGeometry(0.08, 0.05, 0.1, 6), iron, x, 2.5, 0));
    const f = flame(1.1);
    f.position.set(x, 2.55, 0);
    f.visible = lit;
    g.add(f);
    flames.push(f);
  });
  g.userData.flames = flames;
  return g;
}

export function makeStand() {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.7, 0.8, 0.35, 8), mat('#8b8170'), 0, 0.17, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.45, 0.55, 0.12, 8), mat('#a89a80'), 0, 0.4, 0));
  return g;
}

export function makeBrazier() {
  const g = new THREE.Group();
  const bronze = mat('#a87835');
  g.add(mesh(new THREE.CylinderGeometry(0.12, 0.2, 0.9, 6), bronze, 0, 0.45, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.45, 0.25, 0.28, 8), bronze, 0, 1.0, 0));
  const f = flame(1.8);
  f.userData.flicker[1].scale.setScalar(1.6);
  f.userData.flicker[1].material.opacity = 0.55;
  f.position.y = 1.05;
  g.add(f);
  g.userData.flame = f;
  return g;
}

export function makeGatePost() {
  const g = new THREE.Group();
  const wood = mat('#3b2a1c', { emissive: '#120a04' });
  g.add(mesh(new THREE.BoxGeometry(1.3, 3.6, 1.3), mat('#9d907a'), 0, 1.8, 0));
  const burnt = mesh(new THREE.BoxGeometry(1.36, 2.2, 0.2), wood, 0, 1.3, 0.62);
  g.add(burnt);
  g.userData.burnt = burnt;
  return g;
}

// a heavy stone only Yehuda can push: marked with a glowing gold band
export function makeBlock() {
  const g = new THREE.Group();
  g.add(mesh(new THREE.BoxGeometry(1.8, 1.4, 1.8), mat('#a39477'), 0, 0.7, 0));
  g.add(mesh(new THREE.BoxGeometry(1.86, 0.14, 1.86), mat('#e8b84a', { emissive: '#7a4f10' }), 0, 0.95, 0));
  const hand = mesh(new THREE.BoxGeometry(0.5, 0.5, 0.04), new THREE.MeshBasicMaterial({ color: 0xffd36a }), 0, 0.5, 0.92);
  g.add(hand);
  const hand2 = hand.clone(); hand2.position.z = -0.92; g.add(hand2);
  return g;
}

export function makeDoor() {
  const g = new THREE.Group();
  const door = mesh(new THREE.BoxGeometry(1.9, 3.2, 0.25), mat('#4a3420', { emissive: '#100804' }), 0, 1.6, 0);
  g.add(door);
  const portal = mesh(new THREE.PlaneGeometry(1.8, 3.1), new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.85, side: THREE.DoubleSide }), 0, 1.6, 0);
  portal.visible = false;
  g.add(portal);
  const lintel = mesh(new THREE.BoxGeometry(2.1, 1.5, 1.9), mat('#b8a888'), 0, 3.95, 0);
  g.add(lintel);
  g.userData = { door, portal };
  return g;
}

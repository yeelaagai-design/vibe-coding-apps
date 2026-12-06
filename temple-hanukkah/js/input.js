// Keyboard, mouse and touch input, merged into one state object.
export const input = {
  mx: 0, my: 0, run: false,
  action: false, actionEdge: false,
  dreidelEdge: false, abilityEdge: false, pauseEdge: false,
  camDX: 0, lastManualCam: -10,
  enabled: false,
  runLock: false, camReset: false,
};

// the labels in the top bar are buttons too (no keyboard needed on a phone)
export function bindChip(el, k) {
  const down = (e) => {
    e.preventDefault(); e.stopPropagation();
    if (!input.enabled && k !== 'pause') return;
    el.classList.add('press');
    if (k === 'act') { input.btnAction = true; input.actionEdge = true; }
    else if (k === 'dreidel') input.dreidelEdge = true;
    else if (k === 'ability') input.abilityEdge = true;
    else if (k === 'pause') input.pauseEdge = true;
    else if (k === 'run') input.runLock = !input.runLock;
    else if (k === 'cam') input.camReset = true;
    else if (k === 'move') input.moveHint = true;
  };
  const up = () => { el.classList.remove('press'); if (k === 'act') input.btnAction = false; };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', up);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

const keys = new Set();
let joyId = null, joyOX = 0, joyOY = 0, camId = null, camLX = 0;
let joyBase, joyKnob, mouseDown = false, mouseLX = 0;

export function initInput(canvas) {
  joyBase = document.getElementById('joyBase');
  joyKnob = document.getElementById('joyKnob');

  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT')) return;
    const k = e.code;
    if (!keys.has(k) && input.enabled) {
      if (k === 'KeyE' || k === 'Space' || k === 'Enter') input.actionEdge = true;
      if (k === 'KeyQ') input.dreidelEdge = true;
      if (k === 'KeyF') input.abilityEdge = true;
      if (k === 'Escape' || k === 'KeyP') input.pauseEdge = true;
    }
    keys.add(k);
    if (input.enabled && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());

  canvas.addEventListener('mousedown', (e) => { mouseDown = true; mouseLX = e.clientX; });
  window.addEventListener('mouseup', () => { mouseDown = false; });
  window.addEventListener('mousemove', (e) => {
    if (!mouseDown || !input.enabled) return;
    input.camDX += (e.clientX - mouseLX) * 0.006;
    mouseLX = e.clientX;
    input.lastManualCam = performance.now() / 1000;
  });

  canvas.addEventListener('touchstart', onTouchStart, { passive: false });
  canvas.addEventListener('touchmove', onTouchMove, { passive: false });
  canvas.addEventListener('touchend', onTouchEnd, { passive: false });
  canvas.addEventListener('touchcancel', onTouchEnd, { passive: false });

  bindButton('btnAction', () => { input.btnAction = true; input.actionEdge = true; }, () => { input.btnAction = false; });
  bindButton('btnDreidel', () => { input.dreidelEdge = true; });
  bindButton('btnAbility', () => { input.abilityEdge = true; });
  bindButton('btnPause', () => { input.pauseEdge = true; });
}

function bindButton(id, down, up) {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); el.classList.add('down'); down(); });
  const release = (e) => { el.classList.remove('down'); if (up) up(); };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('pointerleave', release);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

// floating joystick: it rests in the corner, jumps under the thumb and follows it
const JOY_R = 70;
function joyRest() {
  if (!joyBase) return;
  joyBase.classList.add('idle');
  joyBase.style.left = (JOY_R + 46) + 'px';
  joyBase.style.top = (window.innerHeight - JOY_R - 40) + 'px';
  joyKnob.style.transform = 'translate(-50%,-50%)';
}
export function showJoystick(on) {
  if (!joyBase) return;
  joyBase.style.display = on ? 'block' : 'none';
  if (on && joyId === null) joyRest();
}
window.addEventListener('resize', () => { if (joyId === null) joyRest(); });

function onTouchStart(e) {
  if (!input.enabled) return;
  e.preventDefault();
  for (const t of e.changedTouches) {
    if (t.clientX < window.innerWidth * 0.5 && joyId === null) {
      joyId = t.identifier; joyOX = t.clientX; joyOY = t.clientY;
      joyBase.style.display = 'block';
      joyBase.classList.remove('idle');
      joyBase.style.left = joyOX + 'px'; joyBase.style.top = joyOY + 'px';
      joyKnob.style.transform = 'translate(-50%,-50%)';
    } else if (camId === null) {
      camId = t.identifier; camLX = t.clientX;
    }
  }
}

function onTouchMove(e) {
  if (!input.enabled) return;
  e.preventDefault();
  for (const t of e.changedTouches) {
    if (t.identifier === joyId) {
      const R = JOY_R;
      let dx = t.clientX - joyOX, dy = t.clientY - joyOY;
      let d = Math.hypot(dx, dy);
      // the base follows a thumb that slides too far, so turning around is easy
      if (d > R * 1.35) {
        const k = (d - R) / d;
        joyOX += dx * k; joyOY += dy * k;
        joyBase.style.left = joyOX + 'px'; joyBase.style.top = joyOY + 'px';
        dx = t.clientX - joyOX; dy = t.clientY - joyOY; d = Math.hypot(dx, dy);
      }
      if (d > R) { dx = dx / d * R; dy = dy / d * R; d = R; }
      const push = d / R;
      // dead zone, then a gentle walk that reaches full speed at about two thirds
      const m = push < 0.14 ? 0 : 0.5 + 0.5 * Math.min(1, (push - 0.14) / 0.52);
      input.mx = d ? (dx / d) * m : 0; input.my = d ? (-dy / d) * m : 0;
      input.run = false;
      joyKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    } else if (t.identifier === camId) {
      input.camDX += (t.clientX - camLX) * 0.008;
      camLX = t.clientX;
      input.lastManualCam = performance.now() / 1000;
    }
  }
}

function onTouchEnd(e) {
  for (const t of e.changedTouches) {
    if (t.identifier === joyId) {
      joyId = null; input.mx = 0; input.my = 0; input.run = false;
      joyRest();
    } else if (t.identifier === camId) camId = null;
  }
}

// call once per frame: merges keyboard into the touch state
export function pollKeyboard() {
  input.action = !!input.btnAction || keys.has('KeyE') || keys.has('Space') || keys.has('Enter');
  if (joyId !== null) return;
  let x = 0, y = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) y += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) y -= 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
  const d = Math.hypot(x, y) || 1;
  input.mx = x / d; input.my = y / d;
  input.run = keys.has('ShiftLeft') || keys.has('ShiftRight');
}

export function consumeEdges() {
  input.actionEdge = false; input.dreidelEdge = false; input.abilityEdge = false; input.pauseEdge = false;
}

export function resetInput() {
  keys.clear();
  input.mx = input.my = 0; input.run = false; input.action = false; input.btnAction = false; input.camReset = false;
  joyId = camId = null;
  if (joyBase) { joyBase.style.display = 'none'; joyRest(); }
  consumeEdges();
}

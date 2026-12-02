// ============================================================
//  input.js —— 键盘 / 鼠标 / 触屏统一输入
//   keys[code]         当前是否按下（触屏按钮也会写进来）
//   input.move {x,y}   摇杆（-1..1，y>0 向前）；键盘 WASD 也会合成进来
//   模式的 key(code, down)   按下/松开
//   模式的 look(dx, dy)      鼠标移动 / 右半屏手指拖动（像素）
//   模式的 click()           点击画面（不锁鼠标的模式）
//   模式的 touch: [{code, label, hold?, toggle?}] 手机上显示的按钮
// ============================================================
import { canvasEl, modes, getMode, onModeChange, IS_TOUCH, clamp, onUpdate } from './core.js';
import { isMenuOpen, closeMenu, chooseMenu, promptState } from './ui.js';
import { initAudio } from './audio.js';

export const keys = {};
// cursorFree：某个界面需要鼠标光标（如台球的击球点控件，按 Tab 放开）时设为 true，此时不自动锁鼠标
export const input = { move: { x: 0, y: 0 }, joy: { x: 0, y: 0, active: false }, zoom: 0, run: false, cursorFree: false };

// ---------- GTA 式鼠标锁定 ----------
// 游戏里鼠标始终锁定（看不到光标、可以无限转）。浏览器只允许在点击/按键时锁定，
// 所以：点画面、按任意键（Esc 除外）、关掉菜单的那一下，都会顺手重新锁定。
const startEl = document.getElementById('start');
function inGameplay() {
  const m = modes[getMode()] || {};
  return !IS_TOUCH && m.pointerLock && !isMenuOpen() && !input.cursorFree && (!startEl || startEl.classList.contains('hidden'));
}
let lockBusy = false;
export function lockMouse() {
  if (!inGameplay() || document.pointerLockElement === canvasEl || lockBusy) return;
  lockBusy = true;
  const done = () => { lockBusy = false; };
  try {
    const r = canvasEl.requestPointerLock({ unadjustedMovement: true }); // 原始鼠标输入，没有系统加速
    if (r && r.then) r.then(done, () => { try { const r2 = canvasEl.requestPointerLock(); if (r2 && r2.then) r2.then(done, done); else done(); } catch (e) { done(); } });
    else done();
  } catch (e) { try { canvasEl.requestPointerLock(); } catch (e2) { /* ignore */ } done(); }
}
addEventListener('cruise-menu-closed', () => lockMouse()); // ui.js 关菜单时发出（仍在点击/按键的手势里）
// 没锁住时在屏幕中间提示
const lockHint = document.createElement('div');
lockHint.id = 'lockHint';
lockHint.textContent = '点击画面继续 · 鼠标锁定后可无限转视角（Esc 放开）';
lockHint.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:15;padding:10px 18px;border-radius:12px;background:rgba(14,24,40,.72);color:#fff;font-size:15px;pointer-events:none;display:none;backdrop-filter:blur(6px)';
document.body.appendChild(lockHint);
// 有的窗口（例如应用内嵌的浏览器面板）不允许锁定鼠标：提示一次改用 Chrome / Edge，之后退回“鼠标到屏幕边缘继续转”的方式
let lockUnsupported = false, lockErrs = 0, unsupportedShownT = 0;
document.addEventListener('pointerlockerror', () => {
  lockErrs++;
  if (lockErrs >= 2 && !lockUnsupported) {
    lockUnsupported = true; unsupportedShownT = 6;
    lockHint.textContent = '这个窗口不允许锁定鼠标，没法无限转视角。请用 Chrome 或 Edge 打开游戏（双击“开始游戏.bat”）';
    lockHint.style.top = '84px'; lockHint.style.transform = 'translate(-50%,0)';
  }
});
document.addEventListener('pointerlockchange', () => { if (document.pointerLockElement === canvasEl) lockErrs = 0; });

function modeDef() { return modes[getMode()] || {}; }
export function press(code) {
  if (keys[code]) return;
  keys[code] = true;
  if (isMenuOpen()) {
    if (code === 'Escape') closeMenu();
    const n = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3, Digit5: 4, Digit6: 5, Digit7: 6, Digit8: 7, Digit9: 8 }[code];
    if (n !== undefined) chooseMenu(n);
    return;
  }
  const m = modeDef();
  if (m.key) m.key(code, true);
  globalKey(code);
}
export function release(code) {
  if (!keys[code]) return;
  keys[code] = false;
  const m = modeDef();
  if (m.key && !isMenuOpen()) m.key(code, false);
}
const globalHandlers = [];
export function onGlobalKey(f) { globalHandlers.push(f); }
function globalKey(code) { globalHandlers.forEach((f) => f(code)); }

addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  press(e.code);
  if (e.code !== 'Escape' && e.code !== 'Tab') lockMouse();
});
addEventListener('keyup', (e) => release(e.code));
addEventListener('blur', () => { for (const k in keys) if (keys[k]) release(k); });

/** 键盘方向合成到 input.move（每帧由 player 调用） */
export function readMove() {
  let x = 0, y = 0;
  if (keys.KeyW || keys.ArrowUp) y += 1;
  if (keys.KeyS || keys.ArrowDown) y -= 1;
  if (keys.KeyD || keys.ArrowRight) x += 1;
  if (keys.KeyA || keys.ArrowLeft) x -= 1;
  if (input.joy.active) { x += input.joy.x; y += input.joy.y; }
  const l = Math.hypot(x, y);
  if (l > 1) { x /= l; y /= l; }
  input.move.x = x; input.move.y = y;
  return input.move;
}

// ---------- 鼠标 ----------
let dragging = false;
canvasEl.addEventListener('mousedown', (e) => {
  if (IS_TOUCH) return;
  const m = modeDef();
  initAudio();
  if (m.click) m.click(e);
  dragging = true;
  input.cursorFree = false; // 点画面 = 回到游戏操作
  lockMouse();
});
onUpdate((dt) => {
  if (unsupportedShownT > 0) unsupportedShownT -= dt;
  const show = inGameplay() && document.pointerLockElement !== canvasEl && (!lockUnsupported || unsupportedShownT > 0);
  const want = show ? 'block' : 'none';
  if (lockHint.style.display !== want) lockHint.style.display = want;
});
addEventListener('mouseup', () => { dragging = false; });
// 鼠标一动就转视角（不用按住）。点一下画面会锁定鼠标，锁定后可以无限转；
// 没锁定时，鼠标停在屏幕左右边缘会继续慢慢转（不然光标碰到屏幕边就转不动了）。
const mouse = { x: -1, y: -1, over: false };
canvasEl.addEventListener('mouseenter', () => { mouse.over = true; });
canvasEl.addEventListener('mouseleave', () => { mouse.over = false; });
addEventListener('mousemove', (e) => {
  if (IS_TOUCH) return;
  mouse.x = e.clientX; mouse.y = e.clientY;
  const locked = document.pointerLockElement === canvasEl;
  const m = modeDef();
  if (!m.look) return;
  if (!locked && !dragging && (isMenuOpen() || e.target !== canvasEl || m.freeLook === false)) return;
  m.look(e.movementX || 0, e.movementY || 0);
});
onUpdate((dt) => {
  if (IS_TOUCH || !mouse.over || document.pointerLockElement === canvasEl || isMenuOpen()) return;
  const m = modeDef(); if (!m.look || m.freeLook === false) return;
  const edge = Math.max(24, innerWidth * 0.035);
  if (mouse.x >= 0 && mouse.x < edge) m.look(-520 * dt, 0);
  else if (mouse.x > innerWidth - edge) m.look(520 * dt, 0);
});
canvasEl.addEventListener('wheel', (e) => { const m = modeDef(); if (m.zoom) m.zoom(Math.sign(e.deltaY)); }, { passive: true });

// ---------- 触屏 ----------
const touchRoot = document.getElementById('touch');
const joyEl = document.getElementById('joy');
const knobEl = document.getElementById('joyKnob');
const btnBox = document.getElementById('tbtns');
let joyId = null, joyOrigin = { x: 0, y: 0 }, lookId = null, lookLast = { x: 0, y: 0 };
const JOY_R = 56;

if (IS_TOUCH && touchRoot) {
  document.body.classList.add('is-touch'); // 摇杆和按钮在点“登船”后才显示（main.js 调 touchVisible）
  const surface = canvasEl;
  surface.addEventListener('touchstart', (e) => {
    initAudio();
    for (const t of e.changedTouches) {
      const m = modeDef();
      if (t.clientX < innerWidth * 0.42 && joyId === null && m.joystick !== false) {
        joyId = t.identifier; joyOrigin = { x: t.clientX, y: t.clientY };
        joyEl.style.left = `${t.clientX - JOY_R - 14}px`; joyEl.style.top = `${t.clientY - JOY_R - 14}px`;
        joyEl.classList.add('on'); input.joy.active = true; input.joy.x = input.joy.y = 0;
        knobEl.style.transform = 'translate(0px,0px)';
      } else if (lookId === null) {
        lookId = t.identifier; lookLast = { x: t.clientX, y: t.clientY };
        if (m.click) m.click(t);
      }
    }
    e.preventDefault();
  }, { passive: false });
  surface.addEventListener('touchmove', (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) {
        let dx = t.clientX - joyOrigin.x, dy = t.clientY - joyOrigin.y;
        const l = Math.hypot(dx, dy); if (l > JOY_R) { dx *= JOY_R / l; dy *= JOY_R / l; }
        input.joy.x = dx / JOY_R; input.joy.y = -dy / JOY_R;
        knobEl.style.transform = `translate(${dx}px,${dy}px)`;
      } else if (t.identifier === lookId) {
        const m = modeDef();
        if (m.look) m.look((t.clientX - lookLast.x) * 1.6, (t.clientY - lookLast.y) * 1.6);
        lookLast = { x: t.clientX, y: t.clientY };
      }
    }
    e.preventDefault();
  }, { passive: false });
  const end = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) { joyId = null; input.joy.active = false; input.joy.x = input.joy.y = 0; joyEl.classList.remove('on'); }
      if (t.identifier === lookId) lookId = null;
    }
  };
  surface.addEventListener('touchend', end); surface.addEventListener('touchcancel', end);
  // 两指缩放镜头
  let pinch = null;
  surface.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2) {
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      if (pinch !== null) { const m = modeDef(); if (m.zoom && Math.abs(d - pinch) > 12) { m.zoom(d < pinch ? 1 : -1); pinch = d; } } else pinch = d;
    } else pinch = null;
  }, { passive: true });
}

// 按钮：根据当前模式重建
const ICON = { Space: '⤒', KeyE: '✋', ShiftLeft: '🏃', Escape: '✕', KeyA: '◀', KeyD: '▶', KeyR: '↺' };
export function rebuildTouchButtons() {
  if (!IS_TOUCH || !btnBox) return;
  const m = modeDef();
  btnBox.innerHTML = '';
  joyEl.style.display = m.joystick === false ? 'none' : '';
  const list = typeof m.touch === 'function' ? m.touch() : (m.touch || []);
  for (const b of list) {
    if (b.code === 'KeyE' && b.dynamic && !promptState.text) continue;
    const el = document.createElement('button');
    el.className = 'tbtn' + (b.big ? ' big' : '') + (b.code === 'KeyE' ? ' act' : '') + (b.cls ? ' ' + b.cls : '');
    const label = b.code === 'KeyE' && b.dynamic ? promptState.text : b.label;
    el.innerHTML = `<span class="i">${b.icon || ICON[b.code] || ''}</span><span class="l">${label || ''}</span>`;
    if (b.toggle) {
      el.addEventListener('touchstart', (e) => { e.preventDefault(); input.run = !input.run; el.classList.toggle('on', input.run); }, { passive: false });
      el.classList.toggle('on', input.run);
    } else {
      el.addEventListener('touchstart', (e) => { e.preventDefault(); initAudio(); el.classList.add('down'); press(b.code); }, { passive: false });
      const up = (e) => { e.preventDefault(); el.classList.remove('down'); release(b.code); };
      el.addEventListener('touchend', up, { passive: false }); el.addEventListener('touchcancel', up, { passive: false });
    }
    btnBox.appendChild(el);
  }
}
onModeChange(() => rebuildTouchButtons());
addEventListener('cruise-prompt', () => rebuildTouchButtons());
export function touchVisible(v) { if (touchRoot && IS_TOUCH) touchRoot.classList.toggle('hidden', !v); }
export { clamp };

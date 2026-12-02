// ============================================================
//  ui.js —— HUD：位置、提示、Toast、小游戏面板、菜单、打卡清单
// ============================================================
import { onUpdate } from './core.js';
import { sfx } from './audio.js';

const $ = (id) => document.getElementById(id);
export { $ };

// ---- 打卡清单 ----
export const TASKS = [
  ['swim', '在泳池游一会儿'], ['slide', '坐一次高空滑梯'], ['surf', '冲浪坚持 10 秒'], ['hoop', '投进一个篮球'],
  ['snooker', '在球房打进一颗球'], ['drink', '在酒吧喝一杯'], ['eat', '在餐厅吃一顿'],
  ['sleep', '回客房睡一觉'], ['bow', '去船头吹吹风'],
];
export let done = {};
try { done = JSON.parse(localStorage.getItem('cruise-done-v2') || '{}'); } catch (e) { done = {}; }
export function renderTodo() {
  const ul = $('todo'); if (!ul) return 0;
  ul.innerHTML = '';
  let n = 0;
  for (const [k, label] of TASKS) {
    const li = document.createElement('li'); if (done[k]) { li.className = 'done'; n++; }
    li.innerHTML = `<i>${done[k] ? '✓' : ''}</i><span>${label}</span>`; ul.appendChild(li);
  }
  $('cnt').textContent = `${n}/${TASKS.length}`;
  return n;
}
let onAllDone = null;
export function setOnAllDone(f) { onAllDone = f; }
/** 打卡（重复调用无副作用） */
export function check(k) {
  if (done[k] || !TASKS.find((t) => t[0] === k)) return;
  done[k] = true;
  try { localStorage.setItem('cruise-done-v2', JSON.stringify(done)); } catch (e) {}
  const n = renderTodo();
  sfx('chime');
  const label = TASKS.find((t) => t[0] === k)[1];
  setTimeout(() => toast(`✅ 打卡：${label}`), 900);
  if (n === TASKS.length) setTimeout(() => {
    $('banner').classList.remove('hidden'); sfx('cheer');
    if (onAllDone) onAllDone();
    setTimeout(() => $('banner').classList.add('hidden'), 6000);
  }, 2600);
}

// ---- Toast ----
let toastTimer = 0;
export function toast(msg, sec = 2.6) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); toastTimer = sec; }
onUpdate((dt) => { if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) $('toast').classList.remove('show'); } });

// ---- 互动提示 ----
let promptKey = '';
export const promptState = { text: '', key: '' };
export function setPrompt(key, text) {
  const s = text ? `${key}|${text}` : '';
  if (s === promptKey) return; promptKey = s;
  promptState.text = text || ''; promptState.key = key || '';
  const el = $('prompt');
  if (!text) el.style.opacity = 0;
  else { el.innerHTML = `<b>${key}</b>${text}`; el.style.opacity = 1; }
  // 提示消失时也要通知触屏按钮刷新，否则手机上的互动按钮会留着旧文字
  window.dispatchEvent(new CustomEvent('cruise-prompt', { detail: { key, text: text || '' } }));
}

// ---- 小游戏面板 ----
export function showMini(html) { const m = $('mini'); m.innerHTML = html; m.classList.remove('hidden'); }
export function hideMini() { $('mini').classList.add('hidden'); }

// ---- 菜单 ----
export let menuState = null;
export function isMenuOpen() { return !!menuState; }
/** openMenu(标题, 副标题, [{t, d, fn}], onCancel) */
export function openMenu(title, sub, opts, onClose) {
  $('menuTitle').textContent = title; $('menuSub').textContent = sub;
  const box = $('menuOpts'); box.innerHTML = '';
  opts.forEach((o, i) => {
    const b = document.createElement('button'); b.className = 'opt';
    b.innerHTML = `<kbd>${i + 1}</kbd><div><div class="t">${o.t}</div><div class="d">${o.d || ''}</div></div>${o.icon ? `<span class="ic">${o.icon}</span>` : ''}`;
    b.onclick = () => chooseMenu(i); box.appendChild(b);
  });
  menuState = { opts, onClose };
  $('menu').classList.remove('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
}
export function chooseMenu(i) {
  const m = menuState; if (!m || !m.opts[i]) return;
  $('menu').classList.add('hidden'); menuState = null; sfx('ui'); m.opts[i].fn();
  window.dispatchEvent(new Event('cruise-menu-closed')); // input.js 借这次点击/按键重新锁鼠标
}
export function closeMenu() {
  const m = menuState; $('menu').classList.add('hidden'); menuState = null;
  if (m && m.onClose) m.onClose();
  window.dispatchEvent(new Event('cruise-menu-closed'));
}
$('menuClose').onclick = closeMenu;

// ---- 位置 / Buff ----
export function setLocation(a, b) { $('loc').innerHTML = `📍 ${a}<small>${b}</small>`; }
export function setBuffs(list) { $('buffs').innerHTML = list.map((s) => `<div class="panel">${s}</div>`).join(''); }

// ---- 加载 ----
export function setLoading(p, text) {
  const bar = $('loadbar'); if (bar) bar.style.width = `${Math.round(p * 100)}%`;
  if (text) $('loadtext').textContent = text;
}

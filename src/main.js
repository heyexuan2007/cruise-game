// ============================================================
//  main.js —— 启动：读素材清单 → 建船 → 各区域 → 天空海面 → 主循环
//  调试：?at=bar|snooker|cabins|bow|pool|surf|restaurant|court|slide|stern 直接出生在该区域并跳过开始页
//        ?night=1 夜晚   ?touch=1 模拟手机触屏   ?q=low 低画质
// ============================================================
//        ?only=bar,snooker 只加载这些区域（测试用，页面轻很多）   ?perf=1 显示帧率/面数/绘制次数
import {
  THREE, V3, scene, camera, renderer, world, modes, getMode, setMode, loadManifests, loadState, manager,
  URLP, IS_TOUCH, HIGH, canvasTex, snapCam, adoptLights, updateLightPool,
} from './core.js';
import { initAudio } from './audio.js';
import { renderTodo, setLoading, toast, $ } from './ui.js';
import { rebuildTouchButtons, touchVisible } from './input.js';
import { initEnv, setNight, sun, sunDir } from './env.js';
import { buildShip } from './ship.js';
import { initPlayer, player, cam, actions, avatar } from './player.js';
import { loadCharacterBase } from './avatar.js';
import { ROOMS, CEIL, POOL } from './layout.js';

const ALL_AREAS = ['bar', 'snooker', 'cabins', 'restaurant', 'pooldeck', 'sportsdeck'];
export const AREAS = URLP.get('only') ? URLP.get('only').split(',').filter((a) => ALL_AREAS.includes(a)) : ALL_AREAS;
export const SPAWNS = {
  stern: [0, 0, -52, Math.PI], bar: [0, 0, -30, Math.PI], snooker: [0, 0, -9, Math.PI], cabins: [0, 0, 22, Math.PI],
  bow: [0, 0, 55, Math.PI], pool: [-2, 5, -27.5, Math.PI], surf: [6, 5, -23.5, 0], restaurant: [0, 5, 13, Math.PI],
  court: [6, 10, 30, Math.PI], slide: [-8, 10, 23, Math.PI],
};

const shirtTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#1aa0a6'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 16; i++) {
    const x = Math.random() * w, y = Math.random() * h, r = 14 + Math.random() * 10;
    g.fillStyle = '#0d6b58'; g.beginPath(); g.ellipse(x + r * 0.9, y + r * 0.5, r * 0.7, r * 0.25, 0.6, 0, 7); g.fill();
    g.fillStyle = i % 3 ? '#ff7d8e' : '#ffe08a';
    for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2; g.beginPath(); g.ellipse(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, r * 0.5, r * 0.3, a, 0, 7); g.fill(); }
    g.fillStyle = '#fff6c8'; g.beginPath(); g.arc(x, y, r * 0.18, 0, 7); g.fill();
  }
});

const areaModules = {};
const areaGroups = {};
const perf = {};

// ---------- 区域剔除：看不见的区域整组不渲染 ----------
// 判断依据是镜头位置：封闭的室内区域只有镜头在里面（或门口附近）时才画；
// 镜头在 1 层室内时不画 2、3 层的露天甲板；镜头离船很远时不画任何室内。
const inBox = (p, r, m, y0, y1) => p.x > r.x1 - m && p.x < r.x2 + m && p.z > r.z1 - m && p.z < r.z2 + m && p.y > y0 && p.y < y1;
// 泳池池体（池底 3.4 ~ 水面 4.75）在 1 层天花之上，镜头在水里时不算“在 1 层室内”
const inPoolBasin = (p) => p.x > POOL.x1 && p.x < POOL.x2 && p.z > POOL.z1 && p.z < POOL.z2 && p.y > POOL.bottom - 0.3;
function insideDeck1(p) { return p.y < CEIL && Math.abs(p.x) < 13.7 && p.z > -44 && p.z < 40 && !inPoolBasin(p); }
// 1 层的门洞都在 x=0 这条中线上（船尾门、酒吧↔球房、球房↔客房、客房↔船头），站在中线附近时能一路看穿过去
const onDeck1Aisle = (p) => p.y < CEIL + 0.2 && Math.abs(p.x) < 4.5 && p.z > -62 && p.z < 74 && !inPoolBasin(p);
function insideRestaurant(p) { return p.y > 5 && p.y < 9.6 && Math.abs(p.x) < 13.7 && p.z > 10 && p.z < 40; }
// 原则：只隐藏“被墙完全挡住、肯定看不见”的区域；凡是能从门口/窗户/外面看见的，都在合理距离内保留，避免装潢忽隐忽现。
const outsideHull = (p) => Math.abs(p.x) > 14.2 || p.z < -60 || p.z > 72;
const CULL = {
  // 酒吧：船尾门开在 z=-44，从船尾平台能看进去；舷窗很小，船外远处不需要
  bar: (p) => !inPoolBasin(p) && (inBox(p, ROOMS.bar, 22, -2, CEIL + 0.2) || onDeck1Aisle(p)),
  // 球房：夹在酒吧和客房之间，只有 1 层室内（以及门口附近）能看到
  snooker: (p) => !inPoolBasin(p) && (inBox(p, ROOMS.snooker, 12, -2, CEIL + 0.2) || onDeck1Aisle(p)),
  // 客房：走廊里、或者从船外（海上 / 阳台外）看落地窗
  cabins: (p) => (!inPoolBasin(p) && (inBox(p, ROOMS.cabins, 14, -2, CEIL + 0.2) || onDeck1Aisle(p))) || (outsideHull(p) && p.y < 40 && Math.hypot(p.x, p.z - 23) < 160),
  // 餐厅：玻璃前墙 + 两侧大窗，2、3 层甲板和船外都看得到；只有在 1 层室内时隐藏
  restaurant: (p) => !insideDeck1(p) && p.y > 2.5 && p.y < 60 && Math.hypot(p.x, p.z - 25) < 140,
  pooldeck: (p) => !insideDeck1(p), // 餐厅玻璃前墙正对泳池，在餐厅里也要画
  sportsdeck: (p) => !insideDeck1(p),
};
function cullAreas() {
  const p = camera.position;
  for (const a in areaGroups) { const f = CULL[a]; areaGroups[a].visible = f ? f(p) : true; }
}

// ---------- 阴影：只罩住镜头附近，隔帧更新 ----------
let shadowFrame = 0;
const SHADOW_EVERY = Math.max(1, +URLP.get('sh') || (HIGH ? 2 : 1)); // ?sh=3 = 每 3 帧更新一次阴影
function updateShadow() {
  if (!sun) return;
  const sc = sun.shadow.camera, R = HIGH ? 42 : 30;
  if (sc.right !== R) { sc.left = -R; sc.right = R; sc.top = R; sc.bottom = -R; sc.updateProjectionMatrix(); }
  const f = getMode() === 'intro' || getMode() === 'loading' ? new V3(0, 5, 5) : (avatar ? avatar.root.position : camera.position);
  const texel = (2 * R) / sun.shadow.mapSize.x; // 对齐到阴影贴图像素，避免移动时阴影闪烁
  const tx = Math.round(f.x / texel) * texel, tz = Math.round(f.z / texel) * texel;
  sun.target.position.set(tx, f.y, tz);
  sun.position.set(tx, f.y, tz).addScaledVector(sunDir, 260);
  sun.target.updateMatrixWorld();
  renderer.shadowMap.needsUpdate = (shadowFrame++ % SHADOW_EVERY) === 0; // 手机每帧都更新：隔帧更新会让帧时间一长一短，跑动时看着一顿一顿
}
renderer.shadowMap.autoUpdate = false;

// ---------- 性能面板 ----------
const perfEl = URLP.get('perf') === '1' ? Object.assign(document.createElement('div'), { id: 'perfhud' }) : null;
if (perfEl) { perfEl.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:50;font:12px/1.4 monospace;color:#9f9;background:rgba(0,0,0,.6);padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre'; document.body.appendChild(perfEl); }
let pfT = 0, pfN = 0;
function perfTick(dt) {
  if (!perfEl) return;
  pfT += dt; pfN++;
  if (pfT < 0.5) return;
  const i = renderer.info.render;
  perfEl.textContent = `fps ${Math.round(pfN / pfT)}  dpr ${renderer.getPixelRatio()}  calls ${i.calls}  tris ${(i.triangles / 1e6).toFixed(2)}M\n` + Object.entries(areaGroups).map(([k, g]) => `${g.visible ? '●' : '○'}${k}`).join(' ');
  pfT = 0; pfN = 0;
}
function sceneTris() {
  let n = 0;
  scene.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry; const c = g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0);
    n += (c / 3) * (o.isInstancedMesh ? o.count : 1);
  });
  return Math.round(n);
}
async function boot() {
  setLoading(0.03, '读取素材清单…');
  await loadManifests();
  try { await loadCharacterBase(); } catch (e) { console.warn(e); }
  initPlayer({ shirtMat: new THREE.MeshStandardMaterial({ map: shirtTex, roughness: 0.8 }), shirtTex });
  setLoading(0.08, '建造船体…');
  buildShip();
  for (const a of AREAS) {
    setLoading(0.1 + AREAS.indexOf(a) * 0.05, `布置 ${a}…`);
    try {
      const m = await import(`./areas/${a}.js`);
      areaModules[a] = m;
      const t0 = performance.now(), tri0 = sceneTris();
      const before = new Set(scene.children);
      if (m.build) await m.build();
      // 把这个区域新加到场景根上的东西收进一个组，方便整组隐藏（坐标不变：组在原点）
      const grp = new THREE.Group(); grp.name = 'area:' + a;
      for (const c of scene.children.filter((c) => !before.has(c) && !(c.isLight && !c.userData.proxy))) grp.add(c);
      scene.add(grp); areaGroups[a] = grp;
      perf[a] = { ms: Math.round(performance.now() - t0), tris: sceneTris() - tri0 };
    } catch (e) { console.error(`区域 ${a} 加载失败`, e); }
  }
  adoptLights();
  pruneShadowCasters();
  setLoading(0.45, '加载天空和海面…');
  await initEnv();
  // 等所有贴图/模型下载完
  await new Promise((res) => {
    const tick = () => {
      const p = loadState.total ? loadState.loaded / loadState.total : 1;
      setLoading(0.45 + p * 0.5, `加载素材 ${loadState.loaded}/${loadState.total}`);
      if (loadState.loaded >= loadState.total) res(); else setTimeout(tick, 120);
    };
    tick();
  });
  await prewarm();
  setLoading(1, '准备好了');
  renderTodo();
  if (URLP.get('night') === '1') setNight(true);
  const go = $('go');
  go.disabled = false; go.textContent = '点击登船';
  go.onclick = start;
  setMode('intro');
  const at = URLP.get('at');
  if (at && SPAWNS[at]) start(at);
}

// ---------- 阴影投射者精简 ----------
// 杯子、瓶子、餐具、小摆件的影子在 2cm 一个像素的阴影图上几乎看不出来，却每个都要多画一次。
// 包围球半径 < 0.3m 的小物件（非骨骼角色）不再投影，接收阴影不变。
function pruneShadowCasters() {
  let n = 0;
  for (const g of Object.values(areaGroups)) g.traverse((o) => {
    if (!o.isMesh || !o.castShadow || o.isSkinnedMesh || o.isInstancedMesh) return;
    const geo = o.geometry; if (!geo) return;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    const s = new V3(); o.getWorldScale(s);
    const r = geo.boundingSphere.radius * Math.max(s.x, s.y, s.z);
    if (r < 0.3) { o.castShadow = false; n++; }
  });
  perf.shadowPruned = n;
}

// ---------- 预热：避免游戏中第一次看到某处时才编译着色器 / 上传贴图而卡顿 ----------
const TEX_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'clearcoatNormalMap', 'transmissionMap'];
async function prewarm() {
  setLoading(0.96, '预热画面…');
  const yieldUI = () => new Promise((r) => setTimeout(r, 0));
  for (const g of Object.values(areaGroups)) g.visible = true;
  // 1) 贴图全部上传到显卡
  const seen = new Set();
  scene.traverse((o) => {
    if (!o.material) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) for (const k of TEX_KEYS) {
      const t = m[k]; if (t && t.isTexture && !seen.has(t) && t.image) { seen.add(t); try { renderer.initTexture(t); } catch (e) { /* ignore */ } }
    }
  });
  await yieldUI();
  // 2) 编译所有材质（主画面）
  try { if (renderer.compileAsync) await renderer.compileAsync(scene, camera); else renderer.compile(scene, camera); } catch (e) { renderer.compile(scene, camera); }
  await yieldUI();
  // 3) 从几个机位各渲染一帧（顺带编译阴影深度材质、海面/泳池反射）
  const views = [[0, 45, -120, 0, 4, 0], [0, 45, 125, 0, 4, 10], [0, 1.6, -40, 0, 1.5, -20], [0, 1.6, -10, 0, 1.5, -20], [0, 1.6, 20, 8, 1.5, 22],
    [0, 6.6, -30, 0, 5, -10], [0, 6.6, 14, 0, 6, 30], [6, 11.6, 32, 6, 10, 15], [-6, 11.6, 22, -8, 15, 17]];
  const oldShadow = renderer.shadowMap.autoUpdate;
  for (const v of views) {
    camera.position.set(v[0], v[1], v[2]); camera.lookAt(v[3], v[4], v[5]);
    updateLightPool(camera.position);
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
    await yieldUI();
  }
  // 4) 夜晚也预热一遍：切夜景会换环境贴图、开夜灯，很多材质要重新编译，不预热的话第一次睡觉切夜晚会冻住十几秒
  if (!HIGH) { renderer.shadowMap.needsUpdate = true; renderer.render(scene, camera); renderer.shadowMap.autoUpdate = oldShadow; return; } // 手机：不预热夜景（多一套着色器和夜灯会吃内存），第一次切夜晚会稍卡
  setLoading(0.98, '预热夜景…');
  setNight(true);
  await yieldUI();
  try { if (renderer.compileAsync) await renderer.compileAsync(scene, camera); else renderer.compile(scene, camera); } catch (e) { renderer.compile(scene, camera); }
  for (const v of [views[0], views[3], views[5], views[7]]) {
    camera.position.set(v[0], v[1], v[2]); camera.lookAt(v[3], v[4], v[5]);
    updateLightPool(camera.position);
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
    await yieldUI();
  }
  setNight(false);
  renderer.shadowMap.needsUpdate = true;
  renderer.render(scene, camera);
  renderer.shadowMap.autoUpdate = oldShadow;
}

function start(at) {
  $('start').classList.add('hidden');
  $('loc').classList.remove('hidden'); $('checklist').classList.remove('hidden');
  initAudio();
  const s = SPAWNS[typeof at === 'string' ? at : 'pool'] || SPAWNS.pool;
  actions.teleport(new V3(s[0], s[1], s[2]), s[3] + Math.PI);
  cam.yaw = s[3];
  setMode('walk');
  touchVisible(true); rebuildTouchButtons();
  if (IS_TOUCH) $('checklist').classList.add('folded');
  if (typeof at !== 'string') toast(IS_TOUCH ? '欢迎登上海风号！左下角摇杆走路，右边滑动转视角' : '欢迎登上海风号！WASD 走路，按 E 和周围的东西互动', 3.5);
  if (!IS_TOUCH && typeof at !== 'string') { try { const r = renderer.domElement.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* ignore */ } }
}

// 开场环绕镜头
modes.intro = {
  update(dt, t) {
    const a = t * 0.05;
    camera.position.set(Math.sin(a) * 110, 42, Math.cos(a) * 110 + 5);
    camera.lookAt(0, 6, 5);
  },
};
modes.loading = modes.intro;

const clock = new THREE.Clock();
let time = 0;
// ---------- 手机自适应分辨率：流畅就调清楚，卡了就调低（只在低画质下，?dpr=2 可固定） ----------
const DPR_MAX = Math.min(window.devicePixelRatio || 1, 2), DPR_MIN = Math.min(1, DPR_MAX); // 开了 MSAA，1 倍也不会很毛
const DPR_FIX = +URLP.get('dpr') || 0;
const dyn = { t: 0, n: 0, cool: 2, pr: renderer.getPixelRatio() };
if (!HIGH && DPR_FIX) { dyn.pr = Math.min(DPR_FIX, window.devicePixelRatio || 1); renderer.setPixelRatio(dyn.pr); }
function adaptRes(rdt) {
  if (HIGH || DPR_FIX || document.hidden) return;
  const md = getMode(); if (md === 'loading' || md === 'intro') return;
  if (rdt > 0.25) { dyn.t = 0; dyn.n = 0; return; } // 卡顿尖峰（切区域、加载）不算
  dyn.t += rdt; dyn.n++;
  if (dyn.t < 1.5) return;
  const fps = dyn.n / dyn.t; dyn.t = 0; dyn.n = 0;
  if (dyn.cool > 0) { dyn.cool--; return; }
  if (dyn.noDrop > 0) dyn.noDrop--;
  let pr = dyn.pr;
  if (dyn.probe) {
    // 上次降了分辨率：帧率没明显变好，说明瓶颈不在像素（CPU、顶点、阴影或系统锁了帧率），降了白降 → 调回去，20 秒内不再降
    if (fps < dyn.probe.fps * 1.12) { pr = dyn.probe.pr; dyn.noDrop = 13; }
    dyn.probe = null;
  } else if (fps < 42 && pr > DPR_MIN && !(dyn.noDrop > 0)) {
    dyn.probe = { pr, fps }; pr = Math.max(DPR_MIN, +(pr - 0.25).toFixed(2));
  } else if (fps > 56 && pr < DPR_MAX) pr = Math.min(DPR_MAX, +(pr + 0.125).toFixed(3));
  if (pr !== dyn.pr) { dyn.pr = pr; renderer.setPixelRatio(pr); dyn.cool = 1; }
}
function frame(dt, render = true) {
  time += dt;
  const m = modes[getMode()];
  if (m && m.update) m.update(dt, time);
  for (const u of world.updaters) u(dt, time);
  if (render) {
    cullAreas();
    updateLightPool(camera.position);
    updateShadow();
    renderer.render(scene, camera);
    perfTick(dt);
  }
}
let lastRAF = performance.now();
function loop() {
  requestAnimationFrame(loop);
  lastRAF = performance.now();
  const rdt = clock.getDelta();
  adaptRes(rdt);
  frame(Math.min(rdt, 0.1));
}
loop();

// 后台标签页里 requestAnimationFrame 会暂停：这时改用 MessageChannel 以约 30fps 继续推进（自动测试用）
const mc = new MessageChannel();
let spinning = false, lastTick = 0;
mc.port1.onmessage = () => {
  const now = performance.now();
  if (!document.hidden || now - lastRAF < 300) { spinning = false; return; } // 前台或已恢复：交还给 rAF
  if (now - lastTick >= 33) { const dt = Math.min((now - lastTick) / 1000, 0.1); lastTick = now; clock.getDelta(); frame(dt); }
  setTimeout(() => mc.port2.postMessage(0), 0); // 让出主线程，别饿死加载回调
};
setInterval(() => {
  if (!spinning && document.hidden && performance.now() - lastRAF > 300) { spinning = true; lastTick = performance.now(); mc.port2.postMessage(0); }
}, 250);
/** 手动快进 sec 秒（每步 1/30 秒），最后渲染一帧——测试脚本用 */
function step(sec = 1, fps = 30) {
  const n = Math.max(1, Math.round(sec * fps));
  for (let i = 0; i < n; i++) frame(1 / fps, i === n - 1);
  clock.getDelta();
  return n;
}
boot().catch((e) => { console.error(e); setLoading(1, '加载出错：' + e.message); });

// 调试接口
window.__cruise = { THREE, scene, camera, renderer, world, player, cam, actions, setMode, getMode, setNight, areaModules, areaGroups, step, perf, sceneTris, get avatar() { return avatar; }, spawn: (k) => start(k), teleport: (x, y, z) => actions.teleport(new V3(x, y, z)) };

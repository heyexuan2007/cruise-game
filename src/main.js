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
import { BATCH_ON, batchStatic, updateBatches, batchInfo, occlusionCull, setFarDetail } from './batch.js';
import { areaLOD, runLodJobs, lodPending, lodStats } from './lod.js';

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

// ---------- 渲染列表排序不分配内存 ----------
// three 每帧用 Array.prototype.sort 给不透明/透明列表排序，V8 每次都会新建一个工作数组（实测每帧十几到二十几 KB 垃圾，
// 攒多了就是一次 GC 停顿 = 帧时间尖峰）。换成同一个比较函数的归并排序（稳定、复用缓冲区）。
// 比较函数和 three r160 的 painterSortStable / reversePainterSortStable 一字不差，而且最后按 id 比，是全序 → 排出来的顺序和原来完全一样（桌面画面不变）。
function painterSort(a, b) {
  if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
  if (a.material.id !== b.material.id) return a.material.id - b.material.id;
  if (a.z !== b.z) return a.z - b.z;
  return a.id - b.id;
}
function reversePainterSort(a, b) {
  if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
  if (a.z !== b.z) return b.z - a.z;
  return a.id - b.id;
}
const _sortTmp = [];
function sortInPlace(a, cmp) {
  const n = a.length, RUN = 12;
  for (let lo = 0; lo < n; lo += RUN) {
    const hi = Math.min(lo + RUN, n);
    for (let i = lo + 1; i < hi; i++) { const x = a[i]; let j = i - 1; while (j >= lo && cmp(a[j], x) > 0) { a[j + 1] = a[j]; j--; } a[j + 1] = x; }
  }
  if (n <= RUN) return;
  while (_sortTmp.length < n) _sortTmp.push(null);
  let src = a, dst = _sortTmp;
  for (let w = RUN; w < n; w *= 2) {
    for (let lo = 0; lo < n; lo += 2 * w) {
      const mid = Math.min(lo + w, n), hi = Math.min(lo + 2 * w, n);
      let i = lo, j = mid, k = lo;
      while (i < mid && j < hi) dst[k++] = cmp(src[j], src[i]) < 0 ? src[j++] : src[i++];
      while (i < mid) dst[k++] = src[i++];
      while (j < hi) dst[k++] = src[j++];
    }
    const t = src; src = dst; dst = t;
  }
  if (src !== a) for (let i = 0; i < n; i++) a[i] = src[i];
  for (let i = 0; i < n; i++) _sortTmp[i] = null;   // 不留着渲染项的引用
}
if (URLP.get('nsort') !== '0') {
  const rl = renderer.renderLists, rlGet = rl.get.bind(rl);
  rl.get = function (s, level) {
    const l = rlGet(s, level);
    if (!l.__ns) {
      l.__ns = true;
      l.sort = (co, ct) => {
        if (l.opaque.length > 1) sortInPlace(l.opaque, co || painterSort);
        if (l.transmissive.length > 1) sortInPlace(l.transmissive, ct || reversePainterSort);
        if (l.transparent.length > 1) sortInPlace(l.transparent, ct || reversePainterSort);
      };
    }
    return l;
  };
}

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
// 手机再严一点：1 层的房间只画镜头所在的房间和隔一道门的相邻房间（再往后要穿过两道门、几十米远，只露出门洞里一小块）
const D1_ROOM = { bar: 1, snooker: 2, cabins: 3 };

function d1Zone(p) {
  if (p.y > CEIL + 0.2 || Math.abs(p.x) > 14.2 || inPoolBasin(p)) return -1;
  return p.z < -44 ? 0 : p.z < -24.5 ? 1 : p.z < 6 ? 2 : p.z < 40 ? 3 : 4;
}
// ---------- 手机：遮挡剔除（batch.js occlusionCull，只看包围球，保守） ----------
//  ① 1 层的房间之间只有 x=-2..2、高 2.7m 的门洞：隔壁（最多隔两道门）的房间只画透过门洞看得到的东西，门洞不在画面里就整间不画
//  ② 楼板边挡视线：站在 1 层船尾 / 船头露天平台上，2 层楼板挡住了 2、3 层甲板上的大部分东西；站在 2 层泳池甲板上，3 层楼板挡住了 3 层上的矮东西；
//     餐厅里看不到天花板上面（3 层）；3 层甲板上看不到脚下的餐厅
const DOOR_Z = [-44, -24.5, 6, 40];      // 第 i 道门在 zone i 和 i+1 之间（layout.js DOORS）
const DX = 2.12, DY0 = -0.05, DY1 = 2.82; // 门洞（留 12cm 余量）
const _fr = new THREE.Frustum(), _pm = new THREE.Matrix4(), _pbox = new THREE.Box3();
const _q = [new V3(), new V3(), new V3(), new V3()], _pctr = new V3(), _ea = new V3(), _eb = new V3(), _eh = new V3();
const OCC = {};
for (const a of ALL_AREAS) OCC[a] = { g: Array.from({ length: 8 }, () => new THREE.Plane()), p: Array.from({ length: 8 }, () => new THREE.Plane()), nG: 0, nP: 0 };
let frOK = false;
function camFrustum() {
  if (!frOK) { camera.updateMatrixWorld(); _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); _fr.setFromProjectionMatrix(_pm); frOK = true; }
  return _fr;
}
const gate = (o, nx, ny, nz, c) => { const pl = o.g[o.nG++]; pl.normal.set(nx, ny, nz); pl.constant = c; };
/** 门 i 在画面里？顺便把镜头→门洞四边的平面写进 o.p */
function doorPlanes(o, i, p) {
  const dz = DOOR_Z[i];
  _pbox.min.set(-DX, DY0, dz - 0.2); _pbox.max.set(DX, DY1, dz + 0.2);
  if (!camFrustum().intersectsBox(_pbox)) return false;
  _q[0].set(-DX, DY0, dz); _q[1].set(DX, DY0, dz); _q[2].set(DX, DY1, dz); _q[3].set(-DX, DY1, dz);
  _pctr.set(0, (DY0 + DY1) / 2, dz);
  for (let k = 0; k < 4; k++) {
    const pl = o.p[o.nP++].setFromCoplanarPoints(p, _q[k], _q[(k + 1) & 3]);
    if (pl.distanceToPoint(_pctr) < 0) pl.negate();
  }
  return true;
}
/** 1 层房间 room，镜头在 zone：返回 false = 整间不画；true = 画（o.nG/o.nP 填好，nG=0 表示不剔） */
function roomOcc(o, zone, room, p) {
  const d = Math.abs(zone - room), sign = room > zone ? 1 : -1;
  if (d > 2) return false;
  const near = sign > 0 ? zone : zone - 1, far = sign > 0 ? room - 1 : room;   // 门的序号
  const nearZ = DOOR_Z[near];
  if ((p.z - nearZ) * sign > -0.4) { if (d === 1) return true; }               // 镜头就在门口：这间不剔
  else if (!doorPlanes(o, near, p)) return false;
  if (d === 2 && !doorPlanes(o, far, p)) return false;
  if (!o.nP) return true;
  const fz = DOOR_Z[far];
  if (sign > 0) gate(o, 0, 0, -1, fz); else gate(o, 0, 0, 1, -fz);              // 整个在（远的那道）门后面
  return true;
}
/** 楼板边 (y=ye, z=ze) 挡视线：toPos=true 表示被挡的东西在 z > ze 一侧 */
function edgeOcc(o, p, ye, ze, toPos, yMin, hw = 13.9) {
  if (Math.abs(p.y - ye) < 0.02 && Math.abs(p.z - ze) < 0.02) return;
  _ea.set(-1, ye, ze); _eb.set(1, ye, ze); _eh.set(0, ye + 50, ze);
  const pl = o.g[o.nG++].setFromCoplanarPoints(p, _ea, _eb);
  if (pl.distanceToPoint(_eh) < 0) pl.negate();                                 // 视线以上是看得见的一侧
  if (toPos) gate(o, 0, 0, -1, ze); else gate(o, 0, 0, 1, -ze);
  // 左右：视线穿过挡板所在平面 z=ze 时要落在 |x|<hw 以内 —— 用“镜头 + 挡板左/右竖边”两个平面（朝外为正）
  for (const sx of [-1, 1]) {
    _ea.set(sx * hw, ye, ze); _eb.set(sx * hw, ye - 1, ze); _eh.set(0, ye, ze);
    const sp = o.g[o.nG++].setFromCoplanarPoints(p, _ea, _eb);
    if (sp.distanceToPoint(_eh) > 0) sp.negate();
  }
  gate(o, 0, -1, 0, yMin);                                                      // 整个在下面那层的天花以上
}
const UPPER = { pooldeck: 1, sportsdeck: 1, restaurant: 1 };
// 手机：位置矩阵按需更新（见 freezeStatic）。?mw=0 关闭（对比用）
const MW_SKIP = !HIGH && URLP.get('mw') !== '0';
let mwReady = false;
let sdLOD = null;
function cullAreas() {
  const p = camera.position;
  const zone = HIGH ? -1 : d1Zone(p);
  frOK = false;
  if (!HIGH) setFarDetail(outsideHull(p) && Math.hypot(p.x, p.y - 5, p.z - 5) > 75);
  const inHull = Math.abs(p.x) < 13.5;
  for (const a in areaGroups) {
    const f = CULL[a];
    let v = f ? f(p) : true;
    const o = OCC[a]; o.nG = 0; o.nP = 0;
    if (!HIGH && v) {
      if (zone >= 0 && D1_ROOM[a] !== undefined && zone !== D1_ROOM[a]) v = roomOcc(o, zone, D1_ROOM[a], p);
      else if (UPPER[a] && inHull) {
        if (zone === 0) edgeOcc(o, p, 5, -44, true, 4.6);                       // 船尾平台：2 层楼板边
        else if (zone === 4) edgeOcc(o, p, 10, 40, false, 4.6, 13.5);           // 船头平台：餐厅前脸（ship.js buildSuperstructure，y 4.6–10 实心，z 40 起）
        else if (a === 'sportsdeck' && p.y > 4.6 && p.y < 9.9 && p.z < 9.9) edgeOcc(o, p, 9.95, 10, true, 9.6);   // 2 层泳池甲板看 3 层
        else if (a === 'sportsdeck' && insideRestaurant(p) && p.z > 10.5) { gate(o, 0, -1, 0, 9.7); gate(o, 0, 0, -1, 10.3); gate(o, 1, 0, 0, -13.6); gate(o, -1, 0, 0, -13.6); }
        else if (a === 'restaurant' && p.y > 10.05 && p.z > 10.3) {   // 3 层楼板 + 船头那头的 2 层前脸（实心到 y=10）挡住
          gate(o, 0, 1, 0, -9.55); gate(o, 0, 0, -1, 10.25); gate(o, 1, 0, 0, -13.6); gate(o, -1, 0, 0, -13.6); }
      }
    }
    const g = areaGroups[a];
    g.visible = v;
    if (MW_SKIP && mwReady) {
      // 手机：藏起来的区域整组不算位置矩阵（酒吧/球房/客房加起来近 2000 个节点、几百根骨头）；重新显示的这一帧整组补算一次
      if (!v) g.matrixWorldAutoUpdate = false;
      else if (!g.matrixWorldAutoUpdate) { g.matrixWorldAutoUpdate = true; g.updateMatrixWorld(true); }
    }
    if (!HIGH && v) occlusionCull(g, o.g, o.nG, o.p, o.nP);
  }
  // 运动甲板简化版：只在人站在 2 层（脚 < 5.4m，一上楼梯就切回原样）、镜头明显在 3 层甲板面以下（< 8.8m，回差 0.3m）、
  // 不在滑梯 / 投篮模式时用。走楼梯上去、滑梯滑下来时镜头离 3 层很近，一律用原样
  if (sdLOD && mwReady) {
    sdLOD.check();
    const md = getMode(), fy = player.pos ? player.pos.y : 0;
    sdLOD.set(areaGroups.sportsdeck.visible && md !== 'slide' && md !== 'hoop' && fy < 5.4 && p.y < (sdLOD.on ? 9.1 : 8.8));
  }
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
  const preShip = new Set(scene.children);
  buildShip();
  const shipObjs = scene.children.filter((c) => !preShip.has(c) && !c.isLight);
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
  if (!HIGH) singlePassTransparent();
  // 手机：静态网格合批（必须在预热之前：原网格不再上传显卡）
  if (BATCH_ON) {
    setLoading(0.955, '合并静态模型…');
    await new Promise((r) => setTimeout(r, 0));
    try {
      perf.batch = batchStatic([...Object.entries(areaGroups).map(([name, g]) => ({ name, container: g, objects: [g] })), { name: 'ship', container: scene, objects: shipObjs }]);
    } catch (e) { console.error('合批出错', e); }
    // 手机：从 2 层（泳池甲板）抬头看 3 层运动甲板时用的简化版（30 次左右绘制 → 2 次）
    if (areaGroups.sportsdeck && URLP.get('slod') !== '0') {
      try { const t0 = performance.now(); sdLOD = areaLOD(areaGroups.sportsdeck, { name: 'sportsdeck-lod', shadowCam: sun.shadow.camera }); perf.sdLOD = sdLOD && { srcs: sdLOD.srcs, collectMs: Math.round(performance.now() - t0) }; } catch (e) { console.warn('运动甲板简化版失败', e); sdLOD = null; }
    }
  }
  { const t0 = performance.now(); await prewarm(); perf.prewarmMs = Math.round(performance.now() - t0); }
  // 预热用的简化版材质小网格：编译完就拿掉
  { const warm = []; scene.traverse((o) => { if (o.userData.lodWarm) warm.push(o); }); for (const o of warm) { o.removeFromParent(); o.geometry.dispose(); } }
  perf.lodStats = lodStats;
  if (MW_SKIP) freezeStatic();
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

// ---------- 手机：双面透明材质只画一遍 ----------
// three 对“透明 + 双面”的材质每帧要画两遍（先背面后正面），而且每一遍都把 material.needsUpdate 置一次，
// 渲染器每帧都要重新核对一遍着色器参数（很费 CPU，还产生不少垃圾）。手机上这些都是薄玻璃、流苏、纱帘，画一遍看不出区别。
function singlePassTransparent() {
  let n = 0;
  scene.traverse((o) => {
    if (!o.material) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass) { m.forceSinglePass = true; n++; }
    }
  });
  perf.singlePass = n;
}

// ---------- 阴影投射者精简 ----------
// 杯子、瓶子、餐具、小摆件的影子在 2cm 一个像素的阴影图上几乎看不出来，却每个都要多画一次。
// 包围球半径 < 0.3m 的小物件（非骨骼角色）不再投影，接收阴影不变。
function pruneShadowCasters() {
  let n = 0;
  // 手机：角色的眼睛、眉毛、头发这些小骨骼部件也不投影（影子里根本分辨不出来，每个却要多画一次）
  if (!HIGH) scene.traverse((o) => {
    if (!o.isSkinnedMesh || !o.castShadow) return;
    const geo = o.geometry; if (!geo.boundingSphere) geo.computeBoundingSphere();
    if (geo.boundingSphere.radius < 0.2) { o.castShadow = false; n++; }
  });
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

// ---------- 手机：位置矩阵按需更新 ----------
// three 每帧 scene.updateMatrixWorld()：根节点开着 matrixAutoUpdate，会强制整棵树（3000 多个节点，含看不见的区域和上千根骨头）全部重算。
// 场景根和各区域组都在原点、从来不动：关掉它们的自动更新，子节点就只在自己动了（matrixAutoUpdate 的节点每帧照算）时才重算；
// 藏起来的区域整组跳过（cullAreas 里）。先整树算一遍，保证 matrixAutoUpdate=false 的物体（合并网格等）矩阵是对的。
function freezeStatic() {
  scene.updateMatrixWorld(true);
  scene.matrixAutoUpdate = false;
  for (const g of Object.values(areaGroups)) { g.updateMatrix(); g.matrixAutoUpdate = false; }
  mwReady = true;
  // 骨骼分支下面只有骨头（腿、手指、脸……）：设成不可见，渲染器投影 / 阴影两遍都不用逐根遍历（骨骼矩阵更新不看 visible）
  const only = new Map();
  const onlyBones = (o) => { let r = only.get(o); if (r === undefined) { r = o.isBone && o.children.every(onlyBones); only.set(o, r); } return r; };
  let hid = 0;
  scene.traverse((o) => { if (o.isBone && o.visible && onlyBones(o) && !(o.parent && o.parent.isBone && onlyBones(o.parent))) { o.visible = false; hid++; } });
  perf.bonesHidden = hid;
  // 角色的骨骼网格原本关着视锥剔除（frustumCulled=false：动作幅度大时包围球不准），背后、远处看不见的人也每帧都画、都蒙皮。
  // 手机：包围球 = 以角色根节点上方 0.9m 为心、半径 1.7m 的球（站、坐、躺、伸手都在里面），换算到网格自己的坐标里，打开视锥剔除
  let fc = 0;
  const _w = new V3(), _m = new THREE.Matrix4(), _s = new V3();
  scene.traverse((o) => {
    if (!o.isSkinnedMesh || o.frustumCulled) return;
    let r = o.parent; while (r && !r.userData.avatarRoot) r = r.parent;
    if (!r) return;
    r.updateMatrixWorld(true);
    r.getWorldPosition(_w); r.getWorldScale(_s); _w.y += 0.9 * _s.y;
    _m.copy(o.matrixWorld).invert(); _w.applyMatrix4(_m);
    o.getWorldScale(_s);
    o.boundingSphere = new THREE.Sphere(_w.clone(), 1.7 / Math.max(1e-6, Math.min(_s.x, _s.y, _s.z)));   // 世界里至少 1.7m
    o.frustumCulled = true; fc++;
  });
  perf.skinCulled = fc;
}

// ---------- 预热：避免游戏中第一次看到某处时才编译着色器 / 上传贴图而卡顿 ----------
const TEX_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'clearcoatNormalMap', 'transmissionMap'];
async function prewarm() {
  setLoading(0.96, '预热画面…');
  const yieldUI = () => new Promise((r) => setTimeout(r, 0));
  for (const g of Object.values(areaGroups)) g.visible = true;
  if (!HIGH) camera.layers.enable(26);   // 简化版（图层 26）也一起画，着色器按真实灯光编译好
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
  if (!HIGH) { renderer.shadowMap.needsUpdate = true; renderer.render(scene, camera); renderer.shadowMap.autoUpdate = oldShadow; camera.layers.disable(26); return; } // 手机：不预热夜景（多一套着色器和夜灯会吃内存），第一次切夜晚会稍卡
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
  world.tick = (world.tick | 0) + 1;   // 帧计数：各区域把“隔帧更新”错开到不同帧
  const m = modes[getMode()];
  if (m && m.update) m.update(dt, time);
  for (const u of world.updaters) u(dt, time);
  // 手机：远景简化版在后台分帧制作。加载中不做；标题界面每帧 8ms；进游戏后每帧 1.5ms（几十帧做完）
  if (!HIGH && lodPending()) { const md = getMode(); if (md !== 'loading') runLodJobs(md === 'intro' ? 8 : 1.5); }
  if (render) {
    cullAreas();
    updateBatches();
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
window.__cruise = { THREE, scene, camera, renderer, world, player, cam, actions, setMode, getMode, setNight, areaModules, areaGroups, step, perf, sceneTris, batchInfo, lodPending, get avatar() { return avatar; }, spawn: (k) => start(k), teleport: (x, y, z) => actions.teleport(new V3(x, y, z)) };

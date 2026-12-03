// 细分性能剖析（开发用，不被游戏引用）：在页面里 const P = await import('/tools/prof.js')
//   await P.setup()              冻结主循环、挂上各段计时（矩阵更新 / 投影剔除 / 排序 / 阴影 / 主画面 / 各 updater / 动画 / 骨骼）
//   await P.view([x,y,z,lx,ly,lz], n)   某机位 n 帧：各段平均 ms + 计数
//   P.nodes()                    场景图节点统计（矩阵更新会走的、投影会走的、被合批藏起来的原网格…）
//   P.glCount(frames)            每帧 WebGL 调用次数（useProgram / uniform / bindTexture / draw）
//   await P.walkLoop(sec)        行走模式绕泳池一圈（摇杆推着走）
const C = () => window.__cruise;
const T = {};       // 本帧各段累计 ms
const N = {};       // 本帧计数
const add = (k, v) => { T[k] = (T[k] || 0) + v; };
const inc = (k, v = 1) => { N[k] = (N[k] || 0) + v; };
let ready = false, depth = 0, upd = [];
const now = () => performance.now();

async function labelUpdaters(list) {
  const files = ['core.js', 'env.js', 'input.js', 'player.js', 'ship.js', 'ui.js', 'avatar.js', 'batch.js', 'main.js', 'audio.js',
    'areas/bar.js', 'areas/cabins.js', 'areas/pooldeck.js', 'areas/restaurant.js', 'areas/snooker.js', 'areas/sportsdeck.js'];
  const src = {};
  for (const f of files) src[f] = await (await fetch('/src/' + f)).text();
  return list.map((fn) => {
    const s = fn.toString(); const key = s.slice(0, Math.min(s.length, 120));
    for (const f of files) { const i = src[f].indexOf(key); if (i >= 0) return f + ':' + (src[f].slice(0, i).split('\n').length); }
    return '?:' + s.slice(0, 40).replace(/\s+/g, ' ');
  });
}

export async function setup() {
  if (ready) return 'already';
  const c = C(); const { renderer, scene, world, THREE } = c;
  window.requestAnimationFrame = () => 0;
  try { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); } catch (e) { /* */ }
  // ---- 渲染器内部分段 ----
  const rr = renderer.render.bind(renderer);
  renderer.render = function (s, cm) { depth++; const t = now(); try { rr(s, cm); } finally { depth--; add(depth ? 'render.nested' : 'render', now() - t); } };
  const umw = scene.updateMatrixWorld.bind(scene);
  scene.updateMatrixWorld = function (f) { const t = now(); umw(f); add('r.updateMatrixWorld', now() - t); };
  const obr = scene.onBeforeRender;
  scene.onBeforeRender = function (...a) { const t = now(); const r = obr.apply(this, a); add('r.scene.onBeforeRender', now() - t); return r; };
  const sm = renderer.shadowMap, sr = sm.render;
  sm.render = function (...a) { const t = now(); const c0 = renderer.info.render.calls, t0 = renderer.info.render.triangles; sr.apply(this, a); add('r.shadowPass', now() - t); inc('shadowCalls', renderer.info.render.calls - c0); inc('shadowTris', renderer.info.render.triangles - t0); };
  const rl = renderer.renderLists, rlGet = rl.get;
  rl.get = function (s, level) {
    const l = rlGet.call(this, s, level);
    if (!l.__prof) {
      l.__prof = true;
      const i0 = l.init, f0 = l.finish, s0 = l.sort;
      l.init = function () { l.__t = now(); return i0.apply(this, arguments); };
      l.finish = function () { add('r.projectObject', now() - l.__t); const r = f0.apply(this, arguments); return r; };
      l.sort = function () { const t = now(); const r = s0.apply(this, arguments); add('r.sort', now() - t); inc('opaque', l.opaque.length); inc('transparent', l.transparent.length); inc('transmissive', l.transmissive.length); return r; };
    }
    return l;
  };
  // 骨骼、动画、视锥
  const sku = THREE.Skeleton.prototype.update;
  THREE.Skeleton.prototype.update = function () { const t = now(); sku.call(this); add('skeleton.update', now() - t); inc('skeletons'); inc('bones', this.bones.length); };
  const amu = THREE.AnimationMixer.prototype.update;
  THREE.AnimationMixer.prototype.update = function (dt) { const t = now(); const r = amu.call(this, dt); add('mixer.update', now() - t); inc('mixers'); return r; };
  const fio = THREE.Frustum.prototype.intersectsObject;
  THREE.Frustum.prototype.intersectsObject = function (o) { inc('frustumTests'); return fio.call(this, o); };
  // ---- 每个 updater ----
  const labels = await labelUpdaters(world.updaters);
  upd = world.updaters.map((fn, i) => ({ fn, label: labels[i] }));
  for (let i = 0; i < world.updaters.length; i++) {
    const { fn, label } = upd[i];
    world.updaters[i] = function (dt, tt) { const t = now(); fn(dt, tt); add('u:' + label, now() - t); };
  }
  // 模式（玩家行走 / 镜头）
  const { modes } = await import('/src/core.js');
  for (const k of Object.keys(modes)) {
    const m = modes[k]; if (!m || !m.update || m.__prof) continue;
    const f = m.update; m.update = function (...a) { const t = now(); const r = f.apply(this, a); add('mode.' + k, now() - t); return r; }; m.__prof = true;
  }
  // 泳池 NPC 各自动画
  const pool = c.areaModules.pooldeck;
  if (pool && pool.poolTest) for (const [i, n] of pool.poolTest.npcs.entries()) {
    const u = n.a.update; n.a.update = function (...a) { const t = now(); const r = u.apply(this, a); add('poolNpc.update#' + i, now() - t); return r; };
    if (n.tick) { const tk = n.tick; n.tick = function (...a) { const t = now(); const r = tk.apply(this, a); add('poolNpc.tick#' + i, now() - t); return r; }; }
  }
  ready = true;
  return { updaters: labels };
}

const med = (a) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
const yieldUI = () => new Promise((r) => setTimeout(r, 0));
function frameSample() {
  for (const k in T) delete T[k]; for (const k in N) delete N[k];
  const { step, renderer } = C();
  const t = now(); step(1 / 30, 30); const ft = now() - t;
  const i = renderer.info.render;
  return { ft, T: { ...T }, N: { ...N }, calls: i.calls, tris: i.triangles };
}
function aggregate(list) {
  const out = { frameMed: +med(list.map((s) => s.ft)).toFixed(2), frameMin: +Math.min(...list.map((s) => s.ft)).toFixed(2) };
  const keys = new Set(); list.forEach((s) => Object.keys(s.T).forEach((k) => keys.add(k)));
  const seg = {};
  for (const k of keys) { const v = list.map((s) => s.T[k] || 0); seg[k] = +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(3); }
  // 主画面绘制 = render - 各子段
  const rm = seg.render || 0;
  seg['r.mainDraw+lights(rest)'] = +(rm - (seg['r.updateMatrixWorld'] || 0) - (seg['r.projectObject'] || 0) - (seg['r.sort'] || 0) - (seg['r.shadowPass'] || 0) - (seg['r.scene.onBeforeRender'] || 0)).toFixed(3);
  const updSum = Object.entries(seg).filter(([k]) => k.startsWith('u:')).reduce((a, [, v]) => a + v, 0);
  const modeSum = Object.entries(seg).filter(([k]) => k.startsWith('mode.')).reduce((a, [, v]) => a + v, 0);
  const meanF = list.reduce((a, s) => a + s.ft, 0) / list.length;
  seg['(updaters total)'] = +updSum.toFixed(3);
  seg['(cull+batches+lightPool+shadowSetup = rest)'] = +(meanF - rm - updSum - modeSum).toFixed(3);
  seg['(frame mean)'] = +meanF.toFixed(3);
  const cnt = {}; const nk = new Set(); list.forEach((s) => Object.keys(s.N).forEach((k) => nk.add(k)));
  for (const k of nk) cnt[k] = med(list.map((s) => s.N[k] || 0));
  cnt.calls = med(list.map((s) => s.calls)); cnt.tris = med(list.map((s) => s.tris));
  const sorted = Object.fromEntries(Object.entries(seg).sort((a, b) => b[1] - a[1]));
  return { ...out, seg: sorted, cnt };
}
let modesRef = null;
async function benchMode(v) {
  if (!modesRef) modesRef = (await import('/src/core.js')).modes;
  const c = C(); let cur = v;
  modesRef.bench = { update() { c.camera.position.set(cur[0], cur[1], cur[2]); c.camera.lookAt(cur[3], cur[4], cur[5]); } };
  return (nv) => { cur = nv; };
}
export async function view(v, n = 60, warm = 10) {
  const c = C();
  await benchMode(v);
  c.teleport(v[0], Math.max(0, Math.floor(v[1] / 5) * 5), v[2]);
  c.setMode('bench');
  for (let i = 0; i < warm; i++) frameSample();
  await yieldUI();
  const list = [];
  for (let i = 0; i < n; i++) { list.push(frameSample()); if (i % 10 === 9) await yieldUI(); }
  return { view: v.join(','), ...aggregate(list), nodes: nodes(true) };
}
/** 行走模式：从 at 出发，摇杆推着、镜头慢慢转，跑 frames 帧 */
export async function walkLoop(frames = 240, pts = [[-9, 5, -26, 0], [9, 5, -24, Math.PI], [9, 5, -1, Math.PI], [-9, 5, 0, 0]]) {
  const c = C(); const { input } = await import('/src/input.js');
  const list = [];
  for (const p of pts) {
    c.teleport(p[0], p[1], p[2]); c.setMode('walk'); c.cam.yaw = p[3]; c.cam.pitch = 0.25;
    input.joy.active = true; input.joy.x = 0.25; input.joy.y = 1;
    for (let i = 0; i < 10; i++) frameSample();
    for (let i = 0; i < frames / pts.length; i++) { c.cam.yaw += 0.01; list.push(frameSample()); if (i % 10 === 9) await yieldUI(); }
  }
  input.joy.active = false; input.joy.x = 0; input.joy.y = 0;
  return aggregate(list);
}
/** 场景图统计：all=整棵树；umw=矩阵更新会访问的；proj=投影会访问的（祖先都可见）；以及各种分类 */
export function nodes(short = false) {
  const { scene } = C();
  const HIDE = 1 << 30;
  const s = { all: 0, umw: 0, autoUpd: 0, proj: 0, projHiddenLayer: 0, projMesh: 0, projMeshDrawable: 0, projSkinned: 0, projLights: 0, projTransp: 0, projBones: 0, projGroupsEmpty: 0 };
  const byArea = {};
  const area = (o) => { for (let p = o; p; p = p.parent) if (p.name && p.name.startsWith('area:')) return p.name.slice(5); return 'ship/root'; };
  (function walk(o, umwOn, projOn, ar) {
    s.all++;
    const a = o.name && o.name.startsWith('area:') ? o.name.slice(5) : ar;
    const B = byArea[a] || (byArea[a] = { all: 0, proj: 0, hiddenOrig: 0, autoUpd: 0 }); B.all++;
    if (umwOn) { s.umw++; if (o.matrixAutoUpdate) { s.autoUpd++; B.autoUpd++; } }
    const pv = projOn && o.visible;
    if (projOn) {
      s.proj++; B.proj++;
      if (o.layers.mask & HIDE && !(o.layers.mask & 1)) { s.projHiddenLayer++; B.hiddenOrig++; }
      if (o.isMesh || o.isLine || o.isPoints || o.isSprite) { s.projMesh++; if (o.visible && (o.layers.mask & 1)) s.projMeshDrawable++; }
      if (o.isSkinnedMesh && o.visible) s.projSkinned++;
      if (o.isLight && o.visible) s.projLights++;
      if (o.isBone) s.projBones++;
      if (o.material && !Array.isArray(o.material) && o.material.transparent && o.visible) s.projTransp++;
    }
    for (const ch of o.children) walk(ch, umwOn && ch.matrixWorldAutoUpdate !== false, pv, a);
  })(scene, true, true, 'ship/root');
  if (short) return s;
  // 灯
  const lights = []; scene.traverse((o) => { if (o.isLight && !(o.layers.mask & (1 << 31))) lights.push(`${o.type} vis=${o.visible} I=${o.intensity.toFixed ? o.intensity.toFixed(2) : o.intensity} shadow=${o.castShadow}`); });
  return { ...s, byArea, lights };
}
/** 每帧 WebGL 调用计数（会拖慢，只用来数数） */
export function glCount(frames = 10) {
  const { renderer, step } = C(); const gl = renderer.getContext();
  const cnt = {}; const orig = {};
  const names = ['useProgram', 'bindVertexArray', 'bindTexture', 'activeTexture', 'bindBuffer', 'bufferSubData', 'bufferData', 'drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced',
    'uniform1f', 'uniform1i', 'uniform2fv', 'uniform3fv', 'uniform4fv', 'uniform1fv', 'uniformMatrix3fv', 'uniformMatrix4fv', 'uniform3f', 'uniform4f', 'uniform2f', 'uniform1iv', 'enable', 'disable', 'depthMask', 'blendFuncSeparate', 'cullFace', 'frontFace', 'texImage2D', 'texSubImage2D', 'bindFramebuffer', 'clear', 'viewport', 'colorMask', 'polygonOffset', 'depthFunc', 'blendEquationSeparate', 'uniformBlockBinding', 'bindBufferBase'];
  for (const n of names) { if (!gl[n]) continue; orig[n] = gl[n]; gl[n] = function (...a) { cnt[n] = (cnt[n] || 0) + 1; return orig[n].apply(gl, a); }; }
  try { for (let i = 0; i < frames; i++) step(1 / 30, 30); } finally { for (const n in orig) gl[n] = orig[n]; }
  const out = {}; let tot = 0, uni = 0;
  for (const [k, v] of Object.entries(cnt)) { out[k] = Math.round(v / frames); tot += v; if (k.startsWith('uniform')) uni += v; }
  out.TOTAL = Math.round(tot / frames); out.UNIFORMS = Math.round(uni / frames);
  return out;
}
/** 程序 / 材质统计：当前帧主画面用到多少种着色器程序 */
export function programs() {
  const { renderer, scene } = C();
  const l = renderer.renderLists.get(scene, 0);
  const items = [...l.opaque, ...l.transmissive, ...l.transparent];
  const progs = new Set(), mats = new Set(), types = {};
  let sw = 0, last = null;
  for (const it of items) {
    const m = it.material; mats.add(m);
    const p = renderer.properties.get(m).currentProgram; if (p) progs.add(p);
    if (p !== last) sw++; last = p;
    types[m.type] = (types[m.type] || 0) + 1;
  }
  return { items: items.length, programs: progs.size, programSwitches: sw, materials: mats.size, types, totalPrograms: renderer.info.programs.length };
}
/** 这一帧每次绘制记下来：主画面 / 阴影各自按 区域:类别 汇总 draw 次数和三角形 */
export function drawLog(top = 25) {
  const { renderer, step } = C();
  const sm = renderer.shadowMap; let inShadow = false;
  const sr = sm.render; sm.render = function (...a) { inShadow = true; try { return sr.apply(this, a); } finally { inShadow = false; } };
  const rbd = renderer.renderBufferDirect; const log = [];
  renderer.renderBufferDirect = function (cam, scn, geo, mat, obj, grp) {
    const idx = geo.index; let n = idx ? idx.count : (geo.attributes.position ? geo.attributes.position.count : 0);
    n = Math.min(n, geo.drawRange.count); if (grp) n = Math.min(n, grp.count);
    let tris = n / 3; if (obj.isInstancedMesh) tris *= obj.count;
    log.push({ sh: inShadow, obj, tris, mat });
    return rbd.apply(this, arguments);
  };
  try { step(1 / 30, 30); } finally { renderer.renderBufferDirect = rbd; sm.render = sr; }
  const area = (o) => { for (let p = o; p; p = p.parent) if (p.name && p.name.startsWith('area:')) return p.name.slice(5); return 'ship'; };
  const kind = (o) => o.userData.batch ? 'BATCH' : o.isSkinnedMesh ? 'skin' : o.isInstancedMesh ? 'inst' : o.isSprite ? 'sprite' : 'mesh';
  const agg = { main: {}, shadow: {} }; const big = { main: [], shadow: [] };
  for (const e of log) {
    const p = e.sh ? 'shadow' : 'main'; const k = area(e.obj) + ':' + kind(e.obj);
    const a = agg[p][k] || (agg[p][k] = { n: 0, tris: 0 }); a.n++; a.tris += e.tris;
    big[p].push(`${k} ${(e.obj.name || e.obj.parent?.name || '').slice(0, 24)} ${e.mat.type.replace('Material', '')} ${(e.mat.name || '').slice(0, 16)} tris=${Math.round(e.tris)}`);
  }
  const fmt = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1].tris - a[1].tris).map(([k, v]) => [k, `${v.n} draws ${Math.round(v.tris / 1000)}k`]));
  const bigSort = (arr) => arr.sort((a, b) => +b.split('tris=')[1] - +a.split('tris=')[1]).slice(0, top);
  return { main: fmt(agg.main), shadow: fmt(agg.shadow), bigMain: bigSort(big.main), bigShadow: bigSort(big.shadow) };
}
/** A/B 实验：同一机位，轮流 关/开 某个改动（apply/revert 都是临时的，不改源码），每轮 n 帧，重复 rounds 次。
 *  返回各段（帧均值、render、矩阵更新、投影、阴影、主画面、updaters）A、B 的中位数和差值 */
export async function ab(v, apply, revert, n = 30, rounds = 5) {
  const c = C(); await benchMode(v);
  if (v) { c.teleport(v[0], Math.max(0, Math.floor(v[1] / 5) * 5), v[2]); c.setMode('bench'); }
  for (let i = 0; i < 10; i++) frameSample();
  const A = [], B = [];
  const run = async (dst) => { const l = []; for (let i = 0; i < n; i++) l.push(frameSample()); dst.push(aggregate(l)); await yieldUI(); };
  for (let r = 0; r < rounds; r++) {
    await run(A);
    apply(); for (let i = 0; i < 3; i++) frameSample();
    await run(B);
    revert(); for (let i = 0; i < 3; i++) frameSample();
  }
  const keys = ['(frame mean)', 'render', 'r.updateMatrixWorld', 'r.projectObject', 'r.shadowPass', 'r.mainDraw+lights(rest)', '(updaters total)', 'mixer.update', 'skeleton.update'];
  const out = {};
  for (const k of keys) { const a = med(A.map((x) => x.seg[k] || 0)), b = med(B.map((x) => x.seg[k] || 0)); out[k] = `${a.toFixed(3)} -> ${b.toFixed(3)} (${(b - a >= 0 ? '+' : '') + (b - a).toFixed(3)})`; }
  out.calls = `${A[0].cnt.calls} -> ${B[0].cnt.calls}`; out.shadowCalls = `${A[0].cnt.shadowCalls} -> ${B[0].cnt.shadowCalls}`;
  out.tris = `${A[0].cnt.tris} -> ${B[0].cnt.tris}`;
  return out;
}

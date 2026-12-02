// 性能测试脚本（开发用，不被游戏引用）：在页面里 const B = await import('/tools/bench.js')
//   B.setup()            冻结主循环、挂钩计数（主画面/阴影各自的 draw call）
//   await B.views()      9 个预热机位
//   await B.walk()       各区域走一圈（行走模式第三人称）
//   await B.steady(600)  行走 600 帧：帧时间中位/最大、堆增长
const C = () => window.__cruise;
const BASE = location.pathname.includes('bl.html') ? '/.bl/src/' : '/src/';  // bl.html = 改动前的代码（对比用，自己从 git 里导出到 .bl/）
const st = { shadowCalls: 0, renderMs: 0, ready: false };
export function setup() {
  if (st.ready) return 'already';
  const { renderer } = C();
  window.requestAnimationFrame = () => 0;
  try { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); } catch (e) { /* */ }
  const sm = renderer.shadowMap, r0 = sm.render.bind(sm);
  sm.render = function (...a) { const c0 = renderer.info.render.calls; r0(...a); st.shadowCalls += renderer.info.render.calls - c0; };
  const rr = renderer.render.bind(renderer);
  renderer.render = function (s, c) { st.shadowCalls = 0; const t = performance.now(); rr(s, c); st.renderMs = performance.now() - t; };
  st.ready = true;
  return 'ok';
}
const med = (a) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
const yieldUI = () => new Promise((r) => setTimeout(r, 0));
function sample() {
  const { renderer, step } = C();
  const t = performance.now(); step(1 / 30, 30); const ft = performance.now() - t;
  const i = renderer.info.render;
  return { main: i.calls - st.shadowCalls, shadow: st.shadowCalls, tris: i.triangles, rms: st.renderMs, fms: ft };
}
function summarize(list) {
  return {
    main: med(list.map((s) => s.main)), mainMax: Math.max(...list.map((s) => s.main)), shadow: Math.max(...list.map((s) => s.shadow)),
    tris: Math.round(med(list.map((s) => s.tris)) / 1000) + 'k', rms: +med(list.map((s) => s.rms)).toFixed(2), fms: +med(list.map((s) => s.fms)).toFixed(2),
  };
}
export const VIEWS = [[0, 45, -120, 0, 4, 0], [0, 45, 125, 0, 4, 10], [0, 1.6, -40, 0, 1.5, -20], [0, 1.6, -10, 0, 1.5, -20], [0, 1.6, 20, 8, 1.5, 22],
  [0, 6.6, -30, 0, 5, -10], [0, 6.6, 14, 0, 6, 30], [6, 11.6, 32, 6, 10, 15], [-6, 11.6, 22, -8, 15, 17]];
let modesRef = null;
async function modes() { if (!modesRef) modesRef = (await import(BASE + 'core.js')).modes; return modesRef; }
export async function views(n = 20) {
  const ms = await modes();
  const { camera, setMode, teleport } = C();
  let cur = null;
  ms.bench = { update() { camera.position.set(cur[0], cur[1], cur[2]); camera.lookAt(cur[3], cur[4], cur[5]); } };
  const out = [];
  for (const v of VIEWS) {
    cur = v;
    teleport(v[0], Math.max(0, Math.floor(v[1] / 5) * 5), v[2]);
    setMode('bench');
    for (let i = 0; i < 6; i++) sample();
    await yieldUI();
    const list = []; for (let i = 0; i < n; i++) list.push(sample());
    out.push({ view: v.join(','), ...summarize(list) });
    await yieldUI();
  }
  return out;
}
// 行走路线：[x, y, z, yaw(镜头朝向，cam.yaw=π 看向 +z)]
export const ROUTE = {
  stern: [[0, 0, -55, Math.PI], [-6, 0, -50, Math.PI * 0.75], [6, 0, -48, 0]],
  bar: [[0, 0, -40, Math.PI], [-8, 0, -34, Math.PI / 2], [8, 0, -30, -Math.PI / 2], [0, 0, -27, 0]],
  snooker: [[0, 0, -20, Math.PI], [-8, 0, -10, Math.PI / 2], [8, 0, -5, -Math.PI / 2], [0, 0, 2, 0]],
  cabins: [[0, 0, 10, Math.PI], [0, 0, 22, Math.PI], [0, 0, 35, 0], [-6, 0, 15, Math.PI / 2], [6, 0, 30, -Math.PI / 2]],
  bow: [[0, 0, 45, Math.PI], [0, 0, 55, 0], [-5, 0, 60, Math.PI]],
  pool: [[-2, 5, -27.5, Math.PI], [-10, 5, -15, 0], [10, 5, -5, Math.PI], [5, 5, -35, 0], [-10, 5, 5, Math.PI]],
  restaurant: [[0, 5, 13, Math.PI], [-8, 5, 22, Math.PI / 2], [8, 5, 32, -Math.PI / 2], [0, 5, 36, 0]],
  sports: [[6, 10, 30, Math.PI], [6, 10, 20, 0], [-8, 10, 23, Math.PI], [-10, 10, 35, 0], [0, 10, 15, Math.PI * 0.5]],
};
export async function walk(n = 10) {
  const { setMode, teleport, cam } = C();
  const res = {};
  for (const [k, pts] of Object.entries(ROUTE)) {
    const list = [];
    for (const p of pts) {
      teleport(p[0], p[1], p[2]);
      setMode('walk'); cam.yaw = p[3]; cam.pitch = 0.3;
      for (let i = 0; i < 6; i++) sample();
      for (let i = 0; i < n; i++) list.push(sample());
      await yieldUI();
    }
    res[k] = summarize(list);
  }
  return res;
}
/** 行走 frames 帧（摇杆一直推、镜头慢慢转）：帧时间中位/最大，堆增长 */
export async function steady(frames = 600, at = [0, 0, -38, Math.PI]) {
  const { setMode, teleport, cam } = C();
  const { input } = await import(BASE + 'input.js');
  teleport(at[0], at[1], at[2]); setMode('walk'); cam.yaw = at[3];
  input.joy.active = true; input.joy.x = 0.3; input.joy.y = 1;
  for (let i = 0; i < 60; i++) sample();
  await yieldUI();
  const mem = () => (performance.memory ? performance.memory.usedJSHeapSize : 0);
  // 分配量 = 净增长 + 每次 GC 回收掉的量（只把 >0.5MB 的下降算作 GC；performance.memory 有量化噪声，小的上下抖动正负抵消）
  const ft = [], rt = []; let freed = 0, last = mem(), gcs = 0; await yieldUI(); last = mem(); const first = last;
  for (let i = 0; i < frames; i++) {
    cam.yaw += 0.012;
    const s = sample(); ft.push(s.fms); rt.push(s.rms);
    const m = mem(); if (last - m > 5e5) { freed += last - m; gcs++; } last = m;
    await yieldUI(); // 每帧让出：performance.memory 只在任务之间更新
  }
  const grow = Math.max(0, last - first + freed);
  input.joy.active = false; input.joy.x = 0; input.joy.y = 0;
  const fmed = med(ft);
  const spikes = ft.map((v, i) => [i, +v.toFixed(1)]).filter(([, v]) => v > fmed * 1.6).slice(0, 20);
  return { spikes, frameMed: +fmed.toFixed(2), frameMax: +Math.max(...ft).toFixed(2), maxOverMed: +(Math.max(...ft) / fmed).toFixed(2), p99: +[...ft].sort((a, b) => a - b)[Math.floor(frames * 0.99)].toFixed(2), renderMed: +med(rt).toFixed(2), heapGrowMB: +(grow / 1e6).toFixed(2), mbPerSec60: +(grow / 1e6 / (frames / 60)).toFixed(2), gcDrops: gcs };
}
/** 某个机位渲染列表按 区域:类别 计数（看还剩哪些绘制） */
export async function breakdown(v, detail = '') {
  const c = C(); const ms = await modes(); const T = c.THREE;
  ms.bench = { update() { c.camera.position.set(v[0], v[1], v[2]); c.camera.lookAt(v[3], v[4], v[5]); } };
  c.setMode('bench'); c.step(1 / 30, 30);
  const area = (o) => { for (let p = o; p; p = p.parent) if (p.name && p.name.startsWith('area:')) return p.name.slice(5); return 'ship'; };
  const kind = (o) => o.userData.batch ? 'BATCH' : o.isSkinnedMesh ? 'skin' : o.isInstancedMesh ? 'inst' : o.isSprite ? 'sprite' : o.material.transparent ? 'transp' : 'mesh';
  const rl = c.renderer.renderLists.get(c.scene, 0); const items = [...rl.opaque, ...rl.transmissive, ...rl.transparent];
  const cnt = {}; const det = [];
  for (const it of items) {
    const o = it.object, k = area(o) + ':' + kind(o); cnt[k] = (cnt[k] || 0) + 1;
    if (detail && k.includes(detail)) { const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere(); const wp = new T.Vector3(); o.getWorldPosition(wp); det.push(`${k} ${(o.name || o.parent?.name || '').slice(0, 20)} ${o.material.type.slice(4, 9)} ${(o.material.name || '').slice(0, 14)} tri=${((g.index ? g.index.count : g.attributes.position.count) / 3) | 0} r=${g.boundingSphere.radius.toFixed(2)} d=${wp.distanceTo(c.camera.position).toFixed(0)}`); }
  }
  return { n: items.length, cnt, det };
}

// 泳池性能回归测试（开发用，不被游戏引用）：在页面里 const S = await import('/tools/suite.js'); await S.run()
//   固定机位（帧中位 / p95、主画面与阴影绘制次数）+ 绕泳池 600 帧行走（中位 / p95 / 最大 / 最大÷中位）+ 其他区域行走一圈
import * as B from './bench.js';
const C = () => window.__cruise;
const BASE = location.pathname.includes('bl.html') ? '/.bl/src/' : '/src/';
const med = (a) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
const pct = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(b.length * p))]; };
const yieldUI = () => new Promise((r) => setTimeout(r, 0));
export const POOL_VIEWS = {
  along: [-9, 6.6, -27, -6, 5, -8],
  slide: [2, 6.6, -18, -8, 13, 17],
  glass: [0, 6.6, -4, 0, 6, 20],
  lounger: [10.7, 6.4, -14, 0, 5, -14],
  surf: [0, 6.6, -14, 6, 5, -35],
};
let modesRef = null;
async function benchMode() {
  if (!modesRef) modesRef = (await import(BASE + 'core.js')).modes;
  const c = C(); const st = { v: null };
  modesRef.bench = { update() { c.camera.position.set(st.v[0], st.v[1], st.v[2]); c.camera.lookAt(st.v[3], st.v[4], st.v[5]); } };
  return st;
}
function sample() {
  const c = C(); const sm = c.renderer.shadowMap;
  let sh = 0; const r0 = sm.render;
  sm.render = function (...a) { const c0 = c.renderer.info.render.calls; r0.apply(this, a); sh += c.renderer.info.render.calls - c0; };
  const t = performance.now(); c.step(1 / 30, 30); const ft = performance.now() - t;
  sm.render = r0;
  const i = c.renderer.info.render;
  return { ft, main: i.calls - sh, shadow: sh, tris: i.triangles };
}
export async function views(n = 60) {
  const c = C(); const st = await benchMode(); const out = {};
  for (const [k, v] of Object.entries(POOL_VIEWS)) {
    st.v = v; c.teleport(v[0], 5, v[2]); c.setMode('bench');
    for (let i = 0; i < 15; i++) sample();
    await yieldUI();
    const l = []; for (let i = 0; i < n; i++) { l.push(sample()); if (i % 10 === 9) await yieldUI(); }
    out[k] = { med: +med(l.map((s) => s.ft)).toFixed(2), p95: +pct(l.map((s) => s.ft), 0.95).toFixed(2), main: Math.max(...l.map((s) => s.main)), shadow: Math.max(...l.map((s) => s.shadow)) };
  }
  return out;
}
/** 行走模式：玩家站在 at，镜头朝 yaw（看餐厅玻璃那处） */
export async function walkView(at = [9, 5, -1, Math.PI], n = 60) {
  const c = C(); c.teleport(at[0], at[1], at[2]); c.setMode('walk'); c.cam.yaw = at[3]; c.cam.pitch = 0.25;
  for (let i = 0; i < 15; i++) sample(); await yieldUI();
  const l = []; for (let i = 0; i < n; i++) { l.push(sample()); if (i % 10 === 9) await yieldUI(); }
  return { med: +med(l.map((s) => s.ft)).toFixed(2), p95: +pct(l.map((s) => s.ft), 0.95).toFixed(2), main: Math.max(...l.map((s) => s.main)), shadow: Math.max(...l.map((s) => s.shadow)) };
}
export const LOOP = [[-9, 5, -26, 0], [9, 5, -24, Math.PI], [9, 5, -1, Math.PI], [-9, 5, 0, 0]];
// 绕泳池走的路点（按碰撞盒画出来的可走通道）：池子 x -7..7、z -24..-2。
//   右侧池边 x=7.6 一路通；后边 z=-24.6、前边 z=-0.5 两条横道通；左侧 z -14..-12 被滑梯出口挡死，只能两头各进去一段再折回。
//   一圈约 140m（行走 600 帧大约走一半），中途不传送
export const RING = [[-9, -0.5], [-9, -11.3], [-9, -0.5], [7.6, -0.5], [7.6, -24.6], [-9, -24.6], [-9, -14.5], [-9, -24.6], [7.6, -24.6], [7.6, -0.5]];
/** 连续绕泳池走 frames 帧（只在开头传送一次，之后用镜头朝向把人引向下一个路点）。每帧让出一次（GC 正常发生）
 *  报告里 dist = 实际走过的米数，stuck = 连续 15 帧以上几乎没动的帧数（应接近 0），wps = 经过的路点数 */
export async function poolWalk(frames = 600, gap = 0) {
  // gap：每帧之间空等的毫秒（像真机一样给显卡留出时间；0 = 背靠背连续提交，显卡排队时偶尔会卡在提交上）
  const rest = () => (gap ? new Promise((r) => setTimeout(r, gap)) : yieldUI());
  const c = C(); const { input } = await import(BASE + 'input.js');
  c.teleport(RING[0][0], 5, RING[0][1]); c.setMode('walk'); c.cam.pitch = 0.25;
  let wp = 1, wps = 0;
  const pos = () => (c.avatar ? c.avatar.root.position : c.player.pos);
  const steer = () => {
    const p = pos();
    const [tx, tz] = RING[wp];
    if (Math.hypot(tx - p.x, tz - p.z) < 0.9) { wp = (wp + 1) % RING.length; wps++; }
    const [ux, uz] = RING[wp];
    const want = Math.atan2(-(ux - p.x), -(uz - p.z));
    let d = want - c.cam.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    c.cam.yaw += Math.max(-0.15, Math.min(0.15, d));
  };
  input.joy.active = true; input.joy.x = 0; input.joy.y = 1;
  for (let i = 0; i < 90; i++) { steer(); sample(); await yieldUI(); }   // 预热：和测量时一样每帧让出
  const ft = [], mains = [], shs = [];
  let dist = 0, still = 0, stuck = 0, lx = pos().x, lz = pos().z;
  for (let i = 0; i < frames; i++) {
    steer(); const s = sample(); ft.push(s.ft); mains.push(s.main); shs.push(s.shadow);
    const p = pos(), dd = Math.hypot(p.x - lx, p.z - lz); dist += dd; lx = p.x; lz = p.z;
    if (dd < 0.01) { still++; if (still > 15) stuck++; } else still = 0;
    await rest();
  }
  input.joy.active = false; input.joy.x = 0; input.joy.y = 0;
  const m = med(ft), mx = Math.max(...ft), srt = [...ft].sort((a, b) => a - b);
  return { mean: +(ft.reduce((a, b) => a + b, 0) / ft.length).toFixed(2), med: +m.toFixed(2), p95: +pct(ft, 0.95).toFixed(2), p99: +pct(ft, 0.99).toFixed(2), max: +mx.toFixed(2), maxOverMed: +(mx / m).toFixed(2),
    secondMaxOverMed: +(srt[srt.length - 2] / m).toFixed(2), mainMed: med(mains), mainMax: Math.max(...mains), shadowMax: Math.max(...shs), wps, dist: +dist.toFixed(1), stuck, end: [+pos().x.toFixed(1), +pos().z.toFixed(1)],
    spikes: ft.map((v, i) => [i, +v.toFixed(1)]).filter(([, v]) => v > m * 1.6).slice(0, 12) };
}
export async function areas(n = 12) {
  const r = await B.walk(n);
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, { fms: v.fms, main: v.mainMax, shadow: v.shadow }]));
}
export async function run() {
  B.setup();
  return { views: await views(), walkGlass: await walkView(), poolWalk: await poolWalk(), areas: await areas() };
}

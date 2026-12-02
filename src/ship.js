// ============================================================
//  ship.js —— 船体、楼板、外墙与隔墙、栏杆、楼梯、外观细节、船头彩蛋
//  （内部装修由 areas/*.js 负责，见 layout.js 的 OWNERSHIP）
//   船体：按水线逐层放样（外飘船首 + 前倾艏柱、圆润船尾、船首舷弧），深蓝船壳 + 白/金细线 + 一排舷窗（夜里亮灯）
//   上层建筑：弧形前脸、全景玻璃带、驾驶台 + 两翼、雷达桅杆；航行灯（左红右绿、桅顶白、艉白）
//   救生艇：放样艇身 + 橙色封闭篷 + 重力式吊艇架（InstancedMesh）
//   栏杆：玻璃 + 不锈钢扶手，全部合并成 3 个网格；扶手下的 LED 灯带夜里亮
// ============================================================
import {
  THREE, V3, scene, world, camera, addBox, addMesh, addCollider, pbr, mat, canvasTex, FONT,
  onUpdate, onNight, addInteract, registerMode, setMode, getMode, smoothCam, clamp, lerp, smoothstep, easeInOut,
  boxGeo, HIGH, pLight, renderer, colliderFromObject, camLook, snapCam,
} from './core.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DECK, CEIL, POOL, POOL_SOFFIT, STAIRS, DOORS } from './layout.js';
import { player, avatar, actions, wait, cam, followCam, tween } from './player.js';
import { check, toast, showMini, hideMini } from './ui.js';
import { sfx } from './audio.js';
import { setHullProfile } from './env.js';

export const M = {};
const nightFx = [];          // fn(isNight) —— 统一在 onNight 里调用
function mats() {
  M.hullWhite = new THREE.MeshPhysicalMaterial({ color: 0xf6f5f1, roughness: 0.32, metalness: 0.02, clearcoat: HIGH ? 0.5 : 0, clearcoatRoughness: 0.2 });
  M.hullRed = mat(0x7c2121, { roughness: 0.55 });
  M.hullNavy = mat(0x14244a, { roughness: 0.35, metalness: 0.1 });
  M.wall = mat(0xf2f0eb, { roughness: 0.5 });
  M.wallInt = pbr('plaster', { color: 0xf3ede2, tile: 2.5 });
  M.ceiling = mat(0xf4f2ee, { roughness: 0.9 });
  // 柚木甲板：板宽约 14cm、顺着船长方向铺（贴图转 90°），比原图略浅、略带清漆光
  M.teak = pbr('teak', { tile: 1.3, color: 0xfff4e6, roughness: 0.85, envMapIntensity: 0.92 });
  // 旋转只改 uv 矩阵，不需要 needsUpdate（图片还没加载完时设 needsUpdate 会报 “no image data”）
  //  repeat.x 是顺着木板的方向：拉长一倍，板头接缝间距约 1.3m 而不是 0.65m（再加上错缝，就看不出周期了）
  for (const k of ['map', 'normalMap', 'roughnessMap']) { const t = M.teak[k]; if (t) { t.rotation = Math.PI / 2; t.repeat.set(1 / 2.6, 1 / 1.3); } }
  staggerPlanks(M.teak);
  M.step = pbr('teak', { tile: 1.2, color: 0xe8d8c4 });
  M.rail = pbr('metal', { color: 0xe8e8e8, metalness: 0.9, roughness: 0.22, tile: 1 });
  M.steel = mat(0xd9dde2, { roughness: 0.25, metalness: 0.85 });
  M.glass = new THREE.MeshStandardMaterial({ color: 0xbfe2ec, transparent: true, opacity: 0.2, roughness: 0.04, metalness: 0.1, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.6 });
  M.window = new THREE.MeshPhysicalMaterial({ color: 0x14222e, roughness: 0.05, metalness: 0.5, clearcoat: 1, emissive: 0xffc98a, emissiveIntensity: 0 });
  M.winIn = new THREE.MeshStandardMaterial({ color: 0xa9c9d8, roughness: 0.08, metalness: 0.1, emissive: 0xcfe6f2, emissiveIntensity: 0.55 });
  M.dark = mat(0x23262c, { roughness: 0.5 });
  M.trim = mat(0xb9c0c8, { roughness: 0.4, metalness: 0.2 });
  M.bulwark = mat(0xeeece6, { roughness: 0.45 });
  M.iron = mat(0x2b2f36, { roughness: 0.42, metalness: 0.65 });
  M.machine = mat(0x4f6f63, { roughness: 0.45, metalness: 0.35 });
  M.gold = mat(0xc9a35a, { roughness: 0.28, metalness: 0.85 });
  M.led = new THREE.MeshStandardMaterial({ color: 0x3a3226, emissive: 0xffc27a, emissiveIntensity: 0, roughness: 0.4 });
  M.lamp = new THREE.MeshStandardMaterial({ color: 0xf4efe4, emissive: 0xffd9a0, emissiveIntensity: 0.15, roughness: 0.3 });
  M.rope = mat(0xc9b089, { roughness: 0.95 });
  M.orange = mat(0xf0661a, { roughness: 0.45 });
  nightFx.push((n) => {
    M.led.emissiveIntensity = n ? 2.6 : 0;
    M.lamp.emissiveIntensity = n ? 4 : 0.15;
    M.window.emissiveIntensity = n ? 1.1 : 0;
    M.winIn.emissiveIntensity = n ? 0.0 : 0.55;
    M.winIn.color.set(n ? 0x0c1622 : 0xa9c9d8);
  });
}

/**
 * 柚木甲板错缝：贴图一张里有 9 条木板，板头接缝都在贴图边上，平铺后每 1.3m 出现一条横贯整片甲板的直线。
 * 这里按木板条（贴图 v 方向的板缝位置）给每条板一个随机的长度方向偏移，接缝就错开了。
 */
function staggerPlanks(m) {
  const fn = /* glsl */`
  float teakBand(float v){ float f = fract(v);
    float b = step(0.0996, f) + step(0.202, f) + step(0.304, f) + step(0.4243, f) + step(0.527, f) + step(0.629, f) + step(0.75, f) + step(0.8633, f);
    return floor(v) * 9.0 + b; }
  vec2 teakUv(vec2 uv){ float b = teakBand(uv.y); return vec2(uv.x + fract(sin(b * 91.7 + 3.1) * 43758.5453), uv.y); }
  `;
  const sw = (chunk, sampler, uv) => THREE.ShaderChunk[chunk].replace(`texture2D( ${sampler}, ${uv} )`, `textureGrad( ${sampler}, teakUv( ${uv} ), dFdx( ${uv} ), dFdy( ${uv} ) )`);
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + fn)
      .replace('#include <map_fragment>', sw('map_fragment', 'map', 'vMapUv'))
      .replace('#include <normal_fragment_maps>', sw('normal_fragment_maps', 'normalMap', 'vNormalMapUv'))
      .replace('#include <roughnessmap_fragment>', sw('roughnessmap_fragment', 'roughnessMap', 'vRoughnessMapUv'));
  };
  m.customProgramCacheKey = () => 'teak-stagger';
}

// ---------- 墙 ----------
export function wallZ(z, x1, x2, y, h, t, material, gaps = [], o = {}) {
  let cur = x1;
  for (const [a, b] of gaps.slice().sort((p, q) => p[0] - q[0])) {
    if (a > cur) sBox(a - cur, h, t, material, (a + cur) / 2, y, z, { solid: true, cam: true, cast: o.cast });
    const lh = h - 2.7;
    if (lh > 0.05) sBox(b - a, lh, t, material, (a + b) / 2, y + 2.7, z, { cam: true, cast: o.cast });
    cur = b;
  }
  if (x2 > cur) sBox(x2 - cur, h, t, material, (x2 + cur) / 2, y, z, { solid: true, cam: true, cast: o.cast });
}
export function wallX(x, z1, z2, y, h, t, material, gaps = [], o = {}) {
  let cur = z1;
  for (const [a, b] of gaps.slice().sort((p, q) => p[0] - q[0])) {
    if (a > cur) sBox(t, h, a - cur, material, x, y, (a + cur) / 2, { solid: true, cam: true, cast: o.cast });
    const lh = h - 2.7;
    if (lh > 0.05) sBox(t, lh, b - a, material, x, y + 2.7, (a + b) / 2, { cam: true, cast: o.cast });
    cur = b;
  }
  if (z2 > cur) sBox(t, h, z2 - cur, material, x, y, (z2 + cur) / 2, { solid: true, cam: true, cast: o.cast });
}

// ---------- 合并批次（同材质 + 同用途的静态零件合成一个网格，减少绘制调用） ----------
//  put(...)            普通装饰
//  putF(flags, ...)    flags: walk 可站立 | cam 挡镜头 | cast 投影（默认按材质）| receive
//  sBox(...)           代替 addBox 的静态盒子（碰撞盒照常生成，网格进批次）
const batch = new Map();   // key → { material, flags, list }
let batchFlushed = false;
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new V3(1, 1, 1), _p = new V3();
function bakeGeo(geo, x, y, z, rx = 0, ry = 0, rz = 0, order = 'XYZ', scale = null) {
  const g = geo.clone();
  g.clearGroups();
  _e.set(rx, ry, rz, order); _q.setFromEuler(_e); _m4.compose(_p.set(x, y, z), _q, scale || _s);
  g.applyMatrix4(_m4);
  const flip = scale && scale.x * scale.y * scale.z < 0;
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  if (!g.index) { const n = g.attributes.position.count; const ix = new Uint32Array(n); for (let i = 0; i < n; i++) ix[i] = i; g.setIndex(new THREE.BufferAttribute(ix, 1)); }
  if (flip) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } }
  return g;
}
function putF(flags, geo, material, x, y, z, rx = 0, ry = 0, rz = 0, order = 'XYZ', scale = null) {
  const key = material.uuid + '|' + (flags.walk ? 'w' : '') + (flags.cam ? 'c' : '') + (flags.cast === false ? 'n' : flags.cast ? 's' : '') + (flags.receive === false ? 'r' : '');
  if (!batch.has(key)) batch.set(key, { material, flags, list: [] });
  batch.get(key).list.push(bakeGeo(geo, x, y, z, rx, ry, rz, order, scale));
  if (batchFlushed) flushBatch();
}
function put(geo, material, x, y, z, rx = 0, ry = 0, rz = 0, order = 'XYZ') { putF({}, geo, material, x, y, z, rx, ry, rz, order); }
/** 把一个 Object3D 树（静态）里的网格按世界矩阵烘进批次，然后丢掉原物体 */
function putObject(obj, flags = {}) {
  obj.updateMatrixWorld(true);
  obj.traverse((c) => {
    if (!c.isMesh) return;
    const g = bakeGeo(c.geometry, 0, 0, 0);
    g.applyMatrix4(c.matrixWorld);
    if (c.matrixWorld.determinant() < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } }
    const key = c.material.uuid + '|' + (flags.cam ? 'c' : '') + (flags.cast === false ? 'n' : '');
    if (!batch.has(key)) batch.set(key, { material: c.material, flags, list: [] });
    batch.get(key).list.push(g);
  });
}
function sBox(w, h, d, material, x, y, z, o = {}) {
  putF({ walk: o.walk, cam: o.cam, cast: o.cast, receive: o.receive }, boxGeo(w, h, d), material, x, y + h / 2, z, 0, o.rotY || 0, 0);
  if (o.solid) {
    if (o.rotY) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d)); m.position.set(x, y + h / 2, z); m.rotation.y = o.rotY; colliderFromObject(m); }
    else world.colliders.push(new THREE.Box3(new V3(x - w / 2, y, z - d / 2), new V3(x + w / 2, y + h, z + d / 2)));
  }
}
function flushBatch() {
  for (const [, b] of batch) {
    if (!b.list.length) continue;
    const g = mergeGeometries(b.list, false);
    b.list.length = 0;
    if (!g) continue;
    const material = b.material, f = b.flags;
    const m = new THREE.Mesh(g, material);
    m.castShadow = f.cast ?? (material !== M.glass && material !== M.led && !material.transparent);
    m.receiveShadow = f.receive ?? (material !== M.glass);
    scene.add(m);
    if (f.walk) world.walkables.push(m);
    if (f.cam) world.camBlockers.push(m);
  }
  batchFlushed = true;
}

// ---------- 栏杆：分段玻璃面板 + 不锈钢扶手/立柱 + 扶手下 LED 灯带 ----------
const G = {};
function geos() {
  G.post = new THREE.CylinderGeometry(0.026, 0.03, 1.06, 8);
  G.rail = new THREE.CylinderGeometry(0.034, 0.034, 1, 10);
  G.box = new THREE.BoxGeometry(1, 1, 1);
}
function boxG(w, h, d) { return new THREE.BoxGeometry(w, h, d); }
export function railSeg(ax, az, bx, bz, y, o = {}) {
  const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
  if (len < 0.05) return;
  const ang = Math.atan2(dx, dz), cx = (ax + bx) / 2, cz = (az + bz) / 2;
  const n = Math.max(1, Math.round(len / 1.5));
  for (let i = 0; i <= n; i++) put(G.post, M.rail, ax + dx * i / n, y + 0.55, az + dz * i / n);
  const span = len / n;
  const pane = boxG(0.018, 0.86, Math.max(0.05, span - 0.07));
  for (let i = 0; i < n; i++) put(pane, M.glass, ax + dx * (i + 0.5) / n, y + 0.57, az + dz * (i + 0.5) / n, 0, ang);
  const r = new THREE.CylinderGeometry(0.034, 0.034, len, 10);
  put(r, M.rail, cx, y + 1.1, cz, Math.PI / 2, ang, 0, 'YXZ');
  put(boxG(0.07, 0.06, len), M.rail, cx, y + 0.11, cz, 0, ang);
  put(boxG(0.035, 0.012, len - 0.02), M.led, cx, y + 1.062, cz, 0, ang);
  if (o.collide !== false) {
    // 轴对齐的段：一个盒子；斜段：沿线切成 0.3m 的小盒子（一个大包围盒会在栏杆内侧挡出一大块“空气墙”）
    const diag = Math.abs(dx) > 0.05 && Math.abs(dz) > 0.05;
    const m = diag ? Math.ceil(len / 0.3) : 1, T = diag ? 0.09 : 0.12;
    for (let i = 0; i < m; i++) {
      const x0 = ax + dx * i / m, x1 = ax + dx * (i + 1) / m, z0 = az + dz * i / m, z1 = az + dz * (i + 1) / m;
      addCollider(Math.min(x0, x1) - T, Math.max(x0, x1) + T, y, y + 2.6, Math.min(z0, z1) - T, Math.max(z0, z1) + T);
    }
  }
}
export function railLine(pts, y, o) { for (let i = 0; i < pts.length - 1; i++) railSeg(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], y, o); }

function stairs({ xc, w, z0, z1, y0, y1 }) {
  const n = Math.round((y1 - y0) / 0.18);
  const dz = (z1 - z0) / n, dh = (y1 - y0) / n;
  const riser = mat(0xf2f0eb, { roughness: 0.6 });
  for (let i = 0; i < n; i++) {
    const top = y0 + dh * (i + 1);
    sBox(w, top - y0 - 0.04, dz, riser, xc, y0, z0 + dz * (i + 0.5), { walk: true, solid: true });
    sBox(w, 0.04, dz + 0.03, M.step, xc, top - 0.04, z0 + dz * (i + 0.5), { walk: true, cast: false });
    put(boxG(w - 0.1, 0.012, 0.05), M.steel, xc, top - 0.006, z0 + dz * (i + 1) - 0.01);   // 防滑条
  }
  const len = Math.hypot(z1 - z0, y1 - y0), ang = Math.atan2(y1 - y0, z1 - z0);
  for (const sx of [-1, 1]) {
    const x = xc + sx * (w / 2 - 0.05);
    put(new THREE.CylinderGeometry(0.032, 0.032, len, 10), M.rail, x, (y0 + y1) / 2 + 0.95, (z0 + z1) / 2, Math.PI / 2 - ang, 0, 0);
    put(boxG(0.018, 0.78, len), M.glass, x, (y0 + y1) / 2 + 0.5, (z0 + z1) / 2, -ang, 0, 0);
    put(boxG(0.03, 0.012, len), M.led, x, (y0 + y1) / 2 + 0.915, (z0 + z1) / 2, -ang, 0, 0);
    for (let i = 0; i <= 5; i++) { const k = i / 5; put(G.post, M.rail, x, y0 + (y1 - y0) * k + 0.46, z0 + (z1 - z0) * k, 0, 0, 0); }
  }
}

function deckSlab(x1, x2, z1, z2, yTop) {
  const w = x2 - x1, d = z2 - z1;
  // 一块楼板 = 柚木顶面（可站立）+ 天花底面 + 白色侧边；三种材质各进各的批次（多材质网格每组都是一次绘制）
  const g = boxGeo(w, 0.4, d);
  const part = (gi) => { const gr = g.groups[gi]; const ng = new THREE.BufferGeometry(); for (const k in g.attributes) ng.setAttribute(k, g.attributes[k]); ng.setIndex(Array.from(g.index.array.slice(gr.start, gr.start + gr.count))); return ng; };
  const cx = (x1 + x2) / 2, cy = yTop - 0.2, cz = (z1 + z2) / 2;
  putF({ walk: true, cam: true, cast: false }, part(2), M.teak, cx, cy, cz);
  putF({ cam: true }, part(3), M.ceiling, cx, cy, cz);
  for (const gi of [0, 1, 4, 5]) putF({ cam: true }, part(gi), M.wall, cx, cy, cz);
  world.colliders.push(new THREE.Box3(new V3(x1, yTop - 0.4, z1), new V3(x2, yTop, z2)));
}

// ============================================================
//  船体放样
// ============================================================
function hullShape(s) {
  const sh = new THREE.Shape();
  sh.moveTo(-14, s * -60); sh.lineTo(14, s * -60); sh.lineTo(14, s * 40);
  sh.quadraticCurveTo(13, s * 62, 0, s * 72);
  sh.quadraticCurveTo(-13, s * 62, -14, s * 40);
  sh.lineTo(-14, s * -60);
  return sh;
}
/** 1 层甲板高度处的船体半宽（船头段是二次贝塞尔，与栏杆、地板一致） */
export function hullHalfWidth(z) {
  if (z <= 40) return 14;
  if (z >= 72) return 0;
  // 解二次贝塞尔 z(t) = 40 + 44t − 12t² 求 t（以前是 60 级查表，船壳边缘会有一级级的台阶）
  const t = (44 - Math.sqrt(Math.max(0, 1936 - 48 * (z - 40)))) / 24;
  return 14 * (1 - t) * (1 - t) + 26 * t * (1 - t);
}
const KEEL = -9.4;
const S_WL = 3.8 / 9.4;                     // 水线处的深度比例
const sOf = (y) => clamp(-y / -KEEL, 0, 1);
const rake = (s) => 12 * Math.pow(s, 1.35);        // 艏柱前倾：越深越靠后
const sternZAt = (s) => -60 + 7 * s * s;           // 船尾：越深越靠前（圆润的艉部）
const cornerR = (s) => 0.15 + 7.5 * s;
function midW(s) { const R = 2.8, d = s * 9.4 - (9.4 - R); return d <= 0 ? 14 : 14 - R + Math.sqrt(Math.max(0, R * R - d * d)); }
const bowCache = new Map();
function bowW(z) { const k = Math.round(z * 20); if (!bowCache.has(k)) bowCache.set(k, hullHalfWidth(k / 20)); return bowCache.get(k); }
/** 任意深度比例 s（0=甲板，1=龙骨）处的船体半宽 */
export function hullHalfWidthAt(z, s) {
  const zs = sternZAt(s), zb = 72 - rake(s);
  if (z < zs || z > zb) return 0;
  let w = midW(s);
  const zz = z + rake(s);
  if (zz > 40) w *= bowW(Math.min(zz, 72)) / 14;
  w *= 1 - 0.16 * s * smoothstep(30, 70, z);
  w *= 1 - 0.2 * Math.pow(s, 1.5) * smoothstep(-30, -58, z);
  const rc = cornerR(s), dz = z - zs;
  if (dz < rc) w = w - rc + Math.sqrt(Math.max(0, rc * rc - (rc - dz) * (rc - dz)));
  return Math.max(0, w);
}
const sheerY = (z) => 0.06 + 1.35 * Math.pow(smoothstep(26, 72, z), 1.7);
const UZ0 = -62, UZ1 = 74, UY0 = -6, UY1 = 1.6;

/** 一圈水线轮廓：从船尾中线 → 右舷 → 船首尖 → 左舷 → 回到船尾 */
function hullRing(s, y, nSide, yFn) {
  const zs = sternZAt(s), zb = 72 - rake(s);
  const w0 = hullHalfWidthAt(zs, s);
  const pts = [];
  for (let j = 0; j < 4; j++) pts.push([w0 * j / 4, zs]);
  for (let i = 0; i <= nSide; i++) {
    const t = i / nSide, f = t - 0.6 * Math.sin(2 * Math.PI * t) / (2 * Math.PI);
    const z = zs + (zb - zs) * f;
    pts.push([i === nSide ? 0 : hullHalfWidthAt(z, s), z]);
  }
  const star = pts.slice();
  for (let i = star.length - 2; i >= 1; i--) pts.push([-star[i][0], star[i][1]]);
  return pts.map(([x, z]) => [x, yFn ? yFn(z) : y, z]);
}
/** 通用放样：rings 从上到下排列，每圈点数相同、首尾相接 */
function loft(rings, o = {}) {
  const n = rings[0].length, pos = [], uv = [], idx = [];
  rings.forEach((r, i) => r.forEach((p, j) => {
    pos.push(p[0], p[1], p[2]);
    const t = o.uv ? o.uv(p, i, j, n) : [j / n, 1 - i / (rings.length - 1)];
    uv.push(t[0], t[1]);
  }));
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < n; j++) {
    const j1 = (j + 1) % n, a = i * n + j, b = i * n + j1, c = (i + 1) * n + j, d = (i + 1) * n + j1;
    idx.push(a, b, c, b, d, c);
  }
  const cap = (ri, up) => {
    const r = rings[ri]; let cx = 0, cy = 0, cz = 0;
    r.forEach((p) => { cx += p[0]; cy += p[1]; cz += p[2]; });
    const c = pos.length / 3; pos.push(cx / n, cy / n, cz / n);
    const t = o.uv ? o.uv([cx / n, cy / n, cz / n], ri, 0, n) : [0.5, up ? 1 : 0]; uv.push(t[0], t[1]);
    for (let j = 0; j < n; j++) { const j1 = (j + 1) % n; if (up) idx.push(c, ri * n + j1, ri * n + j); else idx.push(c, ri * n + j, ri * n + j1); }
  };
  if (o.capTop) cap(0, true);
  if (o.capBottom) cap(rings.length - 1, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** 船壳涂装：深蓝船壳、白+金细线、黑色水线带、红色船底漆、舷窗；另画一张夜间发光图 */
function hullTextures() {
  const maxT = renderer.capabilities.maxTextureSize;
  const W = HIGH && maxT >= 8192 ? 8192 : 2048, H = W / 16;
  const X = (z) => (z - UZ0) / (UZ1 - UZ0) * W, Y = (y) => (UY1 - y) / (UY1 - UY0) * H;
  // 中段是一条阳台带（每格 3m：白色隔板 + 落地玻璃门 + 玻璃栏板），两端仍是圆角窗
  const BZ0 = -39.5, BZ1 = 29.5, BU = 3.0, BT = -0.74, BB = -2.06;
  const balc = []; for (let z = BZ0; z + BU <= BZ1 + 0.01; z += BU) balc.push(z);
  const wins2 = [];
  for (let z = -54.5; z <= 33; z += 2.6) { const grp = Math.floor((z + 54.5) / 2.6) % 5; if (grp !== 4) wins2.push(z); }
  const wins = wins2.filter((z) => z < BZ0 - 0.6 || z > BZ1 + 0.6);
  // 下排圆舷窗：与上排窗对齐（每扇窗下面一个），节奏统一、不显乱
  const rr = (g, x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  const map = canvasTex(W, H, (g) => {
    const grd = g.createLinearGradient(0, Y(1.6), 0, Y(-3.55));
    grd.addColorStop(0, '#1a2c58'); grd.addColorStop(1, '#122046');
    g.fillStyle = grd; g.fillRect(0, 0, W, H);
    g.fillStyle = '#16181d'; g.fillRect(0, Y(-3.55), W, Y(-4.3) - Y(-3.55));
    g.fillStyle = '#7a2420'; g.fillRect(0, Y(-4.3), W, H - Y(-4.3));
    g.fillStyle = '#f3f1ea'; g.fillRect(0, Y(-0.36), W, Y(-0.48) - Y(-0.36));
    g.fillStyle = '#caa45a'; g.fillRect(0, Y(-0.6), W, Y(-0.65) - Y(-0.6));
    // 细微的钢板接缝
    g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = Math.max(1, W / 8192 * 2);
    for (let z = -60; z < 74; z += 9) { g.beginPath(); g.moveTo(X(z), Y(-0.7)); g.lineTo(X(z), Y(-3.5)); g.stroke(); }
    g.beginPath(); g.moveTo(0, Y(-2.9)); g.lineTo(W, Y(-2.9)); g.stroke();
    // 舷窗
    const ww = X(0.8) - X(0), wh = Y(-1.7) - Y(-1.15);
    for (const z of wins) {
      const x = X(z) - ww / 2, y = Y(-1.15);
      g.fillStyle = '#9aa6b8'; rr(g, x - ww * 0.08, y - wh * 0.1, ww * 1.16, wh * 1.2, wh * 0.35); g.fill();
      const gg = g.createLinearGradient(0, y, 0, y + wh); gg.addColorStop(0, '#4f6a86'); gg.addColorStop(0.45, '#1b2a3b'); gg.addColorStop(1, '#0d1620');
      g.fillStyle = gg; rr(g, x, y, ww, wh, wh * 0.3); g.fill();
    }
    // 阳台带
    {
      const yT = Y(BT), yB = Y(BB), px = X(1) - X(0), py = Y(0) - Y(1);
      g.fillStyle = '#0d1828'; g.fillRect(X(BZ0), yT, X(BZ1) - X(BZ0), yB - yT);
      for (const z0 of balc) {
        // 阳台顶（挑檐阴影）
        const sh = g.createLinearGradient(0, yT, 0, yT + 0.25 * py); sh.addColorStop(0, '#05090f'); sh.addColorStop(1, '#16243a');
        g.fillStyle = sh; g.fillRect(X(z0), yT, BU * px, 0.25 * py);
        // 落地玻璃门（两扇，中间竖梃）
        const gx = X(z0 + 0.45), gw = (BU - 0.75) * px, gy = Y(-1.0), gh = Y(-1.98) - Y(-1.0);
        const gg = g.createLinearGradient(0, gy, 0, gy + gh); gg.addColorStop(0, '#6f8aa3'); gg.addColorStop(0.3, '#2c425a'); gg.addColorStop(1, '#0b1520');
        g.fillStyle = gg; g.fillRect(gx, gy, gw, gh);
        g.fillStyle = 'rgba(255,255,255,0.07)'; g.beginPath(); g.moveTo(gx + gw * 0.12, gy); g.lineTo(gx + gw * 0.36, gy); g.lineTo(gx + gw * 0.18, gy + gh); g.lineTo(gx, gy + gh); g.lineTo(gx, gy + gh * 0.55); g.fill();
        g.fillStyle = '#8d98a6'; g.fillRect(gx + gw / 2 - 0.025 * px, gy, 0.05 * px, gh); g.fillRect(gx, gy, gw, 0.04 * py);
        // 玻璃栏板 + 不锈钢扶手
        g.fillStyle = 'rgba(170,205,220,0.22)'; g.fillRect(X(z0), Y(-1.5), BU * px, Y(-1.98) - Y(-1.5));
        g.fillStyle = '#c9ced4'; g.fillRect(X(z0), Y(-1.47), BU * px, 0.05 * py);
        for (let k = 1; k < 3; k++) g.fillRect(X(z0 + k * BU / 3) - 0.015 * px, Y(-1.5), 0.03 * px, Y(-1.98) - Y(-1.5));
        // 白色隔板
        const dg = g.createLinearGradient(X(z0), 0, X(z0 + 0.2), 0); dg.addColorStop(0, '#f3f2ec'); dg.addColorStop(1, '#c9ccd0');
        g.fillStyle = dg; g.fillRect(X(z0), yT, 0.2 * px, yB - yT);
      }
      g.fillStyle = '#f3f2ec'; g.fillRect(X(BZ1), yT, 0.2 * px, yB - yT);
      // 阳台楼板前沿 + 顶上的白色压檐
      g.fillStyle = '#eeeee8'; g.fillRect(X(BZ0), Y(-1.98), X(BZ1 + 0.2) - X(BZ0), Y(BB) - Y(-1.98));
      g.fillStyle = '#f3f1ea'; g.fillRect(X(BZ0), yT - 0.05 * py, X(BZ1 + 0.2) - X(BZ0), 0.06 * py);
    }
    // 下面一排圆舷窗（船员舱）
    const pr = (Y(-2.84) - Y(-2.5)) / 2;
    for (const z of wins2) {
      const cx = X(z), cy = Y(-2.67);
      g.fillStyle = '#a3aebf'; g.beginPath(); g.arc(cx, cy, pr * 1.28, 0, 7); g.fill();
      const gg = g.createRadialGradient(cx - pr * 0.3, cy - pr * 0.4, pr * 0.1, cx, cy, pr);
      gg.addColorStop(0, '#5a7896'); gg.addColorStop(1, '#0d1620');
      g.fillStyle = gg; g.beginPath(); g.arc(cx, cy, pr, 0, 7); g.fill();
    }
    // 船首侧推标志（圆圈里一个叉）
    for (const z of [63.5]) {
      const cx = X(z), cy = Y(-3.0), r = (Y(-3.4) - Y(-3.0));
      g.strokeStyle = '#f3f1ea'; g.lineWidth = r * 0.18; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke();
      g.beginPath(); g.moveTo(cx - r * 0.6, cy - r * 0.6); g.lineTo(cx + r * 0.6, cy + r * 0.6); g.moveTo(cx + r * 0.6, cy - r * 0.6); g.lineTo(cx - r * 0.6, cy + r * 0.6); g.stroke();
    }
    // 吃水标尺
    g.fillStyle = '#f3f1ea'; g.font = `bold ${Math.round(H * 0.035)}px ${FONT}`; g.textAlign = 'center';
    for (const z of [-57.5, 66.5]) for (let k = 0; k < 4; k++) g.fillText(String(8 - k * 2), X(z), Y(-2.2 - k * 0.45));
  });
  const emis = canvasTex(W, H, (g) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    const ww = X(0.8) - X(0), wh = Y(-1.7) - Y(-1.15);
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const z of wins) {
      if (rnd() < 0.3) continue;
      const warm = rnd();
      g.fillStyle = warm < 0.7 ? '#ffcf8a' : (warm < 0.9 ? '#ffe7c2' : '#b9d4ff');
      g.globalAlpha = 0.6 + rnd() * 0.4;
      rr(g, X(z) - ww / 2, Y(-1.15), ww, wh, wh * 0.3); g.fill();
    }
    // 阳台门：大部分亮着暖光（窗帘半拉的用渐变），栏板挡住的下半截稍暗
    for (const z0 of balc) {
      if (rnd() < 0.28) continue;
      const gx = X(z0 + 0.45), gw = X(z0 + BU - 0.3) - gx, gy = Y(-1.0), gh = Y(-1.98) - Y(-1.0);
      const warm = rnd();
      const c = warm < 0.75 ? [255, 205, 140] : (warm < 0.92 ? [255, 228, 190] : [190, 212, 255]);
      const a = 0.55 + rnd() * 0.4;
      const gr = g.createLinearGradient(0, gy, 0, gy + gh);
      gr.addColorStop(0, `rgba(${c},${a * 0.75})`); gr.addColorStop(0.45, `rgba(${c},${a})`); gr.addColorStop(1, `rgba(${c},${a * 0.6})`);
      g.globalAlpha = 1; g.fillStyle = gr;
      if (rnd() < 0.4) { g.fillRect(gx, gy, gw * 0.5, gh); g.globalAlpha = 0.35; g.fillRect(gx + gw * 0.5, gy, gw * 0.5, gh); }
      else g.fillRect(gx, gy, gw, gh);
      g.globalAlpha = 1;
    }
    const pr = (Y(-2.84) - Y(-2.5)) / 2;
    for (const z of wins2) {
      if (rnd() < 0.55) continue;
      g.fillStyle = rnd() < 0.8 ? '#ffd39a' : '#cfe0ff'; g.globalAlpha = 0.45 + rnd() * 0.4;
      g.beginPath(); g.arc(X(z), Y(-2.67), pr, 0, 7); g.fill();
    }
    g.globalAlpha = 1;
  });
  for (const t of [map, emis]) { t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true; }
  return { map, emis };
}

/** 贴合船壳曲面的贴花（船名） */
function hullDecal(tex, side, z0, z1, y0, y1, material) {
  const nx = 32, ny = 4, pos = [], uv = [], idx = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const z = z0 + (z1 - z0) * i / nx, y = y0 + (y1 - y0) * j / ny;
    pos.push(side * (hullHalfWidthAt(z, sOf(y)) + 0.035), y, z);
    uv.push(side > 0 ? 1 - i / nx : i / nx, j / ny);
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i; idx.push(a, a + 1, a + nx + 1, a + 1, a + nx + 2, a + nx + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, material); m.renderOrder = 1; scene.add(m); return m;
}

/** 沿闭合折线的细圆管（每个点一圈 radial 个顶点，法线朝外） */
function ringTube(pts, r, radial) {
  const n = pts.length, pos = [], nrm = [], idx = [];
  const t = new V3(), side = new V3(), up = new V3(), q = new V3();
  for (let i = 0; i < n; i++) {
    t.subVectors(pts[(i + 1) % n], pts[(i - 1 + n) % n]).normalize();
    side.set(t.z, 0, -t.x).normalize(); up.crossVectors(t, side).normalize();
    for (let j = 0; j < radial; j++) {
      const a = j / radial * Math.PI * 2;
      q.copy(side).multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
      pos.push(pts[i].x + q.x * r, pts[i].y + q.y * r, pts[i].z + q.z * r); nrm.push(q.x, q.y, q.z);
    }
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < radial; j++) {
    const i1 = (i + 1) % n, j1 = (j + 1) % radial;
    const a = i * radial + j, b = i1 * radial + j, c = i1 * radial + j1, d = i * radial + j1;
    idx.push(a, d, b, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx); return g;
}

function buildHull() {
  const nSide = HIGH ? 120 : 64;
  const levels = [0, -0.35, -0.9, -1.6, -2.3, -3.0, -3.5, -3.8, -4.3, -5.0, -5.8, -6.6, -7.3, -7.9, -8.4, -8.8, -9.1, -9.3, KEEL];
  const rings = [hullRing(0, 0, nSide, (z) => sheerY(z))];
  for (const y of levels) rings.push(hullRing(sOf(y), y, nSide));
  const geo = loft(rings, { capBottom: true, uv: (p) => [(p[2] - UZ0) / (UZ1 - UZ0), clamp((p[1] - UY0) / (UY1 - UY0), 0, 1)] });
  const tex = hullTextures();
  const MatC = HIGH ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  const hullMat = new MatC({ map: tex.map, emissiveMap: tex.emis, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.36, metalness: 0.12, side: THREE.DoubleSide, ...(HIGH ? { clearcoat: 0.6, clearcoatRoughness: 0.14 } : {}) });
  nightFx.push((n) => { hullMat.emissiveIntensity = n ? 1.25 : 0; });
  const hull = addMesh(geo, hullMat, 0, 0, 0, { cam: true });
  hull.receiveShadow = true;
  M.hull = hullMat;

  // 船头舷墙内侧：白色内衬（不然从甲板上看到的是船壳外面的深蓝涂装）
  {
    const pos = [], idx = [];
    const zs = []; for (let z = 24; z <= 71.6; z += HIGH ? 0.4 : 0.8) zs.push(z); zs.push(71.9);
    for (const sx of [1, -1]) {
      const base = pos.length / 3;
      for (const z of zs) {
        const w = Math.max(0.02, hullHalfWidthAt(z, 0) - 0.05);
        pos.push(sx * w, 0.0, z, sx * w, sheerY(z) - 0.01, z);
      }
      for (let i = 0; i < zs.length - 1; i++) {
        const a = base + i * 2, b = a + 2;
        if (sx < 0) idx.push(a, a + 1, b, b, a + 1, b + 1); else idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    putF({ cast: false }, g, M.bulwark, 0, 0, 0);
  }
  // 舷边白色压条（沿舷弧一圈）
  //   直接沿船体顶圈的放样点走（点已经在弯处加密），不再用 700 段的 TubeGeometry
  const top = rings[0].map((p) => { const l = Math.hypot(p[0], 0) || 1; return new V3(p[0] + (p[0] / l) * 0.03, p[1] + 0.02, p[2]); });
  put(ringTube(top, 0.075, 6), M.hullWhite, 0, 0, 0);

  // 1 层露天甲板地板（形状不变：玩家走路靠它）
  const fg = new THREE.ShapeGeometry(hullShape(-1), 32); fg.rotateX(-Math.PI / 2);
  putF({ walk: true, cam: true, cast: false }, fg, M.teak, 0, 0.02, 0);

  // 船名：两舷靠船头（金色字，夜里被泛光照亮）+ 船尾
  const nameTex = canvasTex(2048, 256, (g, w, h) => {
    g.font = `900 170px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = 8; g.shadowOffsetY = 4;
    const grd = g.createLinearGradient(0, 40, 0, 220); grd.addColorStop(0, '#f6dc96'); grd.addColorStop(0.55, '#d3a64f'); grd.addColorStop(1, '#a9792c');
    g.fillStyle = grd; g.fillText('海 风 号', w * 0.3, h / 2 + 6);
    g.font = `700 112px Georgia, "Times New Roman", serif`; g.fillText('SEABREEZE', w * 0.72, h / 2 + 10);
  });
  const nameMat = new THREE.MeshStandardMaterial({ map: nameTex, transparent: true, roughness: 0.3, metalness: 0.7, emissive: 0xffe2a8, emissiveMap: nameTex, emissiveIntensity: 0, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  nightFx.push((n) => { nameMat.emissiveIntensity = n ? 0.55 : 0; });
  hullDecal(nameTex, 1, 37, 55, -2.75, -0.95, nameMat);
  hullDecal(nameTex, -1, 37, 55, -2.75, -0.95, nameMat);
  const sternTex = canvasTex(2048, 448, (g, w, h) => {
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const gold = (y0, y1) => { const grd = g.createLinearGradient(0, y0, 0, y1); grd.addColorStop(0, '#fbe7aa'); grd.addColorStop(0.55, '#e2b862'); grd.addColorStop(1, '#c08d3e'); return grd; };
    g.lineJoin = 'round';
    // 主名：大号金字 + 深色描边（和深蓝船壳拉开对比）
    g.font = `900 228px ${FONT}`;
    g.strokeStyle = 'rgba(8,14,30,0.85)'; g.lineWidth = 14; g.strokeText('海风号', w / 2, h * 0.29);
    g.fillStyle = gold(40, 250); g.fillText('海风号', w / 2, h * 0.29);
    // 细金线分隔
    g.fillStyle = '#e2b862'; g.fillRect(w * 0.27, h * 0.57, w * 0.46, 6);
    // 副标题：船名英文 + 船籍港 —— 用奶白色（比金色在深蓝底上亮得多），字大、笔画粗
    g.font = `800 150px ${FONT}`;
    const sub = 'SEABREEZE · 青岛';
    if ('letterSpacing' in g) g.letterSpacing = '6px';
    g.strokeStyle = 'rgba(8,14,30,0.95)'; g.lineWidth = 16; g.strokeText(sub, w / 2, h * 0.8);
    g.fillStyle = '#f6efdc'; g.fillText(sub, w / 2, h * 0.8);
  });
  // 船尾大多数时候在阴影里：金属感调低、白天也带一点自发光，字才读得清
  const sternMat = nameMat.clone(); sternMat.map = sternTex; sternMat.emissiveMap = sternTex;
  sternMat.metalness = 0.25; sternMat.roughness = 0.45; sternMat.emissive.set(0xffffff);
  nightFx.push((n) => { sternMat.emissiveIntensity = n ? 0.6 : 0.18; });
  {
    const nx = 12, ny = 6, pos = [], uv = [], idx = [];
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const x = -5.5 + 11 * i / nx, y = -3.05 + 2.4 * j / ny;
      pos.push(x, y, sternZAt(sOf(y)) - 0.04); uv.push((5.5 - x) / 11, j / ny);
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i; idx.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, sternMat); m.renderOrder = 1; scene.add(m);
  }

  // 锚 + 锚链筒（两舷船头）
  buildAnchors();
  // 告诉海面：水线轮廓（泡沫、船首浪按它画）
  setHullProfile((z) => hullHalfWidthAt(z, S_WL), { bowTip: 72 - rake(S_WL), stern: sternZAt(S_WL) });
}

function buildAnchors() {
  const steel = M.iron;
  const flukeShape = new THREE.Shape();
  flukeShape.moveTo(0, 0); flukeShape.lineTo(0.62, 0.18); flukeShape.lineTo(0.7, 0.55); flukeShape.lineTo(0.18, 0.2); flukeShape.lineTo(0, 0.12);
  const flukeG = new THREE.ExtrudeGeometry(flukeShape, { depth: 0.12, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1 });
  flukeG.translate(0, 0, -0.06);
  for (const side of [-1, 1]) {
    const z = 61.5, y = -1.25;
    const w = hullHalfWidthAt(z, sOf(y));
    const dw = hullHalfWidthAt(z + 0.5, sOf(y)) - hullHalfWidthAt(z - 0.5, sOf(y));
    const g = new THREE.Group();
    g.position.set(side * (w + 0.06), y, z);
    g.rotation.y = side * (Math.PI / 2) - side * Math.atan(dw) * 1;    // 本地 +z 朝船外
    // 锚链筒口
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.11, 10, 24), steel); g.add(ring);
    const hole = new THREE.Mesh(new THREE.CircleGeometry(0.45, 20), mat(0x05070a, { roughness: 1 })); hole.position.z = -0.02; g.add(hole);
    // 锚：锚杆 + 锚冠 + 两个锚爪
    const anchor = new THREE.Group(); anchor.position.set(0, -0.35, 0.22); g.add(anchor);
    const shank = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.7, 0.2), steel); shank.position.y = -0.75; anchor.add(shank);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.5, 12), steel); crown.rotation.z = Math.PI / 2; crown.position.y = -1.6; anchor.add(crown);
    for (const sx of [-1, 1]) { const f = new THREE.Mesh(flukeG, steel); f.scale.set(sx, 1, 1); f.position.set(sx * 0.12, -1.72, 0); f.rotation.z = sx * 0.15; anchor.add(f); }
    const shackle = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.04, 8, 14), steel); shackle.position.y = 0.12; anchor.add(shackle);
    putObject(g);
  }
}

// ---------- 船尾旗 ----------
function buildFlag() {
  const tex = canvasTex(512, 320, (g, w, h) => {
    g.fillStyle = '#1b3a73'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ffffff'; g.lineWidth = 26; g.beginPath();
    for (let x = 0; x <= w; x += 4) g.lineTo(x, h * 0.64 + Math.sin(x / w * Math.PI * 2) * 26);
    g.stroke();
    g.strokeStyle = '#5fb7e6'; g.lineWidth = 10; g.beginPath();
    for (let x = 0; x <= w; x += 4) g.lineTo(x, h * 0.8 + Math.sin(x / w * Math.PI * 2 + 0.8) * 18);
    g.stroke();
    const sg = g.createRadialGradient(w * 0.28, h * 0.32, 4, w * 0.28, h * 0.32, 52); sg.addColorStop(0, '#ffe58a'); sg.addColorStop(1, '#f5b93a');
    g.fillStyle = sg; g.beginPath(); g.arc(w * 0.28, h * 0.32, 46, 0, 7); g.fill();
  });
  // 旗杆向船尾外倾一点
  // 艉旗杆装在船尾外板上，向后外倾
  put(new THREE.CylinderGeometry(0.035, 0.055, 5, 10), M.steel, 0, 2.8, -60.48, -0.173, 0, 0);
  put(new THREE.SphereGeometry(0.08, 12, 8), M.gold, 0, 5.34, -60.92);
  put(boxG(0.22, 0.5, 0.12), M.steel, 0, 0.35, -60.08);
  const geo = new THREE.PlaneGeometry(2.4, 1.5, 20, 8);
  geo.translate(1.2, 0, 0);
  const f = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.85 }));
  f.position.set(0, 4.55, -60.8); f.rotation.y = Math.PI / 2; f.castShadow = true;
  scene.add(f);
  const base = geo.attributes.position.array.slice();
  let acc = 0;
  onUpdate((dt, t) => {
    acc += dt; if (!HIGH && acc < 1 / 20) return; acc = 0;
    if (!HIGH && camera.position.distanceToSquared(f.position) > 70 * 70) return;   // 手机：离船尾旗很远时不飘（几个像素大，省掉每次重算法线）
    const a = geo.attributes.position;
    if (!HIGH) {
      // 手机：法线直接按波形求导算（不调 computeVertexNormals：每次要遍历所有三角形还会产生垃圾）
      const pa = a.array, na = geo.attributes.normal.array;
      for (let i = 0; i < a.count; i++) {
        const x = base[i * 3], y = base[i * 3 + 1], u = x * 2.6 - t * 7, w = y * 3 + t * 5;
        pa[i * 3 + 2] = Math.sin(u) * 0.11 * x + Math.sin(w) * 0.03 * x;
        const dx = Math.cos(u) * 0.286 * x + Math.sin(u) * 0.11 + Math.sin(w) * 0.03, dy = Math.cos(w) * 0.09 * x, l = 1 / Math.sqrt(dx * dx + dy * dy + 1);
        na[i * 3] = -dx * l; na[i * 3 + 1] = -dy * l; na[i * 3 + 2] = l;
      }
      a.needsUpdate = true; geo.attributes.normal.needsUpdate = true;
      return;
    }
    for (let i = 0; i < a.count; i++) { const x = base[i * 3]; a.setZ(i, Math.sin(x * 2.6 - t * 7) * 0.11 * x + Math.sin(base[i * 3 + 1] * 3 + t * 5) * 0.03 * x); }
    a.needsUpdate = true; geo.computeVertexNormals();
  });
}

// ---------- 灯光光晕（航行灯等，夜里亮） ----------
let glowTex = null;
function glowSprite(color, x, y, z, size = 1.6, dayOpacity = 0) {
  if (!glowTex) glowTex = canvasTex(128, 128, (g, w) => { const r = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.18, 'rgba(255,255,255,0.55)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, w, w); });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: dayOpacity, toneMapped: false }));
  s.position.set(x, y, z); s.scale.set(size, size, 1); scene.add(s);
  nightFx.push((n) => { s.material.opacity = n ? 1 : dayOpacity; });
  return s;
}
function navLight(color, x, y, z) {
  const lens = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.2, toneMapped: false });
  nightFx.push((n) => { lens.emissiveIntensity = n ? 6 : 0.35; });
  addMesh(new THREE.CylinderGeometry(0.11, 0.11, 0.26, 12), lens, x, y, z, { cast: false });
  addMesh(new THREE.CylinderGeometry(0.15, 0.15, 0.05, 12), M.dark, x, y + 0.155, z, { cast: false });
  glowSprite(color, x, y, z, 2.2, 0);
  // 远处也要看得见：一个不随距离缩小的小光点（只在夜里）
  const far = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, toneMapped: false, sizeAttenuation: false }));
  far.position.set(x, y, z); far.scale.set(0.022, 0.022, 1); scene.add(far);
  // 白天不切 visible（只把透明度调到 0）：开局预热只编译可见物体，若白天隐藏，第一次入夜会现编译着色器卡一下
  nightFx.push((n) => { far.material.opacity = n ? 0.9 : 0; });
}

// ============================================================
//  1 层外壳：外墙、窗、门框、船尾/船头甲板细节
// ============================================================
function roundRect(w, h, r) {
  const s = new THREE.Shape(); const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
/** 外墙大窗：外侧深色反光玻璃（夜里透出暖光）+ 窗框；inner=true 时室内一侧也有玻璃+窗框 */
function buildWindows(list) {
  const W = 2.2, H = 1.2;
  const fs = roundRect(W + 0.18, H + 0.18, 0.2); fs.holes.push(roundRect(W, H, 0.13));
  const frameG = new THREE.ExtrudeGeometry(fs, { depth: 0.07, bevelEnabled: false, curveSegments: 4 }); frameG.translate(0, 0, -0.035);
  const glassG = new THREE.ShapeGeometry(roundRect(W, H, 0.13), 4);
  const outs = [], ins = [];
  for (const w of list) { outs.push(w); if (w.inner) ins.push(w); }
  const mk = (geo, material, arr, off, flip, cast) => {
    const im = new THREE.InstancedMesh(geo, material, arr.length);
    const o = new THREE.Object3D();
    arr.forEach((w, i) => {
      const nx = Math.sin(w.ry), nz = Math.cos(w.ry);
      o.position.set(w.x + nx * off, w.y, w.z + nz * off); o.rotation.set(0, w.ry + (flip ? Math.PI : 0), 0); o.updateMatrix();
      im.setMatrixAt(i, o.matrix);
    });
    im.castShadow = cast; im.receiveShadow = true; scene.add(im); return im;
  };
  mk(frameG, M.hullWhite, outs, 0.22, false, false);
  mk(glassG, M.window, outs, 0.205, false, false);
  if (ins.length) {
    mk(frameG, M.wall, ins, -0.22, true, false);
    mk(glassG, M.winIn, ins, -0.205, true, false);
  }
}

function buildDeck1Shell() {
  const H = CEIL;
  // 外墙：酒吧 + 球房段（z -44..6）；客房段由 cabins.js 负责（落地窗）
  wallX(-13.7, -44, 6, 0, H, 0.4, M.wall);
  wallX(13.7, -44, 6, 0, H, 0.4, M.wall);
  wallZ(DOORS.sternToBar.z, -13.9, 13.9, 0, H, 0.4, M.wall, [[DOORS.sternToBar.x1, DOORS.sternToBar.x2]]);
  wallZ(DOORS.cabinsToBow.z, -13.9, 13.9, 0, H, 0.4, M.wall, [[DOORS.cabinsToBow.x1, DOORS.cabinsToBow.x2]]);
  // 隔墙：酒吧|球房（z=-24.5），球房|客房（z=6）
  wallZ(DOORS.barToSnooker.z, -13.5, 13.5, 0, H, 0.25, M.wallInt, [[DOORS.barToSnooker.x1, DOORS.barToSnooker.x2]]);
  wallZ(DOORS.snookerToCabins.z, -13.5, 13.5, 0, H, 0.25, M.wallInt, [[DOORS.snookerToCabins.x1, DOORS.snookerToCabins.x2]]);
  // 窗：两舷（内外都有），船尾墙 / 船头墙（只有外侧）
  const wins = [];
  for (const z of [-41.2, -37.6, -34.0, -30.4, -26.8, -21.6, -18.0, -14.4, -10.8, -7.2, -3.6, 0, 3.4]) {
    wins.push({ x: 13.7, y: 1.9, z, ry: Math.PI / 2, inner: true }, { x: -13.7, y: 1.9, z, ry: -Math.PI / 2, inner: true });
  }
  for (const x of [-6.2, 5.2, 8.6]) wins.push({ x, y: 1.9, z: -44, ry: Math.PI });
  for (const x of [-8.6, -5.2, 5.2, 8.6]) wins.push({ x, y: 1.9, z: 40, ry: 0 });
  buildWindows(wins);
  // 门框（深色木）：门框比墙厚（外墙各凸出 5cm、隔墙各凸出 12.5cm），
  //  所以门框本身也要挡人（solid）、挡镜头（cam）——否则贴墙走到门口时胳膊插进门框，
  //  镜头被墙推回来时会停在门框里面 / 从门框侧面穿过去。
  const frame = pbr('darkwood', { tile: 1 });
  for (const d of [DOORS.sternToBar, DOORS.barToSnooker, DOORS.snookerToCabins, DOORS.cabinsToBow]) {
    for (const x of [d.x1, d.x2]) sBox(0.12, 2.7, 0.5, frame, x, 0, d.z, { cast: false, solid: true, cam: true });
    sBox(d.x2 - d.x1 + 0.24, 0.12, 0.5, frame, (d.x1 + d.x2) / 2, 2.7, d.z, { cast: false, cam: true });
  }
  // 露天一侧外墙：不锈钢踢脚板 + 一条浅灰分色线（让大白墙有层次）
  for (const [z, sz] of [[-44, -1], [40, 1]]) {
    const zf = z + sz * 0.21;
    for (const [a, b] of [[-13.9, DOORS.sternToBar.x1 - 0.06], [DOORS.sternToBar.x2 + 0.06, 13.9]]) {
      put(boxG(b - a, 0.16, 0.025), M.steel, (a + b) / 2, 0.08, zf);
      put(boxG(b - a, 0.035, 0.02), M.trim, (a + b) / 2, 3.25, zf);
    }
  }
  // 船尾门上方的白色雨棚 + 拉杆 + 筒灯
  {
    const cz = -44.2 - 0.7;
    const sh = roundRect(5.6, 1.4, 0.35);
    const cg = new THREE.ExtrudeGeometry(sh, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2, curveSegments: 6 });
    cg.rotateX(-Math.PI / 2);
    putF({ cam: true }, cg, M.hullWhite, 0, 3.02, cz);
    for (const sx of [-1, 1]) {
      const a = new V3(sx * 2.3, 4.2, -44.2), b = new V3(sx * 2.3, 3.14, -45.45);
      const L = a.distanceTo(b);
      put(new THREE.CylinderGeometry(0.018, 0.018, L, 6), M.steel, sx * 2.3, (a.y + b.y) / 2, (a.z + b.z) / 2, Math.atan2(a.z - b.z, a.y - b.y), 0, 0);
      put(boxG(0.12, 0.12, 0.04), M.steel, sx * 2.3, 4.14, -44.22);
    }
    const dlg = new THREE.CylinderGeometry(0.09, 0.09, 0.02, 14);
    for (const x of [-1.6, 0, 1.6]) put(dlg, M.lamp, x, 2.985, cz);
  }
  // 外墙壁灯（船尾墙、船头墙门两侧）
  const sconce = new THREE.CylinderGeometry(0.1, 0.13, 0.32, 14);
  for (const [x, z, ry] of [[-3, -44.25, 0], [3, -44.25, 0], [-3, 40.25, 0], [3, 40.25, 0]]) {
    put(sconce, M.lamp, x, 2.45, z);
    put(new THREE.CylinderGeometry(0.14, 0.14, 0.03, 14), M.steel, x, 2.62, z);
  }
  // 1 层天花里泳池池底的“下沉吊顶”外包（白色），区域模块可以在下面挂灯
  const sof = POOL_SOFFIT;
  sBox(sof.x2 - sof.x1, 0.06, sof.z2 - sof.z1, M.ceiling, (sof.x1 + sof.x2) / 2, sof.y - 0.06, (sof.z1 + sof.z2) / 2, { cam: true, cast: false });
  for (const [w, d, x, z] of [[sof.x2 - sof.x1, 0.1, (sof.x1 + sof.x2) / 2, sof.z1], [sof.x2 - sof.x1, 0.1, (sof.x1 + sof.x2) / 2, sof.z2], [0.1, sof.z2 - sof.z1, sof.x1, (sof.z1 + sof.z2) / 2], [0.1, sof.z2 - sof.z1, sof.x2, (sof.z1 + sof.z2) / 2]])
    sBox(w, CEIL - sof.y, d, M.ceiling, x, sof.y, z, { cam: true, cast: false });

  // 露天栏杆：船尾平台、船头
  railSeg(-13.9, -59.9, 13.9, -59.9, 0);
  railSeg(-13.9, -60, -13.9, -44, 0);
  railSeg(13.9, -60, 13.9, -44, 0);
  const bow = [];
  for (let i = 0; i <= 18; i++) { const z = 40 + (72 - 40) * (i / 18); bow.push([Math.max(0, hullHalfWidth(z) - 0.15), Math.min(z, 71.6)]); }
  railLine(bow, 0); railLine(bow.map(([x, z]) => [-x, z]), 0);
  buildFlag();
  buildBowDeck();
  buildSternDeck();
  // 彩蛋：船头站上去张开双臂
  const plaqueTex = canvasTex(512, 512, (g, w) => {
    const c = w / 2;
    g.fillStyle = '#c9a35a'; g.beginPath(); g.arc(c, c, c, 0, 7); g.fill();
    g.strokeStyle = '#8a6a2e'; g.lineWidth = 10; g.beginPath(); g.arc(c, c, c - 22, 0, 7); g.stroke();
    g.fillStyle = '#7d5d24';
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2, L = i % 2 ? c * 0.45 : c * 0.78; g.save(); g.translate(c, c); g.rotate(a); g.beginPath(); g.moveTo(0, -L); g.lineTo(18, 0); g.lineTo(0, L * 0.1); g.lineTo(-18, 0); g.closePath(); g.fill(); g.restore(); }
    g.font = `bold 46px ${FONT}`; g.textAlign = 'center'; g.fillStyle = '#5a4219'; g.fillText('北', c, 92);
  });
  // 罗盘铜牌就在船尖前面：站上去的位置
  put(new THREE.CylinderGeometry(0.6, 0.6, 0.04, 40, 1, true), M.gold, 0, 0.04, BOW_P.z - 0.05);
  const plaque = new THREE.CircleGeometry(0.6, 40); plaque.rotateX(-Math.PI / 2);
  putF({ cast: false }, plaque, new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.3, metalness: 0.85 }), 0, 0.061, BOW_P.z - 0.05, 0, Math.PI, 0);
  addInteract({ x: 0, y: 0, z: 68.6, r: 2.8, label: '站上船头，张开双臂', action: goBow, when: () => getMode() === 'walk' });
}

/** 船头甲板：缆桩、锚机、锚链、导缆孔、缆绳卷、甲板地灯 */
function buildBowDeck() {
  // 双柱缆桩（带帽檐），位置和碰撞盒不变
  const bitt = new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(0.27, 0), new THREE.Vector2(0.25, 0.06), new THREE.Vector2(0.22, 0.1), new THREE.Vector2(0.21, 0.48), new THREE.Vector2(0.29, 0.52), new THREE.Vector2(0.29, 0.58), new THREE.Vector2(0, 0.58)], 20);
  for (const [x, z] of [[-4.5, 48], [4.5, 48], [-3.2, 58], [3.2, 58]]) {
    put(bitt, M.iron, x - 0.36, 0.03, z); put(bitt, M.iron, x + 0.36, 0.03, z);
    put(boxG(1.4, 0.08, 0.62), M.iron, x, 0.06, z);
    addCollider(x - 0.7, x + 0.7, 0, 0.6, z - 0.3, z + 0.3);
  }
  // 锚机：底座、链轮、卷筒、刹车带、电机罩、绞缆筒（两台）
  const gyp = new THREE.CylinderGeometry(0.62, 0.62, 0.32, 22);
  const drum = new THREE.CylinderGeometry(0.42, 0.42, 0.5, 20);
  const band = new THREE.TorusGeometry(0.64, 0.05, 6, 24);
  const head = new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(0.36, 0), new THREE.Vector2(0.24, 0.1), new THREE.Vector2(0.22, 0.32), new THREE.Vector2(0.34, 0.4), new THREE.Vector2(0, 0.4)], 18);
  for (const sx of [-1, 1]) {
    const x = sx * 2.2, z = 53;
    put(boxG(1.6, 0.38, 1.4), M.machine, x, 0.19, z);
    put(gyp, M.iron, x - sx * 0.1, 0.78, z, 0, 0, Math.PI / 2);
    put(band, M.steel, x - sx * 0.32, 0.78, z, 0, Math.PI / 2, 0);
    put(drum, M.machine, x + sx * 0.35, 0.78, z, 0, 0, Math.PI / 2);
    put(head, M.machine, x + sx * 0.6, 0.78, z, 0, 0, -sx * Math.PI / 2);
    put(boxG(0.5, 0.55, 0.7), M.machine, x, 0.38 + 0.27, z - 0.55);
    for (const dz of [-0.45, 0.45]) put(boxG(0.12, 0.62, 0.16), M.machine, x - sx * 0.1, 0.38 + 0.3, z + dz);
    addCollider(sx * 2.2 - 0.9, sx * 2.2 + 0.9, 0, 1.4, 52.2, 53.8);
  }
  // 锚链：从链轮到甲板上的锚链管（InstancedMesh 交替转 90°）
  const linkG = new THREE.TorusGeometry(0.1, 0.035, 6, 12); linkG.scale(1, 1.55, 1);
  const links = [];
  for (const sx of [-1, 1]) {
    const a = new V3(sx * 2.1, 0.5, 53.55), b = new V3(sx * 3.9, 0.07, 61.6);
    const L = a.distanceTo(b), n = Math.floor(L / 0.27);
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    for (let i = 0; i <= n; i++) {
      const k = i / n; const p = a.clone().lerp(b, k); p.y = Math.max(0.07, lerp(a.y, b.y, Math.min(1, k * 3.5)));
      links.push({ p, yaw, roll: i % 2 ? Math.PI / 2 : 0 });
    }
    put(new THREE.CylinderGeometry(0.32, 0.38, 0.14, 18), M.iron, b.x, 0.07, b.z + 0.25);
    put(boxG(0.5, 0.2, 0.9), M.iron, sx * 3.4, 0.1, 59.6, 0, yaw);   // 制链器
  }
  const lim = new THREE.InstancedMesh(linkG, M.iron, links.length);
  const o = new THREE.Object3D();
  links.forEach((l, i) => { o.position.copy(l.p); o.rotation.set(Math.PI / 2, 0, 0); o.rotateOnWorldAxis(new V3(0, 1, 0), l.yaw); o.rotateY(l.roll); o.updateMatrix(); lim.setMatrixAt(i, o.matrix); });
  lim.castShadow = true; lim.receiveShadow = true; scene.add(lim);
  // 导缆孔（栏杆脚下）
  const chock = new THREE.TorusGeometry(0.2, 0.07, 8, 16);
  for (const z of [47, 57]) for (const sx of [-1, 1]) {
    const w = hullHalfWidth(z) - 0.35; const dw = hullHalfWidth(z + 0.5) - hullHalfWidth(z - 0.5);
    put(chock, M.iron, sx * w, 0.28, z, 0, sx * (Math.PI / 2 - Math.atan(dw)), 0);
    put(boxG(0.55, 0.22, 0.2), M.iron, sx * w, 0.11, z, 0, sx * (Math.PI / 2 - Math.atan(dw)), 0);
  }
  // 缆绳卷
  for (const [x, z] of [[-6.4, 50.5], [6.4, 50.5]]) {
    for (let k = 0; k < 4; k++) put(new THREE.TorusGeometry(0.42 - k * 0.07, 0.045, 6, 22), M.rope, x, 0.06 + k * 0.075, z, Math.PI / 2, 0, 0);
    addCollider(x - 0.5, x + 0.5, 0, 0.35, z - 0.5, z + 0.5);
  }
  // 救生圈（船头两侧栏杆上，船尾两侧）
  const ringTex = canvasTex(256, 32, (g, w, h) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#f4f1ea' : '#e8462a'; g.fillRect(i * w / 8, 0, w / 8, h); } });
  const ringMat = new THREE.MeshStandardMaterial({ map: ringTex, roughness: 0.6 });
  const ringG = new THREE.TorusGeometry(0.36, 0.1, 12, 32);
  const bw = hullHalfWidth(50) - 0.3, bry = Math.PI / 2 - Math.atan(hullHalfWidth(50.5) - hullHalfWidth(49.5));
  for (const [x, z, ry] of [[-13.75, -52, Math.PI / 2], [13.75, -52, -Math.PI / 2], [-bw, 50, -bry], [bw, 50, bry]]) {
    putF({ cast: false }, ringG, ringMat, x, 0.72, z, 0, ry, 0);
    put(boxG(0.06, 0.12, 0.06), M.steel, x, 1.12, z, 0, ry, 0);
  }
  // 甲板地灯（嵌在甲板里，夜里亮）
  const pts = [];
  for (let z = 44; z <= 64; z += 4) for (const sx of [-1, 1]) pts.push([sx * (hullHalfWidth(z) - 0.9), z]);
  for (const z of [44.5, 48.5, 60.5]) pts.push([0, z]);
  for (let x = -12; x <= 12; x += 4) pts.push([x, -59.2]);
  deckLights(pts);
}
function deckLights(pts) {
  const g = new THREE.CylinderGeometry(0.08, 0.1, 0.03, 14);
  const im = new THREE.InstancedMesh(g, M.lamp, pts.length);
  const o = new THREE.Object3D();
  pts.forEach(([x, z], i) => { o.position.set(x, 0.035, z); o.updateMatrix(); im.setMatrixAt(i, o.matrix); });
  im.castShadow = false; scene.add(im);
  const rim = new THREE.InstancedMesh(new THREE.TorusGeometry(0.1, 0.018, 6, 16), M.steel, pts.length);
  pts.forEach(([x, z], i) => { o.position.set(x, 0.04, z); o.rotation.set(Math.PI / 2, 0, 0); o.updateMatrix(); rim.setMatrixAt(i, o.matrix); });
  scene.add(rim);
}
/** 船尾平台：缆桩、绞缆机、艉灯 */
function buildSternDeck() {
  const bitt = new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(0.24, 0), new THREE.Vector2(0.19, 0.08), new THREE.Vector2(0.18, 0.44), new THREE.Vector2(0.26, 0.48), new THREE.Vector2(0.26, 0.53), new THREE.Vector2(0, 0.53)], 18);
  for (const x of [5.5, 11.2]) {
    put(bitt, M.iron, x - 0.32, 0.03, -58.85); put(bitt, M.iron, x + 0.32, 0.03, -58.85);
    put(boxG(1.25, 0.07, 0.55), M.iron, x, 0.055, -58.85);
    addCollider(x - 0.65, x + 0.65, 0, 0.6, -59.15, -58.55);
  }
  // 绞缆机（靠右舷墙）
  put(boxG(1.4, 0.3, 1.1), M.machine, 11.9, 0.15, -46.2);
  put(new THREE.CylinderGeometry(0.4, 0.4, 0.9, 20), M.machine, 11.9, 0.75, -46.2, 0, 0, Math.PI / 2);
  for (let k = 0; k < 5; k++) put(new THREE.TorusGeometry(0.42, 0.04, 6, 20), M.rope, 11.55 + k * 0.17, 0.75, -46.2, 0, Math.PI / 2, 0);
  addCollider(11.1, 12.7, 0, 1.3, -46.85, -45.55);
  sBox(0.3, 0.08, 0.26, M.steel, 0, 1.09, -60.0, { cast: false });   // 艉灯托架（架在扶手上）
  navLight(0xffffff, 0, 1.3, -60.08);   // 艉灯
}

// ============================================================
//  2 / 3 层外壳 + 上层建筑
// ============================================================
function buildDeck2Shell() {
  const y = DECK.d2;
  // 楼板（泳池处开孔）
  deckSlab(-14, 14, -44, POOL.z1, y);
  deckSlab(-14, POOL.x1, POOL.z1, POOL.z2, y);
  deckSlab(POOL.x2, 14, POOL.z1, POOL.z2, y);
  deckSlab(-14, 14, POOL.z2, 40, y);
  // 楼板外缘：一条细的深色滴水线 + 白色圆角压边
  for (const sx of [-1, 1]) {
    put(boxG(0.06, 0.05, 84), M.dark, sx * 14.02, y - 0.38, -2);
    put(new THREE.CylinderGeometry(0.06, 0.06, 84, 8), M.hullWhite, sx * 14.0, y - 0.02, -2, Math.PI / 2, 0, 0);
  }
  // 露天栏杆（滑梯穿过左舷 z -14..-7 处不画，碰撞保留）
  railSeg(-13.9, -44, -13.9, -14, y); railSeg(-13.9, -7, -13.9, 10, y);
  addCollider(-14.05, -13.75, y, y + 2.6, -14, -7);
  railSeg(13.9, -44, 13.9, 10, y);
  railSeg(-13.9, -43.9, -12.2, -43.9, y);
  railSeg(-8.8, -43.9, 13.9, -43.9, y);
  for (const s of STAIRS) stairs(s);
}
function buildDeck3Shell() {
  const y = DECK.d3;
  deckSlab(-14, 14, 10, 40, y);
  for (const sx of [-1, 1]) put(new THREE.CylinderGeometry(0.06, 0.06, 30, 8), M.hullWhite, sx * 14.0, y - 0.02, 25, Math.PI / 2, 0, 0);
  railSeg(-13.9, 10, -13.9, 12, y); railSeg(-13.9, 17.5, -13.9, 40, y);
  addCollider(-14.05, -13.75, y, y + 2.6, 12, 17.5);
  railSeg(13.9, 10, 13.9, 40, y);
  railSeg(-13.9, 39.9, 13.9, 39.9, y);
  railSeg(-13.9, 10.1, 9.8, 10.1, y);
  buildSuperstructure();
}

/** 平面：后边平直，两侧直线，前脸半椭圆弧（shape 的 y = -世界 z） */
function planShape(hw, zBack, zSide, zTip, n = 32) {
  const s = new THREE.Shape();
  s.moveTo(-hw, -zBack); s.lineTo(hw, -zBack); s.lineTo(hw, -zSide);
  for (let i = 1; i <= n; i++) { const th = i / n * Math.PI; s.lineTo(hw * Math.cos(th), -(zSide + (zTip - zSide) * Math.sin(th))); }
  s.lineTo(-hw, -zBack);
  return s;
}
function slab(shape, y0, h, material, o = {}) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: !!o.bevel, bevelThickness: o.bevel || 0, bevelSize: o.bevel || 0, bevelOffset: o.bevel ? -o.bevel : 0, bevelSegments: 2, curveSegments: 4 });
  g.rotateX(-Math.PI / 2);
  putF({ cam: o.cam, cast: o.cast !== false }, g, material, 0, y0, 0);
}
/** 玻璃幕墙贴图：一格 = 1.6m 宽，竖向铺满整条玻璃带；lit = 夜间发光图 */
function glazingTex(h, lit, tint) {
  const t = canvasTex(256, 256, (g, w, hh) => {
    if (lit) {
      g.fillStyle = '#000'; g.fillRect(0, 0, w, hh);
      const gr = g.createLinearGradient(0, 0, 0, hh); gr.addColorStop(0, tint[0]); gr.addColorStop(1, tint[1]);
      g.fillStyle = gr; g.fillRect(10, 10, w - 20, hh - 20);
    } else {
      const gr = g.createLinearGradient(0, 0, 0, hh); gr.addColorStop(0, '#5d7a92'); gr.addColorStop(0.35, '#22384c'); gr.addColorStop(1, '#0f1c28');
      g.fillStyle = gr; g.fillRect(0, 0, w, hh);
      g.fillStyle = 'rgba(255,255,255,0.06)'; g.beginPath(); g.moveTo(w * 0.15, 0); g.lineTo(w * 0.45, 0); g.lineTo(w * 0.1, hh); g.lineTo(0, hh); g.lineTo(0, hh * 0.6); g.fill();
      g.fillStyle = '#e9ecef'; g.fillRect(0, 0, 8, hh); g.fillRect(w - 8, 0, 8, hh); g.fillRect(0, 0, w, 6); g.fillRect(0, hh - 6, w, 6);
    }
  });
  t.repeat.set(1 / 1.6, -1 / h); t.offset.set(0, 1 / h);
  return t;
}
function buildSuperstructure() {
  const white = M.hullWhite;
  // ---- 2 层前脸（餐厅前部外观）：y 4.6 → 10 ----
  const A = planShape(13.6, 40, 42.6, 45.4);
  slab(A, 4.6, 1.3, white, { cam: true });
  const glassA = new THREE.MeshPhysicalMaterial({ map: glazingTex(2.8, false), emissiveMap: glazingTex(2.8, true, ['#ffd9a0', '#ffb766']), emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.06, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.05 });
  nightFx.push((n) => { glassA.emissiveIntensity = n ? 1.1 : 0; });
  slab(planShape(13.45, 40.05, 42.45, 45.2), 5.9, 2.8, glassA, { cam: true, cast: false });
  slab(planShape(13.85, 40, 42.95, 46.0), 8.7, 0.22, white, { bevel: 0.05 });       // 檐口
  slab(A, 8.92, 1.08, white, { cam: true });
  // 前脸底面的筒灯（1 层船头入口雨棚）
  const dl = [];
  for (const x of [-9, -4.5, 0, 4.5, 9]) for (const z of [41.3, 43.6]) dl.push([x, z]);
  const dli = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.12, 0.03, 14), M.lamp, dl.length);
  const o = new THREE.Object3D();
  dl.forEach(([x, z], i) => { o.position.set(x, 4.585, z); o.updateMatrix(); dli.setMatrixAt(i, o.matrix); });
  scene.add(dli);
  // 雨棚立柱（位置、碰撞不变）
  for (const sx of [-1, 1]) {
    put(new THREE.CylinderGeometry(0.2, 0.22, 4.6, 20), M.steel, sx * 11.5, 2.3, 43.2);
    put(new THREE.CylinderGeometry(0.3, 0.3, 0.08, 20), M.steel, sx * 11.5, 0.04, 43.2);
    addCollider(sx * 11.5 - 0.175, sx * 11.5 + 0.175, 0, 4.6, 43.2 - 0.175, 43.2 + 0.175);
  }

  // ---- 3 层驾驶台：y 10 → 13.3 ----
  const B = planShape(12, 40.15, 42.2, 44.6);
  slab(B, 10, 0.9, white, { cam: true });
  const glassB = new THREE.MeshPhysicalMaterial({ map: glazingTex(1.6, false), emissiveMap: glazingTex(1.6, true, ['#5fd0c8', '#1d5f66']), emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.05, metalness: 0.45, clearcoat: 1, color: 0x9fb2c0 });
  nightFx.push((n) => { glassB.emissiveIntensity = n ? 0.35 : 0; });
  slab(planShape(11.85, 40.2, 42.05, 44.4), 10.9, 1.6, glassB, { cam: true, cast: false });
  slab(planShape(12.35, 40.1, 42.7, 45.3), 12.5, 0.3, M.dark, { bevel: 0.04 });     // 遮阳檐（深色）
  slab(planShape(12.1, 40.15, 42.3, 44.7), 12.8, 0.5, white, { cam: true });
  // 驾驶台两翼（伸出船舷）+ 三角托架 + 舷灯
  const gusset = new THREE.Shape(); gusset.moveTo(0, 0); gusset.lineTo(3.2, 0); gusset.lineTo(0, -1.8); gusset.closePath();
  const gG = new THREE.ExtrudeGeometry(gusset, { depth: 0.16, bevelEnabled: false }); gG.translate(0, 0, -0.08);
  for (const sx of [-1, 1]) {
    const xc = sx * 13.6;
    sBox(3.6, 0.25, 2.6, white, xc, 10, 42.3);
    sBox(3.6, 1.05, 0.12, white, xc, 10.25, 43.55);                        // 前挡
    sBox(0.12, 1.05, 2.6, white, sx * 15.34, 10.25, 42.3);                  // 外挡
    sBox(3.6, 0.06, 0.12, M.steel, xc, 11.3, 43.55, { cast: false });
    for (const z of [41.4, 43.2]) putF({}, gG, white, sx * 12, 10, z, 0, 0, 0, 'XYZ', new V3(sx, 1, 1));
    // 翼端小驾驶室（玻璃）
    sBox(1.3, 1.5, 1.6, glassB, sx * 14.6, 10.25, 41.6, { cast: false });
    sBox(1.45, 0.14, 1.75, white, sx * 14.6, 11.75, 41.6);
    // 舷灯：翼台外前角、挡板顶上再垫一个灯台，整个灯罩露在挡板上方（从船头、船侧都看得见）
    //   船头朝 +z 时 +x 是左舷 → 红灯，-x 是右舷 → 绿灯；内侧有黑色遮光板
    const lx = sx * 15.16, lz = 43.3;
    sBox(0.36, 0.34, 0.36, white, lx, 11.3, lz, { cast: false });                       // 灯台
    sBox(0.04, 0.5, 0.5, M.dark, lx - sx * 0.2, 11.64, lz - 0.06, { cast: false });     // 遮光板（内侧）
    navLight(sx > 0 ? 0xff2a1a : 0x19ff5a, lx, 11.64 + 0.14, lz);
  }
  // ---- 雷达桅杆 ----
  const mz = 41.8;
  const mast = new THREE.CylinderGeometry(0.13, 0.3, 7.4, 14);
  put(mast, white, 0, 13.3 + 3.7, mz);
  put(new THREE.CylinderGeometry(1.05, 1.05, 0.1, 24), white, 0, 16.6, mz);                 // 雷达平台
  const stanchion = new THREE.CylinderGeometry(0.02, 0.02, 0.7, 6);
  for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2; putF({ cast: false }, stanchion, M.steel, Math.cos(a) * 1, 17.0, mz + Math.sin(a) * 1); }
  putF({ cast: false }, new THREE.TorusGeometry(1.0, 0.025, 6, 32), M.steel, 0, 17.35, mz, Math.PI / 2, 0, 0);
  sBox(4.6, 0.12, 0.12, white, 0, 19.2, mz);                                                  // 横桁
  for (const sx of [-1, 1]) putF({ cast: false }, new THREE.CylinderGeometry(0.02, 0.02, 1.4, 6), M.dark, sx * 2.1, 19.95, mz);
  const radar1 = new THREE.Group(); radar1.position.set(0, 16.65, mz + 0.3); scene.add(radar1);
  { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.45, 12), M.dark); p.position.y = 0.22; radar1.add(p);
    const ant = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.28, 0.2), mat(0xe9ecef, { roughness: 0.4 })); ant.position.y = 0.55; radar1.add(ant);
    radar1.traverse((c) => { c.castShadow = true; }); }
  const radar2 = new THREE.Group(); radar2.position.set(0, 20.4, mz); scene.add(radar2);
  { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.18, 0.3, 10), M.dark); p.position.y = 0.15; radar2.add(p);
    const ant = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.2, 0.16), mat(0xe9ecef, { roughness: 0.4 })); ant.position.y = 0.38; radar2.add(ant); }
  onUpdate((dt) => { radar1.rotation.y += dt * 1.3; radar2.rotation.y -= dt * 2.4; });
  navLight(0xffffff, 0, 21.0, mz);                                                                // 桅顶灯
  // 卫星天线罩
  for (const sx of [-1, 1]) {
    put(new THREE.CylinderGeometry(0.35, 0.45, 0.9, 16), white, sx * 6.5, 13.3 + 0.45, 41.2);
    put(new THREE.SphereGeometry(0.95, 24, 16), white, sx * 6.5, 13.3 + 1.5, 41.2);
  }
  // 汽笛
  putF({ cast: false }, new THREE.CylinderGeometry(0.06, 0.18, 0.7, 12), M.steel, 0.45, 18.2, mz + 0.2, Math.PI / 2, 0, 0);
}

// ============================================================
//  救生艇（放样艇身 + 封闭篷）与重力式吊艇架 —— 8 艘用 InstancedMesh
// ============================================================
function superRing(bw, zh, y, n = 40, e = 2.5) {
  const r = [];
  for (let j = 0; j < n; j++) {
    const th = j / n * Math.PI * 2, s = Math.sin(th), c = Math.cos(th);
    r.push([bw * Math.sign(s) * Math.pow(Math.abs(s), 2 / e), y, -zh * Math.sign(c) * Math.pow(Math.abs(c), 2 / e)]);
  }
  return r;
}
function buildLifeboats() {
  const n = HIGH ? 40 : 24;
  const hullRings = [[1.25, 3.8, 0], [1.2, 3.72, -0.3], [1.02, 3.5, -0.6], [0.7, 3.1, -0.85], [0.25, 2.6, -0.98]].map(([b, z, y]) => superRing(b, z, y, n));
  const hullG = loft(hullRings, { capBottom: true });
  const canRings = [[0.4, 2.4, 1.22], [0.8, 2.9, 1.1], [1.05, 3.25, 0.85], [1.16, 3.5, 0.45], [1.19, 3.62, 0.0]].map(([b, z, y]) => superRing(b, z, y, n, 2.3));
  const canG = loft(canRings, { capTop: true, uv: (p, i, j, nn) => [j / nn, 1 - i / 4] });
  const canTex = canvasTex(512, 128, (g, w, h) => {
    g.fillStyle = '#f0661a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1b2632';
    for (let i = 0; i < 16; i++) { const x = (i + 0.5) * w / 16; g.beginPath(); g.roundRect ? g.roundRect(x - 9, h * 0.34, 18, h * 0.2, 5) : g.rect(x - 9, h * 0.34, 18, h * 0.2); g.fill(); }
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(0, h * 0.92, w, h * 0.08);
  });
  const canMat = new THREE.MeshStandardMaterial({ map: canTex, roughness: 0.42 });
  const rub = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hullRings[0].map((p) => new V3(p[0] * 1.02, 0.02, p[2] * 1.01)), true), 80, 0.06, 6, true);
  // 舱口 + 顶部小桅（白色）
  const hatch = boxG(0.7, 0.18, 0.9); hatch.translate(0, 1.27, 0.6);
  const stub = new THREE.CylinderGeometry(0.03, 0.03, 0.5, 6); stub.translate(0, 1.45, -0.9);
  // 吊艇架（在本地 -x 一侧 = 靠船一侧）：曲臂 + 底座 + 钢索
  const armCurve = new THREE.CatmullRomCurve3([new V3(-1.62, -1.5, 0), new V3(-1.55, 0.6, 0), new V3(-1.3, 1.9, 0), new V3(-0.4, 2.2, 0), new V3(0, 2.2, 0)]);
  const armG = new THREE.TubeGeometry(armCurve, 24, 0.09, 8, false);
  const davitParts = [], darkParts = [rub];
  for (const dz of [-2.9, 2.9]) {
    davitParts.push(armG.clone().translate(0, 0, dz));
    davitParts.push(boxG(0.3, 0.5, 0.36).translate(-1.6, -1.6, dz));
    darkParts.push(new THREE.CylinderGeometry(0.018, 0.018, 1.05, 5).translate(0, 1.66, dz));
    darkParts.push(boxG(0.16, 0.12, 0.16).translate(0, 1.17, dz));
  }
  davitParts.push(hullG.clone().deleteAttribute('uv'));
  const strip = (g) => { g = g.index ? g : g; for (const k of Object.keys(g.attributes)) if (!['position', 'normal'].includes(k)) g.deleteAttribute(k); return g; };
  const whiteG = mergeGeometries([...davitParts, hatch, stub].map((g) => strip(g.index ? g : g.toNonIndexed ? g : g)).map((g) => (g.index ? g : indexify(g))), false);
  const darkG = mergeGeometries(darkParts.map(strip).map((g) => (g.index ? g : indexify(g))), false);
  // 只挂在酒吧 / 球房段（z -44..6）：客房段（z 6..40）的落地窗要看得到海
  const places = [];
  for (const sx of [-1, 1]) for (const z of [-39.4, -30.6, -21.8, -13.0]) places.push([sx, z]);
  const mk = (g, material) => {
    const im = new THREE.InstancedMesh(g, material, places.length);
    const o = new THREE.Object3D();
    places.forEach(([sx, z], i) => { o.position.set(sx * 15.65, 2.1, z); o.rotation.set(0, sx > 0 ? 0 : Math.PI, 0); o.updateMatrix(); im.setMatrixAt(i, o.matrix); });
    im.castShadow = true; im.receiveShadow = true; scene.add(im); return im;
  };
  if (whiteG) mk(whiteG, M.hullWhite);
  mk(canG, canMat);
  if (darkG) mk(darkG, M.dark);
}
function indexify(g) { const n = g.attributes.position.count; const ix = []; for (let i = 0; i < n; i++) ix.push(i); g.setIndex(ix); return g; }

// ============================================================
//  船头彩蛋：走到船尖 → 张开双臂 → 环绕镜头；E / Esc 平滑退出
// ============================================================
/** 站位：艏柱尖附近（z 69.8，船尖栏杆 71.6 内侧约 1.8m） */
const BOW_P = new V3(0, 0, 69.8);
const _bowCam = new V3(), _bowLook = new V3();   // 船头镜头每帧复用，不在 update 里 new
const bowS = { t: 0, a0: 0, r0: 5, h0: 2, user: 0, ph: 0, leaving: false };
const BOW_ORBIT = { r: 5.4, h: 3.3, amp: 1.25, w: 0.2, intro: 6 };
/** 环绕角：0 = 人物正前方（船头外的海面上方），±1.9 = 两舷外侧；整条轨迹都在船外，镜头不会穿进船体 */
function bowOrbitAngle(t) { return BOW_ORBIT.amp * Math.sin(BOW_ORBIT.w * (t - BOW_ORBIT.intro) + bowS.ph); }
registerMode('bow', {
  joystick: false,
  touch: [{ code: 'KeyE', label: '结束', icon: '✕', big: true }],
  enter() {
    bowS.t = 0; bowS.user = 0; bowS.leaving = false;
    // 走路时锁定的鼠标在这里放开：不然第一次按 Esc 只会被浏览器拿去解锁
    try { if (document.pointerLockElement) document.exitPointerLock(); } catch (e) { /* ignore */ }
    const c = camera.position;
    bowS.a0 = Math.atan2(c.x - BOW_P.x, c.z - BOW_P.z);
    bowS.r0 = clamp(Math.hypot(c.x - BOW_P.x, c.z - BOW_P.z), 2.5, 9);
    bowS.h0 = c.y;
    // 从镜头所在那一侧绕到前面，然后在船头前方的扇形里来回缓慢环绕
    bowS.ph = bowS.a0 >= 0 ? Math.PI - 0.775 : -0.775;
    showMini('<div class="row"><span>船头迎风</span><b>张开双臂</b></div><div class="hint">拖动鼠标环绕视角 · 按 E 或 Esc 结束</div>');
    toast('海风扑面而来～', 2.5);
  },
  update(dt) {
    bowS.t += dt;
    avatar.update(dt, { speed: 0 });
    const k = easeInOut(clamp(bowS.t / BOW_ORBIT.intro, 0, 1));
    bowS.user = clamp(bowS.user, -0.9, 0.9);
    const goal = clamp(bowOrbitAngle(bowS.t) + bowS.user, -1.9, 1.9);
    let d = goal - bowS.a0; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
    const a = bowS.a0 + d * k;
    const r = lerp(bowS.r0, BOW_ORBIT.r, k), h = lerp(bowS.h0, BOW_ORBIT.h + Math.sin(bowS.t * 0.35) * 0.18, k);
    smoothCam(_bowCam.set(BOW_P.x + Math.sin(a) * r, h, BOW_P.z + Math.cos(a) * r), _bowLook.set(0, lerp(1.45, 1.2, k), BOW_P.z - 0.6 * k), dt, 4);
    if (bowS.t > 2.5 && !bowS.checked) { bowS.checked = true; check('bow'); }
    if (bowS.t > 24) leaveBow();
  },
  key(code, down) { if (down && (code === 'Escape' || code === 'KeyE') && bowS.t > 0.8) leaveBow(); },
  look(dx) { bowS.user -= dx * 0.004; },
  exit() { hideMini(); },
});
const WALK_CAM_H = 1.55;   // 与 player.js 行走镜头的目标高度一致（切回 walk 时不跳）
async function leaveBow() {
  if (bowS.leaving) return; bowS.leaving = true;
  check('bow');
  // 让跟随镜头从现在的位置接上：按行走镜头同样的目标高度反算 yaw/pitch/dist，再用平滑跟随走回来
  const c = camera.position, p = avatar.root.position;
  const dx = c.x - p.x, dz = c.z - p.z, flat = Math.hypot(dx, dz), up = c.y - (p.y + WALK_CAM_H);
  cam.yaw = Math.atan2(dx, dz); cam.pitch = clamp(Math.atan2(up, flat), -0.35, 1.2);
  cam.dist = clamp(Math.hypot(flat, up), 2.5, 9); cam.cur = cam.dist;
  actions.busy();
  actions.setCam((dt) => followCam(dt, { target: avatar.root.position, height: WALK_CAM_H, smooth: 6 }));
  actions.setPose('idle');
  await wait(0.6);
  // 转身走回甲板中间，镜头慢慢转到身后
  const back = new V3(0, 0, 66.4);
  const yaw0 = cam.yaw;
  let d = Math.PI - yaw0; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
  const walking = actions.walkTo(back, { speed: 1.4 });
  await tween(2.2, (k) => { cam.yaw = yaw0 + d * easeInOut(k) * 0.6; });
  await walking;
  // 平滑镜头收敛到行走镜头的位置后再切模式
  await wait(0.5);
  actions.setCam(null);
  setMode('walk');
}
async function goBow() {
  if (getMode() !== 'walk') return;
  bowS.checked = false;
  actions.busy();
  await actions.walkTo(BOW_P, { yaw: 0, speed: 2.2 });
  actions.setPose('armsOut'); sfx('wind');
  await wait(0.35);
  setMode('bow');
}
/** 测试用 */
export const bowTest = { go: goBow, leave: leaveBow, state: bowS };

/** 建船耗时（毫秒），测试用：window.__shipBuildMs */
export function buildShip() {
  const t0 = performance.now();
  mats();
  geos();
  buildHull();
  buildDeck1Shell();
  buildDeck2Shell();
  buildDeck3Shell();
  buildLifeboats();
  flushBatch();
  // 夜间：灯光开关 + 两盏点光（船头雨棚、船尾平台），白天亮度 0（不改变灯光数量，避免重编译）
  const bowL = pLight(0xffd29a, 0, 26, 0, 4.2, 44.5);
  const sternL = pLight(0xffd29a, 0, 22, 0, 3.9, -45.2);
  nightFx.push((n) => { bowL.intensity = n ? 40 : 0; sternL.intensity = n ? 30 : 0; });
  onNight((n) => nightFx.forEach((f) => f(n)));
  window.__shipBuildMs = Math.round(performance.now() - t0);
}

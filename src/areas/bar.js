// ============================================================
//  areas/bar.js —— 1 层“海风酒吧”（ROOMS.bar：x -13.5..13.5，z -43.8..-24.7）
//   左舷：大理石吧台（皮革软包前脸 + 黄铜脚踏）+ 背吧（发光玻璃层板、满墙酒瓶、咖啡机）
//   右舷：小舞台 + 三角钢琴；两侧休息区：沙发 / 扶手椅 / 茶几 / 地毯 / 吊灯
//   玩法：E → 走到空吧凳坐下 → 选饮品（全部无酒精）→ 调酒师取瓶、摇酒、倒酒、装饰、把杯子滑过来
//         → 玩家伸手拿杯、喝两口、放下 → 打卡 → 再来一杯 / 起身离开
// ============================================================
import {
  THREE, V3, scene, camera, world, HIGH, IS_TOUCH, addCollider, movingCollider, addInteract, pbr, mat, canvasTex, placeModel,
  onUpdate, onNight, pLight, boxGeo, planeGeo, clamp, lerp, damp, easeInOut, smoothCam, setMode, getMode, FONT, raycaster,
} from '../core.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { player, avatar, actions, tween, wait, cam, buffs, splash } from '../player.js';
import { check, toast, openMenu, showMini, hideMini, isMenuOpen, closeMenu } from '../ui.js';
import { sfx, tone } from '../audio.js';
import { createAvatar, calibration } from '../avatar.js';
import { rebuildTouchButtons } from '../input.js';
import { ROOMS, DOORS } from '../layout.js';

// ---------- 尺寸（米） ----------
const RM = ROOMS.bar;
const XW = 13.5;              // 两舷内墙面 |x|
const ZS = -43.8;             // 船尾墙内表面
const ZN = -24.625;           // 与球房的隔墙（酒吧一侧表面）
const HC = 3.7;               // 吊顶高度
const TOP_Y = 1.07;           // 吧台台面
const FRONT_Z = -26.55;       // 吧台前脸
const EDGE_Z = -26.88;        // 台面外沿
const INNER_Z = -26.05;       // 吧台内侧（调酒师一侧）
const BACK_Z = -25.12;        // 背吧柜正面
const BACK_TOP = 0.95;        // 背吧台面
const BAR_X0 = -XW;           // 吧台从左舷墙开始
const BAR_X1 = -4.9;          // 直段结束，转弯圆心 x
const ARC_R = 0.85;           // 前脸转角半径
const RET_X = BAR_X1 + ARC_R; // 回头段前脸 x（-4.05）
const STOOL_Z = -27.17, STOOL_Y = 0.75;
const STOOLS_X = [-12.4, -11.4, -10.4, -9.4, -8.4, -7.4, -6.4, -5.4];
const PREP_X = -8.9;          // 调酒台位置
const BT_FRONT = -25.78, BT_BACK = -25.42; // 调酒师面朝客人 / 面朝背吧时站的 z
const GLASS_Z = -26.62;       // 滑到客人面前的杯子位置
const TAU = Math.PI * 2;

// ---------- 小工具 ----------
const GC = {};
const gk = (k, f) => GC[k] || (GC[k] = f());
function boxUV(g) {
  const p = g.attributes.position;
  if (!g.attributes.normal) g.computeVertexNormals();
  const n = g.attributes.normal;
  const uv = new THREE.BufferAttribute(new Float32Array(p.count * 2), 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (ax >= ay && ax >= az) uv.setXY(i, p.getZ(i), p.getY(i));
    else if (ay >= az) uv.setXY(i, p.getX(i), p.getZ(i));
    else uv.setXY(i, p.getX(i), p.getY(i));
  }
  g.setAttribute('uv', uv);
  return g;
}
function rbox(w, h, d, r = 0.02, seg = 2) {
  const rr = Math.max(0.001, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001));
  // 1 厘米左右的小圆角远看不出来：直接用普通盒子；其余圆角最多 2 段（3 段的一个盒子就要近 600 个三角形）
  if (rr < 0.013) return bx(w, h, d);
  seg = HIGH ? (rr >= 0.03 ? Math.min(seg, 2) : 1) : 1;
  return gk(`rb${w.toFixed(3)},${h.toFixed(3)},${d.toFixed(3)},${rr.toFixed(3)},${seg}`, () => boxUV(new RoundedBoxGeometry(w, h, d, HIGH ? seg : 1, rr)));
}
const bx = (w, h, d) => gk(`b${w.toFixed(3)},${h.toFixed(3)},${d.toFixed(3)}`, () => boxGeo(w, h, d));
const cyl = (rt, rb, h, seg = 16, open = false) => gk(`c${rt},${rb},${h},${seg},${open}`, () => new THREE.CylinderGeometry(rt, rb, h, HIGH ? seg : Math.max(8, seg >> 1), 1, open));
const sph = (r, ws = 16, hs = 12) => gk(`s${r},${ws},${hs}`, () => new THREE.SphereGeometry(r, HIGH ? ws : Math.max(8, ws >> 1), HIGH ? hs : Math.max(6, hs >> 1)));
function part(geo, m, x, y, z, o = {}) {
  const me = new THREE.Mesh(geo, m);
  me.position.set(x, y, z);
  if (o.order) me.rotation.order = o.order;
  if (o.rx) me.rotation.x = o.rx; if (o.ry) me.rotation.y = o.ry; if (o.rz) me.rotation.z = o.rz;
  if (o.s) me.scale.setScalar(o.s);
  me.castShadow = !!o.cast; me.receiveShadow = o.receive !== false;
  (o.parent || scene).add(me);
  if (o.cam) world.camBlockers.push(me);
  if (o.walk) world.walkables.push(me);
  else if (!o.cam && !o.keep) STATIC.push(me);
  return me;
}
// ---------- 静态网格合并（按材质），把上千个小零件压成几十个 draw call ----------
const STATIC = [];
function isDynamic(o) { for (let p = o; p && p !== scene; p = p.parent) { const u = p.userData; if (u && (u.dyn || u.d || u.H !== undefined || u.hold)) return true; if (p.isInstancedMesh) return true; } return false; }
/** 把一批网格按 材质+阴影+渲染顺序 合并成少数几个网格，挂到 space 下（坐标换算到 space 的局部空间） */
const _inv = new THREE.Matrix4(), _mm = new THREE.Matrix4();
function mergeMeshes(list, space) {
  const groups = new Map();
  for (const m of list) {
    const key = m.material.uuid + '|' + (m.castShadow ? 1 : 0) + (m.receiveShadow ? 1 : 0) + '|' + m.renderOrder;
    let a = groups.get(key); if (!a) groups.set(key, a = []);
    a.push(m);
  }
  space.updateMatrixWorld(true);
  _inv.copy(space.matrixWorld).invert();
  let merged = 0, removed = 0;
  for (const [, arr] of groups) {
    if (arr.length < 2) continue;
    const geos = [];
    for (const m of arr) {
      m.updateWorldMatrix(true, false);
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (!g.attributes.normal) g.computeVertexNormals();
      g.morphAttributes = {};
      g.applyMatrix4(_mm.multiplyMatrices(_inv, m.matrixWorld));
      geos.push(g);
    }
    let mg = null;
    try { mg = mergeGeometries(geos, false); } catch (e) { mg = null; }
    geos.forEach((g) => g.dispose());
    if (!mg) continue;
    const mesh = new THREE.Mesh(mg, arr[0].material);
    mesh.name = 'merged';
    mesh.castShadow = arr[0].castShadow; mesh.receiveShadow = arr[0].receiveShadow; mesh.renderOrder = arr[0].renderOrder;
    space.add(mesh); merged++;
    for (const m of arr) { m.parent.remove(m); removed++; }
  }
  return { merged, removed };
}
function mergeStatic() {
  const list = STATIC.splice(0).filter((m) => {
    if (!m.parent || Array.isArray(m.material) || m.isInstancedMesh || m.isSkinnedMesh || isDynamic(m)) return false;
    let root = m; while (root.parent && root.parent !== scene) root = root.parent;
    return root.parent === scene;
  });
  return mergeMeshes(list, scene);
}
/** 会整体移动的小物件（酒瓶、摇酒壶、托盘、摆好的饮品）：组内同材质的零件合并成一个，组本身照常移动 */
function mergeGroup(grp, keep = []) {
  const list = [];
  grp.traverse((c) => { if (c.isMesh && !c.isInstancedMesh && !Array.isArray(c.material) && !keep.includes(c)) list.push(c); });
  return mergeMeshes(list, grp);
}
/** 盒子：y 为底面；o.r 圆角 */
function blk(w, h, d, m, x, yb, z, o = {}) { return part(o.r ? rbox(w, h, d, o.r, o.seg || 2) : bx(w, h, d), m, x, yb + h / 2, z, o); }
function lathe(pts, seg = 24) { return new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y)), HIGH ? seg : Math.max(10, seg >> 1)); }
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
// 所有异步加载的模型都登记在这里：build() 会等它们放好，再一起按材质合并（否则它们不进区域组、也不被合并）
const PENDING = [], MODELS = [];
function tryModel(id, o) {
  const p = (async () => { try { const m = await placeModel(id, o); if (m) MODELS.push(m); return m; } catch (e) { console.warn('酒吧模型失败', id, e); return null; } })();
  PENDING.push(p);
  return p;
}
const track = (p) => { PENDING.push(p); return p; };
/** 统计一段建造代码新加到场景里的三角形（调试用，结果在 __bar.bar.secTris） */
function trisOf(o) { let n = 0; o.traverse((c) => { if (c.isMesh && c.geometry) { const g = c.geometry; n += ((g.index ? g.index.count : g.attributes.position.count) / 3) * (c.isInstancedMesh ? c.count : 1); } }); return n; }
function sec(name, fn) {
  const before = new Set(scene.children), t0 = performance.now();
  try { fn(); } catch (e) { console.error('酒吧 ' + name + ' 失败', e); }
  (bar.secMs ||= {})[name] = Math.round(performance.now() - t0);
  let n = 0; for (const c of scene.children) if (!before.has(c)) n += trisOf(c);
  (bar.secTris ||= {})[name] = Math.round(n);
}
function angleLerp(a, b, t) { let d = b - a; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return a + d * t; }
function rotXZ(v, yaw) { const c = Math.cos(yaw), s = Math.sin(yaw); return new V3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c); }
const fwdOf = (yaw) => new V3(Math.sin(yaw), 0, Math.cos(yaw));
const rightOf = (yaw) => new V3(-Math.cos(yaw), 0, Math.sin(yaw));

// ---------- 材质 ----------
const M = {};
function physFrom(base, o) {
  return new THREE.MeshPhysicalMaterial({ map: base.map, normalMap: base.normalMap, normalScale: base.normalScale, roughnessMap: base.roughnessMap, color: base.color.clone(), roughness: 0.6, metalness: 0, ...o });
}
function decoTex(bg, fg, s = 256) {
  // 装饰艺术风格扇形壁纸
  return canvasTex(s, s, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = fg; g.lineWidth = 2;
    const fan = (cx, cy, r) => {
      for (let k = 1; k <= 4; k++) { g.beginPath(); g.arc(cx, cy, r * k / 4, Math.PI, TAU); g.stroke(); }
      for (let a = 0; a <= 8; a++) { const t = Math.PI + a / 8 * Math.PI; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(t) * r, cy + Math.sin(t) * r); g.stroke(); }
    };
    const r = w / 4;
    for (let row = 0; row < 5; row++) for (let col = -1; col < 3; col++) fan(col * w / 2 + (row % 2 ? w / 4 : 0) + w / 4, row * h / 4, r);
    // 细微织物噪点
    const id = g.getImageData(0, 0, w, h); const d = id.data; const rr = rng(7);
    for (let i = 0; i < d.length; i += 4) { const n = (rr() - 0.5) * 14; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    g.putImageData(id, 0, 0);
  });
}
function makeMaterials() {
  const E = (v) => ({ envMapIntensity: v });
  M.floor = pbr('floorwood', { tile: 1.6, color: 0xa07a5e, roughness: 0.55, ...E(0.35) });
  M.walnut = physFrom(pbr('darkwood', { tile: 1.1 }), { roughness: 0.42, clearcoat: 0.55, clearcoatRoughness: 0.22, envMapIntensity: 0.45 });
  M.walnutMatte = pbr('darkwood', { tile: 1.4, color: 0xcab0a0, roughness: 0.7, ...E(0.3) });
  M.marble = physFrom(pbr('marble', { tile: 1.3 }), { roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 0.55 });
  M.marbleDark = physFrom(pbr('marbledark', { tile: 1.1 }), { roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.6 });
  M.leather = physFrom(pbr('leather', { tile: 0.45 }), { color: new THREE.Color(0xb85a42), roughness: 0.48, clearcoat: 0.25, clearcoatRoughness: 0.4, envMapIntensity: 0.4 });
  M.leatherDark = physFrom(pbr('leather', { tile: 0.45 }), { color: new THREE.Color(0x6a2a1c), roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.35, envMapIntensity: 0.4 });
  M.brass = new THREE.MeshStandardMaterial({ color: 0xd8ae62, metalness: 1, roughness: 0.22, envMapIntensity: 0.9 });
  M.brassDark = new THREE.MeshStandardMaterial({ color: 0xa67c3c, metalness: 1, roughness: 0.35, envMapIntensity: 0.7 });
  M.chrome = new THREE.MeshStandardMaterial({ color: 0xe9eaee, metalness: 1, roughness: 0.1, envMapIntensity: 1.0 });
  M.black = new THREE.MeshStandardMaterial({ color: 0x0c0b0b, roughness: 0.6 });
  M.lacquer = new THREE.MeshPhysicalMaterial({ color: 0x050506, roughness: 0.16, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 0.85 });
  M.mirror = new THREE.MeshStandardMaterial({ color: 0x7a6a58, metalness: 1, roughness: 0.06, envMapIntensity: 0.8 });
  M.ceiling = pbr('darkwood', { tile: 1.8, color: 0x9a8070, roughness: 0.75, ...E(0.25) });
  M.ceilPanel = new THREE.MeshStandardMaterial({ color: 0x1d2b2a, roughness: 0.9, envMapIntensity: 0.2 });
  const wp = decoTex('#1e3b39', 'rgba(214,176,104,0.55)');
  wp.repeat.set(1 / 0.75, 1 / 0.75);
  M.wallpaper = new THREE.MeshStandardMaterial({ map: wp, roughness: 0.85, envMapIntensity: 0.25 });
  M.wainscot = pbr('wallpanel', { tile: 1.2, color: 0x8a6a58, roughness: 0.55, ...E(0.35) });
  M.velvet = new THREE.MeshStandardMaterial({ color: 0x5a0d18, roughness: 0.92, envMapIntensity: 0.25, side: THREE.DoubleSide });
  M.glassShelf = new THREE.MeshPhysicalMaterial({ color: 0xd8f0ff, transparent: true, opacity: 0.35, roughness: 0.05, clearcoat: 1, envMapIntensity: 1.2, depthWrite: false });
  M.led = new THREE.MeshBasicMaterial({ color: 0xffc77a, toneMapped: false });
  M.ledCool = new THREE.MeshBasicMaterial({ color: 0xbfe6ff, toneMapped: false });
  M.bulb = new THREE.MeshBasicMaterial({ color: 0xffd9a0, toneMapped: false });
  M.glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.26, roughness: 0.02, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.6, depthWrite: false });
  M.ceramic = new THREE.MeshPhysicalMaterial({ color: 0xf7f3ec, roughness: 0.25, clearcoat: 0.8, clearcoatRoughness: 0.1, envMapIntensity: 0.6 });
  M.ice = new THREE.MeshPhysicalMaterial({ color: 0xf2fbff, transparent: true, opacity: 0.5, roughness: 0.08, clearcoat: 1, envMapIntensity: 1.4, depthWrite: false });
  M.rug = new THREE.MeshStandardMaterial({ map: rugTex(), roughness: 0.95, envMapIntensity: 0.2 });
  M.rugEdge = new THREE.MeshStandardMaterial({ color: 0x8a6a3a, roughness: 0.9 });
  M.shade = new THREE.MeshStandardMaterial({ color: 0xf3e2c0, emissive: 0xffc27a, emissiveIntensity: 0.9, roughness: 0.9, side: THREE.DoubleSide });
  M.amberGlass = new THREE.MeshPhysicalMaterial({ color: 0xd88a2a, transparent: true, opacity: 0.6, roughness: 0.1, clearcoat: 1, emissive: 0xff8a2a, emissiveIntensity: 0.5, depthWrite: false });
  M.flame = new THREE.MeshBasicMaterial({ color: 0xffd07a, toneMapped: false });
  M.stageWood = pbr('floorwood', { tile: 1.4, color: 0x5a3a2a, roughness: 0.45, envMapIntensity: 0.4 });
  M.spruce = new THREE.MeshStandardMaterial({ color: 0xd8b27a, roughness: 0.6, side: THREE.DoubleSide });
  M.goldPlate = new THREE.MeshStandardMaterial({ color: 0xc9a050, metalness: 0.9, roughness: 0.35, envMapIntensity: 0.8 });
  M.ivory = new THREE.MeshPhysicalMaterial({ color: 0xf6f1e6, roughness: 0.25, clearcoat: 0.6 });
  M.ebony = new THREE.MeshPhysicalMaterial({ color: 0x0a0a0a, roughness: 0.2, clearcoat: 0.8 });
}
function rugTex() {
  return canvasTex(1024, 768, (g, w, h) => {
    g.fillStyle = '#13233a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#c9a25a'; g.lineWidth = 10; g.strokeRect(26, 26, w - 52, h - 52);
    g.lineWidth = 3; g.strokeRect(50, 50, w - 100, h - 100);
    g.fillStyle = '#6e1a24'; g.fillRect(60, 60, w - 120, h - 120);
    g.fillStyle = '#13233a'; g.fillRect(84, 84, w - 168, h - 168);
    // 中心装饰艺术图案
    g.save(); g.translate(w / 2, h / 2);
    g.strokeStyle = '#c9a25a'; g.lineWidth = 4;
    for (let k = 0; k < 6; k++) { g.beginPath(); g.ellipse(0, 0, 60 + k * 38, 40 + k * 28, 0, 0, TAU); g.stroke(); }
    for (let a = 0; a < 16; a++) { g.rotate(TAU / 16); g.beginPath(); g.moveTo(0, 40); g.lineTo(0, 210); g.stroke(); }
    g.restore();
    for (const [cx, cy] of [[120, 120], [w - 120, 120], [120, h - 120], [w - 120, h - 120]]) {
      g.strokeStyle = '#c9a25a'; g.lineWidth = 3;
      for (let k = 1; k < 4; k++) { g.beginPath(); g.arc(cx, cy, k * 12, 0, TAU); g.stroke(); }
    }
    const id = g.getImageData(0, 0, w, h); const d = id.data; const rr = rng(11);
    for (let i = 0; i < d.length; i += 4) { const n = (rr() - 0.5) * 22; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    g.putImageData(id, 0, 0);
  });
}

// ============================================================
//  房间外壳：地板、吊顶、护墙板、壁纸、窗边壁柱
// ============================================================
const WIN_Z = [-41.2, -37.6, -34.0, -30.4, -26.8];
function buildShell() {
  // 地板（深色木地板，比甲板柚木高 4mm）
  const fg = planeGeo(XW * 2, ZN - ZS); fg.rotateX(-Math.PI / 2);
  part(fg, M.floor, 0, 0.024, (ZS + ZN) / 2, {});
  // 吊顶：深色木格栅 + 墨绿内板
  blk(XW * 2, 0.06, ZN - ZS, M.ceilPanel, 0, HC, (ZS + ZN) / 2, { cam: true });
  const beamG = bx(0.2, 0.16, ZN - ZS), beamX = bx(XW * 2, 0.16, 0.2);
  for (let x = -12; x <= 12.01; x += 3) part(beamG, M.ceiling, x, HC - 0.08, (ZS + ZN) / 2, {});
  for (let z = ZS + 1.6; z < ZN - 0.5; z += 3.15) part(beamX, M.ceiling, 0, HC - 0.08, z, {});
  // 隔墙/船尾墙上方（3.7..4.6 之间看不到，不需要）
  for (const sx of [-1, 1]) {
    const xf = sx * (XW - 0.02);
    // 护墙板 0..1.15 + 压顶线 + 踢脚
    part(bx(0.04, 1.15, ZN - ZS), M.wainscot, xf, 0.575, (ZS + ZN) / 2, {});
    part(rbox(0.07, 0.05, ZN - ZS, 0.015), M.walnut, sx * (XW - 0.035), 1.17, (ZS + ZN) / 2, {});
    part(bx(0.05, 0.14, ZN - ZS), M.walnut, sx * (XW - 0.025), 0.07, (ZS + ZN) / 2, {});
    // 窗间壁纸 + 壁柱；窗上方横楣
    const edges = [ZS];
    for (const z of WIN_Z) edges.push(z - 1.22, z + 1.22);
    edges.push(ZN);
    for (let i = 0; i < edges.length; i += 2) {
      const a = edges[i], b = edges[i + 1], w = b - a;
      if (w < 0.05) continue;
      part(bx(0.03, HC - 1.2, w), M.wallpaper, sx * (XW - 0.015), 1.2 + (HC - 1.2) / 2, (a + b) / 2, {});
      // 壁柱
      part(rbox(0.08, HC - 1.2, Math.min(0.42, w * 0.6), 0.02), M.walnut, sx * (XW - 0.04), 1.2 + (HC - 1.2) / 2, (a + b) / 2, {});
      part(bx(0.1, 0.06, Math.min(0.5, w * 0.7)), M.brass, sx * (XW - 0.05), 1.2, (a + b) / 2, {});
    }
    for (const z of WIN_Z) {
      part(bx(0.03, HC - 2.62, 2.44), M.wallpaper, sx * (XW - 0.015), 2.62 + (HC - 2.62) / 2, z, {});
      part(bx(0.03, 0.07, 2.44), M.walnut, sx * (XW - 0.03), 1.2, z, {});
      // 天鹅绒窗帘（两侧收起）
      for (const s of [-1, 1]) curtain(sx * (XW - 0.08), z + s * 1.32, sx);
    }
    // 檐口
    part(rbox(0.12, 0.12, ZN - ZS, 0.02), M.walnut, sx * (XW - 0.06), HC - 0.12, (ZS + ZN) / 2, {});
  }
  // 船尾墙（z=-43.8，门 x -2..2）与隔墙（z=-24.625）的护墙板 + 壁纸
  const segs = [[-XW, DOORS.sternToBar.x1 - 0.06], [DOORS.sternToBar.x2 + 0.06, XW]];
  for (const [a, b] of segs) {
    const w = b - a, cx = (a + b) / 2;
    // 船尾墙
    part(bx(w, 1.15, 0.04), M.wainscot, cx, 0.575, ZS + 0.02, {});
    part(rbox(w, 0.05, 0.07, 0.015), M.walnut, cx, 1.17, ZS + 0.035, {});
    part(bx(w, 0.14, 0.05), M.walnut, cx, 0.07, ZS + 0.025, {});
    part(bx(w, HC - 1.2, 0.03), M.wallpaper, cx, 1.2 + (HC - 1.2) / 2, ZS + 0.015, {});
    part(rbox(w, 0.12, 0.12, 0.02), M.walnut, cx, HC - 0.12, ZS + 0.06, {});
    // 隔墙（左舷段被背吧挡住，右舷段是舞台幕布，这里只做护墙板和壁纸打底）
    part(bx(w, 1.15, 0.04), M.wainscot, cx, 0.575, ZN - 0.02, {});
    part(bx(w, HC - 1.2, 0.03), M.wallpaper, cx, 1.2 + (HC - 1.2) / 2, ZN - 0.015, {});
    part(rbox(w, 0.12, 0.12, 0.02), M.walnut, cx, HC - 0.12, ZN - 0.06, {});
  }
  // 门上方壁纸
  for (const z of [ZS + 0.015, ZN - 0.015]) part(bx(4.24, HC - 2.82, 0.03), M.wallpaper, 0, 2.82 + (HC - 2.82) / 2, z, {});
  // 船尾墙壁柱
  for (const x of [-13.2, -9.7, -6.0, -2.4, 2.4, 6.0, 9.7, 13.2]) {
    part(rbox(0.4, HC - 1.2, 0.08, 0.02), M.walnut, x, 1.2 + (HC - 1.2) / 2, ZS + 0.04, {});
    part(bx(0.5, 0.06, 0.1), M.brass, x, 1.2, ZS + 0.05, {});
  }
}
/** 收起的天鹅绒窗帘：竖向波浪面 */
function curtain(x, z, sx) {
  const g = gk('curtain', () => {
    const w = 0.42, h = HC - 0.2 - 0.05, nx = HIGH ? 14 : 8, ny = 6;
    const geo = new THREE.PlaneGeometry(w, h, nx, ny);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i) / w + 0.5, v = p.getY(i) / h + 0.5;
      const tie = Math.exp(-Math.pow((v - 0.42) / 0.06, 2)) * 0.45; // 绑带处收紧
      p.setX(i, p.getX(i) * (1 - tie));
      p.setZ(i, Math.sin(u * Math.PI * 5) * 0.035 * (1 - tie * 0.7));
    }
    geo.computeVertexNormals();
    return geo;
  });
  const m = part(g, M.velvet, x, 0.05 + (HC - 0.25) / 2, z, { ry: sx > 0 ? -Math.PI / 2 : Math.PI / 2 });
  // 黄铜绑带
  part(cyl(0.1, 0.1, 0.04, 16, true), M.brass, x, 0.05 + (HC - 0.25) * 0.42, z, {});
  return m;
}

// ============================================================
//  吧台：沿路径（直段 + 圆角 + 回头段）建台面 / 前脸 / 扶手软包 / 脚踏
// ============================================================
/** 前脸路径上的点：t 从左舷墙到隔墙；返回 {p:V3(x,0,z), n:外法线} 的采样 */
function frontPath(off, n = 0) {
  // off：沿外法线外扩的距离
  const pts = [];
  const r = ARC_R + off;
  const zf = FRONT_Z - off;
  const xr = RET_X + off;
  const cz = FRONT_Z + ARC_R;
  const straightN = Math.max(2, n || 2);
  pts.push({ p: new V3(BAR_X0, 0, zf), n: new V3(0, 0, -1) });
  pts.push({ p: new V3(BAR_X1, 0, zf), n: new V3(0, 0, -1) });
  const arcN = HIGH ? 14 : 8;
  for (let i = 1; i < arcN; i++) {
    const a = -Math.PI / 2 + (i / arcN) * (Math.PI / 2);
    pts.push({ p: new V3(BAR_X1 + Math.cos(a) * r, 0, cz + Math.sin(a) * r), n: new V3(Math.cos(a), 0, Math.sin(a)) });
  }
  pts.push({ p: new V3(xr, 0, cz), n: new V3(1, 0, 0) });
  pts.push({ p: new V3(xr, 0, ZN), n: new V3(1, 0, 0) });
  return pts;
}
function pathCurve(off, y) {
  const pts = frontPath(off);
  const cp = new THREE.CurvePath();
  for (let i = 0; i < pts.length - 1; i++) cp.add(new THREE.LineCurve3(pts[i].p.clone().setY(y), pts[i + 1].p.clone().setY(y)));
  return cp;
}
function buildCounter() {
  // --- 台面（白色大理石，挤出 + 倒角） ---
  const outer = frontPath(0.33), inner = frontPath(-0.5);
  const sh = new THREE.Shape();
  sh.moveTo(outer[0].p.x, -outer[0].p.z);
  for (let i = 1; i < outer.length; i++) sh.lineTo(outer[i].p.x, -outer[i].p.z);
  for (let i = inner.length - 1; i >= 0; i--) sh.lineTo(inner[i].p.x, -inner[i].p.z);
  sh.closePath();
  const tg = new THREE.ExtrudeGeometry(sh, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.012, bevelSegments: HIGH ? 2 : 1, curveSegments: 4 });
  tg.rotateX(-Math.PI / 2);
  const top = part(tg, M.marble, 0, TOP_Y - 0.04, 0, { cast: true });
  top.receiveShadow = true;
  // --- 扶手软包（皮革圆管，沿台面外沿） ---
  const railC = pathCurve(0.3, TOP_Y - 0.005);
  part(new THREE.TubeGeometry(railC, HIGH ? 110 : 60, 0.045, HIGH ? 10 : 8, false), M.leatherDark, 0, 0, 0, { cast: true });
  // --- 前脸：深色木框 + 皮革软包面板 + 黄铜分隔条 ---
  const pts = frontPath(0);
  const bodyH = TOP_Y - 0.05;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i].p, b = pts[i + 1].p;
    const len = a.distanceTo(b); if (len < 0.01) continue;
    const nrm = pts[i].n.clone().add(pts[i + 1].n).normalize();
    const ry = Math.atan2(nrm.x, nrm.z);
    const mods = Math.max(1, Math.round(len / 0.86));
    const ml = len / mods;
    for (let k = 0; k < mods; k++) {
      const t = (k + 0.5) / mods;
      const c = a.clone().lerp(b, t);
      // 柜体（向内 0.5）
      const inward = nrm.clone().multiplyScalar(-0.25);
      const body = part(bx(ml + 0.01, bodyH, 0.48), M.walnutMatte, c.x + inward.x, bodyH / 2, c.z + inward.z, { ry });
      body.castShadow = false;
      // 踢脚凹槽（黑）
      part(bx(ml + 0.01, 0.12, 0.04), M.black, c.x + nrm.x * 0.0, 0.06, c.z + nrm.z * 0.0, { ry });
      // 下木条 / 上木条
      part(rbox(ml + 0.005, 0.1, 0.06, 0.012), M.walnut, c.x + nrm.x * 0.03, 0.17, c.z + nrm.z * 0.03, { ry });
      part(rbox(ml + 0.005, 0.11, 0.07, 0.015), M.walnut, c.x + nrm.x * 0.035, bodyH - 0.07, c.z + nrm.z * 0.035, { ry });
      // 皮革软包（拉扣）
      const ph = bodyH - 0.36;
      part(rbox(Math.max(0.1, ml - 0.07), ph, 0.07, 0.03, 3), M.leather, c.x + nrm.x * 0.035, 0.22 + ph / 2 + 0.005, c.z + nrm.z * 0.035, { ry });
      // 黄铜竖条
      if (k > 0 || i > 0) {
        const e = a.clone().lerp(b, k / mods);
        part(bx(0.035, bodyH - 0.12, 0.075), M.brass, e.x + nrm.x * 0.04, 0.12 + (bodyH - 0.12) / 2, e.z + nrm.z * 0.04, { ry });
      }
    }
  }
  // 拉扣
  if (HIGH) {
    const btnG = sph(0.009, 5, 3);
    const tufts = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i].p, b = pts[i + 1].p, len = a.distanceTo(b); if (len < 0.3) continue;
      const nrm = pts[i].n.clone().add(pts[i + 1].n).normalize();
      for (let s = 0.2; s < len - 0.1; s += 0.215) for (const y of [0.42, 0.62, 0.82]) {
        const c = a.clone().lerp(b, s / len);
        tufts.push(new V3(c.x + nrm.x * 0.07, y, c.z + nrm.z * 0.07));
      }
    }
    const im = new THREE.InstancedMesh(btnG, M.leatherDark, tufts.length);
    const o = new THREE.Object3D();
    tufts.forEach((p, i) => { o.position.copy(p); o.updateMatrix(); im.setMatrixAt(i, o.matrix); });
    scene.add(im);
  }
  // --- 黄铜脚踏管 + 支架 ---
  const footC = pathCurve(0.22, 0.2);
  part(new THREE.TubeGeometry(footC, HIGH ? 100 : 50, 0.024, 8, false), M.brass, 0, 0, 0, { cast: true });
  const fp = frontPath(0.22);
  const brG = cyl(0.012, 0.012, 0.22, 8);
  for (let i = 0; i < fp.length - 1; i++) {
    const a = fp[i].p, b = fp[i + 1].p, len = a.distanceTo(b);
    const n = Math.max(1, Math.floor(len / 1.1));
    for (let k = 0; k <= n; k++) {
      if (k === 0 && i > 0) continue;
      const c = a.clone().lerp(b, len < 0.3 ? 0.5 : k / n);
      const nr = fp[i].n;
      const br = part(brG, M.brass, c.x - nr.x * 0.11, 0.2, c.z - nr.z * 0.11, {});
      br.rotation.set(Math.PI / 2, 0, 0); br.rotation.y = Math.atan2(nr.x, nr.z); br.rotation.order = 'YXZ';
      if (len < 0.3) break;
    }
  }
  // 碰撞（含调酒师过道，玩家进不去）
  addCollider(BAR_X0, BAR_X1, 0, 1.2, EDGE_Z, ZN);
  addCollider(BAR_X1, RET_X + 0.33, 0, 1.2, FRONT_Z + ARC_R - 0.2, ZN);
  addCollider(BAR_X1, BAR_X1 + 0.55, 0, 1.2, EDGE_Z + 0.08, ZN);
  addCollider(BAR_X1 + 0.5, RET_X + 0.2, 0, 1.2, EDGE_Z + 0.4, ZN);
  // 台面上的小物：台灯、菜单立牌、柠檬碗、小费罐
  for (const x of [-12.9, -10.9, -7.9, -5.9]) tableLamp(x, TOP_Y, -26.45);
  for (const x of [-11.9, -8.4, -5.0]) menuStand(x, TOP_Y, -26.7);
}
function tableLamp(x, y, z) {
  part(cyl(0.035, 0.045, 0.012, 20), M.brass, x, y + 0.006, z, {});
  part(cyl(0.006, 0.006, 0.18, 8), M.brass, x, y + 0.1, z, {});
  if (!M.lampShade) M.lampShade = new THREE.MeshStandardMaterial({ color: 0x2c4a3a, roughness: 0.3, metalness: 0.4, side: THREE.DoubleSide });
  part(gk('tlShade', () => lathe([[0.03, 0], [0.065, -0.07], [0.068, -0.075], [0.0, -0.075]].map(([r, h]) => [r, h + 0.07]), 20)), M.lampShade, x, y + 0.17, z, {});
  part(sph(0.018, 10, 8), M.bulb, x, y + 0.18, z, {});
  // 台面上的光斑
  const spot = part(gk('lampSpot', () => { const g = new THREE.CircleGeometry(0.22, 24); g.rotateX(-Math.PI / 2); return g; }), glowMat(), x, y + 0.002, z, {});
  spot.renderOrder = 3;
}
let _glow = null;
function glowMat() {
  if (_glow) return _glow;
  const t = canvasTex(128, 128, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,190,110,0.55)'); gr.addColorStop(0.5, 'rgba(255,160,80,0.18)'); gr.addColorStop(1, 'rgba(255,140,60,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  _glow = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  return _glow;
}
let _menuMat = null;
function menuStand(x, y, z) {
  if (!_menuMat) _menuMat = new THREE.MeshStandardMaterial({ roughness: 0.5, map: canvasTex(256, 360, (g, w, h) => {
    g.fillStyle = '#14202a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#d6b068'; g.lineWidth = 4; g.strokeRect(10, 10, w - 20, h - 20);
    g.fillStyle = '#e8cf95'; g.textAlign = 'center';
    g.font = `bold 34px ${FONT}`; g.fillText('特调单', w / 2, 60);
    g.font = `18px ${FONT}`; g.fillStyle = '#b9c7cf'; g.fillText('全部无酒精', w / 2, 92);
    g.font = `17px ${FONT}`; g.fillStyle = '#e9e2d0';
    DRINKS.forEach((d, i) => { g.textAlign = 'left'; g.fillText(d.name.replace(/“|”/g, ''), i < 6 ? 22 : 134, 132 + (i % 6) * 34); });
  }) });
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = Math.PI + 0.25; scene.add(g);
  part(bx(0.09, 0.006, 0.05), M.brass, 0, 0.003, 0, { parent: g });
  const card = part(gk('menuCard', () => new THREE.PlaneGeometry(0.1, 0.14)), _menuMat, 0, 0.075, 0, { parent: g, rx: -0.12 });
  const back = part(gk('menuCard', () => null), M.walnut, 0, 0.075, -0.002, { parent: g, rx: -0.12, ry: Math.PI });
  return g;
}

// ============================================================
//  背吧：柜体、镜面、发光玻璃层板、满墙酒瓶、咖啡机、冰柜
// ============================================================
const BAYS = [-13.4, -11.25, -9.1, -6.95, -4.8];
function bottleProfiles() {
  return {
    whisky: [[0, 0], [0.04, 0], [0.042, 0.006], [0.042, 0.17], [0.038, 0.19], [0.016, 0.215], [0.013, 0.235], [0.013, 0.268], [0.0155, 0.27], [0.0155, 0.29], [0, 0.29]],
    gin: [[0, 0], [0.036, 0], [0.038, 0.006], [0.038, 0.2], [0.03, 0.235], [0.014, 0.255], [0.012, 0.298], [0.0145, 0.3], [0.0145, 0.32], [0, 0.32]],
    champ: [[0, 0], [0.042, 0], [0.045, 0.008], [0.045, 0.17], [0.04, 0.2], [0.025, 0.24], [0.015, 0.27], [0.0145, 0.3], [0.0175, 0.305], [0.016, 0.315], [0, 0.315]],
    liqueur: [[0, 0], [0.03, 0], [0.05, 0.03], [0.055, 0.08], [0.05, 0.13], [0.03, 0.16], [0.014, 0.175], [0.013, 0.205], [0.016, 0.207], [0.016, 0.222], [0, 0.222]],
    tall: [[0, 0], [0.033, 0], [0.035, 0.005], [0.035, 0.22], [0.03, 0.245], [0.013, 0.27], [0.012, 0.308], [0.0145, 0.31], [0.0145, 0.33], [0, 0.33]],
  };
}
const BOTTLE_INFO = { whisky: { r: 0.042, lab: [0.07, 0.15], cap: 0.29 }, gin: { r: 0.038, lab: [0.06, 0.16], cap: 0.32 }, champ: { r: 0.045, lab: [0.05, 0.13], cap: 0.315 }, liqueur: { r: 0.055, lab: [0.06, 0.11], cap: 0.222 }, tall: { r: 0.035, lab: [0.07, 0.17], cap: 0.33 } };
const GLASS_TINTS = [0x9a5a18, 0x7a3a10, 0x2a5a2e, 0x1d3f1f, 0xdfe9ea, 0xcfe0e2, 0x2a4f9a, 0x5a1424, 0x3a1a0c, 0xc8a050, 0x8a2a5a, 0x2f6f6a];
let bottleMat = null, labelMats = null;
function getBottleMats() {
  if (bottleMat) return;
  bottleMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.06, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, transparent: true, opacity: 0.86, envMapIntensity: 1.3, emissive: 0x201008, emissiveIntensity: 0.4 });
  const mk = (bg, fg, seed) => new THREE.MeshStandardMaterial({ map: canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    const r = rng(seed);
    for (let k = 0; k < 4; k++) {
      const cx = (k + 0.5) * w / 4;
      g.strokeStyle = fg; g.lineWidth = 2; g.strokeRect(cx - 24, 12, 48, h - 24);
      g.fillStyle = fg; g.fillRect(cx - 18, 26 + r() * 10, 36, 6); g.fillRect(cx - 14, 60, 28, 4); g.fillRect(cx - 16, 74, 32, 3);
      g.beginPath(); g.arc(cx, 98, 7, 0, TAU); g.fill();
    }
  }), roughness: 0.55, envMapIntensity: 0.4 });
  labelMats = [mk('#efe6cf', '#7a2a1a', 1), mk('#161616', '#d6b068', 2), mk('#f4f4f0', '#1f3f6f', 3), mk('#3a1a12', '#e8cf95', 4)];
}
/** 把一组酒瓶放到场景里：所有瓶身合成 1 个网格（顶点色区分玻璃颜色），瓶盖 1 个，酒标 1 个（4 种酒标拼成一张图集）
 *  list = [{type, x, y, z, tint, label, s, ry, cap}] —— 两百多个瓶子一共只要 3 个 draw call */
let labelAtlas = null;
function placeBottles(list) {
  getBottleMats();
  const P = bottleProfiles();
  if (!labelAtlas) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 512;
    const g2 = c.getContext('2d');
    labelMats.forEach((m, k) => g2.drawImage(m.map.image, 0, (3 - k) * 128)); // 图集第 k 行（从下往上）
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    labelAtlas = new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, envMapIntensity: 0.4 });
  }
  const o = new THREE.Object3D(), col = new THREE.Color();
  const bodies = [], caps = [], labels = [];
  const withColor = (g, c) => { const n = g.attributes.position.count, a = new Float32Array(n * 3); for (let k = 0; k < n; k++) { a[k * 3] = c.r; a[k * 3 + 1] = c.g; a[k * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
  const capG = new THREE.CylinderGeometry(1, 1, 1, 8, 1, false);
  for (const b of list) {
    const inf = BOTTLE_INFO[b.type], sc = b.s || 1;
    o.position.set(b.x, b.y, b.z); o.rotation.set(0, b.ry || 0, 0); o.scale.setScalar(sc); o.updateMatrix();
    bodies.push(withColor(gk('bottle' + b.type, () => lathe(P[b.type].filter((_, k, a) => k !== 0 && k !== 2 && k !== a.length - 3), 10)).clone(), col.set(b.tint)).applyMatrix4(o.matrix));
    // 酒标：开口圆柱，UV 映射到图集对应的一行
    const h = inf.lab[1] - inf.lab[0];
    const lg = gk('label' + b.type, () => new THREE.CylinderGeometry(inf.r + 0.0012, inf.r + 0.0012, h, 6, 1, true, -Math.PI * 0.45, Math.PI * 0.9)).clone();
    const row = (b.label ?? 0) % 4, uv = lg.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setY(k, (row + uv.getY(k)) / 4);
    o.position.set(b.x, b.y + (inf.lab[0] + h / 2) * sc, b.z); o.rotation.set(0, (b.ry || 0) + Math.PI, 0); o.updateMatrix();
    labels.push(lg.applyMatrix4(o.matrix));
    o.position.set(b.x, b.y + (inf.cap - 0.02) * sc, b.z); o.rotation.set(0, 0, 0); o.scale.set(0.0165 * sc, 0.026 * sc, 0.0165 * sc); o.updateMatrix();
    caps.push(withColor(capG.clone(), col.set(b.cap ?? 0xd6b068)).applyMatrix4(o.matrix));
  }
  const add = (geos, m, ro = 0) => { const g = mergeGeometries(geos, false); geos.forEach((x) => x.dispose()); const me = new THREE.Mesh(g, m); me.receiveShadow = true; me.renderOrder = ro; scene.add(me); return me; };
  if (!M.shelfBottle) { M.shelfBottle = bottleMat.clone(); M.shelfBottle.vertexColors = true; }
  if (!M.bottleCap) M.bottleCap = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.8, roughness: 0.3, envMapIntensity: 0.8, vertexColors: true });
  add(labels, labelAtlas);
  add(caps, M.bottleCap);
  add(bodies, M.shelfBottle, 1);
}
function buildBackBar() {
  const x0 = BAYS[0], x1 = BAYS[BAYS.length - 1], W = x1 - x0, cx = (x0 + x1) / 2;
  const D = ZN - BACK_Z; // 0.495
  // 柜体
  blk(W, BACK_TOP - 0.04, D - 0.02, M.walnutMatte, cx, 0, (ZN + BACK_Z) / 2 + 0.01, {});
  blk(W + 0.04, 0.04, D + 0.03, M.marbleDark, cx, BACK_TOP - 0.04, (ZN + BACK_Z) / 2 - 0.005, { cast: true });
  // 柜门：木门 + 两台玻璃门冷柜
  const doors = [];
  for (let x = x0 + 0.3; x < x1 - 0.2; x += 0.62) doors.push(x);
  doors.forEach((x, i) => {
    const fridge = i === 7 || i === 8;
    if (fridge) {
      blk(0.56, 0.72, 0.03, M.walnut, x, 0.12, BACK_Z - 0.005, { r: 0.01 });
      if (!M.fridgeGlow) M.fridgeGlow = new THREE.MeshBasicMaterial({ color: 0x9fd8ff, toneMapped: false, transparent: true, opacity: 0.55 });
      blk(0.46, 0.6, 0.01, M.fridgeGlow, x, 0.18, BACK_Z - 0.022, {});
      // 冷柜里的瓶子剪影
      for (let k = 0; k < 4; k++) blk(0.05, 0.22, 0.004, M.black, x - 0.15 + k * 0.1, 0.2 + (k % 2) * 0.3, BACK_Z - 0.028, {});
      blk(0.46, 0.6, 0.006, M.glassShelf, x, 0.18, BACK_Z - 0.032, {});
    } else {
      blk(0.56, 0.72, 0.03, M.walnut, x, 0.12, BACK_Z - 0.005, { r: 0.01 });
      blk(0.44, 0.56, 0.012, M.walnutMatte, x, 0.2, BACK_Z - 0.022, { r: 0.004 });
      part(cyl(0.006, 0.006, 0.12, 8), M.brass, x + (i % 2 ? -0.22 : 0.22), 0.6, BACK_Z - 0.04, {});
    }
  });
  blk(W, 0.1, 0.04, M.black, cx, 0, BACK_Z + 0.03, {});
  // 镜面背板 + 每格暖光
  const mirH = 2.72 - BACK_TOP;
  blk(W, mirH, 0.02, M.mirror, cx, BACK_TOP, ZN - 0.01, {});
  const bayGlow = new THREE.MeshBasicMaterial({ map: canvasTex(128, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, h, 0, 0);
    gr.addColorStop(0, 'rgba(255,170,80,0.0)'); gr.addColorStop(0.15, 'rgba(255,170,80,0.55)'); gr.addColorStop(0.5, 'rgba(255,190,110,0.35)'); gr.addColorStop(1, 'rgba(255,160,70,0.05)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    const gx = g.createLinearGradient(0, 0, w, 0); gx.addColorStop(0, 'rgba(0,0,0,0.6)'); gx.addColorStop(0.2, 'rgba(0,0,0,0)'); gx.addColorStop(0.8, 'rgba(0,0,0,0)'); gx.addColorStop(1, 'rgba(0,0,0,0.6)');
    g.globalCompositeOperation = 'destination-out'; g.fillStyle = gx; g.fillRect(0, 0, w, h);
  }), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  M.bayGlow = bayGlow;
  // 壁柱 + 层板 + 灯带 + 酒瓶
  const bottles = [];
  const r = rng(42);
  const types = ['whisky', 'gin', 'champ', 'liqueur', 'tall'];
  for (let b = 0; b < BAYS.length; b++) {
    part(rbox(0.14, 2.95 - BACK_TOP, 0.36, 0.02), M.walnut, BAYS[b], BACK_TOP + (2.95 - BACK_TOP) / 2, ZN - 0.18, { cast: true });
    part(bx(0.15, 0.03, 0.37), M.brass, BAYS[b], 2.12 + 0.5, ZN - 0.18, {});
    if (b === BAYS.length - 1) break;
    const a = BAYS[b] + 0.08, c = BAYS[b + 1] - 0.08, bw = c - a, bc = (a + c) / 2;
    part(new THREE.PlaneGeometry(bw, mirH), bayGlow, bc, BACK_TOP + mirH / 2, ZN - 0.022, {});
    for (const y of [1.42, 1.84, 2.26]) {
      blk(bw, 0.012, 0.27, M.glassShelf, bc, y, ZN - 0.155, {});
      blk(bw, 0.008, 0.012, M.led, bc, y - 0.008, ZN - 0.285, {});
      blk(bw, 0.012, 0.02, M.brass, bc, y - 0.002, ZN - 0.29, {});
      // 一排酒瓶
      let x = a + 0.06;
      while (x < c - 0.05) {
        const type = types[Math.floor(r() * types.length)];
        const inf = BOTTLE_INFO[type];
        const s = 0.95 + r() * 0.15;
        if (x + inf.r * s > c - 0.03) break;
        x += inf.r * s;
        bottles.push({ type, x, y: y + 0.012, z: ZN - 0.17 + (r() - 0.5) * 0.06, tint: GLASS_TINTS[Math.floor(r() * GLASS_TINTS.length)], label: Math.floor(r() * 4), s, ry: (r() - 0.5) * 0.6, cap: [0xd6b068, 0x111111, 0xc0c0c8, 0x8a1a1a][Math.floor(r() * 4)] });
        x += inf.r * s + 0.012 + r() * 0.02;
      }
    }
  }
  // 顶部冠线 + 下照筒灯
  blk(W + 0.3, 0.2, 0.42, M.walnut, cx, 2.75, ZN - 0.21, { r: 0.02, cast: true });
  blk(W + 0.36, 0.04, 0.46, M.brass, cx, 2.95, ZN - 0.23, {});
  for (let x = x0 + 0.5; x < x1; x += 1.07) part(cyl(0.035, 0.035, 0.01, 16), M.bulb, x, 2.745, ZN - 0.3, {});
  // 冠线以上：木护板（霓虹灯牌挂这里）
  blk(W, HC - 2.99, 0.04, M.walnutMatte, cx, 2.99, ZN - 0.02, {});
  // 背吧台面上：工作酒瓶（调酒师用）
  placeBottles(bottles);
  // 背吧台面上：一排倒扣的古典杯 + 杯垫
  blk(0.7, 0.008, 0.26, new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.9 }), -11.0, BACK_TOP, -24.9, {});
  const rocksG = glassGeo('rocks');
  const rim = new THREE.InstancedMesh(rocksG, M.glass, 10);
  const o = new THREE.Object3D();
  for (let i = 0; i < 10; i++) { o.position.set(-11.3 + (i % 5) * 0.12, BACK_TOP + 0.008 + 0.092, -24.97 + Math.floor(i / 5) * 0.12); o.rotation.set(Math.PI, 0, 0); o.updateMatrix(); rim.setMatrixAt(i, o.matrix); }
  rim.renderOrder = 2; scene.add(rim);
  // 酒桶装饰（回头段旁）
  // （原来是 Poly Haven 酒桶模型，一个就 1 万多面；改成程序化橡木桶，几百面，近看一样）
  barrel(-12.9, -28.4, 0.4);
}
/** 程序化橡木桶：鼓肚的桶身 + 三道黑铁箍 + 桶盖 */
function barrel(x, z, ry) {
  const H = 0.87, R = 0.29, Rb = 0.245;
  const prof = [];
  for (let i = 0; i <= 8; i++) { const t = i / 8; prof.push([Rb + (R - Rb) * Math.sin(t * Math.PI), t * H]); }
  const body = gk('barrelBody', () => scaleUVs(lathe(prof, 24), 2.4, 1.2));
  if (!M.oak) M.oak = pbr('floorwood', { tile: 0.9, color: 0xe8b078, roughness: 0.62, envMapIntensity: 0.45 });
  if (!M.iron) M.iron = new THREE.MeshStandardMaterial({ color: 0x1c1a18, metalness: 0.8, roughness: 0.5, envMapIntensity: 0.5 });
  part(body, M.oak, x, 0, z, { ry, cast: true });
  for (const t of [0.1, 0.3, 0.7, 0.9]) {
    const r = Rb + (R - Rb) * Math.sin(t * Math.PI) + 0.004;
    part(cyl(r, r, 0.045, 24, true), M.iron, x, t * H, z, {});
  }
  const lid = gk('barrelLid', () => { const g = new THREE.CircleGeometry(Rb - 0.01, 24); g.rotateX(-Math.PI / 2); return g; });
  part(lid, M.oak, x, H - 0.012, z, { ry, cast: true });
  addCollider(x - 0.3, x + 0.3, 0, H, z - 0.3, z + 0.3);
}
function scaleUVs(g, sx, sy) { const uv = g.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * sx, uv.getY(k) * sy); return g; }

// ============================================================
//  休息区：地毯、沙发、扶手椅、茶几、吊灯、绿植、挂画；右舷小舞台 + 三角钢琴；霓虹灯牌
// ============================================================
const STAGE = { x1: 6.4, x2: XW, z1: -29.7, z2: ZN, h: 0.24 };
const PIANO = { x: 10.9, z: -27.35, yaw: -Math.PI / 2 };
const loungeSeats = []; // 玩家可以坐的位置 { seat:V3, yaw, approach, taken }
function rug(x, z, w, d, ry = 0) {
  const g = planeGeo(w, d); g.rotateX(-Math.PI / 2);
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / w, uv.getY(i) / d);
  const m = part(g, M.rug, x, 0.032, z, { ry });
  // 地毯边缘厚度（细条）
  for (const [dx, dz, ww, dd] of [[0, d / 2, w, 0.02], [0, -d / 2, w, 0.02], [w / 2, 0, 0.02, d], [-w / 2, 0, 0.02, d]]) {
    const c = rotXZ(new V3(dx, 0, dz), ry);
    part(bx(ww, 0.012, dd), M.rugEdge, x + c.x, 0.026, z + c.z, { ry });
  }
  return m;
}
function sideLamp(x, z) {
  // 边几台灯：黄铜底座 + 亚麻灯罩（自发光）
  const y = 0.55;
  part(gk('lampBase', () => lathe([[0, 0], [0.07, 0], [0.075, 0.015], [0.03, 0.03], [0.045, 0.12], [0.05, 0.2], [0.03, 0.27], [0.012, 0.3], [0.008, 0.38], [0, 0.38]], 20)), M.brass, x, y, z, { cast: true });
  const shade = part(gk('lampShade', () => { const g = new THREE.CylinderGeometry(0.11, 0.16, 0.2, HIGH ? 28 : 16, 1, true); return g; }), M.shade, x, y + 0.44, z, {});
  shade.castShadow = false;
  part(sph(0.03, 10, 8), M.bulb, x, y + 0.4, z, {});
  // 灯罩下的光斑
  const spot = part(gk('lampSpot2', () => { const g = new THREE.CircleGeometry(0.42, 24); g.rotateX(-Math.PI / 2); return g; }), glowMat(), x, y + 0.004, z, {});
  spot.renderOrder = 3;
}
async function model(id, o, fallback) {
  const m = await tryModel(id, o);
  if (!m && fallback) { try { fallback(); } catch (e) { console.warn(e); } }
  return m;
}
function fallbackSofa(x, z, ry, w = 2.2) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; scene.add(g);
  part(rbox(w, 0.42, 0.9, 0.06, 3), M.leatherDark, 0, 0.21, 0, { parent: g, cast: true });
  part(rbox(w, 0.45, 0.22, 0.08, 3), M.leatherDark, 0, 0.65, -0.34, { parent: g, cast: true });
  for (const s of [-1, 1]) part(rbox(0.2, 0.62, 0.9, 0.08, 3), M.leatherDark, s * (w / 2 - 0.1), 0.31, 0, { parent: g, cast: true });
  colliderFromGroup(g);
}
function colliderFromGroup(g) { g.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(g); addCollider(b.min.x, b.max.x, 0, b.max.y, b.min.z, b.max.z); }
function fallbackTable(x, z, r = 0.6) {
  part(cyl(r, r, 0.04, 32), M.marble, x, 0.44, z, { cast: true });
  part(cyl(0.06, 0.12, 0.42, 16), M.brass, x, 0.21, z, {});
  addCollider(x - r * 0.8, x + r * 0.8, 0, 0.46, z - r * 0.8, z + r * 0.8);
}
function buildLounge() {
  // —— 左舷休息区 A：靠窗长沙发 + 圆茶几 + 两把扶手椅 ——
  rug(-10.2, -34.2, 4.6, 3.6, Math.PI / 2);
  model('sofa_03', { x: -12.55, y: 0, z: -34.2, rotY: Math.PI / 2, width: 2.5, collide: 0.06 }, () => fallbackSofa(-12.55, -34.2, Math.PI / 2, 2.4));
  marbleTable(-10.5, -34.2, 0.52);
  for (const z of [-35.15, -33.25]) model('ArmChair_01', { x: -8.75, y: 0, z, rotY: -Math.PI / 2, height: 1.0, collide: 0.06 }, () => fallbackSofa(-8.75, z, -Math.PI / 2, 0.85));
  loungeSeats.push({ seat: new V3(-8.83, 0.44, -35.15), yaw: -Math.PI / 2, approach: new V3(-9.45, 0, -35.95), name: '扶手椅' });
  loungeSeats.push({ seat: new V3(-8.83, 0.44, -33.25), yaw: -Math.PI / 2, approach: new V3(-9.45, 0, -32.45), name: '扶手椅' });
  sideTable(-12.75, -36.0); sideLamp(-12.75, -36.0);
  sideTable(-12.75, -32.35); sideLamp(-12.75, -32.35);
  // —— 左舷休息区 B：两张小沙发面对面 ——
  rug(-9.6, -40.2, 4.2, 3.2, 0);
  model('Sofa_01', { x: -9.6, y: 0, z: -38.85, rotY: Math.PI, width: 1.75, collide: 0.06 }, () => fallbackSofa(-9.6, -38.85, Math.PI, 1.75));
  model('Sofa_01', { x: -9.6, y: 0, z: -41.6, rotY: 0, width: 1.75, collide: 0.06 }, () => fallbackSofa(-9.6, -41.6, 0, 1.75));
  marbleTable(-9.6, -40.22, 0.48);
  model('Ottoman_01', { x: -11.75, y: 0, z: -40.2, rotY: Math.PI / 2, width: 0.62, collide: 0.05 });
  palmPlant(-13.0, -43.2, 1.35, 1);
  palmPlant(-6.8, -43.25, 1.2, 2);
  // —— 右舷休息区 C：一对中古躺椅 ——
  rug(9.2, -34.0, 4.4, 3.4, 0);
  model('mid_century_lounge_chair', { x: 8.05, y: 0, z: -33.3, rotY: Math.PI - 0.5, height: 0.98, collide: 0.15 });
  model('mid_century_lounge_chair', { x: 10.45, y: 0, z: -33.3, rotY: Math.PI + 0.5, height: 0.98, collide: 0.15 });
  marbleTable(9.25, -34.95, 0.45);
  model('ArmChair_01', { x: 9.25, y: 0, z: -36.55, rotY: 0, height: 1.0, collide: 0.06 });
  loungeSeats.push({ seat: new V3(9.25, 0.44, -36.48), yaw: 0, approach: new V3(10.05, 0, -35.85), name: '扶手椅' });
  // —— 右舷休息区 D：靠窗长沙发 ——
  rug(10.4, -40.4, 4.0, 3.2, Math.PI / 2);
  model('sofa_03', { x: 12.55, y: 0, z: -40.4, rotY: -Math.PI / 2, width: 2.5, collide: 0.06 }, () => fallbackSofa(12.55, -40.4, -Math.PI / 2, 2.4));
  marbleTable(10.5, -40.4, 0.52);
  model('ArmChair_01', { x: 8.75, y: 0, z: -40.4, rotY: Math.PI / 2, height: 1.0, collide: 0.06 });
  loungeSeats.push({ seat: new V3(8.83, 0.44, -40.4), yaw: Math.PI / 2, approach: new V3(9.45, 0, -41.2), name: '扶手椅' });
  sideTable(12.75, -42.2); sideLamp(12.75, -42.2);
  sideTable(12.75, -38.6); sideLamp(12.75, -38.6);
  palmPlant(13.0, -43.2, 1.35, 3);
  palmPlant(6.6, -43.25, 1.2, 4);
  // 门两侧
  for (const sx of [-1, 1]) {
    palmPlant(sx * 2.75, -43.3, 1.25, 5);
    palmPlant(sx * 2.75, -25.15, 1.25, 6);
  }
  // 茶几上的小东西
  for (const [x, z] of [[-10.5, -34.2], [-9.6, -40.22], [10.5, -40.4]]) {
    succulent(x + 0.12, 0.49, z - 0.1);
    candle(x - 0.18, 0.49, z + 0.12);
  }
  candle(9.25, 0.49, -34.95);
  // 墙上：挂画、挂钟、镜子
  model('hanging_picture_frame_02', { x: -8.0, y: 1.55, z: ZS + 0.03, width: 1.1, cast: false });
  model('hanging_picture_frame_02', { x: 8.0, y: 1.55, z: ZS + 0.03, width: 1.1, cast: false });
  model('wall_clock', { x: 0, y: 3.02, z: ZS + 0.03, width: 0.42, cast: false });
  ovalMirror(-4.2, 1.95, ZS + 0.03);
  ovalMirror(4.2, 1.95, ZS + 0.03);
}
function candle(x, y, z) {
  part(gk('candleGlass', () => lathe([[0, 0], [0.035, 0], [0.04, 0.09], [0.037, 0.09], [0.032, 0.004], [0, 0.004]], 18)), M.amberGlass, x, y, z, {});
  part(sph(0.009, 8, 6), M.flame, x, y + 0.035, z, { s: 1 }).scale.set(1, 1.8, 1);
  const s = part(gk('candleSpot', () => { const g = new THREE.CircleGeometry(0.16, 20); g.rotateX(-Math.PI / 2); return g; }), glowMat(), x, y + 0.003, z, {});
  s.renderOrder = 3;
  flames.push(s);
}
const flames = [];

// —— 灯具：吧台上方玻璃吊灯，休息区水晶吊灯 ——
function buildLamps() {
  for (const x of [-12.2, -10.2, -8.2, -6.2]) {
    pendant(x, -26.35);
    part(sph(0.035, 12, 10), M.bulb, x, HC - 0.86, -26.35, {});
    const s = part(gk('barSpot', () => { const g = new THREE.CircleGeometry(0.34, 24); g.rotateX(-Math.PI / 2); return g; }), glowMat(), x, TOP_Y + 0.002, -26.45, {});
    s.renderOrder = 3;
  }
  for (const [x, z] of [[-10.3, -34.2], [-9.6, -40.2], [9.25, -34.6], [10.4, -40.4]]) {
    chandelier(x, z);
    // 吊灯“灯泡”的光晕
    for (let k = 0; k < 6; k++) { const a = k / 6 * TAU; part(sph(0.022, 8, 6), M.bulb, x + Math.cos(a) * 0.26, HC - 0.72, z + Math.sin(a) * 0.26, {}); }
    const halo = new THREE.Sprite(haloMat()); halo.position.set(x, HC - 0.7, z); halo.scale.set(1.4, 1.4, 1); scene.add(halo);
  }
  // 船尾大门正对的中央通道：两盏吊灯 + 地上的暖色光斑，从船尾平台往门里看不再是一片黑
  for (const z of [-39.6, -33.6]) {
    chandelier(0, z);
    for (let k = 0; k < 6; k++) { const a = k / 6 * TAU; part(sph(0.022, 8, 6), M.bulb, Math.cos(a) * 0.26, HC - 0.72, z + Math.sin(a) * 0.26, {}); }
    const halo = new THREE.Sprite(haloMat()); halo.position.set(0, HC - 0.7, z); halo.scale.set(1.4, 1.4, 1); scene.add(halo);
    const s = part(gk('aislePool', () => { const g = new THREE.CircleGeometry(1.3, 32); g.rotateX(-Math.PI / 2); return g; }), glowMat(), 0, 0.03, z, {});
    s.renderOrder = 3;
  }
}
let _halo = null;
function haloMat() {
  if (_halo) return _halo;
  const t = canvasTex(128, 128, (g, w, h) => { const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); r.addColorStop(0, 'rgba(255,200,130,0.55)'); r.addColorStop(0.3, 'rgba(255,170,90,0.18)'); r.addColorStop(1, 'rgba(255,150,70,0)'); g.fillStyle = r; g.fillRect(0, 0, w, h); });
  _halo = new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  return _halo;
}

// —— 霓虹灯牌“海风酒吧” ——
const neon = { mats: [], t: 0 };
function neonTex(text, color, w = 1024, h = 256, size = 150, wave = true) {
  return canvasTex(w, h, (g) => {
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `600 ${size}px ${FONT}`;
    const draw = (lw, col, blur) => {
      g.shadowColor = color; g.shadowBlur = blur; g.lineWidth = lw; g.strokeStyle = col; g.lineJoin = 'round';
      g.strokeText(text, w / 2 + (wave ? 70 : 0), h / 2 + 6);
      if (wave) {
        g.beginPath();
        for (let i = 0; i <= 40; i++) { const x = 40 + i * 3.6, y = h / 2 + Math.sin(i / 40 * TAU * 1.5) * 26; i ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.stroke();
        g.beginPath();
        for (let i = 0; i <= 40; i++) { const x = 40 + i * 3.6, y = h / 2 + 46 + Math.sin(i / 40 * TAU * 1.5) * 20; i ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.stroke();
      }
    };
    draw(16, color, 40); draw(9, color, 20); draw(3.5, '#ffffff', 6);
  });
}
function buildNeon() {
  const cx = (BAYS[0] + BAYS[BAYS.length - 1]) / 2;
  // 黑色背板（让霓虹更跳）
  blk(3.4, 0.62, 0.03, M.lacquer, cx, 3.04, ZN - 0.055, { r: 0.012 });
  const tex = neonTex('海风酒吧', '#ff5aa8');
  const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, color: 0xffffff });
  const sign = part(new THREE.PlaneGeometry(3.2, 0.8), m, cx, 3.35, ZN - 0.08, { ry: Math.PI });
  sign.renderOrder = 5;
  neon.mats.push(m);
  // 墙上的粉色泛光
  const wash = part(new THREE.PlaneGeometry(4.6, 1.0), new THREE.MeshBasicMaterial({ map: canvasTex(256, 64, (g, w, h) => { const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); r.addColorStop(0, 'rgba(255,90,168,0.35)'); r.addColorStop(1, 'rgba(255,90,168,0)'); g.fillStyle = r; g.fillRect(0, 0, w, h); }), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }), cx, 3.33, ZN - 0.035, { ry: Math.PI });
  wash.renderOrder = 4;
  neon.mats.push(wash.material);
  // 舞台上方：蓝色小霓虹“现场钢琴”
  const t2 = neonTex('现场钢琴', '#5ad8ff', 1024, 256, 130, false);
  const m2 = new THREE.MeshBasicMaterial({ map: t2, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const s2 = part(new THREE.PlaneGeometry(1.8, 0.45), m2, (STAGE.x1 + STAGE.x2) / 2, 3.2, ZN - 0.09, { ry: Math.PI });
  s2.renderOrder = 5;
  neon.mats.push(m2);
}
function updateNeon(dt, t) {
  // 偶尔轻微闪烁
  const f = (Math.sin(t * 31) > 0.995 || (t % 9 > 8.85 && t % 9 < 8.95)) ? 0.55 : 1;
  neon.mats.forEach((m, i) => { m.opacity = (i === 1 ? 0.9 : 1) * f; });
  for (const s of flames) s.material.opacity = 1; // 共享材质，不单独闪
}

// —— 舞台 ——
function buildStage() {
  const { x1, x2, z1, z2, h } = STAGE;
  const w = x2 - x1, d = z2 - z1;
  // 台面（深色木地板，可站立）
  const top = blk(w, h, d, M.stageWood, (x1 + x2) / 2, 0, (z1 + z2) / 2, { walk: true, r: 0.015 });
  top.receiveShadow = true;
  // 黄铜包边 + 台口暖光灯带
  part(bx(w, 0.03, 0.035), M.brass, (x1 + x2) / 2, h - 0.015, z1 - 0.005, {});
  part(bx(0.035, 0.03, d), M.brass, x1 - 0.005, h - 0.015, (z1 + z2) / 2, {});
  part(bx(w - 0.1, 0.012, 0.01), M.led, (x1 + x2) / 2, 0.05, z1 - 0.012, {});
  part(bx(0.01, 0.012, d - 0.1), M.led, x1 - 0.012, 0.05, (z1 + z2) / 2, {});
  // 天鹅绒幕布背景（褶皱）
  const cg = gk('stageCurtain', () => {
    const W = w, H = HC - h - 0.05, nx = HIGH ? 90 : 40;
    const g = new THREE.PlaneGeometry(W, H, nx, 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) / W * Math.PI * 26) * 0.045);
    g.computeVertexNormals(); return g;
  });
  part(cg, M.velvet, (x1 + x2) / 2, h + (HC - h - 0.05) / 2, ZN - 0.08, { ry: Math.PI });
  // 侧幕（挡住舞台左侧的墙边）
  const sideG = gk('sideCurtain', () => {
    const W = 0.9, H = HC - h - 0.05, nx = HIGH ? 24 : 12;
    const g = new THREE.PlaneGeometry(W, H, nx, 6);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const v = p.getY(i) / H + 0.5; p.setZ(i, Math.sin(p.getX(i) / W * Math.PI * 7) * 0.05 * (0.5 + v)); p.setX(i, p.getX(i) * (0.55 + 0.45 * v)); }
    g.computeVertexNormals(); return g;
  });
  part(sideG, M.velvet, x1 + 0.45, h + (HC - h - 0.05) / 2, ZN - 0.25, { ry: Math.PI });
  // 幕布顶上的黄铜帘杆 + 帷幔
  part(cyl(0.025, 0.025, w, 12), M.brass, (x1 + x2) / 2, HC - 0.12, ZN - 0.2, { rz: Math.PI / 2 });
  // 舞台追光：天花上的灯筒 + 透明光锥
  for (const [x, z] of [[9.0, -28.6], [12.3, -28.6]]) {
    const can = new THREE.Group(); can.position.set(x, HC - 0.1, z); scene.add(can);
    part(cyl(0.07, 0.08, 0.22, 16), M.black, 0, -0.12, 0, { parent: can, rx: 0.5 });
    part(cyl(0.06, 0.06, 0.01, 16), M.bulb, 0, -0.23, 0.05, { parent: can, rx: 0.5 });
    const target = new V3(PIANO.x - 0.2, h, PIANO.z);
    const from = new V3(x, HC - 0.25, z);
    const L = from.distanceTo(target);
    const cone = new THREE.Mesh(gk('beam', () => { const c = new THREE.CylinderGeometry(0.05, 0.75, 1, 24, 1, true); c.translate(0, -0.5, 0); return c; }), beamMat());
    cone.position.copy(from); cone.scale.set(1, L, 1);
    cone.quaternion.setFromUnitVectors(new V3(0, -1, 0), target.clone().sub(from).normalize());
    cone.renderOrder = 6; scene.add(cone);
  }
  const pool = part(gk('stagePool', () => { const g = new THREE.CircleGeometry(1.5, 32); g.rotateX(-Math.PI / 2); return g; }), glowMat(), PIANO.x - 0.4, h + 0.004, PIANO.z, {});
  pool.renderOrder = 3; pool.scale.set(1.2, 1, 0.9);
  // 话筒架
  const mx = 8.0, mz = -28.6;
  part(cyl(0.12, 0.13, 0.02, 20), M.black, mx, h + 0.01, mz, {});
  part(cyl(0.008, 0.008, 1.45, 8), M.chrome, mx, h + 0.74, mz, {});
  part(cyl(0.006, 0.006, 0.4, 8), M.chrome, mx - 0.12, h + 1.42, mz + 0.05, { rz: 1.1 });
  part(gk('mic', () => lathe([[0, 0], [0.012, 0], [0.016, 0.1], [0.024, 0.12], [0.025, 0.15], [0.02, 0.17], [0, 0.175]], 16)), M.chrome, mx - 0.3, h + 1.5, mz + 0.05, { rz: 1.1 });
}
let _beam = null;
function beamMat() {
  if (_beam) return _beam;
  const t = canvasTex(64, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(255,225,170,0.22)'); gr.addColorStop(1, 'rgba(255,215,160,0.02)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
  _beam = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false });
  return _beam;
}

// —— 三角钢琴（程序化）：局部坐标 键盘在 z=0（琴凳在 -z），尾部在 +z；低音直边在 +x ——
const piano = { keysW: null, keysB: null, wx: [], press: new Float32Array(88), group: null };
function pianoOutline() {
  const s = new THREE.Shape();
  s.moveTo(-0.74, 0); s.lineTo(0.74, 0); s.lineTo(0.74, 1.6);
  s.bezierCurveTo(0.74, 1.98, 0.18, 2.0, 0.02, 1.72);
  s.bezierCurveTo(-0.16, 1.38, -0.74, 1.25, -0.74, 0.78);
  s.lineTo(-0.74, 0);
  return s;
}
function buildPiano() {
  const g = new THREE.Group(); g.position.set(PIANO.x, STAGE.h, PIANO.z); g.rotation.y = PIANO.yaw; scene.add(g);
  piano.group = g;
  const lac = M.lacquer;
  const outline = pianoOutline();
  // 琴身侧板（带内孔，掀盖后能看到内部）
  const rimS = pianoOutline();
  const inner = new THREE.Path(); const pts = outline.getPoints(HIGH ? 16 : 10);
  const c = new V3(0, 0.85, 0);
  pts.slice().reverse().forEach((p, i) => { const q = new THREE.Vector2(c.x + (p.x - c.x) * 0.95, c.y + (p.y - c.y) * 0.965 + 0.012); i ? inner.lineTo(q.x, q.y) : inner.moveTo(q.x, q.y); });
  rimS.holes.push(inner);
  const rimG = new THREE.ExtrudeGeometry(rimS, { depth: 0.29, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: HIGH ? 2 : 1, curveSegments: HIGH ? 16 : 10 });
  rimG.rotateX(Math.PI / 2); rimG.translate(0, 1.0, 0);
  part(rimG, lac, 0, 0, 0, { parent: g, cast: true });
  // 底板
  const botG = new THREE.ExtrudeGeometry(outline, { depth: 0.03, bevelEnabled: false, curveSegments: HIGH ? 24 : 10 });
  botG.rotateX(Math.PI / 2); botG.translate(0, 0.72, 0);
  part(botG, lac, 0, 0, 0, { parent: g });
  // 音板（云杉木）+ 金色铸铁骨架 + 琴弦
  const sbG = new THREE.ShapeGeometry(outline, HIGH ? 24 : 10); sbG.rotateX(Math.PI / 2); sbG.scale(0.95, 1, 0.96);
  part(sbG, M.spruce, 0, 0.8, 0.02, { parent: g });
  const plate = new THREE.Shape(); plate.moveTo(-0.66, 0.12); plate.lineTo(0.66, 0.12); plate.lineTo(0.66, 1.55); plate.bezierCurveTo(0.66, 1.85, 0.2, 1.86, 0.05, 1.62); plate.bezierCurveTo(-0.1, 1.35, -0.66, 1.2, -0.66, 0.8); plate.closePath();
  const hole = (x, y, r) => { const h = new THREE.Path(); h.absarc(x, y, r, 0, TAU, true); plate.holes.push(h); };
  hole(-0.3, 0.55, 0.13); hole(0.15, 0.6, 0.15); hole(0.4, 1.05, 0.14); hole(-0.05, 1.1, 0.1);
  const plG = new THREE.ExtrudeGeometry(plate, { depth: 0.015, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 1, curveSegments: 16 });
  plG.rotateX(Math.PI / 2); plG.translate(0, 0.87, 0);
  part(plG, M.goldPlate, 0, 0, 0, { parent: g });
  // 琴弦（细线）
  const sp = [];
  for (let i = 0; i < 70; i++) {
    const x = -0.6 + i / 69 * 1.22;
    const len = lerp(0.65, 1.62, (x + 0.62) / 1.24) * (x < -0.2 ? 0.85 : 1);
    sp.push(x, 0.878, 0.14, x * 0.92 + (x > 0.2 ? -0.06 : 0), 0.878, 0.14 + len);
  }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  g.add(new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ color: 0xcfc6b0 })));
  // 键床 + 两侧琴颊 + 键盘盖
  part(rbox(1.5, 0.07, 0.34, 0.012), lac, 0, 0.665, -0.13, { parent: g, cast: true });
  for (const s of [-1, 1]) part(rbox(0.07, 0.14, 0.36, 0.02), lac, s * 0.715, 0.7, -0.13, { parent: g });
  part(rbox(1.38, 0.1, 0.05, 0.01), lac, 0, 0.75, -0.02, { parent: g });
  // 键盘
  const WK = 52, kw = 1.34 / WK;
  const wG = rbox(kw - 0.0015, 0.022, 0.15, 0.002, 1), bG = rbox(kw * 0.55, 0.02, 0.095, 0.002, 1);
  const wm = new THREE.InstancedMesh(wG, M.ivory, WK);
  const blackPattern = [1, 0, 1, 1, 0, 1, 1]; // 从 A 开始：A# 有，B 后无，C# D# 有，E 后无，F# G# 有
  const bl = [];
  const o = new THREE.Object3D();
  for (let i = 0; i < WK; i++) {
    const x = -0.67 + (i + 0.5) * kw;
    o.position.set(x, 0.711, -0.2); o.rotation.set(0, 0, 0); o.updateMatrix(); wm.setMatrixAt(i, o.matrix);
    piano.wx.push(x);
    if (i < WK - 1 && blackPattern[i % 7]) bl.push(x + kw / 2);
  }
  // 键盘反向（低音在 +x）：镜像 x
  const bm2 = new THREE.InstancedMesh(bG, M.ebony, bl.length);
  bl.forEach((x, i) => { o.position.set(x, 0.728, -0.165); o.updateMatrix(); bm2.setMatrixAt(i, o.matrix); });
  wm.scale.x = -1; bm2.scale.x = -1;
  g.add(wm, bm2);
  piano.keysW = wm; piano.keysB = bm2; piano.bx = bl;
  // 谱架
  part(rbox(0.72, 0.24, 0.012, 0.006), lac, 0, 0.92, 0.07, { parent: g, rx: -0.25 });
  const sheet = part(new THREE.PlaneGeometry(0.42, 0.2), new THREE.MeshStandardMaterial({ map: sheetTex(), roughness: 0.9 }), 0, 0.925, 0.06, { parent: g, rx: -0.25, ry: Math.PI });
  sheet.rotation.set(-0.25, Math.PI, 0, 'YXZ');
  // 琴盖（低音侧铰链，撑开）
  const lidPivot = new THREE.Group(); lidPivot.position.set(0.74, 1.012, 0); lidPivot.rotation.z = -0.52; g.add(lidPivot);
  const lidG = new THREE.ExtrudeGeometry(outline, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1, curveSegments: HIGH ? 16 : 10 });
  lidG.rotateX(Math.PI / 2); lidG.translate(-0.74, 0.022, 0);
  part(lidG, lac, 0, 0, 0, { parent: lidPivot, cast: true });
  // 撑杆
  part(cyl(0.008, 0.008, 0.62, 8), lac, -0.56, 1.3, 0.95, { parent: g, rz: -0.22 });
  // 琴腿（带黄铜脚轮）
  const legG = gk('pianoLeg', () => lathe([[0, 0], [0.04, 0], [0.045, 0.04], [0.04, 0.06], [0.05, 0.08], [0.06, 0.45], [0.075, 0.6], [0.08, 0.64], [0.0, 0.64]], 16));
  for (const [x, z] of [[0.62, 0.08], [-0.62, 0.08], [0.45, 1.6]]) {
    part(legG, lac, x, 0.06, z, { parent: g, cast: true });
    part(sph(0.035, 10, 8), M.brass, x, 0.035, z, { parent: g });
  }
  // 踏板架
  for (const s of [-1, 1]) part(rbox(0.03, 0.62, 0.05, 0.01), lac, s * 0.09, 0.1, 0.18, { parent: g });
  part(rbox(0.28, 0.08, 0.12, 0.015), lac, 0, 0.06, 0.15, { parent: g });
  for (const x of [-0.06, 0, 0.06]) part(rbox(0.025, 0.012, 0.09, 0.004), M.brass, x, 0.07, 0.07, { parent: g });
  // 琴凳
  const bench = new THREE.Group(); bench.position.set(0, 0, -0.62); g.add(bench);
  part(rbox(0.76, 0.08, 0.36, 0.03, 3), M.leatherDark, 0, 0.48, 0, { parent: bench, cast: true });
  for (const [x, z] of [[-0.33, -0.14], [0.33, -0.14], [-0.33, 0.14], [0.33, 0.14]]) part(cyl(0.02, 0.016, 0.46, 10), lac, x, 0.23, z, { parent: bench });
  // 碰撞
  g.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(g);
  addCollider(b.min.x + 0.05, b.max.x - 0.05, 0, 1.2, b.min.z + 0.05, b.max.z - 0.05);
}
function sheetTex() {
  return canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#f5efe0'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#333'; g.lineWidth = 1;
    for (let s = 0; s < 3; s++) for (let l = 0; l < 5; l++) { const y = 16 + s * 38 + l * 5; g.beginPath(); g.moveTo(10, y); g.lineTo(w - 10, y); g.stroke(); }
    g.fillStyle = '#222'; const r = rng(5);
    for (let s = 0; s < 3; s++) for (let n = 0; n < 16; n++) { g.beginPath(); g.ellipse(22 + n * 14, 16 + s * 38 + r() * 20, 3, 2.2, -0.4, 0, TAU); g.fill(); }
  });
}

// ============================================================
//  杯子：每种杯型的车削轮廓（外壁 → 杯口 → 内壁），液体按内壁轮廓生成
// ============================================================
const GLASSES = {
  martini: { outer: [[0, 0], [0.042, 0], [0.043, 0.004], [0.02, 0.007], [0.0045, 0.012], [0.004, 0.095], [0.007, 0.105], [0.062, 0.175]], inner: [[0.059, 0.175], [0.004, 0.11], [0, 0.108]], fill: 0.85 },
  coupe: { outer: [[0, 0], [0.038, 0], [0.039, 0.004], [0.018, 0.008], [0.004, 0.014], [0.0035, 0.085], [0.01, 0.095], [0.035, 0.103], [0.052, 0.118], [0.056, 0.14]], inner: [[0.054, 0.14], [0.05, 0.12], [0.033, 0.106], [0.008, 0.1], [0, 0.099]], fill: 0.85 },
  highball: { outer: [[0, 0], [0.031, 0], [0.033, 0.003], [0.034, 0.155]], inner: [[0.0315, 0.155], [0.0305, 0.016], [0, 0.014]], fill: 0.82 },
  rocks: { outer: [[0, 0], [0.04, 0], [0.042, 0.003], [0.044, 0.092]], inner: [[0.0415, 0.092], [0.0385, 0.018], [0, 0.016]], fill: 0.75 },
  wine: { outer: [[0, 0], [0.038, 0], [0.039, 0.003], [0.015, 0.007], [0.004, 0.012], [0.0035, 0.09], [0.012, 0.1], [0.036, 0.12], [0.044, 0.15], [0.04, 0.185], [0.035, 0.205]], inner: [[0.033, 0.205], [0.038, 0.185], [0.042, 0.15], [0.034, 0.122], [0.01, 0.104], [0, 0.102]], fill: 0.6 },
  flute: { outer: [[0, 0], [0.033, 0], [0.034, 0.003], [0.012, 0.007], [0.0035, 0.012], [0.0035, 0.085], [0.012, 0.095], [0.024, 0.13], [0.026, 0.2], [0.024, 0.235]], inner: [[0.0225, 0.235], [0.0245, 0.2], [0.0225, 0.13], [0.009, 0.098], [0, 0.096]], fill: 0.85 },
  mug: { outer: [[0, 0], [0.036, 0], [0.04, 0.006], [0.041, 0.095]], inner: [[0.0375, 0.095], [0.0365, 0.01], [0, 0.009]], fill: 0.88, ceramic: true },
  hurricane: { outer: [[0, 0], [0.034, 0], [0.035, 0.004], [0.012, 0.009], [0.006, 0.02], [0.006, 0.035], [0.025, 0.05], [0.042, 0.085], [0.036, 0.13], [0.03, 0.16], [0.04, 0.21], [0.044, 0.225]], inner: [[0.042, 0.225], [0.038, 0.21], [0.028, 0.16], [0.034, 0.13], [0.04, 0.085], [0.023, 0.052], [0, 0.045]], fill: 0.85 },
  tiki: { outer: [[0, 0], [0.038, 0], [0.04, 0.005], [0.042, 0.06], [0.038, 0.12], [0.043, 0.165]], inner: [[0.039, 0.165], [0.034, 0.12], [0.038, 0.06], [0.035, 0.012], [0, 0.01]], fill: 0.85, ceramic: true },
};
for (const k in GLASSES) {
  const g = GLASSES[k];
  g.rimR = g.outer[g.outer.length - 1][0]; g.H = g.outer[g.outer.length - 1][1];
  g.up = g.inner.slice().reverse(); // 内壁从下到上 [[r,y]]
  g.bottom = g.up[0][1];
}
function glassGeo(type) {
  return gk('glass' + type, () => {
    const g = GLASSES[type];
    const pts = [...g.outer, [g.rimR - 0.0012, g.H + 0.0012], ...g.inner];
    const geo = lathe(pts, 24);
    geo.computeVertexNormals();
    return geo;
  });
}
function innerR(type, y) {
  const up = GLASSES[type].up;
  for (let i = 0; i < up.length - 1; i++) {
    const [r0, y0] = up[i], [r1, y1] = up[i + 1];
    if (y <= y1 || i === up.length - 2) { const t = clamp((y - y0) / Math.max(1e-5, y1 - y0), 0, 1); return lerp(r0, r1, t); }
  }
  return up[up.length - 1][0];
}
/** 液体几何：f = 0..1 的满度 */
function liquidGeo(type, f) {
  const g = GLASSES[type];
  const y0 = g.bottom + 0.0015, y1 = lerp(y0, g.H - 0.004, clamp(f, 0, 1));
  const pts = [[0, y0]];
  for (const [r, y] of g.up) if (y > y0 && y < y1) pts.push([r * 0.96, y]);
  pts.splice(1, 0, [innerR(type, y0) * 0.96, y0]);
  pts.push([innerR(type, y1) * 0.96, y1], [0, y1]);
  const geo = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(Math.max(0.0001, r), y)), HIGH ? 20 : 12);
  return geo;
}
function liquidTopY(type, f) { const g = GLASSES[type]; const y0 = g.bottom + 0.0015; return lerp(y0, g.H - 0.004, clamp(f, 0, 1)); }

// ============================================================
//  饮品单（全部无酒精）
// ============================================================
const DRINKS = [
  { id: 'mojito', name: '薄荷莫吉托', icon: '🌿', glass: 'highball', color: 0xcfeab0, clear: true, method: 'build', bottle: 0, garnish: ['ice', 'mint', 'lime', 'straw'], desc: '青柠 + 鲜薄荷 + 苏打水 · 30 秒内跑得更快', fx: () => { buffs.speed = 30; toast('🌿 一口清凉直冲脑门！30 秒内跑得更快'); } },
  { id: 'ocean', name: '蓝色海洋', icon: '🌊', glass: 'martini', color: 0x2f8fe8, method: 'shake', bottle: 1, garnish: ['cherry', 'twist'], desc: '蓝柑糖浆 + 柠檬 + 椰子水 · 30 秒内跳得更高', fx: () => { buffs.jump = 30; toast('🌊 浑身轻飘飘！30 秒内跳得更高'); } },
  { id: 'sunset', name: '日落橙光', icon: '🌅', glass: 'hurricane', color: 0xff7a2a, method: 'shake', bottle: 2, garnish: ['ice', 'orange', 'umbrella', 'cherry'], desc: '橙汁 + 菠萝 + 红石榴糖浆 · 喝完暖洋洋', fx: () => { toast('🌅 像晒了一下午太阳，从里到外暖洋洋的'); glowBurst(0xff9a4a); } },
  { id: 'pinacolada', name: '椰林飘香', icon: '🥥', glass: 'tiki', color: 0xf3ead6, method: 'shake', bottle: 3, garnish: ['pineapple', 'umbrella', 'straw'], desc: '椰浆 + 菠萝汁，度假感拉满 · 30 秒内跳得更高', fx: () => { buffs.jump = 30; toast('🥥 度假模式开启！30 秒内跳得更高'); } },
  { id: 'apple', name: '气泡苹果“香槟”', icon: '🥂', glass: 'flute', color: 0xf0cf72, clear: true, method: 'build', bottle: 4, fizz: true, garnish: ['strawberry', 'bubbles'], desc: '无酒精苹果起泡饮 · 气泡在杯里一直往上冒', fx: () => { toast('🥂 叮！气泡在舌尖上跳舞'); sfx('clink'); } },
  { id: 'cola', name: '樱桃可乐', icon: '🍒', glass: 'highball', color: 0x3a150a, method: 'build', bottle: 5, fizz: true, garnish: ['ice', 'cherry', 'straw'], desc: '冰镇可乐 + 樱桃糖浆 · 气泡超足……', fx: () => { setTimeout(() => { sfx('burp'); toast('嗝～～～（旁边的人都看过来了）'); }, 600); } },
  { id: 'ginger', name: '姜汁汽水', icon: '🫚', glass: 'rocks', color: 0xe3b45a, clear: true, method: 'build', bottle: 5, fizz: true, garnish: ['ice', 'lemon'], desc: '鲜姜 + 柠檬 + 苏打 · 辣辣的，很提神', fx: () => { buffs.speed = 20; toast('🫚 辣得一激灵！20 秒内跑得更快'); } },
  { id: 'berry', name: '莓果宾治', icon: '🍓', glass: 'wine', color: 0xa0162e, method: 'build', bottle: 2, garnish: ['berries', 'mint'], desc: '树莓 + 蔓越莓 + 气泡水 · 酸酸甜甜', fx: () => { toast('🍓 酸酸甜甜，心情一下子变好了'); glowBurst(0xff5a7a); } },
  { id: 'pink', name: '粉红柠檬苏打', icon: '🍋', glass: 'coupe', color: 0xf7a0b8, method: 'shake', bottle: 1, garnish: ['twist'], desc: '柠檬 + 荔枝 + 玫瑰糖浆 · 30 秒内跳得更高', fx: () => { buffs.jump = 30; toast('🍋 轻盈得像要飘起来！30 秒内跳得更高'); } },
  { id: 'tea', name: '柠檬冰红茶', icon: '🧊', glass: 'highball', color: 0xb5541a, clear: true, method: 'build', bottle: 0, garnish: ['ice', 'lemon', 'straw'], desc: '锡兰红茶 + 柠檬 · 20 秒内跑得更快', fx: () => { buffs.speed = 20; toast('🧊 冰爽！20 秒内跑得更快'); } },
  { id: 'latte', name: '热拿铁', icon: '☕', glass: 'mug', color: 0xc8996a, method: 'coffee', garnish: ['foam', 'beans'], desc: '现磨浓缩 + 热牛奶 · 30 秒内跑得更快', fx: () => { buffs.speed = 30; toast('☕ 精神百倍！30 秒内跑得更快'); } },
  { id: 'cocoa', name: '热可可', icon: '🍫', glass: 'mug', color: 0x5a2e1a, method: 'coffee', garnish: ['marsh'], desc: '浓郁可可 + 棉花糖 · 暖手又暖心', fx: () => { toast('🍫 捧着热可可，整个人都软乎乎的'); glowBurst(0xffb070); } },
];

// ============================================================
//  NPC 与动作工具：两骨 IK（手伸到任意位置）、手持物体
// ============================================================
const ikArms = new Map(); // avatar → { R:{w,target,pole}, L:{...} }
function armOf(av, side) {
  let s = ikArms.get(av);
  if (!s) { s = { R: { w: 0, target: new V3(), pole: new V3(0, -1, 0), poleFn: null }, L: { w: 0, target: new V3(), pole: new V3(0, -1, 0), poleFn: null } }; ikArms.set(av, s); }
  return s[side];
}
const _a = new V3(), _b = new V3(), _c = new V3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _pq = new THREE.Quaternion();
function aimBone(bone, childW, targetW, w) {
  bone.getWorldPosition(_a);
  _b.copy(childW).sub(_a).normalize();
  _c.copy(targetW).sub(_a).normalize();
  _q.setFromUnitVectors(_b, _c);
  bone.getWorldQuaternion(_q2);
  _q.multiply(_q2);
  bone.parent.getWorldQuaternion(_pq);
  _pq.invert().multiply(_q);
  bone.quaternion.slerp(_pq, w);
  bone.updateMatrixWorld(true);
}
const PALM = 0.075;
function boneNames(side) { const s = side === 'R' ? '_r' : '_l'; return ['upperarm' + s, 'lowerarm' + s, 'hand' + s, 'middle_01' + s]; }
/** 手掌中心的世界坐标 */
function palmOf(av, side, out = new V3()) {
  if (!av.bones) return out.copy(av.root.position).add(new V3(0, 1, 0));
  const [, lo, ha, mi] = boneNames(side).map((n) => av.bones[n]);
  if (!ha) return out.copy(av.root.position).add(new V3(0, 1, 0));
  ha.getWorldPosition(out);
  const d = new V3();
  if (mi) mi.getWorldPosition(d).sub(out); else { lo.getWorldPosition(d); d.subVectors(out, d); }
  if (d.lengthSq() < 1e-8) return out;
  return out.addScaledVector(d.normalize(), PALM);
}
function solveArm(av, side, palmTarget, pole, w) {
  const [un, ln, hn, mn] = boneNames(side);
  const up = av.bones[un], lo = av.bones[ln], ha = av.bones[hn], mi = av.bones[mn];
  if (!up || !lo || !ha) return;
  const S = up.getWorldPosition(new V3()), E = lo.getWorldPosition(new V3()), H = ha.getWorldPosition(new V3());
  // 手腕目标 = 手掌目标 - 手掌方向 * PALM
  const hd = new V3(); if (mi) mi.getWorldPosition(hd).sub(H); else hd.subVectors(H, E);
  hd.normalize();
  const T = palmTarget.clone().addScaledVector(hd, -PALM);
  const L1 = S.distanceTo(E), L2 = E.distanceTo(H);
  const toT = T.clone().sub(S);
  const d = clamp(toT.length(), Math.abs(L1 - L2) + 0.02, L1 + L2 - 0.004);
  const a = toT.normalize();
  const p = pole.clone().addScaledVector(a, -pole.dot(a));
  if (p.lengthSq() < 1e-6) p.set(0, -1, 0);
  p.normalize();
  const cosA = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
  const Ed = S.clone().addScaledVector(a, L1 * cosA).addScaledVector(p, L1 * sinA);
  aimBone(up, E, Ed, w);
  const H2 = ha.getWorldPosition(new V3());
  aimBone(lo, H2, S.clone().addScaledVector(a, d), w);
}
/** 手持物体：每帧把物体放到手掌位置，朝向由 q（相对角色朝向）决定 */
const held = new Set();
function hold(obj, av, side, o = {}) {
  obj.userData.hold = { av, side, off: o.off || new V3(), euler: o.euler || new THREE.Euler(), grip: o.grip ?? 0.05 };
  if (o.attach !== false && av.attach) { av.attach(obj, side === 'R' ? 'handR' : 'handL'); } else scene.add(obj);
  held.add(obj);
}
function unhold(obj, pos, ry = 0) {
  held.delete(obj); delete obj.userData.hold;
  scene.add(obj);
  obj.position.copy(pos); obj.rotation.set(0, ry, 0); obj.scale.setScalar(1);
}
const _hq = new THREE.Quaternion(), _hq2 = new THREE.Quaternion(), _he = new THREE.Euler(), _hv = new V3(), _hs = new V3();
function updateHeld() {
  for (const obj of held) {
    const h = obj.userData.hold; if (!h) continue;
    const yaw = h.av.root.rotation.y;
    const P = palmOf(h.av, h.side, _hv);
    const off = rotXZ(h.off, yaw);
    P.add(off);
    // 物体的“握点”在 grip 高度：物体原点 = 握点 - R * (0, grip, 0)
    _he.set(h.euler.x, yaw + h.euler.y, h.euler.z, 'YXZ');
    _hq.setFromEuler(_he);
    const g = new V3(0, h.grip, 0).applyQuaternion(_hq);
    P.sub(g);
    const par = obj.parent;
    if (par && par !== scene) {
      par.updateMatrixWorld(true);
      obj.position.copy(P); par.worldToLocal(obj.position);
      par.getWorldQuaternion(_hq2); obj.quaternion.copy(_hq2.invert().multiply(_hq));
      par.getWorldScale(_hs); obj.scale.set(1 / _hs.x, 1 / _hs.y, 1 / _hs.z);
    } else { obj.position.copy(P); obj.quaternion.copy(_hq); }
  }
}
/** 让某只手的 IK 目标在 dur 秒内移到 to（w → 1） */
async function reach(av, side, to, dur = 0.45, o = {}) {
  const A = armOf(av, side);
  const from = A.w > 0.02 ? A.target.clone() : palmOf(av, side);
  const w0 = A.w;
  const toF = typeof to === 'function' ? to : () => to;
  await tween(dur, (k) => { const e = easeInOut(k); A.target.lerpVectors(from, toF(), e); A.w = lerp(w0, o.w ?? 1, e); });
}
async function relax(av, side, dur = 0.4) {
  const A = armOf(av, side); const w0 = A.w;
  await tween(dur, (k) => { A.w = lerp(w0, 0, easeInOut(k)); });
}
function applyIK(av) {
  const s = ikArms.get(av); if (!s || !av.bones) return;
  if (s.R.w < 0.002 && s.L.w < 0.002) return;
  av.root.updateMatrixWorld(true);
  const yaw = av.root.rotation.y, r = rightOf(yaw), f = fwdOf(yaw);
  for (const side of ['R', 'L']) {
    const A = s[side]; if (A.w < 0.002) continue;
    const sgn = side === 'R' ? 1 : -1;
    const pole = A.poleFn ? A.poleFn() : new V3(0, -1, 0).addScaledVector(r, 0.55 * sgn).addScaledVector(f, -0.35);
    solveArm(av, side, A.target, pole, clamp(A.w, 0, 1));
  }
}
/** 头部微调（喝东西时仰头） */
const headTilt = new Map();
function applyHead(av) {
  const t = headTilt.get(av); if (!t || Math.abs(t.v) < 0.002 || !av.bones) return;
  for (const [bn, k] of [['neck_01', 0.5], ['Head', 0.5]]) {
    const b = av.bones[bn]; if (!b) continue;
    _he.set(t.v * k, 0, 0); _hq.setFromEuler(_he); b.quaternion.multiply(_hq);
  }
}

// ---------- 坐着的 NPC ----------
function seatRoot(seat, yaw) {
  const c = calibration();
  if (c && c.sit) { const off = rotXZ(c.sit.pelvis, yaw); return new V3(seat.x - off.x, seat.y + 0.1 - c.sit.pelvis.y, seat.z - off.z); }
  return new V3(seat.x, seat.y - 0.43, seat.z);
}
const npcs = [];
function addNPC(opts, pos, yaw, anim = 'idle') {
  let av;
  try { av = createAvatar(opts); } catch (e) { console.warn('酒吧 NPC 创建失败', e); return null; }
  av.root.position.copy(pos); av.root.rotation.set(0, yaw, 0);
  scene.add(av.root);
  av.play(anim);
  const n = { av, speed: 0, tick: null };
  npcs.push(n);
  return n;
}

// ============================================================
//  调酒师
// ============================================================
const bt = { n: null, busy: false, queue: Promise.resolve(), home: PREP_X, facing: 'front' };
function btAv() { return bt.n && bt.n.av; }
async function btTurn(yaw, dur = 0.35) {
  const av = btAv(); const y0 = av.root.rotation.y;
  const z0 = av.root.position.z;
  const back = Math.abs(angleLerp(yaw, 0, 1) - yaw) < 1e-6 ? Math.cos(yaw) > 0.5 : Math.cos(yaw) > 0.5;
  const z1 = back ? BT_BACK : (Math.cos(yaw) < -0.5 ? BT_FRONT : (BT_FRONT + BT_BACK) / 2);
  await tween(dur, (k) => { const e = easeInOut(k); av.root.rotation.y = angleLerp(y0, yaw, e); av.root.position.z = lerp(z0, z1, e); });
}
async function btWalk(x, yaw = Math.PI) {
  const av = btAv();
  const x0 = av.root.position.x, dist = Math.abs(x - x0);
  if (dist > 0.06) {
    const dir = x > x0 ? Math.PI / 2 : -Math.PI / 2;
    const y0 = av.root.rotation.y, z0 = av.root.position.z, zm = (BT_FRONT + BT_BACK) / 2;
    av.play('walk');
    const sp = 1.35, dur = Math.max(0.4, dist / sp + 0.25);
    await tween(dur, (k) => {
      // 起步 / 停步缓动
      const e = k < 0.15 ? (k / 0.15) * (k / 0.15) * 0.075 / 0.15 * 0.15 : k;
      const ee = easeInOut(k);
      av.root.position.x = lerp(x0, x, ee);
      av.root.position.z = lerp(z0, zm, Math.min(1, k * 3));
      av.root.rotation.y = angleLerp(y0, dir, Math.min(1, k * 4));
      bt.n.speed = Math.sin(Math.PI * k) * sp * 1.4;
      void e;
    });
    bt.n.speed = 0;
    av.play('idle');
  }
  await btTurn(yaw);
}
function btQueue(job) {
  const p = bt.queue.then(async () => { bt.busy = true; try { await job(); } catch (e) { console.warn('调酒师动作中断', e); } bt.busy = false; });
  bt.queue = p.catch(() => {});
  return p;
}

// ============================================================
//  玩家吧台流程
// ============================================================
const stools = STOOLS_X.map((x) => ({ x, taken: false, npc: null }));
const S = { state: 'idle', stool: null, glass: null, empties: [], order: 0, camMode: 'bar' };
function freeStool() {
  let best = null, bd = 1e9;
  for (const s of stools) { if (s.taken) continue; const d = Math.abs(s.x - player.pos.x) + Math.abs(STOOL_Z - player.pos.z) * 0.2; if (d < bd) { bd = d; best = s; } }
  return best;
}
const barCamPos = new V3(), barCamLook = new V3();
function barCam(dt) {
  const st = S.stool; if (!st) return;
  const x = st.x;
  if (S.camMode === 'drink') { barCamPos.set(x - 0.85, 1.62, -26.62); barCamLook.set(x - 0.05, 1.3, STOOL_Z + 0.05); }
  else if (S.camMode === 'leave') { barCamPos.set(x + 0.4, 2.25, STOOL_Z - 3.6); barCamLook.set(x, 1.1, STOOL_Z - 0.5); }
  else { barCamPos.set(x - 0.75, 1.95, STOOL_Z - 1.55); barCamLook.set(x + 0.25, 1.22, -25.9); }
  smoothCam(barCamPos, barCamLook, dt, S.camMode === 'leave' ? 3 : 3.2);
}
function hud(status) {
  showMini(`<div class="row"><span>🍸 海风酒吧 · 全部无酒精</span><b>${status}</b></div><div class="hint">E / 1 点单 · Esc 起身离开</div>`);
}
function seatedTouch() {
  if (S.state === 'seated') return [{ code: 'KeyE', label: '点单', icon: '🍹', big: true }, { code: 'Escape', label: '离开', icon: '🚶' }];
  if (S.state === 'making') return [{ code: 'Escape', label: '离开', icon: '🚶' }];
  return [];
}
function refreshTouch() { actions.busy(onSeatKey, seatedTouch()); rebuildTouchButtons(); }
function onSeatKey(code, down) {
  if (!down) return;
  if (S.state === 'seated') {
    if (code === 'KeyE' || code === 'Digit1' || code === 'Enter') openDrinkMenu();
    else if (code === 'Escape' || code === 'KeyQ') leaveBar();
  } else if (S.state === 'making') {
    if (code === 'Escape' || code === 'KeyQ') { toast('饮品就放在吧台上，下次再来喝吧～'); leaveBar(); }
  }
}
async function startBar() {
  if (S.state !== 'idle' || getMode() !== 'walk') return;
  const st = freeStool(); if (!st) { toast('吧台坐满了，稍等一下～'); return; }
  st.taken = true; S.stool = st; S.state = 'sitting'; S.camMode = 'bar';
  actions.setCam(barCam);
  const seat = new V3(st.x, STOOL_Y, STOOL_Z);
  try {
    await actions.sitAt({ seat, yaw: 0, approach: new V3(st.x + (player.pos.x > st.x ? 0.35 : -0.35), 0, STOOL_Z - 0.85), pose: 'sitHigh' });
  } catch (e) { console.warn(e); }
  S.state = 'seated';
  refreshTouch();
  hud('请坐');
  // 调酒师过来打招呼
  btQueue(async () => { await btWalk(clamp(st.x, -12.6, -5.4), Math.PI); btAv().play('talk'); await wait(1.2); btAv().play('idle'); });
  await wait(0.5);
  if (S.state === 'seated') openDrinkMenu();
}
function openDrinkMenu() {
  if (S.state !== 'seated') return;
  S.state = 'menu';
  refreshTouch();
  const opts = DRINKS.map((d) => ({ t: `${d.name} <small style="opacity:.65">· 无酒精</small>`, d: d.desc, icon: d.icon, fn: () => order(d) }));
  opts.push({ t: '起身离开', d: '不喝了，回去逛逛', icon: '🚶', fn: () => { S.state = 'seated'; leaveBar(); } });
  openMenu('海风酒吧 · 特调单', '调酒师：今天想喝点什么？（全部无酒精）', opts, () => { if (S.state === 'menu') { S.state = 'seated'; refreshTouch(); hud('想好了按 E 点单'); } });
}
async function order(d) {
  S.state = 'making'; refreshTouch();
  const id = ++S.order;
  hud(`${d.icon} ${d.name} 制作中…`);
  const st = S.stool;
  // 收走上一杯
  for (const e of S.empties.splice(0)) clearGlass(e);
  const g = await btQueue(() => makeDrink(d, st)).then(() => bt.lastGlass);
  btQueue(btCleanup);
  if (S.order !== id || S.state !== 'making' || S.stool !== st) { if (g) { S.leftovers.push(g); wait(6).then(() => clearGlass(g)); } return; }
  toast(`调酒师：您的「${d.name}」，请慢用～`, 2.2);
  S.state = 'drinking'; refreshTouch();
  hud(`${d.icon} ${d.name}`);
  await playerDrink(g, d);
  if (S.state !== 'drinking') return;
  d.fx();
  check('drink');
  S.state = 'seated'; refreshTouch();
  hud('再来一杯？');
}
S.leftovers = [];
async function leaveBar() {
  if (S.state === 'idle' || S.state === 'leaving' || S.state === 'sitting') return;
  if (isMenuOpen()) closeMenu();
  S.state = 'leaving'; refreshTouch();
  hideMini();
  const st = S.stool;
  S.camMode = 'leave';
  const av = avatar;
  const y0 = av.root.position.y;
  const done = av.once('standUp');
  av.play('idle');
  await tween(0.7, (k) => { av.root.position.y = lerp(y0, 0, easeInOut(k)); });
  await done;
  player.pos.copy(av.root.position);
  await actions.walkTo(new V3(st.x + 0.15, 0, STOOL_Z - 0.75), { speed: 1.4 });
  // 把镜头参数换算成当前镜头位置 → 切回行走模式时镜头不跳
  const t = new V3(player.pos.x, player.pos.y + 1.55, player.pos.z);
  const d = camera.position.clone().sub(t);
  const dist = d.length();
  cam.yaw = Math.atan2(d.x, d.z); cam.pitch = clamp(Math.asin(clamp(d.y / dist, -1, 1)), -0.4, 1.3); cam.dist = clamp(dist, 1.8, 12); cam.cur = cam.dist;
  player.vel.set(0, 0, 0);
  actions.setCam(null); actions.busy(null, null);
  st.taken = false; S.stool = null; S.state = 'idle'; S.camMode = 'bar';
  setMode('walk');
  // 客人走了，调酒师过一会儿把空杯收走
  const empties = S.empties.splice(0);
  wait(2.5).then(() => empties.forEach(clearGlass));
}

// ---------- 杯子对象 ----------
function makeGlassObj(d) {
  const G = GLASSES[d.glass];
  const grp = new THREE.Group();
  const gm = part(glassGeo(d.glass), G.ceramic ? (d.glass === 'tiki' ? tikiMat() : M.ceramic) : M.glass, 0, 0, 0, { parent: grp });
  gm.renderOrder = 2; gm.castShadow = true;
  if (d.glass === 'mug') { const h = part(gk('mugHandle', () => new THREE.TorusGeometry(0.026, 0.0065, 8, 16, Math.PI * 1.15)), M.ceramic, 0.04, 0.05, 0, { parent: grp, rz: -Math.PI * 0.57 }); h.castShadow = true; }
  const lm = new THREE.MeshPhysicalMaterial({ color: d.color, roughness: 0.12, clearcoat: 0.6, transparent: true, opacity: d.clear ? 0.62 : 0.94, emissive: d.color, emissiveIntensity: 0.12, envMapIntensity: 0.8, depthWrite: !d.clear });
  const liq = new THREE.Mesh(liquidGeo(d.glass, 0.001), lm);
  liq.renderOrder = 1; liq.visible = false;
  grp.add(liq);
  grp.userData = { d, liq, level: 0, garn: new THREE.Group() };
  grp.add(grp.userData.garn);
  scene.add(grp);
  return grp;
}
function setLevel(g, f) {
  const u = g.userData; u.level = f;
  u.liq.visible = f > 0.01;
  if (u.liq.visible) { u.liq.geometry.dispose(); u.liq.geometry = liquidGeo(u.d.glass, f); }
  if (u.onLevel) u.onLevel(f);
}
let _tikiMat = null;
function tikiMat() {
  if (_tikiMat) return _tikiMat;
  const t = canvasTex(512, 256, (g, w, h) => {
    g.fillStyle = '#2f7f74'; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 2; k++) {
      const cx = w * (0.25 + k * 0.5);
      g.fillStyle = '#1d4f48';
      g.fillRect(cx - 50, 40, 100, 170);
      g.fillStyle = '#e8d6a8';
      g.beginPath(); g.ellipse(cx - 24, 95, 16, 10, 0, 0, TAU); g.ellipse(cx + 24, 95, 16, 10, 0, 0, TAU); g.fill();
      g.fillStyle = '#1b1b1b'; g.beginPath(); g.arc(cx - 24, 95, 5, 0, TAU); g.arc(cx + 24, 95, 5, 0, TAU); g.fill();
      g.fillStyle = '#e8d6a8'; g.fillRect(cx - 34, 150, 68, 26);
      g.fillStyle = '#1d4f48'; for (let i = 0; i < 6; i++) g.fillRect(cx - 32 + i * 11, 152, 3, 22);
      g.fillRect(cx - 6, 105, 12, 34);
    }
  });
  _tikiMat = new THREE.MeshPhysicalMaterial({ map: t, roughness: 0.3, clearcoat: 0.9, clearcoatRoughness: 0.15, envMapIntensity: 0.6 });
  return _tikiMat;
}
function glowBurst(color) {
  const p = avatar.root.position.clone().add(new V3(0, 1.3, 0));
  splash(p, 26, 1.2, [color, 0xffe2b0, 0xffffff], 0.6);
}
// ---------- 调酒过程 ----------
//  工作酒瓶（背吧台面上的“工作站”）、波士顿摇酒壶、咖啡机、倒酒液流、气泡、热气
const STATION_X = -9.0, STATION_Z = -24.93;
const WORK = [ // 对应 DRINKS[i].bottle
  { type: 'gin', tint: 0xcfe0e2, label: 2 },     // 0 青柠/薄荷糖浆
  { type: 'tall', tint: 0x2a4f9a, label: 2 },    // 1 蓝柑糖浆
  { type: 'whisky', tint: 0x9a5a18, label: 0 },  // 2 橙汁/石榴
  { type: 'liqueur', tint: 0xf0ead8, label: 3 }, // 3 椰浆
  { type: 'champ', tint: 0x2a5a2e, label: 1 },   // 4 苹果起泡饮
  { type: 'tall', tint: 0x3a1a0c, label: 1 },    // 5 可乐/姜汁糖浆
];
const work = [];
let shaker = null;
const MACHINE = { x: -5.95 };
MACHINE.tray = new V3(MACHINE.x, BACK_TOP + 0.035, -25.16);
MACHINE.spout = new V3(MACHINE.x, BACK_TOP + 0.3, -25.16);
MACHINE.button = new V3(MACHINE.x + 0.17, BACK_TOP + 0.33, -25.14);
MACHINE.mugs = new V3(MACHINE.x + 0.42, BACK_TOP, -24.95);
function makeWorkBottle(w, i) {
  getBottleMats();
  const P = bottleProfiles()[w.type], inf = BOTTLE_INFO[w.type];
  const grp = new THREE.Group();
  const bm = bottleMat.clone(); bm.color.set(w.tint); bm.opacity = 0.9;
  const body = part(gk('wbottle' + w.type, () => lathe(P, 16)), bm, 0, 0, 0, { parent: grp, cast: true });
  body.renderOrder = 2;
  const h = inf.lab[1] - inf.lab[0];
  const lg = gk('wlabel' + w.type, () => new THREE.CylinderGeometry(inf.r + 0.0012, inf.r + 0.0012, h, 12, 1, true, -Math.PI * 0.45, Math.PI * 0.9));
  part(lg, labelMats[w.label % labelMats.length], 0, inf.lab[0] + h / 2, 0, { parent: grp, ry: Math.PI });
  // 不锈钢酒嘴
  part(cyl(0.0165, 0.0165, 0.02, 12), M.chrome, 0, inf.cap - 0.01, 0, { parent: grp });
  part(cyl(0.004, 0.006, 0.05, 8), M.chrome, 0, inf.cap + 0.02, 0, { parent: grp, rz: 0.25 });
  mergeGroup(grp);
  grp.userData.H = inf.cap + 0.045; grp.userData.grip = inf.lab[0] + h * 0.45;
  grp.position.set(STATION_X - 0.42 + i * 0.13, BACK_TOP, STATION_Z);
  grp.userData.home = grp.position.clone();
  scene.add(grp);
  return grp;
}
function makeShaker() {
  const grp = new THREE.Group();
  part(gk('shakerTin', () => lathe([[0, 0], [0.03, 0], [0.032, 0.004], [0.045, 0.16], [0.047, 0.168], [0.047, 0.175], [0.044, 0.175], [0.042, 0.165], [0.029, 0.007], [0, 0.007]], 28)), M.chrome, 0, 0, 0, { parent: grp, cast: true });
  // 滤冰器（霍桑）
  part(cyl(0.05, 0.05, 0.004, 24), M.chrome, 0, 0.177, 0, { parent: grp });
  part(gk('strainerSpring', () => new THREE.TorusGeometry(0.036, 0.004, 6, 24)), M.chrome, 0, 0.172, 0, { parent: grp, rx: Math.PI / 2 });
  part(bx(0.05, 0.004, 0.02), M.chrome, 0.06, 0.18, 0, { parent: grp });
  mergeGroup(grp);
  grp.userData.H = 0.18; grp.userData.grip = 0.08;
  grp.position.set(STATION_X + 0.42, BACK_TOP, STATION_Z);
  grp.userData.home = grp.position.clone();
  scene.add(grp);
  return grp;
}
function buildStation() {
  // 工作站：黑色胶垫 + 酒瓶 + 摇酒壶 + 量酒器 + 吧勺
  blk(1.15, 0.006, 0.3, new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.95 }), STATION_X, BACK_TOP, STATION_Z, {});
  WORK.forEach((w, i) => work.push(makeWorkBottle(w, i)));
  shaker = makeShaker();
  // 量酒器（双头）
  const jig = new THREE.Group(); jig.position.set(STATION_X + 0.3, BACK_TOP, STATION_Z - 0.1); scene.add(jig);
  part(gk('jigger', () => lathe([[0, 0], [0.022, 0], [0.012, 0.035], [0.009, 0.04], [0.012, 0.045], [0.02, 0.08], [0.019, 0.08], [0.011, 0.046], [0.008, 0.04], [0.011, 0.035], [0.021, 0.001], [0, 0.001]], 20)), M.chrome, 0, 0, 0, { parent: jig });
  // 吧勺（螺旋柄）
  const spoonC = new THREE.CatmullRomCurve3(Array.from({ length: 30 }, (_, i) => new V3(Math.cos(i * 1.4) * 0.002, 0, -0.14 + i * 0.01)));
  part(gk('barspoon', () => new THREE.TubeGeometry(spoonC, 60, 0.0022, 5, false)), M.chrome, STATION_X + 0.52, BACK_TOP + 0.01, STATION_Z, { ry: 0.5 });
  // 柑橘碗
  const bowl = part(gk('bowl', () => lathe([[0, 0], [0.05, 0], [0.08, 0.04], [0.085, 0.05], [0.08, 0.05], [0.045, 0.006], [0, 0.006]], 24)), M.ceramic, STATION_X - 0.8, BACK_TOP, STATION_Z, {});
  const fruitM = [0xf7d23a, 0x9bd13a].map((c) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.45, clearcoat: 0.6 }));
  for (let k = 0; k < 4; k++) part(sph(0.028, 12, 10), fruitM[k % 2], STATION_X - 0.8 + Math.cos(k * 1.6) * 0.03, BACK_TOP + 0.04 + (k > 2 ? 0.03 : 0), STATION_Z + Math.sin(k * 1.6) * 0.03, { s: 1 }).scale.set(1, 0.85, 1);
  void bowl;
  // 咖啡机
  buildCoffeeMachine();
}
function buildCoffeeMachine() {
  const x = MACHINE.x, z = -24.93, y = BACK_TOP;
  const g = new THREE.Group(); g.position.set(x, y, z); scene.add(g);
  const steel = M.chrome, red = new THREE.MeshPhysicalMaterial({ color: 0x8e1a1a, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.7 });
  part(rbox(0.58, 0.05, 0.4, 0.015), M.black, 0, 0.025, 0, { parent: g });
  part(rbox(0.56, 0.31, 0.38, 0.03, 3), red, 0, 0.05 + 0.155, 0.01, { parent: g, cast: true });
  part(rbox(0.6, 0.04, 0.42, 0.012), steel, 0, 0.375, 0, { parent: g });
  // 杯架栏杆
  for (const sx of [-1, 1]) part(cyl(0.005, 0.005, 0.38, 8), steel, sx * 0.27, 0.41, 0, { parent: g, rx: Math.PI / 2 });
  // 冲煮头 + 手柄
  part(cyl(0.035, 0.04, 0.05, 20), steel, 0, 0.29, -0.215, { parent: g });
  part(cyl(0.032, 0.03, 0.03, 20), steel, 0, 0.255, -0.215, { parent: g });
  part(cyl(0.008, 0.01, 0.13, 10), M.black, 0.05, 0.255, -0.29, { parent: g, rx: Math.PI / 2, rz: -0.6 });
  // 接水盘
  part(rbox(0.36, 0.025, 0.12, 0.006), steel, 0, 0.035, -0.235, { parent: g });
  // 压力表 + 按钮
  const gauge = canvasTex(128, 128, (c, w, h) => {
    c.fillStyle = '#f4efe2'; c.beginPath(); c.arc(64, 64, 60, 0, TAU); c.fill();
    c.strokeStyle = '#222'; c.lineWidth = 3; for (let a = 0; a < 11; a++) { const t = Math.PI * 0.75 + a / 10 * Math.PI * 1.5; c.beginPath(); c.moveTo(64 + Math.cos(t) * 44, 64 + Math.sin(t) * 44); c.lineTo(64 + Math.cos(t) * 54, 64 + Math.sin(t) * 54); c.stroke(); }
    c.strokeStyle = '#b01818'; c.lineWidth = 4; c.beginPath(); c.moveTo(64, 64); c.lineTo(64 + Math.cos(-0.4) * 46, 64 + Math.sin(-0.4) * 46); c.stroke();
  });
  part(cyl(0.035, 0.035, 0.012, 24), steel, -0.14, 0.24, -0.185, { parent: g, rx: Math.PI / 2 });
  part(new THREE.CircleGeometry(0.03, 24), new THREE.MeshBasicMaterial({ map: gauge }), -0.14, 0.24, -0.1925, { parent: g, ry: Math.PI });
  const btnM = { [0x9fe0ff]: new THREE.MeshBasicMaterial({ color: 0x9fe0ff, toneMapped: false }), [0xffd27a]: new THREE.MeshBasicMaterial({ color: 0xffd27a, toneMapped: false }) };
  for (const [bx_, c] of [[0.13, 0x9fe0ff], [0.17, 0xffd27a], [0.21, 0x9fe0ff]]) part(cyl(0.01, 0.01, 0.01, 12), btnM[c], bx_, 0.33, -0.19, { parent: g, rx: Math.PI / 2 });
  // 蒸汽棒
  part(cyl(0.005, 0.005, 0.16, 8), steel, 0.24, 0.2, -0.2, { parent: g, rz: 0.2 });
  // 杯子摞（右侧）
  const mm = M.ceramic;
  for (let k = 0; k < 2; k++) {
    part(glassGeo('mug'), mm, 0.42, k * 0.05, -0.02 + k * 0.0, { parent: g, ry: 0.4 * k, rx: Math.PI * 0 });
  }
  // 磨豆机
  const gr = new THREE.Group(); gr.position.set(x - 0.48, y, z); scene.add(gr);
  part(rbox(0.16, 0.26, 0.2, 0.02), M.black, 0, 0.13, 0, { parent: gr, cast: true });
  part(gk('hopper', () => lathe([[0.02, 0], [0.07, 0.13], [0.072, 0.135], [0, 0.135]], 20)), new THREE.MeshPhysicalMaterial({ color: 0x3a2412, transparent: true, opacity: 0.75, roughness: 0.1, clearcoat: 1 }), 0, 0.26, 0, { parent: gr });
  part(cyl(0.074, 0.074, 0.02, 20), M.black, 0, 0.4, 0, { parent: gr });
}

// 倒液流（同一时间只有一条）
let stream = null;
const pourFx = { on: false, src: null, glass: null, color: 0xffffff, w: 1, srcPt: null };
function getStream() {
  if (stream) return stream;
  const g = new THREE.CylinderGeometry(0.0032, 0.0045, 1, 8, 1, true); g.translate(0, -0.5, 0);
  stream = new THREE.Mesh(g, new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, roughness: 0.08, clearcoat: 1, emissive: 0xffffff, emissiveIntensity: 0.15, depthWrite: false }));
  stream.visible = false; stream.renderOrder = 3; scene.add(stream);
  return stream;
}
function updatePour(t) {
  const s = getStream();
  if (!pourFx.on) { s.visible = false; return; }
  const from = new V3();
  if (pourFx.srcPt) from.copy(pourFx.srcPt);
  else { const o = pourFx.src; o.updateMatrixWorld(true); o.localToWorld(from.set(0, o.userData.H, 0)); }
  let toY = from.y - 0.15;
  if (pourFx.glass) { const g = pourFx.glass; toY = g.position.y + liquidTopY(g.userData.d.glass, Math.max(0.02, g.userData.level)); }
  else if (pourFx.toY !== undefined) toY = pourFx.toY;
  const L = Math.max(0.01, from.y - toY);
  s.visible = true;
  s.position.copy(from);
  const wob = 1 + Math.sin(t * 40) * 0.12;
  s.scale.set(pourFx.w * wob, L, pourFx.w * wob);
  s.material.color.set(pourFx.color); s.material.emissive.set(pourFx.color);
}
// 气泡 / 热气
const fizzy = new Set(), steamy = new Set();
let bubbleGeo = null, bubbleMat = null, steamMat = null;
function addFizz(g) {
  if (!bubbleGeo) { bubbleGeo = new THREE.SphereGeometry(0.0022, 6, 4); bubbleMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.65, depthWrite: false }); }
  const n = HIGH ? 22 : 10;
  const im = new THREE.InstancedMesh(bubbleGeo, bubbleMat, n);
  im.renderOrder = 2; im.frustumCulled = false;
  const r = rng(n * 7 + 3);
  im.userData.b = Array.from({ length: n }, () => ({ a: r() * TAU, rr: r(), ph: r(), sp: 0.4 + r() * 0.6 }));
  g.add(im); g.userData.fizz = im; fizzy.add(g);
}
const _fo = new THREE.Object3D();
function updateFizz(dt, t) {
  for (const g of fizzy) {
    if (!g.parent) { fizzy.delete(g); continue; }
    const u = g.userData, im = u.fizz, type = u.d.glass;
    const y0 = GLASSES[type].bottom + 0.004, y1 = liquidTopY(type, u.level) - 0.003;
    im.visible = u.level > 0.05;
    if (!im.visible) continue;
    im.userData.b.forEach((b, i) => {
      const k = (b.ph + t * b.sp * 0.5) % 1;
      const y = lerp(y0, y1, k);
      const rr = innerR(type, y) * 0.8 * b.rr;
      _fo.position.set(Math.cos(b.a) * rr, y, Math.sin(b.a) * rr);
      _fo.scale.setScalar(0.6 + k * 0.8);
      _fo.updateMatrix(); im.setMatrixAt(i, _fo.matrix);
    });
    im.instanceMatrix.needsUpdate = true;
  }
}
function steamTex() {
  return canvasTex(64, 128, (g, w, h) => {
    for (let i = 0; i < 6; i++) {
      const gr = g.createRadialGradient(w / 2 + Math.sin(i * 1.7) * 8, h - i * 18 - 14, 0, w / 2 + Math.sin(i * 1.7) * 8, h - i * 18 - 14, 18);
      gr.addColorStop(0, 'rgba(255,255,255,0.22)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }
  });
}
function addSteam(g) {
  if (!steamMat) steamMat = new THREE.MeshBasicMaterial({ map: steamTex(), transparent: true, depthWrite: false, opacity: 0.0 });
  const grp = new THREE.Group();
  for (let i = 0; i < 2; i++) {
    const m = new THREE.Mesh(gk('steamPlane', () => { const p = new THREE.PlaneGeometry(0.07, 0.16); p.translate(0, 0.08, 0); return p; }), steamMat.clone());
    m.userData.ph = i * 0.5; m.renderOrder = 4; grp.add(m);
  }
  grp.position.y = GLASSES[g.userData.d.glass].H;
  g.add(grp); g.userData.steam = grp; steamy.add(g);
}
function updateSteam(dt, t) {
  for (const g of steamy) {
    if (!g.parent) { steamy.delete(g); continue; }
    const s = g.userData.steam, on = g.userData.level > 0.1 ? 1 : 0;
    s.children.forEach((m) => {
      const k = (t * 0.35 + m.userData.ph) % 1;
      m.position.y = k * 0.06; m.scale.set(1 + k * 0.6, 1 + k * 0.4, 1);
      m.material.opacity = Math.sin(k * Math.PI) * 0.55 * on;
      m.quaternion.copy(camera.quaternion);
    });
  }
}

// ---------- 装饰物（全部以杯子局部坐标搭在杯口 / 液面上） ----------
let GM = null;
function garnishMats() {
  if (GM) return GM;
  const citrus = (rind, flesh) => new THREE.MeshPhysicalMaterial({ map: canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = rind; g.beginPath(); g.arc(64, 64, 64, 0, TAU); g.fill();
    g.fillStyle = '#fbf6dc'; g.beginPath(); g.arc(64, 64, 57, 0, TAU); g.fill();
    for (let k = 0; k < 9; k++) {
      const a0 = k / 9 * TAU + 0.05, a1 = (k + 1) / 9 * TAU - 0.05;
      g.fillStyle = flesh; g.beginPath(); g.moveTo(64 + Math.cos((a0 + a1) / 2) * 6, 64 + Math.sin((a0 + a1) / 2) * 6); g.arc(64, 64, 52, a0, a1); g.closePath(); g.fill();
    }
    g.fillStyle = '#fbf6dc'; g.beginPath(); g.arc(64, 64, 6, 0, TAU); g.fill();
  }), roughness: 0.35, clearcoat: 0.6, transparent: true, alphaTest: 0.5 });
  GM = {
    lime: citrus('#3f8a1e', '#b7dd58'), lemon: citrus('#f2c51c', '#fbe36a'), orange: citrus('#f07c14', '#ffb03a'),
    rindLime: new THREE.MeshPhysicalMaterial({ color: 0x3f8a1e, roughness: 0.4, clearcoat: 0.5 }),
    rindLemon: new THREE.MeshPhysicalMaterial({ color: 0xf2c51c, roughness: 0.4, clearcoat: 0.5 }),
    rindOrange: new THREE.MeshPhysicalMaterial({ color: 0xf07c14, roughness: 0.4, clearcoat: 0.5 }),
    mint: new THREE.MeshStandardMaterial({ color: 0x3fa53a, roughness: 0.5, side: THREE.DoubleSide }),
    cherry: new THREE.MeshPhysicalMaterial({ color: 0x9a0716, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1 }),
    stem: new THREE.MeshStandardMaterial({ color: 0x5a6a20, roughness: 0.7 }),
    straw: new THREE.MeshStandardMaterial({ map: canvasTex(32, 128, (g, w, h) => { for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? '#ffffff' : '#e8323c'; g.fillRect(0, i * 8, w, 8); } }), roughness: 0.4 }),
    strawBlack: new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.3 }),
    umbrella: new THREE.MeshStandardMaterial({ map: canvasTex(256, 32, (g, w, h) => { const c = ['#ff4f6d', '#ffd23f', '#3bceac', '#4f8dff']; for (let i = 0; i < 8; i++) { g.fillStyle = c[i % 4]; g.fillRect(i * w / 8, 0, w / 8, h); } }), roughness: 0.7, side: THREE.DoubleSide }),
    wood: new THREE.MeshStandardMaterial({ color: 0xd8b07a, roughness: 0.7 }),
    pineapple: new THREE.MeshPhysicalMaterial({ color: 0xf7d34a, roughness: 0.4, clearcoat: 0.4 }),
    pineSkin: new THREE.MeshStandardMaterial({ color: 0x9a6a1a, roughness: 0.8 }),
    straw2: new THREE.MeshPhysicalMaterial({ color: 0xd8101e, roughness: 0.3, clearcoat: 0.8 }),
    seed: new THREE.MeshStandardMaterial({ color: 0xf5e070, roughness: 0.5 }),
    rasp: new THREE.MeshPhysicalMaterial({ color: 0xc0103a, roughness: 0.35, clearcoat: 0.5 }),
    blue: new THREE.MeshPhysicalMaterial({ color: 0x23284f, roughness: 0.3, clearcoat: 0.6 }),
    foam: new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, (g, w, h) => {
      g.fillStyle = '#c49464'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#f8efe0';
      g.beginPath(); g.moveTo(64, 98); g.bezierCurveTo(20, 70, 22, 30, 50, 34); g.bezierCurveTo(58, 35, 62, 42, 64, 48); g.bezierCurveTo(66, 42, 70, 35, 78, 34); g.bezierCurveTo(106, 30, 108, 70, 64, 98); g.fill();
      g.strokeStyle = '#c49464'; g.lineWidth = 3; for (let k = 0; k < 3; k++) { g.beginPath(); g.moveTo(40 + k * 8, 44 + k * 10); g.quadraticCurveTo(64, 60 + k * 10, 88 - k * 8, 44 + k * 10); g.stroke(); }
    }), roughness: 0.85 }),
    bean: new THREE.MeshPhysicalMaterial({ color: 0x3a1f0e, roughness: 0.35, clearcoat: 0.7 }),
    marsh: new THREE.MeshStandardMaterial({ color: 0xfff6ee, roughness: 0.9 }),
    marshPink: new THREE.MeshStandardMaterial({ color: 0xffc8d8, roughness: 0.9 }),
    cocoa: new THREE.MeshStandardMaterial({ color: 0x4a2412, roughness: 0.7 }),
  };
  return GM;
}
const _gr = rng(99);
function citrusWheel(grp, G, mat, rind, r = 0.024) {
  // 挂在杯口的柑橘片（带切口）
  const w = new THREE.Group();
  part(gk('wheel' + r, () => { const c = new THREE.CylinderGeometry(r, r, 0.006, HIGH ? 28 : 16); return c; }), [rind, mat, mat], 0, 0, 0, { parent: w, rx: Math.PI / 2 });
  w.position.set(G.rimR + r * 0.35, G.H - r * 0.25, 0);
  w.rotation.y = Math.PI / 2 + 0.25;
  grp.add(w);
}
const GARNISH = {
  ice(grp, G, top, d) {
    const big = d.glass === 'rocks';
    const s = big ? 0.05 : 0.024;
    const geo = rbox(s, s, s, s * 0.22, 2);
    const n = big ? 1 : 4;
    for (let i = 0; i < n; i++) {
      const y = big ? top - s * 0.45 : top - s * 0.35 - (i % 2) * s * 0.6;
      const rr = big ? 0 : innerR(d.glass, y) * 0.45;
      const a = i * 2.1 + 0.4;
      const c = part(geo, M.ice, Math.cos(a) * rr, y, Math.sin(a) * rr, { parent: grp, rx: _gr() * 0.6, ry: _gr() * 3, rz: _gr() * 0.6 });
      c.renderOrder = 1;
    }
  },
  mint(grp, G, top) {
    const leaf = gk('mintLeaf', () => { const s = new THREE.Shape(); s.moveTo(0, 0); s.quadraticCurveTo(0.012, 0.012, 0, 0.03); s.quadraticCurveTo(-0.012, 0.012, 0, 0); const g = new THREE.ShapeGeometry(s, 6); const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, Math.abs(p.getX(i)) * 0.4); g.computeVertexNormals(); return g; });
    const m = garnishMats().mint;
    const sprig = new THREE.Group(); sprig.position.set(-G.rimR * 0.35, top + 0.005, G.rimR * 0.2); grp.add(sprig);
    part(cyl(0.0015, 0.0015, 0.05, 5), garnishMats().stem, 0, 0.02, 0, { parent: sprig });
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4, y = 0.015 + i * 0.006;
      part(leaf, m, Math.cos(a) * 0.004, y, Math.sin(a) * 0.004, { parent: sprig, order: 'YXZ', ry: a, rx: -0.7 - (i / 7) * 0.4 });
    }
  },
  lime(grp, G) { const g = garnishMats(); citrusWheel(grp, G, g.lime, g.rindLime); },
  lemon(grp, G) { const g = garnishMats(); citrusWheel(grp, G, g.lemon, g.rindLemon); },
  orange(grp, G) { const g = garnishMats(); citrusWheel(grp, G, g.orange, g.rindOrange, 0.03); },
  straw(grp, G, top, d) {
    const L = G.H + 0.07;
    const s = part(gk('straw' + L.toFixed(3), () => new THREE.CylinderGeometry(0.0035, 0.0035, L, 8)), d.id === 'cola' || d.id === 'tea' ? garnishMats().strawBlack : garnishMats().straw, 0, 0, 0, { parent: grp });
    s.position.set(-G.rimR * 0.35, GLASSES[d.glass].bottom + L / 2 * Math.cos(0.18), 0.004);
    s.rotation.z = 0.18;
  },
  cherry(grp, G, top, d) {
    const g = garnishMats();
    const c = new THREE.Group(); grp.add(c);
    part(sph(0.0115, 14, 10), g.cherry, 0, 0, 0, { parent: c });
    const stemC = new THREE.QuadraticBezierCurve3(new V3(0, 0.009, 0), new V3(0.004, 0.03, 0), new V3(0.016, 0.045, 0.004));
    part(gk('cherryStem', () => new THREE.TubeGeometry(stemC, 8, 0.0011, 4, false)), g.stem, 0, 0, 0, { parent: c });
    if (d.glass === 'martini' || d.glass === 'coupe') {
      // 沉在杯底，配一根木签
      c.position.set(0.004, GLASSES[d.glass].bottom + 0.014, 0);
      part(cyl(0.0012, 0.0012, 0.11, 5), g.wood, 0.015, G.bottom + 0.055, 0, { parent: grp, rz: -0.35 });
    } else c.position.set(G.rimR * 0.3, top + 0.012, -G.rimR * 0.3);
  },
  twist(grp, G, top, d) {
    const pts = []; for (let i = 0; i <= 40; i++) { const k = i / 40; pts.push(new V3(Math.cos(k * TAU * 2.2) * 0.008, -k * 0.07, Math.sin(k * TAU * 2.2) * 0.008)); }
    const tube = gk('twist', () => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, 0.0025, 5, false));
    const g = garnishMats();
    part(tube, d.id === 'pink' ? g.rindLemon : g.rindOrange, G.rimR - 0.002, G.H + 0.008, 0, { parent: grp, rz: 0.15 });
  },
  umbrella(grp, G, top) {
    const g = garnishMats();
    const u = new THREE.Group(); u.position.set(-G.rimR * 0.3, top - 0.03, -G.rimR * 0.2); u.rotation.set(-0.25, 0, 0.35); grp.add(u);
    part(cyl(0.0012, 0.0012, 0.14, 5), g.wood, 0, 0.07, 0, { parent: u });
    part(gk('umb', () => new THREE.ConeGeometry(0.045, 0.018, 8, 1, true)), g.umbrella, 0, 0.14, 0, { parent: u });
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; part(cyl(0.0006, 0.0006, 0.045, 3), g.wood, Math.cos(a) * 0.02, 0.137, Math.sin(a) * 0.02, { parent: u, order: 'YXZ', ry: -a, rz: Math.PI / 2 - 0.38 }); }
  },
  pineapple(grp, G) {
    const g = garnishMats();
    const w = new THREE.Group(); w.position.set(G.rimR + 0.006, G.H - 0.01, 0); w.rotation.y = 0.2; grp.add(w);
    const sh = new THREE.Shape(); sh.moveTo(0, -0.02); sh.lineTo(0.05, 0.0); sh.quadraticCurveTo(0.055, 0.03, 0.03, 0.035); sh.lineTo(0, 0.02); sh.closePath();
    part(gk('pine', () => { const e = new THREE.ExtrudeGeometry(sh, { depth: 0.01, bevelEnabled: true, bevelSize: 0.002, bevelThickness: 0.002, bevelSegments: 1 }); e.translate(0, 0, -0.005); return e; }), [g.pineapple, g.pineSkin], -0.01, 0, 0, { parent: w });
    for (let i = 0; i < 3; i++) part(gk('pineLeaf', () => { const c = new THREE.ConeGeometry(0.004, 0.05, 4); c.translate(0, 0.025, 0); return c; }), g.mint, 0.035, 0.03, (i - 1) * 0.003, { parent: w, rz: -0.6 + i * 0.35 });
  },
  strawberry(grp, G) {
    const g = garnishMats();
    const s = new THREE.Group(); s.position.set(G.rimR + 0.004, G.H - 0.004, 0); s.rotation.z = -0.3; grp.add(s);
    const sg = gk('strawberry', () => lathe([[0, -0.022], [0.008, -0.018], [0.014, -0.006], [0.015, 0.004], [0.012, 0.01], [0, 0.012]], 14));
    part(sg, g.straw2, 0, 0, 0, { parent: s });
    for (let i = 0; i < 5; i++) part(gk('calyx', () => new THREE.ConeGeometry(0.004, 0.012, 3)), g.mint, Math.cos(i * 1.26) * 0.006, 0.013, Math.sin(i * 1.26) * 0.006, { parent: s, order: 'YXZ', ry: -i * 1.26, rz: Math.PI / 2 + 0.5 });
  },
  bubbles(grp, G, top, d) { /* 气泡由 addFizz 处理 */ },
  berries(grp, G, top) {
    const g = garnishMats();
    for (let i = 0; i < 5; i++) {
      const a = i * 1.3, r = innerR('wine', top) * 0.5;
      const isR = i % 2 === 0;
      part(sph(isR ? 0.008 : 0.0065, 10, 8), isR ? g.rasp : g.blue, Math.cos(a) * r, top + 0.002, Math.sin(a) * r, { parent: grp });
    }
  },
  foam(grp, G, top, d) {
    const r = innerR(d.glass, top) * 0.97;
    const f = part(gk('foam' + d.glass, () => { const c = new THREE.CircleGeometry(r, 28); c.rotateX(-Math.PI / 2); return c; }), garnishMats().foam, 0, top + 0.0015, 0, { parent: grp, ry: Math.PI });
    void f;
  },
  beans(grp, G) {
    // 杯碟 + 三颗咖啡豆
    const g = garnishMats();
    part(gk('saucer', () => lathe([[0, 0], [0.05, 0], [0.065, 0.008], [0.068, 0.012], [0.064, 0.012], [0.05, 0.005], [0, 0.005]], 28)), M.ceramic, 0, -0.006, 0, { parent: grp });
    for (let i = 0; i < 3; i++) part(sph(0.005, 8, 6), g.bean, -0.05 + i * 0.006, 0.002, 0.03 + (i % 2) * 0.006, { parent: grp, s: 1 }).scale.set(1, 0.6, 1.4);
  },
  marsh(grp, G, top, d) {
    const g = garnishMats();
    part(gk('saucer', () => lathe([[0, 0], [0.05, 0], [0.065, 0.008], [0.068, 0.012], [0.064, 0.012], [0.05, 0.005], [0, 0.005]], 28)), M.ceramic, 0, -0.006, 0, { parent: grp });
    const r = innerR(d.glass, top) * 0.55;
    for (let i = 0; i < 4; i++) part(cyl(0.008, 0.008, 0.012, 10), i % 2 ? g.marshPink : g.marsh, Math.cos(i * 1.6) * r, top + 0.004, Math.sin(i * 1.6) * r, { parent: grp, rx: 0.3 * i, rz: 0.2 });
  },
};
/** 把某个装饰做成一个子组，带“掉进杯里”的动画 */
async function addGarnishPart(g, name, dur = 0.35) {
  const d = g.userData.d, G = GLASSES[d.glass];
  const fn = GARNISH[name]; if (!fn) return;
  const sub = new THREE.Group();
  try { fn(sub, G, liquidTopY(d.glass, G.fill), d); } catch (e) { console.warn('装饰失败', name, e); return; }
  if (!sub.children.length) return;
  g.userData.garn.add(sub);
  sub.position.y = 0.09; sub.scale.setScalar(0.4);
  await tween(dur, (k) => { const e = 1 - Math.pow(1 - k, 3); sub.position.y = (1 - e) * 0.09; sub.scale.setScalar(lerp(0.4, 1, Math.min(1, k * 1.6))); });
}

// ---------- 调酒师的手 ----------
function btPalmFor(obj, worldPt, localPt) {
  // 让物体上的 localPt 落在 worldPt：返回手掌应在的位置
  const h = obj.userData.hold, av = h.av;
  _he.set(h.euler.x, av.root.rotation.y + h.euler.y, h.euler.z, 'YXZ'); _hq.setFromEuler(_he);
  return worldPt.clone().sub(localPt.clone().sub(new V3(0, h.grip, 0)).applyQuaternion(_hq));
}
async function take(av, obj, side, grip, dur = 0.4) {
  await reach(av, side, obj.position.clone().add(new V3(0, grip, 0)), dur);
  hold(obj, av, side, { grip });
}
async function place(av, obj, side, pos, dur = 0.4) {
  const h = obj.userData.hold;
  if (h && (Math.abs(h.euler.x) + Math.abs(h.euler.z) > 0.01)) { const e0 = h.euler.clone(); await tween(0.2, (k) => { h.euler.set(lerp(e0.x, 0, k), lerp(e0.y, 0, k), lerp(e0.z, 0, k)); }); }
  await reach(av, side, pos.clone().add(new V3(0, h ? h.grip : 0.05, 0)), dur);
  unhold(obj, pos, 0);
}
/** 倾倒：把 obj 的出口移到 target 上方并倾斜 tilt（绕前方轴），持续 sec 秒 */
async function pourFrom(av, obj, side, target, opts) {
  const h = obj.userData.hold, H = obj.userData.H;
  const tilt = opts.tilt ?? -2.0;
  const A = armOf(av, side);
  const spoutAt = () => target.clone().add(new V3(0, opts.above ?? 0.1, 0));
  const tipLocal = new V3(0, H, 0);
  // 1) 移到上方并倾斜
  const from = A.w > 0.02 ? A.target.clone() : palmOf(av, side);
  const w0 = A.w;
  await tween(0.55, (k) => {
    const e = easeInOut(k);
    h.euler.z = lerp(0, tilt * 0.55, e);
    A.target.lerpVectors(from, btPalmFor(obj, spoutAt(), tipLocal), e); A.w = lerp(w0, 1, e);
  });
  // 2) 倒
  pourFx.on = true; pourFx.src = obj; pourFx.srcPt = null; pourFx.glass = opts.glass || null; pourFx.toY = opts.toY; pourFx.color = opts.color; pourFx.w = opts.w ?? 1;
  sfx('pour');
  await tween(opts.sec ?? 1.2, (k) => {
    h.euler.z = lerp(tilt * 0.55, tilt, Math.min(1, k * 3));
    A.target.copy(btPalmFor(obj, spoutAt(), tipLocal));
    if (opts.onK) opts.onK(k);
  });
  pourFx.on = false;
  // 3) 收回
  const f2 = A.target.clone();
  await tween(0.4, (k) => { const e = easeInOut(k); h.euler.z = lerp(tilt, 0, e); A.target.lerpVectors(f2, f2.clone().add(new V3(0, 0.06, 0)), e); });
}

async function makeDrink(d, st) {
  const av = btAv(); if (!av) return;
  bt.lastGlass = null;
  const px = clamp(st.x, -12.45, -5.35);
  const prep = new V3(px, TOP_Y, -26.2);
  const R = 'R', L = 'L';
  let g;
  if (d.method === 'coffee') {
    // —— 咖啡机 ——
    await btWalk(MACHINE.x + 0.18, 0);
    g = makeGlassObj(d);
    g.position.copy(MACHINE.mugs); g.position.y += 0.1;
    await take(av, g, R, 0.05, 0.45);
    await place(av, g, R, MACHINE.tray, 0.45);
    await relax(av, R, 0.2);
    await reach(av, L, MACHINE.button, 0.35); sfx('pop');
    await relax(av, L, 0.3);
    pourFx.on = true; pourFx.src = null; pourFx.srcPt = MACHINE.spout.clone(); pourFx.glass = g; pourFx.color = 0x3a1d0c; pourFx.w = 0.7;
    sfx('pour');
    await tween(1.4, (k) => setLevel(g, k * GLASSES.mug.fill * 0.5));
    pourFx.color = d.id === 'latte' ? 0xf4ede0 : 0x5a2e1a; sfx('pour');
    await tween(1.0, (k) => setLevel(g, GLASSES.mug.fill * (0.5 + 0.5 * k)));
    pourFx.on = false;
    g.userData.liq.material.color.set(d.color);
    await take(av, g, R, 0.05, 0.4);
    await relax(av, R, 0.3);
    await btWalk(px, Math.PI);
    await place(av, g, R, prep, 0.45); sfx('clink');
    await relax(av, R, 0.25);
  } else {
    // —— 取酒瓶（摇酒的话左手顺便拿摇酒壶） ——
    const b = work[d.bottle] || work[0];
    await btWalk(clamp(b.userData.home.x + 0.12, -12.6, -5.4), 0);
    const jobs = [take(av, b, R, b.userData.grip, 0.45)];
    if (d.method === 'shake') jobs.push(take(av, shaker, L, shaker.userData.grip, 0.45));
    await Promise.all(jobs);
    await Promise.all([relax(av, R, 0.35), relax(av, L, 0.35)]);
    await btWalk(px, Math.PI);
    // 面朝客人：右手在 +x 一侧
    const spotB = new V3(px + 0.28, TOP_Y, -26.12), spotS = new V3(px - 0.25, TOP_Y, -26.14);
    const jobs2 = [place(av, b, R, spotB, 0.4)];
    if (d.method === 'shake') jobs2.push(place(av, shaker, L, spotS, 0.4));
    await Promise.all(jobs2);
    // —— 从吧台下面拿杯子 ——
    g = makeGlassObj(d);
    g.position.set(px + 0.05, 0.86, -25.98); g.visible = false;
    await Promise.all([reach(av, R, new V3(px + 0.05, 0.89, -25.98), 0.35), relax(av, L, 0.3)]);
    g.visible = true;
    hold(g, av, R, { grip: 0.03 });
    await reach(av, R, prep.clone().add(new V3(0, 0.06, 0)), 0.45);
    await place(av, g, R, prep, 0.2); sfx('clink');
    // —— 冰块 ——
    if (d.garnish.includes('ice')) {
      await reach(av, R, new V3(px + 0.18, 0.92, -25.97), 0.35);
      await reach(av, R, prep.clone().add(new V3(0.02, GLASSES[d.glass].H + 0.09, 0.02)), 0.4);
      sfx('ice');
      await addGarnishPart(g, 'ice', 0.3);
    }
    const fill = GLASSES[d.glass].fill;
    if (d.method === 'shake') {
      // 倒进摇酒壶 → 摇 → 滤进杯子
      await take(av, b, R, b.userData.grip, 0.35);
      await pourFrom(av, b, R, spotS.clone().add(new V3(0, 0.17, 0)), { color: d.color, sec: 0.9, above: 0.08, tilt: -2.1 });
      await place(av, b, R, spotB, 0.35);
      sfx('ice');
      await take(av, shaker, R, 0.06, 0.35);
      // 左手盖住顶部
      const A_L = armOf(av, L);
      A_L.poleFn = () => new V3(0, -1, 0).addScaledVector(rightOf(av.root.rotation.y), -0.6);
      const sh = shaker.userData.hold;
      const topOf = () => { shaker.updateMatrixWorld(true); return shaker.localToWorld(new V3(0, 0.19, 0)); };
      const base = () => av.root.position.clone().add(new V3(0, 1.32, 0)).addScaledVector(fwdOf(av.root.rotation.y), 0.22).addScaledVector(rightOf(av.root.rotation.y), 0.12);
      const A_R = armOf(av, R);
      const r0 = A_R.target.clone();
      // 举到肩前
      await Promise.all([
        tween(0.45, (k) => { const e = easeInOut(k); A_R.target.lerpVectors(r0, base(), e); sh.euler.x = lerp(0, -0.5, e); }),
        reach(av, L, topOf, 0.45),
      ]);
      // 摇
      let lastHit = 0;
      await tween(1.7, (k) => {
        const ph = k * 1.7 * 7.5 * TAU;
        const amp = Math.sin(Math.PI * Math.min(1, k * 1.3)) * 0.075 + 0.02;
        A_R.target.copy(base()).add(new V3(0, Math.sin(ph) * amp, 0)).addScaledVector(fwdOf(av.root.rotation.y), Math.sin(ph) * amp * 0.8);
        sh.euler.x = -0.5 + Math.sin(ph) * 0.18;
        A_L.target.copy(topOf()); A_L.w = 1;
        if (Math.sin(ph) > 0.95 && k - lastHit > 0.06) { lastHit = k; if (Math.random() < 0.5) sfx('ice'); }
      });
      await relax(av, L, 0.3);
      A_L.poleFn = null;
      // 滤酒
      await pourFrom(av, shaker, R, prep.clone().add(new V3(0, GLASSES[d.glass].H, 0)), { color: d.color, sec: 1.3, above: 0.05, tilt: -1.9, glass: g, w: 1.4, onK: (k) => setLevel(g, k * fill) });
      await place(av, shaker, R, spotS, 0.35);
    } else {
      await take(av, b, R, b.userData.grip, 0.35);
      await pourFrom(av, b, R, prep.clone().add(new V3(0, GLASSES[d.glass].H, 0)), { color: d.color, sec: 1.4, above: 0.06, tilt: -2.15, glass: g, onK: (k) => setLevel(g, k * fill) });
      await place(av, b, R, spotB, 0.35);
    }
    // 收拾工具（倒完了，等客人喝的时候放回去）
    bt.cleanup = { b, shaker: d.method === 'shake' ? shaker : null };
  }
  // —— 装饰 ——
  const rest = d.garnish.filter((n) => n !== 'ice');
  if (rest.length) {
    await reach(av, 'R', prep.clone().add(new V3(0.06, GLASSES[d.glass].H + 0.07, 0.02)), 0.35);
    for (const n of rest) { await addGarnishPart(g, n, 0.3); }
    sfx('pop');
  }
  if (d.fizz) addFizz(g);
  if (d.method === 'coffee') addSteam(g);
  // —— 推给客人 ——
  await slideTo(av, g, st);
  bt.lastGlass = g;
}
async function btCleanup() {
  const c = bt.cleanup; bt.cleanup = null;
  const av = btAv(); if (!c || !av) return;
  const jobs = [take(av, c.b, 'R', c.b.userData.grip, 0.4)];
  if (c.shaker) jobs.push(take(av, c.shaker, 'L', c.shaker.userData.grip, 0.4));
  await Promise.all(jobs);
  await Promise.all([relax(av, 'R', 0.3), relax(av, 'L', 0.3)]);
  await btWalk(clamp(c.b.userData.home.x + 0.12, -12.6, -5.4), 0);
  const jobs2 = [place(av, c.b, 'R', c.b.userData.home, 0.4)];
  if (c.shaker) jobs2.push(place(av, c.shaker, 'L', c.shaker.userData.home, 0.4));
  await Promise.all(jobs2);
  await Promise.all([relax(av, 'R', 0.3), relax(av, 'L', 0.3)]);
  // 擦擦台面（转回来面向客人）
  const x = S.stool ? clamp(S.stool.x, -12.6, -5.4) : PREP_X;
  await btWalk(x, Math.PI);
}
async function slideTo(av, g, st) {
  const to = new V3(st.x, TOP_Y, GLASS_Z);
  const from = g.position.clone();
  // 手指搭在杯身后侧，往前一推
  const grab = () => g.position.clone().add(new V3(0, 0.05, 0.05));
  await reach(av, 'R', grab, 0.3);
  const napkin = makeNapkin(from);
  sfx('swish');
  await tween(0.32, (k) => { const e = easeInOut(k) * 0.35; g.position.lerpVectors(from, to, e); napkin.position.set(g.position.x, TOP_Y + 0.001, g.position.z); armOf(av, 'R').target.copy(grab()); });
  const mid = g.position.clone();
  relax(av, 'R', 0.4);
  await tween(0.55, (k) => { const e = 1 - Math.pow(1 - k, 3); g.position.lerpVectors(mid, to, e); napkin.position.set(g.position.x, TOP_Y + 0.001, g.position.z); });
  g.userData.napkin = napkin;
  btAv().play('talk');
  wait(1.3).then(() => { if (btAv().current === 'talk') btAv().play('idle'); });
}
let _napMat = null;
function makeNapkin(p) {
  if (!_napMat) _napMat = new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#f3efe6'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#c9a25a'; g.lineWidth = 3; g.strokeRect(10, 10, w - 20, h - 20);
    g.fillStyle = '#c9a25a'; g.font = `bold 22px ${FONT}`; g.textAlign = 'center'; g.fillText('海风', w / 2, h / 2 + 8);
  }), roughness: 0.95 });
  const m = new THREE.Mesh(gk('napkin', () => { const q = new THREE.PlaneGeometry(0.11, 0.11); q.rotateX(-Math.PI / 2); return q; }), _napMat);
  m.position.set(p.x, TOP_Y + 0.001, p.z); m.rotation.y = 0.3; m.receiveShadow = true;
  scene.add(m);
  return m;
}
function clearGlass(g) {
  if (!g || g.userData.clearing) return;
  g.userData.clearing = true;
  const p0 = g.position.clone(), n = g.userData.napkin, s0 = g.scale.x;
  tween(0.7, (k) => {
    const e = easeInOut(k);
    g.position.set(p0.x, p0.y, lerp(p0.z, -26.2, e));
    if (n) n.position.z = g.position.z;
    if (k > 0.6) { const s = s0 * (1 - (k - 0.6) / 0.4 * 0.999); g.scale.setScalar(s); if (n) n.scale.setScalar(s); }
  }).then(() => { scene.remove(g); if (n) scene.remove(n); });
}

// ---------- 玩家喝饮料 ----------
function headPos(av, out = new V3()) {
  const h = av.bones && (av.bones.Head || av.bones.neck_01);
  if (h) return h.getWorldPosition(out);
  return out.copy(av.root.position).add(new V3(0, 1.25, 0));
}
async function playerDrink(g, d) {
  const av = avatar;
  const G = GLASSES[d.glass];
  const grip = d.glass === 'mug' ? 0.05 : d.glass === 'martini' || d.glass === 'coupe' || d.glass === 'wine' || d.glass === 'flute' ? 0.06 : clamp(G.H * 0.42, 0.035, 0.08);
  S.camMode = 'drink';
  await wait(0.35);
  const yaw = av.root.rotation.y;
  const f = fwdOf(yaw);
  // 伸手拿杯
  await reach(av, 'R', g.position.clone().add(new V3(0, grip, 0)).addScaledVector(f, -0.035), 0.6);
  hold(g, av, 'R', { grip, euler: new THREE.Euler(0, 0, 0) });
  const h = g.userData.hold;
  const A = armOf(av, 'R');
  // 端到胸前
  const chest = () => headPos(av).addScaledVector(f, 0.26).add(new V3(0, -0.3, 0)).addScaledVector(rightOf(yaw), 0.05);
  await reach(av, 'R', chest, 0.6);
  const ht = headTilt.get(av) || { v: 0 }; headTilt.set(av, ht);
  const rimLocal = new V3(0, G.H, -G.rimR * 0.6);
  const mouth = () => headPos(av).addScaledVector(f, 0.105).add(new V3(0, 0.04, 0));
  let lvl = g.userData.level;
  for (let s = 0; s < 2; s++) {
    const tilt = -(0.75 + s * 0.35) - (d.glass === 'martini' || d.glass === 'coupe' ? 0.2 : 0);
    const p0 = A.target.clone();
    await tween(0.65, (k) => {
      const e = easeInOut(k);
      h.euler.x = lerp(0, tilt, e); ht.v = lerp(0, -0.22, e);
      A.target.lerpVectors(p0, btPalmFor(g, mouth(), rimLocal), e);
    });
    sfx('gulp');
    const l0 = lvl, l1 = lvl * (s === 0 ? 0.6 : 0.4);
    await tween(0.75, (k) => { A.target.copy(btPalmFor(g, mouth(), rimLocal)); h.euler.x = tilt - Math.sin(k * Math.PI) * 0.1; setLevel(g, lerp(l0, l1, k)); });
    lvl = l1;
    const p1 = A.target.clone();
    await tween(0.55, (k) => { const e = easeInOut(k); h.euler.x = lerp(tilt, 0, e); ht.v = lerp(-0.22, 0, e); A.target.lerpVectors(p1, chest(), e); });
    if (s === 0) await wait(0.5);
  }
  // 放回吧台
  const spot = new V3(g.position.x, TOP_Y, GLASS_Z);
  spot.x = S.stool ? S.stool.x : spot.x;
  await reach(av, 'R', spot.clone().add(new V3(0, grip, 0)), 0.55);
  unhold(g, spot, 0);
  sfx('clink');
  await relax(av, 'R', 0.45);
  S.camMode = 'bar';
  S.empties.push(g);
}

// ============================================================
//  客人 / 钢琴师 / 服务生
// ============================================================
/** 不带动画、直接摆好的饮品（给 NPC） */
function staticDrink(d, pos, level = 0.7) {
  const g = makeGlassObj(d);
  g.position.copy(pos);
  const G = GLASSES[d.glass];
  setLevel(g, G.fill * level);
  for (const n of d.garnish) {
    const fn = GARNISH[n]; if (!fn) continue;
    const sub = new THREE.Group();
    try { fn(sub, G, liquidTopY(d.glass, G.fill * level), d); } catch (e) { continue; }
    g.userData.garn.add(sub);
  }
  if (d.fizz) addFizz(g);
  if (d.method === 'coffee') addSteam(g);
  return g;
}
function seatedNPC(opts, seat, yaw, anim = 'sit') {
  const n = addNPC(opts, seatRoot(seat, yaw), yaw, anim);
  return n;
}
// —— 钢琴师 + 现场音乐 ——
const pianist = { n: null, beat: 0, step: 0, hands: { R: new V3(), L: new V3() }, dipR: 0, dipL: 0, xR: -0.25, xL: 0.3, tR: -0.25, tL: 0.3 };
const midiF = (m) => 440 * Math.pow(2, (m - 69) / 12);
// ii–V–I–VI（C 大调，爵士和声）
const CHORDS = [[50, 53, 57, 60, 64], [43, 47, 50, 53, 57], [48, 52, 55, 59, 62], [45, 49, 52, 55, 59]];
const RH_PAT = [3, 4, 2, 4, 3, 1, 2, 4];
const midiX = (m) => 0.67 - clamp((m - 21) / 87, 0, 1) * 1.34; // 低音在 +x
function buildPianist() {
  if (!piano.group) return;
  piano.group.updateMatrixWorld(true);
  const seat = piano.group.localToWorld(new V3(0, 0.52, -0.66));
  const n = seatedNPC({ female: true, hairStyle: 'Buns', hair: 0x1a1010, shirt: 0x14141a, longSleeve: true, pants: 0x14141a, longPants: true, shoes: 0x101010, skin: 0xf0c8a8 }, seat, PIANO.yaw, 'sit');
  if (!n) return;
  pianist.n = n;
  const av = n.av;
  for (const side of ['R', 'L']) {
    const A = armOf(av, side); A.w = 1;
    const sgn = side === 'R' ? 1 : -1;
    A.poleFn = () => new V3(0, -1, 0).addScaledVector(rightOf(av.root.rotation.y), 0.9 * sgn).addScaledVector(fwdOf(av.root.rotation.y), -0.4);
    A.target.copy(keyPoint(side === 'R' ? pianist.xR : pianist.xL, 0));
  }
  n.tick = pianistTick;
}
function keyPoint(xl, dip) { return piano.group.localToWorld(new V3(xl, 0.775 - dip * 0.018, -0.2)); }
function inBar() { return player.pos.y < 2.5 && player.pos.z > ZS && player.pos.z < ZN + 0.2; }
function pressKey(xl) {
  const kw = 1.34 / 52;
  const i = clamp(Math.floor((0.67 - xl) / kw), 0, 51);
  piano.press[i] = 1;
}
const _ko = new THREE.Object3D();
function pianistTick(dt, t) {
  const av = pianist.n.av;
  const near = av.root.position.distanceTo(player.pos);
  const A_R = armOf(av, 'R'), A_L = armOf(av, 'L');
  const BEAT = 0.36;
  pianist.beat += dt;
  if (pianist.beat >= BEAT) {
    pianist.beat -= BEAT;
    const s = pianist.step++;
    const ch = CHORDS[Math.floor(s / 8) % CHORDS.length];
    const vol = inBar() && getMode() !== 'loading' ? 0.05 * clamp(1 - (near - 3) / 16, 0.12, 1) : 0;
    // 右手：分解和弦（高八度），偶尔加一个经过音
    const m = ch[RH_PAT[s % 8]] + 12 + (s % 16 === 13 ? 2 : 0);
    pianist.tR = midiX(m); pianist.dipR = 1;
    if (vol > 0) { tone('triangle', midiF(m), midiF(m) * 0.998, 1.1, vol); tone('sine', midiF(m) * 2, midiF(m) * 2, 0.5, vol * 0.25); }
    // 左手：每小节第 1、5 拍按低音 + 七音
    if (s % 4 === 0) {
      pianist.tL = midiX(ch[0] + (s % 8 === 4 ? 0 : -0)); pianist.dipL = 1;
      if (vol > 0) { tone('triangle', midiF(ch[0] - 12), midiF(ch[0] - 12), 1.8, vol * 0.8); tone('sine', midiF(ch[3]), midiF(ch[3]), 1.4, vol * 0.45); tone('sine', midiF(ch[1]), midiF(ch[1]), 1.4, vol * 0.35); }
    }
  }
  pianist.xR = lerp(pianist.xR, pianist.tR, damp(18, dt));
  pianist.xL = lerp(pianist.xL, pianist.tL, damp(12, dt));
  const kR = 1 - pianist.beat / BEAT;
  // 手指落下：拍点处最低，之后抬起
  const dR = Math.max(0, pianist.dipR) * Math.sin(Math.min(1, (1 - kR) * 3) * Math.PI * 0.5 + Math.PI * 0.5);
  pianist.dipR = Math.max(0, pianist.dipR - dt * 3.2); pianist.dipL = Math.max(0, pianist.dipL - dt * 1.6);
  A_R.target.copy(keyPoint(clamp(pianist.xR, -0.6, 0.05), dR - 0.6 + Math.sin(t * 2.2) * 0.1)).add(new V3(0, 0.015, 0));
  A_L.target.copy(keyPoint(clamp(pianist.xL, 0.05, 0.6), pianist.dipL - 0.6)).add(new V3(0, 0.015, 0));
  A_R.w = A_L.w = 1;
  if (dR > 0.7) pressKey(pianist.xR);
  if (pianist.dipL > 0.8) pressKey(pianist.xL);
  // 琴键回弹
  if (piano.keysW) {
    const kw = 1.34 / 52;
    let dirty = false;
    for (let i = 0; i < 52; i++) {
      const p = piano.press[i]; if (p <= 0) continue;
      piano.press[i] = Math.max(0, p - dt * 6);
      _ko.position.set(-0.67 + (i + 0.5) * kw, 0.711 - piano.press[i] * 0.007, -0.2); _ko.rotation.set(-piano.press[i] * 0.04, 0, 0); _ko.updateMatrix();
      piano.keysW.setMatrixAt(i, _ko.matrix); dirty = true;
    }
    if (dirty) piano.keysW.instanceMatrix.needsUpdate = true;
  }
  // 头随节奏轻点
  const ht = headTilt.get(av) || { v: 0 }; headTilt.set(av, ht);
  ht.v = 0.12 + Math.sin(pianist.step * Math.PI / 2 + (1 - kR) * Math.PI / 2) * 0.04;
}

// —— 服务生（端托盘绕场走） ——
//  路线点都离家具 ≥ 0.6 m；每一步都检查 NAV（家具碰撞盒 + 盆栽叶冠），玩家挡在前面就停下，
//  停 1.2 秒还不让开就从旁边绕过去（绕行点也要在 NAV 里是空的）
const waiter = { n: null, path: [], i: 0, pause: 0, box: null, tray: null, wait: 0, detour: null };
const NAV = []; // NPC 走路要避开的盒子（build 末尾从碰撞盒收集 + 盆栽叶冠）
const NPC_R = 0.3;
function navFree(x, z, r = NPC_R) {
  if (x < -XW + r || x > XW - r || z < ZS + r || z > ZN - r) return false;
  for (const b of NAV) if (x > b.min.x - r && x < b.max.x + r && z > b.min.z - r && z < b.max.z + r) return false;
  return true;
}
function navSegFree(x0, z0, x1, z1, r = NPC_R) {
  const n = Math.max(2, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.15));
  for (let k = 1; k <= n; k++) if (!navFree(lerp(x0, x1, k / n), lerp(z0, z1, k / n), r)) return false;
  return true;
}
const PALM_XZ = []; // 盆栽位置：叶冠比花盆碰撞盒大得多，NPC 要多绕开 0.45 m
function collectNav() {
  for (const [x, z] of PALM_XZ) NAV.push(new THREE.Box3(new V3(x - 0.65, 0, z - 0.65), new V3(x + 0.65, 1.6, z + 0.65)));
  for (const b of world.colliders) {
    if (b === (waiter.box && waiter.box.box) || b.min.x > 1e8) continue;
    if (b.max.y < 0.25 || b.min.y > 1.6) continue;
    if (b.max.x - b.min.x > 15 || b.max.z - b.min.z > 15) continue; // 墙：用房间边界判断
    if (b.max.x < -XW || b.min.x > XW || b.max.z < ZS || b.min.z > ZN) continue;
    NAV.push(b);
  }
}
const _wv = new V3(), _wf = new V3(), _wr = new V3();
function buildWaiter() {
  // 船尾门内那一段走 z = -41.0（离门边两盆散尾葵的叶冠 ≥ 1.5 m，也不挡门口的立牌）
  waiter.path = [[-3.2, -29.4, 0], [-6.4, -31.5, 2], [-6.6, -37.4, 0], [-7.0, -40.2, 2.2], [-3.2, -41.0, 0], [3.2, -41.0, 0], [7.0, -38.0, 2], [6.6, -33.0, 2], [4.2, -30.0, 0]].map(([x, z, p]) => ({ p: new V3(x, 0, z), pause: p }));
  const n = addNPC({ shirt: 0xf4f1ea, longSleeve: true, pants: 0x111114, longPants: true, shoes: 0x0c0c0c, hairStyle: 'Buzzed', hair: 0x1a120c, skin: 0xd8a07a }, waiter.path[0].p.clone(), Math.PI / 2, 'walkFormal');
  if (!n) return;
  waiter.n = n;
  // 托盘 + 两杯饮品
  const tray = new THREE.Group(); tray.userData.dyn = true;
  part(cyl(0.17, 0.17, 0.012, 28), M.chrome, 0, 0, 0, { parent: tray });
  part(gk('trayRim', () => new THREE.TorusGeometry(0.17, 0.006, 6, 32)), M.chrome, 0, 0.006, 0, { parent: tray, rx: Math.PI / 2 });
  const d1 = staticDrink(DRINKS[2], new V3(0.06, 0.006, 0.03), 0.85), d2 = staticDrink(DRINKS[0], new V3(-0.07, 0.006, -0.04), 0.85);
  tray.add(d1, d2);
  scene.add(tray);
  mergeGroup(tray, [d1.userData.liq, d2.userData.liq]);
  waiter.tray = tray;
  // 跟着身体走的碰撞体：玩家撞不进服务生（托盘在胸前，半径放大一点）
  waiter.box = movingCollider(n.av.root, 0.32, 1.8);
  const A = armOf(n.av, 'L');
  A.poleFn = () => new V3(0, -1, 0).addScaledVector(rightOf(n.av.root.rotation.y), -0.8).addScaledVector(fwdOf(n.av.root.rotation.y), -0.3);
  n.tick = waiterTick;
}
/** 玩家挡路时找一个侧面的绕行点：先试离玩家远的一侧，路径要在 NAV 里畅通 */
function findDetour(pos, tgt) {
  const px = player.pos.x - pos.x, pz = player.pos.z - pos.z, pd = Math.max(1e-3, Math.hypot(px, pz));
  const tx = tgt.x - pos.x, tz = tgt.z - pos.z, td = Math.max(1e-3, Math.hypot(tx, tz));
  let best = null, bs = 1e9;
  for (const s of [1, -1]) for (const off of [1.0, 1.35]) {
    // 垂直于“自己→玩家”方向横移，再往目标方向带一点
    const x = pos.x + (pz / pd) * s * off + (tx / td) * 0.35, z = pos.z + (-px / pd) * s * off + (tz / td) * 0.35;
    if (!navSegFree(pos.x, pos.z, x, z)) continue;
    const dp = Math.hypot(player.pos.x - x, player.pos.z - z);
    if (dp < 0.95) continue;
    const score = Math.hypot(tgt.x - x, tgt.z - z) - dp * 0.3 + off * 0.2;
    if (score < bs) { bs = score; best = new V3(x, 0, z); }
  }
  return best;
}
/** 被玩家挡住时：贴得太近先往后让半步；等够 1.2 秒后，玩家正好站在下一个路线点上就跳过这个点，否则找绕行点 */
function giveWay(pos, px, pz, pd, dt) {
  if (pd < 0.6 && pd > 1e-3) { const bx2 = pos.x - (px / pd) * 0.5 * dt, bz2 = pos.z - (pz / pd) * 0.5 * dt; if (navFree(bx2, bz2)) { pos.x = bx2; pos.z = bz2; } }
  if (waiter.wait <= 1.2) return;
  const wp = waiter.path[waiter.i].p, nxt = waiter.path[(waiter.i + 1) % waiter.path.length].p;
  if (Math.hypot(player.pos.x - wp.x, player.pos.z - wp.z) < 1.0 && navSegFree(pos.x, pos.z, nxt.x, nxt.z)) {
    waiter.i = (waiter.i + 1) % waiter.path.length; waiter.detour = null; waiter.wait = 0; return;
  }
  const d = findDetour(pos, wp);
  if (d) { waiter.detour = d; waiter.wait = 0; } else waiter.wait = 0.6; // 绕不过去就再等等
}
function waiterTick(dt) {
  const n = waiter.n, av = n.av;
  const pos = av.root.position;
  if (waiter.pause > 0) {
    waiter.pause -= dt; n.speed = 0; av.play('idle');
  } else {
    const tgt = waiter.detour || waiter.path[waiter.i].p;
    const tx = tgt.x - pos.x, tz = tgt.z - pos.z, dist = Math.hypot(tx, tz);
    // 玩家在前方 1.05 m 的扇形里，或者已经贴到 0.75 m 以内（不在身后）→ 停下让路
    const px = player.pos.x - pos.x, pz = player.pos.z - pos.z, pd = Math.hypot(px, pz);
    const same = Math.abs(player.pos.y - pos.y) < 1.2;
    const cosA = (px * tx + pz * tz) / Math.max(1e-3, pd * dist);
    const blocked = same && dist > 0.1 && ((pd < 1.05 && cosA > 0.3) || (pd < 0.75 && cosA > -0.2));
    if (dist < 0.1) {
      if (waiter.detour) waiter.detour = null;
      else { waiter.pause = waiter.path[waiter.i].pause; waiter.i = (waiter.i + 1) % waiter.path.length; }
      waiter.wait = 0;
    } else if (blocked) {
      n.speed = lerp(n.speed, 0, damp(8, dt)); if (n.speed < 0.3) av.play('idle');
      waiter.wait += dt;
      giveWay(pos, px, pz, pd, dt);
    } else {
      waiter.wait = Math.max(0, waiter.wait - dt);
      n.speed = lerp(n.speed, Math.min(1.25, dist * 2.5), damp(4, dt));
      av.play('walkFormal');
      const yaw = Math.atan2(tx, tz);
      av.root.rotation.y = angleLerp(av.root.rotation.y, yaw, damp(5, dt));
      // 沿朝向前进；下一步会碰到家具就改成直接朝目标走（转弯时不切角），还不行就停
      const step = n.speed * dt, ry = av.root.rotation.y;
      let nx = pos.x + Math.sin(ry) * step, nz = pos.z + Math.cos(ry) * step;
      if (!navFree(nx, nz)) { nx = pos.x + (tx / dist) * step; nz = pos.z + (tz / dist) * step; }
      // 无论什么方向，这一步都不能让自己贴进玩家 0.62 m 以内（否则下一帧玩家会被碰撞体“弹开”）
      const dNew = Math.hypot(player.pos.x - nx, player.pos.z - nz);
      const intoPlayer = same && dNew < 0.62 && dNew < pd;
      if (intoPlayer) {
        n.speed = 0; av.play('idle'); waiter.wait += dt;
        giveWay(pos, px, pz, pd, dt);
      } else if (navFree(nx, nz) || !navFree(pos.x, pos.z)) { pos.x = nx; pos.z = nz; }
      else { n.speed = 0; waiter.wait += dt; if (waiter.wait > 1.2) { waiter.detour = null; waiter.wait = 0; } }
    }
  }
  // 托盘端在左手：手掌在胸前偏左
  const yaw = av.root.rotation.y;
  _wf.set(Math.sin(yaw), 0, Math.cos(yaw)); _wr.set(-Math.cos(yaw), 0, Math.sin(yaw));
  _wv.copy(pos); _wv.y += 1.08; _wv.addScaledVector(_wf, 0.32).addScaledVector(_wr, -0.2);
  const A = armOf(av, 'L'); A.target.copy(_wv); A.w = 1;
  waiter.tray.position.copy(_wv).addScaledVector(_wr, -0.04); waiter.tray.position.y += 0.02;
  waiter.tray.rotation.y = yaw;
}

function buildPatrons() {
  // 吧台最里头的一位常客（为了控制骨骼动画角色数量，全场只留 4 个 NPC：调酒师、钢琴师、服务生和她）
  const st0 = stools[0];
  st0.taken = true;
  const a = seatedNPC({ female: true, hairStyle: 'Long', hair: 0x5a2a14, shirt: 0xa0233a, pants: 0x1e1e2a, longPants: true, shoes: 0x2a0a10, skin: 0xf2c9a0 }, new V3(st0.x, STOOL_Y, STOOL_Z), 0.25, 'sitTalk');
  st0.npc = a;
  const dr = staticDrink(DRINKS[7], new V3(st0.x + 0.1, TOP_Y, GLASS_Z), 0.6);
  mergeGroup(dr, [dr.userData.liq]);
}

// —— 玩家坐休息区的扶手椅 ——
const LS = { seat: null };
async function sitLounge(s) {
  if (getMode() !== 'walk' || s.taken) return;
  s.taken = true; LS.seat = s;
  try { await actions.sitAt({ seat: s.seat, yaw: s.yaw, approach: s.approach }); } catch (e) { console.warn(e); }
  showMini(`<div class="row"><span>🛋️ 休息一下</span><b>听听钢琴</b></div><div class="hint">E / Esc 起身</div>`);
  actions.busy(onLoungeKey, [{ code: 'Escape', label: '起身', icon: '🚶', big: true }]);
  rebuildTouchButtons();
}
function onLoungeKey(code, down) {
  if (!down || !LS.seat) return;
  if (code === 'Escape' || code === 'KeyE' || code === 'KeyQ') {
    const s = LS.seat; LS.seat = null;
    hideMini();
    const keepYaw = cam.yaw;
    actions.standUp({ to: s.approach }).then(() => { cam.yaw = keepYaw; s.taken = false; });
  }
}

// ============================================================
//  程序化家具（替代几万面的扫描模型：吧凳、大盆栽、吊灯、镜子、茶几、小多肉）
//  全部用 part() 放进 STATIC，最后按材质合并 —— 8 把吧凳只占几千个三角形、0 个额外 draw call
// ============================================================
function barStool(x, z) {
  part(gk('stoolBase', () => lathe([[0, 0], [0.2, 0], [0.205, 0.008], [0.19, 0.02], [0.06, 0.036], [0.035, 0.05], [0, 0.05]], 24)), M.brassDark, x, 0, z, {});
  part(cyl(0.024, 0.024, 0.6, 12), M.brass, x, 0.35, z, {});
  part(gk('stoolRing', () => new THREE.TorusGeometry(0.165, 0.011, 5, 20)), M.brass, x, 0.3, z, { rx: Math.PI / 2 });
  part(bx(0.33, 0.012, 0.016), M.brass, x, 0.3, z, {});
  part(bx(0.016, 0.012, 0.33), M.brass, x, 0.3, z, {});
  part(cyl(0.15, 0.09, 0.035, 20), M.brassDark, x, STOOL_Y - 0.095, z, {});
  part(gk('stoolSeat', () => lathe([[0, 0], [0.18, 0], [0.198, 0.012], [0.205, 0.035], [0.2, 0.056], [0.175, 0.07], [0.1, 0.077], [0, 0.079]], 24)), M.leatherDark, x, STOOL_Y - 0.08, z, { cast: true });
  part(gk('stoolPiping', () => new THREE.TorusGeometry(0.2, 0.006, 3, 24)), M.brass, x, STOOL_Y - 0.064, z, { rx: Math.PI / 2 });
}
let _frondMat = null, _leafMat = null;
function frondMat() {
  if (_frondMat) return _frondMat;
  // 散尾葵叶片：中脉 + 两侧斜向细长小叶（alphaTest 镂空，一张面片就有很密的叶子）
  const t = canvasTex(128, 512, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const r = rng(17);
    for (let i = 0; i < 34; i++) {
      const v = 0.04 + i / 34 * 0.92, y = h * (1 - v);
      const len = w * 0.47 * Math.pow(Math.sin(Math.PI * Math.min(1, v * 1.05)), 0.6) * (0.85 + r() * 0.2);
      for (const sd of [-1, 1]) {
        g.save(); g.translate(w / 2, y); g.scale(sd, 1); g.rotate(-(0.55 + r() * 0.12));
        const gr = g.createLinearGradient(0, 0, len, 0); gr.addColorStop(0, '#2f6a24'); gr.addColorStop(1, r() > 0.5 ? '#5c9a36' : '#4d8a2e');
        g.fillStyle = gr; g.beginPath(); g.ellipse(len / 2, 0, len / 2, 3.2 + r() * 1.2, 0, 0, TAU); g.fill();
        g.restore();
      }
    }
    g.strokeStyle = '#6a8a3a'; g.lineWidth = 3; g.beginPath(); g.moveTo(w / 2, h); g.lineTo(w / 2, h * 0.02); g.stroke();
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  _frondMat = new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.62, envMapIntensity: 0.3 });
  return _frondMat;
}
function frondGeo() {
  return gk('frond', () => {
    const g = new THREE.PlaneGeometry(1, 1, 2, 10);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i), t = p.getY(i) + 0.5; // u：宽度方向 -0.5..0.5；t：沿叶长 0..1
      const along = t * 0.82, up = Math.sin(t * Math.PI * 0.72) * 0.62 - t * t * 0.22;
      p.setXYZ(i, u * 0.5, up - Math.abs(u) * 0.12, along);
    }
    g.computeVertexNormals();
    return g;
  });
}
/** 大盆栽：黑漆高花盆 + 黄铜箍 + 一丛散尾葵叶（约 600 个三角形，替代 7 万面的扫描模型） */
function palmPlant(x, z, h = 1.25, seed = 1) {
  const r = rng(seed * 31 + 7);
  const potH = 0.46;
  part(gk('palmPot', () => lathe([[0, 0], [0.15, 0], [0.17, 0.02], [0.2, potH - 0.04], [0.215, potH - 0.02], [0.215, potH], [0.195, potH], [0.19, potH - 0.03], [0, potH - 0.03]], 20)), M.lacquer, x, 0, z, { cast: true });
  part(cyl(0.217, 0.217, 0.03, 20, true), M.brass, x, potH - 0.035, z, {});
  part(cyl(0.17, 0.172, 0.02, 20, true), M.brass, x, 0.03, z, {});
  part(gk('soil', () => { const c = new THREE.CircleGeometry(0.19, 14); c.rotateX(-Math.PI / 2); return c; }), mat(0x2a1a10, { roughness: 1 }), x, potH - 0.032, z, {});
  const n = 11, s0 = (h - potH) / 0.62;
  for (let i = 0; i < n; i++) {
    const m = part(frondGeo(), frondMat(), x, potH - 0.04, z, {});
    const sc = s0 * (0.72 + r() * 0.38) * (i < 3 ? 0.75 : 1);
    m.rotation.set(i < 3 ? -0.35 : (r() - 0.5) * 0.25, i / n * TAU + r() * 0.5, 0, 'YXZ');
    m.scale.set(sc * (0.9 + r() * 0.2), sc * (i < 3 ? 1.25 : 1), sc);
  }
  addCollider(x - 0.2, x + 0.2, 0, 1.2, z - 0.2, z + 0.2);
  PALM_XZ.push([x, z]);
}
/** 茶几上的小多肉：陶瓷小钵 + 莲座叶 */
function succulent(x, y, z) {
  part(gk('succPot', () => lathe([[0, 0], [0.045, 0], [0.055, 0.05], [0.058, 0.06], [0, 0.06]], 14)), M.ceramic, x, y, z, {});
  if (!_leafMat) _leafMat = new THREE.MeshStandardMaterial({ color: 0x7fa86a, roughness: 0.55, envMapIntensity: 0.4 });
  const lg = gk('succLeaf', () => { const c = new THREE.ConeGeometry(0.014, 0.06, 5); c.translate(0, 0.03, 0); return c; });
  for (let i = 0; i < 12; i++) {
    const a = i * 2.4, ring = i < 7 ? 1 : 0.55;
    const m = part(lg, _leafMat, x + Math.cos(a) * 0.012 * ring, y + 0.058, z + Math.sin(a) * 0.012 * ring, {});
    m.rotation.set(ring > 0.9 ? 1.05 : 0.5, -a + Math.PI / 2, 0, 'YXZ');
  }
}
/** 黄铜水晶吊灯（6 臂，带小灯罩和水晶坠） */
let _crystal = null;
function chandelier(x, z) {
  if (!_crystal) _crystal = new THREE.MeshStandardMaterial({ color: 0xf4f8ff, metalness: 0.3, roughness: 0.04, envMapIntensity: 2.2, emissive: 0x403020, emissiveIntensity: 0.6 });
  const yb = HC - 0.72; // 灯泡高度（和 buildLamps 里的灯泡、光晕一致）
  part(gk('chCanopy', () => lathe([[0, -0.05], [0.025, -0.05], [0.07, -0.025], [0.085, 0], [0, 0]], 16)), M.brass, x, HC, z, {});
  part(cyl(0.007, 0.007, 0.5, 6), M.brass, x, HC - 0.3, z, {});
  part(gk('chBody', () => lathe([[0, -0.3], [0.018, -0.29], [0.05, -0.24], [0.065, -0.17], [0.04, -0.12], [0.03, -0.05], [0.045, -0.02], [0.02, 0], [0, 0]], 16)), M.brass, x, yb + 0.12, z, {});
  const armG = gk('chArm', () => new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(0.04, -0.14, 0), new V3(0.14, -0.2, 0), new V3(0.24, -0.13, 0), new V3(0.26, -0.065, 0)]), 12, 0.007, 5, false));
  const cupG = gk('chCup', () => lathe([[0, -0.012], [0.022, -0.012], [0.032, 0.004], [0.034, 0.01], [0, 0.0]], 10));
  const shadeG = gk('chShade', () => new THREE.CylinderGeometry(0.04, 0.065, 0.085, 12, 1, true));
  for (let k = 0; k < 6; k++) {
    const a = k / 6 * TAU;
    part(armG, M.brass, x, yb, z, { ry: -a });
    const cx = x + Math.cos(a) * 0.26, cz = z + Math.sin(a) * 0.26;
    part(cupG, M.brass, cx, yb - 0.055, cz, {});
    part(shadeG, M.shade, cx, yb + 0.03, cz, {});
  }
  part(gk('chRing', () => new THREE.TorusGeometry(0.17, 0.006, 5, 28)), M.brass, x, yb - 0.17, z, { rx: Math.PI / 2 });
  const dropG = gk('chDrop', () => { const o = new THREE.OctahedronGeometry(0.016); o.scale(0.8, 1.5, 0.8); return o; });
  for (let k = 0; k < 14; k++) { const a = k / 14 * TAU; part(dropG, _crystal, x + Math.cos(a) * 0.17, yb - 0.2, z + Math.sin(a) * 0.17, {}); }
  part(gk('chDropBig', () => { const o = new THREE.OctahedronGeometry(0.03); o.scale(0.8, 1.6, 0.8); return o; }), _crystal, x, yb - 0.22, z, {});
}
/** 吧台上方的琥珀玻璃吊灯 */
let _pendGlass = null;
function pendant(x, z) {
  if (!_pendGlass) { _pendGlass = M.amberGlass.clone(); _pendGlass.side = THREE.DoubleSide; }
  part(cyl(0.004, 0.004, 0.62, 6), M.black, x, HC - 0.31, z, {});
  part(cyl(0.028, 0.04, 0.05, 12), M.brass, x, HC - 0.645, z, {});
  part(gk('pendBell', () => lathe([[0.004, -0.27], [0.1, -0.26], [0.112, -0.24], [0.1, -0.16], [0.06, -0.05], [0.038, 0], [0, 0]], 20)), _pendGlass, x, HC - 0.665, z, {});
}
/** 船尾墙上的椭圆黄铜框镜 */
function ovalMirror(x, yc, z) {
  const g = new THREE.Group(); g.position.set(x, yc, z); scene.add(g);
  part(gk('ovalGlass', () => new THREE.CircleGeometry(0.5, 28)), M.mirror, 0, 0, 0.012, { parent: g }).scale.set(0.6, 0.96, 1);
  part(gk('ovalFrame', () => new THREE.TorusGeometry(0.5, 0.03, 6, 40)), M.brass, 0, 0, 0.015, { parent: g }).scale.set(0.62, 0.98, 0.6);
  part(gk('ovalFrame2', () => new THREE.TorusGeometry(0.5, 0.012, 4, 40)), M.brassDark, 0, 0, 0.03, { parent: g }).scale.set(0.56, 0.91, 0.6);
  // 顶部扇形花饰 + 上下小圆珠
  part(gk('mirrorFan', () => new THREE.CircleGeometry(0.11, 10, 0, Math.PI)), M.brass, 0, 0.47, 0.02, { parent: g });
  part(sph(0.025, 10, 8), M.brass, 0, 0.6, 0.02, { parent: g });
  part(sph(0.02, 10, 8), M.brass, 0, -0.5, 0.025, { parent: g });
}
/** 圆形大理石茶几：大理石台面 + 黄铜收腰底座 */
function marbleTable(x, z, r = 0.52) {
  part(gk('tblTop' + r, () => new THREE.CylinderGeometry(r, r, 0.035, 32)), M.marble, x, 0.4725, z, { cast: true });
  part(gk('tblEdge' + r, () => new THREE.TorusGeometry(r, 0.008, 4, 32)), M.brass, x, 0.4725, z, { rx: Math.PI / 2 });
  part(gk('tblBase', () => lathe([[0, 0], [0.26, 0], [0.26, 0.015], [0.1, 0.05], [0.045, 0.2], [0.06, 0.39], [0.16, 0.44], [0.16, 0.455], [0, 0.455]], 24)), M.brass, x, 0, z, {});
  addCollider(x - r * 0.8, x + r * 0.8, 0, 0.47, z - r * 0.8, z + r * 0.8);
}
/** 边几：胡桃木两层 + 黄铜细腿 */
function sideTable(x, z) {
  blk(0.46, 0.03, 0.4, M.walnut, x, 0.52, z, { cast: true });
  blk(0.4, 0.02, 0.34, M.walnut, x, 0.16, z, {});
  for (const [dx, dz] of [[-0.2, -0.17], [0.2, -0.17], [-0.2, 0.17], [0.2, 0.17]]) part(cyl(0.011, 0.008, 0.52, 8), M.brass, x + dx, 0.26, z + dz, {});
  addCollider(x - 0.24, x + 0.24, 0, 0.56, z - 0.21, z + 0.21);
}

// ============================================================
//  build()
// ============================================================
const yieldFrame = () => new Promise((r) => setTimeout(r, 0));
export async function build() {
  const t0 = performance.now();
  makeMaterials();
  sec('shell', buildShell);
  sec('counter', buildCounter);
  sec('backbar', buildBackBar);
  sec('station', buildStation);
  await yieldFrame();
  sec('lounge', buildLounge);
  sec('lamps', buildLamps);
  sec('neon', buildNeon);
  sec('stage', buildStage);
  sec('piano', buildPiano);
  // 吧凳（程序化，合并后不占额外 draw call）
  sec('stools', () => { for (const s of stools) { barStool(s.x, STOOL_Z); addCollider(s.x - 0.2, s.x + 0.2, 0, STOOL_Y, STOOL_Z - 0.2, STOOL_Z + 0.2); } });
  await yieldFrame();
  // 灯光（3 盏虚拟点光源，由灯池分配）
  const L1 = pLight(0xffb066, 7, 9, PREP_X, 2.6, -26.3);
  const L2 = pLight(0xffc488, 6, 13, -8.2, 3.1, -37);
  const L3 = pLight(0xffc488, 6, 13, 8.2, 3.1, -32);
  onNight((n) => { L1.intensity = n ? 9 : 7; L2.intensity = n ? 8 : 6; L3.intensity = n ? 8 : 6; });
  // 角色：调酒师、钢琴师、服务生、一位吧台客人（共 4 个带骨骼动画的 NPC）
  sec('npcs', () => {
    bt.n = addNPC({ shirt: 0xf2efe8, longSleeve: true, pants: 0x18181c, longPants: true, shoes: 0x141414, hair: 0x2a1a12, hairStyle: 'SimpleParted', beard: true, skin: 0xe8b896 }, new V3(PREP_X, 0, BT_FRONT), Math.PI, 'idle');
    try { buildPianist(); } catch (e) { console.error('钢琴师失败', e); }
    try { buildPatrons(); } catch (e) { console.error('客人失败', e); }
    try { buildWaiter(); } catch (e) { console.error('服务生失败', e); }
  });
  // 等所有模型放好（这样它们才会进入区域组、参与合并）
  const tm = performance.now();
  await Promise.all(PENDING.splice(0));
  bar.modelWaitMs = Math.round(performance.now() - tm);
  let mt = 0; const mtBy = {};
  for (const m of MODELS) {
    const n = trisOf(m); mt += n;
    let id = ''; m.traverse((c) => { if (!id && c.isMesh) id = c.name; });
    mtBy[id] = (mtBy[id] || 0) + Math.round(n);
    m.traverse((c) => {
      if (!c.isMesh || c.isSkinnedMesh) return;
      // 透射玻璃（transmission）会让 three.js 每帧把整个场景多画一遍，换成普通半透明
      for (const mm of Array.isArray(c.material) ? c.material : [c.material]) {
        if (mm.transmission > 0) { mm.transmission = 0; mm.transparent = true; mm.opacity = Math.min(mm.opacity, 0.22); mm.depthWrite = false; mm.needsUpdate = true; }
      }
      STATIC.push(c);
    });
  }
  bar.secTris.models = Math.round(mt); bar.modelTris = mtBy;
  // 坐着的 NPC 也挡人：吧台客人（腿伸进吧台下面，只需要挡住身后）、钢琴师（琴凳后面露出的背）
  if (stools[0].npc) addCollider(stools[0].x - 0.27, stools[0].x + 0.27, 0, 1.5, STOOL_Z - 0.32, STOOL_Z + 0.2);
  if (pianist.n) { const r = pianist.n.av.root.position; addCollider(r.x + 0.1, r.x + 0.62, 0.2, 1.6, r.z - 0.3, r.z + 0.3); }
  // NPC 寻路用的障碍表（模型的碰撞盒要等模型都放好才齐）
  NAV.length = 0; collectNav();
  bar.navBoxes = NAV.length;
  await yieldFrame();
  const tmg = performance.now();
  try { bar.mergeInfo = mergeStatic(); } catch (e) { console.error('合并失败', e); }
  bar.mergeMs = Math.round(performance.now() - tmg);
  bar.buildMs = Math.round(performance.now() - t0);
  for (const s of loungeSeats) addInteract({ x: s.approach.x, y: 0, z: s.approach.z, r: 1.25, label: `坐到${s.name}上歇会儿 🛋️`, action: () => sitLounge(s), when: () => !s.taken && S.state === 'idle' });
  // 互动
  addInteract({ x: -8.9, y: 0, z: -28.2, r: 2.5, area: [-13.2, -4.2, -29.4, -27.0], label: '坐到吧台点一杯 🍹', action: startBar, when: () => S.state === 'idle' });
  // 每帧：镜头不在酒吧附近（整个区域被隐藏）而且玩家没在这里坐着时，角色动画、钢琴、气泡都停下，省 CPU
  const near = () => { const p = camera.position; return p.y < 4.8 && p.z > ZS - 4 && p.z < ZN + 4 && Math.abs(p.x) < XW + 4; };
  onUpdate((dt, t) => {
    if (S.state === 'idle' && !LS.seat && !near()) return;
    for (const n of npcs) { n.av.update(dt, { speed: n.speed }); if (n.tick) n.tick(dt, t); }
    for (const n of npcs) { applyIK(n.av); applyHead(n.av); }
    if (avatar) { applyIK(avatar); applyHead(avatar); }
    updateHeld();
    updatePour(t); updateFizz(dt, t); updateSteam(dt, t); updateNeon(dt, t);
  });
}
// 测试用
const bar = {};
export const __bar = { bar, piano, pianist, waiter, work, makeDrink, playerDrink, loungeSeats, sitLounge, S, stools, bt, DRINKS, startBar, order: (i) => order(DRINKS[i]), leaveBar, openDrinkMenu, armOf, palmOf, reach, relax, hold, unhold, GLASSES };

// ============================================================
//  areas/sportsdeck.js —— 3 层运动甲板
//   篮球场：EPDM 塑胶场地 + 手绘线 / 油漆禁区、墨绿勾花网围栏、玻璃篮板、软包立柱、橙色篮圈、会摆动的球网、
//           记分牌、球架、长凳、灯杆；运球的 NPC；投篮小游戏（拿球 → 运球 → 起跳投篮 → 篮圈/篮板物理 → 庆祝）
//   高空滑梯：钢结构塔 + 螺旋楼梯 + 顶部出发平台（遮阳篷、栏杆）+ 半透明彩色滑道（法兰环、支撑），
//             滑道一路绕出左舷、落进 2 层泳池；滑梯玩法：跑上楼梯 → 坐进滑道 → 躺平 → 按速度变化的镜头 → 溅水落池
//   烟囱（白色 + 红/藏青色带、椭圆、后倾、顶部排烟）、乒乓球桌、躺椅、花坛
// ============================================================
import {
  THREE, V3, scene, camera, world, HIGH, IS_TOUCH, freezeTree, addBox, addMesh, addCollider, planeGeo, boxGeo, canvasTex, textTex,
  pbr, mat, placeModel, addInteract, registerMode, setMode, getMode, smoothCam, snapCam, camLook, onUpdate, onNight,
  pLight, renderer, clamp, lerp, damp, easeInOut, smoothstep, rand, pick, FONT, movingCollider,
} from '../core.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { loadGLTF, modelPath } from '../core.js';
import { player, avatar, actions, tween, wait, cam, splash } from '../player.js';
import { toast, showMini, hideMini, check, setPrompt, $ } from '../ui.js';
import { sfx, setRush } from '../audio.js';
import { createAvatar, calibration } from '../avatar.js';
import { rebuildTouchButtons } from '../input.js';
import { DECK, POOL } from '../layout.js';

const Y = DECK.d3;
const TAU = Math.PI * 2;
// 篮球场（围栏内 / 画线）
const FX1 = -1.4, FX2 = 13.5, FZ1 = 12.6, FZ2 = 37.4, FH = 4.0;
const LX1 = -0.5, LX2 = 12.5, LZ1 = 13.4, LZ2 = 36.6, CX = 6;
const RIM_Y = Y + 3.05, RIM_R = 0.23, BR = 0.12, FLOOR = Y + 0.02;
const HOOPS = [
  { id: 0, dir: 1, boardZ: LZ1 + 1.0, rim: new V3(CX, RIM_Y, LZ1 + 1.0 + 0.15 + RIM_R), poleZ: LZ1 - 0.4 },
  { id: 1, dir: -1, boardZ: LZ2 - 1.0, rim: new V3(CX, RIM_Y, LZ2 - 1.0 - 0.15 - RIM_R), poleZ: LZ2 + 0.4 },
];
const GATES_W = [[18.2, 20.2], [29.8, 31.8]];   // 西侧围栏门洞（z）
const GATE_S = [9.8, 11.8];                      // 南侧围栏门洞（x，正对楼梯口）
const RACKS = [new V3(-0.95, Y, 23), new V3(-0.95, Y, 27)];
// 滑梯塔
const TC = new V3(-8, Y, 17);
const PLAT = Y + 11.85;          // 顶部平台面
const TR = 0.62;                 // 滑道半径
const STAIR_R = 0.85, STAIR_TURNS = 2.25;

// ---------- 小工具 ----------
const GC = {};
const gk = (k, f) => GC[k] || (GC[k] = f());
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new V3(), _v = new V3(), _v2 = new V3(), _up = new V3(0, 1, 0);
function rotXZ(v, yaw) { const c = Math.cos(yaw), s = Math.sin(yaw); return new V3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c); }
function angleLerp(a, b, t) { let d = b - a; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return a + d * t; }
/** 两点之间的“梁”矩阵：单位几何（沿 y 长 1）→ 从 a 到 b，截面缩放 sx, sz */
function beamMatrix(a, b, sx, sz = sx) {
  const d = _v.subVectors(b, a); const L = d.length();
  _q.setFromUnitVectors(_up, d.clone().normalize());
  return new THREE.Matrix4().compose(_v2.addVectors(a, b).multiplyScalar(0.5), _q.clone(), _s.set(sx, L, sz));
}
/** 一组梁 → InstancedMesh */
function beams(list, geo, material, cast = true) {
  if (!list.length) return null;
  const im = new THREE.InstancedMesh(geo, material, list.length);
  list.forEach((m, i) => im.setMatrixAt(i, m));
  im.castShadow = cast; im.receiveShadow = true; scene.add(im); return im;
}
const CYL = () => gk('cyl', () => new THREE.CylinderGeometry(1, 1, 1, HIGH ? 12 : 8));
const BOX1 = () => gk('box1', () => new THREE.BoxGeometry(1, 1, 1));
function rbox(w, h, d, r, x, y, z, material, o = {}) {
  const g = new RoundedBoxGeometry(w, h, d, HIGH ? 3 : 2, Math.min(r, w / 2, h / 2, d / 2));
  const m = addMesh(g, material, x, y + h / 2, z, o);
  if (o.rotY) m.rotation.y = o.rotY;
  return m;
}

// ---------- 场内障碍物（xz 平面）：NPC 和篮球都不能穿过 ----------
//  盒子 {box:true,x1,x2,z1,z2,y1}，圆 {box:false,x,z,r,y1}；y1 = 顶面高度（球从上面飞过不算）；ball=false 只挡 NPC
const OBST = [];
const obstBox = (x1, x2, z1, z2, y1, ball = true) => OBST.push({ box: true, x1, x2, z1, z2, y1, ball });
const obstCirc = (x, z, r, y1, ball = true) => OBST.push({ box: false, x, z, r, y1, ball });
const _pn = new V3();
/** 把半径 r 的圆（NPC 或球）推出障碍物；有碰撞时返回法线（_pn），否则 null */
function pushOut(p, r, forBall) {
  let hit = null;
  for (const o of OBST) {
    if (forBall && (!o.ball || p.y - r > o.y1)) continue;
    let cx, cz;
    if (o.box) {
      if (p.x < o.x1 - r || p.x > o.x2 + r || p.z < o.z1 - r || p.z > o.z2 + r) continue;
      cx = clamp(p.x, o.x1, o.x2); cz = clamp(p.z, o.z1, o.z2);
    } else {
      const dx = p.x - o.x, dz = p.z - o.z, d = Math.hypot(dx, dz), m = o.r + r;
      if (d >= m) continue;
      const ux = d > 1e-5 ? dx / d : 1, uz = d > 1e-5 ? dz / d : 0;
      p.x = o.x + ux * m; p.z = o.z + uz * m; hit = _pn.set(ux, 0, uz); continue;
    }
    const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
    if (d2 >= r * r) continue;
    if (d2 > 1e-8) { const d = Math.sqrt(d2); p.x = cx + dx / d * r; p.z = cz + dz / d * r; hit = _pn.set(dx / d, 0, dz / d); }
    else {
      const l = p.x - o.x1, rr = o.x2 - p.x, n = p.z - o.z1, f = o.z2 - p.z, m = Math.min(l, rr, n, f);
      if (m === l) { p.x = o.x1 - r; hit = _pn.set(-1, 0, 0); } else if (m === rr) { p.x = o.x2 + r; hit = _pn.set(1, 0, 0); }
      else if (m === n) { p.z = o.z1 - r; hit = _pn.set(0, 0, -1); } else { p.z = o.z2 + r; hit = _pn.set(0, 0, 1); }
    }
  }
  return hit;
}
const inGateW = (z) => GATES_W.some(([a, b]) => z > a && z < b);
const inGateS = (x) => x > GATE_S[0] && x < GATE_S[1];
/** 让 p（球）和 from（拿球的人）待在围栏的同一侧（门洞处可以穿过）：运球不会穿网 */
function keepFenceSide(from, p, r = BR) {
  const inX = (z) => z > FZ1 && z < FZ2, inZ = (x) => x > FX1 && x < FX2;
  // 西网 x = FX1
  if (inX(p.z) || inX(from.z)) {
    if (from.x > FX1 && p.x < FX1 + r && !inGateW(p.z)) p.x = FX1 + r;
    else if (from.x < FX1 && p.x > FX1 - r && !inGateW(p.z)) p.x = FX1 - r;
    if (from.x < FX2 && p.x > FX2 - r) p.x = FX2 - r;
    else if (from.x > FX2 && p.x < FX2 + r) p.x = FX2 + r;
  }
  if (inZ(p.x) || inZ(from.x)) {
    if (from.z > FZ1 && p.z < FZ1 + r && !inGateS(p.x)) p.z = FZ1 + r;
    else if (from.z < FZ1 && p.z > FZ1 - r && !inGateS(p.x)) p.z = FZ1 - r;
    if (from.z < FZ2 && p.z > FZ2 - r) p.z = FZ2 - r;
    else if (from.z > FZ2 && p.z < FZ2 + r) p.z = FZ2 + r;
  }
  return p;
}
const NPC_R = 0.3, PLAYER_R = 0.33;
/** NPC 位置修正：推出障碍物、让开玩家、留在围栏里 */
function npcSolve(p, r = NPC_R) {
  for (let it = 0; it < 2; it++) {
    pushOut(p, r, false);
    const pp = player.pos;
    if (Math.abs(pp.y - p.y) < 1.6) {
      // NPC 的碰撞盒是方的：按对角线留距离，NPC 自己让开，不会把玩家“挤”走
      const dx = p.x - pp.x, dz = p.z - pp.z, d = Math.hypot(dx, dz), m = r * 1.42 + PLAYER_R + 0.02;
      if (d < m) { const ux = d > 1e-4 ? dx / d : 1, uz = d > 1e-4 ? dz / d : 0; p.x = pp.x + ux * m; p.z = pp.z + uz * m; }
    }
    p.x = clamp(p.x, FX1 + r + 0.06, FX2 - r - 0.06); p.z = clamp(p.z, FZ1 + r + 0.06, FZ2 - r - 0.06);
  }
  return p;
}

// ---------- 性能：静态装饰按材质合并 + 阴影替身 ----------
//  1) 所有静态网格（含静止的 InstancedMesh：栏杆、立柱、梁、踏板、叶片…）按材质合成一个网格；
//  2) 纯色材质（没有贴图的标准 / 物理材质）进“调色板”：颜色、粗糙度、金属度、清漆写进一张 N×1 的小贴图，
//     每个顶点的 uv 指向自己那一格 —— 几十种纯色只要一次绘制，参数一点不变；
//  3) 所有静态投影物合成一个只在阴影贴图里画的替身（同 pooldeck），阴影那一遍只剩 1~2 次绘制。
/** 标记为“会动/会变形”，不参与合并 */
const dyn = (o) => { o.traverse((c) => { c.userData.dyn = true; }); return o; };
const MAX_INST_TRIS = 60000;
const _nm = new THREE.Matrix3(), _bv = new V3(), _im = new THREE.Matrix4(), _white = new THREE.Color(1, 1, 1);
const NO_TEX = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'aoMap', 'lightMap', 'bumpMap', 'displacementMap', 'envMap'];
/** 能进调色板的纯色材质 → 分组 key；不能 → null */
function paletteKey(m) {
  if (!m.isMeshStandardMaterial) return null;
  for (const k of NO_TEX) if (m[k]) return null;
  if (m.transparent || m.opacity < 1 || m.alphaTest > 0 || m.vertexColors || m.polygonOffset || m.wireframe || m.flatShading || !m.colorWrite || !m.depthWrite || !m.visible) return null;
  if (m.emissive.r + m.emissive.g + m.emissive.b > 0) return null;     // 夜里会变亮的灯罩之类不进
  if (m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return null;
  if (m.isMeshPhysicalMaterial) {
    if (m.transmission > 0 || m.sheen > 0 || m.iridescence > 0 || m.anisotropy > 0 || m.clearcoatMap || m.clearcoatRoughnessMap || m.clearcoatNormalMap
      || m.specularIntensity !== 1 || m.ior !== 1.5 || m.specularColor.getHex() !== 0xffffff || m.specularIntensityMap || m.specularColorMap) return null;
    return `pal:phys|${m.side}|${m.envMapIntensity}`;
  }
  return `pal:std|${m.side}|${m.envMapIntensity}`;
}
/** 只差颜色的贴图材质（同一套贴图、同样的平铺和粗糙度，比如藏青 / 红色软包布）→ 同一个 key，颜色烤进顶点色 */
function tintKey(m) {
  if (!m.isMeshStandardMaterial || m.isMeshPhysicalMaterial || !String(m.name).startsWith('pbr:')) return null;
  if (m.transparent || m.vertexColors || m.alphaTest > 0 || m.alphaMap || m.polygonOffset || m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return null;
  const tk = (t) => (t ? `${t.source.uuid}:${t.repeat.x},${t.repeat.y},${t.offset.x},${t.offset.y},${t.rotation}` : '-');
  return `tint:${m.name}|${m.side}|${m.roughness}|${m.metalness}|${m.envMapIntensity}|${m.emissive.getHex()}|${m.normalScale.x},${m.normalScale.y}|`
    + ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'bumpMap'].map((k) => tk(m[k])).join('|');
}
function paletteTex(data, n, srgb) {
  const t = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
  return t;
}
/** 一组纯色材质 → 一个调色板材质（第 i 个材质在贴图第 i 格） */
function paletteMaterial(mats, phys, side, envI) {
  const n = mats.length, col = new Uint8Array(n * 4), orm = new Uint8Array(n * 4), cc = new Uint8Array(n * 4);
  const c = new THREE.Color(); let anyCC = false;
  const b = (v) => Math.round(clamp(v, 0, 1) * 255);
  mats.forEach((m, i) => {
    c.copy(m.color).convertLinearToSRGB();
    col[i * 4] = b(c.r); col[i * 4 + 1] = b(c.g); col[i * 4 + 2] = b(c.b); col[i * 4 + 3] = 255;
    orm[i * 4] = 255; orm[i * 4 + 1] = b(m.roughness); orm[i * 4 + 2] = b(m.metalness); orm[i * 4 + 3] = 255;
    if (phys) { cc[i * 4] = b(m.clearcoat); cc[i * 4 + 1] = b(m.clearcoatRoughness); cc[i * 4 + 3] = 255; if (m.clearcoat > 0) anyCC = true; }
  });
  const ormT = paletteTex(orm, n, false);
  const p = { map: paletteTex(col, n, true), roughnessMap: ormT, metalnessMap: ormT, roughness: 1, metalness: 1, side, envMapIntensity: envI, name: 'sd-palette' };
  if (!phys) return new THREE.MeshStandardMaterial(p);
  const ccT = anyCC ? paletteTex(cc, n, false) : null;
  return new THREE.MeshPhysicalMaterial({ ...p, clearcoat: anyCC ? 1 : 0, clearcoatMap: ccT, clearcoatRoughness: anyCC ? 1 : 0, clearcoatRoughnessMap: ccT });
}
/** parts: [{ geo, mtx, uv }] → 一个世界坐标几何体；full=false 只要 position + index（阴影替身） */
function bakeGeo(parts, full = true) {
  let nv = 0, ni = 0;
  for (const { geo } of parts) { nv += geo.attributes.position.count; ni += geo.index ? geo.index.count : geo.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = full ? new Float32Array(nv * 3) : null, uv = full ? new Float32Array(nv * 2) : null;
  const col = full && parts.some((p) => p.col) ? new Float32Array(nv * 3) : null;
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo = 0, io = 0;
  for (const p of parts) {
    const g = p.geo, m = p.mtx, pa = g.attributes.position, n = pa.count;
    for (let i = 0; i < n; i++) { _bv.fromBufferAttribute(pa, i).applyMatrix4(m); pos[(vo + i) * 3] = _bv.x; pos[(vo + i) * 3 + 1] = _bv.y; pos[(vo + i) * 3 + 2] = _bv.z; }
    if (full) {
      const na = g.attributes.normal, ua = g.attributes.uv;
      if (na) { _nm.getNormalMatrix(m); for (let i = 0; i < n; i++) { _bv.fromBufferAttribute(na, i).applyMatrix3(_nm).normalize(); nor[(vo + i) * 3] = _bv.x; nor[(vo + i) * 3 + 1] = _bv.y; nor[(vo + i) * 3 + 2] = _bv.z; } }
      if (p.uv) for (let i = 0; i < n; i++) { uv[(vo + i) * 2] = p.uv[0]; uv[(vo + i) * 2 + 1] = p.uv[1]; }
      else if (ua) for (let i = 0; i < n; i++) { uv[(vo + i) * 2] = ua.getX(i); uv[(vo + i) * 2 + 1] = ua.getY(i); }
      if (col) { const c = p.col || _white; for (let i = 0; i < n; i++) { col[(vo + i) * 3] = c.r; col[(vo + i) * 3 + 1] = c.g; col[(vo + i) * 3 + 2] = c.b; } }
    }
    const flip = m.determinant() < 0;
    const src = g.index ? g.index.array : null, cnt = src ? src.length : n;
    for (let i = 0; i + 2 < cnt; i += 3) {
      const a = src ? src[i] : i, b1 = src ? src[i + 1] : i + 1, c1 = src ? src[i + 2] : i + 2;
      idx[io + i] = a + vo; idx[io + i + 1] = (flip ? c1 : b1) + vo; idx[io + i + 2] = (flip ? b1 : c1) + vo;
    }
    io += cnt; vo += n;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (full) { g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); }
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}
// 阴影替身：材质平时 visible=false（主画面、池水反射都不画），只在阴影贴图渲染期间打开
const proxyMats = [];
function hookShadowMap() {
  const sm = renderer.shadowMap;
  if (sm.__sportsdeckHook) return;
  sm.__sportsdeckHook = true;
  const orig = sm.render;
  sm.render = function (lights, sc, cam) {
    const will = this.enabled && (this.autoUpdate || this.needsUpdate) && lights && lights.length > 0;
    if (!will) return orig.call(this, lights, sc, cam);
    for (const m of proxyMats) m.visible = true;
    try { return orig.call(this, lights, sc, cam); } finally { for (const m of proxyMats) m.visible = false; }
  };
}
function buildShadowProxy(parts) {
  hookShadowMap();
  const bySide = new Map();
  for (const p of parts) { if (!bySide.has(p.side)) bySide.set(p.side, []); bySide.get(p.side).push(p); }
  const out = [];
  for (const [side, list] of bySide) {
    const m = new THREE.MeshBasicMaterial({ side, colorWrite: false, depthWrite: false, name: 'sd-shadowProxy' });
    m.visible = false; proxyMats.push(m);
    const mesh = new THREE.Mesh(bakeGeo(list, false), m);
    mesh.castShadow = true; mesh.receiveShadow = false; mesh.name = 'sd-shadow-proxy';
    scene.add(mesh); out.push(mesh);
  }
  return out;
}
/** 把 roots 下所有静态网格（含静止的 InstancedMesh）按材质合并；静态投影物合成阴影替身 */
function mergeStatic(roots) {
  const walk = new Set(world.walkables), camB = new Set(world.camBlockers);
  const groups = new Map(), shadowParts = [], shadowOnly = [];
  const tri = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
  for (const r of roots) r.updateMatrixWorld(true);
  const visit = (o) => {
    if (o.userData.dyn || !o.visible) return;          // 会动的整棵子树都不碰
    if (o.isMesh && !o.isSkinnedMesh && !Array.isArray(o.material) && o.geometry && o.geometry.attributes.position && !o.geometry.morphAttributes.position) {
      const mt = o.material;
      let inst = null;
      if (o.isInstancedMesh) {
        if (o.count > 0 && !o.instanceColor && tri(o.geometry) * o.count <= MAX_INST_TRIS) {
          inst = [];
          for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, _im); inst.push(new THREE.Matrix4().multiplyMatrices(o.matrixWorld, _im)); }
        }
      } else inst = [o.matrixWorld.clone()];
      if (inst) {
        const proxy = o.castShadow && !(mt.alphaTest > 0) && !mt.alphaMap && !mt.displacementMap;
        if (proxy) { for (const w of inst) shadowParts.push({ geo: o.geometry, mtx: w, side: mt.side }); o.castShadow = false; }
        if (proxy && mt.colorWrite === false) shadowOnly.push(o);              // 只为投影而存在的隐形网格：替身接手后删掉
        else if (!walk.has(o) && !camB.has(o) && o.geometry.attributes.normal && !(o.isInstancedMesh && o.name.includes(':'))) {
          const pk = paletteKey(mt), tk = pk ? null : tintKey(mt);
          const key = `${pk || tk || mt.uuid}|${o.receiveShadow ? 1 : 0}|${o.renderOrder}`;
          if (!groups.has(key)) groups.set(key, { list: [], pal: pk, tint: !!tk });
          groups.get(key).list.push({ o, inst });
        }
      }
    }
    for (const c of [...o.children]) visit(c);
  };
  roots.forEach(visit);
  let merged = 0, made = 0;
  const victims = [];
  for (const { list, pal, tint } of groups.values()) {
    if (list.length < 2) continue;                    // 只有一个：本来就一次画完
    const src = list[0].o;
    const parts = [];
    let material = src.material;
    if (pal) {
      const mats = [...new Set(list.map(({ o }) => o.material))];
      const slot = new Map(mats.map((m, i) => [m, [(i + 0.5) / mats.length, 0.5]]));
      material = paletteMaterial(mats, pal.startsWith('pal:phys'), src.material.side, src.material.envMapIntensity);
      for (const { o, inst } of list) for (const w of inst) parts.push({ geo: o.geometry, mtx: w, uv: slot.get(o.material) });
    } else if (tint && new Set(list.map(({ o }) => o.material)).size > 1) {
      // 只差颜色：克隆一份白色 + 顶点色的材质（原材质可能被别的区域共用，不改它）
      material = src.material.clone(); material.color.set(0xffffff); material.vertexColors = true; material.name = src.material.name + '+tint';
      for (const { o, inst } of list) for (const w of inst) parts.push({ geo: o.geometry, mtx: w, uv: null, col: o.material.color });
    } else for (const { o, inst } of list) for (const w of inst) parts.push({ geo: o.geometry, mtx: w, uv: null });
    const m = new THREE.Mesh(bakeGeo(parts, true), material);
    m.castShadow = list.some(({ o }) => o.castShadow); m.receiveShadow = src.receiveShadow; m.renderOrder = src.renderOrder;
    m.name = 'sd-merged';
    scene.add(m); made++; merged += list.length;
    for (const { o } of list) victims.push(o);
  }
  for (const o of shadowOnly) victims.push(o);
  let proxies = [];
  if (shadowParts.length) proxies = buildShadowProxy(shadowParts);
  for (const o of victims) o.removeFromParent();
  const still = new Set(); scene.traverse((c) => { if (c.geometry) still.add(c.geometry); });
  for (const o of victims) if (!still.has(o.geometry)) { still.add(o.geometry); o.geometry.dispose(); }
  // 清掉合并后变空的组
  const empty = (g) => g.isGroup && !g.children.length && !g.userData.dyn;
  for (const r of roots) if (r.isGroup && r.parent === scene) {
    for (let k = 0; k < 3; k++) { const rm = []; r.traverse((c) => { if (c !== r && empty(c)) rm.push(c); }); rm.forEach((c) => c.removeFromParent()); }
    if (empty(r)) scene.remove(r);
  }
  return { merged, into: made, proxyTris: proxies.reduce((s, p) => s + p.geometry.index.count / 3, 0), shadowParts: shadowParts.length };
}
/**
 * 同一个 glTF 模型摆很多份 → 每个子网格一个 InstancedMesh（一份几何、一次绘制）
 *  spots: [{x,y,z,rotY}]；o: height/width…（同 placeModel）；skip(name) 跳过某些子网格
 */
async function instanceModel(id, spots, o = {}) {
  const gl = await loadGLTF(modelPath(id));
  if (!gl) return null;
  const src = gl.scene; src.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(src), size = box.getSize(new V3()), c = box.getCenter(new V3());
  let s = 1;
  if (o.height) s = o.height / Math.max(size.y, 1e-4);
  // 模型 → 归一化（底面中心在原点，缩放到尺寸）
  const norm = new THREE.Matrix4().makeScale(s, s, s).multiply(new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z));
  const parts = [];
  src.traverse((m) => { if (m.isMesh && !(o.skip && o.skip(m.name || '', m))) parts.push(m); });
  const spotM = spots.map((p) => new THREE.Matrix4().compose(new V3(p.x, p.y, p.z), new THREE.Quaternion().setFromAxisAngle(_up, p.rotY || 0), new V3(1, 1, 1)));
  const out = [];
  for (const m of parts) {
    const rel = norm.clone().multiply(m.matrixWorld);
    const im = new THREE.InstancedMesh(m.geometry, m.material, spots.length);
    spotM.forEach((sm, i) => im.setMatrixAt(i, sm.clone().multiply(rel)));
    im.castShadow = o.cast !== false; im.receiveShadow = true; im.name = id + ':' + (m.name || 'part');
    im.computeBoundingSphere();
    scene.add(im); out.push(im);
  }
  return { parts: out, norm, src };
}

// ---------- 材质 ----------
const M = {};
function mats() {
  M.white = new THREE.MeshPhysicalMaterial({ color: 0xf5f4f0, roughness: 0.3, metalness: 0.02, clearcoat: HIGH ? 0.6 : 0, clearcoatRoughness: 0.18 });
  M.steel = pbr('metal', { color: 0xe4e7ea, metalness: 1, roughness: 0.32, tile: 1 });
  M.galv = pbr('metal', { color: 0xb9c0c6, metalness: 0.85, roughness: 0.45, tile: 1 });
  M.fencePost = mat(0x24312c, { roughness: 0.42, metalness: 0.55 });
  M.dark = mat(0x22262b, { roughness: 0.5, metalness: 0.3 });
  M.black = mat(0x101214, { roughness: 0.6 });
  M.teak = pbr('teak', { tile: 1.3, color: 0xfff1e0, roughness: 0.8 });
  M.teakDark = pbr('teak', { tile: 1.1, color: 0xc9a27e, roughness: 0.75 });
  M.pad = pbr('fabric', { color: 0x1f3463, tile: 0.4, roughness: 0.9 });
  M.padRed = pbr('fabric', { color: 0xc6343a, tile: 0.4, roughness: 0.9 });
  M.rim = new THREE.MeshStandardMaterial({ color: 0xff5a1a, roughness: 0.32, metalness: 0.45 });
  M.glass = new THREE.MeshPhysicalMaterial({ color: 0xe6f4f6, transparent: true, opacity: 0.22, roughness: 0.03, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.5 });
  M.alu = mat(0xc9ced3, { roughness: 0.28, metalness: 0.9 });
  M.navy = new THREE.MeshPhysicalMaterial({ color: 0x15264d, roughness: 0.35, metalness: 0.05, clearcoat: HIGH ? 0.5 : 0 });
  M.red = new THREE.MeshPhysicalMaterial({ color: 0xb3222b, roughness: 0.35, metalness: 0.05, clearcoat: HIGH ? 0.5 : 0 });
  M.cushion = pbr('fabric', { color: 0xf1ece2, tile: 0.5, roughness: 0.95 });
  M.cushionBlue = pbr('fabric', { color: 0x2c6a8f, tile: 0.5, roughness: 0.95 });
  M.planter = pbr('plaster', { color: 0xd9d2c4, tile: 1.5, roughness: 0.9 });
  M.soil = mat(0x3a2a1e, { roughness: 1 });
  M.leaf = mat(0x2f6b33, { roughness: 0.75, side: THREE.DoubleSide });
  M.leaf2 = mat(0x4c8a3a, { roughness: 0.75, side: THREE.DoubleSide });
  M.lamp = new THREE.MeshStandardMaterial({ color: 0xeef3f6, emissive: 0xfff4dc, emissiveIntensity: 0.05, roughness: 0.3 });
}

// ============================================================
//  篮球场
// ============================================================
function courtTexture() {
  const PX = HIGH ? 64 : 34;
  const W = FX2 - FX1, H = FZ2 - FZ1;
  const cw = Math.round(W * PX), ch = Math.round(H * PX);
  const t = canvasTex(cw, ch, (g) => {
    const X = (x) => (x - FX1) * PX, Z = (z) => (z - FZ1) * PX, S = (m) => m * PX;
    // 场外缓冲区：墨绿；场内：砖红；禁区：藏青
    g.fillStyle = '#2f5a4c'; g.fillRect(0, 0, cw, ch);
    g.fillStyle = '#b4583a'; g.fillRect(X(LX1), Z(LZ1), S(LX2 - LX1), S(LZ2 - LZ1));
    g.fillStyle = '#21466f';
    for (const h of HOOPS) {
      const z0 = h.dir > 0 ? LZ1 : LZ2 - 5.8;
      g.fillRect(X(CX - 2.45), Z(z0), S(4.9), S(5.8));
    }
    // 中圈填色
    g.beginPath(); g.arc(X(CX), Z((LZ1 + LZ2) / 2), S(1.8), 0, TAU); g.fill();
    // 颗粒（EPDM 塑胶颗粒）
    const img = g.getImageData(0, 0, cw, ch); const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (Math.random() - 0.5) * 26 + (Math.random() < 0.03 ? 30 : 0);
      d[i] = clamp(d[i] + n, 0, 255); d[i + 1] = clamp(d[i + 1] + n, 0, 255); d[i + 2] = clamp(d[i + 2] + n, 0, 255);
    }
    g.putImageData(img, 0, 0);
    // 白线（5cm）
    g.strokeStyle = 'rgba(250,248,240,0.96)'; g.lineWidth = Math.max(2, S(0.05));
    g.strokeRect(X(LX1), Z(LZ1), S(LX2 - LX1), S(LZ2 - LZ1));
    g.beginPath(); g.moveTo(X(LX1), Z((LZ1 + LZ2) / 2)); g.lineTo(X(LX2), Z((LZ1 + LZ2) / 2)); g.stroke();
    g.beginPath(); g.arc(X(CX), Z((LZ1 + LZ2) / 2), S(1.8), 0, TAU); g.stroke();
    g.beginPath(); g.arc(X(CX), Z((LZ1 + LZ2) / 2), S(0.6), 0, TAU); g.stroke();
    for (const h of HOOPS) {
      const base = h.dir > 0 ? LZ1 : LZ2, rz = h.rim.z, s = h.dir;
      const ftZ = base + s * 5.8;
      g.strokeRect(X(CX - 2.45), Z(Math.min(base, ftZ)), S(4.9), S(5.8));
      // 罚球圈（半实半虚）
      g.beginPath(); g.arc(X(CX), Z(ftZ), S(1.8), s > 0 ? 0 : Math.PI, s > 0 ? Math.PI : TAU); g.stroke();
      g.setLineDash([S(0.35), S(0.3)]);
      g.beginPath(); g.arc(X(CX), Z(ftZ), S(1.8), s > 0 ? Math.PI : 0, s > 0 ? TAU : Math.PI); g.stroke();
      g.setLineDash([]);
      // 三分线：半径 6m 圆弧 + 两侧直线
      const R3 = 6.0, xo = 5.9, dz = Math.sqrt(R3 * R3 - xo * xo);
      g.beginPath(); g.moveTo(X(CX - xo), Z(base)); g.lineTo(X(CX - xo), Z(rz + s * dz));
      const a0 = Math.atan2(s * dz, -xo), a1 = Math.atan2(s * dz, xo);
      g.arc(X(CX), Z(rz), S(R3), a0, a1, s > 0); g.lineTo(X(CX + xo), Z(base)); g.stroke();
      // 合理冲撞区
      g.beginPath(); g.arc(X(CX), Z(rz), S(1.25), s > 0 ? 0 : Math.PI, s > 0 ? Math.PI : TAU); g.stroke();
      // 站位标记
      for (const zz of [1.75, 2.85, 3.95]) for (const sx of [-1, 1]) { g.beginPath(); g.moveTo(X(CX + sx * 2.45), Z(base + s * zz)); g.lineTo(X(CX + sx * 2.65), Z(base + s * zz)); g.stroke(); }
    }
    // 中线两侧的船名字样
    g.save(); g.translate(X(CX), Z((LZ1 + LZ2) / 2)); g.fillStyle = 'rgba(255,255,255,0.85)';
    g.font = `bold ${S(0.36)}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('海 风 号', 0, -S(2.6)); g.rotate(Math.PI); g.fillText('海 风 号', 0, -S(2.6)); g.restore();
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.repeat.set(1 / (FX2 - FX1), 1 / (FZ2 - FZ1));
  return t;
}
function buildCourtFloor() {
  const rb = pbr('rubbercourt', { tile: 0.7 });
  const tex = courtTexture();
  const m = new THREE.MeshStandardMaterial({ map: tex, normalMap: rb.normalMap || null, roughnessMap: rb.roughnessMap || null, roughness: 0.92, normalScale: new THREE.Vector2(0.7, 0.7), polygonOffset: true, polygonOffsetFactor: -2 });
  // planeGeo 的 v 从北往南增加，canvas 的 y 从南往北——翻转 V
  m.map.repeat.set(1 / (FX2 - FX1), -1 / (FZ2 - FZ1)); m.map.offset.set(0, 1);
  const g = planeGeo(FX2 - FX1, FZ2 - FZ1); g.rotateX(-Math.PI / 2);
  const floor = addMesh(g, m, (FX1 + FX2) / 2, Y + 0.012, (FZ1 + FZ2) / 2, { cast: false });
  // 场地外圈的铝制压条
  for (const [x, z, w, d] of [[(FX1 + FX2) / 2, FZ1, FX2 - FX1 + 0.1, 0.06], [(FX1 + FX2) / 2, FZ2, FX2 - FX1 + 0.1, 0.06], [FX1, (FZ1 + FZ2) / 2, 0.06, FZ2 - FZ1], [FX2, (FZ1 + FZ2) / 2, 0.06, FZ2 - FZ1]]) addBox(w, 0.03, d, M.alu, x, Y, z, { cast: false });
  return floor;
}

// ---------- 勾花网围栏 ----------
function chainTex() {
  const t = canvasTex(64, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.strokeStyle = 'rgba(40,56,48,1)'; g.lineWidth = 5; g.lineCap = 'round';
    g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w / 2, 0); g.lineTo(w, h / 2); g.lineTo(w / 2, h); g.closePath(); g.stroke();
    g.strokeStyle = 'rgba(120,140,128,0.9)'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(1, h / 2 - 1); g.lineTo(w / 2, 1); g.lineTo(w - 1, h / 2 - 1); g.stroke();
  });
  t.repeat.set(1 / 0.07, 1 / 0.07);
  return t;
}
function buildFence() {
  const tex = chainTex();
  const fm = new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.04, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.4, depthWrite: false });
  const posts = [], rails = [];
  const segs = [];
  const sx = (x1, x2, z) => segs.push({ a: new V3(x1, 0, z), b: new V3(x2, 0, z) });
  const sz = (z1, z2, x) => segs.push({ a: new V3(x, 0, z1), b: new V3(x, 0, z2) });
  sx(FX1, GATE_S[0], FZ1); sx(GATE_S[1], FX2, FZ1); sx(FX1, FX2, FZ2);
  sz(FZ1, GATES_W[0][0], FX1); sz(GATES_W[0][1], GATES_W[1][0], FX1); sz(GATES_W[1][1], FZ2, FX1); sz(FZ1, FZ2, FX2);
  const yb = Y + 0.05, yt = Y + FH;
  for (const s of segs) {
    const L = s.a.distanceTo(s.b); if (L < 0.05) continue;
    const g = planeGeo(L, FH - 0.05);
    const m = addMesh(g, fm, (s.a.x + s.b.x) / 2, (yb + yt) / 2, (s.a.z + s.b.z) / 2, { cast: false, receive: false });
    if (Math.abs(s.a.x - s.b.x) < 0.01) m.rotation.y = Math.PI / 2;
    m.renderOrder = 1;
    const n = Math.max(1, Math.round(L / 2.4));
    for (let i = 0; i <= n; i++) { const p = s.a.clone().lerp(s.b, i / n); posts.push(beamMatrix(new V3(p.x, Y, p.z), new V3(p.x, yt + 0.04, p.z), 0.045)); }
    for (const yy of [yb + 0.02, Y + 2.2, yt]) rails.push(beamMatrix(new V3(s.a.x, yy, s.a.z), new V3(s.b.x, yy, s.b.z), 0.024));
    addCollider(Math.min(s.a.x, s.b.x) - 0.05, Math.max(s.a.x, s.b.x) + 0.05, Y, yt, Math.min(s.a.z, s.b.z) - 0.05, Math.max(s.a.z, s.b.z) + 0.05);
  }
  // 门洞上方的横梁 + 网
  const gateTops = [];
  for (const [z1, z2] of GATES_W) gateTops.push([new V3(FX1, 0, z1), new V3(FX1, 0, z2)]);
  gateTops.push([new V3(GATE_S[0], 0, FZ1), new V3(GATE_S[1], 0, FZ1)]);
  for (const [a, b] of gateTops) {
    const L = a.distanceTo(b);
    const m = addMesh(planeGeo(L, FH - 2.3), fm, (a.x + b.x) / 2, Y + 2.3 + (FH - 2.3) / 2, (a.z + b.z) / 2, { cast: false, receive: false });
    if (Math.abs(a.x - b.x) < 0.01) m.rotation.y = Math.PI / 2;
    for (const yy of [Y + 2.3, yt]) rails.push(beamMatrix(new V3(a.x, yy, a.z), new V3(b.x, yy, b.z), 0.03));
    for (const p of [a, b]) posts.push(beamMatrix(new V3(p.x, Y, p.z), new V3(p.x, yt + 0.04, p.z), 0.06));
  }
  beams(posts, CYL(), M.fencePost, HIGH);
  beams(rails, CYL(), M.fencePost, false);
  // 柱帽
  const caps = posts.map((m) => { const p = new V3().setFromMatrixPosition(m); const s = new V3(); m.decompose(new V3(), new THREE.Quaternion(), s); return new THREE.Matrix4().compose(new V3(p.x, p.y + s.y / 2 + 0.02, p.z), new THREE.Quaternion(), new V3(s.x * 1.25, 0.05, s.x * 1.25)); });
  beams(caps, gk('sph', () => new THREE.SphereGeometry(1, 10, 6, 0, TAU, 0, Math.PI / 2)), M.fencePost, false);
  // 门牌
  const sign = textTex('海风篮球场\nSEA BREEZE COURT', { w: 512, h: 200, size: 58, bg: '#1f3463', color: '#ffffff' });
  const sm = signPlane2(sign, 1.5, 0.58, FX1 - 0.04, Y + 2.65, (GATES_W[0][0] + GATES_W[0][1]) / 2, -Math.PI / 2);
  signPlane2(sign, 1.5, 0.58, (GATE_S[0] + GATE_S[1]) / 2, Y + 2.65, FZ1 - 0.04, Math.PI);
  return sm;
}
function signPlane2(tex, w, h, x, y, z, rotY) {
  // 同一张贴图的牌子共用一个材质（合并后一次画完）
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), gk('sign:' + tex.uuid, () => new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 })));
  m.position.set(x, y, z); m.rotation.y = rotY; scene.add(m); return m;
}

// ---------- 篮架 ----------
function backboardTex() {
  return canvasTex(512, 300, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const s = w / 1.8;
    g.strokeStyle = 'rgba(255,255,255,0.96)'; g.lineWidth = s * 0.05;
    g.strokeRect(s * 0.025, s * 0.025, w - s * 0.05, h - s * 0.05);
    // 投篮框 0.59 x 0.45，下沿与篮圈同高（板下沿往上 0.15m）
    const bw = 0.59 * s, bh = 0.45 * s;
    g.strokeRect(w / 2 - bw / 2 + s * 0.025, h - (0.15 + 0.45) * s + s * 0.025, bw - s * 0.05, bh - s * 0.05);
    g.fillStyle = 'rgba(255,255,255,0.8)'; g.font = `bold ${s * 0.07}px ${FONT}`; g.textAlign = 'center';
    g.fillText('海风号 · SEA BREEZE', w / 2, s * 0.14);
  });
}
function netTex() {
  const t = canvasTex(256, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,1)'; g.lineWidth = 3.2; g.lineCap = 'round';
    const n = 12, rows = 4;
    for (let i = 0; i <= n * 2; i++) {
      const x = i / (n * 2) * w * 2 - w * 0.5;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x + w / n * rows / 2, h); g.stroke();
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x - w / n * rows / 2, h); g.stroke();
    }
    g.lineWidth = 4; g.beginPath(); g.moveTo(0, 2); g.lineTo(w, 2); g.stroke();
  });
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
function buildHoop(h) {
  const d = h.dir, x = CX;
  const grp = new THREE.Group(); scene.add(grp);
  // 底座 + 立柱 + 软包
  addBox(0.7, 0.06, 0.7, M.dark, x, Y, h.poleZ);
  addMesh(new THREE.CylinderGeometry(0.1, 0.11, 3.5, 20), M.navy, x, Y + 1.75, h.poleZ);
  const pad = rbox(0.42, 1.9, 0.42, 0.06, x, Y + 0.02, h.poleZ, M.pad);
  const padLogo = new THREE.Mesh(gk('padLogoG', () => new THREE.PlaneGeometry(0.3, 1.2)), gk('padLogoM', () => new THREE.MeshStandardMaterial({ map: textTex('海风号', { w: 128, h: 512, size: 56, color: '#ffffff' }), transparent: true, roughness: 0.9 })));
  padLogo.position.set(x, Y + 1.05, h.poleZ + d * 0.215); padLogo.rotation.y = d > 0 ? 0 : Math.PI; scene.add(padLogo);
  addCollider(x - 0.24, x + 0.24, Y, Y + 3.5, h.poleZ - 0.24, h.poleZ + 0.24);
  obstBox(x - 0.36, x + 0.36, h.poleZ - 0.36, h.poleZ + 0.36, Y + 3.5, false);   // 球另有软包立柱碰撞
  // 悬臂（上下两根方管 + 斜撑）
  const bz = h.boardZ - d * 0.04;
  const bl = [];
  bl.push(beamMatrix(new V3(x - 0.18, Y + 3.42, h.poleZ), new V3(x - 0.18, Y + 3.42, bz), 0.07));
  bl.push(beamMatrix(new V3(x + 0.18, Y + 3.42, h.poleZ), new V3(x + 0.18, Y + 3.42, bz), 0.07));
  bl.push(beamMatrix(new V3(x - 0.18, Y + 2.55, h.poleZ), new V3(x - 0.18, Y + 3.0, bz), 0.06));
  bl.push(beamMatrix(new V3(x + 0.18, Y + 2.55, h.poleZ), new V3(x + 0.18, Y + 3.0, bz), 0.06));
  bl.push(beamMatrix(new V3(x - 0.3, Y + 3.42, h.poleZ), new V3(x + 0.3, Y + 3.42, h.poleZ), 0.08));
  beams(bl, BOX1(), M.navy);
  // 篮板：钢化玻璃 + 铝框 + 白线 + 下沿软包
  const by = Y + 2.9 + 0.525;
  const glass = addBox(1.8, 1.05, 0.025, M.glass, x, Y + 2.9, h.boardZ, { cast: false, receive: false });
  glass.renderOrder = 2;
  const paint = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.05), gk('bbm', () => new THREE.MeshStandardMaterial({ map: backboardTex(), transparent: true, roughness: 0.4, side: THREE.DoubleSide, depthWrite: false })));
  paint.position.set(x, by, h.boardZ + d * 0.014); scene.add(paint); paint.renderOrder = 3;
  const fr = [];
  fr.push(beamMatrix(new V3(x - 0.92, Y + 2.88, h.boardZ), new V3(x + 0.92, Y + 2.88, h.boardZ), 0.04, 0.045));
  fr.push(beamMatrix(new V3(x - 0.92, Y + 3.97, h.boardZ), new V3(x + 0.92, Y + 3.97, h.boardZ), 0.04, 0.045));
  fr.push(beamMatrix(new V3(x - 0.92, Y + 2.88, h.boardZ), new V3(x - 0.92, Y + 3.97, h.boardZ), 0.04, 0.045));
  fr.push(beamMatrix(new V3(x + 0.92, Y + 2.88, h.boardZ), new V3(x + 0.92, Y + 3.97, h.boardZ), 0.04, 0.045));
  beams(fr, BOX1(), M.alu);
  rbox(1.86, 0.08, 0.08, 0.03, x, Y + 2.82, h.boardZ, M.padRed);
  // 篮圈 + 连接板 + 挂网钩
  const rim = addMesh(new THREE.TorusGeometry(RIM_R, 0.009, 8, 48), M.rim, h.rim.x, RIM_Y, h.rim.z);
  rim.rotation.x = Math.PI / 2;
  addBox(0.16, 0.12, 0.17, M.rim, x, RIM_Y - 0.1, h.boardZ + d * 0.09);
  const hooks = [];
  for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; hooks.push(new THREE.Matrix4().compose(new V3(h.rim.x + Math.cos(a) * RIM_R, RIM_Y - 0.012, h.rim.z + Math.sin(a) * RIM_R), new THREE.Quaternion(), new V3(0.006, 0.03, 0.006))); }
  beams(hooks, CYL(), M.rim, false);
  return grp;
}
/** 两个篮筐的球网（顶点动画）：合成一个网格（世界坐标），各自改自己那一段顶点 —— 一次绘制、一次投影 */
function buildNets() {
  const ng = new THREE.CylinderGeometry(RIM_R - 0.004, 0.13, 0.43, 16, 6, true);
  ng.translate(0, -0.215, 0);
  const base = Float32Array.from(ng.attributes.position.array), cnt = ng.attributes.position.count;
  const geos = HOOPS.map((h) => ng.clone().translate(h.rim.x, RIM_Y, h.rim.z));
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(cnt * 3 * HOOPS.length), nor = new Float32Array(cnt * 3 * HOOPS.length), uv = new Float32Array(cnt * 2 * HOOPS.length), idx = [];
  geos.forEach((gg, k) => {
    pos.set(gg.attributes.position.array, k * cnt * 3); nor.set(gg.attributes.normal.array, k * cnt * 3); uv.set(gg.attributes.uv.array, k * cnt * 2);
    for (const i of gg.index.array) idx.push(i + k * cnt);
    gg.dispose();
  });
  ng.dispose();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
  g.computeBoundingSphere(); g.boundingSphere.radius += 0.3;      // 球网摆动的余量
  const nm = new THREE.MeshStandardMaterial({ map: netTex(), alphaTest: 0.35, transparent: false, side: THREE.DoubleSide, roughness: 0.9 });
  const net = new THREE.Mesh(g, nm); scene.add(dyn(net));
  net.castShadow = HIGH;
  HOOPS.forEach((h, k) => { h.net = { mesh: net, off: k * cnt, cnt, base, amp: 0, t: 9, ballY: 99, bulge: 0, swirl: 0, ph: Math.random() * 6 }; });
}
function updateNet(h, dt, t) {
  const n = h.net; n.t += dt;
  n.bulge = lerp(n.bulge, 0, damp(6, dt));
  const pos = n.mesh.geometry.attributes.position; const b = n.base, off = n.off, rx = h.rim.x, rz = h.rim.z;
  const flick = n.amp * Math.exp(-n.t * 3.2);
  if (flick < 0.002 && n.bulge < 0.002 && !HIGH && n.idleDone) return;
  n.idleDone = flick < 0.002 && n.bulge < 0.002;
  for (let i = 0; i < n.cnt; i++) {
    const bx = b[i * 3], by = b[i * 3 + 1], bz = b[i * 3 + 2];
    const k = -by / 0.43;                                        // 0 顶 → 1 底
    const yWorld = RIM_Y + by;
    const bulge = n.bulge * Math.exp(-Math.pow((yWorld - n.ballY) / 0.11, 2));
    const sc = 1 + bulge * 0.35 * k;
    const sw = Math.sin(n.t * 11) * flick * 0.25 * k;            // 入网后的旋转抖动
    const c = Math.cos(sw), s = Math.sin(sw);
    let x = (bx * c - bz * s) * sc, z = (bx * s + bz * c) * sc;
    const wind = Math.sin(t * 1.6 + n.ph + by * 3) * 0.006 * k;
    x += wind; z += wind * 0.6;
    const yy = by * (1 + flick * 0.35 * Math.sin(n.t * 9 + k * 2)) - flick * 0.05 * k;
    pos.setXYZ(off + i, x + rx, yy + RIM_Y, z + rz);
  }
  pos.needsUpdate = true;
}

// ---------- 篮球 ----------
function ballTextures() {
  const W = HIGH ? 512 : 256, H = W / 2;
  let bump = null;
  const map = canvasTex(W, H, (g) => {
    const img = g.createImageData(W, H); const d = img.data;
    const bc = document.createElement('canvas'); bc.width = W; bc.height = H; const bg = bc.getContext('2d'); const bimg = bg.createImageData(W, H); const bd = bimg.data;
    const w = 0.022;
    for (let j = 0; j < H; j++) {
      const th = (j + 0.5) / H * Math.PI, st = Math.sin(th), ct = Math.cos(th);
      for (let i = 0; i < W; i++) {
        const ph = (i + 0.5) / W * TAU;
        const dx = -Math.cos(ph) * st, dy = ct, dz = Math.sin(ph) * st;
        const seam = Math.min(Math.abs(dy), Math.abs(dx), Math.abs(Math.abs(dz) - 0.72) * 1.1);
        const k = (j * W + i) * 4;
        const peb = Math.random();
        const e = smoothstep(w * 0.6, w, seam);
        const r = lerp(38, 212 + peb * 18 - 9, e), gg = lerp(22, 98 + peb * 10 - 5, e), bb = lerp(14, 38 + peb * 6, e);
        d[k] = r; d[k + 1] = gg; d[k + 2] = bb; d[k + 3] = 255;
        const bv = e * (150 + peb * 105); bd[k] = bd[k + 1] = bd[k + 2] = bv; bd[k + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0); bg.putImageData(bimg, 0, 0);
    bump = new THREE.CanvasTexture(bc); bump.colorSpace = THREE.NoColorSpace;
  });
  return { map, bump };
}
function ballMaterial() {
  return gk('ballm', () => { const t = ballTextures(); return new THREE.MeshStandardMaterial({ map: t.map, bumpMap: t.bump, bumpScale: 1.2, roughness: 0.72 }); });
}
function newBall() {
  const m = new THREE.Mesh(gk('ballg', () => new THREE.SphereGeometry(BR, HIGH ? 24 : 18, HIGH ? 16 : 12)), ballMaterial());
  m.castShadow = true; scene.add(m); return dyn(m);
}

/** 篮球物理（重力 / 地面 / 围栏 / 篮板 / 篮圈 / 球网） */
class BallSim {
  constructor(mesh) { this.mesh = mesh; this.p = new V3(); this.v = new V3(); this.spin = new V3(); this.active = false; this.scored = false; this.age = 0; this.ground = 0; this.rimHits = 0; this.boardHits = 0; this.onScore = null; this.lastSfx = 0; }
  launch(p, v, spin) { this.p.copy(p); this.v.copy(v); this.spin.copy(spin || new V3()); this.active = true; this.scored = false; this.age = 0; this.ground = 0; this.rimHits = 0; this.boardHits = 0; this.prevY = p.y; }
  step(dt) {
    if (!this.active) return;
    this.age += dt; this.lastSfx -= dt;
    const n = 8, h = dt / n, p = this.p, v = this.v;
    for (let i = 0; i < n; i++) {
      v.y -= 9.8 * h;
      p.addScaledVector(v, h);
      for (const hp of HOOPS) {
        // 篮板（朝场内一面）
        const front = hp.boardZ + hp.dir * 0.013;
        const rel = (p.z - front) * hp.dir;
        if (rel < BR && rel > -0.15 && Math.abs(p.x - CX) < 0.9 + BR * 0.3 && p.y > Y + 2.9 - BR * 0.4 && p.y < Y + 3.95 + BR * 0.4 && v.z * hp.dir < 0) {
          p.z = front + hp.dir * BR; v.z = -v.z * 0.6; v.x *= 0.85; v.y *= 0.92; this.boardHits++;
          this.spin.multiplyScalar(-0.5);
          if (this.lastSfx < 0) { sfx('board'); this.lastSfx = 0.08; }
          hp.shake = 1;
        }
        // 篮圈（圆环 vs 球）
        const dx = p.x - hp.rim.x, dy = p.y - hp.rim.y, dz = p.z - hp.rim.z;
        const hd = Math.hypot(dx, dz);
        if (hd < RIM_R + BR + 0.05 && Math.abs(dy) < BR + 0.05) {
          const qx = hp.rim.x + (hd > 1e-5 ? dx / hd : 1) * RIM_R, qz = hp.rim.z + (hd > 1e-5 ? dz / hd : 0) * RIM_R;
          const nx = p.x - qx, ny = dy, nz = p.z - qz; const dist = Math.hypot(nx, ny, nz);
          const lim = BR + 0.009;
          if (dist < lim && dist > 1e-5) {
            const ux = nx / dist, uy = ny / dist, uz = nz / dist;
            p.x = qx + ux * lim; p.y = hp.rim.y + uy * lim; p.z = qz + uz * lim;
            const vn = v.x * ux + v.y * uy + v.z * uz;
            if (vn < 0) {
              v.x -= 1.5 * vn * ux; v.y -= 1.5 * vn * uy; v.z -= 1.5 * vn * uz; v.multiplyScalar(0.9);
              this.rimHits++;
              if (this.lastSfx < 0 && -vn > 0.5) { sfx('rim'); this.lastSfx = 0.1; }
              hp.shake = Math.max(hp.shake || 0, 0.6);
            }
          }
        }
        // 进球判定：球心自上而下穿过篮圈平面
        if (!this.scored && this.prevY >= hp.rim.y && p.y < hp.rim.y && v.y < 0 && hd < RIM_R - 0.03) {
          this.scored = true; this.hoop = hp;
          hp.net.amp = 1; hp.net.t = 0;
          if (this.onScore) this.onScore(hp, this);
        }
        // 球网：减速并推向中心
        if (p.y < hp.rim.y && p.y > hp.rim.y - 0.48 && hd < RIM_R + 0.02) {
          const kk = 1 - 3.2 * h; v.x *= kk; v.z *= kk; v.y *= 1 - 1.2 * h;
          p.x = lerp(p.x, hp.rim.x, 3 * h); p.z = lerp(p.z, hp.rim.z, 3 * h);
          hp.net.bulge = 1; hp.net.ballY = p.y;
        }
      }
      this.prevY = p.y;
      // 地面
      if (p.y < FLOOR + BR) {
        p.y = FLOOR + BR;
        if (v.y < -0.6) { if (this.lastSfx < 0) { sfx('bounce'); this.lastSfx = 0.06; } this.ground++; }
        v.y = Math.abs(v.y) < 0.5 ? 0 : -v.y * 0.74;
        v.x *= 0.9; v.z *= 0.9;
        this.spin.set(v.z / BR, 0, -v.x / BR);
      }
      if (p.y <= FLOOR + BR + 0.001 && v.y === 0) { const kk = 1 - 0.7 * h; v.x *= kk; v.z *= kk; this.spin.set(v.z / BR, 0, -v.x / BR); }
      // 围栏
      if (p.x < FX1 + BR) { p.x = FX1 + BR; v.x = Math.abs(v.x) * 0.3; }
      if (p.x > FX2 - BR) { p.x = FX2 - BR; v.x = -Math.abs(v.x) * 0.3; }
      if (p.z < FZ1 + BR) { p.z = FZ1 + BR; v.z = Math.abs(v.z) * 0.3; }
      if (p.z > FZ2 - BR) { p.z = FZ2 - BR; v.z = -Math.abs(v.z) * 0.3; }
      // 球架、场内长凳、灯杆
      const nn = pushOut(p, BR, true);
      if (nn) { const vn = v.x * nn.x + v.z * nn.z; if (vn < 0) { v.x -= 1.45 * vn * nn.x; v.z -= 1.45 * vn * nn.z; v.multiplyScalar(0.85); } }
      // 立柱软包
      for (const hp of HOOPS) {
        const ddx = p.x - CX, ddz = p.z - hp.poleZ, dd = Math.hypot(ddx, ddz);
        if (p.y < Y + 2 && dd < 0.21 + BR) { const ux = ddx / dd, uz = ddz / dd; p.x = CX + ux * (0.21 + BR); p.z = hp.poleZ + uz * (0.21 + BR); const vn = v.x * ux + v.z * uz; if (vn < 0) { v.x -= 1.4 * vn * ux; v.z -= 1.4 * vn * uz; } }
      }
    }
    this.mesh.position.copy(p);
    const sp = this.spin.length();
    if (sp > 1e-3) this.mesh.rotateOnWorldAxis(_v.copy(this.spin).divideScalar(sp), sp * dt);
  }
  get settled() { return this.active && this.p.y < FLOOR + BR + 0.01 && Math.hypot(this.v.x, this.v.z) < 0.35 && Math.abs(this.v.y) < 0.1; }
}
/** 让球以 entry 度角（向下）落进篮圈的出手仰角：tanθ0 = tanθe + 2·Δh/D（弧线太平会砸前沿） */
function entryDeg(S, T, entry = 46) {
  const D = Math.max(0.5, Math.hypot(T.x - S.x, T.z - S.z)), hh = T.y - S.y;
  return clamp(Math.atan(Math.tan(entry * Math.PI / 180) + 2 * hh / D) * 180 / Math.PI, 45, 66);
}
/** 计算从 S 投到 T（篮圈平面）的初速度；仰角 deg */
function solveShot(S, T, deg = 52) {
  const dx = T.x - S.x, dz = T.z - S.z, D = Math.hypot(dx, dz), hh = T.y - S.y;
  let th = deg * Math.PI / 180;
  for (let k = 0; k < 10 && D * Math.tan(th) - hh <= 0.05; k++) th += 0.06;
  const c = Math.cos(th);
  const v = Math.sqrt(9.8 * D * D / (2 * c * c * Math.max(0.05, D * Math.tan(th) - hh)));
  return new V3(dx / D * v * c, v * Math.sin(th), dz / D * v * c);
}

// ---------- 记分牌 ----------
const score = { pts: 0, made: 0, shots: 0, streak: 0, best: 0 };
let boardTex = null;
function drawScoreboard(g, w, h) {
  g.fillStyle = '#07090c'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#2a3a4a'; g.lineWidth = 6; g.strokeRect(8, 8, w - 16, h - 16);
  g.fillStyle = '#9fb8d0'; g.font = `bold 30px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('海风号篮球场  ·  今日投篮', w / 2, 40);
  const cell = (label, val, x, col) => {
    g.fillStyle = '#7f93a6'; g.font = `bold 26px ${FONT}`; g.fillText(label, x, 92);
    g.shadowColor = col; g.shadowBlur = 18; g.fillStyle = col; g.font = `bold 96px "DS-Digital","Consolas",monospace`;
    g.fillText(String(val), x, 170); g.shadowBlur = 0;
  };
  cell('得分', String(score.pts).padStart(2, '0'), w * 0.2, '#ff4a3a');
  cell('命中', `${score.made}/${score.shots}`, w * 0.5, '#ffc23a');
  cell('连进', score.streak, w * 0.8, '#3aff8a');
  g.fillStyle = '#5c6c7c'; g.font = `24px ${FONT}`;
  g.fillText(`最佳连进 ${score.best}   ·   命中率 ${score.shots ? Math.round(score.made / score.shots * 100) : 0}%`, w / 2, 232);
}
function refreshScoreboard() { if (!boardTex) return; drawScoreboard(boardTex.image.getContext('2d'), boardTex.image.width, boardTex.image.height); boardTex.needsUpdate = true; }
function buildScoreboard() {
  boardTex = canvasTex(768, 256, drawScoreboard);
  const x = FX2 - 0.12, z = (FZ1 + FZ2) / 2, y0 = Y + 2.55;
  rbox(0.16, 1.25, 3.5, 0.04, x + 0.02, y0, z, M.dark);
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 1.1), new THREE.MeshBasicMaterial({ map: boardTex, toneMapped: false }));
  scr.position.set(x - 0.065, y0 + 0.625, z); scr.rotation.y = -Math.PI / 2; scene.add(scr);
  // 支架
  beams([beamMatrix(new V3(FX2, Y, z - 1.4), new V3(FX2, y0 + 1.3, z - 1.4), 0.06), beamMatrix(new V3(FX2, Y, z + 1.4), new V3(FX2, y0 + 1.3, z + 1.4), 0.06)], CYL(), M.fencePost);
}

// ---------- 球架、长凳、灯杆 ----------
const rackBalls = [];
function buildRack(p) {
  const L = 1.3, hw = 0.24;
  const tubes = [];
  for (const dz of [-L / 2, L / 2]) {
    for (const dx of [-hw, hw]) tubes.push(beamMatrix(new V3(p.x + dx, Y, p.z + dz), new V3(p.x + dx, Y + 0.95, p.z + dz), 0.018));
    tubes.push(beamMatrix(new V3(p.x - hw, Y + 0.95, p.z + dz), new V3(p.x + hw, Y + 0.95, p.z + dz), 0.018));
  }
  for (const yy of [0.28, 0.72]) for (const dx of [-0.1, 0.1]) tubes.push(beamMatrix(new V3(p.x + dx, Y + yy, p.z - L / 2), new V3(p.x + dx, Y + yy, p.z + L / 2), 0.014));
  beams(tubes, CYL(), M.steel);
  for (const dz of [-L / 2, L / 2]) for (const dx of [-hw, hw]) addMesh(gk('caster', () => new THREE.CylinderGeometry(0.03, 0.03, 0.025, 12)), M.black, p.x + dx, Y + 0.02, p.z + dz, { cast: false }).rotation.z = Math.PI / 2;
  for (const yy of [0.28, 0.72]) for (let i = 0; i < 4; i++) {
    // 球架上的球平时由一个 InstancedMesh 画（见 buildRackBalls）；拿起来时才显示这个单独的网格
    const b = newBall(); b.position.set(p.x, Y + yy + BR - 0.02, p.z - 0.45 + i * 0.3); b.rotation.set(rand(0, 6), rand(0, 6), rand(0, 6));
    b.visible = false;
    rackBalls.push({ mesh: b, home: b.position.clone(), taken: false, rack: p, idx: rackBalls.length });
  }
  addCollider(p.x - hw - 0.05, p.x + hw + 0.05, Y, Y + 1, p.z - L / 2 - 0.05, p.z + L / 2 + 0.05);
  // 球架和围栏之间只剩 0.1m：障碍盒一直延伸到围栏，球不会卡进缝里
  const rx1 = p.x - hw - 0.05;
  obstBox(rx1 - FX1 < 0.4 ? FX1 : rx1, p.x + hw + 0.05, p.z - L / 2 - 0.05, p.z + L / 2 + 0.05, Y + 1.0);
}
/** 球架上所有的球：一次绘制 */
let rackIM = null;
const _rbM = new THREE.Matrix4(), _rb0 = new THREE.Matrix4().makeScale(0, 0, 0);
function buildRackBalls() {
  rackIM = new THREE.InstancedMesh(gk('ballg', () => new THREE.SphereGeometry(BR, HIGH ? 24 : 18, HIGH ? 16 : 12)), ballMaterial(), rackBalls.length);
  for (const it of rackBalls) rackSlot(it, true, false);
  rackIM.castShadow = false; rackIM.receiveShadow = true;     // 小球的影子原来就被裁掉了（< 0.3m）
  rackIM.computeBoundingSphere();
  scene.add(dyn(rackIM));
}
/** 球架上第 it.idx 个位置：show=true 画在球架上（用网格当前的朝向），false 隐藏 */
function rackSlot(it, show, upd = true) {
  if (!rackIM) return;
  if (show) { it.mesh.updateMatrix(); _rbM.compose(it.home, it.mesh.quaternion, _s.set(1, 1, 1)); rackIM.setMatrixAt(it.idx, _rbM); }
  else rackIM.setMatrixAt(it.idx, _rb0);
  if (upd) rackIM.instanceMatrix.needsUpdate = true;
}
function buildBench(x, z, rotY, len = 2.2) {
  const g = new THREE.Group(); g.position.set(x, Y, z); g.rotation.y = rotY; scene.add(g);
  const slat = gk('slat' + len, () => new RoundedBoxGeometry(len, 0.035, 0.09, 2, 0.012));
  for (let i = 0; i < 4; i++) { const m = new THREE.Mesh(slat, M.teak); m.position.set(0, 0.44, -0.18 + i * 0.105); m.castShadow = true; m.receiveShadow = true; g.add(m); }
  for (let i = 0; i < 3; i++) { const m = new THREE.Mesh(slat, M.teak); m.position.set(0, 0.6 + i * 0.12, -0.27 - i * 0.025); m.rotation.x = -0.18; m.castShadow = true; g.add(m); }
  const legG = gk('benchLeg', () => { const s = new THREE.Shape(); s.moveTo(-0.24, 0); s.lineTo(-0.2, 0); s.lineTo(-0.02, 0.42); s.lineTo(0.2, 0); s.lineTo(0.24, 0); s.lineTo(0.02, 0.46); s.lineTo(-0.3, 0.98); s.lineTo(-0.34, 0.96); s.lineTo(-0.06, 0.46); s.closePath(); const e = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 1 }); e.translate(0, 0, -0.025); e.rotateY(Math.PI / 2); return e; });
  for (const dx of [-len / 2 + 0.15, len / 2 - 0.15]) { const m = new THREE.Mesh(legG, M.alu); m.position.set(dx, 0, 0); m.castShadow = true; g.add(m); }
  g.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(g); addCollider(b.min.x, b.max.x, Y, Y + 0.9, b.min.z, b.max.z);
  // 围栏里的长凳：NPC 和球都绕开（贴着围栏的一侧延伸到围栏，球不会滚进缝里卡住）
  if (b.max.x > FX1 && b.min.x < FX2) obstBox(b.min.x - FX1 < 0.4 ? FX1 : b.min.x, FX2 - b.max.x < 0.4 ? FX2 : b.max.x, b.min.z, b.max.z, Y + 0.9);
  return g;
}
const floodPanels = [];
function buildLightMast(x, z, aimX, aimZ) {
  const top = Y + 7.2;
  addMesh(gk('mast', () => new THREE.CylinderGeometry(0.07, 0.1, 7.2, 14)), M.fencePost, x, Y + 3.6, z);
  addMesh(gk('mastBase', () => new THREE.CylinderGeometry(0.18, 0.2, 0.08, 16)), M.fencePost, x, Y + 0.04, z, { cast: false });
  addCollider(x - 0.12, x + 0.12, Y, top, z - 0.12, z + 0.12);
  obstCirc(x, z, 0.2, top);
  const yaw = Math.atan2(aimX - x, aimZ - z);
  const head = new THREE.Group(); head.position.set(x, top, z); head.rotation.y = yaw; scene.add(head);
  const arm = new THREE.Mesh(BOX1(), M.fencePost); arm.scale.set(0.9, 0.05, 0.05); head.add(arm);
  for (const sx of [-0.3, 0.3]) {
    const box = new THREE.Mesh(gk('flood', () => new RoundedBoxGeometry(0.42, 0.3, 0.1, 2, 0.02)), M.dark);
    box.position.set(sx, -0.05, 0.12); box.rotation.x = 0.75; head.add(box);
    const lens = new THREE.Mesh(gk('floodL', () => new THREE.PlaneGeometry(0.36, 0.24)), M.lamp);
    lens.position.set(0, 0, 0.051); box.add(lens);
    floodPanels.push(lens);
  }
  head.traverse((c) => { if (c.isMesh) c.castShadow = true; });
}

// ============================================================
//  NPC
// ============================================================
const npcs = [];
/** 眼睛、眉毛藏在头的轮廓里，影子看不出来：不投影（每个 NPC 少两次阴影绘制） */
const noEyeShadow = (a) => { a.root.traverse((c) => { if (c.isMesh && /^eye/i.test(c.name || '')) c.castShadow = false; }); return a; };
function seatNPC(a, seat, yaw) {
  const c = calibration();
  if (c && a.kind === 'skinned') {
    const off = rotXZ(c.sit.pelvis, yaw);
    a.root.position.set(seat.x - off.x, seat.y + 0.1 - c.sit.pelvis.y, seat.z - off.z);
  } else a.root.position.set(seat.x, seat.y - 0.43, seat.z);
  a.root.rotation.y = yaw;
}

// ---- 运球的 NPC（在北半场自己练投篮） ----
const baller = { a: null, ball: null, sim: null, state: 'dribble', t: 0, target: new V3(), ph: 0, wait: 0 };
function buildBaller() {
  const a = createAvatar({ shirt: 0xd23b3b, pants: 0x1c1c22, shoes: 0xf4f4f4, hairStyle: 'Buzzed', skin: 0xc68a5e, hair: 0x15100c });
  scene.add(dyn(noEyeShadow(a).root)); a.root.position.set(8, Y, 30); a.play('idle');
  baller.a = a; baller.ball = newBall(); baller.sim = new BallSim(baller.ball);
  baller.sim.onScore = () => { sfx('swish'); };
  baller.target.set(8, Y, 30);
  baller.mc = movingCollider(a.root, NPC_R, 1.8);   // 玩家撞不穿他
  npcs.push(a);
}
/** 运球：返回球的位置（相对角色根节点 + 弹跳相位） */
function dribblePos(root, yaw, ph, speed, out) {
  const fwd = 0.38 + Math.min(speed, 5) * 0.06;
  const lx = -0.26, lz = fwd;                       // 角色右手前方（角色朝 +z，右手在 -x）
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const top = root.y + 0.92, bottom = FLOOR + BR;
  const k = Math.abs(Math.cos(ph * Math.PI));       // 1 = 手上，0 = 地面
  out.set(root.x + lx * c + lz * s, bottom + (top - bottom) * k, root.z - lx * s + lz * c);
  return k;
}
function updateBaller(dt, t) {
  const B = baller, a = B.a; if (!a) return;
  const busyHoop = hoopS.active && hoopS.hoop && hoopS.hoop.id === 1;
  B.t += dt;
  const r = a.root.position;
  if (B.state === 'dribble' || B.state === 'move') {
    const to = B.target, dx = to.x - r.x, dz = to.z - r.z, d = Math.hypot(dx, dz);
    let sp = 0;
    if (d > 0.15) {
      const want = d > 3 ? 3.4 : 1.6;
      const ox = r.x, oz = r.z;
      r.x += dx / d * want * dt; r.z += dz / d * want * dt;
      npcSolve(r);                                   // 绕开球架 / 长凳 / 立柱 / 玩家，不出围栏
      const moved = Math.hypot(r.x - ox, r.z - oz);
      sp = dt > 0 ? Math.min(want, moved / dt) : 0;
      // 被挡住走不动（比如玩家站在目标点上）→ 换个地方
      B.stuck = moved < want * dt * 0.35 ? (B.stuck || 0) + dt : Math.max(0, (B.stuck || 0) - dt);
      if (B.stuck > 0.8) { B.stuck = 0; ballerTarget(); }
      if (moved > 1e-4) a.root.rotation.y = angleLerp(a.root.rotation.y, Math.atan2(r.x - ox, r.z - oz), damp(8, dt));
      a.play(sp > 2.5 ? 'run' : sp > 0.3 ? 'walk' : 'idle');
    } else {
      a.play('idle');
      B.wait -= dt;
      if (B.wait <= 0) {
        if (!busyHoop && Math.random() < 0.6) { B.state = 'aim'; B.t = 0; }
        else { ballerTarget(); B.wait = rand(1, 2.5); }
      }
    }
    B.ph += dt * (2.1 + sp * 0.25);
    const k = dribblePos(r, a.root.rotation.y, B.ph, sp, B.ball.position);
    keepFenceSide(r, B.ball.position); pushOut(B.ball.position, BR, true);
    B.ball.rotation.x += dt * 5;
    if (k < 0.05 && !B.hitFloor) { B.hitFloor = true; if (camera.position.distanceTo(B.ball.position) < 14) sfx('bounce'); }
    if (k > 0.5) B.hitFloor = false;
    a.update(dt, { speed: sp });
    dribbleArm(a, k, 1);
  } else if (B.state === 'aim') {
    const h = HOOPS[1];
    const yaw = Math.atan2(h.rim.x - r.x, h.rim.z - r.z);
    a.root.rotation.y = angleLerp(a.root.rotation.y, yaw, damp(8, dt));
    a.play('idle'); a.update(dt, { speed: 0 });
    const w = smoothstep(0, 0.5, B.t);
    shootArms(a, w, 0);
    handsBall(a, B.ball.position, 0.12);
    if (B.t > 0.7) {
      B.state = 'jump'; B.t = 0; a.once('jump', { speed: 1.3 });
    }
  } else if (B.state === 'jump') {
    a.update(dt, { speed: 0 });
    const hop = Math.max(0, Math.sin(clamp((B.t - 0.15) / 0.55, 0, 1) * Math.PI)) * 0.32;
    r.y = Y + hop;
    const w2 = smoothstep(0.1, 0.4, B.t);
    shootArms(a, 1, w2);
    if (B.t < 0.42) handsBall(a, B.ball.position, 0.12);
    else if (!B.sim.active) {
      const h = HOOPS[1];
      const fwd = new V3(h.rim.x - r.x, 0, h.rim.z - r.z).normalize();
      const make = Math.random() < 0.55;
      const T = h.rim.clone().addScaledVector(fwd, make ? rand(-0.05, 0.05) : pick([-1, 1]) * rand(0.15, 0.4)).add(new V3(rand(-0.04, 0.04) * (make ? 1 : 3), 0, 0));
      B.sim.launch(B.ball.position.clone(), solveShot(B.ball.position, T, entryDeg(B.ball.position, T, 46)), new V3(-fwd.z, 0, fwd.x).multiplyScalar(-10));
      sfx('pop');
    }
    if (B.t > 0.8) { r.y = Y; B.state = 'watch'; B.t = 0; }
  } else if (B.state === 'watch') {
    a.update(dt, { speed: 0 }); shootArms(a, 1 - smoothstep(0, 0.4, B.t), 1);
    if (B.sim.scored && B.t > 0.6 && !B.cheered) { B.cheered = true; a.play('yes'); }
    if (B.t > 1.6 || B.sim.settled) { B.state = 'fetch'; B.t = 0; B.cheered = false; a.play('run'); }
  } else if (B.state === 'fetch') {
    const bp = B.sim.p, dx = bp.x - r.x, dz = bp.z - r.z, d = Math.hypot(dx, dz);
    // 球滚到够不着的地方（被玩家挡着 / 贴着障碍物）时，等一会儿就放宽“够到”的距离
    const reach = 0.55 + clamp(B.t - 3, 0, 5) * 0.3;
    if (d > reach && B.t < 9) {
      const ox = r.x, oz = r.z, want = 3.6;
      r.x += dx / d * want * dt; r.z += dz / d * want * dt;
      npcSolve(r);
      const moved = Math.hypot(r.x - ox, r.z - oz), sp = dt > 0 ? Math.min(want, moved / dt) : 0;
      if (moved > 1e-4) a.root.rotation.y = angleLerp(a.root.rotation.y, Math.atan2(r.x - ox, r.z - oz), damp(10, dt));
      a.play(sp > 2.5 ? 'run' : sp > 0.3 ? 'walk' : 'idle'); a.update(dt, { speed: sp });
    } else if (B.sim.settled || B.t > 5 || (bp.y < FLOOR + 0.6 && Math.hypot(B.sim.v.x, B.sim.v.z) < 1.2)) {
      B.sim.active = false; B.state = 'pickup'; B.t = 0; a.play('idle'); a.once('pickUp', { speed: 1.4 });
      B.from = B.ball.position.clone();
    } else { a.play('idle'); a.update(dt, { speed: 0 }); }
  } else if (B.state === 'pickup') {
    a.update(dt, { speed: 0 });
    const k = smoothstep(0.2, 0.9, B.t);
    const hp = _bh; dribblePos(r, a.root.rotation.y, 0, 0, hp);
    keepFenceSide(r, hp);
    B.ball.position.lerpVectors(B.from, hp, k);
    if (B.t > 1.0) { B.state = 'dribble'; B.ph = 0; ballerTarget(); B.wait = rand(1.5, 3); }
  }
  if (B.sim.active) B.sim.step(dt);
  // 玩家占了北篮筐 → 让开
  if (busyHoop && (B.state === 'dribble' || B.state === 'move') && r.z < 31 && B.target.z < 31.5) ballerTarget(true);
}
const _bh = new V3();
/** 运球 NPC 的下一个目标点：北半场里、离玩家至少 1.5m（玩家在投北篮筐时去底角让开） */
function ballerTarget(aside) {
  const pp = player.pos;
  for (let i = 0; i < 6; i++) {
    if (aside) baller.target.set(rand(1, 3), Y, rand(32, 34));
    else baller.target.set(rand(2, 10), Y, rand(27, 33));
    if (Math.hypot(baller.target.x - pp.x, baller.target.z - pp.z) > 1.5) break;
  }
}

// ---- 程序化骨骼修正（在动画之上叠加） ----
const _e = new THREE.Euler(), _qq = new THREE.Quaternion();
function boneRot(a, name, x, y, z, w) {
  const b = a.bones && a.bones[name]; if (!b || w <= 0.001) return;
  _e.set(x * w, y * w, z * w); _qq.setFromEuler(_e); b.quaternion.multiply(_qq);
}
/** 运球的右臂：k=1 手在高处，0 = 球在地上 */
function dribbleArm(a, k, w) {
  if (a.kind !== 'skinned') return;
  boneRot(a, 'upperarm_r', 0, -0.25, -0.55 + k * 0.1, w);
  boneRot(a, 'lowerarm_r', 0, 0, -0.5 - k * 0.6, w);
  boneRot(a, 'hand_r', 0, 0, -0.3 * k, w);
}
/** 投篮手型：w1 = 举球到额前（准备），w2 = 伸直出手（随球动作） */
function shootArms(a, w1, w2) {
  if (a.kind !== 'skinned') return;
  const up = lerp(1.9, 2.7, w2), el = lerp(1.25, 0.25, w2);
  boneRot(a, 'upperarm_r', 0, -0.35, -up, w1);
  boneRot(a, 'upperarm_l', 0, 0.35, up, w1);
  boneRot(a, 'lowerarm_r', 0, 0, -el, w1);
  boneRot(a, 'lowerarm_l', 0, 0, el, w1);
  boneRot(a, 'hand_r', 0, 0, -0.5 * (1 - w2), w1);
  boneRot(a, 'hand_l', 0, 0, 0.5 * (1 - w2), w1);
}
const _hr = new V3(), _hl = new V3();
/** 把球放在两手之间（再往前 off 米） */
function handsBall(a, out, off = 0.1) {
  if (a.kind === 'skinned' && a.bones.hand_r && a.bones.hand_l) {
    a.root.updateMatrixWorld(true);
    a.bones.hand_r.getWorldPosition(_hr); a.bones.hand_l.getWorldPosition(_hl);
    out.addVectors(_hr, _hl).multiplyScalar(0.5);
    const yaw = a.root.rotation.y; out.x += Math.sin(yaw) * off; out.z += Math.cos(yaw) * off;
    out.y += 0.06;
  } else {
    const yaw = a.root.rotation.y; out.set(a.root.position.x + Math.sin(yaw) * 0.3, a.root.position.y + 2.0, a.root.position.z + Math.cos(yaw) * 0.3);
  }
  return out;
}

// ============================================================
//  玩家：拿球 / 运球 / 投篮模式
// ============================================================
const hold = { ball: null, has: false, ph: 0, rackItem: null, hitFloor: false, w: 0 };
const inCourt = (p, m = 0) => p.x > FX1 - m && p.x < FX2 + m && p.z > FZ1 - m && p.z < FZ2 + m && p.y > Y - 0.5 && p.y < Y + 3;

async function takeBall() {
  if (hold.has) return;
  const p = player.pos;
  const rack = RACKS.reduce((a, b) => (a.distanceTo(p) < b.distanceTo(p) ? a : b));
  const item = rackBalls.filter((r) => r.rack === rack && !r.taken).sort((a, b) => a.mesh.position.distanceTo(p) - b.mesh.position.distanceTo(p))[0]
    || rackBalls.find((r) => !r.taken);
  if (!item) { toast('球架空了'); return; }
  actions.busy();
  const front = new V3(rack.x + 0.62, Y, clamp(item.home.z, rack.z - 0.5, rack.z + 0.5));
  if (Math.hypot(p.x - front.x, p.z - front.z) > 0.3) await jogTo(front);
  await turnTo(-Math.PI / 2);
  const done = avatar.once('pickUp', { speed: 1.25 });
  const from = item.mesh.position.clone();
  await wait(0.45);
  sfx('bounce');
  item.taken = true; hold.rackItem = item; hold.ball = item.mesh;
  item.mesh.position.copy(item.home); item.mesh.visible = true; rackSlot(item, false);
  const t0 = { k: 0 };
  await tween(0.4, (k) => { t0.k = k; const hp = handsBall(avatar, new V3(), 0.12); item.mesh.position.lerpVectors(from, hp, easeInOut(k)); });
  await done;
  hold.has = true; hold.ph = 0; hold.w = 0;
  player.pos.copy(avatar.root.position);
  toast(IS_TOUCH ? '拿到球了！走到喜欢的位置点“投篮”' : '拿到球了！走到喜欢的位置按 E 投篮', 2.6);
  handoffToWalk();
}
function returnBall(silent) {
  if (!hold.has) return;
  hold.has = false;
  const it = hold.rackItem; hold.rackItem = null;
  if (!it) return;
  const from = it.mesh.position.clone(), to = it.home.clone();
  const mid = from.clone().lerp(to, 0.5); mid.y = Math.max(from.y, to.y) + 1.2;
  tween(0.8, (k) => {
    const a = from.clone().lerp(mid, k), b = mid.clone().lerp(to, k); it.mesh.position.lerpVectors(a, b, k);
    it.mesh.rotation.x += 0.2;
  }).then(() => { it.taken = false; it.mesh.position.copy(it.home); rackSlot(it, true); it.mesh.visible = false; sfx('bounce'); });
  if (!silent) toast('篮球放回球架了', 1.6);
}
async function jogTo(to, speed = 3.6) {
  const from = avatar.root.position.clone();
  const dist = Math.hypot(to.x - from.x, to.z - from.z);
  if (dist < 0.05) return;
  const yaw = Math.atan2(to.x - from.x, to.z - from.z);
  avatar.play(dist > 2 ? 'run' : 'walk');
  const sp = dist > 2 ? speed : 1.6;
  await tween(Math.max(0.3, dist / sp), (k) => {
    avatar.root.position.set(lerp(from.x, to.x, k), lerp(from.y, to.y, k), lerp(from.z, to.z, k));
    avatar.root.rotation.y = angleLerp(avatar.root.rotation.y, yaw, 0.25);
  });
  avatar.play('idle');
  player.pos.copy(avatar.root.position); player.yaw = avatar.root.rotation.y;
}
async function turnTo(yaw, dur = 0.3) {
  const y0 = avatar.root.rotation.y;
  await tween(dur, (k) => { avatar.root.rotation.y = angleLerp(y0, yaw, easeInOut(k)); });
  player.yaw = yaw;
}
/** 从当前镜头位置平滑交还给行走镜头（不跳） */
function handoffToWalk(h = 1.55) {
  const t = new V3(player.pos.x, player.pos.y + h, player.pos.z);
  const d = camera.position.clone().sub(t); const L = d.length();
  if (L > 0.5) {
    cam.dist = clamp(L, 1.8, 12); cam.cur = cam.dist;
    cam.yaw = Math.atan2(d.x, d.z); cam.pitch = clamp(Math.asin(clamp(d.y / L, -1, 1)), -0.4, 1.3);
  }
  actions.setCam(null); actions.busy(null, null);
  avatar.root.position.copy(player.pos); avatar.root.rotation.set(0, player.yaw, 0);
  setMode('walk');
}
function followPose(target, h, outPos, outLook, yaw = cam.yaw, pitch = cam.pitch, dist = cam.dist) {
  const cp = Math.cos(pitch);
  outLook.set(target.x, target.y + h, target.z);
  outPos.set(outLook.x + Math.sin(yaw) * cp * dist, outLook.y + Math.sin(pitch) * dist, outLook.z + Math.cos(yaw) * cp * dist);
}

// 行走时运球（在 walk 模式的动画之后叠加）
function updateHold(dt) {
  if (!hold.has || !hold.ball) return;
  const md = getMode();
  if (md === 'walk') {
    if (!inCourt(player.pos, 0.6)) { returnBall(); return; }
    const sp = Math.hypot(player.vel.x, player.vel.z);
    if (!player.onGround) {
      hold.w = lerp(hold.w, 0, damp(10, dt));
      handsBall(avatar, hold.ball.position, 0.15);
      return;
    }
    hold.ph += dt * (2.0 + sp * 0.28);
    const k = dribblePos(avatar.root.position, avatar.root.rotation.y, hold.ph, sp, _v2);
    keepFenceSide(avatar.root.position, _v2); pushOut(_v2, BR, true);   // 贴着围栏 / 球架运球时球不穿网
    hold.ball.position.lerp(_v2, hold.w < 0.99 ? damp(14, dt) : 1);
    hold.w = lerp(hold.w, 1, damp(6, dt));
    hold.ball.rotation.x += dt * (4 + sp * 3);
    dribbleArm(avatar, k, hold.w);
    if (k < 0.06 && !hold.hitFloor) { hold.hitFloor = true; sfx('bounce'); }
    if (k > 0.5) hold.hitFloor = false;
  }
}

// ---- 投篮模式 ----
const hoopS = { active: false, hoop: null, state: 'idle', t: 0, phase: 0, dist: 0, pts: 2, hw: 0.1, power: 0, sim: null, refs: null, armW: 0, armW2: 0, catchFrom: null, fwd: new V3(), right: new V3(), pos: new V3(), lookAt: new V3(), leaving: false, celebrate: 0 };
function hoopPower() { return 0.5 - 0.5 * Math.cos(hoopS.phase * 3.3); }
function enterHoop() {
  if (!hold.has) { takeBall(); return; }
  const p = player.pos;
  const h = HOOPS.reduce((a, b) => (Math.hypot(a.rim.x - p.x, a.rim.z - p.z) < Math.hypot(b.rim.x - p.x, b.rim.z - p.z) ? a : b));
  const d = Math.hypot(h.rim.x - p.x, h.rim.z - p.z);
  if (d < 2.2) { toast('离篮筐太近啦，往后退几步再投'); return; }
  if ((p.z - h.boardZ) * h.dir < 0.3) { toast('站到篮板前面来投'); return; }
  setMode('hoop', h);
}
function hoopHud() {
  const s = hoopS;
  showMini(`<div class="row"><span>得分 <b id="hS">${score.pts}</b></span><span>连进 <b id="hK">${score.streak}</b></span><span>${s.dist.toFixed(1)} 米 · <b style="font-size:16px">${s.pts} 分球</b></span></div>
    <div class="meter"><div class="zone" style="left:${(0.5 - s.hw) * 100}%;width:${s.hw * 200}%"></div><div class="needle" id="hN"></div></div>
    <div class="hint">按空格或点击鼠标出手 · 白色指针停在绿区就能进 · 离得越远绿区越窄 · E / Esc 离开</div>`);
  s.refs = { s: $('hS'), k: $('hK'), n: $('hN') };
}
registerMode('hoop', {
  joystick: false,
  touch: () => (hoopS.state === 'leave' ? [] : [
    { code: 'Space', label: '投篮', icon: '🏀', big: true },
    { code: 'KeyE', label: '离开', icon: '✕' },
  ]),
  enter(h) {
    const s = hoopS;
    s.active = true; s.hoop = h; s.state = 'gather'; s.t = 0; s.phase = 0; s.leaving = false;
    const p = player.pos;
    s.dist = Math.hypot(h.rim.x - p.x, h.rim.z - p.z);
    s.pts = s.dist > 6.0 ? 3 : 2;
    s.hw = clamp(0.15 / (0.6 * s.dist), 0.028, 0.12);
    s.yaw0 = avatar.root.rotation.y;
    s.yaw = Math.atan2(h.rim.x - p.x, h.rim.z - p.z);
    s.fwd.set(Math.sin(s.yaw), 0, Math.cos(s.yaw)); s.right.set(-s.fwd.z, 0, s.fwd.x);
    s.ballFrom = hold.ball.position.clone();
    s.pos.copy(camera.position); s.lookAt.copy(camLook);
    if (!s.sim) { s.sim = new BallSim(hold.ball); s.sim.onScore = onPlayerScore; }
    s.sim.mesh = hold.ball;
    setPrompt('', '');
    hoopHud();
    if (document.pointerLockElement) document.exitPointerLock();
    avatar.play('idle');
  },
  update(dt, t) { updateHoopMode(dt, t); },
  key(code, down) {
    if (!down) return;
    if (code === 'Space') hoopShoot();
    if (code === 'KeyE' || code === 'Escape') exitHoop();
  },
  click() { hoopShoot(); },
  exit() { hoopS.active = false; hideMini(); },
});
function hoopShoot(force) {
  const s = hoopS;
  if (getMode() !== 'hoop' || s.state !== 'ready') return false;
  s.power = typeof force === 'number' ? force : hoopPower();
  s.state = 'dip'; s.t = 0;
  avatar.once('jump', { speed: 1.35 });
  return true;
}
function exitHoop() {
  const s = hoopS;
  if (s.state === 'leave') return;
  if (s.state === 'flight' || s.state === 'return') { s.wantLeave = true; toast('等球回来…', 1); return; }
  s.state = 'leave'; s.t = 0; rebuildTouchButtons();
  cam.yaw = s.yaw + Math.PI; cam.pitch = 0.28; cam.dist = 4.6;
}
function onPlayerScore(hp, b) {
  const s = hoopS;
  score.pts += s.pts; score.made++; score.streak++; score.best = Math.max(score.best, score.streak);
  const clean = b.rimHits === 0 && b.boardHits === 0;
  sfx('swish'); setTimeout(() => sfx('cheer'), 160);
  splash(hp.rim.clone().add(new V3(0, -0.35, 0)), 36, 2.6, [0xff5a7a, 0xffd166, 0x39e6ff, 0x7cff6b], 0.7);
  const tag = s.pts === 3 ? '三分命中！+3' : clean ? '空心入网！+2' : b.boardHits ? '打板进球！+2' : '滚框而入！+2';
  toast(`${tag}${score.streak > 1 ? ` · 连进 ${score.streak}` : ''}`, 1.8);
  s.celebrate = 1;
  check('hoop');
  refreshScoreboard();
}
function updateHoopMode(dt, t) {
  const s = hoopS, h = s.hoop, p = player.pos, r = avatar.root.position;
  s.t += dt;
  const ball = hold.ball;
  let camK = 5;
  if (s.state === 'gather') {
    // 收球 + 转身对准篮筐
    const k = easeInOut(clamp(s.t / 0.45, 0, 1));
    avatar.root.rotation.y = angleLerp(s.yaw0, s.yaw, k);
    s.armW = k;
    avatar.update(dt, { speed: 0 });
    shootArms(avatar, s.armW, 0);
    const hp = handsBall(avatar, new V3(), 0.12);
    ball.position.lerpVectors(s.ballFrom, hp, k);
    camK = 3.5;
    if (s.t >= 0.5) { s.state = 'ready'; s.t = 0; s.phase = 0; player.yaw = s.yaw; }
  } else if (s.state === 'ready') {
    s.phase += dt;
    avatar.update(dt, { speed: 0 });
    s.armW = lerp(s.armW, 1, damp(10, dt)); s.armW2 = lerp(s.armW2, 0, damp(8, dt));
    shootArms(avatar, s.armW, s.armW2);
    handsBall(avatar, ball.position, 0.12);
    ball.rotation.y += dt * 0.6;
    if (s.refs && s.refs.n) s.refs.n.style.left = `${hoopPower() * 100}%`;
    if (s.wantLeave) { s.wantLeave = false; exitHoop(); }
  } else if (s.state === 'dip' || s.state === 'rise') {
    // Jump_Start：先下蹲再起跳；根节点做一个小跳
    avatar.update(dt, { speed: 0 });
    const tt = s.t;
    const hop = Math.max(0, Math.sin(clamp((tt - 0.16) / 0.62, 0, 1) * Math.PI)) * 0.34;
    r.y = p.y + hop;
    s.armW2 = smoothstep(0.12, 0.36, tt);
    shootArms(avatar, 1, s.armW2);
    if (tt < 0.36) handsBall(avatar, ball.position, 0.12);
    else if (s.state === 'dip') {
      s.state = 'rise';
      releaseShot();
    }
    if (tt > 0.8) { r.y = p.y; s.state = 'flight'; s.t = 0; avatar.once('land', { speed: 1.4 }); }
  } else if (s.state === 'flight') {
    avatar.update(dt, { speed: 0 });
    s.armW2 = lerp(s.armW2, 0.6, damp(3, dt));
    const follow = 1 - smoothstep(0.35, 0.9, s.t);
    shootArms(avatar, follow, s.armW2);
    if (s.celebrate > 0 && s.t > 0.5 && !s.cheered) { s.cheered = true; avatar.play(score.streak >= 3 ? 'dance' : 'yes'); }
    const b = s.sim;
    const done = b.settled || s.t > 3.2 || (b.ground >= 2 && s.t > 1.6);
    if (done) {
      if (!b.scored) { score.streak = 0; toast(pick(['差一点！', '打铁了……', '再来一次！', '方向对了，力度再调调']), 1.3); }
      refreshScoreboard();
      if (s.refs) { s.refs.s.textContent = score.pts; s.refs.k.textContent = score.streak; }
      s.state = 'return'; s.t = 0; b.active = false; s.celebrate = 0; s.cheered = false;
      avatar.play('idle');
      s.catchFrom = ball.position.clone();
      s.catchDur = clamp(s.catchFrom.distanceTo(p) / 7, 0.55, 1.1);
    }
  } else if (s.state === 'return') {
    // 球弹回到手上（一次击地传球）
    avatar.update(dt, { speed: 0 });
    const k = clamp(s.t / s.catchDur, 0, 1);
    s.armW = smoothstep(0.5, 1, k); s.armW2 = 0;
    shootArms(avatar, s.armW, 0);
    const to = handsBall(avatar, new V3(), 0.12);
    const from = s.catchFrom;
    const mid = from.clone().lerp(to, 0.55); mid.y = FLOOR + BR;
    if (k < 0.55) { const kk = k / 0.55; ball.position.lerpVectors(from, mid, kk); ball.position.y = lerp(from.y, mid.y, kk * kk) + Math.sin(kk * Math.PI) * 0.25; }
    else { const kk = (k - 0.55) / 0.45; ball.position.lerpVectors(mid, to, kk); ball.position.y += Math.sin(kk * Math.PI) * 0.35; if (!s.bounced) { s.bounced = true; sfx('bounce'); } }
    ball.rotation.x -= dt * 9;
    if (k >= 1) { s.state = 'ready'; s.t = 0; s.phase = 0; s.bounced = false; s.armW = 1; if (s.wantLeave) { s.wantLeave = false; exitHoop(); } }
  } else if (s.state === 'leave') {
    avatar.update(dt, { speed: 0 });
    s.armW = lerp(s.armW, 0, damp(7, dt));
    shootArms(avatar, s.armW, 0);
    const k = clamp(s.t / 0.6, 0, 1);
    const fp = new V3(), fl = new V3();
    followPose(p, 1.55, fp, fl);
    s.pos.lerp(fp, damp(6, dt) + k * 0.1); s.lookAt.lerp(fl, damp(6, dt) + k * 0.1);
    camera.position.copy(s.pos); camLook.copy(s.lookAt); camera.lookAt(camLook);
    // 球慢慢回到运球位置
    const hp = _bh; dribblePos(r, avatar.root.rotation.y, 0, 0, hp); keepFenceSide(r, hp);
    ball.position.lerp(hp, damp(8, dt));
    if (k >= 1) { hold.w = 0.5; hold.ph = 0; player.pos.y = r.y = p.y; handoffToWalk(); }
    return;
  }
  // 镜头：射手身后偏左肩，看向篮筐下方
  if (s.sim && s.sim.active) s.sim.step(dt);
  const cp = _v.copy(p).addScaledVector(s.fwd, -3.4).addScaledVector(s.right, -0.85); cp.y = p.y + 2.35;
  // 镜头留在围栏里（贴着围栏时抬高一点，往下看）
  const ox = Math.max(0, FX1 + 0.35 - cp.x, cp.x - (FX2 - 0.35)), oz = Math.max(0, FZ1 + 0.35 - cp.z, cp.z - (FZ2 - 0.35));
  cp.x = clamp(cp.x, FX1 + 0.35, FX2 - 0.35); cp.z = clamp(cp.z, FZ1 + 0.35, FZ2 - 0.35); cp.y += Math.min(1.2, (ox + oz) * 0.5);
  const look = _v2.copy(h.rim); look.y -= 0.55;
  if (s.state === 'flight' && s.sim.active) look.lerp(s.sim.p, 0.25);
  s.pos.lerp(cp, damp(camK, dt)); s.lookAt.lerp(look, damp(camK, dt));
  camera.position.copy(s.pos); camLook.copy(s.lookAt); camera.lookAt(camLook);
}
function releaseShot() {
  const s = hoopS, h = s.hoop, ball = hold.ball;
  const S = ball.position.clone();
  const e = (s.power - 0.5) / s.hw;     // |e| ≤ 1 → 绿区
  const dh = new V3(h.rim.x - S.x, 0, h.rim.z - S.z).normalize(), lat = new V3(-dh.z, 0, dh.x);
  let depth, side;
  if (Math.abs(e) <= 1) { depth = e * 0.055 - 0.01; side = rand(-0.025, 0.025); }
  else { const dp = Math.abs(s.power - 0.5) - s.hw; depth = Math.sign(e) * (0.11 + dp * 0.55 * s.dist); side = rand(-1, 1) * (0.05 + dp * 0.25); }
  const T = h.rim.clone().addScaledVector(dh, depth).addScaledVector(lat, side);
  const vel = solveShot(S, T, entryDeg(S, T, 46));
  s.sim.launch(S, vel, lat.clone().multiplyScalar(-11));   // 后旋
  score.shots++;
  sfx('pop');
}

// ============================================================
//  高空滑梯
// ============================================================
let slideCurve = null, slideLen = 0;
const SPIRAL_END = { s: 0 };
function makeSlideCurve() {
  const pts = [new V3(TC.x + 1.35, PLAT + 0.71, TC.z + 4)];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24, a = Math.PI / 2 + t * 1.25 * TAU;
    pts.push(new V3(TC.x + 4 * Math.cos(a), PLAT + 0.7 - 10.4 * t, TC.z + 4 * Math.sin(a)));
  }
  pts.push(new V3(-14.6, 11.6, 13.4), new V3(-17.4, 10.6, 9), new V3(-18.3, 9.6, 3), new V3(-18.3, 8.6, -3),
    new V3(-16.8, 7.5, -8.4), new V3(-11.6, 6.6, -12.4), new V3(-6.6, 5.95, -13.5), new V3(-2.5, 5.25, -13.5));
  slideCurve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  slideLen = slideCurve.getLength();
}
/** 稳定的滑道坐标系：T 切线、U “上”（世界上方向投影）、R 右 */
function frameAt(u, out = {}) {
  const T = out.T || (out.T = new V3()), U = out.U || (out.U = new V3()), R = out.R || (out.R = new V3()), P = out.P || (out.P = new V3());
  slideCurve.getPointAt(clamp(u, 0, 1), P); slideCurve.getTangentAt(clamp(u, 0, 1), T);
  U.copy(_up).addScaledVector(T, -T.y).normalize();
  R.crossVectors(T, U).normalize();
  return out;
}
/** 自己扫掠滑道几何（稳定坐标系，可以只扫下半圈 = 开口段） */
function sweepGeo(u0, u1, segs, radius, radial, a0 = 0, a1 = TAU, inside = false) {
  const pos = [], nor = [], uv = [], idx = [];
  const f = {};
  for (let i = 0; i <= segs; i++) {
    const u = lerp(u0, u1, i / segs); frameAt(u, f);
    for (let j = 0; j <= radial; j++) {
      const a = lerp(a0, a1, j / radial);
      const nx = Math.cos(a) * f.R.x + Math.sin(a) * f.U.x, ny = Math.cos(a) * f.R.y + Math.sin(a) * f.U.y, nz = Math.cos(a) * f.R.z + Math.sin(a) * f.U.z;
      pos.push(f.P.x + nx * radius, f.P.y + ny * radius, f.P.z + nz * radius);
      nor.push(inside ? -nx : nx, inside ? -ny : ny, inside ? -nz : nz);
      uv.push(u * slideLen, j / radial);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
    const a = i * (radial + 1) + j, b = a + radial + 1;
    if (inside) idx.push(a, a + 1, b, b, a + 1, b + 1); else idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}
let waterRibbon = null;
function buildSlide() {
  makeSlideCurve();
  const L = slideLen;
  const openU = 1.6 / L;                      // 开头 1.6m 是开口的“出发槽”
  const tubeTex = canvasTex(256, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,104,92,0.62)'; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,214,102,0.78)'; g.fillRect(w * 0.5, 0, w * 0.5, h);
    g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(0, h * 0.46, w, h * 0.08);
  });
  tubeTex.repeat.set(1 / 6, 1);
  const tubeMat = new THREE.MeshPhysicalMaterial({ map: tubeTex, transparent: true, roughness: 0.12, metalness: 0, clearcoat: HIGH ? 1 : 0, clearcoatRoughness: 0.06, side: THREE.DoubleSide, depthWrite: false });
  const segs = HIGH ? 640 : 360, rad = HIGH ? 24 : 16;
  const tube = addMesh(sweepGeo(openU, 1, segs, TR, rad), tubeMat, 0, 0, 0, { cast: false, receive: false });
  tube.renderOrder = 4;
  // 阴影：用一根看不见的实心管投下彩色滑道的影子
  if (HIGH) { const sh = new THREE.Mesh(sweepGeo(openU, 1, 300, TR * 0.9, 8), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })); sh.castShadow = true; scene.add(sh); }
  // 出发槽（不透明玻璃钢）
  const troughMat = new THREE.MeshPhysicalMaterial({ color: 0xffd666, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1, side: THREE.DoubleSide });
  addMesh(sweepGeo(0, openU + 0.002, 24, TR, rad, Math.PI * 1.02, Math.PI * 1.98), troughMat, 0, 0, 0);
  addMesh(sweepGeo(0, openU + 0.002, 24, TR + 0.05, rad, Math.PI * 1.02, Math.PI * 1.98), troughMat, 0, 0, 0);
  // 滑道里的水膜（滚动的法线贴图）
  const wtex = canvasTex(64, 256, (g, w, h) => {
    g.fillStyle = 'rgba(210,240,255,0.0)'; g.clearRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) { g.strokeStyle = `rgba(255,255,255,${rand(0.15, 0.55)})`; g.lineWidth = rand(1, 3); const x = rand(0, w), y = rand(0, h); g.beginPath(); g.moveTo(x, y); g.lineTo(x + rand(-3, 3), y + rand(10, 40)); g.stroke(); }
  });
  wtex.repeat.set(1, 1 / 3);
  const wm = new THREE.MeshBasicMaterial({ map: wtex, transparent: true, opacity: 0.55, depthWrite: false, color: 0xd8f6ff });
  // 水膜贴图按 (v=around, u=length)：交换 UV
  const wg = sweepGeo(0, 0.995, HIGH ? 400 : 220, TR - 0.02, 6, Math.PI * 1.32, Math.PI * 1.68, true);
  const uvA = wg.attributes.uv; for (let i = 0; i < uvA.count; i++) { const a = uvA.getX(i), b = uvA.getY(i); uvA.setXY(i, b, a); }
  waterRibbon = addMesh(wg, wm, 0, 0, 0, { cast: false, receive: false }); waterRibbon.renderOrder = 5;
  // 法兰环
  const ringG = new THREE.TorusGeometry(TR + 0.025, 0.032, 5, HIGH ? 24 : 16);
  const ringM = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.1 });
  const rings = [];
  const f = {};
  for (let s = 1.6; s < L - 0.3; s += 1.9) {
    frameAt(s / L, f);
    const m = new THREE.Matrix4().makeBasis(f.R, f.U, f.T).setPosition(f.P);
    rings.push(m);
  }
  beams(rings, ringG, ringM, false);
  // 末端出口唇边
  frameAt(1, f);
  const lip = new THREE.Mesh(new THREE.TorusGeometry(TR + 0.03, 0.06, 8, 32), ringM);
  lip.matrixAutoUpdate = false; lip.matrix.makeBasis(f.R, f.U, f.T).setPosition(f.P); scene.add(lip);
  buildSlideSupports();
}
function buildSlideSupports() {
  const L = slideLen, f = {};
  const cols = [], arms = [], saddles = [];
  for (let s = 2.4; s < L - 1.5; s += 2.6) {
    frameAt(s / L, f);
    const P = f.P, bottom = P.y - TR - 0.06;
    const rr = Math.hypot(P.x - TC.x, P.z - TC.z);
    const sad = new THREE.Matrix4().makeBasis(f.R, f.U, f.T).setPosition(P.clone().addScaledVector(f.U, -TR - 0.03));
    saddles.push(sad);
    if (rr > 3 && rr < 4.8 && P.y > Y + 2.6) {
      // 螺旋段：从塔身伸出的悬臂 + 斜撑
      const dir = new V3(P.x - TC.x, 0, P.z - TC.z).normalize();
      const inner = new V3(TC.x + dir.x * 1.55, bottom, TC.z + dir.z * 1.55);
      const outer = new V3(P.x, bottom, P.z);
      arms.push(beamMatrix(inner, outer, 0.08, 0.1));
      arms.push(beamMatrix(new V3(inner.x, bottom - 1.1, inner.z), new V3(TC.x + dir.x * 3.3, bottom, TC.z + dir.z * 3.3), 0.05));
    } else if (P.x > -13.85 && P.z > 10.2 && P.z < 40) {
      cols.push(beamMatrix(new V3(P.x, Y, P.z), new V3(P.x, bottom, P.z), 0.085));
    } else if (P.x < -14.05) {
      // 舷外段：斜撑一律从楼板侧边（x = -14）伸出去，不悬空、不穿栏杆
      //  z > 10：3 层楼板边（y 9.6..10）；z < 10 下面是 2 层露天甲板 → 2 层楼板边（y 4.6..5，在栏杆下面）
      const base = P.z > 10.2 ? new V3(-14.0, Y - 0.2, P.z) : new V3(-14.0, DECK.d2 - 0.2, P.z);
      cols.push(beamMatrix(base, new V3(P.x, bottom, P.z), 0.075));
    } else if (P.y > DECK.d2 + 0.6 && P.z < 10 && P.x > -13.9 && P.x < POOL.x1 - 0.2) {
      cols.push(beamMatrix(new V3(P.x, DECK.d2, P.z), new V3(P.x, bottom, P.z), 0.08));
    }
  }
  beams(cols, CYL(), M.white);
  beams(arms, BOX1(), M.white);
  beams(saddles, gk('saddle', () => new THREE.BoxGeometry(0.7, 0.08, 0.22)), M.white, false);
  // 2 层甲板上方很低的那一段：加碰撞，免得人从滑道里穿过去
  for (let s = 0; s < L; s += 0.8) {
    const P = slideCurve.getPointAt(s / L);
    if (P.z < 9.8 && P.x > -13.9 && P.x < POOL.x1 && P.y - TR < DECK.d2 + 2) addCollider(P.x - 0.5, P.x + 0.5, DECK.d2, P.y + TR, P.z - 0.5, P.z + 0.5);
  }
}
function buildTower() {
  const cx = TC.x, cz = TC.z;
  // 底座
  addMesh(new THREE.CylinderGeometry(2.1, 2.2, 0.16, 40), M.planter, cx, Y + 0.08, cz);
  // 中心钢柱 + 6 根外柱 + 环梁 + X 撑
  addMesh(new THREE.CylinderGeometry(0.2, 0.22, PLAT - Y, 20), M.white, cx, (Y + PLAT) / 2, cz);
  const cols = [], braces = [];
  const N = 6, RC = 1.55, H = PLAT - Y;
  for (let i = 0; i < N; i++) {
    const a = i / N * TAU + Math.PI / N;
    cols.push(beamMatrix(new V3(cx + Math.cos(a) * RC, Y, cz + Math.sin(a) * RC), new V3(cx + Math.cos(a) * RC, PLAT + 3.0, cz + Math.sin(a) * RC), 0.085));
  }
  const ringG = new THREE.TorusGeometry(RC, 0.05, 8, 36);
  for (let k = 1; k <= 4; k++) { const r = addMesh(ringG, M.white, cx, Y + k * H / 4.2, cz, { cast: false }); r.rotation.x = Math.PI / 2; }
  for (let k = 0; k < 4; k++) for (let i = 0; i < N; i++) {
    const a0 = i / N * TAU + Math.PI / N, a1 = (i + 1) / N * TAU + Math.PI / N;
    if (k === 0 && i === 5) continue;          // 门口（朝东）
    const y0 = Y + k * H / 4.2, y1 = Y + (k + 1) * H / 4.2;
    braces.push(beamMatrix(new V3(cx + Math.cos(a0) * RC, y0, cz + Math.sin(a0) * RC), new V3(cx + Math.cos(a1) * RC, y1, cz + Math.sin(a1) * RC), 0.025));
    braces.push(beamMatrix(new V3(cx + Math.cos(a1) * RC, y0, cz + Math.sin(a1) * RC), new V3(cx + Math.cos(a0) * RC, y1, cz + Math.sin(a0) * RC), 0.025));
  }
  beams(cols, CYL(), M.white);
  beams(braces, CYL(), M.steel, false);
  addCollider(cx - 1.65, cx + 1.65, Y, PLAT + 3, cz - 1.65, cz + 1.65);
  // 螺旋楼梯：踏板 + 扶手 + 栏杆
  const steps = Math.round(H / 0.2);
  const tread = new THREE.InstancedMesh(gk('tread', () => { const g = new RoundedBoxGeometry(1.2, 0.05, 0.3, 1, 0.015); g.translate(0.8, 0, 0); return g; }), M.teakDark, steps);
  const o = new THREE.Object3D();
  const bal = [];
  for (let i = 0; i < steps; i++) {
    const k = (i + 0.5) / steps, a = k * STAIR_TURNS * TAU;
    o.position.set(cx, Y + (i + 1) * H / steps - 0.025, cz); o.rotation.set(0, -a, 0); o.updateMatrix(); tread.setMatrixAt(i, o.matrix);
    if (i % 2 === 0) { const x = cx + Math.cos(a) * 1.36, z = cz + Math.sin(a) * 1.36, y = Y + (i + 1) * H / steps; bal.push(beamMatrix(new V3(x, y, z), new V3(x, y + 0.92, z), 0.012)); }
  }
  tread.castShadow = true; tread.receiveShadow = true; scene.add(tread);
  beams(bal, CYL(), M.steel, false);
  const helix = new THREE.Curve(); helix.getPoint = (t, out = new V3()) => out.set(cx + Math.cos(t * STAIR_TURNS * TAU) * 1.36, Y + 0.92 + t * H + 0.1, cz + Math.sin(t * STAIR_TURNS * TAU) * 1.36);
  addMesh(new THREE.TubeGeometry(helix, HIGH ? 260 : 120, 0.024, 6, false), M.steel, 0, 0, 0, { cast: false });
  // 顶部平台 + 出发台
  const plat = addMesh(new THREE.CylinderGeometry(2.05, 2.05, 0.18, 40), M.white, cx, PLAT - 0.09, cz);
  plat.receiveShadow = true;
  addMesh(new THREE.CylinderGeometry(1.98, 1.98, 0.02, 40), M.teak, cx, PLAT + 0.005, cz, { cast: false });
  addBox(2.0, 0.18, 2.2, M.white, cx + 1.55, PLAT - 0.18, cz + 3.0);
  addBox(1.96, 0.02, 2.16, M.teak, cx + 1.55, PLAT - 0.01, cz + 3.0, { cast: false });
  // 平台栏杆（玻璃 + 不锈钢扶手）
  const railPts = [];
  for (let i = 0; i <= 28; i++) { const a = Math.PI * 0.62 + i / 28 * Math.PI * 1.6; railPts.push(new V3(cx + Math.cos(a) * 1.95, PLAT, cz + Math.sin(a) * 1.95)); }
  railPts.push(new V3(cx + 2.5, PLAT, cz + 1.6), new V3(cx + 2.5, PLAT, cz + 4.05));
  const railGeoPts = railPts.map((p) => p.clone().add(new V3(0, 1.05, 0)));
  addMesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railGeoPts, false, 'catmullrom', 0.1), 120, 0.03, 8, false), M.steel, 0, 0, 0, { cast: false });
  const glassPosts = [];
  for (let i = 0; i < railPts.length; i += 2) glassPosts.push(beamMatrix(railPts[i], railPts[i].clone().add(new V3(0, 1.05, 0)), 0.02));
  beams(glassPosts, CYL(), M.steel, false);
  for (let i = 0; i < railPts.length - 1; i++) {
    const a = railPts[i], b = railPts[i + 1], L = a.distanceTo(b);
    const gp = addMesh(new THREE.PlaneGeometry(L, 0.9), M.glassRail || (M.glassRail = new THREE.MeshStandardMaterial({ color: 0xcfe8ee, transparent: true, opacity: 0.25, roughness: 0.05, side: THREE.DoubleSide, depthWrite: false })), (a.x + b.x) / 2, PLAT + 0.5, (a.z + b.z) / 2, { cast: false, receive: false });
    gp.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
  }
  // 遮阳篷（八角张拉膜 + 桅杆）
  const can = new THREE.ConeGeometry(3.3, 1.5, HIGH ? 8 : 8, 4, true);
  const pa = can.attributes.position;
  for (let i = 0; i < pa.count; i++) { const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i); const a = Math.atan2(z, x); const rim = (0.75 - y / 1.5); pa.setY(i, y - Math.pow(Math.cos(a * 4), 2) * 0.0 + Math.max(0, rim) * 0.25 * Math.sin(a * 8 + Math.PI / 2)); }
  can.computeVertexNormals();
  const canMat = new THREE.MeshStandardMaterial({ color: 0xfdfaf2, roughness: 0.8, side: THREE.DoubleSide });
  const canopy = addMesh(can, canMat, cx + 0.3, PLAT + 3.55, cz + 0.9);
  canopy.rotation.y = Math.PI / 8;
  addMesh(new THREE.CylinderGeometry(0.05, 0.05, 1.3, 10), M.steel, cx + 0.3, PLAT + 4.6, cz + 0.9);
  addMesh(new THREE.SphereGeometry(0.09, 12, 8), M.red, cx + 0.3, PLAT + 5.25, cz + 0.9);
  // 塔身招牌
  const sign = textTex('海风螺旋\n高空滑梯', { w: 512, h: 300, size: 92, bg: '#ff6a5c', color: '#ffffff' });
  for (const [a, rot] of [[0.35, null]]) {
    const x = cx + Math.cos(a) * 1.62, z = cz + Math.sin(a) * 1.62;
    const m = signPlane2(sign, 1.3, 0.76, x, Y + 2.9, z, Math.PI / 2 - a);
    m.material.emissive = new THREE.Color(0x331410);
  }
  // 门口的地垫与踏步
  addBox(1.0, 0.03, 1.4, M.dark, cx + 2.15, Y, cz, { cast: false });
}

// ---- 滑梯玩法 ----
const slideS = { state: 'idle', t: 0, s: 0, v: 0, bank: 0, fov0: 62, camPos: new V3(), camLook: new V3(), from: new V3(), boost: false, frame: {}, spray: 0 };
function stairPoint(k, r = STAIR_R) {
  const a = k * STAIR_TURNS * TAU;
  return new V3(TC.x + Math.cos(a) * r, Y + 0.2 + k * (PLAT - Y - 0.2), TC.z + Math.sin(a) * r);
}
function startSlide() {
  if (getMode() !== 'walk') return;
  if (hold.has) returnBall(true);
  setMode('slide');
}
registerMode('slide', {
  joystick: false,
  touch: () => (slideS.state === 'ride' ? [{ code: 'Space', label: '躺平加速', icon: '💨', big: true }] : []),
  enter() {
    const S = slideS;
    S.state = 'approach'; S.t = 0; S.boost = false;
    S.camPos.copy(camera.position); S.camLook.copy(camLook);
    S.fov0 = camera.fov;
    setPrompt('', '');
    showMini('<div class="row"><span>高空滑梯</span><b>海风螺旋</b></div><div class="hint">按住空格躺平：阻力更小、滑得更快</div>');
    runSlideScript();
  },
  update(dt, t) { updateSlideMode(dt, t); },
  key(code, down) { if (code === 'Space') slideS.boost = down; },
  exit() { hideMini(); setRush(0, 300); camera.fov = slideS.fov0; camera.updateProjectionMatrix(); },
});
async function runSlideScript() {
  const S = slideS;
  // 1) 走到塔门口
  const door = new V3(TC.x + 2.0, Y, TC.z);
  const entry = stairPoint(0);
  await jogTo(door, 3.2);
  await turnTo(-Math.PI / 2, 0.25);
  // 2) 跑上螺旋楼梯
  S.state = 'climb'; S.t = 0;
  const from = avatar.root.position.clone();
  avatar.play('walk');
  await tween(0.5, (k) => { avatar.root.position.lerpVectors(from, entry, k); avatar.root.rotation.y = angleLerp(avatar.root.rotation.y, 0, 0.3); });
  avatar.play('run');
  sfx('step');
  const climbDur = 4.2;
  await tween(climbDur, (k) => {
    const e = k;
    const p = stairPoint(e); avatar.root.position.copy(p);
    const p2 = stairPoint(Math.min(1, e + 0.01));
    avatar.root.rotation.y = Math.atan2(p2.x - p.x, p2.z - p.z);
    S.climbK = e;
  });
  // 3) 平台：走到出发槽
  S.state = 'top'; S.t = 0;
  const f0 = frameAt(0, {});
  const yaw = Math.atan2(f0.T.x, f0.T.z);
  const seat = f0.P.clone().addScaledVector(f0.U, -TR + 0.04).addScaledVector(f0.T, 0.55);
  const stand = new V3(seat.x - f0.T.x * 0.5 + 0.6, PLAT, seat.z - f0.T.z * 0.5 - 0.9);
  await jogTo(new V3(TC.x + 1.5, PLAT, TC.z + 1.6), 2);
  await jogTo(stand, 1.6);
  await turnTo(yaw, 0.35);
  // 4) 坐进滑道 → 躺下
  S.state = 'sit'; S.t = 0;
  const c = calibration(), sk = avatar.kind === 'skinned' && c;
  const sitRoot = sk ? (() => { const off = rotXZ(c.sit.pelvis, yaw); return new V3(seat.x - off.x, seat.y + 0.1 - c.sit.pelvis.y, seat.z - off.z); })() : new V3(seat.x, seat.y - 0.43, seat.z);
  const r0 = avatar.root.position.clone();
  const sd = sk ? avatar.once('sitDown') : wait(0.8);
  avatar.play('sit'); sfx('sheet');
  await tween(0.95, (k) => { const e = easeInOut(k); avatar.root.position.lerpVectors(r0, sitRoot, e); avatar.root.position.y = lerp(r0.y, sitRoot.y, e); });
  await sd;
  S.state = 'lie'; S.t = 0;
  avatar.play('slide', { fade: 0.6 });
  S.s = 0.55; S.v = 0;
  const rp = riderPose(S.s, 0, new THREE.Quaternion());
  const q0 = avatar.root.quaternion.clone(), p0 = avatar.root.position.clone();
  await tween(0.7, (k) => { const e = easeInOut(k); avatar.root.position.lerpVectors(p0, rp.pos, e); avatar.root.quaternion.slerpQuaternions(q0, rp.q, e); });
  // 5) 倒数
  S.state = 'count'; S.t = 0;
  for (const n of ['3', '2', '1']) { toast(n, 0.7); sfx('ui'); await wait(0.55); }
  toast('冲——！', 1); sfx('whistle');
  S.state = 'ride'; S.t = 0; S.v = 1.8; S.bank = 0; rebuildTouchButtons();
}
const _rq = new THREE.Quaternion(), _rm = new THREE.Matrix4(), _fA = {}, _fB = {}, _fC = {};
/** 根据滑道位置 s（米）和侧倾角求人物根节点位置与朝向 */
function riderPose(s, bank, q) {
  const f = frameAt(s / slideLen, slideS.frame);
  const U = f.U.clone().applyAxisAngle(f.T, bank), R = new V3().crossVectors(U, f.T).normalize();
  _rm.makeBasis(R, U, f.T); q.setFromRotationMatrix(_rm);
  const c = calibration(), sk = avatar.kind === 'skinned' && c && c.slide;
  const seat = f.P.clone().addScaledVector(U, -TR + 0.1);
  const pos = seat.clone();
  if (sk) { const pel = c.slide.pelvis.clone().applyQuaternion(q); pos.sub(pel).addScaledVector(U, 0.08); }
  else pos.addScaledVector(U, -0.35);
  return { pos, q, U, T: f.T, P: f.P };
}
function updateSlideMode(dt, t) {
  const S = slideS; S.t += dt;
  avatar.update(dt, { speed: S.state === 'climb' ? 4 : 0 });
  avatar.root.visible = true;
  if (waterRibbon) waterRibbon.material.map.offset.y -= dt * 2.2;
  const r = avatar.root.position;
  let k = 4;
  if (S.state === 'approach') {
    const fp = new V3(), fl = new V3();
    followPose(r, 1.5, fp, fl); S.camPos.lerp(fp, damp(5, dt)); S.camLook.lerp(fl, damp(5, dt));
  } else if (S.state === 'climb') {
    // 绕塔的“电梯”镜头：在玩家身后外侧，随高度上升
    const a = Math.atan2(r.z - TC.z, r.x - TC.x) - 0.85;
    const cp = new V3(TC.x + Math.cos(a) * 6.8, r.y + 1.6, TC.z + Math.sin(a) * 6.8);
    S.camPos.lerp(cp, damp(3.2, dt)); S.camLook.lerp(new V3(r.x, r.y + 1.1, r.z), damp(6, dt));
  } else if (S.state === 'top' || S.state === 'sit' || S.state === 'lie' || S.state === 'count') {
    const f0 = frameAt(0.004, _fC);
    const cp = f0.P.clone().addScaledVector(f0.T, -2.6).add(new V3(0, 1.7, 0)).addScaledVector(f0.T.clone().cross(_up), -0.9);
    if (S.state === 'top') cp.lerp(new V3(TC.x + 4.5, PLAT + 2.4, TC.z + 0.5), 0.5);
    S.camPos.lerp(cp, damp(2.6, dt));
    S.camLook.lerp(f0.P.clone().addScaledVector(f0.T, 3).add(new V3(0, -1.2, 0)), damp(3, dt));
  } else if (S.state === 'ride') {
    const f = frameAt(S.s / slideLen, _fA);
    const T = f.T;
    // 重力分量 - 空气阻力 - 摩擦；躺平时阻力小
    const drag = S.boost ? 0.012 : 0.026, fr = S.boost ? 0.12 : 0.32;
    S.v += (-T.y * 9.8 - drag * S.v * S.v - fr) * dt;
    S.v = clamp(S.v, 2.2, 15.5);
    S.s += S.v * dt;
    // 弯道侧倾（离心）
    const ahead = slideCurve.getTangentAt(clamp((S.s + 1.2) / slideLen, 0, 1));
    const turn = new V3().crossVectors(T, ahead).y;
    const target = clamp(-turn * S.v * S.v * 0.055, -1.05, 1.05);
    S.bank = lerp(S.bank, target, damp(4, dt));
    const rp = riderPose(Math.min(S.s, slideLen), S.bank, _rq);
    avatar.root.position.copy(rp.pos); avatar.root.quaternion.copy(rp.q);
    setRush(clamp(S.v * 0.032, 0.05, 0.55), 280 + S.v * 75);
    // 镜头：沿滑道在身后，速度越快拉得越远、视角越广
    const back = 1.7 + S.v * 0.05;
    const fb = frameAt(Math.max(0, S.s - back) / slideLen, _fB);
    const Ub = fb.U.clone().applyAxisAngle(fb.T, S.bank * 0.8);
    const cp = fb.P.clone().addScaledVector(Ub, 0.2);
    S.camPos.lerp(cp, damp(14, dt));
    S.camLook.lerp(rp.P.clone().addScaledVector(T, 2.5).addScaledVector(Ub, -0.1), damp(10, dt));
    camera.up.copy(_up).lerp(Ub, 0.35).normalize();
    camera.fov = lerp(camera.fov, 62 + S.v * 1.25, damp(3, dt)); camera.updateProjectionMatrix();
    if (Math.random() < S.v * dt * 0.8) splash(rp.P.clone().addScaledVector(rp.U, -TR + 0.15).addScaledVector(T, 0.6), 2, 1.2, [0xffffff, 0xd8f4ff], 0.5);
    if (S.s >= slideLen - 0.05) {
      S.state = 'fly'; S.t = 0;
      S.flyV = T.clone().multiplyScalar(S.v); S.flyP = avatar.root.position.clone(); S.flyQ = avatar.root.quaternion.clone();
      sfx('whistle');
    }
  } else if (S.state === 'fly') {
    // 冲出滑道：抛物线落水
    S.flyV.y -= 9.8 * dt; S.flyP.addScaledVector(S.flyV, dt);
    avatar.root.position.copy(S.flyP);
    camera.up.lerp(_up, damp(5, dt));
    S.camPos.lerp(S.flyP.clone().add(new V3(-3.2, 1.6, 0.6)), damp(5, dt));
    S.camLook.lerp(S.flyP.clone().add(new V3(1.5, 0.3, 0)), damp(6, dt));
    camera.fov = lerp(camera.fov, S.fov0, damp(3, dt)); camera.updateProjectionMatrix();
    setRush(clamp(S.v * 0.02, 0, 0.3), 500);
    if (S.flyP.y + 0.3 < POOL.water) {
      sfx('bigsplash'); setRush(0, 300);
      const sp = new V3(S.flyP.x + 0.3, POOL.water, S.flyP.z);
      splash(sp, 110, 6.5); splash(sp, 60, 3.2, [0xffffff, 0xbfefff], 1.6);
      S.state = 'under'; S.t = 0;
      S.endPos = new V3(Math.min(S.flyP.x + 2.6, POOL.x2 - 2), POOL.bottom, S.flyP.z);
      S.p0 = avatar.root.position.clone(); S.q0 = avatar.root.quaternion.clone();
      avatar.play('swim', { fade: 0.4 });
      check('slide');
      cam.yaw = -Math.PI / 2; cam.pitch = 0.32; cam.dist = 5.2;
    }
  } else if (S.state === 'under') {
    // 水下滑行 → 浮出水面 → 踩水；镜头平滑接回行走镜头
    const k = clamp(S.t / 1.4, 0, 1), e = easeInOut(k);
    const c = calibration(), sk = avatar.kind === 'skinned' && c;
    const treadY = sk && c.tread ? POOL.water + 0.3 - c.tread.head.y : POOL.water - 1.2;
    const x = lerp(S.p0.x, S.endPos.x, 1 - Math.pow(1 - k, 2.5));
    const dive = Math.sin(Math.min(1, k * 1.6) * Math.PI) * 0.7;
    avatar.root.position.set(x, lerp(Math.min(S.p0.y, POOL.water - 0.5), treadY, e) - dive, lerp(S.p0.z, S.endPos.z, e));
    _rq.setFromEuler(new THREE.Euler(0, Math.PI / 2, 0));
    avatar.root.quaternion.slerpQuaternions(S.q0, _rq, smoothstep(0, 0.6, k));
    if (k > 0.55) avatar.play('tread', { fade: 0.5 });
    camera.up.lerp(_up, damp(6, dt));
    const fp = new V3(), fl = new V3();
    followPose(new V3(avatar.root.position.x, 0, avatar.root.position.z).setY(S.endPos.y), 1.05, fp, fl);
    S.camPos.lerp(fp, damp(2 + k * 6, dt)); S.camLook.lerp(fl, damp(2 + k * 6, dt));
    if (S.t > 0.3 && S.t < 0.4) toast('哗——！刺激！', 2);
    if (k >= 1) {
      camera.up.copy(_up);
      actions.teleport(new V3(avatar.root.position.x, POOL.bottom, avatar.root.position.z), Math.PI / 2);
      player.inWater = true; player.wasWater = true; player.vel.set(0.6, 0, 0);
      S.state = 'idle';
      const tl = new V3(player.pos.x, player.pos.y + 1.05, player.pos.z);
      const d = S.camPos.clone().sub(tl); const L = d.length();
      cam.dist = clamp(L, 1.8, 12); cam.cur = cam.dist; cam.yaw = Math.atan2(d.x, d.z); cam.pitch = clamp(Math.asin(clamp(d.y / L, -1, 1)), -0.4, 1.3);
      setMode('walk');
      return;
    }
  }
  camera.position.copy(S.camPos); camLook.copy(S.camLook); camera.lookAt(camLook);
}

// ============================================================
//  烟囱
// ============================================================
const smoke = { pts: null, data: [], src: [] };
function funnelTex() {
  return canvasTex(1024, 512, (g, w, h) => {
    // v: 0 顶 → 1 底（canvas y）
    const band = (v0, v1, col) => { g.fillStyle = col; g.fillRect(0, v0 * h, w, (v1 - v0) * h); };
    band(0, 1, '#f4f3ef');
    band(0, 0.06, '#1c1d20'); band(0.06, 0.085, '#f4f3ef');
    band(0.085, 0.2, '#b3222b'); band(0.2, 0.22, '#f4f3ef'); band(0.22, 0.31, '#15264d');
    // 两侧徽标：金色浪花圈 + 海风
    for (const u of [0.25, 0.75]) {
      const x = u * w, y = 0.52 * h;
      g.save(); g.translate(x, y); g.scale(0.55, 1);
      g.strokeStyle = '#c9a35a'; g.lineWidth = 14; g.beginPath(); g.arc(0, 0, 92, 0, TAU); g.stroke();
      g.fillStyle = '#15264d'; g.beginPath(); g.arc(0, 0, 80, 0, TAU); g.fill();
      g.strokeStyle = '#c9a35a'; g.lineWidth = 10;
      for (let i = 0; i < 3; i++) { g.beginPath(); for (let k = 0; k <= 40; k++) { const xx = -60 + k * 3, yy = 18 + i * 22 - 26 + Math.sin(k / 40 * TAU * 1.5) * 9; if (k) g.lineTo(xx, yy); else g.moveTo(xx, yy); } g.stroke(); }
      g.fillStyle = '#f4e3b8'; g.font = `bold 46px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('海风', 0, -34);
      g.restore();
    }
    // 轻微的雨痕 / 烟渍
    const gr = g.createLinearGradient(0, 0, 0, h * 0.5); gr.addColorStop(0, 'rgba(40,36,32,0.35)'); gr.addColorStop(1, 'rgba(40,36,32,0)');
    g.fillStyle = gr; g.fillRect(0, 0.085 * h, w, h * 0.4);
  });
}
function buildFunnel() {
  const fx = -8, fz = 33.6, y0 = Y, H = 8.2;
  const N = HIGH ? 64 : 32, Mr = 24;
  const prof = (k) => {     // k 0 底 → 1 顶
    const flare = Math.exp(-k * 14) * 0.45;
    return { a: lerp(2.05, 1.62, k) + flare, b: lerp(3.25, 2.7, k) + flare * 1.2, cz: -k * k * 1.1 - k * 0.5, y: y0 + k * H };
  };
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= Mr; j++) {
    const k = j / Mr; const p = prof(k);
    for (let i = 0; i <= N; i++) {
      const u = i / N, ph = -u * TAU + Math.PI / 2 + Math.PI;   // u=0.25 → +x 舷，0.75 → -x 舷
      pos.push(fx + Math.cos(ph) * p.a, p.y, fz + p.cz + Math.sin(ph) * p.b);
      uv.push(u, k);
    }
  }
  for (let j = 0; j < Mr; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i, b = a + N + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const tex = funnelTex(); tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(1, -1); tex.offset.set(0, 1);
  const fm = new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.32, clearcoat: HIGH ? 0.7 : 0, clearcoatRoughness: 0.15, side: THREE.DoubleSide });
  const funnel = addMesh(g, fm, 0, 0, 0, { cam: true });
  // 顶盖：深色百叶 + 三根排气管
  const top = prof(1);
  const capShape = new THREE.Shape(); capShape.absellipse(0, 0, top.a - 0.03, top.b - 0.03, 0, TAU, false, 0);
  const capG = new THREE.ExtrudeGeometry(capShape, { depth: 0.12, bevelEnabled: false, curveSegments: 32 }); capG.rotateX(-Math.PI / 2);
  addMesh(capG, M.black, fx, top.y - 0.35, fz + top.cz);
  const louvres = [];
  for (let i = -5; i <= 5; i++) louvres.push(beamMatrix(new V3(fx - top.a * 0.75, top.y - 0.2, fz + top.cz + i * 0.42), new V3(fx + top.a * 0.75, top.y - 0.2, fz + top.cz + i * 0.42), 0.05, 0.16));
  beams(louvres, BOX1(), M.dark, false);
  const pipeM = mat(0x2a2a2a, { roughness: 0.55, metalness: 0.6 });
  const pipes = [[-0.55, -0.6, 0.32], [0.55, -0.6, 0.32], [0, 0.55, 0.42]];
  for (const [dx, dz, r] of pipes) {
    const px = fx + dx, pz = fz + top.cz + dz;
    addMesh(new THREE.CylinderGeometry(r, r * 1.05, 1.5, 18, 1, true), pipeM, px, top.y + 0.45, pz);
    addMesh(new THREE.TorusGeometry(r, 0.035, 6, 20), pipeM, px, top.y + 1.2, pz).rotation.x = Math.PI / 2;
    addMesh(new THREE.CircleGeometry(r * 0.95, 16), M.black, px, top.y + 1.1, pz).rotation.x = -Math.PI / 2;
    smoke.src.push(new V3(px, top.y + 1.25, pz));
  }
  // 汽笛 + 爬梯
  addMesh(new THREE.CylinderGeometry(0.08, 0.2, 0.9, 14), M.gold || mat(0xc9a35a, { metalness: 0.85, roughness: 0.28 }), fx + 1.0, top.y + 0.2, fz + top.cz + 1.6).rotation.x = Math.PI / 2;
  const ladder = [];
  for (let i = 0; i < 26; i++) ladder.push(beamMatrix(new V3(fx - 0.25, Y + 0.4 + i * 0.3, fz + prof(i * 0.3 / H).cz - prof(i * 0.3 / H).b - 0.12), new V3(fx + 0.25, Y + 0.4 + i * 0.3, fz + prof(i * 0.3 / H).cz - prof(i * 0.3 / H).b - 0.12), 0.012));
  beams(ladder, CYL(), M.steel, false);
  // 底座围裙（百叶通风口）
  const louvreTex = canvasTex(64, 64, (gg, w, h) => { gg.fillStyle = '#e8e6e0'; gg.fillRect(0, 0, w, h); for (let i = 0; i < 8; i++) { gg.fillStyle = '#5d636a'; gg.fillRect(4, i * 8 + 2, w - 8, 3); gg.fillStyle = '#ffffff'; gg.fillRect(4, i * 8 + 5, w - 8, 1); } });
  louvreTex.repeat.set(1 / 0.9, 1 / 0.9);
  const vent = new THREE.MeshStandardMaterial({ map: louvreTex, roughness: 0.6, metalness: 0.2 });
  for (const sx of [-1, 1]) addBox(0.06, 0.8, 1.8, vent, fx + sx * 2.42, Y + 0.3, fz - 0.2, { cast: false });
  addCollider(fx - 2.55, fx + 2.55, Y, Y + H, fz - 3.75, fz + 3.5);
  // 烟（Points：每个粒子有大小和透明度）
  const NP = HIGH ? 70 : 36;
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(NP * 3), 3));
  sg.setAttribute('aSize', new THREE.Float32BufferAttribute(new Float32Array(NP), 1));
  sg.setAttribute('aAlpha', new THREE.Float32BufferAttribute(new Float32Array(NP), 1));
  sg.setAttribute('aRot', new THREE.Float32BufferAttribute(new Float32Array(NP), 1));
  const puff = canvasTex(128, 128, (gg, w, h) => {
    for (let i = 0; i < 12; i++) { const x = w / 2 + rand(-22, 22), y = h / 2 + rand(-22, 22), r = rand(22, 40); const gr = gg.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); gg.fillStyle = gr; gg.fillRect(0, 0, w, h); }
  });
  const sm = new THREE.ShaderMaterial({
    uniforms: { map: { value: puff }, uColor: { value: new THREE.Color(0xd9d6d0) }, uScale: { value: innerHeight / 2 } },
    vertexShader: `attribute float aSize; attribute float aAlpha; attribute float aRot; varying float vA; varying float vR; uniform float uScale;
      void main(){ vA=aAlpha; vR=aRot; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*mv; gl_PointSize=aSize*uScale/-mv.z; }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 uColor; varying float vA; varying float vR;
      void main(){ vec2 c=gl_PointCoord-0.5; float s=sin(vR), co=cos(vR); c=mat2(co,-s,s,co)*c; vec4 t=texture2D(map,c+0.5); gl_FragColor=vec4(uColor, t.a*vA); }`,
    transparent: true, depthWrite: false,
  });
  smoke.pts = new THREE.Points(sg, sm); smoke.pts.frustumCulled = false; scene.add(smoke.pts);
  for (let i = 0; i < NP; i++) smoke.data.push({ p: new V3(), v: new V3(), life: -rand(0, 6), max: 6, s: 1, r: rand(0, 6), rv: rand(-0.4, 0.4) });
  addEventListener('resize', () => { sm.uniforms.uScale.value = innerHeight / 2; });
  return funnel;
}
function updateSmoke(dt) {
  if (!smoke.pts) return;
  const g = smoke.pts.geometry, P = g.attributes.position, S = g.attributes.aSize, A = g.attributes.aAlpha, R = g.attributes.aRot;
  smoke.data.forEach((d, i) => {
    d.life += dt;
    if (d.life >= d.max) { d.life = 0; d.max = rand(5, 8); d.p.copy(pick(smoke.src)).add(new V3(rand(-0.15, 0.15), 0, rand(-0.15, 0.15))); d.v.set(rand(-0.15, 0.15), rand(1.3, 1.9), rand(-0.2, 0)); d.s = rand(0.9, 1.4); }
    if (d.life < 0) { A.setX(i, 0); return; }
    // 船往 +z 开：相对风把烟往船尾（-z）吹
    d.v.z = lerp(d.v.z, -3.2, damp(0.35, dt)); d.v.y = lerp(d.v.y, 0.5, damp(0.3, dt)); d.v.x += Math.sin(d.life * 1.3 + i) * 0.05 * dt;
    d.p.addScaledVector(d.v, dt); d.r += d.rv * dt;
    const k = d.life / d.max;
    P.setXYZ(i, d.p.x, d.p.y, d.p.z); S.setX(i, d.s * (0.9 + k * 5.5)); A.setX(i, smoothstep(0, 0.08, k) * (1 - smoothstep(0.35, 1, k)) * 0.85); R.setX(i, d.r);
  });
  P.needsUpdate = S.needsUpdate = A.needsUpdate = R.needsUpdate = true;
}

// ============================================================
//  甲板摆设：乒乓球桌、躺椅、花坛、绿植
// ============================================================
function buildPingPong(x, z) {
  const g = new THREE.Group(); g.position.set(x, Y, z); scene.add(g);
  const topTex = canvasTex(548, 305, (gg, w, h) => {
    gg.fillStyle = '#1e4f8c'; gg.fillRect(0, 0, w, h);
    gg.strokeStyle = '#ffffff'; gg.lineWidth = 4; gg.strokeRect(2, 2, w - 4, h - 4);
    gg.lineWidth = 1.5; gg.beginPath(); gg.moveTo(0, h / 2); gg.lineTo(w, h / 2); gg.stroke();
  });
  const top = new THREE.Mesh(new RoundedBoxGeometry(2.74, 0.03, 1.525, 2, 0.008), new THREE.MeshPhysicalMaterial({ map: topTex, roughness: 0.4, clearcoat: 0.3 }));
  top.position.y = 0.745; top.castShadow = true; top.receiveShadow = true; g.add(top);
  const legs = [];
  for (const sx of [-1.1, 1.1]) for (const sz of [-0.6, 0.6]) { const l = new THREE.Mesh(BOX1(), M.dark); l.scale.set(0.05, 0.73, 0.05); l.position.set(sx, 0.365, sz); l.castShadow = true; g.add(l); }
  const frame = new THREE.Mesh(BOX1(), M.dark); frame.scale.set(2.3, 0.05, 0.05); frame.position.set(0, 0.25, 0); g.add(frame);
  const netTexture = canvasTex(256, 32, (gg, w, h) => { gg.clearRect(0, 0, w, h); gg.strokeStyle = 'rgba(20,20,20,0.9)'; gg.lineWidth = 1; for (let i = 0; i < w; i += 4) { gg.beginPath(); gg.moveTo(i, 0); gg.lineTo(i, h); gg.stroke(); } for (let j = 0; j < h; j += 4) { gg.beginPath(); gg.moveTo(0, j); gg.lineTo(w, j); gg.stroke(); } gg.fillStyle = '#fff'; gg.fillRect(0, 0, w, 4); });
  const net = new THREE.Mesh(new THREE.PlaneGeometry(1.83, 0.1525), new THREE.MeshStandardMaterial({ map: netTexture, transparent: true, side: THREE.DoubleSide, alphaTest: 0.1 }));
  net.position.set(0, 0.76 + 0.076, 0); net.rotation.y = Math.PI / 2; g.add(net);
  for (const sz of [-0.92, 0.92]) { const p = new THREE.Mesh(BOX1(), M.dark); p.scale.set(0.03, 0.16, 0.03); p.position.set(0, 0.84, sz); g.add(p); }
  // 球拍 + 球
  const padG = new THREE.CylinderGeometry(0.075, 0.075, 0.012, 24);
  for (const [px, pz, col] of [[-0.8, 0.35, 0xc8262e], [0.9, -0.3, 0x1a1a1a]]) {
    const pd = new THREE.Mesh(padG, mat(col, { roughness: 0.7 })); pd.position.set(px, 0.767, pz); g.add(pd);
    const hd = new THREE.Mesh(BOX1(), M.teak); hd.scale.set(0.1, 0.02, 0.028); hd.position.set(px + 0.11, 0.768, pz + 0.04); hd.rotation.y = 0.4; g.add(hd);
  }
  const pb = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 8), mat(0xffffff, { roughness: 0.4 })); pb.position.set(-0.4, 0.78, -0.2); g.add(pb);
  addCollider(x - 1.42, x + 1.42, Y, Y + 0.9, z - 0.8, z + 0.8);
}
function buildLounger(x, z, rotY) {
  const g = new THREE.Group(); g.position.set(x, Y, z); g.rotation.y = rotY; scene.add(g);
  // 铝框 + 柚木板条 + 软垫（靠背抬起 45°）
  const frameG = gk('lfr', () => new THREE.CylinderGeometry(0.018, 0.018, 1, 8));
  const add = (geo, m, px, py, pz, rx = 0, sx = 1, sy = 1, sz = 1) => { const o = new THREE.Mesh(geo, m); o.position.set(px, py, pz); o.rotation.x = rx; o.scale.set(sx, sy, sz); o.castShadow = true; o.receiveShadow = true; g.add(o); return o; };
  for (const sx of [-0.3, 0.3]) { add(frameG, M.alu, sx, 0.3, 0.25, Math.PI / 2, 1, 1.4, 1); add(frameG, M.alu, sx, 0.15, -0.4, 0, 1, 0.3, 1); add(frameG, M.alu, sx, 0.15, 0.85, 0, 1, 0.3, 1); }
  const seat = add(gk('lseat', () => new RoundedBoxGeometry(0.64, 0.07, 1.3, 2, 0.03)), M.cushionBlue, 0, 0.36, 0.3);
  const back = add(gk('lback', () => new RoundedBoxGeometry(0.64, 0.07, 0.75, 2, 0.03)), M.cushionBlue, 0, 0.6, -0.62, -0.75);
  add(gk('lpil', () => new RoundedBoxGeometry(0.42, 0.09, 0.2, 2, 0.04)), M.cushion, 0, 0.88, -0.86, -0.75);
  const towel = add(gk('ltow', () => new RoundedBoxGeometry(0.4, 0.05, 0.3, 2, 0.02)), M.cushion, 0.05, 0.42, 0.6);
  g.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(g); addCollider(b.min.x, b.max.x, Y, Y + 0.8, b.min.z, b.max.z);
  return { g, seat, back, towel };
}
function buildPlanter(x1, x2, z1, z2, h = 0.55) {
  const w = x2 - x1, d = z2 - z1;
  rbox(w, h, d, 0.05, (x1 + x2) / 2, Y, (z1 + z2) / 2, M.planter);
  addBox(w - 0.16, 0.02, d - 0.16, M.soil, (x1 + x2) / 2, Y + h - 0.06, (z1 + z2) / 2, { cast: false });
  addCollider(x1, x2, Y, Y + h + 1.2, z1, z2);
  // 程序化灌木：一簇簇叶片（InstancedMesh）
  const leafG = gk('leafG', () => { const s = new THREE.Shape(); s.moveTo(0, 0); s.quadraticCurveTo(0.06, 0.12, 0, 0.3); s.quadraticCurveTo(-0.06, 0.12, 0, 0); const g = new THREE.ShapeGeometry(s, 4); g.rotateX(-0.5); return g; });
  const n = Math.round(w * d * (HIGH ? 90 : 40));
  const im = new THREE.InstancedMesh(leafG, M.leaf, n); const im2 = new THREE.InstancedMesh(leafG, M.leaf2, Math.round(n / 2));
  const o = new THREE.Object3D();
  for (let i = 0; i < n; i++) {
    const bx = rand(x1 + 0.15, x2 - 0.15), bz = rand(z1 + 0.15, z2 - 0.15);
    o.position.set(bx, Y + h - 0.05 + rand(0, 0.35), bz); o.rotation.set(rand(-0.6, 0.6), rand(0, TAU), rand(-0.4, 0.4)); o.scale.setScalar(rand(0.8, 1.6)); o.updateMatrix(); im.setMatrixAt(i, o.matrix);
    if (i < im2.count) { o.position.y += 0.15; o.rotation.y += 1; o.updateMatrix(); im2.setMatrixAt(i, o.matrix); }
  }
  im.castShadow = im2.castShadow = HIGH; scene.add(im, im2);
}
async function buildPlants() {
  const tryModel = async (id, o, fallback) => { try { const m = await placeModel(id, o); if (m) return m; } catch (e) { /* 忽略 */ } if (fallback) fallback(); return null; };
  const potFallback = (x, z) => () => { addMesh(new THREE.CylinderGeometry(0.32, 0.26, 0.6, 20), M.planter, x, Y + 0.3, z); addMesh(new THREE.SphereGeometry(0.5, 12, 10), M.leaf, x, Y + 1.0, z); };
  const spots = [[-4.6, 14.1], [-4.6, 20.0], [-12.9, 38.8], [-3.2, 38.8]];
  // 盆栽：模型的“土”有 5 万多面（几乎看不见）→ 换成一片圆盘；盆和叶子做成 InstancedMesh（4 盆 = 2 次绘制）
  let pots = null;
  try {
    pots = await instanceModel('potted_plant_02', spots.map(([x, z]) => ({ x, y: Y, z, rotY: rand(0, 6) })), { height: 1.35, skip: (n) => /dirt/i.test(n) });
  } catch (e) { pots = null; }
  if (pots && pots.parts.length) {
    let dirt = null; pots.src.traverse((m) => { if (m.isMesh && /dirt/i.test(m.name || '')) dirt = m; });
    if (dirt) {
      const b = new THREE.Box3().setFromObject(dirt).applyMatrix4(pots.norm);
      const r = Math.min(b.max.x - b.min.x, b.max.z - b.min.z) / 2;
      const disc = new THREE.CircleGeometry(r * 0.98, 20); disc.rotateX(-Math.PI / 2);
      const dm = dirt.material && !Array.isArray(dirt.material) ? dirt.material : M.soil;
      for (const [x, z] of spots) addMesh(disc, dm, x, Y + b.max.y - 0.01, z, { cast: false });
    }
  } else for (const [x, z] of spots) potFallback(x, z)();
  for (const [x, z] of spots) addCollider(x - 0.36, x + 0.36, Y, Y + 1.3, z - 0.36, z + 0.36);
  // 救生圈：同理两份共用实例
  try { await instanceModel('lifebuoy', [{ x: -13.75, y: Y + 0.35, z: 21.2, rotY: Math.PI / 2 }, { x: -13.75, y: Y + 0.35, z: 31.0, rotY: Math.PI / 2 }], { height: 0.75 }); } catch (e) { /* 忽略 */ }
}

// ============================================================
//  build
// ============================================================
let built = false, mergeInfo = null;
export async function build() {
  if (built) return; built = true;
  const before = new Set(scene.children);
  mats();
  try { buildCourtFloor(); } catch (e) { console.error('篮球场地板', e); }
  try { buildFence(); } catch (e) { console.error('围栏', e); }
  for (const h of HOOPS) { try { buildHoop(h); } catch (e) { console.error('篮架', e); } }
  try { buildNets(); } catch (e) { console.error('球网', e); }
  try { buildScoreboard(); } catch (e) { console.error('记分牌', e); }
  for (const r of RACKS) { try { buildRack(r); } catch (e) { console.error('球架', e); } }
  try { buildRackBalls(); } catch (e) { console.error('球架上的球', e); for (const it of rackBalls) it.mesh.visible = true; }
  try {
    buildBench(-2.35, 15.6, Math.PI / 2); buildBench(-2.35, 34.4, Math.PI / 2);
    buildBench(12.95, 21.0, -Math.PI / 2, 1.8); buildBench(12.95, 29.0, -Math.PI / 2, 1.8);
  } catch (e) { console.error('长凳', e); }
  try { for (const [x, z] of [[FX1 + 0.05, FZ1 + 0.05], [FX2 - 0.05, FZ1 + 0.05], [FX1 + 0.05, FZ2 - 0.05], [FX2 - 0.05, FZ2 - 0.05]]) buildLightMast(x, z, CX, (FZ1 + FZ2) / 2); } catch (e) { console.error('灯杆', e); }
  try { buildTower(); } catch (e) { console.error('滑梯塔', e); }
  try { buildSlide(); } catch (e) { console.error('滑道', e); }
  try { buildFunnel(); } catch (e) { console.error('烟囱', e); }
  try {
    buildPingPong(-7.2, 26.4);
    for (let i = 0; i < 4; i++) buildLounger(-12.6, 23.3 + i * 1.25, -Math.PI / 2);
    buildPlanter(-13.7, -10.9, 12.3, 18.2);
    buildPlanter(-13.7, -11.2, 36.0, 37.9, 0.5);
  } catch (e) { console.error('摆设', e); }
  try { await buildPlants(); } catch (e) { console.error('绿植', e); }
  try { buildBaller(); buildSpectators(); } catch (e) { console.error('NPC', e); }
  // 合并静态装饰（几百个网格 → 几十个）
  await new Promise((r) => setTimeout(r, 0));
  try { mergeInfo = mergeStatic(scene.children.filter((c) => !before.has(c))); } catch (e) { console.error('合并', e); }
  // 夜间灯光
  const l1 = pLight(0xfff2dc, 0, 32, CX, Y + 7.5, 19, { decay: 1.5 });
  const l2 = pLight(0xfff2dc, 0, 32, CX, Y + 7.5, 31, { decay: 1.5 });
  const l3 = pLight(0xffd9b0, 0, 18, TC.x + 2.5, Y + 4, TC.z + 2, { decay: 1.6 });
  onNight((n) => {
    l1.intensity = l2.intensity = n ? 70 : 0; l3.intensity = n ? 22 : 0;
    M.lamp.emissiveIntensity = n ? 6 : 0.05;
    if (smoke.pts) smoke.pts.material.uniforms.uColor.value.set(n ? 0x5a5c66 : 0xd9d6d0);
  });

  // ---- 互动 ----
  for (const r of RACKS) addInteract({ x: r.x + 0.6, y: Y, z: r.z, r: 1.5, label: () => (hold.has ? '放回篮球' : '拿一个篮球'), action: () => (hold.has ? returnBall() : takeBall()) });
  addInteract({ x: CX, y: Y, z: 25, r: 3.0, area: [LX1 - 0.3, LX2 + 0.3, LZ1 + 0.4, LZ2 - 0.4], label: () => (hold.has ? '在这里投篮' : '拿球投篮'), action: enterHoop });
  addInteract({ x: TC.x + 2.2, y: Y, z: TC.z, r: 2.0, label: '爬上滑梯塔，滑下去', action: startSlide });

  // 每帧：区域被剔除（镜头不在附近）时不做 NPC/烟/球网；镜头远时 NPC 降频
  const shown = () => { const r = baller.a && baller.a.root; return !r || !r.parent || r.parent.visible; };
  let npcAcc = 0, sdBelow = false, sdRoots = null;
  const sdFar = new Set(), _sdW = new V3();
  const sdCasters = [];
  const courtC = new V3(CX, Y, (FZ1 + FZ2) / 2);
  onUpdate((dt, t) => {
    updateHold(dt);
    const md = getMode();
    const mine = md === 'hoop' || md === 'slide';
    if (!mine && !shown()) return;
    const far = camera.position.distanceTo(courtC);
    for (const h of HOOPS) {
      if (h.net.amp > 0.002 || far < 30 || md === 'hoop') updateNet(h, dt, t);
      if (h.shake) h.shake = Math.max(0, h.shake - dt * 3);
    }
    // 手机：镜头在 3 层甲板以下（2 层泳池甲板 / 餐厅里抬头看）：NPC 不投影（影子落在 3 层地面上，从下面看不到），
    // 动画隔帧更新（和餐厅、泳池远处的 NPC 错开帧）
    const below = !HIGH && !mine && camera.position.y < Y - 0.3;
    if (!HIGH && !sdRoots) sdRoots = [baller.a && baller.a.root, baller.ball, ...spectators.map((x) => x.root)].filter(Boolean);   // 只建一次（每帧不分配）
    if (below !== sdBelow) {
      sdBelow = below;
      if (below) { sdCasters.length = 0; for (const r of sdRoots) if (r) r.traverse((o) => { if (o.isMesh && o.castShadow) { sdCasters.push(o); o.castShadow = false; } }); } else for (const o of sdCasters) o.castShadow = true;
    }
    // 手机：从下面看时，离镜头 40m 以上的人（只露出一点点）不画
    if (sdRoots) {
      const cp = camera.position;
      for (let i = 0; i < sdRoots.length; i++) {
        const r = sdRoots[i]; if (!r.parent) continue;
        _sdW.setFromMatrixPosition(r.matrixWorld);
        const far = below && _sdW.distanceToSquared(cp) > 1600;
        if (far && r.visible) { r.visible = false; sdFar.add(r); } else if (!far && sdFar.has(r)) { r.visible = true; sdFar.delete(r); }
      }
    }
    npcAcc += dt;
    const sdUpd = below ? ((world.tick | 0) % 2 === 0 || npcAcc > 0.12) : (far < 45 || mine || npcAcc > 0.12);
    // 手机：这一帧 NPC 没更新 → 整个人（含骨骼）跳过位置矩阵重算
    if (sdRoots) for (let i = 0; i < sdRoots.length; i++) freezeTree(sdRoots[i], !sdUpd);
    if (sdUpd) {
      const d = npcAcc; npcAcc = 0;
      try { updateBaller(d, t); } catch (e) { /* NPC 出错不影响玩家 */ }
      for (const n of spectators) n.update(d, t);
    }
    updateSmoke(dt);
  });
}

// ---- 观众 ----
const spectators = [];
function buildSpectators() {
  // 长凳上看球的女生（坐着说话）
  const a = createAvatar({ female: true, hairStyle: 'Long', shirt: 0xf4f0e6, pants: 0x3a6fa8, hair: 0x3a2618, skin: 0xe0ac7e, shoes: 0xffffff });
  scene.add(dyn(noEyeShadow(a).root)); a.play('sitTalk');
  seatNPC(a, new V3(-2.35 + 0.05, Y + 0.46, 34.0), Math.PI / 2);
  addCollider(-2.1, -1.55, Y, Y + 1.2, 33.72, 34.28);   // 伸出长凳的腿：玩家不会从她腿上穿过去
  spectators.push({ root: a.root, update: (dt) => a.update(dt, { speed: 0 }) });
  // 滑梯塔下的救生员
  const g = createAvatar({ shirt: 0xd8262e, pants: 0xf2c94c, hairStyle: 'SimpleParted', cap: 0xd8262e, skin: 0xf2c9a0, shoes: 0x222222 });
  scene.add(dyn(noEyeShadow(g).root)); g.root.position.set(TC.x + 2.6, Y, TC.z - 1.9); g.root.rotation.y = 0.9; g.play('idleArms');
  addCollider(TC.x + 2.6 - NPC_R, TC.x + 2.6 + NPC_R, Y, Y + 1.8, TC.z - 1.9 - NPC_R, TC.z - 1.9 + NPC_R);   // 站着不动的救生员：玩家穿不过去
  let wt = 3;
  spectators.push({ root: g.root, update: (dt) => {
    g.update(dt, { speed: 0 });
    wt -= dt;
    if (wt < 0) { wt = rand(6, 11); if (Math.hypot(player.pos.x - g.root.position.x, player.pos.z - g.root.position.z) < 6 && getMode() === 'walk') { g.play('wave'); setTimeout(() => g.play('idleArms'), 1800); } }
  } });
}

// ---- 测试接口 ----
export const test = {
  hoopS, slideS, hold, score, HOOPS, baller, OBST, get slideCurve() { return slideCurve; }, get mergeInfo() { return mergeInfo; }, takeBall, enterHoop, hoopShoot, exitHoop, startSlide,
  get power() { return hoopPower(); },
  /** 把绿区正中对准：返回 true 表示出手 */
  perfect() { return hoopShoot(0.5); },
};

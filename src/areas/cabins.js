// ============================================================
//  areas/cabins.js —— 1 层客房区
//   走廊（拼花地板 + 地毯长条 + 护墙板 + 壁灯 + 挂画）
//   6 间海景客房 8011–8016（8012 = 你的房间）：落地窗 + 私人小阳台
//   软包大床、分层床品、床头柜台灯、梳妆台 + 镜子、休闲椅、衣柜、窗帘、磨砂玻璃卫浴
//   玩法：床 → 躺下盖被 → 黑屏 → 昼夜切换 → 起床；窗帘开合；房间灯开关
// ============================================================
import {
  THREE, V3, scene, camera, world, HIGH, addCollider, addInteract, pbr, mat, canvasTex, placeModel,
  onUpdate, onNight, pLight, boxGeo, planeGeo, clamp, lerp, damp, easeInOut, FONT,
  registerMode, setMode, getMode, raycaster, IS_TOUCH,
} from '../core.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { player, avatar, actions, wait, tween, cam, followCam } from '../player.js';
import { calibration } from '../avatar.js';
import { check, toast, $, showMini, hideMini, setPrompt, promptState } from '../ui.js';
import { rebuildTouchButtons } from '../input.js';
import { sfx } from '../audio.js';
import { setNight } from '../env.js';

// ---------- 尺寸（米） ----------
const XI = 2.2;            // 客房内侧墙面 |x|（走廊墙 x=±2.0..±2.2）
const XG = 11.6;           // 落地窗 |x|
const XE = 13.9;           // 船舷 |x|（阳台栏杆）
const UG = XG - XI;        // 房间进深 9.4
const HC = 3.2;            // 客房吊顶
const HCOR = 3.0;          // 走廊吊顶
const HW = 3.3;            // 墙高（吊顶以上看不见）
const FY = 0.035;          // 地毯面高度
const ZR = [[6.125, 17.3], [17.5, 28.6], [28.8, 39.8]];
const DV0 = 1.2, DV1 = 2.2, DH = 2.2;   // 房门（房间局部 v 坐标）与门高
const TAU = Math.PI * 2;

// 每间房的配色
const SCHEMES = {
  8011: { name: '海军蓝', carpet: 0x7d8190, accent: 0x263a5e, base: 0x1f2b44, curtain: 0x2e4266, runner: 0xc39a4a, chair: 0xffffff, rug: ['#2b3a57', '#c7a35a', '#3a4b6b'], art: ['#1d3557', '#457b9d', '#f1c27d', '#a8dadc', '#e9d8a6'], vase: 0x1f3b63 },
  8012: { name: '暖沙青', carpet: 0xbba88c, accent: 0x2f6f73, base: 0x23484b, curtain: 0x3f7f80, runner: 0x2f6f73, chair: 0xffffff, rug: ['#d8c8ab', '#2f6f73', '#b79f7c'], art: ['#f4a259', '#5b8e7d', '#f4e285', '#8cb369', '#bc4b51'], vase: 0x2f6f73 },
  8013: { name: '玫瑰奶油', carpet: 0xb8a69c, accent: 0xb88a80, base: 0x7d5a55, curtain: 0xc9968a, runner: 0x9b6a62, chair: 0xf0dcd4, rug: ['#e3d3c6', '#b88a80', '#cdb6a6'], art: ['#e8a598', '#f6d6ad', '#ffffff', '#c97c5d', '#8d5a4a'], vase: 0xd9b8a8 },
  8014: { name: '森林绿', carpet: 0x8c8b7b, accent: 0x3f5b47, base: 0x2b3b30, curtain: 0x56704c, runner: 0xb48a3c, chair: 0xe8e2d2, rug: ['#4a5d4c', '#c9b27c', '#6f7f63'], art: ['#2d6a4f', '#95d5b2', '#f2e8cf', '#d8a25e', '#40916c'], vase: 0x3f5b47 },
  8015: { name: '炭灰赭石', carpet: 0x6e6a66, accent: 0x4a4a50, base: 0x2a2a2e, curtain: 0xa8743a, runner: 0xc8892f, chair: 0xd9cbb5, rug: ['#3b3b40', '#c8892f', '#5a5a60'], art: ['#e76f51', '#264653', '#f4a261', '#e9c46a', '#2a9d8f'], vase: 0xc8892f },
  8016: { name: '海洋蓝', carpet: 0x9aa3a8, accent: 0x355d7e, base: 0x22394d, curtain: 0x4f7896, runner: 0x355d7e, chair: 0xffffff, rug: ['#cfd8dc', '#355d7e', '#9fb3c1'], art: ['#0077b6', '#90e0ef', '#caf0f8', '#ffd166', '#03045e'], vase: 0x355d7e },
};

// ---------- 小工具 ----------
const GC = {};
const gk = (k, f) => GC[k] || (GC[k] = f());
/** 按法线方向做“盒子投影”米制 UV（圆角盒、挤出体等通用） */
function boxUV(g) {
  const p = g.attributes.position, n = g.attributes.normal;
  if (!n) g.computeVertexNormals();
  const nn = g.attributes.normal;
  const uv = g.attributes.uv || new THREE.BufferAttribute(new Float32Array(p.count * 2), 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(nn.getX(i)), ay = Math.abs(nn.getY(i)), az = Math.abs(nn.getZ(i));
    if (ax >= ay && ax >= az) uv.setXY(i, p.getZ(i), p.getY(i));
    else if (ay >= az) uv.setXY(i, p.getX(i), p.getZ(i));
    else uv.setXY(i, p.getX(i), p.getY(i));
  }
  g.setAttribute('uv', uv);
  return g;
}
function rbox(w, h, d, r = 0.02, seg = 2) {
  const rr = Math.max(0.001, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001));
  // 小圆角（< 2.5 cm）只用 1 段：看起来是倒角，面数从 300 降到 108
  const sg = !HIGH || rr < 0.025 ? 1 : Math.min(seg, 2);
  return gk(`rb${w.toFixed(3)},${h.toFixed(3)},${d.toFixed(3)},${rr.toFixed(3)},${sg}`, () => boxUV(new RoundedBoxGeometry(w, h, d, sg, rr)));
}
const bx = (w, h, d) => gk(`b${w.toFixed(3)},${h.toFixed(3)},${d.toFixed(3)}`, () => boxGeo(w, h, d));
// 圆柱：细的（半径 < 3 cm）最多 8 段，其余最多 24 段
const cyl = (rt, rb, h, seg = 16, open = false) => {
  const s = Math.min(Math.max(rt, rb) < 0.03 ? 8 : 24, HIGH ? seg : Math.max(6, seg >> 1));
  return gk(`c${rt},${rb},${h},${s},${open}`, () => new THREE.CylinderGeometry(rt, rb, h, s, 1, open));
};
/** 筒灯铜圈：一圈短圆管 + 朝下的环面（64 面，原来圆环 288 面） */
function dlTrim() {
  const a = new THREE.CylinderGeometry(0.092, 0.092, 0.014, 16, 1, true);
  const b = new THREE.RingGeometry(0.074, 0.092, 16).rotateX(Math.PI / 2); b.translate(0, -0.007, 0);
  return mergeGeometries([a.toNonIndexed(), b.toNonIndexed()]);
}
/** 新建网格；x,y,z 为父级里的中心点 */
function part(geo, m, x, y, z, o = {}) {
  const me = new THREE.Mesh(geo, m);
  me.position.set(x, y, z);
  if (o.order) me.rotation.order = o.order;
  if (o.rx) me.rotation.x = o.rx; if (o.ry) me.rotation.y = o.ry; if (o.rz) me.rotation.z = o.rz;
  me.castShadow = !!o.cast; me.receiveShadow = o.receive !== false;
  (o.parent || defParent).add(me);
  if (o.cam) world.camBlockers.push(me);
  if (o.walk) world.walkables.push(me);
  return me;
}
/** 盒子（y 为底面）；o.r 圆角半径 */
function blk(w, h, d, m, x, yb, z, o = {}) { return part(o.r ? rbox(w, h, d, o.r, o.seg || 2) : bx(w, h, d), m, x, yb + h / 2, z, o); }
let defParent = scene;     // part() 默认父级（走廊 / 船体部件各自放进自己的组，便于合并与隐藏）

// ---------- 静态网格合并：同材质的静态小件合成一个网格，大幅减少 draw call ----------
const KEEP = new WeakSet();   // 动态物体（门扇、窗帘、被子……）及其子孙不合并
const keep = (o) => { KEEP.add(o); return o; };
const _inv = new THREE.Matrix4(), _rel = new THREE.Matrix4();
function bake(root) {
  try {
    root.updateMatrixWorld(true);
    _inv.copy(root.matrixWorld).invert();
    const camSet = new Set(world.camBlockers), walkSet = new Set(world.walkables);
    const bins = new Map();
    const visit = (o) => {
      if (o !== root && KEEP.has(o)) return;
      for (const c of o.children.slice()) visit(c);
      if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o === root) return;
      const m = o.material;
      if (!m || Array.isArray(m) || m.vertexColors || o.renderOrder !== 0 || !o.visible || o.morphTargetInfluences || walkSet.has(o) || o.children.length) return;
      _rel.multiplyMatrices(_inv, o.matrixWorld);
      if (_rel.determinant() < 0) return;
      const cb = camSet.has(o);
      const key = `${m.uuid}|${o.castShadow}|${o.receiveShadow}|${cb}`;
      let b = bins.get(key);
      if (!b) bins.set(key, (b = { m, cast: o.castShadow, rec: o.receiveShadow, cam: cb, list: [] }));
      b.list.push(o);
    };
    visit(root);
    const dead = new Set();
    for (const b of bins.values()) {
      if (b.list.length < 2) continue;
      const geos = [];
      for (const o of b.list) {
        let g = o.geometry.clone();
        for (const k of Object.keys(g.attributes)) {
          if (k !== 'position' && k !== 'normal' && k !== 'uv') { g.deleteAttribute(k); continue; }
          const a = g.attributes[k];
          if (a.isInterleavedBufferAttribute || a.normalized || !(a.array instanceof Float32Array)) {
            const s = a.itemSize, arr = new Float32Array(a.count * s), get = ['getX', 'getY', 'getZ', 'getW'];
            for (let i = 0; i < a.count; i++) for (let j = 0; j < s; j++) arr[i * s + j] = a[get[j]](i);
            g.setAttribute(k, new THREE.BufferAttribute(arr, s));
          }
        }
        g.morphAttributes = {};
        if (!g.attributes.normal) g.computeVertexNormals();
        if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
        if (!g.index) { const n = g.attributes.position.count; const ix = new (n > 65535 ? Uint32Array : Uint16Array)(n); for (let i = 0; i < n; i++) ix[i] = i; g.setIndex(new THREE.BufferAttribute(ix, 1)); }
        g.clearGroups();
        _rel.multiplyMatrices(_inv, o.matrixWorld);
        g.applyMatrix4(_rel);
        geos.push(g);
      }
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, b.m);
      mesh.castShadow = b.cast; mesh.receiveShadow = b.rec;
      root.add(mesh);
      if (b.cam) world.camBlockers.push(mesh);
      for (const o of b.list) { o.parent && o.parent.remove(o); dead.add(o); }
    }
    if (dead.size) for (let i = world.camBlockers.length - 1; i >= 0; i--) if (dead.has(world.camBlockers[i])) world.camBlockers.splice(i, 1);
  } catch (e) { console.warn('客房网格合并失败（不影响游戏）', e); }
}
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
async function tryModel(id, o) { try { return await placeModel(id, o); } catch (e) { console.warn('客房模型失败', id, e); return null; } }

// ---------- 材质 ----------
const M = {};
function physFrom(base, o) {
  return new THREE.MeshPhysicalMaterial({ map: base.map, normalMap: base.normalMap, normalScale: base.normalScale, roughnessMap: base.roughnessMap, color: base.color.clone(), roughness: 0.7, metalness: 0, ...o });
}
function makeMaterials() {
  // 墙面：米色织物墙布（linen 纹理染色）；天花：白色 + 微弱自发光（模拟灯光反射，避免发灰）
  M.plaster = pbr('linen', { color: 0xeadcc4, tile: 0.9, roughness: 0.95, normalScale: 0.6 });
  M.corWall = pbr('linen', { color: 0xe4d2b4, tile: 0.9, roughness: 0.95, normalScale: 0.6 });
  M.ceiling = pbr('linen', { color: 0xf6f2ea, tile: 2.5, roughness: 1, normalScale: 0.2, emissive: 0x3b362f });
  M.ceilOut = pbr('plaster', { color: 0xf8f6f1, tile: 3, roughness: 1 });
  M.panel = pbr('wallpanel', { tile: 3.0 });
  M.panelCor = pbr('wallpanel', { tile: 2.0 });
  M.dark = pbr('darkwood', { tile: 1, roughness: 0.85 });
  M.lacq = physFrom(pbr('darkwood', { tile: 1 }), { roughness: 0.55, clearcoat: 0.7, clearcoatRoughness: 0.18 });
  M.oak = pbr('floorwood', { tile: 3.4, color: 0xd9c2a4, roughness: 0.9 });
  M.parquet = pbr('floorwood', { tile: 3.4, roughness: 0.75 });
  M.brass = pbr('metal', { color: 0xd8b26a, metalness: 1, roughness: 0.42, tile: 1 });
  M.brassPol = mat(0xe0bd78, { metalness: 1, roughness: 0.2 });
  M.chrome = pbr('metal', { color: 0xf2f2f2, metalness: 1, roughness: 0.18, tile: 1 });
  M.bronze = mat(0x2c2a28, { metalness: 0.7, roughness: 0.38 });
  M.black = mat(0x141416, { roughness: 0.5 });
  M.linen = pbr('linen', { tile: 0.4, color: 0xfbf8f2, side: THREE.DoubleSide });
  M.sheet = pbr('linen', { tile: 0.4, color: 0xf4f1ea });
  M.mattress = pbr('linen', { tile: 0.4, color: 0xefebe3 });
  M.leather = pbr('leather', { tile: 0.4, color: 0xb8885f, roughness: 0.8 });
  M.marble = physFrom(pbr('marble', { tile: 1.5 }), { roughness: 0.35, clearcoat: 0.5, clearcoatRoughness: 0.1 });
  M.marbleFloor = pbr('marble', { tile: 1.2, roughness: 0.6 });
  M.ceramic = new THREE.MeshPhysicalMaterial({ color: 0xfafafa, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06 });
  M.glass = new THREE.MeshPhysicalMaterial({ color: 0xd7ecf2, transparent: true, opacity: 0.13, roughness: 0.03, metalness: 0, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.6 });
  // 长虹玻璃（竖向凹槽的磨砂玻璃）：条纹贴图 + 法线条纹
  const flute = canvasTex(256, 8, (c, W, H) => {
    for (let x = 0; x < W; x++) { const k = 0.5 + 0.5 * Math.cos((x / W) * TAU * 8); const v = Math.round(214 + 34 * k); c.fillStyle = `rgb(${v},${v},${v - 4})`; c.fillRect(x, 0, 1, H); }
  });
  flute.repeat.set(1 / 0.36, 1);
  const fluteN = canvasTex(256, 8, (c, W, H) => {
    for (let x = 0; x < W; x++) { const s = Math.sin((x / W) * TAU * 8); const r = Math.round(128 + 110 * s); c.fillStyle = `rgb(${r},128,255)`; c.fillRect(x, 0, 1, H); }
  }, { linear: true });
  fluteN.repeat.set(1 / 0.36, 1);
  M.frost = new THREE.MeshPhysicalMaterial({ color: 0xf4f1ea, map: flute, normalMap: fluteN, transparent: true, opacity: 0.82, roughness: 0.35, metalness: 0, depthWrite: false, side: THREE.DoubleSide, clearcoat: 0.6, clearcoatRoughness: 0.2 });
  M.screen = new THREE.MeshPhysicalMaterial({ color: 0xeef3f3, transparent: true, opacity: 0.86, roughness: 0.6, depthWrite: false, side: THREE.DoubleSide });
  M.hullWhite = mat(0xf4f3ef, { roughness: 0.35, metalness: 0.05 });
  M.teakRail = pbr('teak', { tile: 1.5, color: 0xd8b08a, roughness: 0.6 });
  M.plantLeaf = mat(0x3d6b35, { roughness: 0.7, side: THREE.DoubleSide });
  M.plantLeaf2 = mat(0x557f3e, { roughness: 0.7, side: THREE.DoubleSide });
  M.soil = mat(0x3a2a1e, { roughness: 1 });
  M.towel = pbr('fabric', { tile: 0.3, color: 0xf7f3ea });
  M.water = new THREE.MeshPhysicalMaterial({ color: 0xbfe3ea, transparent: true, opacity: 0.35, roughness: 0.05, depthWrite: false });
  // 走廊灯（常亮）
  M.corLight = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff0d6, emissiveIntensity: 2 });
  M.corCove = new THREE.MeshBasicMaterial({ color: 0xffdcaa, toneMapped: false });
  M.sconce = new THREE.MeshStandardMaterial({ color: 0xfff6e8, emissive: 0xffc98a, emissiveIntensity: 1.6, roughness: 0.4, side: THREE.DoubleSide });
  M.balcLight = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff0d6, emissiveIntensity: 1.2 });
  M.vaseCor = new THREE.MeshPhysicalMaterial({ color: 0x1f3b63, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08 });
  M.cushion = pbr('fabric', { tile: 0.4, color: 0xefe9dc });
  M.matBoard = mat(0xf3efe6, { roughness: 0.9 });
  M.mirror = new THREE.MeshStandardMaterial({ color: 0xdfe8ec, metalness: 1, roughness: 0.04 });
}
const fab = (color, tile = 0.5) => pbr('fabric', { tile, color });

// ---------- 程序化贴图 ----------
function rugTex(cols, w, h, seed, style = 0) {
  const r = rng(seed);
  const t = canvasTex(512, Math.round(512 * h / w), (g, W, H) => {
    g.fillStyle = cols[0]; g.fillRect(0, 0, W, H);
    // 羊毛杂色
    for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '255,255,255' : '0,0,0'},${0.03 + r() * 0.04})`; g.fillRect(r() * W, r() * H, 2, 2); }
    const b = W * 0.06;
    g.strokeStyle = cols[1]; g.lineWidth = W * 0.018; g.strokeRect(b, b, W - b * 2, H - b * 2);
    g.lineWidth = W * 0.006; g.strokeRect(b * 1.6, b * 1.6, W - b * 3.2, H - b * 3.2);
    g.save(); g.beginPath(); g.rect(b * 1.9, b * 1.9, W - b * 3.8, H - b * 3.8); g.clip();
    g.strokeStyle = cols[2]; g.lineWidth = W * 0.004;
    const s = W * (style ? 0.09 : 0.12);
    for (let y = -H; y < H * 2; y += s) for (let x = -W; x < W * 2; x += s) {
      g.beginPath();
      if (style) { g.arc(x, y, s * 0.42, 0, TAU); } else { g.moveTo(x, y - s / 2); g.lineTo(x + s / 2, y); g.lineTo(x, y + s / 2); g.lineTo(x - s / 2, y); g.closePath(); }
      g.stroke();
    }
    g.restore();
  });
  t.repeat.set(1 / w, 1 / h);
  return t;
}
function paintingTex(pal, seed) { return canvasTex(512, 300, (g, W, H) => drawPainting(g, W, H, pal, seed)); }
/**
 * 画作图集：一个房间（或走廊）的所有画画在同一张画布上，共用一个材质 → 合并后只要一次绘制
 */
let ATL = null;
function newAtlas(slots) {
  const cols = 2, rows = Math.ceil(slots / cols), W = 1024, H = rows * 300;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return { c, g: c.getContext('2d'), tex, cols, rows, W, H, n: 0, slots: cols * rows, mat: new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75 }) };
}
/** 返回画面几何体 + 材质（图集满了就退回单独贴图） */
function paintingPart(w, h, pal, seed) {
  if (!ATL || ATL.n >= ATL.slots) return [new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: paintingTex(pal, seed), roughness: 0.75 })];
  const A = ATL, i = A.n++, cx = i % A.cols, cy = Math.floor(i / A.cols);
  A.g.save(); A.g.translate(cx * 512, cy * 300); A.g.beginPath(); A.g.rect(0, 0, 512, 300); A.g.clip();
  drawPainting(A.g, 512, 300, pal, seed); A.g.restore();
  A.tex.needsUpdate = true;
  const geo = new THREE.PlaneGeometry(w, h), uv = geo.attributes.uv, pad = 4;   // 内缩 4px，防止 mipmap 串色
  const u0 = (cx * 512 + pad) / A.W, u1 = (cx * 512 + 512 - pad) / A.W;
  const v0 = 1 - (cy * 300 + 300 - pad) / A.H, v1 = 1 - (cy * 300 + pad) / A.H;
  for (let k = 0; k < uv.count; k++) uv.setXY(k, lerp(u0, u1, uv.getX(k)), lerp(v0, v1, uv.getY(k)));
  return [geo, A.mat];
}
function drawPainting(g, W, H, pal, seed) {
  const r = rng(seed);
  {
    const sky = g.createLinearGradient(0, 0, 0, H * 0.6);
    sky.addColorStop(0, pal[1]); sky.addColorStop(1, pal[2]);
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    g.fillStyle = pal[3]; g.globalAlpha = 0.9; g.beginPath(); g.arc(W * (0.25 + r() * 0.5), H * (0.3 + r() * 0.15), H * 0.13, 0, TAU); g.fill();
    g.globalAlpha = 1;
    for (let i = 0; i < 9; i++) {
      const y = H * (0.55 + i * 0.05);
      g.fillStyle = [pal[0], pal[4], pal[1]][i % 3]; g.globalAlpha = 0.75;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= W; x += 16) g.lineTo(x, y + Math.sin(x * 0.02 + i + r() * 0.3) * 6);
      g.lineTo(W, H); g.lineTo(0, H); g.fill();
    }
    g.globalAlpha = 0.18;
    for (let i = 0; i < 260; i++) { g.strokeStyle = r() < 0.5 ? '#fff' : '#000'; g.lineWidth = 1 + r() * 2; const x = r() * W, y = r() * H; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 6 + r() * 18, y + (r() - 0.5) * 3); g.stroke(); }
    g.globalAlpha = 1;
  }
}
function plateTex(num, mine) {
  return canvasTex(256, mine ? 200 : 128, (g, W, H) => {
    const gr = g.createLinearGradient(0, 0, W, H);
    gr.addColorStop(0, mine ? '#f6d68c' : '#d9b979'); gr.addColorStop(0.5, mine ? '#fff0c2' : '#f1dca6'); gr.addColorStop(1, mine ? '#c9963e' : '#b58d4a');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(80,50,10,.55)'; g.lineWidth = 4; g.strokeRect(8, 8, W - 16, H - 16);
    g.fillStyle = '#3a2a12'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `bold ${mine ? 76 : 70}px ${FONT}`; g.fillText(String(num), W / 2, mine ? H * 0.38 : H / 2 + 2);
    if (mine) { g.font = `bold 40px ${FONT}`; g.fillStyle = '#7a2e12'; g.fillText('★ 你的房间', W / 2, H * 0.76); }
  });
}
function signTex(lines) {
  return canvasTex(1024, 220, (g, W, H) => {
    g.fillStyle = '#1e2a3a'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#d8b26a'; g.lineWidth = 6; g.strokeRect(10, 10, W - 20, H - 20);
    g.fillStyle = '#e9d29a'; g.font = `bold 52px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('客房  8011 – 8016', W / 2, 62);
    // 下排：左右两半各一组房号，中间一条细分隔线；字号按宽度自动缩小，保证不重叠
    g.fillStyle = 'rgba(216,178,106,.55)'; g.fillRect(W / 2 - 2, 112, 4, 80);
    g.fillRect(40, 104, W - 80, 3);
    g.fillStyle = '#ffffff'; g.textAlign = 'center';
    const half = W / 2 - 70;
    for (let i = 0; i < 2; i++) {
      let fs = 54; g.font = `bold ${fs}px ${FONT}`;
      while (g.measureText(lines[i]).width > half && fs > 24) { fs -= 2; g.font = `bold ${fs}px ${FONT}`; }
      g.fillText(lines[i], i ? W * 0.75 : W * 0.25, 156);
    }
  });
}
function matTex() {
  return canvasTex(512, 256, (g, W, H) => {
    g.fillStyle = '#3c2f25'; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(255,220,170,${Math.random() * 0.06})`; g.fillRect(Math.random() * W, Math.random() * H, 2, 2); }
    g.strokeStyle = '#c9a35a'; g.lineWidth = 6; g.strokeRect(16, 16, W - 32, H - 32);
    g.fillStyle = '#e9cf91'; g.font = `bold 72px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('欢迎回来', W / 2, H / 2);
  });
}

// ---------- 特殊几何 ----------
/** 枕头：球体推成“方中带鼓、边缘变薄”的形状 */
function pillowGeo(w, h, d) {
  return gk(`pil${w},${h},${d}`, () => {
    const g = new THREE.SphereGeometry(1, HIGH ? 22 : 14, HIGH ? 14 : 10);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const sx = Math.sign(x) * Math.pow(Math.abs(x), 0.4), sz = Math.sign(z) * Math.pow(Math.abs(z), 0.4);
      const edge = Math.max(Math.abs(sx), Math.abs(sz));
      p.setXYZ(i, sx * w / 2, y * (1 - 0.78 * Math.pow(edge, 2.5)) * h / 2, sz * d / 2);
    }
    g.computeVertexNormals();
    return boxUV(g);
  });
}
/** 被子类布料：pts(a,b) 返回 [u, y, v]，生成 SA×SB 网格，update 时重写顶点 */
function clothMesh(SA, SB, m, parent, panels = 1) {
  // panels>1：几片布合在一个网格里（一次绘制）；fn(a, b, k) 的 k 是第几片
  const one = new THREE.PlaneGeometry(1, 1, SA, SB);
  const g = panels > 1 ? mergeGeometries(Array.from({ length: panels }, () => one.clone())) : one;
  const mesh = new THREE.Mesh(g, m); mesh.castShadow = false; mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  parent.add(mesh);
  const p = g.attributes.position, per = one.attributes.position.count;
  const ab = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { ab[i * 3] = p.getX(i) + 0.5; ab[i * 3 + 1] = p.getY(i) + 0.5; ab[i * 3 + 2] = Math.floor(i / per); }
  mesh.userData.ab = ab;
  return mesh;
}
function writeCloth(mesh, fn) {
  const g = mesh.geometry, p = g.attributes.position, uv = g.attributes.uv, ab = mesh.userData.ab;
  for (let i = 0; i < p.count; i++) {
    const q = fn(ab[i * 3], ab[i * 3 + 1], ab[i * 3 + 2]);
    p.setXYZ(i, q[0], q[1], q[2]); uv.setXY(i, q[3] ?? q[2], q[4] ?? q[0]);
  }
  p.needsUpdate = true; uv.needsUpdate = true;
  // 包围盒也要重算：射线检测（镜头遮挡）先测包围盒，旧的盒子会让拉上的窗帘“挡不住”镜头
  g.computeVertexNormals(); g.computeBoundingSphere(); g.computeBoundingBox();
}
/** 圆角边缘下垂：e=越过床沿的距离 → [外移, 下垂] */
function fold(e, r = 0.07) {
  const arc = r * Math.PI / 2;
  if (e <= arc) { const th = e / r; return [r * Math.sin(th), r * (1 - Math.cos(th))]; }
  return [r + (e - arc) * 0.05, r + (e - arc)];
}

// ---------- 房间数据 ----------
export const rooms = [];
let night = false;
let sleeping = false;
const corridor = { lights: [] };
let roomLight = null, lampLight = null;
let activeRoom = null, lightFade = 0;

function mkRoom(s, za, zb, num) {
  const L = zb - za;
  const R = {
    s, za, zb, L, num, mine: num === 8012, sc: SCHEMES[num],
    lightsOn: true, level: 1, curtK: 0, curtTarget: 0, doorK: 0, slideK: 0, doorOpen: false,
    Vb: L - 2.5, mats: {}, lamps: [], dyn: {},
  };
  R.g = new THREE.Group();
  R.g.position.set(s * XI, 0, s > 0 ? za : zb);
  R.g.rotation.y = s > 0 ? 0 : Math.PI;
  scene.add(R.g); R.g.updateMatrixWorld(true);
  R.gd = new THREE.Group(); R.gd.position.copy(R.g.position); R.gd.rotation.copy(R.g.rotation); scene.add(R.gd);
  // 窗户组（落地窗、推拉门、窗帘）：常显，从海上看得到；房间内部隐藏时用“室内假景”贴片代替
  R.gw = new THREE.Group(); R.gw.position.copy(R.g.position); R.gw.rotation.copy(R.g.rotation); scene.add(R.gw);
  R.W = (u, y, v) => new V3(s * (XI + u), y, s > 0 ? za + v : zb - v);
  R.wx = (u) => s * (XI + u);
  R.wz = (v) => (s > 0 ? za + v : zb - v);
  R.yaw = (a) => a + (s > 0 ? 0 : Math.PI);
  R.col = (u1, u2, v1, v2, y1 = 0, y2 = 2.2) => { const a = R.W(u1, y1, v1), b = R.W(u2, y2, v2); return addCollider(a.x, b.x, y1, y2, a.z, b.z); };
  R.doorW = R.W(-0.1, 0, (DV0 + DV1) / 2);
  // 房间自己的灯光材质（开关灯只影响这一间）
  R.mats.down = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff0d6, emissiveIntensity: 2 });
  R.mats.shade = new THREE.MeshStandardMaterial({ color: 0xf6eddc, emissive: 0xffbf73, emissiveIntensity: 1, roughness: 0.85, side: THREE.DoubleSide });
  R.mats.bulb = new THREE.MeshBasicMaterial({ color: 0xffe2b0 });
  R.mats.cove = new THREE.MeshBasicMaterial({ color: 0xffd9a0, toneMapped: false });
  R.mats.bath = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xf4f7ff, emissiveIntensity: 1.2 });
  R.mats.base = fab(R.sc.base, 0.5);
  R.mats.accent = fab(R.sc.accent, 0.5);
  R.mats.runner = pbr('fabric', { tile: 0.5, color: R.sc.runner, side: THREE.DoubleSide });
  // 窗帘用浅色亚麻纹理染色（fabric 底色太深，染出来发灰）
  R.mats.curtain = pbr('linen', { tile: 0.7, color: R.sc.curtain, side: THREE.DoubleSide, roughness: 0.95, normalScale: 0.7 }).clone();
  // 每间房自己的吊顶材质：开灯时有暖色补光，关灯明显变暗
  R.mats.ceil = pbr('plaster', { color: 0xfaf6ee, tile: 3, roughness: 1 }).clone();
  R.mats.ceil.emissive = new THREE.Color(0x4d4438);
  R.mats.carpet = pbr('carpet', { tile: 0.6, color: R.sc.carpet });
  R.mats.vase = new THREE.MeshPhysicalMaterial({ color: R.sc.vase, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08 });
  rooms.push(R);
  return R;
}

// ============================================================
//  走廊
// ============================================================
const corG = new THREE.Group(); corG.name = 'cabinsCorridor';
const shellG = new THREE.Group(); shellG.name = 'cabinsShell';
function buildCorridor() {
  scene.add(corG); defParent = corG; ATL = newAtlas(16);
  try { buildCorridorInner(); } finally { defParent = scene; ATL = null; }
}
function buildCorridorInner() {
  const z1 = ZR[0][0], z2 = ZR[2][1], len = z2 - z1, zc = (z1 + z2) / 2;
  // 拼花地板 + 地毯长条
  part(planeGeo(4.0, len).rotateX(-Math.PI / 2), M.parquet, 0, FY, zc, { walk: true });
  const runTex = canvasTex(256, 256, (g, W, H) => {
    g.fillStyle = '#20304a'; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 1400; i++) { g.fillStyle = `rgba(255,255,255,${Math.random() * 0.05})`; g.fillRect(Math.random() * W, Math.random() * H, 2, 2); }
    g.fillStyle = '#c9a35a'; g.fillRect(10, 0, 8, H); g.fillRect(W - 18, 0, 8, H);
    g.fillStyle = '#8f2f3a'; g.fillRect(24, 0, 4, H); g.fillRect(W - 28, 0, 4, H);
    g.strokeStyle = 'rgba(201,163,90,.55)'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(W / 2, 30); g.lineTo(W - 70, H / 2); g.lineTo(W / 2, H - 30); g.lineTo(70, H / 2); g.closePath(); g.stroke();
    g.beginPath(); g.arc(W / 2, H / 2, 26, 0, TAU); g.stroke();
  });
  runTex.repeat.set(1 / 2.5, 1 / 2.5);
  const runMat = new THREE.MeshStandardMaterial({ map: runTex, roughness: 1, normalMap: pbr('carpet', { tile: 0.5 }).normalMap });
  part(planeGeo(2.5, len - 0.4).rotateX(-Math.PI / 2), runMat, 0, FY + 0.008, zc, { receive: true });

  // 走廊两侧墙（带门洞）
  for (const s of [-1, 1]) {
    const doors = rooms.filter((r) => r.s === s).map((r) => { const a = r.W(0, 0, DV0).z, b = r.W(0, 0, DV1).z; return [Math.min(a, b), Math.max(a, b)]; }).sort((p, q) => p[0] - q[0]);
    // 墙体用单一材质（墙布），走廊一侧再贴一层走廊墙布面片 → 合并后整条走廊墙只要两次绘制
    const xw = s * 2.1, xf = s * 2.0;          // 墙中心、走廊侧墙面
    const corFace = (a, b, y0, y1) => part(planeGeo(b - a, y1 - y0), M.corWall, xf - s * 0.002, (y0 + y1) / 2, (a + b) / 2, { ry: s > 0 ? -Math.PI / 2 : Math.PI / 2 });
    let cur = z1;
    const segs = [];
    for (const [a, b] of doors) { segs.push([cur, a]); cur = b; }
    segs.push([cur, z2]);
    // 墙体本身（客房一侧就是房间的墙）放进常显的 shellG：走廊组在“人在关着门的房间里”时会被隐藏，
    // 墙要是跟着走廊组一起隐藏，房间靠走廊的那面墙就没了，能直接看穿到对面房间的阳台和海
    for (const [a, b] of segs) {
      const l = b - a; if (l < 0.01) continue;
      part(bx(0.2, HW, l), M.plaster, xw, HW / 2, (a + b) / 2, { cam: true, parent: shellG });
      corFace(a, b, 0.88, HW);
      world.colliders.push(new THREE.Box3(new V3(xw - 0.1, 0, a), new V3(xw + 0.1, HW, b)));
      // 护墙板（下部深色木）+ 腰线 + 踢脚
      blk(0.024, 0.9, l, M.panelCor, xf - s * 0.012, 0, (a + b) / 2);
      blk(0.05, 0.05, l, M.lacq, xf - s * 0.025, 0.88, (a + b) / 2, { r: 0.015 });
      blk(0.02, 0.015, l, M.brass, xf - s * 0.045, 0.905, (a + b) / 2);
      blk(0.03, 0.12, l, M.lacq, xf - s * 0.03, 0, (a + b) / 2);
      blk(0.04, 0.08, l, M.lacq, xf - s * 0.02, HCOR - 0.08, (a + b) / 2);
      decorateWall(s, a, b, xf);
    }
    for (const [a, b] of doors) {
      part(bx(0.2, HW - DH - 0.05, b - a), M.plaster, xw, (HW + DH + 0.05) / 2, (a + b) / 2, { cam: true, parent: shellG });
      corFace(a, b, DH + 0.05, HW);
    }
  }
  // 吊顶：两侧低、中间抬高 + 灯槽
  const cz = zc;
  for (const s of [-1, 1]) {
    blk(0.8, 0.06, len, M.ceiling, s * 1.6, HCOR, cz, { cam: true });
    blk(0.04, 0.2, len, M.ceiling, s * 1.2, HCOR, cz);
    blk(0.03, 0.02, len - 0.2, M.corCove, s * 1.16, HCOR + 0.16, cz);
  }
  blk(2.4, 0.06, len, M.ceiling, 0, HCOR + 0.2, cz, { cam: true });
  // 中间一排筒灯
  const n = Math.floor(len / 2.4);
  const disc = new THREE.InstancedMesh(gk('dl', () => new THREE.CylinderGeometry(0.075, 0.075, 0.01, 20)), M.corLight, n);
  const trim = new THREE.InstancedMesh(gk('dlt', dlTrim), M.chrome, n);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const z = z1 + (i + 0.5) * (len / n);
    m4.makeTranslation(0, HCOR + 0.195, z); disc.setMatrixAt(i, m4); trim.setMatrixAt(i, m4);
  }
  corG.add(disc, trim);
  // 每扇房门上方一盏筒灯（低吊顶下）
  const dd = new THREE.InstancedMesh(disc.geometry, M.corLight, rooms.length);
  const dt2 = new THREE.InstancedMesh(trim.geometry, M.chrome, rooms.length);
  rooms.forEach((R, i) => { m4.makeTranslation(R.s * 1.62, HCOR - 0.006, R.doorW.z); dd.setMatrixAt(i, m4); dt2.setMatrixAt(i, m4); });
  corG.add(dd, dt2);
  // 指示牌（吊在天花下，双面）
  for (const z of [7.3, 38.6]) {
    const front = signTex(['← 8016  8014  8012', '8015  8013  8011 →']);
    const back = signTex(['← 8011  8013  8015', '8012  8014  8016 →']);
    const sg = new THREE.Group(); sg.position.set(0, 2.55, z); corG.add(sg);
    part(rbox(1.62, 0.36, 0.05, 0.01), M.lacq, 0, 0, 0, { parent: sg });
    // front 朝 -z（从球房往船头走时看到），back 朝 +z
    const f = new THREE.Mesh(new THREE.PlaneGeometry(1.56, 0.33), new THREE.MeshStandardMaterial({ map: front, roughness: 0.5, emissive: 0xffffff, emissiveMap: front, emissiveIntensity: 0.35 }));
    f.position.z = -0.027; f.rotation.y = Math.PI; sg.add(f);
    const bk = new THREE.Mesh(new THREE.PlaneGeometry(1.56, 0.33), new THREE.MeshStandardMaterial({ map: back, roughness: 0.5, emissive: 0xffffff, emissiveMap: back, emissiveIntensity: 0.35 }));
    bk.position.z = 0.027; sg.add(bk);
    for (const sx of [-0.6, 0.6]) part(cyl(0.006, 0.006, HCOR + 0.2 - 2.73, 6), M.brass, sx, (HCOR + 0.2 - 2.55) / 2 + 0.09, 0, { parent: sg });
  }
  // 两盏走廊点光源（其余都是自发光）
  corridor.lights.push(pLight(0xffe3bd, 7, 16, 0, 2.7, 14.5), pLight(0xffe3bd, 7, 16, 0, 2.7, 31));
}

/** 走廊墙面：壁灯、挂画、边桌 */
const _decoProm = [];
function decorateWall(s, a, b, xf) {
  const l = b - a; if (l < 1.6) return;
  const ry = s > 0 ? -Math.PI / 2 : Math.PI / 2;   // 朝向走廊
  const nS = Math.max(1, Math.round((l - 1.0) / 3.2));
  const pts = [];
  for (let i = 0; i <= nS; i++) pts.push(a + 0.55 + (l - 1.1) * (nS ? i / nS : 0.5));
  if (l < 2.6) pts.length = 0, pts.push((a + b) / 2);
  pts.forEach((z) => sconce(s, xf, z));
  for (let i = 0; i < pts.length - 1; i++) {
    const z = (pts[i] + pts[i + 1]) / 2, gap = pts[i + 1] - pts[i];
    if (gap < 1.6) continue;
    const big = gap > 3.6;
    // 挂画（模型优先，失败用程序化画框）
    const pals = Object.values(SCHEMES);
    _decoProm.push(artFrame(corG, xf - s * 0.02, 1.3, z, ry, big ? 1.05 : 0.8, pals[Math.abs(Math.round(z * 3 + s * 7)) % pals.length].art, Math.round(z * 10 + s * 100)));
    if (big && (Math.round(z) % 2 === 0)) corridorConsole(s, xf, z);
  }
}
function sconce(s, xf, z) {
  const g = new THREE.Group(); g.position.set(xf, 1.9, z); g.rotation.y = s > 0 ? -Math.PI / 2 : Math.PI / 2; corG.add(g);
  part(rbox(0.11, 0.34, 0.025, 0.01), M.brass, 0, 0, 0.012, { parent: g });
  part(cyl(0.012, 0.012, 0.09, 8), M.brass, 0, 0, 0.06, { parent: g, rx: Math.PI / 2 });
  part(cyl(0.065, 0.065, 0.24, 20, true), M.sconce, 0, 0, 0.12, { parent: g });
  part(cyl(0.068, 0.068, 0.012, 20), M.brassPol, 0, 0.125, 0.12, { parent: g });
  part(cyl(0.068, 0.068, 0.012, 20), M.brassPol, 0, -0.125, 0.12, { parent: g });
}
function corridorConsole(s, xf, z) {
  const g = new THREE.Group(); g.position.set(xf - s * 0.16, 0, z); g.rotation.y = s > 0 ? -Math.PI / 2 : Math.PI / 2; corG.add(g);
  part(rbox(1.2, 0.04, 0.3, 0.01), M.lacq, 0, 0.8, 0, { parent: g, cast: true });
  part(rbox(1.12, 0.1, 0.26, 0.008), M.lacq, 0, 0.73, 0, { parent: g });
  for (const dx of [-0.55, 0.55]) for (const dz of [-0.11, 0.11]) part(cyl(0.012, 0.009, 0.72, 8), M.brass, dx, 0.36, dz, { parent: g });
  // 花瓶 + 一小束干花（程序化，替代古董花瓶模型）
  vase(g, -0.3, 0.82, 0, 0.36, M.vaseCor, true);
  table_lamp(g, 0.32, 0.82, 0, M.sconce, null, 0.8);
  const w = new V3(); g.updateMatrixWorld(true); g.localToWorld(w.set(0, 0, 0));
  addCollider(w.x - 0.18, w.x + 0.18, 0, 1, w.z - 0.62, w.z + 0.62);
}

// ============================================================
//  墙体：隔墙、船舱端墙贴面、阳台隔屏、栏杆、檐板
// ============================================================
function buildShellWorld() {
  scene.add(shellG); defParent = shellG;
  try { buildShellInner(); } finally { defParent = scene; }
}
function buildShellInner() {
  for (const s of [-1, 1]) {
    const xa = s * XI, xb = s * XG, xm = (xa + xb) / 2;
    // 房间之间的隔墙（实心）+ 阳台上的磨砂隔屏
    for (const zc of [17.4, 28.7]) {
      part(bx(UG, HW, 0.2), M.plaster, xm, HW / 2, zc, { cam: true });
      addCollider(xa, xb, 0, HW, zc - 0.1, zc + 0.1);
    }
    for (const zc of [17.4, 28.7, ZR[0][0] + 0.05, ZR[2][1] - 0.05]) {
      const xs = s * (XG + XE) / 2, w = XE - XG;
      // 隔屏挡镜头：镜头不会钻到邻居阳台上（那边的室内是假景，钻过去会“突然换一套”）
      part(bx(w, HC - 0.1, 0.03), M.screen, xs, (HC - 0.1) / 2 + 0.05, zc, { receive: false, cam: true });
      for (const x of [XG + 0.05, XE - 0.03]) part(bx(0.05, HC, 0.06), M.bronze, s * x, HC / 2, zc);
      blk(w, 0.06, 0.06, M.bronze, xs, 0, zc); blk(w, 0.06, 0.06, M.bronze, xs, HC - 0.06, zc);
      addCollider(s * XG, s * XE, 0, HC, zc - 0.06, zc + 0.06);
    }
    // 船舱端墙（z=6 / z=40 船体墙）的室内贴面
    part(bx(UG, HW, 0.02), M.plaster, xm, HW / 2, ZR[0][0] + 0.01, {});
    part(bx(UG, HW, 0.02), M.plaster, xm, HW / 2, ZR[2][1] - 0.01, {});
    // 阳台顶棚 + 外侧檐板（船外看是一条白色腰带）
    const zl = ZR[2][1] - ZR[0][0], zc = (ZR[0][0] + ZR[2][1]) / 2;
    part(bx(XE + 0.05 - XG, 0.06, zl), M.ceilOut, s * (XG + XE + 0.05) / 2, HC + 0.03, zc, { cam: true });
    part(bx(0.1, 4.6 - HC, zl + 0.25), M.hullWhite, s * (XE + 0.0), (4.6 + HC) / 2, zc + 0.0, { cast: true });
    part(bx(0.02, 0.12, zl), M.teakRail, s * (XE - 0.06), HC - 0.06, zc);
    // 阳台栏杆：玻璃 + 柚木扶手 + 不锈钢立柱
    const xr = s * (XE - 0.06);
    part(bx(0.02, 0.92, zl), M.glass, xr, 0.56, zc, { receive: false });
    part(rbox(0.09, 0.05, zl, 0.02), M.teakRail, xr, 1.06, zc, { cast: true });
    part(bx(0.04, 0.04, zl), M.chrome, xr, 0.09, zc);
    const np = Math.round(zl / 1.4);
    const posts = new THREE.InstancedMesh(cyl(0.022, 0.022, 1.0, 10), M.chrome, np + 1);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i <= np; i++) { m4.makeTranslation(xr, 0.55, ZR[0][0] + zl * i / np); posts.setMatrixAt(i, m4); }
    shellG.add(posts);
    addCollider(s * (XE - 0.15), s * (XE + 0.12), 0, 2.6, ZR[0][0] - 0.2, ZR[2][1] + 0.2);
    // 阳台筒灯
    const balc = new THREE.InstancedMesh(gk('dl', () => new THREE.CylinderGeometry(0.075, 0.075, 0.01, 20)), M.balcLight, 9);
    for (let i = 0; i < 9; i++) { m4.makeTranslation(s * 12.75, HC - 0.006, ZR[0][0] + 1.9 + i * 3.75); balc.setMatrixAt(i, m4); }
    shellG.add(balc);
  }
}

// ============================================================
//  单间客房
// ============================================================
function buildRoom(R) {
  const g = R.g, L = R.L, Vb = R.Vb, sc = R.sc;
  ATL = newAtlas(6);
  const P = [];   // 模型 promise
  // ---- 地面 ----
  part(planeGeo(UG, L).rotateX(-Math.PI / 2), R.mats.carpet, UG / 2, FY, L / 2, { parent: g, walk: true });
  // 卫生间大理石地面
  part(planeGeo(3.15, 4.95).rotateX(-Math.PI / 2), M.marbleFloor, 1.6, FY + 0.006, L - 2.5, { parent: g });
  // ---- 墙面装饰：踢脚线 ----
  blk(UG - 2.6, 0.1, 0.015, M.lacq, 2.55 + (UG - 2.6) / 2, 0, 0.01, { parent: g });
  blk(UG - 3.3, 0.1, 0.015, M.lacq, 3.3 + (UG - 3.3) / 2, 0, L - 0.01, { parent: g });
  blk(0.015, 0.1, L - 5 - DV1 - 0.1, M.lacq, 0.008, 0, DV1 + 0.05 + (L - 5 - DV1 - 0.1) / 2, { parent: g });
  // ---- 房门（向房内开）+ 门套 ----
  buildDoor(R);
  // ---- 吊顶 + 床上方的灯槽 ----
  buildCeiling(R);
  // ---- 衣柜 ----
  buildWardrobe(R);
  // ---- 卫生间（磨砂玻璃隔断）----
  buildBath(R);
  // ---- 床 ----
  buildBed(R, P);
  // ---- 梳妆台 + 镜子 ----
  buildDesk(R, P);
  // ---- 休闲区 ----
  buildLounge(R, P);
  // ---- 落地窗 + 窗帘 + 推拉门 ----
  buildWindowWall(R);
  // ---- 阳台家具 ----
  buildBalcony(R, P);
  // ---- 地毯 ----
  const rugW = 3.1, rugH = 3.5;
  const rug = new THREE.MeshStandardMaterial({ map: rugTex(sc.rug, rugW, rugH, R.num, 0), roughness: 1, normalMap: pbr('carpet', { tile: 0.5 }).normalMap });
  part(planeGeo(rugW, rugH).rotateX(-Math.PI / 2), rug, 5.05, FY + 0.012, Vb, { parent: g });
  const rug2 = new THREE.MeshStandardMaterial({ map: rugTex(sc.rug, 2.0, 2.4, R.num * 7, 1), roughness: 1, normalMap: pbr('carpet', { tile: 0.5 }).normalMap });
  part(planeGeo(2.0, 2.4).rotateX(-Math.PI / 2), rug2, 7.9, FY + 0.012, 1.7, { parent: g });
  // ---- 灯开关（门边）----
  const sw = new THREE.Group(); sw.position.set(0.012, 1.15, DV1 + 0.32); sw.rotation.y = Math.PI / 2; g.add(sw);
  part(rbox(0.09, 0.13, 0.012, 0.004), M.brassPol, 0, 0, 0, { parent: sw });
  R.dyn.switchLed = keep(part(gk('led', () => new THREE.CircleGeometry(0.006, 10)), new THREE.MeshBasicMaterial({ color: 0x7dffb0 }), 0, 0.035, 0.0075, { parent: sw }));
  part(rbox(0.05, 0.035, 0.01, 0.003), M.ceramic, 0, -0.005, 0.008, { parent: sw });
  // ---- 互动 ----
  const swP = R.W(0.55, 0, DV1 + 0.35);
  addInteract({ x: swP.x, y: 0, z: swP.z, r: 0.9, label: () => (R.lightsOn ? '关灯' : '开灯'), action: () => toggleLights(R), when: () => inRoom(R) });
  // 窗帘：只能在屋里拉上（站在门洞里或阳台上不行，免得把自己关在外面）；
  // 万一窗帘关着而人在阳台上（例如睡觉后），阳台一侧可以把它拉开
  const cuP = R.W(8.3, 0, L / 2);
  addInteract({ x: cuP.x, y: 0, z: cuP.z, r: 1.5, label: () => (R.curtTarget > 0.5 ? '拉开窗帘' : '拉上窗帘'), action: () => toggleCurtains(R),
    when: () => !sleeping && inRoom(R) && (R.curtTarget > 0.5 || localU(R, player.pos) < UG - 0.55) });
  const cbP = R.W(UG + 0.8, 0, L / 2);
  addInteract({ x: cbP.x, y: 0, z: cbP.z, r: 1.3, label: '拉开窗帘', action: () => toggleCurtains(R), when: () => !sleeping && R.curtTarget > 0.5 && onBalcony(R) });
  for (const side of [-1, 1]) {
    const ap = R.W(4.75, 0, Vb + side * 1.45);
    addInteract({ x: ap.x, y: 0, z: ap.z, r: 1.25, label: () => (night ? '睡到天亮' : '睡一觉（醒来就是晚上）'), action: () => sleepIn(R, side), when: () => !sleeping && inRoom(R) });
  }
  return P;
}

function buildDoor(R) {
  const g = R.gd;   // 门、门套、门牌放在常显的组里（房间组会被隐藏）
  const dw = DV1 - DV0;
  // 门洞衬板（墙厚 0.2，u=-0.2..0）
  for (const v of [DV0, DV1]) blk(0.2, DH, 0.02, M.lacq, -0.1, 0, v + (v === DV0 ? 0.01 : -0.01), { parent: g });
  blk(0.2, 0.02, dw, M.lacq, -0.1, DH - 0.02, (DV0 + DV1) / 2, { parent: g });
  // 门套（走廊侧 + 房内侧）
  for (const [u, sgn] of [[-0.2, -1], [0, 1]]) {
    for (const v of [DV0 - 0.04, DV1 + 0.04]) blk(0.03, DH + 0.08, 0.09, M.lacq, u + sgn * 0.015, 0, v, { parent: g, r: 0.008 });
    blk(0.03, 0.09, dw + 0.17, M.lacq, u + sgn * 0.015, DH + 0.0, (DV0 + DV1) / 2, { parent: g, r: 0.008 });
  }
  // 门扇（铰链在 DV0 一侧）
  const piv = new THREE.Group(); piv.position.set(-0.03, 0, DV0 + 0.01); g.add(piv);
  const leaf = new THREE.Group(); piv.add(leaf);
  // 门板本身挡镜头：镜头不会跑到关着 / 半开的门后面去把人挡住
  part(rbox(0.045, DH - 0.02, dw - 0.02, 0.006), M.lacq, 0, (DH - 0.02) / 2, dw / 2 - 0.01, { parent: leaf, cast: true, cam: true });
  // 门扇碰撞：沿门板分 4 段的小盒子，每帧跟着开合角度更新（关着 / 半开时人走不过去）
  R.dyn.leafCols = [];
  for (let i = 0; i < 4; i++) R.dyn.leafCols.push(addCollider(0, 0, -10, -9, 0, 0));
  // 门板上的线条（两块凹板）
  for (const side of [-1, 1]) for (const [y0, h] of [[0.25, 0.9], [1.28, 0.75]]) {
    const ux = side * 0.025;
    blk(0.006, h, 0.012, M.brass, ux, y0, 0.16, { parent: leaf });
    blk(0.006, h, 0.012, M.brass, ux, y0, dw - 0.18, { parent: leaf });
    blk(0.006, 0.012, dw - 0.34, M.brass, ux, y0, dw / 2 - 0.01, { parent: leaf });
    blk(0.006, 0.012, dw - 0.34, M.brass, ux, y0 + h, dw / 2 - 0.01, { parent: leaf });
  }
  // 把手（双侧）+ 踢脚铜板
  for (const side of [-1, 1]) {
    part(cyl(0.025, 0.025, 0.02, 14), M.brassPol, side * 0.035, 1.02, dw - 0.1, { parent: leaf, rz: Math.PI / 2 });
    part(rbox(0.022, 0.022, 0.13, 0.008), M.brassPol, side * 0.05, 1.02, dw - 0.15, { parent: leaf });
    blk(0.004, 0.16, dw - 0.06, M.brass, side * 0.024, 0.02, dw / 2 - 0.01, { parent: leaf });
  }
  R.dyn.doorPivot = keep(piv); R.dyn.doorLeaf = leaf;
  // 走廊侧：门牌 + 房卡感应器
  const mine = R.mine;
  const pl = new THREE.Mesh(new THREE.PlaneGeometry(mine ? 0.3 : 0.24, mine ? 0.235 : 0.12), new THREE.MeshStandardMaterial({ map: plateTex(R.num, mine), metalness: 0.55, roughness: 0.3, emissive: mine ? 0xffc46b : 0x000000, emissiveIntensity: mine ? 0.35 : 0 }));
  if (mine) pl.material.emissiveMap = pl.material.map;
  pl.position.set(-0.2 - 0.031, 1.55, DV1 + 0.36); pl.rotation.y = -Math.PI / 2; g.add(pl);
  if (mine) {
    R.dyn.plate = pl;
    // 门牌背光 + 门框 LED 暖光 + 欢迎地垫
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.5), new THREE.MeshBasicMaterial({ map: canvasTex(128, 128, (c, W, H) => { const gr = c.createRadialGradient(W / 2, H / 2, 4, W / 2, H / 2, W / 2); gr.addColorStop(0, 'rgba(255,200,120,.75)'); gr.addColorStop(1, 'rgba(255,200,120,0)'); c.fillStyle = gr; c.fillRect(0, 0, W, H); }), transparent: true, depthWrite: false, toneMapped: false }));
    halo.position.set(-0.2 - 0.026, 1.55, DV1 + 0.36); halo.rotation.y = -Math.PI / 2; g.add(halo); R.dyn.halo = halo;
    const led = new THREE.MeshBasicMaterial({ color: 0xffc777, toneMapped: false });
    for (const v of [DV0 - 0.09, DV1 + 0.09]) blk(0.01, DH + 0.05, 0.012, led, -0.235, 0, v, { parent: g });
    blk(0.01, 0.012, dw + 0.2, led, -0.235, DH + 0.09, (DV0 + DV1) / 2, { parent: g });
    const wm = new THREE.MeshStandardMaterial({ map: matTex(), roughness: 1, normalMap: pbr('carpet', { tile: 0.4 }).normalMap });
    part(new THREE.PlaneGeometry(1.1, 0.6).rotateX(-Math.PI / 2), wm, -0.62, FY + 0.012, (DV0 + DV1) / 2, { parent: g, ry: -Math.PI / 2 });
  }
  const rd = new THREE.Group(); rd.position.set(-0.2 - 0.012, 1.15, DV1 + 0.2); rd.rotation.y = -Math.PI / 2; g.add(rd);
  part(rbox(0.07, 0.11, 0.018, 0.006), M.black, 0, 0, 0, { parent: rd });
  part(gk('led', () => new THREE.CircleGeometry(0.006, 10)), new THREE.MeshBasicMaterial({ color: mine ? 0x5dff8a : 0xff5050 }), 0, 0.035, 0.0095, { parent: rd });
}

function buildCeiling(R) {
  const g = R.g, L = R.L, Vb = R.Vb;
  const T = { u1: 3.9, u2: 7.3, v1: Vb - 1.9, v2: Vb + 1.9 };
  const C = (u1, u2, v1, v2, y = HC) => part(bx(u2 - u1, 0.06, v2 - v1), R.mats.ceil, (u1 + u2) / 2, y + 0.03, (v1 + v2) / 2, { parent: g, cam: true });
  C(0, T.u1, 0, L); C(T.u2, UG, 0, L); C(T.u1, T.u2, 0, T.v1); C(T.u1, T.u2, T.v2, L);
  C(T.u1, T.u2, T.v1, T.v2, HC + 0.25);
  // 灯槽侧板 + 暖色 LED 线
  const fh = 0.25;
  blk(0.03, fh, T.v2 - T.v1, R.mats.ceil, T.u1, HC, (T.v1 + T.v2) / 2, { parent: g });
  blk(0.03, fh, T.v2 - T.v1, R.mats.ceil, T.u2, HC, (T.v1 + T.v2) / 2, { parent: g });
  blk(T.u2 - T.u1, fh, 0.03, R.mats.ceil, (T.u1 + T.u2) / 2, HC, T.v1, { parent: g });
  blk(T.u2 - T.u1, fh, 0.03, R.mats.ceil, (T.u1 + T.u2) / 2, HC, T.v2, { parent: g });
  const cv = R.mats.cove;
  blk(0.02, 0.015, T.v2 - T.v1 - 0.1, cv, T.u1 + 0.05, HC + 0.2, (T.v1 + T.v2) / 2, { parent: g });
  blk(0.02, 0.015, T.v2 - T.v1 - 0.1, cv, T.u2 - 0.05, HC + 0.2, (T.v1 + T.v2) / 2, { parent: g });
  blk(T.u2 - T.u1 - 0.1, 0.015, 0.02, cv, (T.u1 + T.u2) / 2, HC + 0.2, T.v1 + 0.05, { parent: g });
  blk(T.u2 - T.u1 - 0.1, 0.015, 0.02, cv, (T.u1 + T.u2) / 2, HC + 0.2, T.v2 - 0.05, { parent: g });
  // 筒灯
  const pts = [[1.3, DV1 + 0.4], [1.0, 3.8], [5.4, 1.2], [8.1, 1.7], [8.1, L / 2], [8.1, L - 1.4], [4.95, 5.15], [4.95, 2.9]];
  const disc = new THREE.InstancedMesh(gk('dl', () => new THREE.CylinderGeometry(0.075, 0.075, 0.01, 20)), R.mats.down, pts.length);
  const trim = new THREE.InstancedMesh(gk('dlt', dlTrim), M.chrome, pts.length);
  const m4 = new THREE.Matrix4();
  pts.forEach(([u, v], i) => { m4.makeTranslation(u, HC - 0.006, v); disc.setMatrixAt(i, m4); trim.setMatrixAt(i, m4); });
  g.add(disc, trim);
  // 窗帘盒
  blk(0.4, 0.14, L, R.mats.ceil, UG - 0.2, HC - 0.14, L / 2, { parent: g });
}

function buildWardrobe(R) {
  const g = R.g;
  const u1 = 0.35, u2 = 2.55, d = 0.64, H = 2.55, w = u2 - u1, uc = (u1 + u2) / 2;
  blk(w, H, d - 0.03, M.lacq, uc, 0, (d - 0.03) / 2, { parent: g, cam: true });   // 镜头不钻进衣柜
  blk(w + 0.04, 0.06, d + 0.02, M.lacq, uc, H, (d + 0.02) / 2, { parent: g, r: 0.01 });
  blk(w - 0.04, 0.08, 0.02, M.black, uc, 0, d - 0.03, { parent: g });
  // 三扇门：木饰面 + 竖向铜拉手
  const dw = (w - 0.04) / 3;
  for (let i = 0; i < 3; i++) {
    const u = u1 + 0.02 + dw * (i + 0.5);
    blk(dw - 0.008, H - 0.12, 0.025, i === 1 ? M.panel : M.lacq, u, 0.09, d - 0.015, { parent: g, r: 0.004 });
    const hu = u + (i === 0 ? dw / 2 - 0.07 : i === 1 ? -dw / 2 + 0.07 : -dw / 2 + 0.07);
    part(cyl(0.009, 0.009, 0.5, 8), M.brassPol, hu, 1.15, d + 0.02, { parent: g });
    for (const y of [0.92, 1.38]) part(cyl(0.006, 0.006, 0.03, 6), M.brassPol, hu, y, d + 0.005, { parent: g, rx: Math.PI / 2 });
  }
  R.col(u1, u2, 0, d + 0.04, 0, H);
}

function buildBath(R) {
  const g = R.g, L = R.L;
  const v0 = L - 5.0, uw = 3.3;
  // 床头墙（实心，房间一侧是木饰面，卫生间一侧是大理石）
  const wallM = [M.panel, M.marble, M.plaster, M.plaster, M.plaster, M.plaster];
  part(bx(0.12, HC, 5.0), wallM, uw - 0.06, HC / 2, L - 2.5, { parent: g, cam: true });
  // 磨砂玻璃隔断（朝走道一侧），黑色细框
  const frost = M.frost;
  part(bx(uw - 0.12, HC - 0.1, 0.02), frost, (uw - 0.12) / 2, (HC - 0.1) / 2 + 0.05, v0, { parent: g, receive: false, cam: true });
  for (const u of [0.05, 1.1, 2.15, uw - 0.15]) part(bx(0.04, HC, 0.05), M.bronze, u, HC / 2, v0, { parent: g, cam: true });
  blk(uw - 0.1, 0.05, 0.05, M.bronze, (uw - 0.1) / 2, 0, v0, { parent: g });
  blk(uw - 0.1, 0.05, 0.05, M.bronze, (uw - 0.1) / 2, HC - 0.05, v0, { parent: g });
  blk(uw - 0.1, 0.03, 0.05, M.bronze, (uw - 0.1) / 2, 2.2, v0, { parent: g });
  // 推拉门（关着）的把手
  part(cyl(0.01, 0.01, 0.6, 8), M.chrome, 1.0, 1.1, v0 - 0.04, { parent: g });
  R.col(0, uw, v0 - 0.05, L, 0, HC);
  // 浴缸（独立椭圆）
  const tubPts = [[0.001, 0.02], [0.42, 0.02], [0.5, 0.08], [0.55, 0.3], [0.58, 0.55], [0.6, 0.6], [0.56, 0.61], [0.53, 0.55], [0.5, 0.3], [0.44, 0.14], [0.001, 0.12]].map(([x, y]) => new THREE.Vector2(x, y));
  const tub = part(gk('tub', () => new THREE.LatheGeometry(tubPts, HIGH ? 24 : 16)), M.ceramic, 1.7, 0, L - 0.95, { parent: g });
  tub.scale.set(1.38, 1, 0.66);
  const wtr = part(gk('tubw', () => new THREE.CircleGeometry(0.5, 24).rotateX(-Math.PI / 2)), M.water, 1.7, 0.45, L - 0.95, { parent: g, receive: false }); wtr.scale.set(1.38, 1, 0.66);
  part(cyl(0.02, 0.025, 0.9, 10), M.chrome, 2.62, 0.45, L - 0.95, { parent: g });
  part(cyl(0.012, 0.012, 0.22, 8), M.chrome, 2.53, 0.9, L - 0.95, { parent: g, rz: Math.PI / 2 });
  // 洗手台：深色柜 + 大理石台面 + 台上盆 + 圆镜（背光）
  const vu = uw - 0.12 - 0.28, vv = L - 3.1;
  blk(0.55, 0.62, 1.3, M.lacq, vu, 0.18, vv, { parent: g });
  blk(0.58, 0.05, 1.36, M.marble, vu, 0.8, vv, { parent: g, r: 0.01 });
  const bowl = [[0.001, 0], [0.17, 0.005], [0.2, 0.05], [0.21, 0.14], [0.2, 0.145], [0.18, 0.06], [0.001, 0.03]].map(([x, y]) => new THREE.Vector2(x, y));
  part(gk('bowl', () => new THREE.LatheGeometry(bowl, 20)), M.ceramic, vu, 0.85, vv, { parent: g });
  part(cyl(0.012, 0.014, 0.3, 8), M.chrome, uw - 0.17, 1.0, vv, { parent: g });
  part(cyl(0.009, 0.009, 0.14, 8), M.chrome, uw - 0.23, 1.14, vv, { parent: g, rz: Math.PI / 2 });
  const mr = part(gk('mirC', () => new THREE.CircleGeometry(0.36, 32)), new THREE.MeshStandardMaterial({ color: 0xdfe8ec, metalness: 1, roughness: 0.04 }), uw - 0.125, 1.65, vv, { parent: g, ry: -Math.PI / 2 });
  part(gk('mirR', () => new THREE.TorusGeometry(0.37, 0.012, 6, 32)), R.mats.cove, uw - 0.124, 1.65, vv, { parent: g, ry: -Math.PI / 2 });
  // 毛巾
  blk(0.04, 0.5, 0.36, M.towel, uw - 0.15, 0.95, L - 4.3, { parent: g, r: 0.015 });
  part(cyl(0.008, 0.008, 0.5, 6), M.chrome, uw - 0.15, 1.46, L - 4.3, { parent: g, rx: Math.PI / 2 });
  // 卫生间顶灯（透过磨砂玻璃发光）
  part(planeGeo(2.4, 3.6).rotateX(Math.PI / 2), R.mats.bath, 1.6, HC - 0.005, L - 2.5, { parent: g, receive: false });
}

function buildBed(R, P) {
  const g = R.g, Vb = R.Vb, sc = R.sc;
  const Hu = 3.42, Fu = 5.62, BW = 2.0, MT = 0.66, len = Fu - Hu, cu = (Hu + Fu) / 2;
  R.bed = { Hu, Fu, BW, MT, cu };
  // 墙面软包床头（竖向绗缝），后面是一整面木饰面墙
  const N = 7, cw = 2.34 / N;
  for (let i = 0; i < N; i++) part(rbox(0.11, 1.22, cw - 0.006, 0.05, 3), R.mats.accent, 3.3 + 0.055, 0.5 + 0.61, Vb + (i - (N - 1) / 2) * cw, { parent: g });
  blk(0.04, 1.32, 2.48, M.lacq, 3.3 + 0.02, 0.45, Vb, { parent: g, r: 0.01 });
  // 床台（悬浮感：内收的深色踢脚）
  blk(len - 0.3, 0.1, BW - 0.3, M.black, cu, 0, Vb, { parent: g });
  blk(len, 0.33, BW + 0.06, R.mats.base, cu, 0.09, Vb, { parent: g, r: 0.05, seg: 3 });
  // 床垫 + 床单
  blk(len - 0.06, 0.24, BW - 0.02, M.mattress, cu, 0.42, Vb, { parent: g, r: 0.07, seg: 3 });
  // 被子（垂边）
  const duv = clothMesh(HIGH ? 40 : 22, HIGH ? 30 : 16, M.linen, g);
  const d0 = Hu + 0.62, dl = Fu - d0, OH = 0.3, OHF = 0.28;
  writeCloth(duv, (a, b) => {
    const c = (a - 0.5) * (BW + 2 * OH), s = b * (dl + OHF);
    let v = c, uu = s, dy = 0;
    const ec = Math.abs(c) - BW / 2;
    if (ec > 0) { const [o, dd] = fold(ec); v = Math.sign(c) * (BW / 2 + o); dy += dd; }
    const es = s - dl;
    if (es > 0) { const [o, dd] = fold(es); uu = dl + o; dy += dd; }
    const cc = Math.min(1, Math.abs(c) / (BW / 2)), ss = clamp(s / dl, 0, 1);
    const bulge = 0.035 * (1 - Math.pow(cc, 6)) * (1 - Math.pow(Math.abs(ss * 2 - 1), 6));
    const wr = 0.006 * Math.sin(c * 7.3 + s * 3.1) * Math.sin(s * 9.7 - c * 2.3);
    return [d0 + uu, MT + 0.035 + bulge + wr - dy, Vb + v, c, s];
  });
  // 翻折的被头
  blk(0.4, 0.07, BW + 0.04, M.linen, d0 + 0.18, MT + 0.01, Vb, { parent: g, r: 0.03, seg: 3 });
  // 睡觉用的大枕头（两只竖靠 + 两只平放）
  const pil = [];
  for (const dv of [-0.48, 0.48]) {
    // 后排：竖靠床头的欧式方枕（不动）；前排：睡觉枕（躺下时放平）
    part(pillowGeo(0.72, 0.2, 0.6), M.sheet, Hu + 0.15, MT + 0.3, Vb + dv, { parent: g, order: 'YXZ', ry: Math.PI / 2, rx: 1.22 });
    const p1 = part(pillowGeo(0.72, 0.19, 0.48), M.sheet, Hu + 0.45, MT + 0.12, Vb + dv, { parent: g, order: 'YXZ', ry: Math.PI / 2, rx: 0.42 });
    keep(p1);
    pil.push({ m: p1, stand: [Hu + 0.45, MT + 0.12, 0.42], flat: [Hu + 0.5, MT + 0.07, 0.06] });
  }
  R.dyn.pillows = pil;
  // 装饰抱枕（模型 → 退路：两只程序化方枕）
  const deco = keep(new THREE.Group()); deco.position.set(Hu + 0.8, MT + 0.02, Vb); g.add(deco);
  R.dyn.deco = deco; R.dyn.decoHome = deco.position.clone(); R.dyn.decoRot = 0;
  decoPillows(R, deco);
  // 床尾搭巾（睡觉时拉上来当被子盖）
  const bl = clothMesh(HIGH ? 30 : 18, HIGH ? 24 : 12, R.mats.runner, g);
  R.dyn.blanket = { mesh: keep(bl), k: 0, Fu, BW, MT, Vb, OH: 0.26, OHF: 0.22 };
  blanketWrite(R, 0);
  // 床尾凳（皮面 + 铜脚）
  const bu = Fu + 0.4;
  blk(0.44, 0.1, 1.5, M.leather, bu, 0.38, Vb, { parent: g, r: 0.035, seg: 3 });
  blk(0.4, 0.04, 1.44, M.lacq, bu, 0.34, Vb, { parent: g });
  for (const du of [-0.17, 0.17]) for (const dv of [-0.66, 0.66]) part(cyl(0.014, 0.01, 0.34, 8), M.brassPol, bu + du, 0.17, Vb + dv, { parent: g });
  R.dyn.benchTop = new V3(bu, 0.5, Vb);
  // 碰撞：床（含床头柜）+ 床尾凳
  R.col(3.3, Fu + 0.02, Vb - 1.05, Vb + 1.05, 0, 0.7);
  R.col(3.3, 3.95, Vb - 1.75, Vb + 1.75, 0, 0.9);
  R.col(bu - 0.22, bu + 0.22, Vb - 0.75, Vb + 0.75, 0, 0.9);
  // 床可以站上去（跳上床）
  world.walkables.push(part(bx(len - 0.1, 0.02, BW - 0.1), new THREE.MeshBasicMaterial({ visible: false }), cu, MT + 0.02, Vb, { parent: g, receive: false }));
  // 床头柜 + 台灯
  for (const dv of [-1.42, 1.42]) {
    const nu = 3.66, nv = Vb + dv;
    P.push(tryModel('ClassicNightstand_01', { parent: g, x: nu, y: 0, z: nv, rotY: Math.PI / 2, height: 0.62, cast: false }).then((m) => {
      if (!m) { blk(0.42, 0.6, 0.56, M.lacq, nu, 0, nv, { parent: g, r: 0.01 }); blk(0.01, 0.16, 0.4, M.brass, nu + 0.215, 0.36, nv, { parent: g }); }
    }));
    table_lamp(g, nu - 0.02, 0.62, nv, R.mats.shade, R, 1);
  }
  // 床头柜上的书 + 水杯
  blk(0.22, 0.03, 0.16, mat(0x8a2f2f, { roughness: 0.7 }), 3.62, 0.625, Vb + 1.56, { parent: g });
  blk(0.2, 0.025, 0.15, mat(0x2f4a6a, { roughness: 0.7 }), 3.63, 0.655, Vb + 1.56, { parent: g, ry: 0.2 });
  part(cyl(0.032, 0.028, 0.11, 14, true), M.glass, 3.7, 0.68, Vb - 1.58, { parent: g, receive: false });
  // 床头上方的画
  canvasFrame(g, 3.3 + 0.02, 2.45, Vb, Math.PI / 2, 1.5, 0.82, sc.art, R.num);
}
function decoPillows(R, deco) {
  for (const [dv, m, rx] of [[-0.3, R.mats.accent, 1.0], [0.3, R.mats.accent, 1.0], [0, R.mats.runner, 0.9]]) part(pillowGeo(0.46, 0.14, 0.46), m, dv === 0 ? 0.12 : 0, 0.22, dv, { parent: deco, order: 'YXZ', ry: Math.PI / 2, rx });
}
/** k=0：叠在床尾的搭巾；k=1：拉上来盖住身体 */
function blanketWrite(R, k) {
  const B = R.dyn.blanket; B.k = k;
  const { Fu, BW, MT, Vb, OH, OHF } = B;
  const len = lerp(0.46, B.lenMax || 1.4, k);
  writeCloth(B.mesh, (a, b) => {
    const c = (a - 0.5) * (BW + 2 * OH), s = b * (len + OHF);
    let v = c, uu = s, dy = 0;
    const ec = Math.abs(c) - BW / 2;
    if (ec > 0) { const [o, dd] = fold(ec, 0.06); v = Math.sign(c) * (BW / 2 + 0.012 + o); dy += dd; }
    const es = s - len;
    if (es > 0) { const [o, dd] = fold(es, 0.06); uu = len + o; dy += dd; }
    const u = Fu - len + uu;
    const along = clamp((Fu - u) / 1.5, 0, 1);
    const bc = (c - (B.bodyV || 0)) / 0.42;
    const body = k * (0.17 + 0.09 * Math.min(1, along * 2.2)) * Math.exp(-Math.pow(Math.abs(bc), 3.2));
    const wr = 0.005 * Math.sin(c * 11 + s * 5) * Math.sin(s * 13 - c * 3) + k * 0.012 * Math.sin(c * 6.5 + s * 2.4);
    return [u, MT + 0.085 + 0.045 * k + body + wr - dy, Vb + v, c, s];
  });
}

/** 台灯：陶瓷灯座 + 铜颈 + 布灯罩（room 不为空时灯罩亮度跟着房间开关） */
function table_lamp(parent, u, y, v, shadeMat, R, scale = 1) {
  const g = new THREE.Group(); g.position.set(u, y, v); g.scale.setScalar(scale); parent.add(g);
  const prof = [[0.001, 0], [0.07, 0], [0.075, 0.02], [0.11, 0.1], [0.115, 0.17], [0.09, 0.25], [0.035, 0.3], [0.03, 0.32], [0.001, 0.32]].map(([x, yy]) => new THREE.Vector2(x, yy));
  part(gk('lampBase', () => new THREE.LatheGeometry(prof, HIGH ? 20 : 12)), R ? R.mats.vase : M.ceramic, 0, 0, 0, { parent: g });
  part(cyl(0.009, 0.009, 0.14, 8), M.brassPol, 0, 0.39, 0, { parent: g });
  part(cyl(0.13, 0.17, 0.24, 28, true), shadeMat, 0, 0.53, 0, { parent: g });
  part(cyl(0.131, 0.131, 0.006, 28, true), M.brassPol, 0, 0.65, 0, { parent: g });
  part(gk('bulb', () => new THREE.SphereGeometry(0.035, 10, 8)), R ? R.mats.bulb : M.corCove, 0, 0.48, 0, { parent: g });
  return g;
}
/** 挂画（程序化）：白色卡纸 + 油画 + 细金框。原来的 Poly Haven 画框模型每个 3.7k 面，全区 22 个 → 换成几十个面 */
function artFrame(parent, x, yb, z, ry, width, pal, seed) {
  const w = width * 0.86, h = width * 0.6;
  return canvasFrame(parent, x, yb + h / 2 + 0.04, z, ry, w, h, pal, seed, 0.07);
}
/** 程序化油画 + 细金框；mt>0 时画外加一圈卡纸 */
function canvasFrame(parent, x, y, z, ry, w, h, pal, seed, mt = 0) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; parent.add(g);
  const [pg, pm] = paintingPart(w - mt * 2, h - mt * 2, pal, seed);
  part(pg, pm, 0, 0, 0.024, { parent: g });
  if (mt > 0) part(bx(w, h, 0.012), M.matBoard, 0, 0, 0.012, { parent: g });
  const f = 0.035;
  for (const [fw, fh, fx, fy] of [[w + f * 2, f, 0, h / 2 + f / 2], [w + f * 2, f, 0, -h / 2 - f / 2], [f, h, -w / 2 - f / 2, 0], [f, h, w / 2 + f / 2, 0]]) part(rbox(fw, fh, 0.04, 0.008), M.brassPol, fx, fy, 0.02, { parent: g });
  return g;
}
/** 花瓶（车削 20 段，高 h）；flowers=true 插几枝干花 */
const VASE_PROF = [[0.001, 0], [0.17, 0], [0.29, 0.14], [0.32, 0.36], [0.25, 0.6], [0.13, 0.8], [0.13, 0.9], [0.17, 1], [0.14, 1], [0.1, 0.92], [0.001, 0.88]];
function vase(parent, u, y, v, h, m, flowers = false) {
  const g = new THREE.Group(); g.position.set(u, y, v); parent.add(g);
  const me = part(gk('vase', () => new THREE.LatheGeometry(VASE_PROF.map(([a, b]) => new THREE.Vector2(a, b)), 20)), m, 0, 0, 0, { parent: g });
  me.scale.setScalar(h);
  if (flowers) {
    const bud = mat(0xe9d9b0, { roughness: 0.9 });
    for (let i = 0; i < 5; i++) {
      const a = (i - 2) * 0.12, len = h * 1.1 + (i % 2) * 0.06;
      part(cyl(0.003, 0.003, len, 4), M.plantLeaf, Math.sin(a) * len * 0.5, h * 0.85 + len * 0.5, (i % 2 - 0.5) * 0.02, { parent: g, rz: -a });
      part(gk('bud', () => new THREE.SphereGeometry(0.022, 8, 6)), bud, Math.sin(a) * len, h * 0.85 + len * Math.cos(a), (i % 2 - 0.5) * 0.02, { parent: g });
    }
  }
  return g;
}
/** 一排精装书（替代 6.7 万面的百科全书模型） */
const BOOK_COLS = [0x7a2e2e, 0x2f4a6a, 0x3f5b47, 0xc9b28a, 0x1f2b44, 0x8a5a2a];
function bookRow(parent, x, y, z, width, ry, seed) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; parent.add(g);
  const r = rng(seed);
  let cx = -width / 2;
  while (cx < width / 2 - 0.035) {
    const t = 0.024 + r() * 0.022, h = 0.19 + r() * 0.07, d = 0.13 + r() * 0.04;
    part(bx(t, h, d), mat(BOOK_COLS[Math.floor(r() * BOOK_COLS.length)], { roughness: 0.75 }), cx + t / 2, h / 2, 0, { parent: g });
    part(bx(t + 0.002, 0.012, 0.004), M.brassPol, cx + t / 2, h * 0.82, d / 2, { parent: g });   // 书脊烫金线
    cx += t + 0.002;
  }
  // 书挡
  part(rbox(0.03, 0.16, 0.12, 0.008), M.brassPol, cx + 0.02, 0.08, 0, { parent: g });
  return g;
}
/** 小盆栽（茶几托盘上） */
function smallPlant(parent, u, y, v, seed) {
  const g = new THREE.Group(); g.position.set(u, y, v); parent.add(g);
  part(gk('spot', () => new THREE.LatheGeometry([[0.001, 0], [0.045, 0], [0.06, 0.02], [0.065, 0.09], [0.058, 0.095], [0.001, 0.085]].map(([a, b]) => new THREE.Vector2(a, b)), 16)), M.ceramic, 0, 0, 0, { parent: g });
  const r = rng(seed);
  for (let i = 0; i < 9; i++) {
    const a = i / 9 * TAU + r() * 0.4;
    const m = part(leafGeo(), i % 2 ? M.plantLeaf : M.plantLeaf2, Math.cos(a) * 0.015, 0.085, Math.sin(a) * 0.015, { parent: g });
    m.scale.setScalar(0.32 + r() * 0.12);
    m.rotation.set(0, -a + Math.PI / 2, 0); m.rotateX(-(0.35 + r() * 0.6));
  }
  return g;
}
const leafGeo = () => gk('leaf', () => { const s = new THREE.Shape(); s.moveTo(0, 0); s.quadraticCurveTo(0.09, 0.2, 0, 0.42); s.quadraticCurveTo(-0.09, 0.2, 0, 0); return new THREE.ShapeGeometry(s, 6); });
/** 书桌椅（程序化软包餐椅，替代 2.2 万面的模型）；本地 -z 是靠背 */
function deskChair(R, parent, u, v, ry) {
  const g = new THREE.Group(); g.position.set(u, 0, v); g.rotation.y = ry; parent.add(g);
  part(rbox(0.46, 0.08, 0.44, 0.03), R.mats.accent, 0, 0.47, 0.01, { parent: g, cast: true });
  part(rbox(0.44, 0.04, 0.42, 0.01), M.lacq, 0, 0.415, 0.01, { parent: g });
  const back = new THREE.Group(); back.position.set(0, 0.47, -0.2); back.rotation.x = -0.13; g.add(back);
  part(rbox(0.44, 0.5, 0.06, 0.03), R.mats.accent, 0, 0.3, 0, { parent: back, cast: true });
  part(rbox(0.46, 0.03, 0.07, 0.01), M.lacq, 0, 0.56, 0, { parent: back });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) part(cyl(0.017, 0.011, 0.42, 8), M.lacq, sx * 0.19, 0.2, sz * 0.18, { parent: g, rx: sz * 0.05 });
    part(cyl(0.012, 0.012, 0.03, 8), M.brassPol, sx * 0.19, 0.015, 0.19, { parent: g });
  }
  return g;
}
/** 立式相框（桌面小物） */
function photoFrame(parent, u, y, v, ry, pal, seed) {
  const g = new THREE.Group(); g.position.set(u, y, v); g.rotation.y = ry; parent.add(g);
  const t = new THREE.Group(); t.position.y = 0.105; t.rotation.x = -0.16; g.add(t);
  part(rbox(0.17, 0.22, 0.016, 0.004), M.brassPol, 0, 0, 0, { parent: t });
  const [pg, pm] = paintingPart(0.13, 0.18, pal, seed);
  part(pg, pm, 0, 0, 0.0085, { parent: t });
  part(bx(0.012, 0.16, 0.012), M.brassPol, 0, -0.03, -0.05, { parent: g, rx: 0.5 });
  return g;
}
/** 椭圆梳妆镜：镜面 + 铜框 + 深色背板 */
function ovalMirror(parent, u, yc, v, w, h) {
  const g = new THREE.Group(); g.position.set(u, yc, v); parent.add(g);
  const disc = gk('mirD', () => new THREE.CircleGeometry(0.5, 40));
  const back = part(disc, M.lacq, 0, 0, 0.004, { parent: g }); back.scale.set(w + 0.08, h + 0.08, 1);
  const mr = part(disc, M.mirror, 0, 0, 0.012, { parent: g }); mr.scale.set(w, h, 1);
  const rim = part(gk('mirT', () => new THREE.TorusGeometry(0.5, 0.03, 8, 40)), M.brassPol, 0, 0, 0.012, { parent: g }); rim.scale.set(w + 0.02, h + 0.02, 1);
  return g;
}

function buildDesk(R, P) {
  const g = R.g;
  const du = 5.4, dw = 1.5, dd = 0.55;
  blk(dw, 0.045, dd, M.lacq, du, 0.73, dd / 2 + 0.01, { parent: g, r: 0.012, cast: true });
  blk(dw - 0.12, 0.12, dd - 0.06, M.lacq, du, 0.61, dd / 2, { parent: g, r: 0.008 });
  for (const s of [-1, 1]) blk(0.18, 0.012, 0.01, M.brassPol, du + s * 0.35, 0.665, dd - 0.02, { parent: g });
  for (const su of [-1, 1]) for (const sv of [0.06, dd - 0.06]) part(cyl(0.016, 0.01, 0.61, 8), M.brassPol, du + su * (dw / 2 - 0.06), 0.305, sv, { parent: g });
  R.col(du - dw / 2, du + dw / 2, 0, dd + 0.02, 0, 0.8);
  // 镜子（模型优先）
  // 椭圆梳妆镜（程序化，替代 1.4 万面的雕花镜模型）
  ovalMirror(g, du, 1.52, 0.0, 0.62, 0.92);
  // 椅子（程序化）
  deskChair(R, g, du - 0.05, dd + 0.4, Math.PI + 0.18);
  R.col(du - 0.3, du + 0.22, dd + 0.15, dd + 0.65, 0, 1);
  // 桌面小物：花瓶、相框
  vase(g, du - 0.5, 0.775, 0.22, 0.3, M.ceramic, true);
  photoFrame(g, du + 0.48, 0.775, 0.2, 0.35, R.sc.art, R.num * 17);
  part(rbox(0.26, 0.04, 0.18, 0.008), mat(0x6b4a2f, { roughness: 0.6 }), du + 0.15, 0.795, 0.3, { parent: g, ry: -0.1 });
}

function buildLounge(R, P) {
  const g = R.g, L = R.L, sc = R.sc;
  // 窗边沙发（靠 v=0 墙）+ 圆茶几
  P.push(tryModel('Sofa_01', { parent: g, x: 7.9, y: 0, z: 0.38, rotY: 0, width: 1.75, collide: 0.05, cast: true }).then((m) => {
    if (!m) { blk(1.7, 0.42, 0.75, R.mats.accent, 7.9, 0.08, 0.42, { parent: g, r: 0.06 }); blk(1.7, 0.4, 0.18, R.mats.accent, 7.9, 0.45, 0.12, { parent: g, r: 0.06 }); R.col(7.05, 8.75, 0, 0.82, 0, 0.9); }
  }));
  // 圆茶几：碰撞盒要高过“脚 + 0.36 m”才会挡人（矮家具统一抬到 0.9 m）
  // 圆茶几（程序化）：大理石面 + 铜边 + 铜立柱 + 圆底座
  part(cyl(0.42, 0.42, 0.04, 24), M.marble, 7.9, 0.48, 1.75, { parent: g, cast: true });
  part(cyl(0.424, 0.424, 0.014, 24, true), M.brassPol, 7.9, 0.474, 1.75, { parent: g });
  part(cyl(0.045, 0.07, 0.44, 12), M.brassPol, 7.9, 0.24, 1.75, { parent: g, cast: true });
  part(cyl(0.22, 0.24, 0.025, 24), M.bronze, 7.9, 0.0125, 1.75, { parent: g });
  R.col(7.48, 8.32, 1.33, 2.17, 0, 0.9);
  // 抱枕放在沙发上
  for (const [dv, m] of [[-0.55, R.mats.runner], [0.55, R.mats.base]]) part(pillowGeo(0.42, 0.13, 0.42), m, 7.9 + dv, 0.64, 0.42, { parent: g, rx: 1.15 });
  // 茶几上的托盘 + 小绿植
  part(cyl(0.16, 0.16, 0.015, 24), M.brassPol, 7.85, 0.5075, 1.72, { parent: g });
  smallPlant(g, 7.85, 0.515, 1.72, R.num);
  // 角落休闲椅 + 边几 + 大绿植
  P.push(tryModel('mid_century_lounge_chair', { parent: g, x: 7.75, y: 0, z: L - 1.45, rotY: 2.45, height: 1.05, collide: 0.12, cast: true }).then((m) => {
    if (!m) { blk(0.85, 0.42, 0.85, M.leather, 7.95, 0.0, L - 1.3, { parent: g, r: 0.08, ry: 2.45 }); R.col(7.5, 8.4, L - 1.75, L - 0.85, 0, 0.9); }
  }));
  // 边几（程序化）
  part(cyl(0.24, 0.24, 0.03, 24), M.lacq, 6.9, 0.53, L - 0.42, { parent: g });
  part(cyl(0.03, 0.03, 0.52, 8), M.brassPol, 6.9, 0.26, L - 0.42, { parent: g });
  part(cyl(0.16, 0.17, 0.02, 20), M.bronze, 6.9, 0.01, L - 0.42, { parent: g });
  R.col(6.65, 7.15, L - 0.67, L - 0.17, 0, 0.9);
  table_lamp(g, 6.9, 0.545, L - 0.42, R.mats.shade, R, 0.7);
  // 大盆栽（程序化，替代 7 万面的模型）
  proceduralPlant(g, 8.6, L - 0.55, 1.2); R.col(8.35, 8.85, L - 0.8, L - 0.3, 0, 1);
  // 墙上的画
  P.push(artFrame(g, 5.6, 1.3, L - 0.05, Math.PI, 0.95, sc.art, R.num + 3));
  canvasFrame(g, 7.9, 1.58, 0.0, 0, 1.2, 0.68, sc.art.slice().reverse(), R.num * 3);
  buildLiving(R, P);
}

/** 起居区：电视隔断墙 + 三人沙发 + 长茶几 + 落地灯 + 地毯；门厅迷你吧 */
function buildLiving(R, P) {
  const g = R.g, sc = R.sc;
  const v0 = R.L - 5.0;                 // 与卫生间隔断同一条线
  const du1 = 3.3, du2 = 6.6, dh = 2.55, dt = 0.14, dc = (du1 + du2) / 2;
  // 隔断墙：起居一侧木饰面，卧室一侧墙布
  const wm = [M.lacq, M.lacq, M.lacq, M.lacq, M.plaster, M.panel];
  part(rbox(du2 - du1, dh, dt, 0.015), wm, dc, dh / 2, v0, { parent: g, cam: true, cast: true });
  blk(du2 - du1 + 0.04, 0.05, dt + 0.04, M.lacq, dc, dh, v0, { parent: g, r: 0.012 });
  for (const du of [-1.05, 1.05]) blk(0.012, dh - 0.4, 0.006, M.brassPol, dc + du, 0.2, v0 - dt / 2 - 0.003, { parent: g });
  R.col(du1, du2, v0 - 0.5, v0 + dt / 2, 0, dh);
  // 壁挂电视（关机：黑色亮面）+ 隐藏灯带
  const tvc = new THREE.MeshPhysicalMaterial({ color: 0x050607, roughness: 0.12, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 });
  part(rbox(1.42, 0.82, 0.04, 0.008), M.black, dc, 1.5, v0 - dt / 2 - 0.02, { parent: g });
  part(new THREE.PlaneGeometry(1.38, 0.78), tvc, dc, 1.5, v0 - dt / 2 - 0.041, { parent: g, ry: Math.PI });
  // 悬浮电视柜
  const cv = v0 - dt / 2 - 0.22;
  blk(2.3, 0.3, 0.42, M.lacq, dc, 0.32, cv, { parent: g, r: 0.012, cast: true });
  blk(2.2, 0.01, 0.02, R.mats.cove, dc, 0.31, cv - 0.15, { parent: g });
  for (const du of [-0.58, 0, 0.58]) blk(0.006, 0.26, 0.004, M.black, dc + du, 0.34, cv - 0.212, { parent: g });
  for (const du of [-0.86, -0.3, 0.3, 0.86]) blk(0.14, 0.012, 0.012, M.brassPol, dc + du, 0.55, cv - 0.214, { parent: g });
  bookRow(g, dc - 0.75, 0.62, cv + 0.02, 0.42, Math.PI, R.num);
  vase(g, dc + 0.8, 0.62, cv, 0.34, R.mats.vase);
  // 隔断卧室一侧：小画
  canvasFrame(g, dc + 0.6, 1.55, v0 + dt / 2 + 0.005, 0, 0.7, 0.5, sc.art.slice(1).concat(sc.art[0]), R.num * 11);
  // 三人沙发（朝电视）
  const sv = 2.85;
  P.push(tryModel('sofa_03', { parent: g, x: dc, y: 0, z: sv, rotY: 0, width: 2.2, cast: true }).then((m) => {
    if (!m) {
      blk(2.2, 0.36, 0.8, R.mats.accent, dc, 0.08, sv, { parent: g, r: 0.06, seg: 3, cast: true });
      blk(2.2, 0.42, 0.2, R.mats.accent, dc, 0.42, sv - 0.3, { parent: g, r: 0.08, seg: 3 });
      for (const s of [-1, 1]) blk(0.18, 0.55, 0.8, R.mats.accent, dc + s * 1.01, 0.08, sv, { parent: g, r: 0.07, seg: 3 });
    }
    R.col(dc - 1.1, dc + 1.1, sv - 0.38, sv + 0.36, 0, 0.9);
    for (const [du, m, rz] of [[-0.72, R.mats.runner, 0.15], [0.72, R.mats.base, -0.15]]) part(pillowGeo(0.42, 0.13, 0.42), m, dc + du, 0.66, sv - 0.17, { parent: g, rx: -0.35, rz });
  }));
  // 长茶几：大理石面 + 深色木框 + 铜脚
  const tv2 = 4.25;
  blk(1.15, 0.04, 0.6, M.marble, dc, 0.4, tv2, { parent: g, r: 0.012, cast: true });
  blk(1.1, 0.05, 0.55, M.lacq, dc, 0.35, tv2, { parent: g, r: 0.01 });
  blk(1.0, 0.02, 0.45, M.lacq, dc, 0.08, tv2, { parent: g });
  for (const su of [-1, 1]) for (const sv2 of [-1, 1]) part(cyl(0.013, 0.013, 0.35, 8), M.brassPol, dc + su * 0.51, 0.175, tv2 + sv2 * 0.23, { parent: g });
  R.col(dc - 0.6, dc + 0.6, tv2 - 0.32, tv2 + 0.32, 0, 0.9);
  // 茶几上的书 + 小托盘 + 果盘
  blk(0.28, 0.04, 0.2, mat(0x2e4057, { roughness: 0.7 }), dc - 0.3, 0.44, tv2 + 0.05, { parent: g });
  blk(0.24, 0.03, 0.17, mat(0xc9b28a, { roughness: 0.7 }), dc - 0.29, 0.48, tv2 + 0.04, { parent: g, ry: 0.15 });
  const bowl = [[0.001, 0], [0.06, 0], [0.14, 0.05], [0.16, 0.08], [0.15, 0.085], [0.001, 0.03]].map(([x, y]) => new THREE.Vector2(x, y));
  part(gk('fbowl', () => new THREE.LatheGeometry(bowl, 24)), M.brassPol, dc + 0.3, 0.44, tv2, { parent: g });
  const fruit = [[0xd9452b, 0.04], [0xe9b33c, 0.04], [0x7fae3c, 0.038], [0xd9452b, 0.036]];
  fruit.forEach(([c, r], i) => part(gk('fr' + r, () => new THREE.SphereGeometry(r, 12, 10)), mat(c, { roughness: 0.45 }), dc + 0.3 + Math.cos(i * 1.7) * 0.06, 0.5 + (i === 3 ? 0.05 : 0), tv2 + Math.sin(i * 1.7) * 0.06, { parent: g }));
  // 地毯
  const rugM = new THREE.MeshStandardMaterial({ map: rugTex(sc.rug.slice().reverse(), 2.8, 2.3, R.num * 13, 1), roughness: 1, normalMap: pbr('carpet', { tile: 0.5 }).normalMap });
  part(planeGeo(2.8, 2.3).rotateX(-Math.PI / 2), rugM, dc, FY + 0.012, 3.7, { parent: g });
  // 落地灯（沙发旁）
  const fl = new THREE.Group(); fl.position.set(dc + 1.45, 0, sv - 0.15); g.add(fl);
  part(cyl(0.16, 0.17, 0.03, 24), M.bronze, 0, 0.015, 0, { parent: fl, cast: true });
  part(cyl(0.012, 0.012, 1.45, 8), M.brassPol, 0, 0.75, 0, { parent: fl, cast: true });
  part(cyl(0.17, 0.22, 0.3, 28, true), R.mats.shade, 0, 1.55, 0, { parent: fl });
  part(cyl(0.172, 0.172, 0.008, 28, true), M.brassPol, 0, 1.7, 0, { parent: fl });
  part(gk('bulb', () => new THREE.SphereGeometry(0.035, 10, 8)), R.mats.bulb, 0, 1.5, 0, { parent: fl });
  R.col(dc + 1.3, dc + 1.6, sv - 0.3, sv, 0, 1.6);
  // ---- 门厅迷你吧（靠走廊墙）----
  const mv = 3.8, mw = 1.5;
  blk(0.5, 0.86, mw, M.lacq, 0.25, 0.06, mv, { parent: g, r: 0.01, cast: true });
  blk(0.46, 0.06, mw - 0.06, M.black, 0.23, 0, mv, { parent: g });
  blk(0.54, 0.04, mw + 0.04, M.marble, 0.27, 0.92, mv, { parent: g, r: 0.01 });
  for (const dv of [-mw / 4, mw / 4]) {
    blk(0.012, 0.76, mw / 2 - 0.03, M.panel, 0.505, 0.11, mv + dv, { parent: g, r: 0.003 });
    part(cyl(0.007, 0.007, 0.22, 8), M.brassPol, 0.525, 0.72, mv + dv + (dv < 0 ? mw / 4 - 0.08 : -mw / 4 + 0.08), { parent: g, rx: Math.PI / 2 });
  }
  // 咖啡机
  const cm = new THREE.Group(); cm.position.set(0.22, 0.94, mv - 0.45); g.add(cm);
  part(rbox(0.22, 0.3, 0.18, 0.02), M.black, 0, 0.15, 0, { parent: cm });
  part(rbox(0.16, 0.04, 0.14, 0.01), M.chrome, 0.04, 0.02, 0, { parent: cm });
  part(cyl(0.012, 0.012, 0.05, 8), M.chrome, 0.08, 0.17, 0, { parent: cm });
  part(cyl(0.03, 0.025, 0.06, 14, true), M.ceramic, 0.07, 0.07, 0, { parent: cm });
  // 托盘 + 酒杯 + 冰桶
  part(rbox(0.3, 0.015, 0.42, 0.006), M.brassPol, 0.24, 0.948, mv + 0.15, { parent: g });
  const stem = [[0.001, 0], [0.032, 0], [0.004, 0.01], [0.004, 0.09], [0.035, 0.12], [0.04, 0.19], [0.036, 0.19], [0.03, 0.125], [0.001, 0.1]].map(([x, y]) => new THREE.Vector2(x, y));
  for (const [du, dv] of [[0.17, 0.03], [0.3, 0.05], [0.2, 0.17]]) part(gk('wglass', () => new THREE.LatheGeometry(stem, 16)), M.glass, du, 0.956, mv + dv, { parent: g, receive: false });
  part(cyl(0.085, 0.07, 0.2, 20, true), M.chrome, 0.24, 1.055, mv + 0.55, { parent: g });
  part(cyl(0.035, 0.035, 0.32, 10), mat(0x2f5a2a, { roughness: 0.2, metalness: 0.1 }), 0.24, 1.12, mv + 0.55, { parent: g, rz: 0.2 });
  R.col(0, 0.55, mv - mw / 2, mv + mw / 2, 0, 1);
  canvasFrame(g, 0.0, 1.75, mv, Math.PI / 2, 1.1, 0.62, sc.art, R.num * 5);
}
function proceduralPlant(parent, u, v, h) {
  const g = new THREE.Group(); g.position.set(u, 0, v); parent.add(g);
  const pot = [[0.001, 0], [0.16, 0], [0.2, 0.05], [0.22, 0.38], [0.2, 0.4], [0.001, 0.4]].map(([x, y]) => new THREE.Vector2(x, y));
  part(gk('pot', () => new THREE.LatheGeometry(pot, 20)), M.ceramic, 0, 0, 0, { parent: g, cast: true });
  part(cyl(0.19, 0.19, 0.02, 16), M.soil, 0, 0.38, 0, { parent: g });
  const leaf = leafGeo();
  const r = rng(Math.round(u * 100 + v * 10));
  const up = new V3(0, 1, 0), d = new V3();
  for (let i = 0; i < 30; i++) {
    const a = i * 2.39996 + r() * 0.3, t = 0.25 + r() * 0.75, rad = 0.03 + t * 0.09;
    const lx = Math.cos(a) * rad, ly = 0.4 + t * (h - 0.75), lz = Math.sin(a) * rad;
    // 叶柄：从土面中心斜伸到叶片根部
    d.set(lx, ly - 0.39, lz); const len = d.length(); d.divideScalar(len);
    const st = part(cyl(0.005, 0.007, len, 5), M.plantLeaf2, lx / 2, 0.39 + (ly - 0.39) / 2, lz / 2, { parent: g });
    st.quaternion.setFromUnitVectors(up, d);
    const m = part(leaf, i % 2 ? M.plantLeaf : M.plantLeaf2, lx, ly, lz, { parent: g, cast: i % 3 === 0 });
    m.scale.setScalar(0.9 + r() * 0.6);
    m.rotation.set(0, -a + Math.PI / 2, 0); m.rotateX(-(0.25 + t * 0.9 + r() * 0.3));
  }
}

function buildWindowWall(R) {
  const g = R.gw, L = R.L;
  const u = UG;
  const dv0 = L / 2 - 0.55, dv1 = L / 2 + 0.55;
  R.balDoor = { v0: dv0, v1: dv1 };
  const mull = [0.03, L * 0.15, L * 0.3, dv0, dv1, L * 0.7, L * 0.85, L - 0.03];
  for (const v of mull) part(bx(0.07, HC, 0.05), M.bronze, u, HC / 2, v, { parent: g });
  blk(0.09, 0.05, L, M.bronze, u, 0, L / 2, { parent: g });
  blk(0.09, 0.07, L, M.bronze, u, HC - 0.07, L / 2, { parent: g });
  // 固定玻璃
  for (let i = 0; i < mull.length - 1; i++) {
    if (Math.abs(mull[i] - dv0) < 1e-3) continue;
    const a = mull[i], b = mull[i + 1];
    part(bx(0.012, HC - 0.12, b - a - 0.05), M.glass, u, (HC - 0.12) / 2 + 0.05, (a + b) / 2, { parent: g, receive: false, cam: true });
  }
  // 推拉门（玻璃 + 框），打开时滑到右侧固定玻璃外面
  const sl = new THREE.Group(); sl.position.set(u + 0.075, 0, dv0); g.add(sl);
  const w = dv1 - dv0;
  part(bx(0.012, HC - 0.16, w - 0.08), M.glass, 0, (HC - 0.16) / 2 + 0.07, w / 2, { parent: sl, receive: false, cam: true });
  for (const v of [0.02, w - 0.02]) part(bx(0.05, HC - 0.08, 0.04), M.bronze, 0, (HC - 0.08) / 2 + 0.03, v, { parent: sl });
  blk(0.05, 0.05, w, M.bronze, 0, 0.03, w / 2, { parent: sl }); blk(0.05, 0.05, w, M.bronze, 0, HC - 0.1, w / 2, { parent: sl });
  part(cyl(0.012, 0.012, 0.5, 8), M.brassPol, -0.04, 1.05, w - 0.09, { parent: sl });
  R.dyn.slide = keep(sl); R.dyn.slideW = w;
  // 碰撞：玻璃墙（门洞除外）；窗帘拉上时门洞也挡住
  R.col(u - 0.05, u + 0.12, 0, dv0, 0, HC);
  R.col(u - 0.05, u + 0.12, dv1, L, 0, HC);
  R.dyn.doorCol = R.col(u - 0.05, u + 0.12, dv0, dv1, 0, HC);
  R.dyn.doorColBox = R.dyn.doorCol.clone(); R.dyn.doorCol.makeEmpty();
  // 推拉门玻璃扇本身的碰撞：门洞里还被玻璃挡着的那一段（每帧跟着滑动更新）
  R.dyn.slideCol = R.col(u - 0.05, u + 0.12, dv0, dv1, 0, HC);
  // 窗帘：两片，从两端向中间合拢
  const cu = UG - 0.22;
  // 两片窗帘合在一个网格里（一次绘制）
  R.dyn.curtains = [[0.04, 1], [L - 0.04, -1]].map(([anchor, dir]) => ({ anchor, dir, full: (L / 2) * 1.35 }));
  const cm = keep(clothMesh(HIGH ? 64 : 40, HIGH ? 24 : 12, R.mats.curtain, g, 2)); cm.castShadow = true;
  world.camBlockers.push(cm);   // 拉上的窗帘挡镜头（从阳台看不会穿进屋里）
  R.dyn.curtMesh = cm;
  // 纱帘（常驻在两端，半透明，两片一个网格）
  const sheer = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, roughness: 0.9, side: THREE.DoubleSide, depthWrite: false });
  const sm = keep(clothMesh(HIGH ? 32 : 20, 2, sheer, g, 2)); sm.receiveShadow = false;
  const sh = [[0.02, 1], [L - 0.02, -1]], wd = 0.42;
  writeCloth(sm, (a, b, k) => { const [anchor, dir] = sh[k]; const v = anchor + dir * a * wd; return [cu + 0.1 + 0.045 * Math.sin(a * 6 * TAU), 0.06 + b * (HC - 0.22), v, a * 2.5, b * 3]; });
  curtainWrite(R, 0);
  // 窗帘轨道
  blk(0.03, 0.02, L - 0.1, M.bronze, cu, HC - 0.16, L / 2, { parent: g });
}
function curtainWrite(R, k) {
  const cu = UG - 0.22, H = HC - 0.2;
  const w = lerp(0.5, R.L / 2 + 0.03, k);
  const N = 10;
  const As = R.dyn.curtains.map((c) => clamp(Math.sqrt(Math.max(0, c.full * c.full - w * w)) / (4.6 * N), 0.022, 0.15));
  writeCloth(R.dyn.curtMesh, (a, b, i) => {
    const c = R.dyn.curtains[i], A = As[i];
    const t = a, y = 0.04 + b * H;
    const hem = Math.pow(1 - b, 3) * 0.3;
    const wave = Math.sin(t * N * TAU) * A * (1 + hem) + Math.sin(t * 3.1 + b * 1.7) * 0.01;
    // 下摆：每个褶的“凸处”略垂低一点（布的重量），而不是锯齿
    const yy = b < 1e-3 ? y - 0.012 * (0.5 + 0.5 * Math.cos(t * N * TAU)) : y;
    return [cu + wave, yy, c.anchor + c.dir * t * w * (1 + hem * 0.04), t * c.full, yy];
  });
}

/** 阳台小圆桌 + 两把柚木扶手椅（程序化，替代 1 万面的户外桌椅模型） */
function balconySet(R, g, u, v) {
  part(cyl(0.34, 0.34, 0.035, 24), M.teakRail, u, 0.72, v, { parent: g, cast: true });
  part(cyl(0.025, 0.03, 0.7, 8), M.bronze, u, 0.36, v, { parent: g });
  part(cyl(0.2, 0.22, 0.02, 20), M.bronze, u, 0.01, v, { parent: g });
  for (const dv of [-0.68, 0.68]) {
    const c = new THREE.Group(); c.position.set(u, 0, v + dv); c.rotation.y = dv < 0 ? 0 : Math.PI; g.add(c);
    part(rbox(0.46, 0.04, 0.44, 0.012), M.teakRail, 0, 0.42, 0, { parent: c, cast: true });
    part(rbox(0.42, 0.06, 0.4, 0.03), M.cushion, 0, 0.47, 0.01, { parent: c });
    for (let i = 0; i < 3; i++) part(rbox(0.42, 0.07, 0.02, 0.008), M.teakRail, 0, 0.6 + i * 0.1, -0.215 - i * 0.012, { parent: c, rx: -0.12 });
    for (const sx of [-1, 1]) {
      part(cyl(0.012, 0.012, 0.42, 6), M.bronze, sx * 0.215, 0.21, 0.19, { parent: c });
      part(cyl(0.012, 0.012, 0.84, 6), M.bronze, sx * 0.215, 0.42, -0.205, { parent: c, rx: -0.06 });
      part(rbox(0.05, 0.025, 0.44, 0.01), M.teakRail, sx * 0.225, 0.64, -0.01, { parent: c });
      part(cyl(0.01, 0.01, 0.22, 6), M.bronze, sx * 0.225, 0.53, 0.19, { parent: c });
    }
  }
  R.col(u - 0.3, u + 0.3, v - 0.95, v + 0.95, 0, 0.9);
}
function buildBalcony(R, P) {
  // 阳台家具放在窗户组里：从别的阳台 / 船外的镜头也看得到（房间内部组只在镜头进房时才画）
  const g = R.gw, L = R.L;
  balconySet(R, g, 10.5, L / 2 + 2.6);   // balconySet 用传进来的组
  // 花槽 + 草
  blk(0.4, 0.5, 1.4, M.teakRail, 11.35, 0, 1.2, { parent: g, r: 0.02, cast: true });
  R.col(11.15, 11.55, 0.5, 1.9, 0, 0.9);
  const grass = new THREE.InstancedMesh(gk('blade', () => { const s = new THREE.Shape(); s.moveTo(-0.012, 0); s.lineTo(0.012, 0); s.lineTo(0, 0.42); return new THREE.ShapeGeometry(s); }), M.plantLeaf2, 70);
  const r = rng(R.num), q = new THREE.Quaternion(), e = new THREE.Euler(), m4 = new THREE.Matrix4(), sv = new V3();
  for (let i = 0; i < 70; i++) { e.set((r() - 0.5) * 0.6, r() * TAU, (r() - 0.5) * 0.6); q.setFromEuler(e); const sc = 0.6 + r() * 0.7; m4.compose(new V3(11.35 + (r() - 0.5) * 0.3, 0.48, 1.2 + (r() - 0.5) * 1.25), q, sv.set(sc, sc, sc)); grass.setMatrixAt(i, m4); }
  g.add(grass);
}

// ============================================================
//  互动：开关灯 / 窗帘 / 睡觉
// ============================================================
function toggleLights(R) {
  R.lightsOn = !R.lightsOn; sfx('clack');
  toast(R.lightsOn ? '💡 灯亮了' : '🌙 灯关了', 1.4);
}
function toggleCurtains(R) {
  R.curtTarget = R.curtTarget > 0.5 ? 0 : 1; sfx('swish');
  toast(R.curtTarget ? '拉上窗帘' : '拉开窗帘', 1.2);
}

// ============================================================
//  睡觉：自定义过场模式 cabinSleep
//   走到床边 → 坐床沿 → 抬腿躺下 → 拉被子 →（Esc/E 可随时起床）→ 黑屏 → 昼夜切换 → 掀被 → 坐起 → 站起
//   镜头：电影式机位（不跟角色挤在一起），结束时无缝交还给跟随镜头
// ============================================================
const SL = { R: null, side: -1, cancel: false, canCancel: false, skip: false, canSkip: false, skipP: null, skipR: null, phase: '', camPos: new V3(), look: new V3(), camT: new V3(), lookT: new V3(), k: 2.2, prevDist: 5.2, orbit: 0, lookMode: 'body' };
const rotXZ = (v, yaw) => { const c = Math.cos(yaw), s = Math.sin(yaw); return new V3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c); };
const angLerp = (a, b2, k) => { let d = b2 - a; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return a + d * k; };
const localU = (R, p) => R.s * p.x - XI;
const _sc = new V3(), _sh = new V3(), _sp = new V3(), _dir = new V3();
function sleepHud() {
  if (!SL.R) { hideMini(); rebuildTouchButtons(); return; }
  const R = SL.R;
  const txt = SL.skip ? '⏩ 跳过' : SL.phase === 'sleep' ? '💤 呼……' : SL.phase === 'wake' ? '☀️ 起床啦' : SL.cancel ? '好吧，不睡了' : '准备睡一觉';
  const hint = [SL.canSkip && (IS_TOUCH ? '点“跳过”直接睡醒' : 'Esc：跳过'), SL.canCancel && (IS_TOUCH ? '点“起床”不睡了' : 'E：不睡了，起床')].filter(Boolean).join(' · ') || '稍等片刻……';
  showMini(`<div class="row"><span>🛏️ ${R.num}${R.mine ? ' · 你的房间' : ''}</span><b>${txt}</b></div><div class="hint">${hint}</div>`);
  rebuildTouchButtons();
}
/** 跳过：立刻黑屏，当前这一小段动作做完后直接“睡醒”站在床边 */
function requestSkip() {
  if (SL.skip || !SL.canSkip) return;
  SL.skip = true; SL.canSkip = false; SL.canCancel = false; sfx('ui');
  $('fade').style.opacity = '1';
  if (SL.skipR) SL.skipR();
  sleepHud();
}
registerMode('cabinSleep', {
  enter() { setPrompt('', ''); },
  update(dt) { avatar.update(dt, { speed: 0 }); sleepCam(dt); },
  key(code, down) {
    if (!down) return;
    if (code === 'Escape') requestSkip();
    else if (code === 'KeyE') {
      if (SL.canCancel) { SL.cancel = true; SL.canCancel = false; SL.canSkip = false; sfx('ui'); sleepHud(); }
      else requestSkip();          // 已经睡着了：E 也是跳过
    }
  },
  look(dx) { SL.orbit = clamp(SL.orbit - dx * 0.002, -0.45, 0.45); },
  zoom() {},
  joystick: false,                 // 手机上睡觉时隐藏摇杆
  pointerLock: true,
  touch: () => [
    ...(SL.canCancel ? [{ code: 'KeyE', label: '起床', icon: '☀️' }] : []),
    ...(SL.canSkip ? [{ code: 'Escape', label: '跳过', icon: '⏩', big: true }] : []),
  ],
});
/** 电影式镜头：机位平滑移动，绕看点小幅转动（鼠标/手指），并且不穿墙 */
function sleepCam(dt) {
  const k = damp(SL.k, dt);
  if (SL.lookMode === 'head') _sh.copy(avatar.root.position).add(_sp.set(0, 1.55, 0));
  else {
    const bh = avatar.bones && avatar.bones.Head, bp = avatar.bones && avatar.bones.pelvis;
    if (bh && bp) { bh.getWorldPosition(_sh); bp.getWorldPosition(_sp); _sh.lerp(_sp, 0.45); }
    else _sh.copy(avatar.root.position).add(_sp.set(0, 1.1, 0));
  }
  SL.lookT.copy(_sh);
  _sc.copy(SL.camT).sub(SL.lookT);
  if (SL.orbit) _sc.applyAxisAngle(_sp.set(0, 1, 0), SL.orbit);
  const len = _sc.length();
  _dir.copy(_sc).divideScalar(len || 1);
  raycaster.set(SL.lookT, _dir); raycaster.far = len + 0.25;
  const hits = raycaster.intersectObjects(world.camBlockers, false);
  const d = hits.length ? Math.max(0.6, hits[0].distance - 0.25) : len;
  _sc.copy(SL.lookT).addScaledVector(_dir, d);
  SL.camPos.lerp(_sc, k); SL.look.lerp(SL.lookT, damp(SL.k * 1.6, dt));
  camera.position.copy(SL.camPos); camera.lookAt(SL.look);
  avatar.root.visible = true;
}
/** 交还镜头：根据当前机位反算跟随镜头的 yaw/pitch/距离 → 切回 walk 时画面不跳 */
function handBackCam() {
  _sh.copy(player.pos).add(_sp.set(0, 1.55, 0));
  _sc.copy(camera.position).sub(_sh);
  const d = Math.max(0.8, _sc.length());
  cam.yaw = Math.atan2(_sc.x, _sc.z); cam.pitch = clamp(Math.asin(clamp(_sc.y / d, -1, 1)), -0.4, 1.3);
  cam.cur = d; cam.dist = SL.prevDist;
}

// ---- 昼夜切换前的着色器预编译 ----
// 第一次切到夜里（换了环境贴图）全船上百个材质都要换着色器，同步编译会卡十几秒。
// 所以睡着黑屏后、真正切换前，在同一个 JS 任务里：切到目标昼夜 → renderer.compile（只下发编译命令，
// 浏览器用 KHR_parallel_shader_compile 在后台并行编译）→ 立刻切回来。中间不会渲染任何一帧，玩家看不到；
// 然后在黑屏里等这些程序编译完（最多 12 秒）。编译期间偶尔的掉帧也都藏在黑屏里。
const warmed = new Map();   // night(bool) → WebGLProgram[]
function warmDayNight(n) {
  if (warmed.has(n) || world.night === n) return;
  const r = window.__cruise && window.__cruise.renderer;
  if (!r || !r.info || !r.info.programs) return;
  const before = new Set(r.info.programs);
  const groups = window.__cruise.areaGroups ? Object.values(window.__cruise.areaGroups) : [];
  const vis = groups.map((g) => g.visible);
  try {
    setNight(n);
    for (const g of groups) g.visible = true;       // 和启动预热一样：所有区域都算进来
    r.compile(scene, camera);
  } catch (e) { console.warn('预编译昼夜着色器失败', e); }
  finally {
    groups.forEach((g, i) => { g.visible = vis[i]; });
    setNight(!n);
  }
  warmed.set(n, r.info.programs.filter((p) => !before.has(p)));
}
/** 黑屏里调用：预编译 → 等后台编译完（不阻塞；超时就算了）→ 分帧做“首次使用”（取 uniform/attribute 位置），
 *  这样真正切换昼夜的那一帧只剩普通渲染 */
async function warmReady(n, maxSec = 12) {
  warmDayNight(n);
  const list = warmed.get(n);
  if (!list || !list.length) return;
  const tick = () => new Promise((res) => setTimeout(res, 30));
  const t0 = performance.now();
  while (performance.now() - t0 < maxSec * 1000) {
    let all = true;
    for (const p of list) { try { if (p.isReady && !p.isReady()) { all = false; break; } } catch (e) { /* ignore */ } }
    if (all) break;
    await tick();
  }
  let t1 = performance.now();
  for (const p of list) {
    try { p.getUniforms(); p.getAttributes(); } catch (e) { /* ignore */ }
    if (performance.now() - t1 > 12) { await tick(); t1 = performance.now(); }
  }
  list.length = 0;
}

async function sleepIn(R, side = -1) {
  if (sleeping) return;
  const c = calibration();
  if (!c || !c.sit || !c.lie || !avatar || avatar.kind !== 'skinned') return sleepInSimple(R, side);
  sleeping = true;
  const goNight = !world.night;
  const fade = $('fade');
  const b = R.bed, Vb = R.Vb;
  Object.assign(SL, { R, side, cancel: false, canCancel: true, skip: false, canSkip: true, phase: 'in', orbit: 0, prevDist: cam.dist, k: 2.2, lookMode: 'body' });
  SL.skipP = new Promise((res) => { SL.skipR = res; });
  // 可被“跳过”提前结束的等待（只用于纯等待；会移动角色的补间一定要走完，免得跳过后又被改写位置）
  const nap = (sec) => Promise.race([wait(sec), SL.skipP]);
  const go = () => !SL.cancel && !SL.skip;
  SL.camPos.copy(camera.position);
  SL.look.copy(avatar.root.position).add(_sp.set(0, 1.4, 0));
  // 开场机位：床尾斜上方、离床远一点，能看到整张床和走过去的人
  SL.camT.copy(R.W(7.6, 2.35, Vb + side * 1.75));
  const floorY = player.pos.y;
  // 坐床沿：面朝床外侧
  const yawS = R.yaw(side > 0 ? 0 : Math.PI);
  const S = R.W(4.4, b.MT, Vb + side * (b.BW / 2 - 0.16));
  const rootSit = S.clone().sub(rotXZ(c.sit.pelvis, yawS)); rootSit.y = S.y + 0.06 - c.sit.pelvis.y;
  const standP = new V3(rootSit.x, floorY, rootSit.z);
  // 躺姿：头朝床头、脚朝床尾
  const P = R.W(b.cu - 0.08, b.MT + 0.16, Vb + side * 0.42);   // 骨盆的目标位置
  const feetYaw = R.yaw(Math.PI / 2);
  const bodyAng = Math.atan2(c.lie.head.x - c.lie.pelvis.x, c.lie.head.z - c.lie.pelvis.z);
  const yawL = feetYaw + Math.PI - bodyAng;
  const pelS = S.clone(); pelS.y = S.y + 0.06;
  R.dyn.blanket.bodyV = side * 0.42;
  const deco = R.dyn.deco, decoFrom = R.dyn.decoHome.clone(), decoTo = R.dyn.benchTop.clone();
  let pose = 'stand', blanketOn = false, slept = false, nightDone = false;
  const wasCurt = R.curtTarget, wasLight = R.lightsOn;
  setMode('cabinSleep'); sleepHud();
  // 坐 ↔ 躺：骨盆沿直线移动、身体转向，偏移量跟着动作混合权重一起插值（避免甩动）
  const swing = async (toLie, dur = 1.35) => {
    avatar.play(toLie ? 'lie' : 'sit', { fade: dur * 0.95 });
    sfx('sheet');
    await tween(dur, (k) => {
      const e = easeInOut(k), w = clamp(k / 0.95, 0, 1);
      const t = toLie ? e : 1 - e, wt = toLie ? w : 1 - w;
      const yaw = angLerp(yawS, yawL, t);
      const off = new V3().lerpVectors(c.sit.pelvis, c.lie.pelvis, wt);
      const pel = new V3().lerpVectors(pelS, P, t);
      const r = pel.sub(rotXZ(off, yaw)); r.y = pelS.y + (P.y - pelS.y) * t + Math.sin(t * Math.PI) * 0.08 - off.y;
      avatar.root.position.copy(r); avatar.root.rotation.set(0, yaw, 0);
    });
  };
  const blanketTo = async (on) => {
    const bh = avatar.bones && avatar.bones.Head;
    if (on && bh) { bh.getWorldPosition(_sh); R.dyn.blanket.lenMax = clamp(b.Fu - (localU(R, _sh) + 0.36), 0.9, 1.5); }
    sfx('sheet');
    const k0 = R.dyn.blanket.k;
    await tween(on ? 1.1 : 0.8, (k) => blanketWrite(R, lerp(k0, on ? 1 : 0, easeInOut(k))));
    blanketOn = on;
  };
  try {
    // 1) 装饰抱枕挪到床尾凳、睡枕放平，同时走到床边
    const walkP = actions.walkTo(standP, { yaw: yawS });
    const p0 = R.dyn.pilK || 0;
    await tween(0.9, (k) => {
      const e = easeInOut(k);
      deco.position.set(lerp(decoFrom.x, decoTo.x, e), lerp(decoFrom.y, decoTo.y, e) + Math.sin(e * Math.PI) * 0.35, lerp(decoFrom.z, decoTo.z, e));
      deco.scale.setScalar(lerp(1, 0.8, e));
      pillowPose(R, lerp(p0, 1, e));
    });
    await walkP;
    // 2) 坐床沿
    if (go()) {
      const done = avatar.once('sitDown'); avatar.play('sit'); sfx('cushion');
      const y0 = avatar.root.position.y;
      await tween(0.9, (k) => { avatar.root.position.y = lerp(y0, rootSit.y, easeInOut(k)); });
      await done; pose = 'sit';
      await nap(0.35);
    }
    // 3) 抬腿躺下
    if (go()) {
      SL.camT.copy(R.W(6.6, 2.35, Vb + side * 1.2));
      await swing(true); pose = 'lie';
      player.pos.copy(avatar.root.position); player.yaw = yawL;
    }
    // 4) 拉被子
    if (go()) await blanketTo(true);
    // 5) 闭眼前的片刻（还可以反悔）
    if (go()) {
      R.curtTarget = 1; R.lightsOn = false; SL.k = 1.2;
      SL.camT.copy(R.W(5.7, 2.45, Vb + side * 0.6));
      await nap(1.6);
    }
    if (go()) {
      // 6) 睡着：不能再反悔，但还可以跳过
      SL.canCancel = false; SL.phase = 'sleep'; sleepHud();
      fade.style.opacity = '1';
      await nap(1.1);
      await warmReady(goNight);         // 黑屏里等后台着色器编译完，切换时不卡
      if (!SL.skip) { sfx('snore'); toast(goNight ? '💤 呼……一觉睡到了晚上' : '💤 呼……一觉睡到了天亮', 2.6); }
      setNight(goNight); nightDone = true;
      await nap(0.9); if (!SL.skip) sfx('snore');
      await nap(0.9);
      if (!SL.skip) {
        SL.canSkip = false;
        R.lightsOn = goNight ? true : wasLight; R.curtTarget = goNight ? wasCurt : 0;
        R.level = R.lightsOn ? 1 : 0; R.curtK = R.curtTarget; curtainWrite(R, R.curtK);
        SL.phase = 'wake'; sleepHud();
        fade.style.opacity = '0';
        await wait(1.0);
        slept = true;
      }
    } else if (SL.cancel) { R.curtTarget = wasCurt; R.lightsOn = wasLight; }
  } catch (e) { console.error('睡觉流程出错', e); fade.style.opacity = '0'; }
  if (SL.skip) {
    // ---- 跳过：黑屏里把一切归位，直接站在床边醒来 ----
    try {
      SL.canCancel = false; SL.canSkip = false; SL.phase = 'sleep'; sleepHud();
      fade.style.opacity = '1';
      await wait(0.85);                 // 等黑屏完全盖住（CSS 0.8 s）
      if (!nightDone) await warmReady(goNight);
      if (!nightDone) { setNight(goNight); nightDone = true; toast(goNight ? '💤 一觉睡到了晚上' : '💤 一觉睡到了天亮', 2.2); }
      R.lightsOn = goNight ? true : wasLight; R.curtTarget = goNight ? wasCurt : 0;
      R.level = R.lightsOn ? 1 : 0; R.curtK = R.curtTarget; curtainWrite(R, R.curtK);
      blanketWrite(R, 0); blanketOn = false; pillowPose(R, 0);
      deco.position.copy(decoFrom); deco.scale.setScalar(1);
      avatar.play('idle', { fade: 0.01 });
      actions.teleport(standP, yawS);
      // 镜头放到身后默认位置
      cam.yaw = yawS + Math.PI; cam.pitch = 0.3; cam.dist = SL.prevDist; cam.cur = SL.prevDist;
      sleeping = false; SL.R = null; hideMini();
      setMode('walk');
      await wait(0.25);
      fade.style.opacity = '0';
      check('sleep');
      toast(goNight ? '🌙 天黑了，甲板上的灯都亮起来了' : '☀️ 早上好！去甲板上晒晒太阳吧', 3);
    } catch (e) {
      console.error('跳过睡觉出错', e);
      fade.style.opacity = '0'; SL.R = null; hideMini(); sleeping = false; actions.teleport(standP); setMode('walk');
    }
    return;
  }
  // ---- 起床（正常醒来或中途取消都走这里）----
  try {
    SL.canCancel = false; SL.canSkip = false; sleepHud(); SL.k = 2.0;
    if (blanketOn) await blanketTo(false);
    if (pose === 'lie') {
      SL.camT.copy(R.W(7.2, 2.1, Vb + side * 1.6));
      await swing(false, 1.2); pose = 'sit';
    }
    const p1 = R.dyn.pilK ?? 1;
    const decoBack = tween(1.0, (k) => {
      const e = easeInOut(k);
      deco.position.set(lerp(decoTo.x, decoFrom.x, e), lerp(decoTo.y, decoFrom.y, e) + Math.sin(e * Math.PI) * 0.3, lerp(decoTo.z, decoFrom.z, e));
      deco.scale.setScalar(lerp(0.8, 1, e));
      pillowPose(R, lerp(p1, 0, e));
    });
    SL.lookMode = 'head';
    if (pose === 'sit') {
      const done = avatar.once('standUp'); avatar.play('idle');
      const y0 = avatar.root.position.y;
      await tween(0.75, (k) => { avatar.root.position.y = lerp(y0, floorY, easeInOut(k)); });
      await done;
    }
    await decoBack;
    deco.position.copy(decoFrom); deco.scale.setScalar(1);
    await wait(0.3);
    player.pos.copy(avatar.root.position); player.pos.y = floorY; player.vel.set(0, 0, 0); player.yaw = avatar.root.rotation.y;
    avatar.root.position.copy(player.pos);
  } catch (e) {
    console.error('起床流程出错', e);
    blanketWrite(R, 0); R.dyn.deco.position.copy(R.dyn.decoHome); R.dyn.deco.scale.setScalar(1);
    const pk = R.dyn.pilK || 0; tween(0.5, (k) => pillowPose(R, lerp(pk, 0, easeInOut(k))));
    actions.teleport(standP);
  }
  fade.style.opacity = '0';
  handBackCam();
  SL.R = null; hideMini();
  sleeping = false;
  setMode('walk');
  if (slept) {
    check('sleep');
    toast(goNight ? '🌙 天黑了，甲板上的灯都亮起来了' : '☀️ 早上好！去甲板上晒晒太阳吧', 3);
  }
}
/** 没有骨骼角色时的简化流程（程序化角色）：躺下后可以 Esc/E 跳过 */
async function sleepInSimple(R, side) {
  sleeping = true;
  const goNight = !world.night, fade = $('fade');
  const approach = R.W(4.75, 0, R.Vb + side * 1.45); approach.y = player.pos.y;
  let skipR = null; const skipP = new Promise((res) => { skipR = res; });
  const nap = (sec) => Promise.race([wait(sec), skipP]);
  try {
    await actions.lieOn({ pos: R.W(R.bed.cu - 0.08, R.bed.MT + 0.04, R.Vb + side * 0.42), yaw: R.yaw(Math.PI / 2), approach });
    actions.busy((code, down) => { if (down && (code === 'Escape' || code === 'KeyE')) skipR(); }, [{ code: 'Escape', label: '跳过', icon: '⏩', big: true }]);
    rebuildTouchButtons();
    fade.style.opacity = '1'; await nap(1.2); await warmReady(goNight); setNight(goNight); await nap(1.2); fade.style.opacity = '0'; await nap(0.8);
    actions.busy(null, []); rebuildTouchButtons();
    await actions.getUp({ to: approach });
    check('sleep');
  } catch (e) { console.error(e); fade.style.opacity = '0'; actions.setCam(null); setMode('walk'); }
  sleeping = false;
}
/** 睡枕姿势：e=0 竖靠床头，e=1 放平（数值记在 R.dyn.pilK，下次从当前位置补间） */
function pillowPose(R, e) {
  R.dyn.pilK = e;
  for (const p of R.dyn.pillows) {
    const a = p.stand, b = p.flat;
    p.m.position.set(lerp(a[0], b[0], e), lerp(a[1], b[1], e), p.m.position.z);
    p.m.rotation.x = lerp(a[2], b[2], e);
  }
}

// ============================================================
//  每帧：门、推拉门、窗帘、灯光、房间可见性
// ============================================================
/** 玩家是否在这间房的室内（不含阳台、走廊） */
function inRoom(R) {
  const p = player.pos; if (p.y > 3 || p.y < -1) return false;
  const u = localU(R, p); if (u < 0.02 || u > UG - 0.05) return false;
  return p.z > R.za && p.z < R.zb;
}
function roomAt(p) {
  if (p.y > 4.6 || p.y < -1) return null;
  const ax = Math.abs(p.x);
  if (ax < XI - 0.05 || ax > XE + 0.6) return null;
  const s = p.x > 0 ? 1 : -1;
  for (const R of rooms) if (R.s === s && p.z > R.za - 0.12 && p.z < R.zb + 0.12) return R;
  return null;
}
/** 玩家是否在这间房的阳台上 */
function onBalcony(R) {
  const p = player.pos; if (p.y > 3 || p.y < -1) return false;
  const u = localU(R, p); return u > UG + 0.05 && u < XE - XI && p.z > R.za && p.z < R.zb;
}
const inCorridor = (p) => Math.abs(p.x) < XI && p.z > 5.5 && p.z < 40.5 && p.y < 4.6;
/** 镜头是否在 1 层船舱内部附近（走廊、门组需要画） */
const nearDeck1 = (p) => p.y > -1 && p.y < 4.4 && p.z > -26 && p.z < 62 && Math.abs(p.x) < XG;
const _w = new V3();
let lastPrompt = '';
function update(dt, t) {
  if (!avatar) return;
  const ap = avatar.root.position, cp = camera.position;
  const pr = roomAt(ap), cc = inCorridor(cp), apc = inCorridor(ap);
  // 镜头在船舷外（栏杆以外）时只算“人所在的那间”：绕到邻居窗外不会让邻居室内和假景来回切换
  let cr = roomAt(cp);
  if (cr && Math.abs(cp.x) > XE - 0.1 && cr !== pr) cr = null;
  // 镜头在某间房的室内（不含阳台）或走廊里：别的房间的窗墙、走廊另一侧都被墙挡住，不用画
  const camIn = cc || (!!cr && localU(cr, cp) < UG - 0.02);
  const camRoomIn = !cc && !!cr && localU(cr, cp) < UG - 0.02;
  // 走廊：镜头在室内且这间房门关着时看不到走廊
  const corVis = nearDeck1(cp) && !(camRoomIn && cr.doorK < 0.02 && pr === cr);
  if (corG.visible !== corVis) corG.visible = corVis;
  for (const R of rooms) { try { updateRoom(R, dt, t, ap, cp, pr, cr, cc, apc, corVis, camIn); } catch (e) { if (!R.err) { R.err = true; console.error('客房更新出错', R.num, e); } } }
  roomLights(dt, cr, pr);
  // 远景替身：区域组被剔除时显示（区域组的可见性是上一帧 main.js 决定的，差一帧看不出来）
  if (!farLOD.parent && corG.parent && corG.parent !== scene) scene.add(farLOD);
  const areaVis = !corG.parent || corG.parent.visible;
  if (farLOD.visible === areaVis) farLOD.visible = !areaVis;
  if (farLOD.visible) { const e = night ? 0.95 : 0; for (const m of farLOD.children) m.material.emissiveIntensity = e; }
  // 公共 UI 小问题的兜底：离开所有互动范围时，手机上的“互动”按钮也要消失（ui.js 只在出现提示时才通知重建）
  if (IS_TOUCH && promptState.text !== lastPrompt) { if (!promptState.text) rebuildTouchButtons(); lastPrompt = promptState.text; }
}
/** 人正朝 target 走来、预计 sec 秒内到（提前开门，跑步时不会撞上还没开完的门） */
function arriving(ap, target, dist, sec) {
  const vx = player.vel.x, vz = player.vel.z;
  const toward = -((ap.x - target.x) * vx + (ap.z - target.z) * vz) / Math.max(dist, 1e-3);
  return toward > 0.5 && (dist - 0.9) / toward < sec;
}
/** 门扇碰撞盒：门板（铰链 u=-0.03, v=DV0+0.01，长 0.98 m）按当前角度切 4 段，每段取包围盒 */
const LEAF_LEN = DV1 - DV0 - 0.02, LEAF_PAD = 0.035;
function leafColliders(R, th) {
  const su = Math.sin(th), sv = Math.cos(th), u0 = -0.03, v0 = DV0 + 0.01, n = R.dyn.leafCols.length;
  for (let i = 0; i < n; i++) {
    const t0 = LEAF_LEN * i / n, t1 = LEAF_LEN * (i + 1) / n;
    const xa = R.wx(u0 + su * t0), xb = R.wx(u0 + su * t1), za = R.wz(v0 + sv * t0), zb = R.wz(v0 + sv * t1);
    const b = R.dyn.leafCols[i];
    b.min.set(Math.min(xa, xb) - LEAF_PAD, 0, Math.min(za, zb) - LEAF_PAD);
    b.max.set(Math.max(xa, xb) + LEAF_PAD, DH, Math.max(za, zb) + LEAF_PAD);
  }
}
function updateRoom(R, dt, t, ap, cp, pr, cr, cc, apc, corVis, camIn) {
  // 房门：人走近（约 3 米，或正朝门跑来、0.5 秒内就到）就开，0.35 秒开到底；
  // 镜头隔着门时保持开着，免得门关在镜头前面
  const dd = Math.hypot(ap.x - R.doorW.x, ap.z - R.doorW.z);
  const dc = Math.hypot(cp.x - R.doorW.x, cp.z - R.doorW.z);
  const want = ap.y < 3 && (dd < (R.doorOpen ? 3.3 : 3.0) || (dd < 5 && arriving(ap, R.doorW, dd, 0.5)) || dc < 1.4 || (pr === R && cc) || (cr === R && apc));
  if (want && !R.doorOpen) sfx('door');
  R.doorOpen = want;
  R.doorK = clamp(R.doorK + (want ? 1 : -1) * dt * (want ? 1 / 0.35 : 1.5), 0, 1);
  const th = (1 - Math.pow(1 - R.doorK, 2.2)) * 1.5;
  R.dyn.doorPivot.rotation.y = th;
  leafColliders(R, th);
  // 阳台推拉门：窗帘开着且人靠近（约 3 米或正朝门走来）时滑开，0.35 秒开到底
  const bw = R.dyn.balW || (R.dyn.balW = R.W(UG, 0, (R.balDoor.v0 + R.balDoor.v1) / 2));   // 只算一次，别每帧 new
  const db = Math.hypot(ap.x - bw.x, ap.z - bw.z);
  const nearB = ap.y < 3 && R.curtK < 0.2 && (db < (R.slideK > 0 ? 3.3 : 3.0) || (db < 5 && arriving(ap, bw, db, 0.5)));
  R.slideK = clamp(R.slideK + (nearB ? 1 / 0.35 : -1.6) * dt, 0, 1);
  const sz = R.balDoor.v0 + easeInOut(R.slideK) * (R.dyn.slideW - 0.06);
  R.dyn.slide.position.z = sz;
  // 玻璃扇碰撞：门洞里还被玻璃盖着的那一段 [sz, v1]（开到底时只剩 6 厘米，相当于门框）
  {
    const b = R.dyn.slideCol, x1 = R.wx(UG - 0.05), x2 = R.wx(UG + 0.12), z1 = R.wz(sz), z2 = R.wz(R.balDoor.v1);
    b.min.set(Math.min(x1, x2), 0, Math.min(z1, z2)); b.max.set(Math.max(x1, x2), HC, Math.max(z1, z2));
  }
  // 窗帘
  if (Math.abs(R.curtK - R.curtTarget) > 1e-3) {
    R.curtK = clamp(R.curtK + Math.sign(R.curtTarget - R.curtK) * dt * 0.55, 0, 1);
    if (Math.abs(R.curtK - R.curtTarget) < 0.01) R.curtK = R.curtTarget;
    curtainWrite(R, easeInOut(R.curtK));
  }
  if (R.curtTarget > 0.5 || R.curtK > 0.05) R.dyn.doorCol.copy(R.dyn.doorColBox); else R.dyn.doorCol.makeEmpty();
  // 灯光
  R.level = lerp(R.level, R.lightsOn ? 1 : 0, damp(5, dt));
  const L = R.level;
  R.mats.down.emissiveIntensity = L * (night ? 2.4 : 1.6);
  R.mats.down.color.setScalar(0.4 + 0.6 * L);
  R.mats.shade.emissiveIntensity = L * (night ? 1.5 : 0.8);
  R.mats.bulb.color.setRGB(0.25 + L, 0.22 + L * 0.85, 0.2 + L * 0.6);
  R.mats.cove.color.setRGB(0.25 + 0.75 * L, 0.22 + 0.63 * L, 0.18 + 0.45 * L);
  R.mats.bath.emissiveIntensity = L * 1.2;
  R.mats.ceil.emissiveIntensity = night ? 0.15 + 1.25 * L : 0.25 + 1.0 * L;
  if (R.dyn.switchLed) R.dyn.switchLed.material.color.set(R.lightsOn ? 0x7dffb0 : 0xffb060);
  // 可见性：只画镜头/角色所在房间（或门开着、镜头在走廊时那一间）；其余房间用窗内假景代替
  // 镜头在别的房间里、那间门也开着时，同样能隔着走廊看进这间开着门的房间
  const corLook = cc || (camIn && !!cr && cr !== R && cr.doorK > 0.01);
  const vis = cr === R || pr === R || (corLook && R.doorK > 0.01 && Math.abs(cp.z - R.doorW.z) < 18);
  if (R.g.visible !== vis) R.g.visible = vis;
  const gdv = vis || corVis;
  if (R.gd.visible !== gdv) R.gd.visible = gdv;
  // 窗户组（含阳台家具）：镜头在同侧相邻房间室内时也画——从窗口斜看出去，隔屏后面的邻居阳台不会突然消失
  const gwv = vis || !camIn || (!cc && !!cr && cr.s === R.s && Math.abs(cr.za - R.za) < 12);
  if (R.gw.visible !== gwv) R.gw.visible = gwv;
  if (R.imp) {
    R.imp.visible = !vis;
    if (!vis) {
      const k = night ? 0.22 + 0.95 * L : 0.36 + 0.08 * L;
      R.imp.material.color.setRGB(k, k * 0.97, k * 0.92);
    }
  }
  // 夜里窗外辉光：只在“从外面看”（室内没画）时出现；窗帘拉上时更柔和
  if (R.glow) {
    const gon = !vis && night && L > 0.02;
    if (R.glow.visible !== gon) R.glow.visible = gon;
    if (gon) R.glow.material.opacity = L * (0.55 - 0.25 * R.curtK);
  }
  // 夜里从外面看：拉上的窗帘被室内灯透出暖光
  const ce = !vis && night ? 0.5 * L : 0;
  if (R.mats.curtain.emissiveIntensity !== ce) { R.mats.curtain.emissive.set(R.sc.curtain); R.mats.curtain.emissiveIntensity = ce; }
  if (R.mine && R.dyn.plate && R.gd.visible) {
    const k = 0.3 + 0.18 * Math.sin(t * 2.4);
    R.dyn.plate.material.emissiveIntensity = k;
    if (R.dyn.halo) R.dyn.halo.material.opacity = 0.65 + 0.35 * Math.sin(t * 2.4);
  }
}
function roomLights(dt, cr, pr) {
  // 房间点光源：跟着当前房间走，切换时淡入淡出
  const want = cr || pr || rooms.find((R) => R.doorK > 0.3) || null;
  if (want !== activeRoom) { lightFade -= dt * 4; if (lightFade <= 0) { lightFade = 0; activeRoom = want; if (activeRoom) { roomLight.position.copy(activeRoom.W(6.2, 2.85, activeRoom.L / 2 - 0.5)); lampLight.position.copy(activeRoom.W(3.9, 1.2, activeRoom.Vb + 1.42)); } } }
  else lightFade = Math.min(1, lightFade + dt * 3);
  const lv = activeRoom ? activeRoom.level * lightFade : 0;
  roomLight.intensity = lv * (night ? 9 : 7);
  lampLight.intensity = lv * (night ? 2.2 : 1.0);
  for (const l of corridor.lights) l.intensity = night ? 8 : 5;
  M.corLight.emissiveIntensity = night ? 2.6 : 1.8;
  M.sconce.emissiveIntensity = night ? 1.8 : 1.0;
  M.balcLight.emissiveIntensity = night ? 1.6 : 0.4;
}

/** 窗内假景：房间内部被隐藏时（例如从海上、别的甲板看过来），落地窗后面是一张“室内”贴图 */
function interiorTex(R) {
  const sc = R.sc, r = rng(R.num * 31);
  const hex = (c) => '#' + new THREE.Color(c).getHexString();
  return canvasTex(1024, 300, (g, W, H) => {
    const wall = g.createLinearGradient(0, 0, 0, H);
    wall.addColorStop(0, '#f6ead4'); wall.addColorStop(0.12, '#e9d5b5'); wall.addColorStop(0.7, '#b99a76'); wall.addColorStop(1, '#6b5845');
    g.fillStyle = wall; g.fillRect(0, 0, W, H);
    // 吊顶灯带 + 筒灯光斑
    g.fillStyle = '#fff6e2'; g.fillRect(0, 0, W, H * 0.05);
    for (let i = 0; i < 6; i++) {
      const x = W * (0.08 + i * 0.17 + (r() - 0.5) * 0.04);
      const rg = g.createRadialGradient(x, H * 0.06, 2, x, H * 0.3, H * 0.45);
      rg.addColorStop(0, 'rgba(255,240,210,.9)'); rg.addColorStop(1, 'rgba(255,240,210,0)');
      g.fillStyle = rg; g.fillRect(x - H * 0.5, 0, H, H * 0.8);
    }
    // 远处墙上的木饰面 + 挂画
    g.fillStyle = 'rgba(70,45,28,.55)'; g.fillRect(0, H * 0.62, W, H * 0.16);
    for (let i = 0; i < 3; i++) {
      const x = W * (0.2 + i * 0.3), w = W * 0.07, h = H * 0.18;
      g.fillStyle = '#c9a35a'; g.fillRect(x - 3, H * 0.28 - 3, w + 6, h + 6);
      g.fillStyle = sc.art[i % sc.art.length]; g.fillRect(x, H * 0.28, w, h);
    }
    // 地毯
    g.fillStyle = hex(new THREE.Color(sc.carpet).multiplyScalar(0.55)); g.fillRect(0, H * 0.8, W, H * 0.2);
    // 家具剪影：沙发、休闲椅、床、台灯
    g.fillStyle = hex(new THREE.Color(sc.accent).multiplyScalar(0.6));
    g.beginPath(); g.roundRect ? g.roundRect(W * 0.8, H * 0.6, W * 0.16, H * 0.28, 14) : g.rect(W * 0.8, H * 0.6, W * 0.16, H * 0.28); g.fill();
    g.fillStyle = '#efe8dc'; g.fillRect(W * 0.3, H * 0.66, W * 0.2, H * 0.16);
    g.fillStyle = hex(new THREE.Color(sc.base).multiplyScalar(0.7)); g.fillRect(W * 0.3, H * 0.8, W * 0.2, H * 0.05);
    g.fillStyle = '#3b2a1e'; g.beginPath(); g.ellipse(W * 0.12, H * 0.74, W * 0.04, H * 0.12, 0, 0, TAU); g.fill();
    for (const x of [W * 0.27, W * 0.53]) {
      const lg = g.createRadialGradient(x, H * 0.55, 2, x, H * 0.55, H * 0.28);
      lg.addColorStop(0, 'rgba(255,214,150,.95)'); lg.addColorStop(1, 'rgba(255,214,150,0)');
      g.fillStyle = lg; g.fillRect(x - H * 0.3, H * 0.25, H * 0.6, H * 0.6);
      g.fillStyle = '#ffe3b8'; g.fillRect(x - 14, H * 0.5, 28, 22);
    }
  });
}
function buildImpostor(R) {
  const m = new THREE.MeshBasicMaterial({ map: interiorTex(R), toneMapped: false, color: 0x777777 });
  const p = new THREE.Mesh(new THREE.PlaneGeometry(R.L - 0.12, HC - 0.08), m);
  p.position.set(UG - 0.55, HC / 2, R.L / 2); p.rotation.y = Math.PI / 2;
  p.castShadow = false; p.receiveShadow = false;
  R.gw.add(keep(p)); R.imp = p;
  // 夜里窗外的一层暖色辉光（加色混合的贴片，不加灯）：从海上 / 别的阳台看过来窗户是“亮着的”
  const gm = new THREE.MeshBasicMaterial({ map: glowTex(), color: 0xffc98a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const gl = new THREE.Mesh(new THREE.PlaneGeometry(R.L - 0.2, HC - 0.1), gm);
  gl.position.set(UG + 0.04, HC / 2, R.L / 2); gl.rotation.y = Math.PI / 2; gl.visible = false;
  gl.castShadow = false; gl.receiveShadow = false; gl.renderOrder = 3;
  R.gw.add(keep(gl)); R.glow = gl;
}
let _glowTex = null;
function glowTex() {
  return _glowTex || (_glowTex = canvasTex(128, 64, (g, W, H) => {
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0.35)');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    // 两端渐隐，避免出现硬边
    const ed = g.createLinearGradient(0, 0, W, 0);
    ed.addColorStop(0, 'rgba(0,0,0,1)'); ed.addColorStop(0.06, 'rgba(0,0,0,0)'); ed.addColorStop(0.94, 'rgba(0,0,0,0)'); ed.addColorStop(1, 'rgba(0,0,0,1)');
    g.globalCompositeOperation = 'destination-out'; g.fillStyle = ed; g.fillRect(0, 0, W, H);
  }));
}

/**
 * 远景替身：整个客房区被剔除时（镜头离船很远，例如开场环绕镜头、远处海面），
 * 两侧船舷用一张“立面贴图”代替：白色檐板、落地窗、隔屏、栏杆；夜里窗户自发光。
 * 只有 2 个面片，放在场景根上（不在区域组里），由 update() 控制显隐。
 */
const farLOD = new THREE.Group(); farLOD.name = 'cabinsFarLOD';
function buildFarLOD() {
  const z1 = ZR[0][0], z2 = ZR[2][1], len = z2 - z1, H = 4.6;
  for (const s of [-1, 1]) {
    const W = 1024, Hp = 140;
    const px = (z) => (s > 0 ? (z2 - z) : (z - z1)) / len * W, py = (y) => (1 - y / H) * Hp;
    const side = rooms.filter((R) => R.s === s);
    const draw = (g, emissive) => {
      g.fillStyle = emissive ? '#000' : '#9aa6ad'; g.fillRect(0, 0, W, Hp);
      for (const R of side) {
        const a = Math.min(px(R.za), px(R.zb)), b = Math.max(px(R.za), px(R.zb));
        // 室内（透过玻璃）
        const gr = g.createLinearGradient(0, py(HC), 0, py(0));
        if (emissive) { gr.addColorStop(0, '#ffe2b0'); gr.addColorStop(0.6, '#d99a5a'); gr.addColorStop(1, '#5a3a22'); }
        else { gr.addColorStop(0, '#d9cbb2'); gr.addColorStop(0.65, '#8a7660'); gr.addColorStop(1, '#4a3c30'); }
        g.fillStyle = gr; g.fillRect(a, py(HC), b - a, py(0) - py(HC));
        if (!emissive) {
          // 窗帘（两端）
          g.fillStyle = '#' + new THREE.Color(R.sc.curtain).getHexString();
          g.fillRect(a + 2, py(HC - 0.15), (b - a) * 0.06, py(0) - py(HC - 0.15)); g.fillRect(b - 2 - (b - a) * 0.06, py(HC - 0.15), (b - a) * 0.06, py(0) - py(HC - 0.15));
          // 竖框
          g.fillStyle = '#2c2a28';
          for (const f of [0, 0.15, 0.3, 0.45, 0.55, 0.7, 0.85, 1]) g.fillRect(a + (b - a) * f - 1.5, py(HC), 3, py(0) - py(HC));
        }
      }
      if (!emissive) {
        // 阳台隔屏
        g.fillStyle = 'rgba(235,240,240,0.9)';
        for (const z of [z1 + 0.05, 17.4, 28.7, z2 - 0.05]) g.fillRect(px(z) - 4, py(HC), 8, py(0) - py(HC));
        // 玻璃栏杆 + 柚木扶手
        g.fillStyle = 'rgba(190,225,235,0.28)'; g.fillRect(0, py(1.06), W, py(0.1) - py(1.06));
        g.fillStyle = '#b98a5e'; g.fillRect(0, py(1.1), W, 4);
        // 白色檐板
        g.fillStyle = '#f4f3ef'; g.fillRect(0, 0, W, py(HC));
        g.fillStyle = '#c9a57a'; g.fillRect(0, py(HC) - 4, W, 3);
      }
    };
    const map = canvasTex(W, Hp, (g) => draw(g, false));
    const em = canvasTex(W, Hp, (g) => draw(g, true));
    map.wrapS = map.wrapT = em.wrapS = em.wrapT = THREE.ClampToEdgeWrapping;
    const m = new THREE.MeshStandardMaterial({ map, emissiveMap: em, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.6 });
    const p = new THREE.Mesh(new THREE.PlaneGeometry(len, H), m);
    p.position.set(s * (XE + 0.02), H / 2, (z1 + z2) / 2); p.rotation.y = s > 0 ? Math.PI / 2 : -Math.PI / 2;
    p.castShadow = false; p.receiveShadow = false;
    farLOD.add(p);
  }
  farLOD.visible = false;
}

// ============================================================
//  build
// ============================================================
export async function build() {
  try {
    makeMaterials();
    // 编号：单号左舷（x<0），双号右舷；从船头往船尾递增
    for (let i = 0; i < 3; i++) {
      const [za, zb] = ZR[2 - i];
      mkRoom(-1, za, zb, 8011 + i * 2);
      mkRoom(1, za, zb, 8012 + i * 2);
    }
    rooms.sort((a, b) => a.num - b.num);
  } catch (e) { console.error('客房初始化失败', e); return; }
  const P = [];
  // 分段建造，别长时间卡住主线程；每段耗时记在 test.chunks 里（测试用）
  let tc = performance.now();
  const yieldFrame = async (name) => { const n = performance.now(); buildChunks.push(`${name}:${Math.round(n - tc)}`); await new Promise((r) => setTimeout(r, 0)); tc = performance.now(); };
  try { buildShellWorld(); } catch (e) { console.error('客房墙体失败', e); }
  await yieldFrame('shell');
  try { buildCorridor(); } catch (e) { console.error('客房走廊失败', e); }
  await yieldFrame('corridor');
  for (const R of rooms) { try { P.push(...buildRoom(R)); buildImpostor(R); } catch (e) { console.error(`客房 ${R.num} 失败`, e); } finally { ATL = null; } await yieldFrame('room' + R.num); }
  try { buildFarLOD(); } catch (e) { console.error('客房远景替身失败', e); }
  try {
    roomLight = pLight(0xffdcb0, 0, 11, 0, 2.85, 20, { decay: 1.4 });
    lampLight = pLight(0xffb565, 0, 4.5, 0, 1.2, 20, { decay: 1.6 });
  } catch (e) { console.error(e); }
  onNight((n) => { night = n; });
  onUpdate((dt, t) => { try { update(dt, t); } catch (e) { if (!update.err) { update.err = true; console.error('客房更新出错', e); } } });
  try { await Promise.all([...P, ..._decoProm].map((p) => Promise.resolve(p).catch((e) => console.warn(e)))); } catch (e) { console.warn(e); }
  // 所有模型就位后，合并静态网格（门扇、窗帘、被子等动态件除外）
  tc = performance.now();
  bake(corG); bake(shellG);
  await yieldFrame('bakeShared');
  for (const R of rooms) { bake(R.g); bake(R.gw); bake(R.gd); if (R.dyn.doorLeaf) bake(R.dyn.doorLeaf); if (R.dyn.slide) bake(R.dyn.slide); await yieldFrame('bake' + R.num); }
}
const buildChunks = [];

// ---------- 测试辅助 ----------
export const test = {
  rooms,
  chunks: buildChunks,
  room: (num) => rooms.find((r) => r.num === num),
  sleep: (num = 8012, side = -1) => sleepIn(rooms.find((r) => r.num === num), side),
  curtains: (num = 8012) => toggleCurtains(rooms.find((r) => r.num === num)),
  lights: (num = 8012) => toggleLights(rooms.find((r) => r.num === num)),
  /** 站到某间房的某个局部点（u 从走廊往窗外，v 沿房间） */
  goto: (num = 8012, u = 6, v = 3) => { const R = rooms.find((r) => r.num === num); const p = R.W(u, 0, v); actions.teleport(new V3(p.x, 0.04, p.z)); return p; },
  get sleeping() { return sleeping; },
};

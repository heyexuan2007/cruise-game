// ============================================================
//  batch.js —— 低画质（手机）专用：静态网格自动合批 + 小物件远处剔除
//
//  iPhone 上 WebGL 每次绘制的 CPU / 驱动开销很大，瓶颈在“绘制次数”而不是像素。
//  这里在启动时把各区域（和船体）里不动的网格按材质合并：
//   · 纯色材质（没有贴图）→ 调色板材质：颜色/粗糙度/金属度写进 N×1 小贴图，几十种纯色一次画完；
//   · 只差颜色的同一种贴图材质 → 顶点色；其余按同一个材质对象合并；
//   · 所有静态投影物另外合成一个只在阴影贴图里画的“阴影替身”（只有位置），阴影那一遍每个区域 1~2 次绘制；
//   · 小东西（包围球半径 < 0.35m）单独成批，离镜头远了整批不画。
//  原网格不删：换到隐藏图层（主画面、阴影都不画，射线检测照常——地板、墙的碰撞射线还要用），
//  每帧轮流检查原网格有没有被代码动过（位置、显隐、换材质、改顶点、材质参数）：
//  动过的立刻把所在的批拆回原样（当帧就正确），把它标成“会动的”，稍后不带它重新合批。
//  ?batch=0 关闭；?batch=1 桌面也开（对比用）
// ============================================================
import { THREE, scene, camera, renderer, raycaster, URLP, HIGH, clamp } from './core.js';

export const BATCH_ON = URLP.get('batch') === '1' || (!HIGH && URLP.get('batch') !== '0');
const HIDE = 1 << 30;      // 原网格被合批后待的图层
const CULLED = 1 << 29;    // 小物件远处剔除时待的图层
const SMALL_R = 0.35;      // 小物件：世界包围球半径
const MAX_INST_TRIS = 60000;
const triCount = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
const SMALL_FAR = 24, SMALL_NEAR = 21;   // 小物件批：离镜头超过 24m 不画，回到 21m 内再画（回差防闪）
const OBC_OK = /^(teak-stagger|caustic-)/;   // 这些 onBeforeCompile 只用 uv / 世界坐标，合并后结果不变
const NO_TEX = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'aoMap', 'lightMap', 'bumpMap', 'displacementMap', 'envMap',
  'clearcoatMap', 'clearcoatRoughnessMap', 'clearcoatNormalMap', 'sheenColorMap', 'sheenRoughnessMap', 'transmissionMap', 'thicknessMap', 'specularIntensityMap', 'specularColorMap', 'iridescenceMap', 'iridescenceThicknessMap', 'anisotropyMap'];
const TEX_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'bumpMap'];

const _v = new THREE.Vector3(), _nm = new THREE.Matrix3(), _white = new THREE.Color(1, 1, 1), _c = new THREE.Color();
const _sph = new THREE.Sphere();

export const stats = { batches: 0, merged: 0, proxies: 0, rebuilds: 0, dissolved: 0, dynamic: 0, ms: 0, smallCull: 0 };

// ---------- 材质分类 ----------
function plainMat(m) {
  if (!m || !m.isMaterial || m.isShaderMaterial || m.isRawShaderMaterial) return false;
  if (!(m.isMeshStandardMaterial || m.isMeshBasicMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) return false;
  if (m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile && !OBC_OK.test(m.customProgramCacheKey())) return false;
  if (m.wireframe || !m.visible) return false;
  if (m.clippingPlanes && m.clippingPlanes.length) return false;
  if (m.displacementMap) return false;
  return true;
}
/** 能进调色板的纯色材质 → key；不能 → null
 *  颜色、粗糙度、金属度、清漆、环境光强度、自发光都写进调色板，同一面向（side）的纯色材质都能合成一批 */
function paletteKey(m) {
  if (!(m.isMeshStandardMaterial || m.isMeshBasicMaterial)) return null;
  for (const k of NO_TEX) if (m[k]) return null;
  if (m.transparent || m.opacity < 1 || m.alphaTest > 0 || !m.colorWrite || !m.depthWrite || !m.depthTest) return null;
  if (m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return null;
  if (m.blending !== THREE.NormalBlending || !m.fog || m.alphaToCoverage || m.dithering) return null;
  const fl = `${m.side}|${m.vertexColors ? 'vc' : ''}|${m.flatShading ? 'fs' : ''}|${m.toneMapped ? '' : 'nt'}|${m.polygonOffset ? `po${m.polygonOffsetFactor},${m.polygonOffsetUnits}` : ''}`;
  if (m.isMeshBasicMaterial) return `pal:basic|${fl}`;
  if (m.envMapIntensity > 4 || m.envMapIntensity < 0) return null;
  if (m.isMeshPhysicalMaterial) {
    if (m.transmission > 0 || m.sheen > 0 || m.iridescence > 0 || m.anisotropy > 0 || m.dispersion > 0
      || m.specularIntensity !== 1 || m.ior !== 1.5 || m.specularColor.getHex() !== 0xffffff) return null;
    return `pal:phys|${fl}`;
  }
  return `pal:std|${fl}`;
}
/** 只差颜色的贴图材质 → key（颜色烤进顶点色） */
function tintKey(m) {
  if (!m.isMeshStandardMaterial || m.isMeshPhysicalMaterial || !TEX_KEYS.some((k) => m[k])) return null;
  if (m.transparent || m.vertexColors || m.alphaTest > 0 || m.alphaMap || m.polygonOffset || m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return null;
  const tk = (t) => (t ? `${t.source.uuid}:${t.repeat.x},${t.repeat.y},${t.offset.x},${t.offset.y},${t.rotation}` : '-');
  return `tint:${m.side}|${m.flatShading}|${m.toneMapped}|${m.fog}|${m.polygonOffset},${m.polygonOffsetFactor},${m.polygonOffsetUnits}|${m.depthWrite}|${m.blending}|${m.roughness}|${m.metalness}|${m.envMapIntensity}|${m.emissive.getHex()}|${m.emissiveIntensity}|${m.normalScale.x},${m.normalScale.y}|${m.aoMapIntensity}|`
    + TEX_KEYS.map((k) => tk(m[k])).join('|');
}
const needsUV = (m) => TEX_KEYS.some((k) => m[k]) || !!m.alphaMap || !!m.lightMap;
function paletteTex(data, n, srgb) {
  const t = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
  return t;
}
// 环境光强度按材质存进粗糙度贴图的 r 通道（0..4）：改着色器把 uniform 换成逐像素的值
const ENV_PARS = THREE.ShaderChunk.envmap_common_pars_fragment.replace('uniform float envMapIntensity;', 'float envMapIntensity = 1.0;');
function patchEnv(m) {
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <envmap_common_pars_fragment>', ENV_PARS)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n#ifdef USE_ENVMAP\n  envMapIntensity = texelRoughness.r * 4.0;\n#endif');
  };
  m.customProgramCacheKey = () => 'batch-pal-env';
}
function paletteMaterial(mats, kind, side, src) {
  const n = mats.length, col = new Uint8Array(n * 4), orm = new Uint8Array(n * 4), cc = new Uint8Array(n * 4), em = new Uint8Array(n * 4);
  let anyCC = false, emMax = 0;
  const b = (v) => Math.round(clamp(v, 0, 1) * 255);
  for (const m of mats) if (m.emissive) emMax = Math.max(emMax, m.emissive.r * m.emissiveIntensity, m.emissive.g * m.emissiveIntensity, m.emissive.b * m.emissiveIntensity);
  const emK = Math.max(1, emMax);
  mats.forEach((m, i) => {
    _c.copy(m.color).convertLinearToSRGB();
    col[i * 4] = b(_c.r); col[i * 4 + 1] = b(_c.g); col[i * 4 + 2] = b(_c.b); col[i * 4 + 3] = 255;
    if (kind === 'basic') return;
    orm[i * 4] = b(m.envMapIntensity / 4); orm[i * 4 + 1] = b(m.roughness); orm[i * 4 + 2] = b(m.metalness); orm[i * 4 + 3] = 255;
    if (emMax > 0) { _c.copy(m.emissive).multiplyScalar(m.emissiveIntensity / emK).convertLinearToSRGB(); em[i * 4] = b(_c.r); em[i * 4 + 1] = b(_c.g); em[i * 4 + 2] = b(_c.b); em[i * 4 + 3] = 255; }
    if (kind === 'phys') { cc[i * 4] = b(m.clearcoat); cc[i * 4 + 1] = b(m.clearcoatRoughness); cc[i * 4 + 3] = 255; if (m.clearcoat > 0) anyCC = true; }
  });
  const flags = { vertexColors: src.vertexColors, toneMapped: src.toneMapped, polygonOffset: src.polygonOffset, polygonOffsetFactor: src.polygonOffsetFactor, polygonOffsetUnits: src.polygonOffsetUnits };
  if (kind === 'basic') return new THREE.MeshBasicMaterial({ map: paletteTex(col, n, true), side, name: 'batch-palette-basic', ...flags });
  const ormT = paletteTex(orm, n, false);
  const p = { map: paletteTex(col, n, true), roughnessMap: ormT, metalnessMap: ormT, roughness: 1, metalness: 1, side, envMapIntensity: 1, name: 'batch-palette', flatShading: src.flatShading, ...flags };
  if (emMax > 0) Object.assign(p, { emissive: new THREE.Color(1, 1, 1), emissiveIntensity: emK, emissiveMap: paletteTex(em, n, true) });
  let mat;
  if (kind !== 'phys') mat = new THREE.MeshStandardMaterial(p);
  else {
    const ccT = anyCC ? paletteTex(cc, n, false) : null;
    mat = new THREE.MeshPhysicalMaterial({ ...p, clearcoat: anyCC ? 1 : 0, clearcoatMap: ccT, clearcoatRoughness: anyCC ? 1 : 0, clearcoatRoughnessMap: ccT });
  }
  patchEnv(mat);
  return mat;
}

// ---------- 几何烘焙 ----------
/** parts: [{ geo, mtx, uv?(调色板格子), col?(顶点色乘数) }] → 世界坐标几何体 */
function bakeGeo(parts, o) {
  let nv = 0, ni = 0;
  for (const { geo } of parts) { nv += geo.attributes.position.count; ni += geo.index ? geo.index.count : geo.attributes.position.count; }
  const pos = new Float32Array(nv * 3);
  const nor = o.normal ? new Float32Array(nv * 3) : null;
  const uv = o.uv ? new Float32Array(nv * 2) : null;
  const col = o.color ? new Float32Array(nv * 3) : null;
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo = 0, io = 0;
  for (const p of parts) {
    const g = p.geo, m = p.mtx, pa = g.attributes.position, n = pa.count;
    for (let i = 0; i < n; i++) { _v.fromBufferAttribute(pa, i).applyMatrix4(m); pos[(vo + i) * 3] = _v.x; pos[(vo + i) * 3 + 1] = _v.y; pos[(vo + i) * 3 + 2] = _v.z; }
    if (nor) {
      const na = g.attributes.normal; _nm.getNormalMatrix(m);
      for (let i = 0; i < n; i++) { _v.fromBufferAttribute(na, i).applyMatrix3(_nm).normalize(); nor[(vo + i) * 3] = _v.x; nor[(vo + i) * 3 + 1] = _v.y; nor[(vo + i) * 3 + 2] = _v.z; }
    }
    if (uv) {
      if (p.uv) for (let i = 0; i < n; i++) { uv[(vo + i) * 2] = p.uv[0]; uv[(vo + i) * 2 + 1] = p.uv[1]; }
      else { const ua = g.attributes.uv; for (let i = 0; i < n; i++) { uv[(vo + i) * 2] = ua.getX(i); uv[(vo + i) * 2 + 1] = ua.getY(i); } }
    }
    if (col) {
      const ca = p.vc ? g.attributes.color : null, k = p.col || _white;
      for (let i = 0; i < n; i++) {
        const r = ca ? ca.getX(i) : 1, gg = ca ? ca.getY(i) : 1, bb = ca ? ca.getZ(i) : 1;
        col[(vo + i) * 3] = r * k.r; col[(vo + i) * 3 + 1] = gg * k.g; col[(vo + i) * 3 + 2] = bb * k.b;
      }
    }
    const flip = m.determinant() < 0;
    const src = g.index, cnt = src ? src.count : n;
    for (let i = 0; i + 2 < cnt; i += 3) {
      const a = src ? src.getX(i) : i, b1 = src ? src.getX(i + 1) : i + 1, c1 = src ? src.getX(i + 2) : i + 2;
      idx[io + i] = a + vo; idx[io + i + 1] = (flip ? c1 : b1) + vo; idx[io + i + 2] = (flip ? b1 : c1) + vo;
    }
    io += cnt; vo += n;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (nor) g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  if (uv) g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}

// ---------- 阴影替身：材质平时 visible=false，只在渲染阴影贴图时打开 ----------
const proxyMats = new Set();
let shadowHooked = false;
function hookShadowMap() {
  if (shadowHooked) return; shadowHooked = true;
  const sm = renderer.shadowMap, orig = sm.render;
  sm.render = function (lights, sc, cam) {
    const will = this.enabled && (this.autoUpdate || this.needsUpdate) && lights && lights.length > 0;
    if (!will) return orig.call(this, lights, sc, cam);
    for (const m of proxyMats) m.visible = true;
    try { return orig.call(this, lights, sc, cam); } finally { for (const m of proxyMats) m.visible = false; }
  };
}
const proxyMatBySide = {};
function proxyMat(side) {
  if (!proxyMatBySide[side]) {
    const m = new THREE.MeshBasicMaterial({ side, colorWrite: false, depthWrite: false, name: 'batch-shadowProxy' });
    m.visible = false; proxyMats.add(m); proxyMatBySide[side] = m;
  }
  return proxyMatBySide[side];
}

// ---------- 记录 ----------
//  rec：一个被合并的原网格。home = 合并网格挂在哪个物体下（区域组；如果原网格在一个会整组显隐的子组里，就挂到那个子组下，跟着它显隐）
//  batch：{ key, kind:'pal'|'tint'|'mat'|'proxy', home, recs:Set, mesh, small, wbox, dirtyT, dead }
const recs = [];
const batches = new Map();   // key -> 主画面批
const proxies = new Map();   // key -> 阴影替身批
const matSnap = new Map();   // material -> { a, n, pal }
const smalls = [];           // 小物件批
const queue = new Set();     // 待重建
const _inv = new THREE.Matrix4();

function snapMat(m) {
  const a = new Float64Array(14);
  a[0] = m.color ? m.color.r : 0; a[1] = m.color ? m.color.g : 0; a[2] = m.color ? m.color.b : 0;
  a[3] = m.emissive ? m.emissive.r : 0; a[4] = m.emissive ? m.emissive.g : 0; a[5] = m.emissive ? m.emissive.b : 0;
  a[6] = m.emissiveIntensity ?? 0; a[7] = m.roughness ?? 0; a[8] = m.metalness ?? 0; a[9] = m.opacity;
  a[10] = m.visible ? 1 : 0; a[11] = m.transparent ? 1 : 0; a[12] = m.version; a[13] = m.side;
  return a;
}
/** 0 没变；1 只有参数变了（只对调色板/顶点色批有影响）；2 显隐/透明/面向变了 */
function matChange(m, s) {
  const a = s.a;
  if (a[10] !== (m.visible ? 1 : 0) || a[11] !== (m.transparent ? 1 : 0) || a[13] !== m.side) return 2;
  if (!s.pal) return 0;
  return (a[12] !== m.version || a[0] !== (m.color ? m.color.r : 0) || a[1] !== (m.color ? m.color.g : 0) || a[2] !== (m.color ? m.color.b : 0)
    || a[3] !== (m.emissive ? m.emissive.r : 0) || a[4] !== (m.emissive ? m.emissive.g : 0) || a[5] !== (m.emissive ? m.emissive.b : 0)
    || a[6] !== (m.emissiveIntensity ?? 0) || a[7] !== (m.roughness ?? 0) || a[8] !== (m.metalness ?? 0) || a[9] !== m.opacity) ? 1 : 0;
}
function watchMat(m, pal) {
  let s = matSnap.get(m);
  if (!s) { s = { a: snapMat(m), n: 0, pal: false }; matSnap.set(m, s); }
  if (pal) s.pal = true;
}
/** o 自己到 stop（不含）之间都可见 */
function visBelow(o, stop) {
  for (let p = o; p; p = p.parent) {
    if (p === stop) return true;
    if (!p.visible) return false;
  }
  return false; // 已经从场景里拿掉了
}
/** o 到 root 之间最外层的隐藏祖先（不含 o 本身）；没有返回 null */
function outerHidden(o, root) {
  let h = null;
  for (let p = o.parent; p && p !== root; p = p.parent) if (!p.visible) h = p;
  return h;
}
const attached = (o, root) => { for (let p = o; p; p = p.parent) if (p === root) return true; return false; };
// o.__db：这个物体“画”的那一位（默认图层 0；lod.js 把被区域简化版代替的网格换到图层 27，由相机图层切换）
const db = (o) => o.__db || 1;
function hideOrig(o) { o.layers.mask = (o.layers.mask & ~(db(o) | CULLED)) | HIDE; }
function showOrig(o) { if (o.layers.mask & HIDE) o.layers.mask = (o.layers.mask & ~HIDE) | (o.__cr ? CULLED : db(o)); }
// ---------- 剔除原因：小物件太远（CR_SMALL）/ 在门洞视野外（CR_PORTAL），任何一个成立就挪到 CULLED 图层 ----------
const CR_SMALL = 1, CR_PORTAL = 2;
function setCull(o, bit, on) {
  const p = o.__cr | 0, n = on ? p | bit : p & ~bit;
  if (n === p) return;
  o.__cr = n;
  const m = o.layers.mask;
  if (m & HIDE) return;                 // 在批里：拆批时 showOrig 会按 __cr 决定放哪层
  const d = db(o);
  if (n) { if (m & d) { o.layers.mask = (m & ~d) | CULLED; stats.smallCull++; } } else if (m & CULLED) o.layers.mask = (m & ~CULLED) | d;
}

// ---------- 候选判断 ----------
const _dynRoots = new Set();
function candidate(o, root) {
  if (!o.isMesh || o.isSkinnedMesh || !(o.type === 'Mesh' || o.type === 'InstancedMesh') || !o.visible) return false;
  // 静止的 InstancedMesh（区域代码自己做的“同一模型摆几份”）也展开合并，总面数太多的不展开
  if (o.isInstancedMesh && (o.count < 1 || o.instanceColor || triCount(o.geometry) * o.count > MAX_INST_TRIS)) return false;
  if (o.userData.dyn || o.userData.noBatch || o.userData.batch) return false;
  const m = o.material, g = o.geometry;
  if (Array.isArray(m) || !plainMat(m) || !g || !g.isBufferGeometry) return false;
  const pa = g.attributes.position;
  if (!pa || pa.count === 0 || pa.itemSize !== 3) return false;
  if (g.morphAttributes && Object.keys(g.morphAttributes).length) return false;
  if (g.attributes.tangent || g.drawRange.start !== 0 || g.drawRange.count !== Infinity) return false;
  if (g.index && g.index.count % 3) return false;
  if (!g.index && pa.count % 3) return false;
  if (o.frustumCulled === false || o.renderOrder !== 0 || !(o.layers.mask & 1) || (o.layers.mask & (HIDE | CULLED))) return false;
  if (o.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender || o.onAfterRender !== THREE.Object3D.prototype.onAfterRender) return false;
  if (o.matrixWorldAutoUpdate === false) return false;
  if (m.vertexColors && (!g.attributes.color || g.attributes.color.itemSize !== 3)) return false;
  if (needsUV(m) && !g.attributes.uv) return false;
  if (!g.attributes.normal && !m.isMeshBasicMaterial) return false;
  let p = o.parent;
  for (; p && p !== root; p = p.parent) if (_dynRoots.has(p) || p.userData.dyn || p.userData.noBatch || p.isBone) return false;
  return p === root;
}

// ---------- 建批 ----------
function worldSphere(o) {
  if (o.isInstancedMesh) { if (!o.boundingSphere) o.computeBoundingSphere(); return _sph.copy(o.boundingSphere).applyMatrix4(o.matrixWorld); }
  const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
  return _sph.copy(g.boundingSphere).applyMatrix4(o.matrixWorld);
}
// 分格：区域本身就是一个房间 / 一层甲板（30m 左右），整区一格；船体很长，沿船长每 40m 一格，特别大的（船壳、整层楼板）单独一格
// 不再分格：区域本身就是一个房间 / 一层甲板，整区一批；绘制次数比视锥剔除省下的顶点更值钱
function cellOf() { return ''; }
function groupKey(rec) {
  const o = rec.o, m = o.material, s = worldSphere(o);
  rec.small = false;
  const cell = cellOf(rec, s);
  const pk = rec.noPal ? null : paletteKey(m), tk = pk || rec.noPal ? null : tintKey(m);
  rec.kind = pk ? 'pal' : tk ? 'tint' : 'mat';
  const g = o.geometry;
  const sig = (g.attributes.normal ? 'n' : '') + (rec.kind === 'mat' && needsUV(m) ? 'u' : '') + (m.vertexColors ? 'c' : '');
  return `${rec.rootName}#${rec.home.id}|${cell}|${pk || tk || m.uuid}|${o.receiveShadow ? 1 : 0}|${sig}`;
}
function proxyKey(rec) {
  const s = worldSphere(rec.o);
  return `${rec.rootName}#${rec.home.id}|${cellOf(rec, s)}|${rec.o.material.side}`;
}
// 阴影深度图只在 alphaTest / alphaMap 时才看贴图，其余情况替身（只有形状）画出来的阴影完全一样
const castsProxy = (o) => o.castShadow && !(o.material.alphaTest > 0) && !o.material.alphaMap;

function assign(rec) {
  const o = rec.o;
  // 只为投影存在的隐形网格（colorWrite=false）不进主画面批，交给阴影替身后直接藏起来
  if (o.material.colorWrite !== false) {
    const k = groupKey(rec);
    let b = batches.get(k);
    if (!b) { b = { key: k, kind: rec.kind, home: rec.home, recs: new Set(), mesh: null, small: rec.small, wbox: null, dirtyT: 0, dead: true }; batches.set(k, b); }
    b.recs.add(rec); rec.batchB = b;
  }
  if (rec.cast) {
    const pk = proxyKey(rec);
    let p = proxies.get(pk);
    if (!p) { p = { key: pk, kind: 'proxy', side: o.material.side, home: rec.home, recs: new Set(), mesh: null, dirtyT: 0, dead: true }; proxies.set(pk, p); }
    p.recs.add(rec); rec.proxyB = p;
  }
}
function isIdentity(m) { const e = m.elements; return e[0] === 1 && e[5] === 1 && e[10] === 1 && e[12] === 0 && e[13] === 0 && e[14] === 0 && e[1] === 0 && e[2] === 0 && e[4] === 0 && e[6] === 0 && e[8] === 0 && e[9] === 0; }
/** 原网格相对“家”的矩阵（合并网格挂在家下面） */
function partMatrix(rec) {
  if (rec.home === scene || isIdentity(rec.home.matrixWorld)) return rec.o.matrixWorld;
  return new THREE.Matrix4().multiplyMatrices(_inv.copy(rec.home.matrixWorld).invert(), rec.o.matrixWorld);
}
const _im = new THREE.Matrix4();
function partMatrices(rec) {
  const base = partMatrix(rec), o = rec.o;
  if (!o.isInstancedMesh) return [base];
  const out = [];
  for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, _im); out.push(new THREE.Matrix4().multiplyMatrices(base, _im)); }
  return out;
}
function dropMesh(b) { if (b.mesh) { b.mesh.removeFromParent(); b.mesh.geometry.dispose(); if (b.ownMat) b.mesh.material.dispose(); b.mesh = null; } }

function buildBatch(b) {
  dropMesh(b);
  for (const r of [...b.recs]) if (r.dyn || r.batchB !== b) b.recs.delete(r);
  const list = [...b.recs];
  if (list.length < 2) { for (const r of list) { r.batch = null; showOrig(r.o); } b.dead = true; return; }
  const src = list[0].o.material;
  let material = src, uv = false, color = false;
  const parts = [];
  b.ownMat = false;
  if (b.kind === 'pal') {
    const mats = [...new Set(list.map((r) => r.o.material))];
    const slot = new Map(mats.map((m, i) => [m, [(i + 0.5) / mats.length, 0.5]]));
    material = paletteMaterial(mats, src.isMeshBasicMaterial ? 'basic' : src.isMeshPhysicalMaterial ? 'phys' : 'std', src.side, src); b.ownMat = true;
    for (const r of list) for (const mtx of partMatrices(r)) parts.push({ geo: r.o.geometry, mtx, uv: slot.get(r.o.material), vc: src.vertexColors });
    uv = true; color = !!src.vertexColors;
  } else if (b.kind === 'tint' && new Set(list.map((r) => r.o.material)).size > 1) {
    material = src.clone(); material.color.set(0xffffff); material.vertexColors = true; material.name = src.name + '+tint'; b.ownMat = true;
    for (const r of list) for (const mtx of partMatrices(r)) parts.push({ geo: r.o.geometry, mtx, col: r.o.material.color });
    uv = true; color = true;
  } else {
    for (const r of list) for (const mtx of partMatrices(r)) parts.push({ geo: r.o.geometry, mtx, vc: src.vertexColors });
    uv = needsUV(src); color = !!src.vertexColors;
  }
  const normal = !!list[0].o.geometry.attributes.normal;
  const mesh = new THREE.Mesh(bakeGeo(parts, { normal, uv, color }), material);
  mesh.matrixAutoUpdate = false; mesh.castShadow = false; mesh.receiveShadow = list[0].o.receiveShadow;
  mesh.name = 'batch:' + b.key; mesh.userData.batch = true;
  b.home.add(mesh); mesh.updateMatrixWorld(true); trackNew(mesh);
  b.wbox = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
  b.mesh = mesh; b.dead = false;
  const pal = b.kind !== 'mat';
  for (const r of list) { r.batch = b; snapRec(r); hideOrig(r.o); watchMat(r.o.material, pal); }
  if (b.small && !smalls.includes(b)) smalls.push(b);
  stats.merged += list.length;
}
function buildProxy(b) {
  dropMesh(b);
  for (const r of [...b.recs]) if (r.dyn || r.proxyB !== b) { b.recs.delete(r); if (r.proxy === b) r.proxy = null; }
  const list = [...b.recs];
  if (!list.length) { b.dead = true; return; }
  const mesh = new THREE.Mesh(bakeGeo(list.flatMap((r) => partMatrices(r).map((mtx) => ({ geo: r.o.geometry, mtx }))), {}), proxyMat(b.side));
  mesh.matrixAutoUpdate = false; mesh.castShadow = true; mesh.receiveShadow = false;
  mesh.name = 'batch-shadow:' + b.key; mesh.userData.batch = true;
  b.home.add(mesh); mesh.updateMatrixWorld(true);
  b.mesh = mesh; b.dead = false;
  for (const r of list) {
    r.proxy = b; r.o.castShadow = false; snapRec(r);
    if (r.o.material.colorWrite === false) hideOrig(r.o);
    watchMat(r.o.material, false);
  }
}
function snapRec(r) {
  r.mw.set(r.o.matrixWorld.elements); r.mat = r.o.material; r.geo = r.o.geometry;
  r.pa = r.geo.attributes.position; r.pv = r.pa.version; r.iv = r.geo.index ? r.geo.index.version : -1;
  r.imv = r.o.isInstancedMesh ? r.o.instanceMatrix.version : 0; r.cnt = r.o.isInstancedMesh ? r.o.count : 0;
}

/**
 * 启动时调用：roots = [{ name, container, objects: [Object3D...] }]
 *  container：区域组 / scene（合并网格挂在这里）；objects：要扫描的子树
 */
export function batchStatic(roots) {
  if (!BATCH_ON) return stats;
  const t0 = performance.now();
  hookShadowMap();
  raycaster.layers.enable(30); raycaster.layers.enable(29);
  for (const R of roots) {
    // 含骨骼角色的子树整棵不碰（NPC 手里的东西会跟着动）
    for (const top of R.objects) top.traverse((c) => { if (c.isSkinnedMesh || c.isBone) { let p = c; while (p.parent && p.parent !== R.container && p.parent !== scene) p = p.parent; _dynRoots.add(p); } });
    for (const top of R.objects) {
      top.updateMatrixWorld(true);
      if (_dynRoots.has(top)) continue;
      top.traverse((o) => {
        if (!candidate(o, R.container)) return;
        // 在一个当前隐藏的子组里（比如没进门时整间客房藏起来）：合并网格挂到那个子组下，跟着它显隐
        const home = outerHidden(o, R.container) || R.container;
        const rec = { o, root: R.container, home, rootName: R.name, mw: new Float64Array(16), mat: null, geo: null, pa: null, pv: 0, iv: 0,
          batch: null, proxy: null, batchB: null, proxyB: null, dyn: false, small: false, kind: 'mat', cast: castsProxy(o), rehomes: 0, noPal: false };
        snapRec(rec);
        recs.push(rec);
        assign(rec);
      });
    }
  }
  for (const b of batches.values()) { buildBatch(b); if (!b.dead) stats.batches++; }
  for (const p of proxies.values()) { buildProxy(p); if (!p.dead) stats.proxies++; }
  for (let i = recs.length - 1; i >= 0; i--) if (!recs[i].batch && !recs[i].proxy) recs.splice(i, 1);  // 没进任何批的不用再盯
  registerDetails(roots);
  stats.ms = Math.round(performance.now() - t0);
  stats.recs = recs.length;
  return stats;
}

// ---------- 细节剔除：远处骨骼角色的小部件（眼睛、眉毛、头发…）、白天透明度为 0 的光晕精灵 ----------
//  投影半径 r/d < 0.006（手机竖屏约 4 像素）就不画；回差 20% 防止来回闪
const details = [];
const SKIN_OFF = 0.006;    // 骨骼角色的小部件（头发、眉毛）：再大就会看出“头发没了”
const GEN_OFF = 0.0095;    // 静态小网格：手机竖屏上大约 7 像素直径以下（回差 20%）
let farK = 1;              // 镜头在船外很远（只有开场环绕镜头）时门槛放大：整条船才一个手机屏宽，桌椅、人都只有几个像素
/** main.js 每帧调用：far=true 时小物件门槛 ×2（开场画面；切到游戏是硬切镜头，看不到东西冒出来） */
export function setFarDetail(far) { farK = far ? 2.1 : 1; }
function registerDetails(roots) {
  const seen = new Set();
  const add = (o, generic, minR = 0) => {
    if (seen.has(o)) return; seen.add(o);
    if (o.isSprite) { details.push({ o, r: 0, sprite: true, cx: 0, cy: 0, cz: 0 }); return; }
    if (!o.isMesh || o.userData.batch || (o.layers.mask & HIDE) || !o.geometry) return;
    if (!o.isSkinnedMesh && !generic) return;
    let sph;
    if (o.isInstancedMesh) { if (!o.boundingSphere) o.computeBoundingSphere(); sph = o.boundingSphere; } else { const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere(); sph = g.boundingSphere; }
    o.getWorldScale(_v);
    const ws = Math.max(_v.x, _v.y, _v.z);
    if (o.isInstancedMesh) {
      // 实例网格：按单个实例的大小、离最近那个实例的距离算（实例散在一大片上）
      if (minR) return;
      const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
      let is = 0; for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, _im); is = Math.max(is, _im.getMaxScaleOnAxis()); }
      const r = g.boundingSphere.radius * is * ws;
      if (r > 3 || !(r > 0)) return;
      details.push({ o, r, rs: sph.radius * ws, imv: o.instanceMatrix.version, sprite: false, skin: false, cx: sph.center.x, cy: sph.center.y, cz: sph.center.z });
      return;
    }
    const r = sph.radius * ws;
    if (!o.isSkinnedMesh && (r > 3 || r < minR)) return;   // 大东西不管
    details.push({ o, r, rs: 0, imv: 0, sprite: false, skin: o.isSkinnedMesh, cx: o.isSkinnedMesh ? 0 : sph.center.x, cy: o.isSkinnedMesh ? 0 : sph.center.y, cz: o.isSkinnedMesh ? 0 : sph.center.z });
  };
  scene.traverse((o) => { if (o.isSkinnedMesh || o.isSprite) add(o, false); });
  // 区域和船体里没进批的小网格也一样（球房除外：台球只有 5cm，离远了也得看得见）
  // 球房只管半径 ≥ 0.1m 的非实例网格（台球只有 5cm、球是实例网格且会动，离远了也得看得见）
  for (const R of roots) for (const top of R.objects) top.traverse((o) => add(o, true, R.name === 'snooker' ? 0.1 : 0));
}
const cullOn = (o) => setCull(o, CR_SMALL, true);
const cullOff = (o) => setCull(o, CR_SMALL, false);
function updateDetails() {
  const cp = camera.position;
  for (let i = 0; i < details.length; i++) {
    const d = details[i], o = d.o;
    if (d.sprite) { if (o.material.opacity < 0.004) cullOn(o); else cullOff(o); continue; }
    if (o.layers.mask & HIDE) continue;   // 正在批里
    const e = o.matrixWorld.elements, x = d.cx, y = d.cy, z = d.cz;
    const dx = e[0] * x + e[4] * y + e[8] * z + e[12] - cp.x, dy = e[1] * x + e[5] * y + e[9] * z + e[13] - cp.y, dz = e[2] * x + e[6] * y + e[10] * z + e[14] - cp.z;
    if (d.rs && o.instanceMatrix.version !== d.imv) { d.r = 0; d.rs = 0; cullOff(o); continue; }   // 实例在动：不再管它（d.r=0 之后永远不剔）
    if (d.r === 0) continue;
    const k = d.r / Math.max(Math.sqrt(dx * dx + dy * dy + dz * dz) - d.rs, 0.5);
    const off = (d.skin ? SKIN_OFF : GEN_OFF) * farK;
    if (o.__cr & CR_SMALL) { if (k > off * 1.2) cullOff(o); } else if (k < off) cullOn(o);
  }
}

// ---------- 门洞剔除：镜头在 1 层某个房间里时，隔壁房间只能透过 4m×2.7m 的门洞看到 ----------
//  main.js 算出“镜头 → 门洞四条边”的四个平面；隔壁房间里整个在门后面、又不在这四个平面围成的视野里的东西不画。
//  每个区域的可画物件只收集一次（之后新加的不管，等于永远画，保守）。
const portalSets = new Map();   // group -> { items, on }
const _bx = new THREE.Box3();
function localBox(it) {
  const o = it.o;
  if (o.isInstancedMesh) { o.computeBoundingBox(); _bx.copy(o.boundingBox); } else if (o.isSprite) _bx.min.set(-0.5, -0.5, -0.5), _bx.max.set(0.5, 0.5, 0.5);
  else { const g = o.geometry; if (!g.boundingBox) g.computeBoundingBox(); _bx.copy(g.boundingBox); }
  it.lb = [_bx.min.x, _bx.min.y, _bx.min.z, _bx.max.x, _bx.max.y, _bx.max.z];
  it.wk = NaN;   // 世界包围盒要重算
}
function makeItem(o) {
  if (!(o.isMesh || o.isSprite || o.isPoints || o.isLine)) return null;
  if (o.material && o.material.name === 'batch-shadowProxy') return null;
  const it = { o, bone: null, lb: null, imv: 0, wk: NaN, k1: 0, k2: 0, k3: 0, k4: 0, k5: 0, cx: 0, cy: 0, cz: 0, hx: 0, hy: 0, hz: 0 };
  if (o.isSkinnedMesh) { it.bone = o.skeleton && o.skeleton.bones[0]; if (!it.bone) return null; } else {
    if (!o.isSprite && !o.isInstancedMesh && !(o.geometry && o.geometry.attributes.position)) return null;
    if (o.isInstancedMesh) it.imv = o.instanceMatrix.version;
    localBox(it);
    if (!(it.lb[3] - it.lb[0] < 1e5)) return null;
  }
  return it;
}
/** 运行中新建的合并网格（拆批重建、换家）也要进遮挡剔除名单 */
function trackNew(mesh) {
  for (let p = mesh.parent; p; p = p.parent) {
    const ps = portalSets.get(p);
    if (ps) { const it = makeItem(mesh); if (it) ps.items.push(it); return; }
  }
}
function portalItems(g) {
  let ps = portalSets.get(g);
  if (ps) return ps;
  const items = [];
  g.traverse((o) => { const it = makeItem(o); if (it) items.push(it); });
  ps = { items, on: false };
  portalSets.set(g, ps);
  return ps;
}
/** 物件的世界包围盒（中心 + 半边长）：静止的物件缓存，矩阵变了才重算 */
function worldBox(it) {
  const o = it.o;
  if (it.bone) { const e = it.bone.matrixWorld.elements; it.cx = e[12]; it.cy = e[13]; it.cz = e[14]; it.hx = it.hy = it.hz = 1.6; return; }
  if (o.isInstancedMesh && o.instanceMatrix.version !== it.imv) { it.imv = o.instanceMatrix.version; localBox(it); }
  const e = o.matrixWorld.elements;
  if (e[12] === it.wk && e[13] === it.k1 && e[14] === it.k2 && e[0] === it.k3 && e[2] === it.k4 && e[5] === it.k5) return;
  it.wk = e[12]; it.k1 = e[13]; it.k2 = e[14]; it.k3 = e[0]; it.k4 = e[2]; it.k5 = e[5];
  const l = it.lb;
  _bx.min.set(l[0], l[1], l[2]); _bx.max.set(l[3], l[4], l[5]); _bx.applyMatrix4(o.matrixWorld);
  it.cx = (_bx.min.x + _bx.max.x) / 2; it.cy = (_bx.min.y + _bx.max.y) / 2; it.cz = (_bx.min.z + _bx.max.z) / 2;
  it.hx = (_bx.max.x - _bx.min.x) / 2 + 0.03; it.hy = (_bx.max.y - _bx.min.y) / 2 + 0.03; it.hz = (_bx.max.z - _bx.min.z) / 2 + 0.03;
}
/**
 * 遮挡剔除（按世界包围盒，保守）：一个物件“整个落在被挡住的区域里”就不画。
 *  被挡住的区域 = gates 里每个平面的负面（全部满足）∩（planes 为空，或者在 planes 任何一个平面的负面）
 *  门洞：gates=[门后面]，planes=镜头→门洞四条边的平面（两道门就是 8 个）；楼板边：gates=[视线以下、楼板外侧、船宽以内、高度范围]
 *  nG = 0 表示这个区域这帧不剔（清掉之前的标记）
 */
export function occlusionCull(g, gates, nG, planes, nP) {
  if (!BATCH_ON) return;
  const ps = portalItems(g);
  if (!nG) {
    if (ps.on) { for (const it of ps.items) setCull(it.o, CR_PORTAL, false); ps.on = false; }
    return;
  }
  ps.on = true;
  for (let i = 0; i < ps.items.length; i++) {
    const it = ps.items[i];
    if (it.o.userData.batch && !it.o.parent) { ps.items[i] = ps.items[ps.items.length - 1]; ps.items.pop(); i--; continue; }   // 拆掉的合并网格
    worldBox(it);
    const x = it.cx, y = it.cy, z = it.cz, hx = it.hx, hy = it.hy, hz = it.hz;
    let out = true;
    for (let k = 0; k < nG && out; k++) {
      const pl = gates[k], n = pl.normal;
      if (n.x * x + n.y * y + n.z * z + pl.constant + Math.abs(n.x) * hx + Math.abs(n.y) * hy + Math.abs(n.z) * hz >= 0) out = false;
    }
    if (out && nP) {
      out = false;
      for (let k = 0; k < nP; k++) {
        const pl = planes[k], n = pl.normal;
        if (n.x * x + n.y * y + n.z * z + pl.constant + Math.abs(n.x) * hx + Math.abs(n.y) * hy + Math.abs(n.z) * hz < 0) { out = true; break; }
      }
    }
    setCull(it.o, CR_PORTAL, out);
  }
}

// ---------- 运行时：检查原网格有没有被动过 ----------
let cursor = 0;
const SLICES = 2;
function leaveProxy(r) {
  const p = r.proxyB || r.proxy;
  if (p) { p.recs.delete(r); queue.add(p); p.dirtyT = 0; }
  r.proxy = null; r.proxyB = null;
  if (r.cast) r.o.castShadow = true;
}
function markDyn(r) {
  if (r.dyn) return;
  r.dyn = true; stats.dynamic++;
  if (r.batch) dissolve(r.batch);
  if (r.batchB) r.batchB.recs.delete(r);
  r.batch = null; r.batchB = null;
  leaveProxy(r);
  showOrig(r.o);
}
function dissolve(b, delay = 1.0) {
  if (b.mesh) b.mesh.visible = false;
  for (const r of b.recs) { showOrig(r.o); r.batch = null; }
  if (!b.dead) stats.dissolved++;
  b.dead = true;
  b.dirtyT = Math.max(b.dirtyT, delay); queue.add(b);
}
/** 原网格所在的某个子组被整组隐藏了：把它挪到以那个子组为家的批里 */
function rehome(r, home) {
  r.rehomes++;
  if (r.batch) dissolve(r.batch, 0.3);
  if (r.batchB) r.batchB.recs.delete(r);
  r.batch = null; r.batchB = null;
  leaveProxy(r);
  r.home = home;
  assign(r);
  if (r.cast && r.proxyB) r.o.castShadow = false; // 新家的替身建好前它藏着（整组隐藏），不用自己投影
  if (r.batchB) { r.batchB.dirtyT = Math.max(r.batchB.dirtyT, 0.3); queue.add(r.batchB); }
  if (r.proxyB) { r.proxyB.dirtyT = Math.max(r.proxyB.dirtyT, 0.3); queue.add(r.proxyB); }
}
export const dynLog = [];
function why(r, k) { if (dynLog.length < 400) dynLog.push(k + ' ' + r.rootName + ' ' + (r.o.name || r.o.parent?.name || '') + ' ' + (r.mat.name || r.mat.type)); }
function checkRec(r) {
  const o = r.o;
  if (o.material !== r.mat || o.geometry !== r.geo || (o.isInstancedMesh && (o.instanceMatrix.version !== r.imv || o.count !== r.cnt)) || r.geo.attributes.position !== r.pa || r.pa.version !== r.pv || (r.geo.index ? r.geo.index.version : -1) !== r.iv) { why(r, 'geo/mat'); return markDyn(r); }
  if (!visBelow(o, r.home)) {
    // 自己被藏 / 被拿走 → 会动的；某个上层子组整组藏起来 → 换家
    const h = o.visible && attached(o, r.home) ? outerHidden(o, r.home) : null;
    if (h && r.rehomes < 3) { why(r, 'rehome'); return rehome(r, h); }
    why(r, 'vis'); return markDyn(r);
  }
  const e = o.matrixWorld.elements, s = r.mw;
  for (let i = 0; i < 16; i++) if (Math.abs(e[i] - s[i]) > 1e-5) { why(r, 'mtx'); return markDyn(r); }
  const ms = matSnap.get(r.mat);
  const ch = ms ? matChange(r.mat, ms) : 0;
  if (ch) {
    ms.a = snapMat(r.mat); ms.n++; why(r, 'mat' + ch + '#' + ms.n);
    const m = r.mat;
    for (const x of recs) {
      if (x.dyn || x.mat !== m) continue;
      if (ch === 2) { markDyn(x); continue; }
      // 调色板 / 顶点色批里颜色等参数变了：重烤；老是变的改成按材质对象合并（参数自动跟着变）
      const b = x.batch || x.batchB;
      if (b && b.kind !== 'mat') {
        dissolve(b, 0.5);
        if (ms.n > 3) { x.noPal = true; b.recs.delete(x); x.batchB = null; const pb = x.proxyB, pr = x.cast; x.cast = false; assign(x); x.cast = pr; x.proxyB = pb; if (x.batchB) { x.batchB.dirtyT = Math.max(x.batchB.dirtyT, 0.5); queue.add(x.batchB); } }
      }
    }
  }
}
let lastT = performance.now();
/** 每帧调用（渲染前） */
export function updateBatches() {
  if (!BATCH_ON) return;
  const now = performance.now(), dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
  // 1) 轮流检查（每帧一半）
  const n = recs.length, per = Math.ceil(n / SLICES);
  for (let k = 0; k < per; k++) {
    const r = recs[cursor]; cursor = (cursor + 1) % n;
    if (!r.dyn && (HIGH || r.root.visible)) checkRec(r);   // 手机：整个区域被剔除时不查（看不见；重新显示后两帧内查到）；电脑画质照旧每个都查
  }
  // 2) 重建：每帧最多一个（阴影替身立刻，主画面批等它 1 秒没再变）
  //    每帧最多花 ~1.5ms（至少做一个），不会一下子卡一帧
  if (queue.size) {
    for (const b of queue) b.dirtyT -= dt;
    const t0 = performance.now();
    for (const b of queue) {
      if (b.dirtyT > 0) continue;
      queue.delete(b); stats.rebuilds++;
      if (b.kind === 'proxy') buildProxy(b); else buildBatch(b);
      if (performance.now() - t0 > 1.5) break;
    }
  }
  updateDetails();
  // 3) 小物件批：远了不画
  const cp = camera.position;
  for (let i = 0; i < smalls.length; i++) {
    const b = smalls[i]; if (!b.mesh || b.dead) continue;
    const d = b.wbox.distanceToPoint(cp);
    const vis = b.mesh.visible;
    if (vis && d > SMALL_FAR) b.mesh.visible = false;
    else if (!vis && d < SMALL_NEAR) b.mesh.visible = true;
  }
}
export function batchInfo() { return { ...stats, queue: queue.size, live: [...batches.values()].filter((b) => !b.dead).length, recs: recs.length }; }
/** 调试：某个网格为什么没进批 */
export function debugWhy(o, root) {
  const m = o.material;
  return { cand: candidate(o, root), plain: plainMat(m), pal: paletteKey(m), tint: tintKey(m), em: m.emissive && m.emissive.getHex(), side: m.side, env: m.envMapIntensity, recv: o.receiveShadow, layers: o.layers.mask };
}

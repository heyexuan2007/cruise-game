// ============================================================
//  lod.js —— 低画质（手机）专用：远看用的“一次画完”简化版
//
//  从外面 / 从下面远远看一个区域时（泳池甲板隔着玻璃看餐厅、抬头看 3 层运动甲板），
//  原本每种贴图组合各画一次，手机上每次绘制都很贵。这里把一堆不透明的件合成两个网格（单面 / 双面各一个）：
//   · 贴图换成颜色写进顶点：贴图坐标跨了一整张以上的（平铺木纹、地毯、墙纸）取平均色，模型自己的贴图按顶点取色；
//   · 粗糙度 / 金属度 / 环境光强度 / 自发光 / 接不接收阴影也写进顶点；法线贴图、清漆这些近看才有的细节省掉。
//  一个程序、两次绘制。几何上传到显卡后丢掉 JS 里那份（不参与射线检测）。
//  bakeLOD(items, { name, patchVS, minR })：items = [{ geo, mat, mtx(世界矩阵), recv, mov? }]
//  areaLOD(group)：整个区域的静态网格自动收集成简化版，用相机图层切换（见下）
// ============================================================
import { THREE, V3, camera, raycaster, HIGH } from './core.js';

function dropArray() { this.array = null; }
const thumbs = new Map();
const _lc = new THREE.Color(), _uv3 = new V3(), _pv = new V3(), _nv = new V3(), _nm3 = new THREE.Matrix3();
const u16 = (v) => Math.max(0, Math.min(65535, Math.round(v * 65535)));
const TW = 64, TH = 64;
const LUT_LIN = new Float32Array(256).map((_, i) => i / 255);
let LUT_SRGB = null;
function lutSRGB() {
  if (!LUT_SRGB) { LUT_SRGB = new Float32Array(256); for (let i = 0; i < 256; i++) { _lc.setRGB(i / 255, 0, 0, THREE.SRGBColorSpace); LUT_SRGB[i] = _lc.r; } }
  return LUT_SRGB;
}
/** 64×64 的 RGBA 像素（第 0 行 = v=1 的画布约定）→ 线性颜色缩略图（+ 平均色） */
function toThumb(px, tex, flipY) {
  const lin = new Float32Array(TW * TH * 3);
  const lut = tex.colorSpace === THREE.SRGBColorSpace ? lutSRGB() : LUT_LIN;   // 查表（和 Color.setRGB 的换算一样，省掉每个像素的 pow）
  let r = 0, gg = 0, b = 0;
  for (let i = 0; i < TW * TH; i++) {
    const a = lut[px[i * 4]], c = lut[px[i * 4 + 1]], d = lut[px[i * 4 + 2]];
    lin[i * 3] = a; lin[i * 3 + 1] = c; lin[i * 3 + 2] = d; r += a; gg += c; b += d;
  }
  const n = TW * TH;
  return { W: TW, H: TH, lin, mean: [r / n, gg / n, b / n], flipY };
}
/** DataTexture（RGBA 8 位）直接按像素取样 */
function dataThumb(tex) {
  const img = tex.image;
  if (!(img.data instanceof Uint8Array || img.data instanceof Uint8ClampedArray) || !img.width || !img.height) return null;
  if (Math.round(img.data.length / (img.width * img.height)) !== 4) return null;
  const px = new Uint8Array(TW * TH * 4);
  // DataTexture：第 0 行 = v=0（不翻）→ 按“第 0 行 = v=1”的画布约定倒过来放
  for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) {
    const sx = Math.floor((x + 0.5) / TW * img.width), sy = Math.floor((1 - (y + 0.5) / TH) * img.height), s = (sy * img.width + sx) * 4, d = (y * TW + x) * 4;
    for (let k = 0; k < 4; k++) px[d + k] = img.data[s + k];
  }
  return toThumb(px, tex, true);
}
/** 一批贴图一起缩：全部画进一张大画布（显卡上缩放，很快），最后只读回一次像素。
 *  原来每张贴图各读回一次，读回要等显卡，手机上几十张就是几百毫秒 */
const CELL = 128, COLS = 16;
function thumbBatch(texs) {
  const todo = [];
  for (const tex of texs) {
    const img = tex && tex.image;
    if (!img || thumbs.has(img) || todo.some((t) => t.image === img)) continue;
    if (img.data) { let t = null; try { t = dataThumb(tex); } catch (e) { t = null; } thumbs.set(img, t); continue; }
    todo.push(tex);
  }
  if (!todo.length) return;
  try {
    const rows = Math.ceil(todo.length / COLS), W = Math.min(todo.length, COLS) * CELL, H = rows * CELL;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'low';
    const ok = todo.map((tex, i) => { try { g.drawImage(tex.image, (i % COLS) * CELL, Math.floor(i / COLS) * CELL, CELL, CELL); return true; } catch (e) { return false; } });
    const big = g.getImageData(0, 0, W, H).data;
    todo.forEach((tex, i) => {
      if (!ok[i]) { thumbs.set(tex.image, null); return; }
      const ox = (i % COLS) * CELL, oy = Math.floor(i / COLS) * CELL;
      const px = new Uint8Array(TW * TH * 4);
      for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) {   // 2×2 取平均：128 → 64
        const s0 = ((oy + y * 2) * W + ox + x * 2) * 4, s1 = s0 + W * 4, d = (y * TW + x) * 4;
        for (let k = 0; k < 4; k++) px[d + k] = (big[s0 + k] + big[s0 + 4 + k] + big[s1 + k] + big[s1 + 4 + k] + 2) >> 2;
      }
      thumbs.set(tex.image, toThumb(px, tex, tex.flipY));
    });
  } catch (e) { for (const tex of todo) if (!thumbs.has(tex.image)) thumbs.set(tex.image, null); }
}
/** 贴图缩成 64×64 的线性颜色（+ 平均色）；读不了的返回 null（一般已经被 thumbBatch 批量做好） */
function thumb(tex) {
  const img = tex && tex.image; if (!img) return null;
  if (!thumbs.has(img)) thumbBatch([tex]);
  return thumbs.get(img);
}
function wrapUV(v, mode) {
  if (mode === THREE.RepeatWrapping) return v - Math.floor(v);
  if (mode === THREE.MirroredRepeatWrapping) { const f = v - Math.floor(v); return Math.floor(v) % 2 ? 1 - f : f; }
  return Math.min(1, Math.max(0, v));
}
function sampleThumb(t, tex, u, v, out) {
  _uv3.set(u, v, 1).applyMatrix3(tex.matrix);
  const x = wrapUV(_uv3.x, tex.wrapS), y = wrapUV(_uv3.y, tex.wrapT);
  const px = Math.min(t.W - 1, Math.floor(x * t.W)), py = Math.min(t.H - 1, Math.floor((t.flipY ? 1 - y : y) * t.H));
  const i = (py * t.W + px) * 3;
  out[0] = t.lin[i]; out[1] = t.lin[i + 1]; out[2] = t.lin[i + 2];
}
const meanOf = (tex, ch) => { const t = thumb(tex); return t ? t.mean[ch] : 1; };
/** 能进简化版的材质（不透明、普通的标准 / 物理 / 基础材质） */
export function lodMatOK(m) {
  if (!m || !m.isMaterial || Array.isArray(m) || m.isShaderMaterial || !m.visible || m.transparent || m.colorWrite === false || m.opacity < 1 || m.alphaTest > 0 || m.alphaMap || m.wireframe) return false;
  return !!(m.isMeshStandardMaterial || m.isMeshBasicMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial);
}

// ---------- 后台制作：简化版不在加载时做（加载时 CPU 最忙，手机上要多等零点几秒），进游戏后每帧做一小段 ----------
//  lodJob(gen, done)：gen 是生成器，每 yield 一次就检查这一帧的时间额度；做完调用 done(返回值)
//  main.js 每帧调用 runLodJobs(毫秒额度)；标题界面（还没登船）额度大，进游戏后每帧只用 1.5ms 左右
const jobs = [];
export const lodStats = [];   // 调试：每个简化版实际花的毫秒、用了几帧
export function lodJob(name, gen, done) { jobs.push({ name, gen, done, ms: 0, frames: 0 }); }
export const lodPending = () => jobs.length;
export function runLodJobs(budget) {
  const t0 = performance.now();
  while (jobs.length) {
    const j = jobs[0], ts = performance.now();
    let r;
    try {
      do { r = j.gen.next(); } while (!r.done && performance.now() - t0 < budget);
    } catch (e) { console.warn('简化版制作失败（' + j.name + '）', e); r = { done: true, value: null, err: true }; }
    j.ms += performance.now() - ts; j.frames++;
    if (!r.done) return;
    jobs.shift();
    lodStats.push({ name: j.name, ms: Math.round(j.ms), frames: j.frames });
    if (!r.err) { try { j.done(r.value); } catch (e) { console.warn('简化版挂载失败（' + j.name + '）', e); } }
    if (performance.now() - t0 >= budget) return;
  }
}
/** 一次做完（不分帧） */
export function bakeLOD(items, o = {}) { const g = bakeLODGen(items, o); let r; do { r = g.next(); } while (!r.done); return r.value; }
/** 简化版用的两种材质先编译好：两个看不见的小网格（不在任何相机图层里），预热 compile 时一起编译 */
export function lodWarmMeshes(patchVS, name = 'lod-warm') {
  return [false, true].map((dbl) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(9), 3, true));
    geo.setAttribute('color', new THREE.BufferAttribute(new Uint16Array(9), 3, true));
    geo.setAttribute('lp', new THREE.BufferAttribute(new Uint8Array(12), 4, true));
    geo.setAttribute('le', new THREE.BufferAttribute(new Uint8Array(9), 3, true));
    if (patchVS) geo.setAttribute('uS', new THREE.BufferAttribute(new Int16Array(3).fill(-1), 1));
    const me = new THREE.Mesh(geo, lodMat(dbl, patchVS, name));
    me.name = name; me.layers.mask = LOD_BIT; me.castShadow = false; me.receiveShadow = true; me.frustumCulled = false;
    me.matrixAutoUpdate = false; me.userData.noBatch = true; me.userData.lod = true; me.userData.lodWarm = true;
    return me;
  });
}
export function* bakeLODGen(items, o = {}) {
  const minR = o.minR ?? 0.06;
  const list = items.filter((it) => {
    if (!lodMatOK(it.mat) || !it.geo.attributes.position || (it.geo.morphAttributes && it.geo.morphAttributes.position)) return false;
    if (!it.geo.boundingSphere) it.geo.computeBoundingSphere();
    return it.geo.boundingSphere.radius * it.mtx.getMaxScaleOnAxis() >= minR;
  });
  const mov = !!o.patchVS && list.some((it) => it.mov !== undefined);
  yield;
  { const ts = []; for (const it of list) for (const k of ['map', 'roughnessMap', 'metalnessMap', 'emissiveMap']) if (it.mat[k]) ts.push(it.mat[k]); thumbBatch(ts); }
  yield;
  let tick = 0;
  const out = [];
  for (const dbl of [false, true]) {
    const sub = list.filter((it) => (it.mat.side === THREE.DoubleSide) === dbl);
    if (!sub.length) continue;
    let nv = 0, ni = 0;
    for (const it of sub) { const g = it.geo; nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
    const pos = new Float32Array(nv * 3), nor = new Int8Array(nv * 3), col = new Uint16Array(nv * 3), lp = new Uint8Array(nv * 4), le = new Uint8Array(nv * 3);
    const us = mov ? new Int16Array(nv).fill(-1) : null;
    const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    const one = [1, 1, 1], s = [0, 0, 0];
    let vo = 0, io = 0;
    for (const it of sub) {
      const g = it.geo, m = it.mat, P = g.attributes.position, N = g.attributes.normal, UV = g.attributes.uv, n = P.count;
      const VC = m.vertexColors && g.attributes.color ? g.attributes.color : null;
      const basic = m.isMeshBasicMaterial || !N;
      const br = m.color ? m.color.r : 1, bg = m.color ? m.color.g : 1, bb = m.color ? m.color.b : 1;
      const tex = m.map, th = tex ? thumb(tex) : null;
      if (tex) tex.updateMatrix();
      // 贴图坐标跨了一整张以上（平铺的木纹、地毯、墙纸）：取平均色；否则（模型自己的贴图、调色板贴图）按顶点取色
      let perVertex = false;
      if (th && UV) {
        let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
        for (let i = 0; i < n; i++) { _uv3.set(UV.getX(i), UV.getY(i), 1).applyMatrix3(tex.matrix); if (_uv3.x < u0) u0 = _uv3.x; if (_uv3.x > u1) u1 = _uv3.x; if (_uv3.y < v0) v0 = _uv3.y; if (_uv3.y > v1) v1 = _uv3.y; }
        perVertex = u1 - u0 < 1.05 && v1 - v0 < 1.05;
      }
      const tm = th ? th.mean : one;
      const rough = basic ? 1 : (m.roughness ?? (m.isMeshPhongMaterial ? 1 - Math.min(1, (m.shininess || 30) / 100) : 1)) * (m.roughnessMap ? meanOf(m.roughnessMap, 1) : 1);
      const metal = basic ? 0 : (m.metalness ?? 0) * (m.metalnessMap ? meanOf(m.metalnessMap, 2) : 1);
      const env = basic ? 0 : (m.envMapIntensity ?? 1) / 4;
      const eI = !basic && m.emissive ? m.emissiveIntensity * (m.emissiveMap ? (meanOf(m.emissiveMap, 0) + meanOf(m.emissiveMap, 1) + meanOf(m.emissiveMap, 2)) / 3 : 1) : 0;
      const er = m.emissive ? m.emissive.r * eI : 0, eg = m.emissive ? m.emissive.g * eI : 0, eb = m.emissive ? m.emissive.b * eI : 0;
      const q8 = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255);
      _nm3.getNormalMatrix(it.mtx);
      const plain = (A) => A && !A.isInterleavedBufferAttribute && A.itemSize === 3 && A.array instanceof Float32Array ? A.array : null;
      const pa = plain(P), na = plain(N), me = it.mtx.elements, ne = _nm3.elements;
      const q8r = q8(rough), q8m = q8(metal), q8e = q8(env), rcv = it.recv ? 255 : 0;
      for (let i = 0; i < n; i++) {
        if ((++tick & 1023) === 0) yield;   // 每 1024 个顶点让一次（分帧做）
        const k = vo + i;
        if (pa) {   // 普通 Float32 数组：直接算（比逐个 fromBufferAttribute 快几倍）
          const x = pa[i * 3], y = pa[i * 3 + 1], z = pa[i * 3 + 2], w = 1 / (me[3] * x + me[7] * y + me[11] * z + me[15]);
          pos[k * 3] = (me[0] * x + me[4] * y + me[8] * z + me[12]) * w; pos[k * 3 + 1] = (me[1] * x + me[5] * y + me[9] * z + me[13]) * w; pos[k * 3 + 2] = (me[2] * x + me[6] * y + me[10] * z + me[14]) * w;
        } else { _pv.fromBufferAttribute(P, i).applyMatrix4(it.mtx); pos[k * 3] = _pv.x; pos[k * 3 + 1] = _pv.y; pos[k * 3 + 2] = _pv.z; }
        if (na) {
          const x = na[i * 3], y = na[i * 3 + 1], z = na[i * 3 + 2];
          let nx = ne[0] * x + ne[3] * y + ne[6] * z, ny = ne[1] * x + ne[4] * y + ne[7] * z, nz = ne[2] * x + ne[5] * y + ne[8] * z;
          const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
          nor[k * 3] = Math.round(nx * 127); nor[k * 3 + 1] = Math.round(ny * 127); nor[k * 3 + 2] = Math.round(nz * 127);
        } else if (N) { _nv.fromBufferAttribute(N, i).applyMatrix3(_nm3).normalize(); nor[k * 3] = Math.round(_nv.x * 127); nor[k * 3 + 1] = Math.round(_nv.y * 127); nor[k * 3 + 2] = Math.round(_nv.z * 127); } else nor[k * 3 + 1] = 127;
        if (perVertex) sampleThumb(th, tex, UV.getX(i), UV.getY(i), s); else { s[0] = tm[0]; s[1] = tm[1]; s[2] = tm[2]; }
        let r = br * s[0], gg = bg * s[1], b = bb * s[2];
        if (VC) { r *= VC.getX(i); gg *= VC.getY(i); b *= VC.getZ(i); }
        if (basic) { // 不受光照的材质：颜色当自发光，漫反射为黑
          col[k * 3] = col[k * 3 + 1] = col[k * 3 + 2] = 0;
          le[k * 3] = q8(r / 4); le[k * 3 + 1] = q8(gg / 4); le[k * 3 + 2] = q8(b / 4);
        } else {
          col[k * 3] = u16(r); col[k * 3 + 1] = u16(gg); col[k * 3 + 2] = u16(b);
          le[k * 3] = q8(er / 4); le[k * 3 + 1] = q8(eg / 4); le[k * 3 + 2] = q8(eb / 4);
        }
        lp[k * 4] = q8r; lp[k * 4 + 1] = q8m; lp[k * 4 + 2] = q8e; lp[k * 4 + 3] = rcv;
      }
      if (us && it.mov !== undefined) us.fill(it.mov, vo, vo + n);
      const src = g.index ? g.index.array : null, cnt = src ? src.length : n, mir = it.mtx.determinant() < 0;
      for (let t = 0; t + 2 < cnt; t += 3) {
        const a = (src ? src[t] : t) + vo; let b = (src ? src[t + 1] : t + 1) + vo, c = (src ? src[t + 2] : t + 2) + vo;
        if (mir) { const x = b; b = c; c = x; }
        idx[io++] = a; idx[io++] = b; idx[io++] = c;
      }
      vo += n;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3, true));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    geo.setAttribute('lp', new THREE.BufferAttribute(lp, 4, true));
    geo.setAttribute('le', new THREE.BufferAttribute(le, 3, true));
    if (us) geo.setAttribute('uS', new THREE.BufferAttribute(us, 1));
    geo.setIndex(new THREE.BufferAttribute(idx.subarray(0, io), 1));
    geo.computeBoundingSphere(); geo.computeBoundingBox();
    // 上传到显卡后丢掉 JS 里的那份（包围盒已算好；这个网格不参与射线检测）
    for (const k in geo.attributes) geo.attributes[k].onUpload(dropArray);
    geo.index.onUpload(dropArray);
    const me = new THREE.Mesh(geo, lodMat(dbl, mov ? o.patchVS : null, o.name || 'lod'));
    me.name = o.name || 'lod'; me.matrixAutoUpdate = false; me.castShadow = false; me.receiveShadow = true;
    me.userData.verts = nv; me.userData.lod = true;
    out.push(me);
  }
  return out;
}
function lodMat(dbl, patchVS, name) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: dbl ? THREE.DoubleSide : THREE.FrontSide, name });
  const C = THREE.ShaderChunk;
  m.onBeforeCompile = (sh) => {
    if (patchVS) patchVS(sh);
    sh.vertexShader = 'attribute vec4 lp;\nattribute vec3 le;\nvarying vec4 vLP;\nvarying vec3 vLE;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvLP = lp; vLE = le;');
    sh.fragmentShader = 'varying vec4 vLP;\nvarying vec3 vLE;\n' + sh.fragmentShader
      .replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = vLE * 4.0;')
      .replace('#include <roughnessmap_fragment>', C.roughnessmap_fragment.replace('float roughnessFactor = roughness;', 'float roughnessFactor = vLP.x;'))
      .replace('#include <metalnessmap_fragment>', C.metalnessmap_fragment.replace('float metalnessFactor = metalness;', 'float metalnessFactor = vLP.y;'))
      .replace('#include <lights_fragment_begin>', C.lights_fragment_begin.split('&& receiveShadow )').join('&& receiveShadow && vLP.w > 0.5 )'))
      .replace('#include <envmap_physical_pars_fragment>', C.envmap_physical_pars_fragment.split('envMapIntensity').join('( vLP.z * 4.0 )'));
  };
  m.customProgramCacheKey = () => 'lodVC' + (patchVS ? 'M' : '');
  return m;
}

// ---------- 整个区域的简化版（用相机图层切换，不碰物体的 visible） ----------
//  被简化版代替的网格：“画”的那一位从图层 0 换成图层 27（batch.js 的显隐 / 剔除都按 o.__db 这一位来做）；
//  简化版自己在图层 26。主相机平时开 27、关 26；要简化版时反过来。射线和阴影相机都开着 27，碰撞、投影不受影响。
//  每帧抽查一部分源网格：只要有一个被代码动过（位置、显隐、换材质、改顶点），这个区域的简化版就永久停用（安全第一）。
const SRC_BIT = 1 << 27, LOD_BIT = 1 << 26, HIDE = 1 << 30, CULLED = 1 << 29;
let camInit = false;
function initLayers(shadowCam) {
  if (camInit) return; camInit = true;
  camera.layers.enable(27); raycaster.layers.enable(27);
  if (shadowCam) shadowCam.layers.enable(27);
}
const _im = new THREE.Matrix4();
export function areaLOD(group, o = {}) {
  if (HIGH) return null;
  initLayers(o.shadowCam);
  group.updateMatrixWorld(true);
  // 含骨骼角色的子树（区域组下面最上层那一级）整棵不碰；userData.dyn 的也不碰
  const skip = new Set();
  group.traverse((c) => { if (c.isSkinnedMesh || c.isBone) { let p = c; while (p.parent && p.parent !== group) p = p.parent; skip.add(p); } });
  const items = [], srcs = [];
  const visit = (obj) => {
    if (!obj.visible || obj.userData.dyn || skip.has(obj) || obj.isBone || obj.isSkinnedMesh || obj.userData.lod) return;
    if (obj.isMesh && !obj.isSkinnedMesh) {
      const m = obj.layers.mask;
      const drawn = (m & (1 | CULLED)) && !(m & HIDE);
      const g = obj.geometry;
      if (drawn && g && lodMatOK(obj.material) && !(o.exclude && o.exclude(obj))) {
        if (!g.boundingSphere) g.computeBoundingSphere();
        const ws = obj.matrixWorld.getMaxScaleOnAxis();
        if (obj.isInstancedMesh) {
          const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
          if (!obj.instanceColor && obj.count > 0 && tris * obj.count < 80000) {
            for (let i = 0; i < obj.count; i++) { obj.getMatrixAt(i, _im); items.push({ geo: g, mat: obj.material, mtx: obj.matrixWorld.clone().multiply(_im), recv: obj.receiveShadow }); }
            srcs.push(obj);
          }
        } else if (g.boundingSphere.radius * ws >= (o.minR ?? 0.1)) {
          items.push({ geo: g, mat: obj.material, mtx: obj.matrixWorld.clone(), recv: obj.receiveShadow });
          srcs.push(obj);
        }
      }
    }
    for (const c of obj.children) visit(c);
  };
  visit(group);
  if (!items.length) return null;
  // 简化版在后台分帧做（lodJob）；做好之前 ctl.ready=false，一切照原样。材质先挂两个小网格，预热时编译好
  for (const me of lodWarmMeshes(null, o.name || 'area-lod')) group.add(me);
  const snap = srcs.map((s) => ({ o: s, mw: Float64Array.from(s.matrixWorld.elements), mat: s.material, geo: s.geometry, pv: s.geometry.attributes.position.version, iv: s.isInstancedMesh ? s.instanceMatrix.version : 0 }));
  lodJob(o.name || 'area-lod', bakeLODGen(items, { name: o.name || 'area-lod', minR: 0 }), (meshes) => {
    if (!meshes || !meshes.length) return;
    for (const me of meshes) { me.layers.mask = LOD_BIT; me.userData.noBatch = true; group.add(me); me.updateMatrixWorld(true); }
    for (const s of srcs) { s.__db = SRC_BIT; if (s.layers.mask & 1) s.layers.mask = (s.layers.mask & ~1) | SRC_BIT; }
    ctl.meshes = meshes; ctl.verts = meshes.reduce((a, m) => a + m.userData.verts, 0); ctl.ready = true;
  });
  const ctl = {
    meshes: [], srcs: srcs.length, verts: 0, on: false, broken: false, cur: 0, ready: false,
    /** 每帧调用：抽查 n 个源网格 */
    check(n = 12) {
      if (ctl.broken || !ctl.ready) return;
      for (let k = 0; k < n && snap.length; k++) {
        const r = snap[ctl.cur]; ctl.cur = (ctl.cur + 1) % snap.length;
        const s = r.o;
        let bad = s.material !== r.mat || s.geometry !== r.geo || s.geometry.attributes.position.version !== r.pv || (s.isInstancedMesh && s.instanceMatrix.version !== r.iv) || !(s.layers.mask & (SRC_BIT | CULLED | HIDE));
        if (!bad) { for (let p = s; p && p !== group; p = p.parent) if (!p.visible || !p.parent) { bad = true; break; } }
        if (!bad) { const e = s.matrixWorld.elements; for (let i = 0; i < 16; i++) if (Math.abs(e[i] - r.mw[i]) > 1e-4) { bad = true; break; } }
        if (bad) { ctl.broken = true; ctl.set(false); console.info('简化版停用（' + (o.name || '') + '）：有网格被动过', s.name || s.parent?.name || ''); return; }
      }
    },
    set(on) {
      on = on && !ctl.broken && ctl.ready;
      if (on === ctl.on) return;
      ctl.on = on;
      if (on) { camera.layers.disable(27); camera.layers.enable(26); } else { camera.layers.enable(27); camera.layers.disable(26); }
    },
  };
  return ctl;
}

// ============================================================
//  core.js —— 渲染器、注册表、几何/材质/模型工具、模式系统
//  所有区域模块只通过这里提供的接口和世界交互。
// ============================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

export { THREE, SkeletonUtils };
export const V3 = THREE.Vector3;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const rand = (a, b) => a + Math.random() * (b - a);
export const damp = (k, dt) => 1 - Math.exp(-k * dt);
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
export const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

// ---------- 设备 / 画质 ----------
export const URLP = new URLSearchParams(location.search);
export const IS_TOUCH = URLP.get('touch') === '1' || matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
export const QUALITY = URLP.get('q') || (IS_TOUCH ? 'low' : 'high'); // 'low' | 'high'
export const HIGH = QUALITY === 'high';

// ---------- 手机省显存：贴图上传前统一缩小 ----------
// iPhone Safari 单页内存超限会被系统直接杀掉（“重复出现问题”）。图片贴图最长边限 TEX_CAP，
// 程序画的 canvas 贴图（文字、标牌）限 2×TEX_CAP 保证字清楚。?texcap=0 关闭、?texcap=1024 调整。
export const TEX_CAP = +(URLP.get('texcap') ?? (HIGH ? 0 : 512));
if (TEX_CAP > 0) {
  const desc = Object.getOwnPropertyDescriptor(THREE.Texture.prototype, 'needsUpdate');
  const recs = new WeakMap(); // source -> { orig: 原 canvas（之后可能会重画）| null, cap }
  const capTex = (t) => {
    const src = t.source; if (!src) return;
    let rec = recs.get(src);
    const img = rec ? rec.orig : src.data;
    if (!img || typeof img.width !== 'number' || img.data) return; // DataTexture 等跳过
    const isCanvas = typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement;
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    if (!w || !h) return;
    // 法线 / 粗糙度 / 金属度这类细节图再减半（手机小屏看不出来）
    const detail = !isCanvas && /nor|rough|metal|_arm|_ao\b|specular/i.test(img.currentSrc || img.src || '');
    const cap = isCanvas ? TEX_CAP * 2 : detail ? TEX_CAP / 2 : TEX_CAP;
    if (!rec && Math.max(w, h) <= cap) return;
    if (rec && !rec.orig) return; // 图片已缩过，不会再变
    const k = cap / Math.max(w, h), cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
    const small = rec ? src.data : document.createElement('canvas');
    small.width = cw; small.height = ch;
    small.getContext('2d').drawImage(img, 0, 0, cw, ch);
    if (!rec) {
      recs.set(src, { orig: isCanvas ? img : null });
      if (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) img.close();
      src.data = small;
    }
  };
  Object.defineProperty(THREE.Texture.prototype, 'needsUpdate', {
    configurable: true,
    get: desc.get,
    set(v) {
      if (v === true && !this.isDataTexture && !this.isCompressedTexture && !this.isVideoTexture && !this.isCubeTexture && !this.isData3DTexture && !this.isDataArrayTexture && !this.isFramebufferTexture) {
        try { capTex(this); } catch (e) { /* 缩不了就用原图 */ }
      }
      desc.set.call(this, v);
    },
  });
}

// ---------- 渲染器 ----------
export const renderer = new THREE.WebGLRenderer({ antialias: URLP.get('aa') !== '0', /* 手机也开 MSAA：iPhone 的分块 GPU 上很便宜，锯齿改善最大 */ powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, HIGH ? 2 : 1.5)); // 手机起步 1.5，进游戏后 main.js 按帧率自动调
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = URLP.get('shadow') !== '0'; // ?shadow=0 关阴影（手机测性能用）
renderer.shadowMap.type = HIGH ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap; // 手机用便宜一档的软阴影
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.body.prepend(renderer.domElement);
export const canvasEl = renderer.domElement;

export const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.05, 6000);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------- 世界注册表 ----------
//  walkables : 玩家脚下射线检测的网格（地板、楼梯台阶、床……）
//  colliders : 轴对齐盒子 THREE.Box3，水平方向阻挡玩家（身体高度范围内）
//  camBlockers : 第三人称镜头会被它挡住拉近的网格（墙、楼板）
//  interactables : 按 E 互动的点
//  updaters : 每帧调用 fn(dt, t)
export const world = {
  walkables: [], colliders: [], camBlockers: [], interactables: [], updaters: [],
  night: false,
  nightListeners: [],
};
export function onUpdate(fn) { world.updaters.push(fn); }
/** 日夜切换时调用 fn(isNight)；注册时立即以当前状态调用一次 */
export function onNight(fn) { world.nightListeners.push(fn); fn(world.night); }

// ---------- 几何：米制 UV ----------
// 盒子的 UV 以“米”为单位，所以同一个 PBR 材质可以给任意尺寸的盒子用，纹理密度一致。
export function boxGeo(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  // 面顺序 px nx py ny pz nz，每面 4 个顶点
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) {
    const k = f * 4 + i;
    uv.setXY(k, uv.getX(k) * dims[f][0], uv.getY(k) * dims[f][1]);
  }
  uv.needsUpdate = true;
  return g;
}
export function planeGeo(w, h) {
  const g = new THREE.PlaneGeometry(w, h);
  const uv = g.attributes.uv;
  for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * w, uv.getY(k) * h);
  return g;
}
/** 把任意几何体的 UV 乘以 (sx, sy)，用于圆柱等 */
export function scaleUV(g, sx, sy) { const uv = g.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * sx, uv.getY(k) * sy); return g; }

/**
 * addBox(w,h,d, material, x, yBottom, z, opts)
 *  opts: walk 可站立 | solid 阻挡 | cam 挡镜头 | cast=false 不投影 | parent | rotY
 */
export function addBox(w, h, d, material, x, y, z, o = {}) {
  const m = new THREE.Mesh(boxGeo(w, h, d), material);
  m.position.set(x, y + h / 2, z);
  if (o.rotY) m.rotation.y = o.rotY;
  m.castShadow = o.cast !== false; m.receiveShadow = o.receive !== false;
  (o.parent || scene).add(m);
  if (o.walk) world.walkables.push(m);
  if (o.solid) {
    if (o.parent && o.parent !== scene) { o.parent.updateMatrixWorld(true); m.updateMatrixWorld(true); colliderFromObject(m); }
    else if (o.rotY) colliderFromObject(m);
    else world.colliders.push(new THREE.Box3(new V3(x - w / 2, y, z - d / 2), new V3(x + w / 2, y + h, z + d / 2)));
  }
  if (o.cam) world.camBlockers.push(m);
  return m;
}
export function addMesh(geo, material, x, y, z, o = {}) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = o.cast !== false; m.receiveShadow = o.receive !== false;
  (o.parent || scene).add(m);
  if (o.walk) world.walkables.push(m);
  if (o.cam) world.camBlockers.push(m);
  return m;
}
export function addCollider(x1, x2, y1, y2, z1, z2) {
  const b = new THREE.Box3(new V3(Math.min(x1, x2), y1, Math.min(z1, z2)), new V3(Math.max(x1, x2), y2, Math.max(z1, z2)));
  world.colliders.push(b); return b;
}
/** 用物体当前世界包围盒生成碰撞盒（可选向内收缩 shrink 米） */
export function colliderFromObject(obj, shrink = 0) {
  obj.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(obj);
  b.min.x += shrink; b.min.z += shrink; b.max.x -= shrink; b.max.z -= shrink;
  world.colliders.push(b); return b;
}
/**
 * 会动的碰撞体（NPC、推车等）：每帧跟着 obj 的世界位置更新一个竖直的盒子，玩家撞上会被挡住。
 * 返回 { box, enabled }；把 enabled 设为 false 可临时关掉（比如 NPC 坐下后）。
 */
const _dv = new V3();
// ---------- 手机：这一帧没动的人整个“冻住” ----------
// 动画隔帧更新的 NPC，在不更新的那一帧里骨骼、位置都没变：整棵子树跳过位置矩阵重算，骨骼矩阵也不重算、不重新上传骨骼贴图。
// freezeTree(root, true/false)；子树里的骨骼网格列表第一次用时缓存。桌面画质不用。
if (!HIGH) {
  const su = THREE.Skeleton.prototype.update;
  THREE.Skeleton.prototype.update = function () { if (this.__frozen && this.__done) return; this.__done = true; su.call(this); };
}
export function freezeTree(root, f) {
  if (!root || HIGH) return;
  f = !!f;
  if (root.matrixWorldAutoUpdate === !f) return;
  root.matrixWorldAutoUpdate = !f;
  let sk = root.userData.__skel;
  if (!sk) { sk = root.userData.__skel = []; root.traverse((o) => { if (o.isSkinnedMesh && o.skeleton && !sk.includes(o.skeleton)) sk.push(o.skeleton); }); }
  for (const s of sk) s.__frozen = f;
}
export function movingCollider(obj, r = 0.28, h = 1.75) {
  const box = new THREE.Box3(new V3(1e9, 1e9, 1e9), new V3(1e9, 1e9, 1e9));
  world.colliders.push(box);
  const st = { box, enabled: true };
  world.updaters.push(() => {
    if (!st.enabled) { box.min.set(1e9, 1e9, 1e9); box.max.set(1e9, 1e9, 1e9); return; }
    obj.getWorldPosition(_dv);
    box.min.set(_dv.x - r, _dv.y, _dv.z - r); box.max.set(_dv.x + r, _dv.y + h, _dv.z + r);
  });
  return st;
}
export function floorPlane(x1, x2, z1, z2, y, material, o = {}) {
  const g = planeGeo(x2 - x1, z2 - z1); g.rotateX(-Math.PI / 2);
  const m = addMesh(g, material, (x1 + x2) / 2, y, (z1 + z2) / 2, { cast: false, ...o });
  return m;
}

// ---------- Canvas 贴图 / 文字 ----------
export const FONT = '"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif';
export function canvasTex(w, h, draw, o = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = o.linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
}
export function textTex(text, o = {}) {
  const w = o.w || 512, h = o.h || 128, size = o.size || 64;
  return canvasTex(w, h, (g) => {
    if (o.bg) { g.fillStyle = o.bg; g.fillRect(0, 0, w, h); }
    g.font = `${o.weight || 'bold'} ${size}px ${o.font || FONT}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const lines = String(text).split('\n');
    const draw = () => lines.forEach((ln, i) => g.fillText(ln, w / 2, h / 2 + (i - (lines.length - 1) / 2) * size * 1.2));
    if (o.glow) { g.shadowColor = o.glow; g.shadowBlur = o.blur || 24; g.fillStyle = o.color || '#fff'; draw(); draw(); g.shadowBlur = 0; }
    g.fillStyle = o.color || '#fff'; draw();
  });
}
/** 竖直的贴图牌子。emissive=true 时不受光照（霓虹/屏幕） */
export function signPlane(tex, w, h, x, y, z, rotY = 0, emissive = false, o = {}) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), emissive
    ? new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false })
    : new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.6 }));
  m.position.set(x, y, z); m.rotation.y = rotY; (o.parent || scene).add(m); return m;
}

// ---------- 灯光（灯池） ----------
// 点光源数量决定每个像素的着色成本，而且数量一变所有材质都要重新编译。
// 所以 pLight() 返回的是“虚拟灯”（放在第 31 层，渲染器不计入），
// 每帧由 updateLightPool() 把离镜头最近的几盏虚拟灯复制到固定数量的真实灯上。
// 区域代码照常改虚拟灯的 intensity / color / visible / position 即可。
const PROXY_LAYER = 31;
export const interiorLights = [];
const LIGHT_POOL_N = HIGH ? 6 : 3;
const lightPool = [];
for (let i = 0; i < LIGHT_POOL_N; i++) { const l = new THREE.PointLight(0xffffff, 0, 10, 1.6); l.castShadow = false; scene.add(l); lightPool.push(l); }
function makeProxy(l) { l.layers.set(PROXY_LAYER); l.userData.proxy = true; interiorLights.push(l); }
export function pLight(color, intensity, dist, x, y, z, o = {}) {
  const l = new THREE.PointLight(color, intensity, dist, o.decay ?? 1.6);
  l.position.set(x, y, z); (o.parent || scene).add(l); makeProxy(l);
  return l;
}
/** 把场景里直接 new 出来的点光源也收编成虚拟灯（启动时调用） */
export function adoptLights(root = scene) {
  root.traverse((o) => { if (o.isPointLight && !lightPool.includes(o) && !o.userData.proxy && !o.castShadow) makeProxy(o); });
}
function effectivelyOn(l) {
  if (l.intensity <= 0) return false;
  for (let p = l; p; p = p.parent) if (!p.visible) return false;
  return true;
}
const _lp = new V3();
const _cand = [];
export function updateLightPool(focus) {
  _cand.length = 0;
  for (const l of interiorLights) {
    if (!effectivelyOn(l)) continue;
    l.getWorldPosition(_lp);
    const dy = Math.abs(_lp.y - focus.y);
    const d = _lp.distanceTo(focus) + (dy > 4 ? 40 : 0); // 不同楼层的灯排在后面
    if (d > l.distance + 25 && l.distance > 0) continue;
    _cand.push({ l, d, x: _lp.x, y: _lp.y, z: _lp.z });
  }
  _cand.sort((a, b) => a.d - b.d);
  for (let i = 0; i < lightPool.length; i++) {
    const t = lightPool[i], c = _cand[i];
    if (!c) { t.intensity = 0; continue; }
    // 远处的灯渐隐，避免切换时“啪”地一闪
    const fade = clamp(1 - (c.d - 18) / 14, 0, 1);
    t.position.set(c.x, c.y, c.z); t.color.copy(c.l.color); t.intensity = c.l.intensity * fade;
    t.distance = c.l.distance; t.decay = c.l.decay;
  }
}

// ---------- 加载管理 ----------
export const manager = new THREE.LoadingManager();
export const loadState = { loaded: 0, total: 0 };
manager.onProgress = (_url, loaded, total) => { loadState.loaded = loaded; loadState.total = total; };
const texLoader = new THREE.TextureLoader(manager);
const gltfLoader = new GLTFLoader(manager);
export const ASSET = 'assets/';

async function fetchJSON(url) { try { const r = await fetch(url); if (!r.ok) return null; return await r.json(); } catch (e) { return null; } }

/** manifests：tex / models / characters / hdri，在 boot 时加载 */
export const manifests = { tex: null, models: null, characters: null, hdri: null };
export async function loadManifests() {
  const [tex, models, characters, hdri] = await Promise.all([
    fetchJSON(ASSET + 'tex/manifest.json'), fetchJSON(ASSET + 'models/manifest.json'),
    fetchJSON(ASSET + 'characters/manifest.json'), fetchJSON(ASSET + 'hdri/manifest.json'),
  ]);
  Object.assign(manifests, { tex, models, characters, hdri });
  return manifests;
}

// ---------- PBR 材质 ----------
// pbr('teak', { tile: 2, color: 0xffffff, roughness, metalness, normalScale, ...MeshStandardMaterial 参数 })
//   tile = 一张纹理覆盖多少米（默认取 manifest 的 suggestedRepeatMetres，没有就 2m）
//   贴图缺失时自动退回纯色材质，不会报错。
const texCache = {};
const matCache = {};
const FALLBACK_COLORS = {
  teak: 0xb07a4a, floorwood: 0x8a5a36, darkwood: 0x3d1f12, marble: 0xf0ece6, marbledark: 0x1d2a26, carpet: 0x8a6a5a,
  fabric: 0x2a7a3a, linen: 0xf3efe8, leather: 0x5a2a1a, pooltile: 0xdff3f8, metal: 0xc0c4c8, plaster: 0xefe9df,
  rubbercourt: 0xc8643c, wallpaper: 0xd8c8a8,
};
function texFiles(name) {
  const t = manifests.tex;
  let entry = null;
  if (t) {
    const list = Array.isArray(t) ? t : (t.items || t.textures || t.sets || Object.values(t).find(Array.isArray) || []);
    entry = list.find((e) => e && (e.name === name || e.key === name || e.id === name));
  }
  return entry;
}
function loadTex(path, srgb) {
  const key = path + (srgb ? '|s' : '|l');
  if (texCache[key]) return texCache[key];
  const t = texLoader.load(path);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  texCache[key] = t;
  return t;
}
export function pbr(name, o = {}) {
  const key = name + JSON.stringify(o);
  if (matCache[key]) return matCache[key];
  const entry = texFiles(name);
  const sr = entry?.suggestedRepeatMetres;
  const tile = o.tile || (Array.isArray(sr) ? sr[0] : sr) || 2;
  const base = `${ASSET}tex/${name}/`;
  const files = new Set((entry?.files || []).map((f) => String(typeof f === 'string' ? f : (f.path || f.file || '')).split(/[\\/]/).pop()));
  const has = (f) => (entry ? files.size === 0 || files.has(f) : false);
  const params = { color: o.color ?? 0xffffff, roughness: o.roughness ?? 1, metalness: o.metalness ?? 0 };
  const rest = { ...o }; delete rest.tile; delete rest.normalScale; delete rest.color; delete rest.roughness; delete rest.metalness;
  let m;
  if (entry) {
    // 克隆共享同一个 source：原图加载完会自动让所有克隆重新上传，所以这里不要提前 needsUpdate（会刷警告）
    const rep = (t) => { const c = t.clone(); c.repeat.set(1 / tile, 1 / tile); return c; };
    if (has('diff.jpg')) params.map = rep(loadTex(base + 'diff.jpg', true));
    if (has('nor.jpg')) { params.normalMap = rep(loadTex(base + 'nor.jpg', false)); params.normalScale = new THREE.Vector2(o.normalScale ?? 1, o.normalScale ?? 1); }
    if (has('rough.jpg')) params.roughnessMap = rep(loadTex(base + 'rough.jpg', false));
    else if (has('arm.jpg')) { const arm = rep(loadTex(base + 'arm.jpg', false)); params.roughnessMap = arm; params.aoMap = arm; }
    m = new THREE.MeshStandardMaterial({ ...params, ...rest });
  } else {
    m = new THREE.MeshStandardMaterial({ color: o.color ?? FALLBACK_COLORS[name] ?? 0xcccccc, roughness: o.roughness ?? 0.7, metalness: o.metalness ?? 0, ...rest });
  }
  m.name = 'pbr:' + name;
  matCache[key] = m;
  return m;
}
/** 普通纯色材质（带缓存） */
export function mat(color, o = {}) {
  const key = 'c' + color + JSON.stringify(o);
  if (matCache[key]) return matCache[key];
  return (matCache[key] = new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0, ...o }));
}

// ---------- glTF 模型 ----------
const modelCache = {};
/** 解析 models manifest 里的条目，返回 .gltf/.glb 相对路径 */
export function modelPath(id) {
  const m = manifests.models;
  if (m) {
    const list = Array.isArray(m) ? m : (m.items || m.models || Object.values(m).find(Array.isArray) || []);
    const e = list.find((x) => x && (x.id === id || x.name === id));
    if (e) { const p = e.gltf || e.path || e.file; if (p) return (p.startsWith('assets/') ? p : ASSET + (p.startsWith('models/') ? p : 'models/' + p)).replace(/\\/g, '/'); }
  }
  return `${ASSET}models/${id}/${id}_1k.gltf`;
}
export function loadGLTF(path) {
  if (!modelCache[path]) modelCache[path] = new Promise((res) => gltfLoader.load(path, (g) => res(g), undefined, (err) => { console.warn('模型加载失败', path, err); res(null); }));
  return modelCache[path];
}
/**
 * placeModel(id, opts) → Promise<Object3D|null>
 *  opts: x, y(底面高度), z, rotY, scale | height | width | depth（按包围盒缩放到指定尺寸）
 *        parent, cast(默认 true), collide(true=按包围盒生成碰撞盒, 数字=向内收缩), walk(可站立)
 *        tint(颜色乘数), center(默认 true：把包围盒中心对齐到 x,z)
 *  模型不存在时返回 null（调用方应准备好退路：例如用盒子代替）。
 */
export async function placeModel(id, o = {}) {
  const path = id.includes('/') ? id : modelPath(id);
  const g = await loadGLTF(path);
  if (!g) return null;
  const obj = SkeletonUtils.clone(g.scene);
  obj.traverse((c) => { if (c.isMesh) { c.castShadow = o.cast !== false; c.receiveShadow = true; if (o.tint && c.material) { c.material = c.material.clone(); c.material.color.multiply(new THREE.Color(o.tint)); } } });
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new V3());
  let s = o.scale ?? 1;
  if (o.height) s = o.height / Math.max(size.y, 1e-4);
  else if (o.width) s = o.width / Math.max(size.x, 1e-4);
  else if (o.depth) s = o.depth / Math.max(size.z, 1e-4);
  obj.scale.multiplyScalar(s);
  const holder = new THREE.Group();
  holder.add(obj);
  box.setFromObject(obj);
  const c = box.getCenter(new V3());
  if (o.center !== false) { obj.position.x -= c.x; obj.position.z -= c.z; }
  obj.position.y -= box.min.y;
  holder.position.set(o.x || 0, o.y || 0, o.z || 0);
  holder.rotation.y = o.rotY || 0;
  (o.parent || scene).add(holder);
  if (o.collide) colliderFromObject(holder, typeof o.collide === 'number' ? o.collide : 0);
  if (o.walk) holder.traverse((c) => { if (c.isMesh) world.walkables.push(c); });
  return holder;
}

// ---------- 互动点 ----------
/**
 * addInteract({ x, y, z, r, label, action, area, when })
 *  label 可以是字符串或函数；area=[x1,x2,z1,z2] 表示在矩形区域内都能触发；
 *  when() 返回 false 时不显示。y 是该层地板高度（玩家脚高度差 <1.6 才算同层）。
 */
export function addInteract(o) {
  const it = { p: new V3(o.x, o.y, o.z), r: o.r ?? 2, label: o.label, action: o.action, area: o.area, when: o.when };
  world.interactables.push(it); return it;
}

// ---------- 模式系统 ----------
// 每个模式：{ enter(arg), update(dt,t), exit(), key(code, down) → 返回 true 表示已处理,
//            touch: [{code, label, hold}]（手机上显示的按钮）, look(dx,dy)（鼠标/手指拖动）, hideHud }
export const modes = {};
let modeName = 'loading';
export function registerMode(name, def) { modes[name] = def; }
export function getMode() { return modeName; }
export function setMode(name, arg) {
  const prev = modes[modeName];
  if (prev && prev.exit) prev.exit(name);
  modeName = name;
  const m = modes[name];
  if (m && m.enter) m.enter(arg);
  modeListeners.forEach((f) => f(name));
}
const modeListeners = [];
export function onModeChange(f) { modeListeners.push(f); }

// ---------- 镜头工具 ----------
export const camLook = new V3();
export function smoothCam(pos, look, dt, k = 6) {
  camera.position.lerp(pos, damp(k, dt)); camLook.lerp(look, damp(k, dt)); camera.lookAt(camLook);
}
export function snapCam(pos, look) { camera.position.copy(pos); camLook.copy(look); camera.lookAt(camLook); }

// ---------- 射线 ----------
export const raycaster = new THREE.Raycaster();
const DOWN = new V3(0, -1, 0);
const _o = new V3(), _gHits = [];
/** 从 (x, y+up, z) 向下找可站立表面，返回高度或 -100 */
export function groundAt(x, y, z, up = 0.75) {
  raycaster.set(_o.set(x, y + up, z), DOWN); raycaster.far = 80;
  _gHits.length = 0;   // 复用结果数组（每帧都要调，少点垃圾）
  const h = raycaster.intersectObjects(world.walkables, false, _gHits);
  const y0 = h.length ? h[0].point.y : -100;
  _gHits.length = 0;
  return y0;
}

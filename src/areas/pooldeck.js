// ============================================================
//  areas/pooldeck.js —— 2 层露天泳池甲板
//   泳池：马赛克池体 + 水线彩色马赛克带 + 石材圆角池边 + 镀铬扶梯 + 入水台阶 + 水下灯
//         池水（桌面：Water2 反射/折射 + 流动法线；手机：便宜的透明 PBR 水面）
//         池底/池壁：程序化焦散 + 按光程的水体吸收（越深越蓝绿）+ 夜里水下灯光斑
//   冲浪池（甲板冲浪）：占满 ROOMS.surf，曲面浪墙（后部卷起）+ 流动水膜/白沫 + 浪顶水雾 + 软包侧墙
//         入口平台 + 台阶 + 救生员高脚椅 + 观众；玩法：平衡条 A/D、空格花式、摔倒翻滚→游回→爬上平台
//   甲板摆设：躺椅（可以躺）、遮阳伞、灯串、绿植、救生圈、毛巾站、冰淇淋车、饮品车、NPC
// ============================================================
import {
  THREE, V3, scene, camera, renderer, world, HIGH, IS_TOUCH, freezeTree, addBox, addMesh, addCollider, addInteract, pbr, mat,
  canvasTex, textTex, FONT, placeModel, onUpdate, onNight, pLight, boxGeo, planeGeo, scaleUV, clamp, lerp, damp,
  easeInOut, rand, pick, registerMode, setMode, getMode, smoothCam, snapCam, manager, colliderFromObject, movingCollider,
} from '../core.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { player, avatar, actions, wait, tween, cam, splash } from '../player.js';
import { keys } from '../input.js';
import { check, toast, showMini, hideMini, setPrompt, $ } from '../ui.js';
import { sfx, setRush } from '../audio.js';
import { createAvatar, calibration } from '../avatar.js';
import { POOL, ROOMS, DECK } from '../layout.js';

const Y = DECK.d2;             // 甲板面 5
const TAU = Math.PI * 2;
const M = {};                  // 材质
const U = {                    // 共享 uniform
  uTime: { value: 0 }, uNight: { value: 0 }, uWater: { value: POOL.water },
  uLights: { value: [] },
};
let nightK = 0;                // 平滑后的夜晚系数
const nightFx = [];

// ---------- 小工具 ----------
const rotXZ = (v, yaw) => { const c = Math.cos(yaw), s = Math.sin(yaw); return new V3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c); };
const angLerp = (a, b, t) => { let d = b - a; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return a + d * t; };
const _o3 = new THREE.Object3D();
function instanced(geo, material, list, o = {}) {
  const im = new THREE.InstancedMesh(geo, material, list.length);
  list.forEach((t, i) => {
    _o3.position.set(t.x, t.y ?? 0, t.z); _o3.rotation.set(t.rx || 0, t.ry || 0, t.rz || 0, t.order || 'XYZ');
    const s = t.s ?? 1; _o3.scale.set(t.sx ?? s, t.sy ?? s, t.sz ?? s); _o3.updateMatrix(); im.setMatrixAt(i, _o3.matrix);
    if (t.color !== undefined) im.setColorAt(i, new THREE.Color(t.color));
  });
  im.castShadow = o.cast ?? true; im.receiveShadow = true;
  im.computeBoundingSphere();
  (o.parent || scene).add(im);
  return im;
}
/** 把若干 [geometry, matrix] 合并成一个几何体 */
function merge(parts) {
  const gs = parts.map(([g, m]) => { const c = g.index ? g.toNonIndexed() : g.clone(); if (m) c.applyMatrix4(m); for (const k of Object.keys(c.attributes)) if (!['position', 'normal', 'uv'].includes(k)) c.deleteAttribute(k); return c; });
  return mergeGeometries(gs, false);
}
const mtx = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new V3(sx, sy, sz));
function rbox(w, h, d, r = 0.02, seg = 1) { return new RoundedBoxGeometry(w, h, d, HIGH ? seg : 1, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3)); }
const nextTick = () => new Promise((r) => setTimeout(r, 0));
/** 等一个 Promise，最多等 ms 毫秒（模型下载慢时不卡住建造） */
const LATER = 'later';
const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(LATER), ms))]);

// ============================================================
//  性能：静态摆设按材质合并 + 池水反射/折射只画需要的层
// ============================================================
const WF = 6, WR = 7;          // 折射层（池里看得见的）/ 反射层（倒影里看得见的）
const KEEP = new Set();        // 会动 / 会隐藏 / 需要单独存在的物体（整棵子树不合并）
const keep = (o) => { KEEP.add(o); return o; };
function plainAttr(a, size) {
  if (!a) return null;
  if (!a.isInterleavedBufferAttribute && a.array instanceof Float32Array && !a.normalized && a.itemSize === size) return a;
  const n = a.count, out = new Float32Array(n * size);
  for (let i = 0; i < n; i++) { out[i * size] = a.getX(i); out[i * size + 1] = a.getY(i); if (size > 2) out[i * size + 2] = a.getZ(i); }
  return new THREE.BufferAttribute(out, size);
}
/** 没有贴图、不发光、不透明的普通纯色材质：返回按粗糙度/金属度分组的键（颜色改用顶点色）。
 *  粗糙度按 0.2 一档、金属度按 0 / 0.5 / 1 分档：几种差不多的纯色合成一次绘制，肉眼看不出差别 */
const qR = (r) => Math.min(0.9, Math.max(0.1, Math.round((r - 0.1) / 0.2) * 0.2 + 0.1));
const qM = (m) => Math.round(m * 2) / 2;
function flatKey(m) {
  if (!m.isMeshStandardMaterial || m.isMeshPhysicalMaterial || m.map || m.normalMap || m.roughnessMap || m.metalnessMap || m.emissiveMap || m.alphaMap || m.aoMap || m.envMap) return null;
  if (m.transparent || m.vertexColors || m.side !== THREE.FrontSide || m.polygonOffset || m.alphaTest > 0 || m.opacity < 1 || m.wireframe) return null;
  if (m.emissive.r + m.emissive.g + m.emissive.b > 0 || m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return null;
  return `flat|${qR(m.roughness).toFixed(1)}|${qM(m.metalness)}|${m.envMapIntensity}`;
}

// ---------- 阴影替身：所有静态投影物合成一个只在阴影贴图里画的网格 ----------
// 阴影那一遍只要形状，不管材质：几十个投影网格 → 1~2 次绘制。
// 替身的材质平时 visible=false（主画面、池水反射/折射都不画它），只在阴影贴图渲染期间打开。
const shadowProxyMats = [];
function hookShadowMap() {
  const sm = renderer.shadowMap;
  if (sm.__pooldeckHook) return;
  sm.__pooldeckHook = true;
  const orig = sm.render;
  sm.render = function (lights, sc, cam) {
    const will = this.enabled && (this.autoUpdate || this.needsUpdate) && lights && lights.length > 0;
    if (!will) return orig.call(this, lights, sc, cam);
    for (const m of shadowProxyMats) m.visible = true;
    try { return orig.call(this, lights, sc, cam); } finally { for (const m of shadowProxyMats) m.visible = false; }
  };
}
/** parts: [{ geo, mtx }] → 只有 position + index 的几何体 */
function positionsOnly(parts) {
  let nv = 0, ni = 0;
  for (const p of parts) { nv += p.geo.attributes.position.count; ni += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count; }
  const pos = new Float32Array(nv * 3), idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const v = new V3(); let vo = 0, io = 0;
  for (const { geo, mtx: m } of parts) {
    const pa = geo.attributes.position, n = pa.count;
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(pa, i).applyMatrix4(m); pos[(vo + i) * 3] = v.x; pos[(vo + i) * 3 + 1] = v.y; pos[(vo + i) * 3 + 2] = v.z; }
    if (geo.index) { const a = geo.index.array; for (let i = 0; i < a.length; i++) idx[io + i] = a[i] + vo; io += a.length; }
    else { for (let i = 0; i < n; i++) idx[io + i] = vo + i; io += n; }
    vo += n;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}
function buildShadowProxy(parts) {
  hookShadowMap();
  const bySide = new Map();
  for (const p of parts) { const s = p.side === THREE.FrontSide ? THREE.FrontSide : p.side; if (!bySide.has(s)) bySide.set(s, []); bySide.get(s).push(p); }
  const out = [];
  for (const [side, list] of bySide) {
    const m = new THREE.MeshBasicMaterial({ side, colorWrite: false, depthWrite: false, name: 'shadowProxy' });
    m.visible = false; shadowProxyMats.push(m);
    const mesh = new THREE.Mesh(positionsOnly(list), m);
    mesh.castShadow = true; mesh.receiveShadow = false; mesh.name = 'pooldeck-shadow-proxy';
    mesh.matrixAutoUpdate = false; mesh.updateMatrix();
    scene.add(mesh); out.push(mesh);
  }
  return out;
}

/** 把 roots 下面所有静态网格（含静止的 InstancedMesh）按材质合并成一个网格；返回合并后的网格列表。
 *  静态投影物另外合成阴影替身，合并后的网格本身不再投影。 */
const MAX_INST_TRIS = 60000;
function mergeStatic(roots) {
  const walk = new Set(world.walkables), camB = new Set(world.camBlockers);
  const groups = new Map(); const bb = new THREE.Box3();
  const P = POOL;
  const shadowParts = [];
  const _m = new THREE.Matrix4(), _c = new THREE.Color();
  const triCount = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
  const visit = (o) => {
    if (KEEP.has(o) || o.userData.noMerge || !o.visible) return;
    if (o.isMesh && !o.isSkinnedMesh && !Array.isArray(o.material) && o.geometry?.attributes.position && !o.geometry.morphAttributes?.position) {
      o.updateWorldMatrix(true, false);
      const fk = flatKey(o.material);
      let inst = null;
      if (o.isInstancedMesh) {
        // 实例颜色只有纯色材质（顶点色）能保留；太多面的实例不展开
        const ok = o.count > 0 && (!o.instanceColor || fk) && triCount(o.geometry) * o.count <= MAX_INST_TRIS;
        if (ok) {
          inst = [];
          for (let i = 0; i < o.count; i++) {
            o.getMatrixAt(i, _m);
            const w = new THREE.Matrix4().multiplyMatrices(o.matrixWorld, _m);
            let col = null;
            if (o.instanceColor) { o.getColorAt(i, _c); col = _c.clone(); }
            if (w.determinant() <= 0) { inst = null; break; }
            inst.push({ mtx: w, col });
          }
        }
      } else if (o.matrixWorld.determinant() > 0) inst = [{ mtx: o.matrixWorld.clone(), col: null }];
      if (inst && inst.length) {
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        let under = false;
        for (const t of inst) {
          bb.copy(o.geometry.boundingBox).applyMatrix4(t.mtx);
          if (bb.min.y < P.water && bb.max.x > P.x1 - 0.05 && bb.min.x < P.x2 + 0.05 && bb.max.z > P.z1 - 0.05 && bb.min.z < P.z2 + 0.05) { under = true; break; }
        }
        const isW = walk.has(o), isC = camB.has(o);
        const key = `${fk || o.material.uuid}|${o.renderOrder}|${isW}|${isC}`;
        if (!groups.has(key)) groups.set(key, { list: [], under: false, isW, isC, flat: !!fk });
        const gr = groups.get(key);
        gr.list.push({ o, inst }); gr.under ||= under;
        const mt = o.material;
        o.userData._proxy = o.castShadow && !(mt.alphaTest > 0) && !mt.alphaMap;
        if (o.userData._proxy) for (const t of inst) shadowParts.push({ geo: o.geometry, mtx: t.mtx, side: mt.side });
      }
    }
    for (const c of [...o.children]) visit(c);
  };
  roots.forEach(visit);
  const out = [];
  const swap = (arr, olds, m) => { for (let i = arr.length - 1; i >= 0; i--) if (olds.has(arr[i])) arr.splice(i, 1); arr.push(m); };
  for (const { list, under, isW, isC, flat } of groups.values()) {
    if (list.length < 2) {
      // 只有一个：不用合并（单个 InstancedMesh 本来就一次画完）
      const o = list[0].o; o.userData.under = under; if (o.userData._proxy) o.castShadow = false; out.push(o); continue;
    }
    try {
      const gs = [];
      for (const { o, inst } of list) {
        const s = o.geometry;
        const base = new THREE.BufferGeometry();
        base.setAttribute('position', plainAttr(s.attributes.position, 3));
        if (s.attributes.normal) base.setAttribute('normal', plainAttr(s.attributes.normal, 3));
        base.setAttribute('uv', s.attributes.uv ? plainAttr(s.attributes.uv, 2) : new THREE.BufferAttribute(new Float32Array(s.attributes.position.count * 2), 2));
        if (s.index) base.setIndex(Array.from(s.index.array));
        else base.setIndex(Array.from({ length: s.attributes.position.count }, (_, i) => i));
        if (!base.attributes.normal) base.computeVertexNormals();
        for (const t of inst) {
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', base.attributes.position.clone());
          g.setAttribute('normal', base.attributes.normal.clone());
          g.setAttribute('uv', base.attributes.uv.clone());
          g.setIndex(base.index.clone());
          if (flat) { // 纯色材质：颜色烤进顶点色，几种纯色合成一次绘制
            const n = g.attributes.position.count, c = _c.copy(o.material.color); if (t.col) c.multiply(t.col);
            const ca = new Float32Array(n * 3);
            for (let i = 0; i < n; i++) { ca[i * 3] = c.r; ca[i * 3 + 1] = c.g; ca[i * 3 + 2] = c.b; }
            g.setAttribute('color', new THREE.BufferAttribute(ca, 3));
          }
          g.applyMatrix4(t.mtx);
          gs.push(g);
        }
        base.dispose();
      }
      const mg = mergeGeometries(gs, false);
      if (!mg) throw new Error('merge failed');
      gs.forEach((g) => g.dispose());
      const src = list[0].o;
      const sm = src.material;
      const m = new THREE.Mesh(mg, flat ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: qR(sm.roughness), metalness: qM(sm.metalness), envMapIntensity: sm.envMapIntensity, name: 'flat' }) : sm);
      // 投影：能进阴影替身的都进了替身；剩下（镂空贴图的叶子等）自己投影
      m.castShadow = list.some(({ o }) => o.castShadow && !o.userData._proxy);
      m.receiveShadow = list.some(({ o }) => o.receiveShadow); m.renderOrder = src.renderOrder;
      m.userData.under = under; m.name = 'merged:' + (src.material.name || src.material.type);
      scene.add(m);
      for (const { o } of list) o.removeFromParent();
      // 站立 / 挡镜头的网格：注册表里换成合并后的那一个（数组原地修改，别的模块拿的是同一个数组）
      const olds = new Set(list.map(({ o }) => o));
      if (isW) swap(world.walkables, olds, m);
      if (isC) swap(world.camBlockers, olds, m);
      out.push(m);
    } catch (e) {
      console.warn('pooldeck 合并失败', e);
      list.forEach(({ o }) => { o.userData.under = under; if (o.userData._proxy) o.castShadow = false; out.push(o); });
    }
  }
  if (shadowParts.length) { try { buildShadowProxy(shadowParts); } catch (e) { console.warn('pooldeck 阴影替身失败', e); for (const p of out) p.castShadow = true; } }
  return out;
}
// ---------- 池水反射/折射：只画池面在屏幕上占的那一块 ----------
// Water2 的反射、折射两遍默认按整个屏幕的视锥渲染：池子只占画面下面一小条时，也要把整条船再画两遍。
// 这里在池水渲染前，把主镜头的投影临时换成“只框住池面”的投影（竖直方向按池面上下边裁，水平方向左右对称地裁——
// 反射那一遍左右是镜像的，只有对称裁剪才对得上），两遍渲染的视锥就只剩池面看得到的部分；
// 同样大小的贴图全用在池面上，倒影反而更清楚。纹理矩阵和两台虚拟相机用的是同一个投影，前后一致，没有隔帧切换。
const WATER_DISTORT = 0.05;              // Water2 着色器里扰动的系数（屏幕 uv 单位）
const waterPass = { crop: true, refl: 0, refr: 0, rect: null };   // 调试：poolTest.waterPass
const _pv = [new V3(), new V3(), new V3(), new V3()], _pc = Array.from({ length: 8 }, () => new V3());
const _rect = [1, -1, 1], _savedProj = new THREE.Matrix4(), _cropM = new THREE.Matrix4();
/** 池面四角 → 屏幕 NDC 范围（_rect = [x 半宽, y 下, y 上]）；返回 true 表示值得裁剪 */
function poolScreenRect(cam) {
  const { x1, x2, z1, z2, water } = POOL;
  _pv[0].set(x1, water, z1); _pv[1].set(x2, water, z1); _pv[2].set(x2, water, z2); _pv[3].set(x1, water, z2);
  for (let i = 0; i < 4; i++) _pv[i].applyMatrix4(cam.matrixWorldInverse);
  // 先按近裁剪面把四边形裁一下（镜头前面的部分才投影）
  const zn = -cam.near * 2;
  let n = 0;
  for (let i = 0; i < 4; i++) {
    const a = _pv[i], b = _pv[(i + 1) & 3], ain = a.z <= zn, bin = b.z <= zn;
    if (ain) _pc[n++].copy(a);
    if (ain !== bin) _pc[n++].lerpVectors(a, b, (zn - a.z) / (b.z - a.z));
  }
  if (n < 3) return false;
  let xm = 0, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const p = _pc[i].applyMatrix4(cam.projectionMatrix);   // 含透视除法
    xm = Math.max(xm, Math.abs(p.x)); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
  }
  // 留边：水面扰动最多把采样点挪开约 0.05 个屏幕 uv（= 0.1 NDC）
  const mg = 0.14;
  xm = Math.min(1, xm + mg); y0 = Math.max(-1, y0 - mg); y1 = Math.min(1, y1 + mg);
  if (!(y1 - y0 > 0.05) || !(xm > 0.05)) return false;
  _rect[0] = xm; _rect[1] = y0; _rect[2] = y1;
  return xm * (y1 - y0) * 0.5 < 0.9;   // 池面几乎占满屏幕时就不裁了
}

/** Water2 的反射/折射各要把整个场景再画一遍：这里让它们只画对应图层，并且只画池面那一块屏幕 */
function hookWaterPasses(water) {
  hookShadowMap();
  const orig = water.onBeforeRender;
  const uD = water.material.uniforms.uDistort ? water.material.uniforms.uDistort.value : null;
  if (!uD) waterPass.crop = false;     // 着色器没打上补丁：不裁剪（否则扰动幅度会变）
  let ready = false, wrap = null, rr = null, avInPool = false;
  const avMeshes = [];

  water.onBeforeRender = function (r, s, c) {
    if (!ready) {
      ready = true;
      const mine = water.parent;   // 本区域的组（main.js 建完后把本区域收进一个组）
      s.traverse((o) => { if (o.isLight && !o.userData.proxy) { o.layers.enable(WF); o.layers.enable(WR); } });
      // 船体 / 上层结构里的大块头也进倒影（只开一个图层位，不改别的）
      // 只挑：够大（看得出倒影）、顶部高出甲板（甲板下面的 1 层室内永远照不进池水）、面数不太多（外墙、屋顶、滑梯塔身这种大轮廓；
      // 合并后的成堆室内摆件面数很高，倒影反射率只有 0.05，画了也看不出来，只会白白多一倍面数）
      const cxz = new V3((POOL.x1 + POOL.x2) / 2, POOL.water, (POOL.z1 + POOL.z2) / 2), sp = new THREE.Sphere(), bb = new THREE.Box3();
      s.traverse((o) => {
        if (!o.isMesh || o.isSkinnedMesh || o.isPoints) return;
        for (let p = o; p; p = p.parent) if (p === mine) return;
        const g = o.geometry; if (!g || !g.attributes.position) return;
        if (!g.boundingSphere) g.computeBoundingSphere();
        if (!g.boundingBox) g.computeBoundingBox();
        sp.copy(g.boundingSphere).applyMatrix4(o.matrixWorld);
        bb.copy(g.boundingBox).applyMatrix4(o.matrixWorld);
        const tris = (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1);
        // 底部要高过 1 层地面（1 层室内的大件、包围盒异常的实例网格不进倒影）
        if (!(sp.radius > 12 && sp.radius < 500 && bb.max.y > Y + 0.5 && bb.min.y > -1 && tris < 13000 && sp.center.distanceTo(cxz) - sp.radius < 40)) return;
        // 餐厅室内（整个包在餐厅房间里的合并网格：桌椅、吊灯、吧台……）：倒影是从池面以下往上看，只看得到面朝泳池的
        // 玻璃前墙和屋檐，室内隔着玻璃再反射一次完全看不出来（实测去掉后画面差异小于帧间噪声）。只留透明件（玻璃）、
        // 贴着前墙的、屋顶
        const RR = ROOMS.restaurant;
        const inRest = bb.min.y > Y - 0.1 && bb.max.y < DECK.d3 - 0.2 && bb.min.z > RR.z1 - 0.7 && bb.max.z < RR.z2 + 0.7 && bb.min.x > RR.x1 - 0.7 && bb.max.x < RR.x2 + 0.7;
        if (inRest) {
          const ms = Array.isArray(o.material) ? o.material : [o.material];
          if (!(ms.some((m) => m.transparent) || bb.min.z < RR.z1 + 0.3 || bb.min.y > DECK.d3 - 0.7)) return;
        }
        // 3 层甲板上的矮东西（球场地面、长椅、盆栽……）：从池面以下往上看被 3 层楼板边挡住，只留高的轮廓（滑梯塔、球场围网、烟囱）
        if (bb.min.y > DECK.d3 - 0.5 && bb.max.y < DECK.d3 + 2.5) return;
        o.layers.enable(WR);
      });
    }
    if (avatar && !avatar.root.userData.wf) {
      // 主角：倒影里眼睛、眉毛这种小零件看不出来，不画；折射（水下的身体）见下面
      avMeshes.length = 0; avInPool = false;
      avatar.root.traverse((o) => {
        if (!o.isMesh) return;
        avMeshes.push(o); o.layers.disable(WF);
        const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
        if (g.boundingSphere.radius * o.getWorldScale(_hv).x > 0.12) o.layers.enable(WR);
      });
      avatar.root.userData.wf = true;
    }
    // 主角在池子里（游泳、下台阶）时才进折射那一遍：站在甲板上时整个人在水面以上，折射那一遍反正被水面裁掉，白画几次
    if (avatar) {
      const p = avatar.root.position;
      const inPool = p.x > POOL.x1 - 0.6 && p.x < POOL.x2 + 0.6 && p.z > POOL.z1 - 0.6 && p.z < POOL.z2 + 0.6 && p.y < POOL.water + 0.1;   // 甲板面 5.0，最高一级台阶 4.6
      if (inPool !== avInPool) { avInPool = inPool; for (const o of avMeshes) { if (inPool) o.layers.enable(WF); else o.layers.disable(WF); } }
    }
    // 反射/折射每帧都更新。以前为了省性能隔帧更新（阴影帧不画池水），转视角时池水在“新贴图 / 旧贴图”
    // 之间来回跳，看起来就是闪。现在每帧更新，省下的性能靠裁剪视锥、分图层、小一点的贴图补回来。
    // 包一层 render：反射/折射那两遍只画对应图层（包装函数只建一次，不每帧新建闭包）。
    // 顺便把这两遍的绘制次数加回 renderer.info（嵌套渲染会把计数清零，性能面板原来看不到这两遍）
    if (!wrap) {
      rr = r.render;
      wrap = function (sc, vc) {
        const refr = vc.userData.refractor === true;
        vc.layers.mask = 1 << (refr ? WF : WR);
        const info = this.info.render, b = info.calls, bt = info.triangles;
        const res = rr.call(this, sc, vc);
        let n = info.calls;
        if (this.info.autoReset) { info.calls = b + n; info.triangles = bt + info.triangles; } else n -= b;
        if (refr) waterPass.refr = n; else waterPass.refl = n;
        return res;
      };
    }
    const crop = waterPass.crop && poolScreenRect(c);
    if (crop) {
      const xm = _rect[0], y0 = _rect[1], y1 = _rect[2];
      _savedProj.copy(c.projectionMatrix);
      _cropM.set(1 / xm, 0, 0, 0, 0, 2 / (y1 - y0), 0, -(y1 + y0) / (y1 - y0), 0, 0, 1, 0, 0, 0, 0, 1);
      c.projectionMatrix.premultiply(_cropM);
      // 贴图 uv 被放大了：扰动系数跟着放大，屏幕上的波纹幅度保持原样
      uD.set(WATER_DISTORT / xm, WATER_DISTORT * 2 / (y1 - y0));
    } else if (uD) uD.set(WATER_DISTORT, WATER_DISTORT);
    waterPass.rect = crop ? _rect : null;
    waterPass.refl = waterPass.refr = 0;
    r.render = wrap;
    try { orig.call(this, r, s, c); } finally { r.render = rr; if (crop) c.projectionMatrix.copy(_savedProj); }
  };
}
const texLoader = new THREE.TextureLoader(manager);
function loadTex(path, srgb = false, rep = true) {
  const t = texLoader.load(path); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
}

// ============================================================
//  材质
// ============================================================
function makeMaterials() {
  M.tile = pbr('pooltile', { tile: 0.62, color: 0x8fd8ea, roughness: 0.35 });
  M.tileStep = pbr('pooltile', { tile: 0.62, color: 0xb9ecf5, roughness: 0.35 });
  M.coping = pbr('marble', { tile: 1.6, color: 0xefe6d6, roughness: 0.55 });
  M.teak = pbr('teak', { tile: 1.2, color: 0xffe9d2, roughness: 0.75 });
  M.darkTeak = pbr('darkwood', { tile: 1.2, color: 0xc89a72, roughness: 0.6 });
  M.chrome = new THREE.MeshStandardMaterial({ color: 0xf2f4f6, metalness: 1, roughness: 0.08, envMapIntensity: 1.3 });
  M.steel = pbr('metal', { tile: 1, color: 0xdfe3e6, metalness: 0.9, roughness: 0.25 });
  M.white = new THREE.MeshPhysicalMaterial({ color: 0xf7f7f4, roughness: 0.35, clearcoat: HIGH ? 0.6 : 0, clearcoatRoughness: 0.25 });
  M.darkMetal = mat(0x2a2e33, { roughness: 0.4, metalness: 0.6 });
  M.rubber = mat(0x1c1d1f, { roughness: 0.85 });
  M.glass = new THREE.MeshStandardMaterial({ color: 0xcfeaf2, transparent: true, opacity: 0.22, roughness: 0.04, metalness: 0.1, depthWrite: false, side: THREE.DoubleSide });
  M.glass.forceSinglePass = true;   // 薄玻璃板：双面透明不用分两遍画
  // 软包：皮革只取法线（皮纹），颜色用干净的亮蓝 + 清漆（乙烯基软垫的光泽）
  const lea = pbr('leather', { tile: 0.9 });
  M.vinyl = new THREE.MeshPhysicalMaterial({ color: 0x1e6fd0, roughness: 0.42, normalMap: lea.normalMap || null, normalScale: new THREE.Vector2(0.5, 0.5), clearcoat: HIGH ? 0.5 : 0, clearcoatRoughness: 0.3 });
  M.vinylDark = new THREE.MeshPhysicalMaterial({ color: 0x15396b, roughness: 0.5, normalMap: lea.normalMap || null, normalScale: new THREE.Vector2(0.5, 0.5), clearcoat: HIGH ? 0.3 : 0 });
  M.bulb = new THREE.MeshStandardMaterial({ color: 0xfff2d0, emissive: 0xffc070, emissiveIntensity: 0.4, roughness: 0.3 });
  M.wire = mat(0x1d1f22, { roughness: 0.6 });
  M.uwLight = new THREE.MeshStandardMaterial({ color: 0xdaf6ff, emissive: 0x7fe6ff, emissiveIntensity: 0.15, roughness: 0.1 });
  M.linen = pbr('linen', { tile: 0.8, color: 0xffffff, roughness: 0.95 });
  nightFx.push((n) => {
    M.bulb.emissiveIntensity = n ? 5.5 : 0.35;
    M.uwLight.emissiveIntensity = n ? 6 : 0.15;
  });
}

// ============================================================
//  焦散 + 水体吸收 + 水下灯光斑（池底、池壁、台阶、水线马赛克共用）
// ============================================================
const CAUSTIC_GLSL = `
uniform float uTime, uNight, uWater; uniform vec3 uLights[10];
varying vec3 vWP; varying vec3 vWN;
float causticF(vec2 p, float t) {
  vec2 q = mod(p * 6.2831, 6.2831) - 250.0;
  vec2 i = q; float c = 1.0; float inten = 0.005;
  for (int n = 0; n < 4; n++) {
    float tt = t * (1.0 - (3.5 / float(n + 1)));
    i = q + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(q.x / (sin(i.x + tt) / inten), q.y / (cos(i.y + tt) / inten)));
  }
  c /= 4.0; c = 1.17 - pow(c, 1.4);
  return clamp(pow(abs(c), 8.0), 0.0, 2.0);
}
`;
function causticify(base, key) {
  const m = base.clone();
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: U.uTime, uNight: U.uNight, uWater: U.uWater, uLights: U.uLights });
    sh.vertexShader = 'varying vec3 vWP; varying vec3 vWN;\n' + sh.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\n vWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = CAUSTIC_GLSL + sh.fragmentShader.replace('#include <opaque_fragment>', `
      {
        float dw = uWater - vWP.y;
        float under = smoothstep(-0.02, 0.06, dw);
        if (under > 0.0) {
          vec2 cp = abs(vWN.y) > 0.5 ? vWP.xz : vec2(vWP.x + vWP.z, vWP.y * 1.3);
          float c1 = causticF(cp * 0.33, uTime * 0.55);
          float c2 = causticF(cp * 0.33 + vec2(0.37, 0.11), uTime * 0.55 + 0.6);
          vec3 caus = vec3(c1 * 0.9, (c1 + c2) * 0.5, c2) * (abs(vWN.y) > 0.5 ? 1.0 : 0.55);
          vec3 lit = outgoingLight + diffuseColor.rgb * caus * 1.15 * (1.0 - uNight * 0.92);
          float glow = 0.0;
          for (int k = 0; k < 10; k++) { vec3 d = vWP - uLights[k]; glow += exp(-dot(d, d) * 0.22); }
          lit += diffuseColor.rgb * vec3(0.25, 0.8, 1.0) * glow * uNight * 2.2;
          vec3 vd = cameraPosition - vWP;
          float path = max(dw, 0.0) * length(vd) / max(vd.y, 0.35) + max(dw, 0.0);
          path = min(path, 14.0);
          vec3 trans = exp(-path * vec3(0.42, 0.1, 0.075));
          vec3 scatter = mix(vec3(0.02, 0.2, 0.24), vec3(0.0, 0.05, 0.08), uNight);
          lit = lit * trans + scatter * (1.0 - trans.g);
          outgoingLight = mix(outgoingLight, lit, under);
        }
      }
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'caustic-' + key;
  return m;
}

// ============================================================
//  泳池池体
// ============================================================
const UW_LIGHTS = [];
function buildPoolBasin() {
  const { x1, x2, z1, z2, bottom, water } = POOL;
  const W = x2 - x1, D = z2 - z1, H = Y - bottom;
  const cx = (x1 + x2) / 2, cz = (z1 + z2) / 2;
  // 水下灯位置（长边各 4 个，短边各 1 个）
  for (const z of [-20.5, -15.5, -10, -5]) { UW_LIGHTS.push(new V3(x1 + 0.05, 4.05, z), new V3(x2 - 0.05, 4.05, z)); }
  UW_LIGHTS.push(new V3(0, 4.05, z1 + 0.05), new V3(0, 4.05, z2 - 0.05));
  U.uLights.value = UW_LIGHTS.map((p) => p.clone());

  const tileC = causticify(M.tile, 'tile');
  const stepC = causticify(M.tileStep, 'step');
  // 池底：泳道线（深色马赛克）做成一张贴图叠在池底
  const floor = addMesh(planeGeo(W, D).rotateX(-Math.PI / 2), tileC, cx, bottom, cz, { cast: false });
  world.walkables.push(floor);
  // 顶面低于池底 2cm（以前和池底共面，透过水面会闪）；四边收在 1 层吊顶外包（±7.2~7.3）里面，不和外包侧面共面
  addBox(W + 0.3, 0.1, D + 0.3, M.darkMetal, cx, bottom - 0.12, cz, { cast: false });
  const laneTex = canvasTex(64, 1024, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#0d3550'; g.fillRect(w * 0.3, h * 0.06, w * 0.4, h * 0.88);
    g.fillRect(w * 0.05, h * 0.06, w * 0.9, h * 0.018); g.fillRect(w * 0.05, h * 0.922, w * 0.9, h * 0.018);
    g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 1;
    for (let y = 0; y < h; y += 8) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    for (let x = 0; x < w; x += 8) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  });
  laneTex.wrapS = laneTex.wrapT = THREE.ClampToEdgeWrapping;
  const laneMat = causticify(new THREE.MeshStandardMaterial({ map: laneTex, transparent: true, roughness: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), 'lane');
  for (const x of [-4.2, 0, 4.2]) {
    if (Math.abs(x - -2.5) < 1.2) continue;
    addMesh(new THREE.PlaneGeometry(0.5, D - 1).rotateX(-Math.PI / 2), laneMat, x, bottom + 0.012, cz, { cast: false, receive: true });
  }
  // 池壁（面朝池内）
  const walls = [
    [W, cx, z1, 0], [W, cx, z2, Math.PI], [D, x1, cz, Math.PI / 2], [D, x2, cz, -Math.PI / 2],
  ];
  // 水线马赛克带贴图（深蓝 + 金色 + 青色小块）
  // 贴图从上到下：顶端深色阴影缝（16px = 6 厘米）+ 马赛克带（128px = 0.5 米）
  const SEAM_PX = 16;
  const bandTex = canvasTex(1024, 128 + SEAM_PX, (g, w, hh) => {
    g.fillStyle = '#0b2333'; g.fillRect(0, 0, w, SEAM_PX);
    g.translate(0, SEAM_PX);
    const h = 128;
    const cols = ['#0b3b6e', '#0e4f8a', '#14639e', '#0a2f5a', '#1d7fb5', '#0b3b6e'];
    const s = 16;
    for (let y = 0; y < h; y += s) for (let x = 0; x < w; x += s) {
      const band = y >= h * 0.25 && y < h * 0.375;
      g.fillStyle = band ? (Math.random() < 0.7 ? '#c9a24a' : '#e2c06a') : (y < h * 0.125 || y >= h * 0.875 ? '#f2f6f7' : pick(cols));
      g.fillRect(x + 1, y + 1, s - 2, s - 2);
    }
    g.globalAlpha = 0.5; g.strokeStyle = '#9aa3a8'; g.lineWidth = 1.5;
    for (let y = 0; y <= h; y += s) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    for (let x = 0; x <= w; x += s) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  });
  bandTex.repeat.set(1 / 4, 1);
  // 马赛克带 + 阴影缝（池壁最上面 0.56 米）和 ship.js 的 2 层楼板侧面（y 4.6~5.0，正好在池壁线上、面朝池内）
  // 完全共面：两块面片抢同一个深度，转视角时白色楼板侧面一块块从马赛克带里闪出来。
  // 楼板侧面不归本模块管，这里用 polygonOffset 让池壁在深度上稳稳地赢（主画面、倒影、折射三遍都生效）。
  const bandMat = causticify(new THREE.MeshStandardMaterial({ map: bandTex, roughness: 0.25, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }), 'band');
  // 池壁从下到上两段、互不重叠：瓷砖（池底→马赛克带）| 马赛克带（顶上带深色阴影缝，→甲板面）。
  // 以前马赛克带和阴影缝是贴在整面瓷砖墙前 4~6 毫米的面片，镜头远一点或透过水面（折射那一遍的斜裁剪投影）
  // 深度精度不够，几层面片互相打架，转视角时一闪一闪。
  const seamH = 0.06, bandH = 0.5, bandTop = Y - seamH, bandY0 = bandTop - bandH;
  const tileH = bandY0 - bottom;
  for (const [len, x, z, ry] of walls) {
    const g = planeGeo(len, tileH);
    const w = addMesh(g, tileC, x, bottom + tileH / 2, z, { cast: false });
    w.rotation.y = ry;
    const bg = new THREE.PlaneGeometry(len, bandH + seamH); scaleUV(bg, len, 1);
    const b = addMesh(bg, bandMat, x, bandY0 + (bandH + seamH) / 2, z, { cast: false });
    b.rotation.y = ry;
  }
  // 池壁外侧碰撞（只挡水里的人，甲板上走路不受影响）
  addCollider(x1 - 0.4, x1, bottom - 0.1, water - 0.05, z1 - 0.4, z2 + 0.4);
  addCollider(x2, x2 + 0.4, bottom - 0.1, water - 0.05, z1 - 0.4, z2 + 0.4);
  addCollider(x1 - 0.4, x2 + 0.4, bottom - 0.1, water - 0.05, z1 - 0.4, z1);
  addCollider(x1 - 0.4, x2 + 0.4, bottom - 0.1, water - 0.05, z2, z2 + 0.4);

  // 入水台阶（北端，三级，可以走下去 / 走上来）
  const sx1 = 2.6, sx2 = 6.4;
  const noseMat = causticify(mat(0x0d3550, { roughness: 0.5 }), 'nose');
  [[4.6, 0.4], [4.2, 0.8], [3.8, 1.2]].forEach(([top, d]) => {
    const st = addBox(sx2 - sx1, top - bottom, 0.4, stepC, (sx1 + sx2) / 2, bottom, z2 - d + 0.2, { walk: true, cast: false });
    st.receiveShadow = true;
    // 台阶前沿的深色防滑条
    // 前沿条比台阶立面凸出 4 毫米、比踏面高 6 毫米（以前前面和台阶立面共面，会闪）
    addBox(sx2 - sx1 + 0.008, 0.012, 0.064, noseMat, (sx1 + sx2) / 2, top - 0.006, z2 - d + 0.028, { cast: false });
  });
  // 台阶中间的镀铬扶手
  {
    const pts = [new V3(4.5, Y + 0.0, z2 + 0.55), new V3(4.5, Y + 0.85, z2 + 0.45), new V3(4.5, Y + 0.9, z2 - 0.1), new V3(4.5, 4.55, z2 - 1.0), new V3(4.5, 4.35, z2 - 1.35), new V3(4.5, 3.4, z2 - 1.4)];
    addMesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.2), 40, 0.022, 8), M.chrome, 0, 0, 0);
    addCollider(4.45, 4.55, bottom, Y + 0.95, z2 - 1.45, z2 + 0.6);   // 扶手（甲板立柱 + 沿台阶下到水里那段）：人不从扶手里穿过去
  }
  // 扶梯
  ladder(x1, -19.5, 1, 0); ladder(x2, -19.5, -1, 0); ladder(x2, -8.5, -1, 0); ladder(x1, -4.2, 1, 0);
  // 水下灯（灯面 + 不锈钢圈）
  const lg = new THREE.CircleGeometry(0.14, 20), rg = new THREE.TorusGeometry(0.15, 0.018, 6, 20);
  for (const p of UW_LIGHTS) {
    const ry = p.x <= x1 + 0.1 ? Math.PI / 2 : p.x >= x2 - 0.1 ? -Math.PI / 2 : p.z <= z1 + 0.1 ? 0 : Math.PI;
    const l = addMesh(lg, M.uwLight, p.x + Math.sin(ry) * 0.025, p.y, p.z + Math.cos(ry) * 0.025, { cast: false }); l.rotation.y = ry;
    const r = addMesh(rg, M.chrome, p.x + Math.sin(ry) * 0.02, p.y, p.z + Math.cos(ry) * 0.02, { cast: false }); r.rotation.y = ry;
  }
  // 池边：石材圆角压边（一圈，内外倒圆角）
  const sh = new THREE.Shape();
  const o = 0.5;
  sh.moveTo(x1 - o, -(z1 - o)); sh.lineTo(x2 + o, -(z1 - o)); sh.lineTo(x2 + o, -(z2 + o)); sh.lineTo(x1 - o, -(z2 + o)); sh.closePath();
  const hole = new THREE.Path();
  const i = 0.04;
  hole.moveTo(x1 + i, -(z1 + i)); hole.lineTo(x1 + i, -(z2 - i)); hole.lineTo(x2 - i, -(z2 - i)); hole.lineTo(x2 - i, -(z1 + i)); hole.closePath();
  sh.holes.push(hole);
  const cg = new THREE.ExtrudeGeometry(sh, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.04, bevelSegments: HIGH ? 4 : 2, curveSegments: 1 });
  cg.rotateX(-Math.PI / 2);
  const cop = addMesh(cg, M.coping, 0, Y + 0.02, 0, { cast: false });
  cop.receiveShadow = true; world.walkables.push(cop);
  // 池边的水深标识（地砖嵌字）
  const depthTex = canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#f4efe6'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#0d3550'; g.lineWidth = 6; g.strokeRect(6, 6, w - 12, h - 12);
    g.fillStyle = '#0d3550'; g.font = `bold 46px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('水深 1.35 米', w / 2, h * 0.38);
    g.font = `bold 26px ${FONT}`; g.fillStyle = '#b3261e'; g.fillText('禁止跳水', w / 2, h * 0.74);
  });
  const depthMat = new THREE.MeshStandardMaterial({ map: depthTex, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  for (const [x, z, ry] of [[x1 - 0.27, -16, Math.PI / 2], [x2 + 0.27, -16, -Math.PI / 2], [x1 - 0.27, -6, Math.PI / 2], [x2 + 0.27, -6, -Math.PI / 2], [-3, z1 - 0.27, 0], [-0.5, z2 + 0.27, Math.PI]]) {
    const m = addMesh(new THREE.PlaneGeometry(0.42, 0.21).rotateX(-Math.PI / 2), depthMat, x, Y + 0.081, z, { cast: false });   // 压边顶面在 Y+0.075
    m.rotation.y = ry;
  }
}
/** 镀铬扶梯：x0,z0 在池壁线上，(nx,nz) 指向池内 */
function ladder(x0, z0, nx, nz) {
  const tx = -nz, tz = nx;
  const P = (d, y, t) => new V3(x0 + nx * d + tx * t, y, z0 + nz * d + tz * t);
  for (const t of [-0.28, 0.28]) {
    const pts = [P(-0.42, Y, t), P(-0.42, Y + 0.6, t), P(-0.3, Y + 0.88, t), P(-0.05, Y + 0.9, t), P(0.12, Y + 0.6, t), P(0.15, Y + 0.1, t), P(0.15, 3.7, t)];
    addMesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.35), 32, 0.024, 8), M.chrome, 0, 0, 0);
    addMesh(new THREE.CylinderGeometry(0.045, 0.05, 0.02, 12, 1, true), M.chrome, P(-0.42, 0, t).x, Y + 0.01, P(-0.42, 0, t).z, { cast: false });
    // 甲板上的扶手立柱：人走不过去（以前直接穿过）
    { const q = P(-0.42, 0, t); addCollider(q.x - 0.05, q.x + 0.05, Y, Y + 0.95, q.z - 0.05, q.z + 0.05); }
  }
  for (const y of [4.45, 4.05, 3.7]) {
    const s = addMesh(new THREE.BoxGeometry(0.56, 0.03, 0.1), M.steel, P(0.1, 0, 0).x, y, P(0.1, 0, 0).z, { cast: false });
    s.rotation.y = Math.atan2(nx, nz);
  }
}

// ============================================================
//  池水
// ============================================================
let waterHi = null, waterLo = null, waterLoMat = null;
async function buildPoolWater() {
  const { x1, x2, z1, z2, water } = POOL;
  const W = x2 - x1, D = z2 - z1, cx = (x1 + x2) / 2, cz = (z1 + z2) / 2;
  const n0 = loadTex('assets/water/Water_1_M_Normal.jpg'), n1 = loadTex('assets/water/Water_2_M_Normal.jpg');
  // 便宜版：透明 PBR + 两层滚动法线（手机 / Water2 加载失败时）
  const nLo = loadTex('assets/water/waternormals.jpg');
  nLo.repeat.set(W / 5, D / 5);
  waterLoMat = new THREE.MeshPhysicalMaterial({
    color: 0x5fc8d8, transparent: true, opacity: 0.6, roughness: 0.04, metalness: 0, normalMap: nLo, normalScale: new THREE.Vector2(0.35, 0.35),
    envMapIntensity: 1.1, depthWrite: false, clearcoat: 0, ior: 1.33, specularIntensity: 1,
  });
  waterLo = addMesh(new THREE.PlaneGeometry(W, D).rotateX(-Math.PI / 2), waterLoMat, cx, water, cz, { cast: false, receive: false });
  waterLo.renderOrder = 2; keep(waterLo);
  if (HIGH) {
    try {
      const { Water } = await import('three/addons/objects/Water2.js');
      const geo = new THREE.PlaneGeometry(W, D);
      // 反射/折射贴图 512×320（以前 512×512）：两遍渲染只框住池面那块屏幕（见 hookWaterPasses），
      // 竖直方向通常只占半屏，320 行全用在池面上，实际清晰度比以前整屏 512 还高
      waterHi = new Water(geo, {
        color: 0xd2f6ff, scale: 5, flowDirection: new THREE.Vector2(0.6, 0.35), flowSpeed: 0.02,
        textureWidth: 512, textureHeight: 320, normalMap0: n0, normalMap1: n1, reflectivity: 0.05, clipBias: 0.003,
      });
      // 着色器打补丁：扰动系数改成 uniform（裁剪投影后按放大倍数补偿）。建造时改，首次编译前生效
      {
        const wm = waterHi.material, fs0 = wm.fragmentShader;
        const fs1 = fs0.replace('uniform float reflectivity;', 'uniform float reflectivity;\n\t\tuniform vec2 uDistort;')
          // 扰动随距离减弱：远处水面在屏幕上很扁，原版仍按近处的幅度扰动，镜头一动远处池壁/倒影就碎成闪点
          .replace('coord.z * normal.xz * 0.05', 'coord.z * normal.xz * uDistort * clamp( 5.0 / length( vToEye ), 0.35, 1.0 )');
        if (fs1 !== fs0 && fs1.includes('normal.xz * uDistort') && fs1.includes('uniform vec2 uDistort')) {
          wm.fragmentShader = fs1; wm.uniforms.uDistort = { value: new THREE.Vector2(WATER_DISTORT, WATER_DISTORT) };
        }
        // 反射/折射贴图带 mipmap：水波把采样点打散的地方自动取模糊一级，镜头一动池壁、马赛克带透过水面不再闪烁跳点
        // （首次渲染前设好，渲染目标初始化时一起建，运行中不再改）
        for (const k of ['tReflectionMap', 'tRefractionMap']) {
          const t = wm.uniforms[k].value;
          t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
        }
      }
      waterHi.rotation.x = -Math.PI / 2;
      waterHi.position.set(cx, water, cz);
      scene.add(keep(waterHi));
      hookWaterPasses(waterHi);
      waterLo.visible = false;
    } catch (e) { console.warn('Water2 加载失败，用简化水面', e); waterHi = null; }
  }
  // 从水下往上看的水面（镜头低到水面以下时用）：Water2 的反射/折射在镜头位于水面背面时不更新，
  // 贴图停在上一帧，镜头在水面上下来回穿时池水就会闪。水下改用这块朝下的半透明面。
  // 材质建造时就建好（启动预热会一起编译），运行中不新建。
  const underMat = new THREE.MeshStandardMaterial({
    color: 0x7fd6e2, emissive: 0x0e4a5a, emissiveIntensity: 0.6, transparent: true, opacity: 0.55, roughness: 0.1,
    normalMap: nLo, normalScale: new THREE.Vector2(0.3, 0.3), depthWrite: false, name: 'poolUnderside',
  });
  const waterUnder = addMesh(new THREE.PlaneGeometry(W, D).rotateX(Math.PI / 2), underMat, cx, water, cz, { cast: false, receive: false });
  waterUnder.renderOrder = 2; keep(waterUnder); waterUnder.visible = false;
  const cp = camera.position;
  onUpdate((dt) => {
    nLo.offset.x += dt * 0.012; nLo.offset.y += dt * 0.008;
    // 镜头在池子里、低于水面（游泳时贴着水面看）
    const under = cp.x > x1 - 0.02 && cp.x < x2 + 0.02 && cp.z > z1 - 0.02 && cp.z < z2 + 0.02 && cp.y > POOL.bottom - 0.2 && cp.y < water + 0.03;
    // 镜头在甲板以下（1 层）时不画池水（省掉反射/折射两次额外渲染）
    const show = !under && cp.y > 4.2 && cp.z < 45;
    // 远处（开场环绕镜头等）用便宜水面：Water2 每帧要多渲染两遍整个场景
    const far = Math.hypot(cp.x - cx, cp.z - cz) > 55 || cp.y > 30;
    if (waterHi) { waterHi.visible = show && !far; waterLo.visible = show && far; } else waterLo.visible = show;
    waterUnder.visible = under;
  });
}

// ============================================================
//  漂浮物：游泳圈、沙滩球、充气浮排（慢慢漂、上下起伏，避开滑梯落水点）
// ============================================================
const floats = [];
let swimNpc = null;
const _hv = new V3();
function buildFloats() {
  const ringTex = canvasTex(256, 64, (g, w, h) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#ffffff' : '#ff5a4e'; g.fillRect(i * w / 8, 0, w / 8, h); } });
  const ringMat = new THREE.MeshPhysicalMaterial({ map: ringTex, roughness: 0.25, clearcoat: 0.8, clearcoatRoughness: 0.15 });
  const ringMat2 = new THREE.MeshPhysicalMaterial({ map: canvasTex(256, 64, (g, w, h) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#fff3c4' : '#1fb5a8'; g.fillRect(i * w / 8, 0, w / 8, h); } }), roughness: 0.25, clearcoat: 0.8 });
  const ballTex = canvasTex(256, 128, (g, w, h) => { const c = ['#ff4d4d', '#ffffff', '#2f7de1', '#ffffff', '#ffd23f', '#ffffff']; c.forEach((col, i) => { g.fillStyle = col; g.fillRect(i * w / 6, 0, w / 6 + 1, h); }); g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, 10); g.fillRect(0, h - 10, w, 10); });
  const ballMat = new THREE.MeshPhysicalMaterial({ map: ballTex, roughness: 0.3, clearcoat: 0.7 });
  const mk = (mesh, x, z, r, sink) => { mesh.position.set(x, POOL.water, z); mesh.castShadow = true; scene.add(keep(mesh)); mesh.traverse((o) => { o.layers.enable(WF); o.layers.enable(WR); }); floats.push({ m: mesh, v: new V3(rand(-0.15, 0.15), 0, rand(-0.15, 0.15)), r, sink, ph: rand(0, 6), spin: rand(-0.2, 0.2) }); };
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.13, 12, 28).rotateX(Math.PI / 2), ringMat); mk(ring, 4.2, -17, 0.55, 0.03);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.12, 12, 28).rotateX(Math.PI / 2), ringMat2); mk(ring2, 3, -6.5, 0.5, 0.03);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.24, 20, 14), ballMat); mk(ball, -4.5, -21, 0.3, -0.16); ball.castShadow = false;
  // 充气浮排（两节，带枕头）
  const padMat = new THREE.MeshPhysicalMaterial({ color: 0xff8fb1, roughness: 0.3, clearcoat: 0.8 });
  const pad = new THREE.Group();
  const pg = rbox(0.75, 0.14, 1.7, 0.07, 3);
  // 浮排 + 枕头同一材质：合成一个网格，一次画完
  const pm = new THREE.Mesh(merge([[pg], [new THREE.CapsuleGeometry(0.09, 0.55, 6, 12).rotateZ(Math.PI / 2), mtx(0, 0.1, 0.68)]]), padMat); pm.castShadow = true; pad.add(pm);
  mk(pad, 1.5, -20.5, 1.0, 0.02);
}
function updateFloats(dt, t) {
  const sp = new V3(-2.5, 0, -13.5);
  for (const f of floats) {
    const p = f.m.position;
    // 轻微随机漂流 + 远离池边 / 滑梯落水点 / 玩家
    f.v.x += (Math.sin(t * 0.13 + f.ph) * 0.02) * dt; f.v.z += (Math.cos(t * 0.11 + f.ph * 1.3) * 0.02) * dt;
    const push = (cx, cz, R, k) => { const dx = p.x - cx, dz = p.z - cz, d = Math.hypot(dx, dz); if (d < R && d > 1e-3) { f.v.x += dx / d * k * (1 - d / R) * dt; f.v.z += dz / d * k * (1 - d / R) * dt; } };
    push(sp.x, sp.z, 3.5, 0.6);
    if (player.inWater) push(player.pos.x, player.pos.z, 1.4, 2.5);
    if (swimNpc) { const q = swimNpc.a.root.position; push(q.x, q.z, 1.5, 2.0); }   // 游泳的人不从漂浮物里穿过去
    const m = f.r + 0.25;
    if (p.x < POOL.x1 + m) f.v.x += 0.3 * dt; if (p.x > POOL.x2 - m) f.v.x -= 0.3 * dt;
    if (p.z < POOL.z1 + m) f.v.z += 0.3 * dt; if (p.z > POOL.z2 - m - 1.4) f.v.z -= 0.3 * dt;
    const sp2 = Math.hypot(f.v.x, f.v.z); if (sp2 > 0.35) f.v.multiplyScalar(0.35 / sp2);
    f.v.multiplyScalar(1 - 0.05 * dt);
    p.x += f.v.x * dt; p.z += f.v.z * dt;
    // 硬约束：漂浮物和游泳的人 / 玩家身体不重叠（速度上限低，光靠推力追不上游过来的人）
    const sep = (q) => { const dx = p.x - q.x, dz = p.z - q.z, d = Math.hypot(dx, dz), R = f.r + 0.35; if (d < R && d > 1e-3) { p.x = q.x + dx / d * R; p.z = q.z + dz / d * R; } };
    if (swimNpc) { const r = swimNpc.a.root; sep(r.position); _hv.set(r.position.x + Math.sin(r.rotation.y) * 0.75, 0, r.position.z + Math.cos(r.rotation.y) * 0.75); sep(_hv); }   // 身体横着：腰 + 头两处
    if (player.inWater) sep(player.pos);
    p.y = POOL.water + f.sink + Math.sin(t * 1.6 + f.ph) * 0.025;
    f.m.rotation.y += f.spin * dt;
    f.m.rotation.x = Math.sin(t * 1.3 + f.ph) * 0.04; f.m.rotation.z = Math.cos(t * 1.1 + f.ph) * 0.04;
  }
}

// ============================================================
//  冲浪池（甲板冲浪）几何
// ============================================================
//  u = 从浪面前沿（入口平台后沿 z=-29.4）往船尾方向的距离（米）
const SF = { x1: 1.2, x2: 10.8, xc: 6, zF: -29.4, L: 12.9, y0: 5.3, H: 3.05, flat: 1.4, plat: 5.62 };
function sH(u) {
  if (u <= SF.flat) return 0;
  const t = Math.min(1, (u - SF.flat) / (SF.L - SF.flat));
  return SF.H * (0.3 * t + 0.25 * t * t + 0.45 * Math.pow(t, 8));
}
const sY = (u) => SF.y0 + sH(u);
const sZ = (u) => SF.zF - u;
const sSlope = (u) => (sH(u + 0.05) - sH(u - 0.05)) / 0.1;
let surfMat = null, streakTex = null, surfNor = null;
const surfU = { uFlow: { value: 0 }, uStreak: { value: null } };
function buildSurf() {
  const { x1, x2, zF, L } = SF;
  const xL = 0.6, xR = 11.4, zB = -43.4;
  // ---- 浪面：水膜贴图（白沫条纹，顺着水流往上冲）----
  streakTex = canvasTex(256, 512, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 520; i++) {
      const x = Math.random() * w, y = Math.random() * h, l = 20 + Math.random() * 120, a = 0.08 + Math.random() * 0.45, lw = 0.6 + Math.random() * 2.6;
      const gr = g.createLinearGradient(0, y, 0, y + l); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.4, `rgba(255,255,255,${a})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.strokeStyle = gr; g.lineWidth = lw; g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + rand(-4, 4), y + l * 0.3, x + rand(-6, 6), y + l * 0.6, x + rand(-3, 3), y + l); g.stroke();
      // 竖向包裹（无缝）
      if (y + l > h) { g.beginPath(); g.moveTo(x, y - h); g.lineTo(x, y + l - h); g.stroke(); }
    }
  }, { linear: true });
  surfU.uStreak.value = streakTex;
  surfNor = loadTex('assets/water/Water_1_M_Normal.jpg');
  surfNor.repeat.set(0.5, 0.18);
  surfMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.08, metalness: 0, normalMap: surfNor, normalScale: new THREE.Vector2(0.45, 0.45), envMapIntensity: 1.2, clearcoat: HIGH ? 0.6 : 0, clearcoatRoughness: 0.08 });
  surfMat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uFlow: surfU.uFlow, uStreak: surfU.uStreak, uNight: U.uNight });
    sh.vertexShader = 'varying vec2 vSU;\n' + sh.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n vSU = uv;');
    sh.fragmentShader = `uniform float uFlow, uNight; uniform sampler2D uStreak; varying vec2 vSU;\n` + sh.fragmentShader
      .replace('#include <map_fragment>', `
        float f = uFlow;
        float s1 = texture2D(uStreak, vec2(vSU.x * 0.42, vSU.y * 0.085 - f * 0.085)).r;
        float s2 = texture2D(uStreak, vec2(vSU.x * 0.83 + 0.31, vSU.y * 0.14 - f * 0.15)).r;
        float s3 = texture2D(uStreak, vec2(vSU.x * 0.21 + 0.7, vSU.y * 0.05 - f * 0.06)).r;
        float tt = clamp((vSU.y - ${SF.flat.toFixed(2)}) / ${(SF.L - SF.flat).toFixed(2)}, 0.0, 1.0);
        float foam = clamp(s1 * 0.75 + s2 * 0.55 + s3 * 0.35 - 0.2, 0.0, 1.0) * 0.75;
        foam += smoothstep(1.7, 0.1, vSU.y) * (0.45 + 0.55 * s2);
        foam += smoothstep(0.72, 1.0, tt) * (0.35 + 0.65 * s1);
        float edge = min(vSU.x - ${x1.toFixed(2)}, ${x2.toFixed(2)} - vSU.x);
        foam += smoothstep(0.7, 0.0, edge) * (0.3 + 0.5 * s2);
        foam = clamp(foam, 0.0, 1.0);
        vec3 deep = vec3(0.012, 0.25, 0.42), shallow = vec3(0.06, 0.55, 0.72);
        vec3 wc = mix(deep, shallow, clamp(s3 * 0.6 + tt * 0.5, 0.0, 1.0));
        diffuseColor.rgb = mix(wc, vec3(0.93, 0.97, 1.0), foam);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(0.05, 0.55, foam);');
  };
  surfMat.customProgramCacheKey = () => 'surfsheet';
  const nx = HIGH ? 32 : 16, nu = HIGH ? 90 : 50;
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= nu; j++) {
    const u = -0.15 + (L + 0.15) * (j / nu);
    for (let i = 0; i <= nx; i++) {
      const x = x1 - 0.05 + (x2 - x1 + 0.1) * (i / nx);
      pos.push(x, sY(u), sZ(u)); uv.push(x, u);
    }
  }
  for (let j = 0; j < nu; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);   // 法线朝上
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); sg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  sg.setIndex(idx); sg.computeVertexNormals();
  const sheet = addMesh(sg, surfMat, 0, 0, 0, { cast: false });
  sheet.receiveShadow = true;
  // ---- 软包侧墙（顺着浪面轮廓，倒圆角）----
  const side = new THREE.Shape();
  side.moveTo(-0.05, Y); side.lineTo(L + 0.95, Y); side.lineTo(L + 0.95, sY(L) + 0.75);
  for (let k = 40; k >= 0; k--) { const u = L * k / 40; side.lineTo(u, sY(u) + 0.9 + 0.25 * (u / L)); }
  side.lineTo(-0.05, Y);
  const sideG = new THREE.ExtrudeGeometry(side, { depth: 0.5, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: HIGH ? 3 : 1, curveSegments: 4 });
  sideG.rotateY(Math.PI / 2);
  for (const x0 of [xL + 0.05, x2 + 0.05]) { const m = addMesh(sideG, M.vinyl, x0, 0, zF, { cast: true }); world.camBlockers.push(m); }
  // 侧墙顶上的白色包边管
  const topCurve = (x) => new THREE.CatmullRomCurve3(Array.from({ length: 30 }, (_, k) => { const u = L * k / 29; return new V3(x, sY(u) + 0.96 + 0.25 * (u / L), zF - u); }));
  for (const x of [xL + 0.3, x2 + 0.3]) addMesh(new THREE.TubeGeometry(topCurve(x), 48, 0.09, 8), M.white, 0, 0, 0);
  // ---- 后墙 + 卷浪唇（白色圆管软包）+ 排水格栅 ----
  const lipY = sY(L);
  addBox(xR - xL, lipY + 0.05 - Y, zF - L - zB, M.vinylDark, (xL + xR) / 2, Y, (zF - L + zB) / 2, { cam: true });
  const lip = addMesh(new THREE.CylinderGeometry(0.24, 0.24, x2 - x1 + 0.3, 28, 1).rotateZ(Math.PI / 2), M.white, SF.xc, lipY + 0.06, zF - L - 0.05);
  lip.castShadow = true;
  const grate = canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#2a2e33'; g.fillRect(0, 0, w, h); g.fillStyle = '#0b0c0d'; for (let x = 4; x < w; x += 12) g.fillRect(x, 0, 6, h); });
  grate.repeat.set(3, 1);
  addMesh(new THREE.PlaneGeometry(x2 - x1, 0.6).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: grate, roughness: 0.5, metalness: 0.6 }), SF.xc, lipY + 0.06, zF - L - 0.55, { cast: false });
  // 浪顶后面的观景护栏（玻璃 + 不锈钢扶手）
  addBox(xR - xL, 1.0, 0.03, M.glass, (xL + xR) / 2, lipY + 0.05, zB + 0.1, { cast: false });
  addMesh(new THREE.CylinderGeometry(0.03, 0.03, xR - xL, 10).rotateZ(Math.PI / 2), M.steel, (xL + xR) / 2, lipY + 1.08, zB + 0.1);
  // ---- 招牌：甲板冲浪（夜里亮）----
  const signTex = canvasTex(1024, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#0e3a6e'); gr.addColorStop(1, '#0a5a8c');
    g.fillStyle = gr; g.beginPath(); g.roundRect(4, 4, w - 8, h - 8, 40); g.fill();
    g.strokeStyle = '#ffffff'; g.lineWidth = 8; g.beginPath(); g.roundRect(18, 18, w - 36, h - 36, 30); g.stroke();
    // 浪花图标
    g.strokeStyle = '#7fe0ff'; g.lineWidth = 14; g.lineCap = 'round';
    g.beginPath(); g.moveTo(80, 170); g.bezierCurveTo(120, 60, 230, 50, 250, 120); g.bezierCurveTo(200, 95, 175, 140, 205, 170); g.stroke();
    g.fillStyle = '#ffffff'; g.font = `bold 128px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = '#7fe0ff'; g.shadowBlur = 18; g.fillText('甲板冲浪', w * 0.6, h * 0.52);
  });
  const signMat = new THREE.MeshStandardMaterial({ map: signTex, emissiveMap: signTex, emissive: 0xffffff, emissiveIntensity: 0.1, roughness: 0.4 });
  nightFx.push((n) => { signMat.emissiveIntensity = n ? 1.6 : 0.12; });
  const sb = addBox(5.2, 1.3, 0.16, M.white, SF.xc, lipY + 1.35, zB + 0.35);
  const sp = addMesh(new THREE.PlaneGeometry(5.0, 1.22), signMat, SF.xc, lipY + 2.0, zB + 0.435, { cast: false });
  for (const x of [SF.xc - 2.0, SF.xc + 2.0]) addMesh(new THREE.CylinderGeometry(0.05, 0.05, 1.4, 10), M.steel, x, lipY + 0.7, zB + 0.3);
  // ---- 入口平台（柚木 + 不锈钢包边）+ 台阶 ----
  const pz1 = -29.4, pz2 = -27.3;
  const plat = addBox(xR - xL, SF.plat - Y, pz2 - pz1, M.teak, (xL + xR) / 2, Y, (pz1 + pz2) / 2, { walk: true });
  [[5.41, -27.3, -26.9], [5.21, -26.9, -26.5]].forEach(([top, a, b]) => addBox(xR - xL, top - Y, b - a, M.teak, (xL + xR) / 2, Y, (a + b) / 2, { walk: true }));
  for (const [y, z] of [[SF.plat, pz2], [5.41, -26.9], [5.21, -26.5]]) addBox(xR - xL, 0.02, 0.05, M.steel, (xL + xR) / 2, y - 0.01, z - 0.02, { cast: false });
  // 出水口（平台后沿下方的格栅 + 深色缝）
  const noz = canvasTex(256, 32, (g, w, h) => { g.fillStyle = '#1b2026'; g.fillRect(0, 0, w, h); g.fillStyle = '#05080a'; for (let x = 3; x < w; x += 8) g.fillRect(x, 4, 4, h - 8); });
  noz.repeat.set(6, 1);
  const nm = addMesh(new THREE.PlaneGeometry(x2 - x1, SF.plat - SF.y0), new THREE.MeshStandardMaterial({ map: noz, roughness: 0.5, metalness: 0.5 }), SF.xc, (SF.plat + SF.y0) / 2, pz1 - 0.004, { cast: false });
  nm.rotation.y = Math.PI;
  // 平台后沿的软包防撞条
  addMesh(new THREE.CylinderGeometry(0.07, 0.07, xR - xL, 12).rotateZ(Math.PI / 2), M.vinylDark, (xL + xR) / 2, SF.plat - 0.04, pz1 - 0.02);
  // 平台护栏（中间留 2m 入口）
  for (const [a, b] of [[xL, 5.0], [7.0, xR]]) {
    addBox(b - a, 0.95, 0.025, M.glass, (a + b) / 2, SF.plat + 0.06, pz1 + 0.12, { cast: false });
    addMesh(new THREE.CylinderGeometry(0.028, 0.028, b - a, 10).rotateZ(Math.PI / 2), M.steel, (a + b) / 2, SF.plat + 1.03, pz1 + 0.12);
    for (const x of [a + 0.05, b - 0.05]) addMesh(new THREE.CylinderGeometry(0.025, 0.025, 1.0, 10), M.steel, x, SF.plat + 0.5, pz1 + 0.12);
    addCollider(a, b, SF.plat, SF.plat + 1.1, pz1, pz1 + 0.2);
  }
  // 冲浪池本体不能走进去（入口要按 E）
  addCollider(xL, xR, Y, lipY + 2.4, zB, pz1 - 0.02);
  // 入口的两根白柱 + 小牌子
  const entryTex = textTex('排队上板 · 一次一人', { w: 512, h: 96, size: 46, color: '#0e3a6e', bg: '#ffffff' });
  for (const x of [5.0, 7.0]) addMesh(new THREE.CylinderGeometry(0.05, 0.05, 1.15, 12), M.white, x, SF.plat + 0.575, pz1 + 0.12);
  const es = addMesh(new THREE.PlaneGeometry(1.6, 0.3), new THREE.MeshStandardMaterial({ map: entryTex, roughness: 0.5 }), 6, SF.plat + 1.3, pz1 + 0.13, { cast: false });
  addMesh(new THREE.BoxGeometry(2.05, 0.05, 0.05), M.steel, 6, SF.plat + 1.16, pz1 + 0.12);
  // ---- 冲浪板（玩家用 / 待用）----
  surfBoard = makeBoard(0xff6a3d, 0xffd166);
  boardHome();
  // 救生员高脚椅（右侧走道）
  lifeguardChair(12.35, -35.5, -Math.PI / 2);
  // 夜里一盏冷色灯照浪面
  surfLight = pLight(0xbfe9ff, 0, 22, SF.xc, lipY + 3.2, -33);
  nightFx.push((n) => { surfLight.intensity = n ? 26 : 0; });
  buildSpray();
}
let surfLight = null, surfBoard = null;
/** 冲浪板：圆头圆尾的扁板，倒圆角 + 清漆 */
function makeBoard(c1, c2) {
  const L = 1.08, Wd = 0.5;
  const s = new THREE.Shape();
  s.moveTo(-L / 2 + 0.12, -Wd / 2);
  s.lineTo(L / 2 - 0.2, -Wd / 2); s.quadraticCurveTo(L / 2, -Wd / 2, L / 2, 0); s.quadraticCurveTo(L / 2, Wd / 2, L / 2 - 0.2, Wd / 2);
  s.lineTo(-L / 2 + 0.12, Wd / 2); s.quadraticCurveTo(-L / 2, Wd / 2, -L / 2, 0); s.quadraticCurveTo(-L / 2, -Wd / 2, -L / 2 + 0.12, -Wd / 2);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.014, bevelSegments: 3, curveSegments: 10 });
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position, uvA = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) uvA.setXY(i, (pos.getX(i) + L / 2) / L, (pos.getZ(i) + Wd / 2) / Wd);
  const tex = canvasTex(512, 256, (x, w, h) => {
    const gr = x.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#' + new THREE.Color(c1).getHexString()); gr.addColorStop(1, '#' + new THREE.Color(c2).getHexString());
    x.fillStyle = gr; x.fillRect(0, 0, w, h);
    x.fillStyle = 'rgba(255,255,255,.85)'; x.fillRect(0, h * 0.44, w, h * 0.12);
    x.fillStyle = '#0e3a6e'; x.fillRect(0, h * 0.47, w, h * 0.06);
    x.globalAlpha = 0.25; x.fillStyle = '#000'; for (let i = 0; i < 40; i++) x.fillRect(w * 0.3 + i * 5, h * 0.1, 2, h * 0.8);
  });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  const m = new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08, transparent: true });
  const mesh = new THREE.Mesh(g, m); mesh.castShadow = true; mesh.receiveShadow = true;
  const grp = new THREE.Group(); grp.add(mesh); scene.add(keep(grp));
  grp.userData.mat = m;
  return grp;
}
function boardHome() { surfBoard.position.set(SF.xc + 0.05, SF.plat + 0.035, SF.zF + 0.75); surfBoard.rotation.set(0, 0.06, 0); surfBoard.userData.mat.opacity = 1; surfBoard.visible = true; }
function lifeguardChair(x, z, ry) {
  const g = new THREE.Group(); g.position.set(x, Y, z); g.rotation.y = ry; scene.add(g);
  const leg = new THREE.CylinderGeometry(0.035, 0.04, 1.85, 10);
  for (const [lx, lz, rx, rz] of [[-0.35, -0.3, 0.1, 0.1], [0.35, -0.3, 0.1, -0.1], [-0.35, 0.3, -0.1, 0.1], [0.35, 0.3, -0.1, -0.1]]) {
    const m = new THREE.Mesh(leg, M.white); m.position.set(lx * 1.15, 0.92, lz * 1.15); m.rotation.set(rx, 0, rz); m.castShadow = true; g.add(m);
  }
  for (const y of [0.45, 0.9, 1.35]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.035, 0.06), M.teak); r.position.set(0, y, 0.33); g.add(r); }
  const seat = new THREE.Mesh(rbox(0.62, 0.06, 0.5, 0.02), M.teak); seat.position.set(0, 1.85, -0.02); seat.castShadow = true; g.add(seat);
  const back = new THREE.Mesh(rbox(0.62, 0.5, 0.05, 0.02), M.teak); back.position.set(0, 2.12, -0.26); back.rotation.x = -0.12; g.add(back);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.1, 8), M.steel); pole.position.set(0.32, 2.4, -0.28); g.add(pole);
  const umb = new THREE.Mesh(new THREE.ConeGeometry(0.75, 0.25, 8, 1, true), new THREE.MeshStandardMaterial({ color: 0xe8432e, roughness: 0.7, side: THREE.DoubleSide })); umb.position.set(0.32, 2.98, -0.28); umb.castShadow = true; g.add(umb);
  const tag = signPlaneLocal(textTex('救生员', { w: 256, h: 96, size: 56, color: '#ffffff', bg: '#e8432e' }), 0.5, 0.19, 0, 2.1, -0.29, g); tag.rotation.y = Math.PI;
  addCollider(x - 0.55, x + 0.55, Y, Y + 2.5, z - 0.55, z + 0.55);
  lifeguardSeat = { seat: new V3(x, Y + 1.88, z).add(rotXZ(new V3(0, 0, -0.02), ry)), yaw: ry + Math.PI };
}
let lifeguardSeat = null;
function signPlaneLocal(tex, w, h, x, y, z, parent) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 })); m.position.set(x, y, z); parent.add(m); return m; }

// ---------- 浪顶 / 出水口 / 板边水雾（自定义点精灵，带透明度）----------
let spray = null;
const SP = { n: 0, pos: null, vel: null, life: null, max: null, size: null, alpha: null, head: 0 };
function buildSpray() {
  const N = HIGH ? 700 : 300;
  SP.n = N; SP.pos = new Float32Array(N * 3); SP.vel = new Float32Array(N * 3); SP.life = new Float32Array(N); SP.max = new Float32Array(N).fill(1);
  SP.size = new Float32Array(N); SP.alpha = new Float32Array(N);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(SP.pos, 3)); geo.setAttribute('aS', new THREE.BufferAttribute(SP.size, 1)); geo.setAttribute('aA', new THREE.BufferAttribute(SP.alpha, 1));
  const dot = canvasTex(64, 64, (g, w) => { const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, w); });
  const m = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: dot }, uScale: { value: 600 }, uBright: { value: 1 } },
    vertexShader: 'attribute float aS; attribute float aA; varying float vA; uniform float uScale; void main(){ vA = aA; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aS * uScale / max(-mv.z, 0.1); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform sampler2D uTex; uniform float uBright; varying float vA; void main(){ vec4 c = texture2D(uTex, gl_PointCoord); gl_FragColor = vec4(vec3(0.9, 0.96, 1.0) * uBright, c.a * vA); }',
    transparent: true, depthWrite: false,
  });
  spray = new THREE.Points(geo, m); spray.frustumCulled = false; spray.renderOrder = 3; scene.add(keep(spray));
  nightFx.push((n) => { m.uniforms.uBright.value = n ? 0.55 : 1; });
}
function emit(x, y, z, vx, vy, vz, life, size) {
  const i = SP.head; SP.head = (SP.head + 1) % SP.n;
  SP.pos[i * 3] = x; SP.pos[i * 3 + 1] = y; SP.pos[i * 3 + 2] = z;
  SP.vel[i * 3] = vx; SP.vel[i * 3 + 1] = vy; SP.vel[i * 3 + 2] = vz;
  SP.life[i] = life; SP.max[i] = life; SP.size[i] = size;
}
let sprayAcc = 0;
const SPRAY_C = new V3(SF.xc, 7, -35);
function updateSpray(dt) {
  if (!spray) return;
  const near = camera.position.distanceTo(SPRAY_C) < 60 && camera.position.y > 4.2;
  spray.visible = near;
  if (!near) return;
  spray.material.uniforms.uScale.value = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  // 浪顶水雾 + 出水口水雾
  sprayAcc += dt * (HIGH ? 150 : 50);
  const lipY = sY(SF.L), lipZ = sZ(SF.L);
  while (sprayAcc > 1) {
    sprayAcc -= 1;
    if (Math.random() < 0.72) emit(rand(SF.x1 + 0.1, SF.x2 - 0.1), lipY + 0.2, lipZ + 0.1, rand(-0.3, 0.3), rand(1.2, 3.2), rand(-2.2, -0.6), rand(0.6, 1.2), rand(0.25, 0.55));
    else emit(rand(SF.x1 + 0.1, SF.x2 - 0.1), SF.y0 + 0.08, SF.zF - 0.2, rand(-0.2, 0.2), rand(0.4, 1.2), rand(-3.5, -2.0), rand(0.4, 0.8), rand(0.18, 0.35));
  }
  for (let i = 0; i < SP.n; i++) {
    if (SP.life[i] <= 0) { SP.alpha[i] = 0; continue; }
    SP.life[i] -= dt;
    SP.vel[i * 3 + 1] -= 6.5 * dt;
    SP.pos[i * 3] += SP.vel[i * 3] * dt; SP.pos[i * 3 + 1] += SP.vel[i * 3 + 1] * dt; SP.pos[i * 3 + 2] += SP.vel[i * 3 + 2] * dt;
    const k = SP.life[i] / SP.max[i];
    SP.alpha[i] = Math.min(1, k * 2.5) * 0.55;
    SP.size[i] *= 1 + dt * 0.9;
  }
  spray.geometry.attributes.position.needsUpdate = true; spray.geometry.attributes.aA.needsUpdate = true; spray.geometry.attributes.aS.needsUpdate = true;
}

// ============================================================
//  冲浪玩法
// ============================================================
let BEST = 0; try { BEST = +localStorage.getItem('cruise-surf-best') || 0; } catch (e) { BEST = 0; }
const S = { on: false, t: 0, lean: 0, tricks: 0, trick: 0, ph: [0, 0, 0], x: 6, u: 4.4, vx: 0, yaw: 0, checked: false, quit: false, ending: false, refs: null, camX: 6 };
const _cp = new V3(), _cl = new V3();
function surfCam(dt) {
  const r = avatar.root.position;
  S.camX = lerp(S.camX, SF.xc + (r.x - SF.xc) * 0.45, damp(2.5, dt));
  // 镜头在平台后上方，高过入口玻璃护栏和小牌子，俯看浪面
  _cp.set(S.camX, Math.max(8.4, r.y + 2.4), Math.min(-25.6, r.z + 5.6));
  _cl.set(r.x, r.y + 0.6, r.z - 1.3);
  smoothCam(_cp, _cl, dt, 3.2);
}
/** 把镜头平滑交还给跟随镜头（不跳）：先算出与当前镜头位置一致的 cam 参数，再在 sec 秒内过渡 */
async function handoffCam(sec = 0.6) {
  const p = avatar.root.position;
  const tx = p.x, ty = p.y + 1.55, tz = p.z;
  const dx = camera.position.x - tx, dy = camera.position.y - ty, dz = camera.position.z - tz;
  const d = Math.max(0.5, Math.hypot(dx, dy, dz));
  cam.yaw = Math.atan2(dx, dz); cam.pitch = clamp(Math.asin(clamp(dy / d, -1, 1)), -0.2, 0.9); cam.dist = clamp(d, 3.6, 6.5); cam.cur = cam.dist;
  const want = new V3(), look = new V3();
  actions.setCam((dt) => {
    const q = avatar.root.position; const cp = Math.cos(cam.pitch);
    look.set(q.x, q.y + 1.55, q.z);
    want.set(look.x + Math.sin(cam.yaw) * cp * cam.dist, look.y + Math.sin(cam.pitch) * cam.dist, look.z + Math.cos(cam.yaw) * cp * cam.dist);
    smoothCam(want, look, dt, 7);
  });
  await wait(sec);
  actions.setCam(null);
}
const SURF_TOUCH = [
  { code: 'KeyA', label: '左', icon: '◀', hold: true },
  { code: 'KeyD', label: '右', icon: '▶', hold: true },
  { code: 'Space', label: '花式', icon: '↻', big: true },
  { code: 'Escape', label: '离开', icon: '✕' },
];
function surfHud() {
  showMini(`<div class="row"><span>坚持 <b id="pdT">0.0</b> 秒</span><span>得分 <b id="pdS">0</b></span><span>最高 <b id="pdB">${BEST}</b></span></div>
    <div class="meter"><div class="warn" style="left:0;width:12%"></div><div class="warn" style="right:0;width:12%"></div>
    <div class="zone" style="left:32%;width:36%"></div><div class="needle" id="pdN" style="left:50%"></div></div>
    <div class="hint">A / D 把白色指针拉回中间，别碰到两边红区 · 空格 花式转身 +100 · E / Esc 离开</div>`);
  S.refs = { t: $('pdT'), s: $('pdS'), n: $('pdN') };
}
registerMode('surf', {
  joystick: false,
  enter() { setPrompt('', ''); surfHud(); setRush(0.22, 950); },
  update(dt) { updateSurf(dt); avatar.update(dt, { speed: 0 }); surfCam(dt); },
  key(code, down) {
    if (!down) return;
    if (code === 'Space') surfTrick();
    if (code === 'KeyE' || code === 'Escape') { S.quit = true; endRide(false); }
  },
  touch: SURF_TOUCH,
});

async function startSurf() {
  if (S.on || getMode() !== 'walk') return;
  S.on = true; S.ending = false;
  npcSurferOff();
  Object.assign(S, { t: 0, lean: 0, tricks: 0, trick: 0, x: SF.xc, u: 0.7, vx: 0, yaw: 0, checked: false, quit: false, ph: [rand(0, 6), rand(0, 6), rand(0, 6)], camX: SF.xc });
  actions.busy(null, []);
  actions.setCam(surfCam);
  boardHome();
  // 1) 走到入口，面向浪
  const start = new V3(SF.xc, SF.plat, SF.zF + 1.0);
  await actions.walkTo(start, { yaw: Math.PI });
  // 2) 弯腰把板子推到水面上
  sfx('board');
  const b0 = surfBoard.position.clone(), b1 = new V3(SF.xc, sY(0.7) + 0.035, sZ(0.7));
  const pick1 = avatar.once('pickUp', { speed: 1.4 });
  await tween(0.55, (k) => { const e = easeInOut(k); surfBoard.position.lerpVectors(b0, b1, e); surfBoard.position.y += Math.sin(e * Math.PI) * 0.15; surfBoard.rotation.y = lerp(0.06, 0, e); });
  await pick1;
  // 3) 跳上板（转身面朝下坡），落地成冲浪姿势
  const r0 = avatar.root.position.clone();
  const j = avatar.once('jump', { speed: 1.2 });
  avatar.play('surf');
  sfx('jump');
  const y0 = avatar.root.rotation.y;
  avatar.root.rotation.order = 'YXZ';
  await tween(0.7, (k) => {
    const e = easeInOut(k);
    const u = 0.7, ty = sY(u) + 0.06;
    avatar.root.position.set(lerp(r0.x, b1.x, e), lerp(r0.y, ty, e) + Math.sin(k * Math.PI) * 0.5, lerp(r0.z, sZ(u), e));
    avatar.root.rotation.y = angLerp(y0, 0, e);
  });
  sfx('splash'); splash(new V3(SF.xc, sY(0.7) + 0.05, sZ(0.7)), 30, 2.2);
  await j;
  // 4) 被水流推上浪面（板和人一起）
  const uA = 0.7, uB = 4.2;
  await tween(1.1, (k) => {
    const e = easeInOut(k); const u = lerp(uA, uB, e);
    placeRider(SF.xc, u, 0, 0, 0, e);
  });
  S.u = uB;
  setMode('surf');
}
/** 把板和人放到浪面 (x,u) 上；lean 侧倾、spin 花式自转、hop 起跳高度 */
function placeRider(x, u, lean, spin, hop, w = 1) {
  const y = sY(u), a = Math.atan(sSlope(u));
  surfBoard.position.set(x, y + 0.035 + hop, sZ(u));
  surfBoard.rotation.set(a, S.yaw + spin, -lean * 0.18, 'YXZ');
  avatar.root.rotation.order = 'YXZ';
  avatar.root.position.set(x, y + 0.075 + hop, sZ(u));
  avatar.root.rotation.set(a * 0.55 * w, S.yaw + spin, -lean * 0.42 * w);
  player.pos.copy(avatar.root.position);
}
function surfTrick() {
  if (!S.on || S.trick > 0 || S.ending) return;
  S.trick = 0.8; S.lean += rand(-0.22, 0.22); sfx('swish');
}
function updateSurf(dt) {
  if (!S.on || S.ending) return;
  S.t += dt;
  const diff = 0.35 + S.t * 0.045;
  const [a, b, c] = S.ph;
  const nz = Math.sin(S.t * 1.7 + a) * 0.6 + Math.sin(S.t * 2.9 + b) * 0.4 + Math.sin(S.t * 0.7 + c) * 0.5;
  const inp = ((keys.KeyD || keys.ArrowRight) ? 1 : 0) - ((keys.KeyA || keys.ArrowLeft) ? 1 : 0);
  S.lean += (S.lean * 0.7 + nz * diff * 0.8 + inp * 2.4) * dt;
  let spin = 0, hop = 0;
  if (S.trick > 0) {
    S.trick -= dt;
    const k = 1 - Math.max(0, S.trick) / 0.8;
    spin = easeInOut(k) * TAU; hop = Math.sin(k * Math.PI) * 0.42;
    if (S.trick <= 0) { S.tricks++; sfx('cheer'); toast('漂亮的转身！+100', 1.2); splash(new V3(S.x, sY(S.u) + 0.05, sZ(S.u)), 26, 2.6); }
  }
  // 横向刻滑：倾斜带着板子走，加上一点自然摆动；碰到两边软墙会被弹回来
  const want = S.lean * 4.2 + Math.sin(S.t * 0.8 + a) * 2.4;
  S.vx = lerp(S.vx, want, damp(1.8, dt));
  S.x += S.vx * dt;
  const lo = SF.x1 + 0.8, hi = SF.x2 - 0.8;
  if (S.x < lo) { S.x = lo; S.vx = Math.abs(S.vx) * 0.4; S.lean += 0.12; sfx('cushion'); }
  if (S.x > hi) { S.x = hi; S.vx = -Math.abs(S.vx) * 0.4; S.lean -= 0.12; sfx('cushion'); }
  S.u = lerp(S.u, 4.3 + Math.sin(S.t * 0.55 + b) * 1.1 + Math.abs(S.vx) * 0.12, damp(2, dt));
  S.yaw = lerp(S.yaw, clamp(-S.vx * 0.07, -0.45, 0.45), damp(4, dt));
  placeRider(S.x, S.u, S.lean, spin, hop);
  // 板边甩出的水花（朝上坡方向）
  if (hop < 0.05 && Math.random() < dt * 30) {
    const side = Math.sign(S.vx || 1);
    emit(S.x + side * 0.45, sY(S.u) + 0.08, sZ(S.u) - 0.15, side * rand(0.5, 1.8), rand(0.8, 2.2), rand(-2.5, -1.0), rand(0.4, 0.8), rand(0.15, 0.3));
    if (Math.random() < 0.4) splash(new V3(S.x + side * 0.4, sY(S.u) + 0.06, sZ(S.u) - 0.1), 2, 1.4);
  }
  if (!S.checked && S.t >= 10) { S.checked = true; check('surf'); toast('坚持 10 秒！冲浪打卡成功', 1.8); }
  const score = Math.floor(S.t * 10) + S.tricks * 100;
  if (S.refs) { S.refs.t.textContent = S.t.toFixed(1); S.refs.s.textContent = score; S.refs.n.style.left = `${clamp((S.lean + 1) / 2, 0, 1) * 100}%`; }
  if (Math.abs(S.lean) > 1) endRide(true);
}
/** 结束一轮：wipe=true 摔倒（翻滚→被冲上去→游回前沿→爬上平台）；否则从容滑到前沿跳上平台 */
async function endRide(wipe) {
  if (!S.on || S.ending) return;
  S.ending = true;
  const score = Math.floor(S.t * 10) + S.tricks * 100;
  if (score > BEST) { BEST = score; try { localStorage.setItem('cruise-surf-best', String(BEST)); } catch (e) { /* ignore */ } }
  if (S.t >= 10 && !S.checked) { S.checked = true; check('surf'); }
  hideMini();
  actions.busy(null, []);
  actions.setCam(surfCam);
  const x0 = S.x, u0 = S.u;
  if (wipe) {
    sfx('bigsplash');
    splash(new V3(x0, sY(u0) + 0.4, sZ(u0)), 80, 4.5);
    for (let i = 0; i < 60; i++) emit(x0 + rand(-0.6, 0.6), sY(u0) + 0.2, sZ(u0), rand(-1.5, 1.5), rand(1, 4), rand(-3, -0.5), rand(0.5, 1.1), rand(0.25, 0.5));
    toast(`摔进水里啦！坚持 ${S.t.toFixed(1)} 秒，得分 ${score}${S.t < 10 ? '（坚持 10 秒才算打卡）' : ''}`, 3.2);
    avatar.play('fall', { fade: 0.15 });
    // 翻滚着被水冲上坡；板子飞向浪顶翻过去
    const u1 = Math.min(u0 + 3.0, SF.L - 2.2), bx = x0 + rand(-1, 1);
    const yaw0 = S.yaw;
    await tween(1.15, (k) => {
      const e = 1 - Math.pow(1 - k, 2);
      const u = lerp(u0, u1, e);
      avatar.root.position.set(x0 + Math.sin(k * 5) * 0.15, sY(u) + 0.3 + Math.sin(k * Math.PI) * 0.45, sZ(u));
      avatar.root.rotation.set(-k * TAU * 1.1, yaw0 + k * 0.8, Math.sin(k * 9) * 0.3);
      const ub = lerp(u0, SF.L + 0.6, Math.min(1, k * 1.15));
      surfBoard.position.set(lerp(x0, bx, k), sY(Math.min(ub, SF.L)) + 0.2 + Math.sin(k * Math.PI) * 1.4 + Math.max(0, ub - SF.L) * 0.6, sZ(ub));
      surfBoard.rotation.set(k * 9, k * 3, k * 5);
      surfBoard.userData.mat.opacity = 1 - smooth01((k - 0.7) / 0.3);
      if (Math.random() < 0.5) splash(avatar.root.position.clone(), 3, 2);
    });
    surfBoard.visible = false;
    // 浮起来，游回前沿（逆着水流）
    setRush(0.16, 700);
    const cs = calibration()?.swim;
    const off = cs ? 0.13 - cs.pelvis.y : -0.05;
    avatar.play('swim', { fade: 0.3 });
    const xs = clamp(x0, 5.4, 6.6);
    const fromP = avatar.root.position.clone(), fromR = avatar.root.rotation.clone();
    const uEnd = 0.75;
    await tween(2.1, (k) => {
      const e = easeInOut(k), u = lerp(u1, uEnd, e);
      avatar.root.position.set(lerp(fromP.x, xs, e), lerp(fromP.y, sY(u) + off, Math.min(1, k * 3)), sZ(u));
      avatar.root.rotation.set(fromR.x * (1 - Math.min(1, k * 2.5)), angLerp(fromR.y, 0, Math.min(1, k * 2)), fromR.z * (1 - Math.min(1, k * 2.5)));
      if (Math.random() < 0.3) splash(avatar.root.position.clone().add(new V3(0, 0.1 - off, 0)), 2, 1.2);
    });
    avatar.root.rotation.set(0, 0, 0);
    // 爬上入口平台
    await climbToPlatform(xs, uEnd, true);
  } else {
    toast(`下板了 · 坚持 ${S.t.toFixed(1)} 秒，得分 ${score}`, 2.6);
    // 刻滑回到前沿，带着板跳上平台
    const yaw0 = S.yaw, xs = clamp(x0, 4.8, 7.2);
    await tween(1.0, (k) => {
      const e = easeInOut(k);
      S.yaw = lerp(yaw0, 0, e);
      placeRider(lerp(x0, xs, e), lerp(u0, 0.8, e), S.lean * (1 - e), 0, 0, 1 - e * 0.6);
    });
    await climbToPlatform(xs, 0.8, false);
  }
  S.on = false; S.ending = false;
  avatar.root.rotation.set(0, avatar.root.rotation.y, 0); avatar.root.rotation.order = 'XYZ';
  setRush(0, 300);
  avatar.play('idle');
  await handoffCam(0.7);
  player.pos.copy(avatar.root.position); player.yaw = avatar.root.rotation.y; player.vel.set(0, 0, 0);
  setMode('walk');
  setTimeout(() => { if (!S.on) npcSurferOn(); }, 6000);
}
const smooth01 = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
/** 从浪面前沿 (x, u) 上到平台：swimming=true 时用攀爬动作，否则轻跳 */
async function climbToPlatform(x, u, swimming) {
  const from = avatar.root.position.clone();
  const to = new V3(x, SF.plat, SF.zF + 0.75);
  const yawF = avatar.root.rotation.y;
  if (swimming) {
    // 面朝平台（+z）攀上去
    const c = avatar.once('climb', { speed: 1.25 });
    avatar.play('idle');
    sfx('splash');
    await tween(1.0, (k) => {
      const e = easeInOut(k);
      avatar.root.position.set(lerp(from.x, to.x, e), lerp(from.y, to.y, Math.min(1, e * 1.4)) + Math.sin(e * Math.PI) * 0.18, lerp(from.z, to.z, e));
      avatar.root.rotation.set(0, angLerp(yawF, 0, e), 0);
    });
    await c;
    // 板子由工作人员放回原处（淡入）
    setTimeout(() => { boardHome(); surfBoard.userData.mat.opacity = 0; tween(0.8, (k) => { surfBoard.userData.mat.opacity = k; }); }, 900);
  } else {
    const j = avatar.once('jump', { speed: 1.2 });
    avatar.play('idle');
    sfx('jump');
    const b0 = surfBoard.position.clone(), bR = surfBoard.rotation.clone();
    const bHome = new V3(SF.xc + 0.05, SF.plat + 0.035, SF.zF + 0.75);
    const xs = to.x + (to.x < SF.xc ? 0.9 : -0.9);
    to.x = xs;
    await tween(0.75, (k) => {
      const e = easeInOut(k);
      avatar.root.position.set(lerp(from.x, to.x, e), lerp(from.y, to.y, e) + Math.sin(k * Math.PI) * 0.45, lerp(from.z, to.z, e));
      avatar.root.rotation.set(0, angLerp(yawF, 0, e), 0);
      surfBoard.position.set(lerp(b0.x, bHome.x, e), lerp(b0.y, bHome.y, e) + Math.sin(k * Math.PI) * 0.6, lerp(b0.z, bHome.z, e));
      surfBoard.rotation.set(bR.x * (1 - e), lerp(bR.y, 0.06, e), bR.z * (1 - e) + Math.sin(k * Math.PI) * 0.5);
    });
    sfx('board');
    await j;
  }
}

// ============================================================
//  甲板摆设
// ============================================================
const loungers = [];   // { pos(床面中心), yaw(躺椅头朝向), used }
function cushionTex() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1d3f6e'; for (let x = 0; x < w; x += 64) g.fillRect(x + 6, 0, 22, h);
    g.fillStyle = '#c9a24a'; for (let x = 0; x < w; x += 64) g.fillRect(x + 34, 0, 4, h);
    g.globalAlpha = 0.06; g.fillStyle = '#000'; for (let y = 0; y < h; y += 3) g.fillRect(0, y, w, 1);
  });
}
function buildLoungers() {
  // 位置：[x, z, yaw(头朝向)]
  const L = [];
  // 东侧：头朝船舷（+x），脚朝泳池
  for (let i = 0, z = -23.4; z < -3.2; i++, z += 1.22) { if (i % 3 === 2) continue; L.push([10.7, z, Math.PI / 2]); }
  // 西侧：避开滑梯下方（z -16..-6）
  for (let i = 0, z = -23.4; z < -2.6; i++, z += 1.22) { if (i % 3 === 2) continue; if (z > -16.8 && z < -5.6) continue; L.push([-10.7, z, -Math.PI / 2]); }
  // 船尾侧日光平台（冲浪池左边），头朝船尾
  for (let x = -7.6; x <= -2.6; x += 1.25) L.push([x, -36.2, Math.PI]);
  // 北端靠餐厅：头朝餐厅
  for (const x of [-12.4, -11.15, -7.2, -5.95]) L.push([x, 7.7, 0]);

  const frameParts = [], cushParts = [], wheelParts = [];
  const back = 0.24; // 靠背抬起角度
  const bedL = 1.32, backL = 0.66;
  // 局部坐标：长度沿 z，头在 +z，原点在地面中心
  // 框架细杆用普通盒子（倒角小于 1 厘米，看不出来）；板条被坐垫盖住，只留两头露出来的几根
  for (const sx of [-0.33, 0.33]) {
    frameParts.push([new THREE.BoxGeometry(0.05, 0.08, 1.96), mtx(sx, 0.27, 0)]);
    for (const lz of [-0.88, 0.62]) frameParts.push([new THREE.BoxGeometry(0.055, 0.27, 0.055), mtx(sx, 0.135, lz)]);
    wheelParts.push([new THREE.CylinderGeometry(0.075, 0.075, 0.04, 12).rotateZ(Math.PI / 2), mtx(sx + Math.sign(sx) * 0.03, 0.075, 0.9)]);
  }
  for (let k = 0; k < 12; k += 3) frameParts.push([new THREE.BoxGeometry(0.62, 0.02, 0.07), mtx(0, 0.3, -0.95 + k * 0.105)]);
  frameParts.push([new THREE.BoxGeometry(0.66, 0.05, 0.05), mtx(0, 0.27, -0.97)]);
  // 靠背框
  const hz = -0.98 + bedL; // 铰点 z
  const bc = new V3(0, 0.31 + Math.sin(back) * backL / 2, hz + Math.cos(back) * backL / 2);
  frameParts.push([new THREE.BoxGeometry(0.62, 0.025, backL), mtx(bc.x, bc.y, bc.z, -back)]);
  frameParts.push([new THREE.BoxGeometry(0.04, 0.04, 0.42), mtx(0, 0.24, hz + 0.32, 0.5)]);
  // 坐垫（平段 + 靠背段）
  cushParts.push([rbox(0.64, 0.075, bedL, 0.035, 2), mtx(0, 0.348, -0.98 + bedL / 2)]);
  cushParts.push([rbox(0.64, 0.075, backL, 0.035, 2), mtx(0, bc.y + 0.045, bc.z - 0.02, -back)]);
  const frameG = merge(frameParts), cushG = merge(cushParts), wheelG = merge(wheelParts);
  const cm = new THREE.MeshStandardMaterial({ map: cushionTex(), roughness: 0.9 });
  cm.map.repeat.set(1.3, 1.3);
  const T = L.map(([x, z, ry]) => ({ x, y: Y, z, ry }));
  instanced(frameG, M.teak, T); instanced(cushG, cm, T); instanced(wheelG, M.rubber, T, { cast: false });
  // 毛巾：一部分躺椅的靠背上搭一条（颜色随机）
  const towelG = merge([[rbox(0.5, 0.012, 0.9, 0.005), mtx(0, bc.y + 0.09, bc.z - 0.12, -back)], [rbox(0.5, 0.012, 0.12, 0.005), mtx(0, bc.y + 0.02 + Math.sin(back) * 0.4, bc.z + 0.36, -back - 1.2)]]);
  const towelMat = M.linen.clone(); towelMat.name = 'towel';
  const tl = T.filter((_, i) => i % 2 === 0).map((t, i) => ({ ...t, color: [0x2bb3c0, 0xffffff, 0xf2a03d, 0x1d3f6e, 0xe86a5a][i % 5] }));
  instanced(towelG, towelMat, tl, { cast: false });
  // 碰撞 + 记录
  for (const [x, z, ry] of L) {
    const hx = Math.abs(Math.sin(ry)) * 0.98 + Math.abs(Math.cos(ry)) * 0.36, hz2 = Math.abs(Math.cos(ry)) * 0.98 + Math.abs(Math.sin(ry)) * 0.36;
    addCollider(x - hx, x + hx, Y, Y + 0.7, z - hz2, z + hz2);
    const pos = new V3(x, Y + 0.386, z).add(rotXZ(new V3(0, 0, -0.18), ry));
    loungers.push({ pos, yaw: ry, x, z, used: false });
  }
}
/** 遮阳伞：8 片伞面（深蓝 / 白）+ 伞骨 + 伞座 */
const parasolSpots = [];
function buildParasols() {
  const P = [];
  for (const l of loungers) {
    // 每两张躺椅之间（间隔的那一格）放一把伞
    const n = loungers.find((o) => o !== l && Math.abs(o.x - l.x) < 0.1 && Math.abs(o.z - (l.z + 2.44)) < 0.05 && o.yaw === l.yaw);
    if (n && !loungers.find((o) => o !== l && Math.abs(o.x - l.x) < 0.1 && Math.abs(o.z - (l.z + 1.22)) < 0.05)) P.push([l.x + Math.sin(l.yaw) * 0.55, l.z + 1.22, 0]);
  }
  P.push([-5.1, -38.0, 0], [-2.6, -38.0, 0], [-9.6, 8.6, 0], [-4.6, 8.6, 0]);
  const tex = canvasTex(512, 64, (g, w, h) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#f6f3ec' : '#1d3f6e'; g.fillRect(i * w / 8, 0, w / 8 + 1, h); } g.fillStyle = '#c9a24a'; g.fillRect(0, h - 6, w, 6); });
  const canopyMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, side: THREE.DoubleSide });
  // 伞面 + 垂边一个几何体；伞杆 + 伞骨一个几何体（各一次绘制）
  const cloth = merge([[new THREE.ConeGeometry(1.45, 0.42, 8, 1, true), mtx(0, 2.47, 0)], [new THREE.CylinderGeometry(1.45, 1.45, 0.14, 8, 1, true), mtx(0, 2.19, 0)]]);
  const pole = merge([[new THREE.CylinderGeometry(0.025, 0.025, 2.5, 8, 1, true), mtx(0, 1.25, 0)], [new THREE.SphereGeometry(0.04, 8, 6), mtx(0, 2.73, 0)], [new THREE.CylinderGeometry(0.04, 0.04, 0.12, 8), mtx(0, 1.55, 0)],
    ...Array.from({ length: 8 }, (_, k) => { const a = (k + 0.5) / 8 * TAU; return [new THREE.CylinderGeometry(0.008, 0.008, 0.85, 4, 1, true), mtx(Math.sin(a) * 0.38, 2.1, Math.cos(a) * 0.38, Math.cos(a) * 0.95, 0, -Math.sin(a) * 0.95, 1, 1, 1)]; })]);
  const base = new THREE.CylinderGeometry(0.28, 0.32, 0.1, 16);
  const T = P.map(([x, z]) => ({ x, y: Y, z }));
  instanced(pole, M.steel, T);
  instanced(base, M.darkMetal, T.map((t) => ({ ...t, y: Y + 0.05 })), { cast: false });
  instanced(cloth, canopyMat, T);
  for (const [x, z] of P) { addCollider(x - 0.12, x + 0.12, Y, Y + 2.4, z - 0.12, z + 0.12); parasolSpots.push([x, z]); }
}
/** 灯串：立杆 + 下垂的电线 + 暖色灯泡（夜里亮） */
function buildStringLights() {
  const H = 3.6;
  const poles = { };
  const xs = 8.25;
  const zs = [-24.95, -18.5, -12, -5.5, -1.05];
  const pts = [];
  for (const sx of [-1, 1]) for (const z of zs) {
    if (sx < 0 && z > -17 && z < -4) continue; // 滑梯下方不立杆
    poles[`${sx},${z}`] = new V3(sx * xs, Y + H, z);
  }
  const segs = [];
  const P = (sx, z) => poles[`${sx},${z}`];
  // 两侧纵向
  for (const sx of [-1, 1]) { let prev = null; for (const z of zs) { const p = P(sx, z); if (p && prev) segs.push([prev, p]); if (p) prev = p; else prev = null; } }
  // 横向（只在两端，避开滑梯）
  segs.push([P(-1, -24.95), P(1, -24.95)], [P(-1, -1.05), P(1, -1.05)], [P(-1, -18.5), P(1, -24.95)]);
  const wireCurves = [];
  for (const [a, b] of segs) {
    const L = a.distanceTo(b), sag = Math.min(0.9, L * 0.05);
    const curve = new THREE.QuadraticBezierCurve3(a, a.clone().lerp(b, 0.5).add(new V3(0, -sag * 2, 0)), b);
    wireCurves.push(curve);
    const n = Math.floor(L / 0.55);
    for (let i = 1; i < n; i++) pts.push(curve.getPoint(i / n));
  }
  const wireG = mergeGeometries(wireCurves.map((c) => new THREE.TubeGeometry(c, 24, 0.008, 4)), false);
  addMesh(wireG, M.wire, 0, 0, 0, { cast: false });
  // 灯泡（下垂一点）
  const bulbG = merge([[new THREE.SphereGeometry(0.05, 8, 5), mtx(0, -0.09, 0, 0, 0, 0, 1, 1.25, 1)], [new THREE.CylinderGeometry(0.018, 0.018, 0.05, 5, 1, true), mtx(0, -0.03, 0)]]);
  instanced(bulbG, M.bulb, pts.map((p) => ({ x: p.x, y: p.y, z: p.z })), { cast: false });
  // 立杆（黑色细杆 + 顶帽）
  const poleG = merge([[new THREE.CylinderGeometry(0.04, 0.05, H, 8, 1, true), mtx(0, H / 2, 0)], [new THREE.SphereGeometry(0.06, 8, 6), mtx(0, H, 0)], [new THREE.CylinderGeometry(0.16, 0.18, 0.06, 12), mtx(0, 0.03, 0)]]);
  const pl = Object.values(poles).map((p) => ({ x: p.x, y: Y, z: p.z }));
  instanced(poleG, M.darkMetal, pl);
  for (const p of pl) addCollider(p.x - 0.1, p.x + 0.1, Y, Y + H, p.z - 0.1, p.z + 0.1);
}
/** 毛巾站：柚木柜 + 卷好的毛巾 + 牌子 */
function buildTowelStation(x, z, ry) {
  const g = new THREE.Group(); g.position.set(x, Y, z); g.rotation.y = ry; scene.add(g);
  const add = (geo, m, px, py, pz, cast = true) => { const o = new THREE.Mesh(geo, m); o.position.set(px, py, pz); o.castShadow = cast; o.receiveShadow = true; g.add(o); return o; };
  const W = 1.7, Hh = 1.15, D = 0.55;
  add(rbox(0.05, Hh, D, 0.01), M.teak, -W / 2, Hh / 2, 0); add(rbox(0.05, Hh, D, 0.01), M.teak, W / 2, Hh / 2, 0);
  add(rbox(W + 0.05, 0.05, D, 0.01), M.teak, 0, Hh, 0); add(new THREE.BoxGeometry(W, Hh, 0.02), M.darkTeak, 0, Hh / 2, -D / 2 + 0.01);
  for (const y of [0.06, 0.42, 0.78]) add(new THREE.BoxGeometry(W, 0.03, D), M.teak, 0, y, 0);
  const rolls = [];
  [0.06, 0.42, 0.78].forEach((y) => { for (let r = 0; r < 2; r++) for (let i = 0; i < 9; i++) rolls.push({ x: -W / 2 + 0.12 + i * 0.18, y: y + 0.1 + r * 0.15, z: 0.02, rx: Math.PI / 2, color: r === 0 && i % 3 === 1 ? 0xffffff : 0x2bb3c0 }); });
  const towelTex = canvasTex(64, 128, (c, w, h) => { c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(0,0,0,.08)'; for (let y = 0; y < h; y += 4) c.fillRect(0, y, w, 2); c.fillStyle = '#ffffff'; c.fillRect(0, h * 0.42, w, h * 0.16); });
  instanced(new THREE.CylinderGeometry(0.075, 0.075, 0.42, 10), new THREE.MeshStandardMaterial({ map: towelTex, roughness: 0.95 }), rolls, { cast: false, parent: g });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.3), new THREE.MeshStandardMaterial({ map: textTex('泳池毛巾 · 自取', { w: 512, h: 128, size: 60, color: '#ffffff', bg: '#1d3f6e' }), roughness: 0.5 }));
  sign.position.set(0, Hh + 0.25, -D / 2 + 0.05); g.add(sign);
  add(new THREE.BoxGeometry(0.04, 0.3, 0.04), M.steel, -0.5, Hh + 0.12, -D / 2 + 0.03); add(new THREE.BoxGeometry(0.04, 0.3, 0.04), M.steel, 0.5, Hh + 0.12, -D / 2 + 0.03);
  // 用过的毛巾回收篮
  add(new THREE.CylinderGeometry(0.26, 0.22, 0.55, 18, 1, true), new THREE.MeshStandardMaterial({ color: 0xcaa874, roughness: 0.9, side: THREE.DoubleSide }), W / 2 + 0.4, 0.275, 0.05);
  g.updateMatrixWorld(true);
  colliderFromObject(g);
}
/** 冰淇淋车：白色车身 + 彩色条纹 + 冷柜玻璃 + 小伞 + 车轮 */
let iceCart = null;
function buildIceCreamCart(x, z, ry) {
  const g = new THREE.Group(); g.position.set(x, Y, z); g.rotation.y = ry; scene.add(g);
  const add = (geo, m, px, py, pz, cast = true) => { const o = new THREE.Mesh(geo, m); o.position.set(px, py, pz); o.castShadow = cast; o.receiveShadow = true; g.add(o); return o; };
  const bodyTex = canvasTex(512, 256, (c, w, h) => {
    c.fillStyle = '#fdf8f1'; c.fillRect(0, 0, w, h);
    const cols = ['#ff9aa8', '#ffd38a', '#9fe0c8', '#9ec9ff'];
    for (let i = 0; i < 16; i++) { c.fillStyle = cols[i % 4]; c.fillRect(i * w / 16, h * 0.72, w / 32, h * 0.28); }
    c.fillStyle = '#e8566c'; c.font = `bold 70px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('冰淇淋', w / 2, h * 0.36);
    c.fillStyle = '#8a5a3c'; c.font = `30px ${FONT}`; c.fillText('现挖 · 六种口味', w / 2, h * 0.58);
  });
  const bm = new THREE.MeshPhysicalMaterial({ map: bodyTex, roughness: 0.35, clearcoat: 0.6 });
  add(rbox(1.5, 0.78, 0.72, 0.06, 3), bm, 0, 0.55, 0);
  add(rbox(1.56, 0.05, 0.78, 0.02), M.steel, 0, 0.965, 0);
  // 冷柜里的六桶冰淇淋 + 弧形玻璃罩
  const flav = [0xfff1d6, 0x7b4a32, 0xff9fb2, 0x9be3b5, 0xffe07a, 0xb9a3ff];
  const tubG = new THREE.CylinderGeometry(0.12, 0.12, 0.06, 14), tubM = mat(0xe6e9ec, { metalness: 0.7, roughness: 0.3 });
  flav.forEach((c, i) => add(tubG, tubM, -0.5 + (i % 3) * 0.45 + 0.05, 1.0, i < 3 ? -0.14 : 0.14, false));
  // 六种口味一次画完（实例颜色）
  instanced(new THREE.SphereGeometry(0.11, 12, 6, 0, TAU, 0, Math.PI / 2), mat(0xffffff, { roughness: 0.8 }), flav.map((c, i) => ({ x: -0.5 + (i % 3) * 0.45 + 0.05, y: 1.02, z: i < 3 ? -0.14 : 0.14, color: c })), { cast: false, parent: g });
  const dome = add(new THREE.CylinderGeometry(0.36, 0.36, 1.45, 24, 1, true, -Math.PI / 2, Math.PI), M.glass, 0, 1.0, 0, false); dome.rotation.z = Math.PI / 2;
  // 车轮 + 把手
  for (const sx of [-0.6, 0.6]) { const w = add(new THREE.TorusGeometry(0.16, 0.045, 10, 24), M.rubber, sx, 0.17, 0.38); w.rotation.y = 0; add(new THREE.CylinderGeometry(0.03, 0.03, 0.1, 8).rotateX(Math.PI / 2), M.steel, sx, 0.17, 0.4); }
  add(new THREE.TorusGeometry(0.25, 0.02, 8, 20, Math.PI), M.steel, 0.95, 0.95, 0).rotation.set(0, Math.PI / 2, -Math.PI / 2);
  // 小伞
  add(new THREE.CylinderGeometry(0.02, 0.02, 1.4, 8), M.steel, -0.55, 1.6, -0.25);
  const ut = canvasTex(512, 64, (c, w, h) => { for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#fff' : '#ff8fa3'; c.fillRect(i * w / 8, 0, w / 8 + 1, h); } });
  add(new THREE.ConeGeometry(1.0, 0.36, 8, 1, true), new THREE.MeshStandardMaterial({ map: ut, roughness: 0.8, side: THREE.DoubleSide }), -0.55, 2.38, -0.25);
  g.updateMatrixWorld(true); colliderFromObject(g, 0.15);
  iceCart = { g, front: new V3(x, Y, z).add(rotXZ(new V3(0, 0, 1.05), ry)), yaw: ry + Math.PI, back: new V3(x, Y, z).add(rotXZ(new V3(0, 0, -0.85), ry)) };
}
/** 饮品车：柚木小吧台车 + 椰子 + 果汁壶 + 杯子 */
let drinkCart = null;
function buildDrinkCart(x, z, ry) {
  const g = new THREE.Group(); g.position.set(x, Y, z); g.rotation.y = ry; scene.add(g);
  const add = (geo, m, px, py, pz, cast = true) => { const o = new THREE.Mesh(geo, m); o.position.set(px, py, pz); o.castShadow = cast; o.receiveShadow = true; g.add(o); return o; };
  add(rbox(1.3, 0.05, 0.62, 0.02), M.teak, 0, 0.92, 0); add(rbox(1.3, 0.04, 0.62, 0.02), M.teak, 0, 0.35, 0);
  for (const sx of [-0.6, 0.6]) for (const sz of [-0.26, 0.26]) add(new THREE.CylinderGeometry(0.02, 0.02, 0.92, 8), M.steel, sx, 0.46, sz);
  for (const sx of [-0.6, 0.6]) add(new THREE.CylinderGeometry(0.1, 0.1, 0.04, 16).rotateZ(Math.PI / 2), M.rubber, sx, 0.1, 0.26);
  add(new THREE.TorusGeometry(0.18, 0.015, 8, 16, Math.PI), M.steel, -0.75, 0.95, 0).rotation.set(Math.PI / 2, Math.PI / 2, 0);
  // 冰桶 + 椰子
  add(new THREE.CylinderGeometry(0.2, 0.16, 0.22, 20, 1, true), M.steel, -0.3, 1.05, 0, false);
  const coco = new THREE.MeshStandardMaterial({ color: 0x6b4a2e, roughness: 0.95 });
  for (let i = 0; i < 4; i++) add(new THREE.SphereGeometry(0.075, 12, 10), coco, -0.3 + Math.cos(i * 1.6) * 0.08, 1.15, Math.sin(i * 1.6) * 0.08, false);
  // 果汁壶（玻璃 + 橙色果汁）
  // 两壶果汁一次画完（实例颜色）
  instanced(new THREE.CylinderGeometry(0.075, 0.085, 0.2, 16), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.15, transparent: true, opacity: 0.85 }),
    [[0.15, 0xff9a2e], [0.45, 0xff5a7a]].map(([px, c]) => ({ x: px, y: 1.045, z: -0.05, color: c })), { cast: false, parent: g });
  const jugG = new THREE.CylinderGeometry(0.085, 0.09, 0.27, 16, 1, true);
  for (const px of [0.15, 0.45]) add(jugG, M.glass, px, 1.08, -0.05, false);
  const cupG = new THREE.CylinderGeometry(0.035, 0.03, 0.1, 10);
  for (let i = 0; i < 5; i++) add(cupG, M.glass, -0.05 + i * 0.12, 0.99, 0.2, false);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.24), new THREE.MeshStandardMaterial({ map: textTex('椰子水 · 鲜榨果汁', { w: 512, h: 128, size: 54, color: '#1d3f6e', bg: '#f6efe2' }), roughness: 0.6 }));
  sign.position.set(0, 0.62, 0.315); g.add(sign);
  g.updateMatrixWorld(true); colliderFromObject(g, 0.05);
  drinkCart = { front: new V3(x, Y, z).add(rotXZ(new V3(0, 0, 0.95), ry)), yaw: ry + Math.PI, back: new V3(x, Y, z).add(rotXZ(new V3(0, 0, -0.8), ry)) };
}
/** 柚木花箱 + 蕨类 */
async function planter(x, z, ry, len = 1.6) {
  const g = new THREE.Group(); g.position.set(x, Y, z); g.rotation.y = ry; scene.add(g);
  const box = new THREE.Mesh(rbox(len, 0.5, 0.55, 0.03), M.teak); box.position.y = 0.25; box.castShadow = true; box.receiveShadow = true; g.add(box);
  const soil = new THREE.Mesh(new THREE.BoxGeometry(len - 0.08, 0.02, 0.47), mat(0x3a2a1e, { roughness: 1 })); soil.position.y = 0.48; g.add(soil);
  g.updateMatrixWorld(true); colliderFromObject(g);
  try {
    // 最多等 1.2 秒；下载慢的话蕨类稍后自己长出来（挂在花箱组里，跟着区域一起隐藏）
    const f = await within(placeModel('fern_02', { x: 0, y: 0.46, z: 0, width: len * 0.95, parent: g, cast: false }).catch(() => null), 1200);
    if (!f) throw new Error('no fern');
  } catch (e) {
    for (let i = 0; i < 5; i++) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), mat(0x3d7a3a, { roughness: 0.9 })); b.position.set(-len / 2 + 0.2 + i * (len - 0.4) / 4, 0.62, 0); g.add(b); }
  }
}

/** 盆栽棕榈：陶瓷圆盆（车削）+ 带环纹的弯树干 + 9 片下垂的羽状叶（alphaTest 叶片贴图） */
let PALM = null;
function palmParts() {
  if (PALM) return PALM;
  const leafTex = canvasTex(256, 512, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const cx = w / 2;
    for (let i = 0; i < 46; i++) {
      const t = 0.04 + i / 46 * 0.92, y = h * (1 - t);
      const len = w * 0.48 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.15)), 0.7) * (0.85 + Math.random() * 0.15);
      for (const s of [-1, 1]) {
        const gr = g.createLinearGradient(cx, y, cx + s * len, y + len * 0.35);
        gr.addColorStop(0, '#2f6b22'); gr.addColorStop(0.6, pick(['#3f8a2c', '#4a9632', '#3a7f2a'])); gr.addColorStop(1, '#6aa84a');
        g.fillStyle = gr; g.beginPath();
        g.moveTo(cx, y - 3); g.quadraticCurveTo(cx + s * len * 0.5, y - 2, cx + s * len, y + len * 0.38);
        g.quadraticCurveTo(cx + s * len * 0.5, y + 7, cx, y + 5); g.closePath(); g.fill();
      }
    }
    g.strokeStyle = '#7a8a3a'; g.lineWidth = 5; g.beginPath(); g.moveTo(cx, h); g.lineTo(cx, h * 0.03); g.stroke();
  });
  leafTex.wrapS = leafTex.wrapT = THREE.ClampToEdgeWrapping;
  const leafMat = new THREE.MeshStandardMaterial({ map: leafTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.6 });
  // 叶子随风轻摆放在顶点着色器里做（叶尖摆得多、叶根不动），不用每帧在 JS 里转网格
  leafMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      { float tf = clamp(1.0 - uv.y, 0.0, 1.0); tf *= tf;
        float ph = uTime * 0.9 + position.x * 0.6 + position.z * 0.45;
        transformed.x += sin(ph) * 0.05 * tf; transformed.z += cos(ph * 0.8 + 1.3) * 0.04 * tf; transformed.y += sin(ph * 1.4) * 0.025 * tf; }`);
  };
  leafMat.customProgramCacheKey = () => 'palm-leaf-sway';
  // 一片叶：沿 +z 伸出，向下拱，中脉 V 形折起
  const leaf = new THREE.PlaneGeometry(0.62, 1.25, 4, HIGH ? 10 : 6).rotateX(-Math.PI / 2);
  { const p = leaf.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i) + 0.625; p.setZ(i, z); p.setY(i, 0.38 * z - 0.62 * z * z + Math.abs(x) * 0.22); } leaf.computeVertexNormals(); }
  const fronds = [];
  for (let k = 0; k < 9; k++) {
    const a = k / 9 * TAU + (k % 2) * 0.2, tilt = k % 3 === 0 ? -0.35 : k % 3 === 1 ? 0.05 : -0.15;
    fronds.push([leaf, mtx(0, 0, 0, tilt, a, 0, 1, 1, 0.8 + (k % 3) * 0.12)]);
  }
  const crown = merge(fronds.map(([g, m]) => { const e = new THREE.Euler().setFromRotationMatrix(m); const s = new V3(); m.decompose(new V3(), new THREE.Quaternion(), s); return [g, new THREE.Matrix4().makeRotationY(e.y).multiply(new THREE.Matrix4().makeRotationX(e.x)).multiply(new THREE.Matrix4().makeScale(s.x, s.y, s.z))]; }));
  const barkTex = canvasTex(64, 256, (g, w, h) => {
    g.fillStyle = '#7a5a3c'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 9) { g.fillStyle = 'rgba(40,25,12,.55)'; g.fillRect(0, y, w, 3); g.fillStyle = 'rgba(190,160,120,.25)'; g.fillRect(0, y + 4, w, 2); }
  });
  const barkMat = new THREE.MeshStandardMaterial({ map: barkTex, roughness: 0.95 });
  const potProfile = [[0, 0], [0.2, 0], [0.23, 0.03], [0.27, 0.36], [0.3, 0.5], [0.31, 0.56], [0.28, 0.57], [0.27, 0.52], [0, 0.52]].map(([x, y]) => new THREE.Vector2(x, y));
  const potGeo = new THREE.LatheGeometry(potProfile, HIGH ? 24 : 16);
  const potMat = new THREE.MeshPhysicalMaterial({ color: 0xe9e3d6, roughness: 0.45, clearcoat: HIGH ? 0.5 : 0, clearcoatRoughness: 0.3 });
  const soilMat = mat(0x3a2a1e, { roughness: 1 });
  PALM = { crown, leafMat, barkMat, potGeo, potMat, soilMat };
  return PALM;
}
function palmPot(x, z, h) {
  const P = palmParts();
  const g = new THREE.Group(); g.position.set(x, Y, z); g.rotation.y = rand(0, TAU); scene.add(g);
  const pot = new THREE.Mesh(P.potGeo, P.potMat); pot.castShadow = true; pot.receiveShadow = true; g.add(pot);
  const soil = new THREE.Mesh(new THREE.CircleGeometry(0.27, 20).rotateX(-Math.PI / 2), P.soilMat); soil.position.y = 0.5; g.add(soil);
  // 树干：上细下粗，顶部往一边弯
  const th = h - 0.75, bend = rand(0.12, 0.25);
  const tg = new THREE.CylinderGeometry(0.045, 0.075, th, 10, 8, true);
  { const p = tg.attributes.position; for (let i = 0; i < p.count; i++) { const t = (p.getY(i) + th / 2) / th; p.setX(i, p.getX(i) + bend * t * t); } tg.computeVertexNormals(); }
  scaleUV(tg, 1, th * 2.5);
  const trunk = new THREE.Mesh(tg, P.barkMat); trunk.position.y = 0.5 + th / 2; trunk.castShadow = true; g.add(trunk);
  const crown = new THREE.Mesh(P.crown, P.leafMat); crown.position.set(bend, 0.5 + th, 0); crown.castShadow = true;
  const s = h / 2.0; crown.scale.setScalar(0.85 + s * 0.25); crown.rotation.y = rand(0, TAU); g.add(crown);
  // 第二层小嫩叶
  const crown2 = new THREE.Mesh(P.crown, P.leafMat); crown2.position.set(bend, 0.56 + th, 0); crown2.scale.set(0.55, 0.9, 0.55); crown2.rotation.set(0, rand(0, TAU), 0); g.add(crown2);
  addCollider(x - 0.3, x + 0.3, Y, Y + 1.2, z - 0.3, z + 0.3);
}

async function buildDeckDressing() {
  buildLoungers();
  buildParasols();
  buildStringLights();
  buildTowelStation(-5.6, -43.15, 0);
  buildIceCreamCart(-7.8, 3.2, Math.PI / 2 * 0 + 0.0);
  buildDrinkCart(-6.0, -27.7, Math.PI);
  // 救生圈挂在栏杆上
  const buoys = [[13.72, -40, -Math.PI / 2], [13.72, -20.5, -Math.PI / 2], [13.72, -0.5, -Math.PI / 2], [-13.72, -21.5, Math.PI / 2], [-13.72, -1.0, Math.PI / 2], [-13.72, -38.5, Math.PI / 2]];
  // （以前用 Poly Haven 救生圈模型，一个 1 万多面；这里程序化：橙白四段 + 绕一圈的白绳，一次画完）
  const jobs = [];
  {
    const bt = canvasTex(256, 32, (c, w, h) => {
      for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#f4f1ea' : '#f0661a'; c.fillRect(i * w / 8, 0, w / 8 + 1, h); }
      c.fillStyle = 'rgba(0,0,0,.12)'; for (let y = 0; y < h; y += 4) c.fillRect(0, y, w, 1);
    });
    const bm = new THREE.MeshStandardMaterial({ map: bt, roughness: 0.55 });
    const ropeG = new THREE.TorusGeometry(0.28, 0.012, 4, 28);
    const ringG = new THREE.TorusGeometry(0.28, 0.075, 10, 28);
    const T = buoys.map(([x, z, ry]) => ({ x, y: Y + 0.68, z, ry }));
    instanced(ringG, bm, T);
    instanced(ropeG, M.white, T.map((t) => ({ ...t, x: t.x + Math.sin(t.ry) * 0.068, z: t.z + Math.cos(t.ry) * 0.068 })), { cast: false });
  }
  // 绿植：餐厅门两侧、角落 —— 程序化盆栽棕榈（Poly Haven 的盆栽一盆 7 万面，太重）
  for (const [x, z, h] of [[-3.2, 9.25, 2.1], [3.2, 9.25, 2.1], [-13.2, -25.3, 1.8], [8.9, -25.4, 1.9], [-13.1, 9.2, 2.2], [8.9, 9.2, 1.8], [-1.6, -43.2, 1.7]]) {
    try { palmPot(x, z, h); } catch (e) { console.warn('palm', e); }
  }
  jobs.push(planter(-13.35, -12, Math.PI / 2, 1.7));
  jobs.push(planter(13.35, -11.0, Math.PI / 2, 1.7));
  // 冲浪池旁的户外桌椅
  //  模型挂在 late 组里：下载慢的话等区域建完再出现，也照样跟着区域一起隐藏
  const late = new THREE.Group(); late.name = 'pooldeck-late'; scene.add(late);
  for (const [x, z, ry] of [[-11.8, -31.5, 0], [-11.8, -27.6, 0]]) jobs.push(placeModel('outdoor_table_chair_set_01', { x, y: Y, z, rotY: ry, height: 0.86, collide: 0.05, parent: late }).catch(() => null));
  await within(Promise.all(jobs), 1500);
}

// ============================================================
//  NPC
// ============================================================
const npcs = [];
const SKINS = [0xf2c9a0, 0xe0ac7e, 0xc68a5e, 0x8d5a3b, 0xf5d5b8];
function addNpc(o, setup) {
  let a;
  try { a = createAvatar(o); } catch (e) { return null; }
  scene.add(keep(a.root));
  // 眼睛、眉毛这些小网格不投影（阴影里看不出来，每个都要多画一次）
  a.root.traverse((o) => { if (o.isMesh && /eye|brow|lash|teeth|tongue|hair/i.test(o.name)) o.castShadow = false; });
  const n = { a, speed: 0, tick: null, far: false, vis: true, small: [], near: true };
  // 眼睛 / 眉毛：远了只有一两个像素，远处不画（每个 NPC 省两次绘制，倒影里也省）
  a.root.traverse((o) => { if (o.isMesh && /eye|brow|lash/i.test(o.name)) n.small.push(o); });
  npcs.push(n);
  if (setup) setup(n);
  return n;
}
function placeLying(a, pos, feetYaw) {
  const c = calibration()?.lie;
  a.play('lie');
  if (!c) { a.root.position.set(pos.x, pos.y, pos.z); a.root.rotation.y = feetYaw; return; }
  const bodyAng = Math.atan2(c.head.x - c.pelvis.x, c.head.z - c.pelvis.z);
  const r = feetYaw + Math.PI - bodyAng;
  const off = rotXZ(c.pelvis, r);
  a.root.position.set(pos.x - off.x, pos.y + 0.12 - c.pelvis.y, pos.z - off.z);
  a.root.rotation.y = r;
}
function placeSitting(a, seat, yaw, clip = 'sit') {
  const c = calibration()?.sit;
  a.play(clip);
  if (!c) { a.root.position.set(seat.x, seat.y - 0.45, seat.z); a.root.rotation.y = yaw; return; }
  const off = rotXZ(c.pelvis, yaw);
  a.root.position.set(seat.x - off.x, seat.y + 0.1 - c.pelvis.y, seat.z - off.z);
  a.root.rotation.y = yaw;
}
function swimY() { const c = calibration()?.swim; return c ? POOL.water - 0.14 - c.pelvis.y : POOL.water - 0.22; }
function treadY() { const c = calibration()?.tread; return c ? POOL.water + 0.3 - c.head.y : POOL.water - 1.42; }
/** 沿着折线来回走的 NPC */
function patrol(n, pts, speed = 1.3, clip = 'walk') {
  let seg = 0, t = 0, pause = 0;
  const L = []; for (let i = 0; i < pts.length; i++) L.push(pts[i].distanceTo(pts[(i + 1) % pts.length]));
  n.a.root.position.copy(pts[0]);
  n.tick = (dt) => {
    if (pause > 0) { pause -= dt; n.a.play('idle'); n.speed = 0; return; }
    t += dt * speed / L[seg];
    if (t >= 1) { t = 0; seg = (seg + 1) % pts.length; if (Math.random() < 0.3) pause = rand(1.5, 4); }
    const a = pts[seg], b = pts[(seg + 1) % pts.length];
    n.a.root.position.lerpVectors(a, b, t);
    n.a.root.rotation.y = angLerp(n.a.root.rotation.y, Math.atan2(b.x - a.x, b.z - a.z), damp(6, dt));
    n.a.play(clip); n.speed = speed;
  };
}
/** 来回游泳的 NPC（到头掉头） */
function swimmer(n, x, za, zb, speed = 0.9) {
  let dir = 1, z = rand(za, zb), turn = 0;
  const y = swimY();
  n.a.play('swim');
  n.a.root.traverse((o) => o.layers.enable(WF));   // 透过水面（折射）看得见
  n.tick = (dt, t) => {
    if (turn > 0) { turn -= dt; n.a.play('tread'); n.a.root.position.y = lerp(n.a.root.position.y, treadY(), damp(3, dt)); n.a.root.rotation.y = angLerp(n.a.root.rotation.y, dir > 0 ? 0 : Math.PI, damp(3, dt)); if (turn <= 0) n.a.play('swim'); return; }
    // 玩家在泳道前方：停下踩水、掉头（不从玩家身上游过去）
    if (player.inWater) {
      const p = n.a.root.position, ahead = (player.pos.z - p.z) * dir;
      if (Math.abs(player.pos.x - p.x) < 1.0 && ahead > 0 && ahead < 1.7) { dir = -dir; turn = rand(1.0, 1.8); return; }
    }
    z += dir * speed * dt;
    if (z > zb || z < za) { dir = -dir; z = clamp(z, za, zb); turn = rand(1.2, 2.5); }
    n.a.root.position.set(x + Math.sin(t * 0.3 + x) * 0.3, lerp(n.a.root.position.y || y, y, damp(3, dt)), z);
    n.a.root.rotation.y = angLerp(n.a.root.rotation.y, dir > 0 ? 0 : Math.PI, damp(4, dt));
    if (n.vis && Math.random() < dt * 3) splash(new V3(n.a.root.position.x, POOL.water, z + dir * 0.6), 2, 1.0);
  };
}
// NPC 冲浪手（玩家不在时冲浪）
let npcSurfer = null, npcBoard = null;
const NS = { on: true, t: rand(0, 10), mode: 'ride', k: 0 };
function npcSurferOff() {
  if (!npcSurfer || !NS.on) return;
  NS.on = false; NS.mode = 'leave'; NS.k = 0;
  NS.from = npcSurfer.a.root.position.clone(); NS.bFrom = npcBoard.position.clone();
}
function npcSurferOn() {
  if (!npcSurfer || NS.on) return;
  NS.on = true; NS.mode = 'enter'; NS.k = 0;
}
const SURFER_SPOT = new V3(1.9, SF.plat, SF.zF + 0.9);
function npcSurferTick(dt) {
  const a = npcSurfer.a, r = a.root;
  r.rotation.order = 'YXZ';
  const spot = SURFER_SPOT; // 平台左侧休息点
  if (NS.mode === 'ride') {
    NS.t += dt;
    const x = SF.xc + Math.sin(NS.t * 0.62) * 3.4, u = 4.3 + Math.sin(NS.t * 0.47) * 1.0;
    const vx = Math.cos(NS.t * 0.62) * 0.62 * 3.4;
    const lean = clamp(vx * 0.12, -0.5, 0.5), yaw = clamp(-vx * 0.07, -0.45, 0.45);
    const y = sY(u), sl = Math.atan(sSlope(u));
    npcBoard.position.set(x, y + 0.035, sZ(u)); npcBoard.rotation.set(sl, yaw, -lean * 0.18, 'YXZ');
    r.position.set(x, y + 0.075, sZ(u)); r.rotation.set(sl * 0.55, yaw, -lean * 0.42);
    a.play('surf');
    if (Math.random() < dt * 20) { const s = Math.sign(vx || 1); emit(x + s * 0.45, y + 0.08, sZ(u) - 0.15, s * rand(0.5, 1.6), rand(0.8, 2), rand(-2.5, -1), rand(0.4, 0.8), rand(0.15, 0.3)); }
  } else if (NS.mode === 'leave') {
    NS.k = Math.min(1, NS.k + dt / 1.6);
    const e = easeInOut(NS.k);
    const sx = lerp(NS.from.x, spot.x, e), u = lerp(4.3, 0.6, Math.min(1, e * 1.6));
    const onPlat = e > 0.62;
    const yy = onPlat ? lerp(sY(0.6) + 0.075, spot.y, (e - 0.62) / 0.38) + Math.sin((e - 0.62) / 0.38 * Math.PI) * 0.4 : sY(u) + 0.075;
    const zz = onPlat ? lerp(sZ(0.6), spot.z, (e - 0.62) / 0.38) : sZ(u);
    r.position.set(sx, yy, zz); r.rotation.set(0, angLerp(r.rotation.y, 0, damp(5, dt)), 0);
    npcBoard.position.set(r.position.x + 0.5, r.position.y - 0.04 + (onPlat ? 0.0 : 0), r.position.z + 0.1); npcBoard.rotation.set(0, 0.2, 0);
    if (NS.k >= 1) { NS.mode = 'rest'; a.play('idleArms'); npcBoard.position.set(spot.x + 0.6, SF.plat + 0.035, spot.z + 0.35); npcBoard.rotation.set(0, 1.4, 0); }
    else a.play(onPlat ? 'idle' : 'surf');
  } else if (NS.mode === 'rest') {
    r.rotation.set(0, angLerp(r.rotation.y, Math.PI, damp(2, dt)), 0);
  } else if (NS.mode === 'enter') {
    NS.k = Math.min(1, NS.k + dt / 1.8);
    const e = easeInOut(NS.k);
    const x = lerp(spot.x, SF.xc + Math.sin(NS.t * 0.62) * 3.4, e), u = lerp(0.6, 4.3 + Math.sin(NS.t * 0.47), e);
    const y = e < 0.3 ? lerp(spot.y, sY(0.8) + 0.075, e / 0.3) + Math.sin(e / 0.3 * Math.PI) * 0.4 : sY(u) + 0.075;
    const z = e < 0.3 ? lerp(spot.z, sZ(0.8), e / 0.3) : sZ(u);
    r.position.set(x, y, z); r.rotation.set(0, angLerp(r.rotation.y, 0, damp(5, dt)), 0);
    npcBoard.position.set(x, y - 0.04, z); npcBoard.rotation.set(Math.atan(sSlope(u)), 0, 0, 'YXZ');
    a.play('surf');
    if (NS.k >= 1) NS.mode = 'ride';
  }
}

function buildNpcs() {
  // 骨骼角色每个都要蒙皮 + 动画，最多 4 个：晒太阳的、游泳的、救生员、冲浪手（其余热闹感靠躺椅毛巾、漂浮物、水花）
  const l = loungers[1];
  if (l) {
    l.used = true;
    addNpc({ female: true, noShirt: true, swimwear: 0xe23b5a, skin: SKINS[0], hair: 0x2a1d15, barefoot: true, pants: 0xe23b5a }, (n) => placeLying(n.a, l.pos, l.yaw + Math.PI));
  }
  const sw = addNpc({ noShirt: true, swimwear: 0x111111, pants: 0x111111, barefoot: true, skin: SKINS[1], hairStyle: 'Buzzed' }, (n) => swimmer(n, 4.6, -21.5, -5.5, 0.85));
  // 会动的 NPC 挡住玩家（不能从人身上穿过去）：游泳的人身体横着，半径取大一点；高度从池底算起
  if (sw) {
    for (const z of [0, 0.7]) { const b = new THREE.Object3D(); sw.a.root.add(b); b.position.set(0, -1, z); movingCollider(b, 0.4, 2.6); }   // 腰 + 头（人横着游）
    swimNpc = sw;
  }
  if (lifeguardSeat) addNpc({ shirt: 0xe8432e, pants: 0xe8432e, cap: 0xe8432e, skin: SKINS[2], barefoot: true }, (n) => placeSitting(n.a, lifeguardSeat.seat, lifeguardSeat.yaw));
  npcBoard = makeBoard(0x2bb3c0, 0x8e7dff);
  npcSurfer = addNpc({ noShirt: true, swimwear: 0x1d3f6e, pants: 0x1d3f6e, barefoot: true, skin: SKINS[2], hairStyle: 'Buzzed' }, (n) => { n.tick = npcSurferTick; });
  // 冲浪手下板后站在平台上休息：玩家不能从他身上穿过去（在浪面上时本来就在冲浪池的碰撞盒里）
  if (npcSurfer) movingCollider(npcSurfer.a.root, 0.3, 1.75);
  // 救生员坐在高脚椅上：椅子已有碰撞；晒太阳的躺在躺椅上：躺椅已有碰撞
  // 只在附近、且镜头在甲板以上时更新/显示 NPC
  onUpdate((dt, t) => {
    const cy = camera.position.y;
    const ag = npcs[0]?.a.root.parent;           // 本区域的组：整组被剔除时 NPC 也不用算动画
    const areaOn = !ag || ag === scene || ag.visible;
    for (const n of npcs) {
      const p = n.a.root.position;
      const d = Math.hypot(camera.position.x - p.x, camera.position.z - p.z);
      // 整个甲板（约 55 米长）内都看得见，不会走着走着人突然冒出来；远处的动画隔几帧更新一次
      const vis = areaOn && cy > 4.2 && d < (HIGH ? 80 : 55);
      n.a.root.visible = vis; n.vis = vis;
      const near = d < 14;
      if (vis && near !== n.near) {
        n.near = near; for (const o of n.small) o.visible = near;
        // 手机：14m 以外的 NPC 不投影（每个省一次阴影绘制、1 万多三角形）；进来时只恢复原来投影的
        if (!HIGH) { if (!near) { n.cast = []; n.a.root.traverse((o) => { if (o.isMesh && o.castShadow) { n.cast.push(o); o.castShadow = false; } }); } else if (n.cast) { for (const o of n.cast) o.castShadow = true; n.cast = null; } }
      }
      if (n.tick) n.tick(dt, t);
      if (vis) {
        n.acc = (n.acc || 0) + dt;
        const every = d < 25 ? 0 : d < 45 ? 1 / 20 : 1 / 12;
        // 手机：14–25m 的隔帧更新（偶数帧；餐厅在奇数帧）
        const skip = !HIGH && !near && every === 0 && (world.tick | 0) % 2 === 1;
        const upd = !skip && n.acc >= every;
        if (upd) { n.a.update(n.acc, { speed: n.speed }); n.acc = 0; }
        // 手机：这一帧没更新动画、也没有别的逻辑在动它 → 整个人（含骨骼）跳过位置矩阵重算
        freezeTree(n.a.root, !upd && !n.tick);
      } else n.acc = 0;
    }
    if (npcBoard) npcBoard.visible = cy > 4.2;
  });
}

// ============================================================
//  互动：躺椅、冰淇淋、椰子水
// ============================================================
let lieIdx = -1;
async function lieDown(i) {
  const l = loungers[i]; if (!l || l.used || getMode() !== 'walk') return;
  l.used = true; lieIdx = i;
  const sideDir = rotXZ(new V3(1, 0, 0), l.yaw);
  // 从离玩家近的一侧上躺椅
  const s = Math.sign((player.pos.x - l.pos.x) * sideDir.x + (player.pos.z - l.pos.z) * sideDir.z) || 1;
  const approach = new V3(l.pos.x + sideDir.x * 0.62 * s, Y, l.pos.z + sideDir.z * 0.62 * s);
  await actions.lieOn({ pos: l.pos, yaw: l.yaw + Math.PI, approach });
  sfx('cushion');
  actions.busy((code, down) => { if (down && (code === 'KeyE' || code === 'Escape' || code === 'Space')) getUpLounger(); }, [{ code: 'KeyE', label: '起来', icon: '↑', big: true }]);
  setPrompt(IS_TOUCH ? '' : 'E', '起来');
  toast('躺在躺椅上晒太阳……海风好舒服', 2.4);
}
async function getUpLounger() {
  if (lieIdx < 0) return;
  const l = loungers[lieIdx]; lieIdx = -1;
  setPrompt('', '');
  actions.busy(null, []);
  await actions.getUp({});
  if (l) setTimeout(() => { l.used = false; }, 300);
}
async function treat(kind) {
  if (getMode() !== 'walk') return;
  const c = kind === 'ice' ? iceCart : drinkCart; if (!c) return;
  actions.busy(null, []);
  await actions.walkTo(c.front, { yaw: c.yaw });
  // 拿在手里的小道具（建造时已经做好，这里只换冰淇淋球的颜色，运行中不新建几何体 / 材质）
  const prop = kind === 'ice' ? PROPS.ice : PROPS.coco;
  if (kind === 'ice') PROPS.scoop.material = pick(PROPS.scoopMats);
  prop.position.set(0, 0.06, 0.03); prop.rotation.set(0, 0, 0);
  sfx(kind === 'ice' ? 'pop' : 'ice');
  await actions.playOnce('interact', 0.9);
  avatar.attach(prop, 'handR');
  await actions.playOnce(kind === 'ice' ? 'eat' : 'drink', 2.6);
  sfx(kind === 'ice' ? 'gulp' : 'gulp');
  prop.removeFromParent();
  toast(kind === 'ice' ? '冰冰凉凉，甜到心里' : '椰子水清甜解渴', 2.2);
  player.pos.copy(avatar.root.position); player.yaw = avatar.root.rotation.y;
  setMode('walk');
}

const PROPS = {};
function buildProps() {
  const ice = new THREE.Group();
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.13, 14).rotateX(Math.PI), mat(0xd9a05b, { roughness: 0.8 })); cone.position.y = -0.02; ice.add(cone);
  PROPS.scoopMats = [0xff9fb2, 0xfff1d6, 0x9be3b5, 0x7b4a32].map((c) => mat(c, { roughness: 0.7 }));
  const sc = new THREE.Mesh(new THREE.SphereGeometry(0.042, 14, 10), PROPS.scoopMats[0]); sc.position.y = 0.06; ice.add(sc);
  const coco = new THREE.Group();
  coco.add(new THREE.Mesh(new THREE.SphereGeometry(0.07, 14, 10), mat(0x6b4a2e, { roughness: 0.95 })));
  const st = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.16, 6), mat(0xff5a7a)); st.position.set(0.02, 0.08, 0); st.rotation.z = -0.3; coco.add(st);
  for (const g of [ice, coco]) g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.layers.enable(WF); o.layers.enable(WR); } });
  // 不挂进场景（拿在手里时才挂到手上）；材质另外挂一个看不见的网格上，启动预热时一起编译
  const warm = new THREE.Group(); warm.name = 'pooldeck-prop-warm';
  for (const m of [cone.material, ...PROPS.scoopMats, coco.children[0].material, st.material]) { const w = new THREE.Mesh(new THREE.BufferGeometry(), m); w.visible = false; warm.add(w); }
  scene.add(keep(warm));
  Object.assign(PROPS, { ice, coco, scoop: sc });
}
function buildInteractions() {
  buildProps();
  addInteract({ x: SF.xc, y: SF.plat, z: SF.zF + 1.1, r: 2.0, label: () => `上冲浪板（最高 ${BEST} 分）`, action: startSurf, when: () => getMode() === 'walk' && !S.on });
  loungers.forEach((l, i) => addInteract({ x: l.pos.x, y: Y, z: l.pos.z, r: 1.25, label: '躺一会儿', action: () => lieDown(i), when: () => getMode() === 'walk' && !l.used }));
  if (iceCart) addInteract({ x: iceCart.front.x, y: Y, z: iceCart.front.z, r: 1.6, label: '来一支冰淇淋', action: () => treat('ice'), when: () => getMode() === 'walk' });
  if (drinkCart) addInteract({ x: drinkCart.front.x, y: Y, z: drinkCart.front.z, r: 1.6, label: '来一个冰椰子', action: () => treat('drink'), when: () => getMode() === 'walk' });
}

// ============================================================
//  环境：冲浪池附近的水流声、日夜、每帧更新
// ============================================================
let rushOn = false;
function ambient() {
  if (S.on) return;
  const m = getMode();
  if (m !== 'walk') { if (rushOn && m !== 'busy') { rushOn = false; } return; }
  const d = Math.hypot(player.pos.x - SF.xc, player.pos.z - -35);
  const near = player.pos.y > 4 && player.pos.y < 9 && d < 16;
  if (near) { setRush(0.1 * (1 - d / 16) + 0.02, 700); rushOn = true; }
  else if (rushOn) { setRush(0, 300); rushOn = false; }
}
let poolGlow = null;

// ============================================================
//  build
// ============================================================
export async function build() {
  const before = new Set(scene.children);
  try { makeMaterials(); } catch (e) { console.error('pooldeck 材质', e); }
  const steps = [
    ['池体', buildPoolBasin], ['漂浮物', buildFloats], ['冲浪池', buildSurf],
  ];
  // 每一步之间让出主线程，加载页面不会卡死
  for (const [name, fn] of steps) { try { fn(); } catch (e) { console.error(`pooldeck ${name} 出错`, e); } await nextTick(); }
  try { await buildPoolWater(); } catch (e) { console.error('pooldeck 池水出错', e); }
  await nextTick();
  try { await buildDeckDressing(); } catch (e) { console.error('pooldeck 摆设出错', e); }
  await nextTick();
  try { buildNpcs(); } catch (e) { console.error('pooldeck NPC 出错', e); }
  await nextTick();
  try { buildInteractions(); } catch (e) { console.error('pooldeck 互动出错', e); }
  // 静态摆设按材质合并（几百次绘制 → 几十次），再给倒影 / 折射分图层
  try {
    const roots = scene.children.filter((c) => !before.has(c) && !c.isLight);
    const parts = mergeStatic(roots);
    // 倒影里只放看得出来的大件（合并后的大网格、成排的实例：躺椅、伞、灯串……），小摆件不进倒影
    // 池里的东西进折射；其中整个都在水面以下的（池底、池壁瓷砖、台阶、水下灯……）倒影那一遍反正被水面裁掉，不进倒影
    const sp = new THREE.Sphere(), bb = new THREE.Box3();
    for (const o of parts) {
      o.updateWorldMatrix(true, false);
      if (o.userData.under) {
        o.layers.enable(WF);
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        bb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
        if (bb.max.y > POOL.water + 0.02) o.layers.enable(WR);
        continue;
      }
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      sp.copy(o.geometry.boundingSphere).applyMatrix4(o.matrixWorld);
      if (sp.radius > 4) o.layers.enable(WR);
    }
    for (const r of roots) r.traverse((o) => { if (o.isInstancedMesh && o.count >= 10) o.layers.enable(WR); });
  } catch (e) { console.error('pooldeck 合并出错', e); }
  try {
    poolGlow = pLight(0x7fe6ff, 0, 20, 0, 4.9, -13);
    nightFx.push((n) => { poolGlow.intensity = n ? 9 : 0; });
  } catch (e) { /* ignore */ }
  onNight((n) => { nightFx.forEach((f) => { try { f(n); } catch (e) { /* ignore */ } }); });
  // 游泳时镜头贴着水面、甚至低于 1 层天花板高度（CEIL）：main.js 的区域剔除会把镜头当成“在 1 层室内”，
  // 整个泳池甲板瞬间消失（转视角时一闪一闪）。镜头在池子里时，渲染前把本区域的组重新打开。
  // 同理，镜头在池子里时：2、3 层的餐厅、运动甲板（滑梯塔）照常画；池底下面的 1 层室内（酒吧/球房/客房）被池体挡住，不画。
  // 镜头在餐厅里时：玻璃前墙正对泳池甲板，本区域也要画（main.js 的规则会把它整组藏掉，透过玻璃看出去甲板空空的）。
  // （scene.onBeforeRender 在剔除之后、真正画之前调用；水面反射/折射的嵌套渲染也会进来，按主镜头算，结果一样。
  //   原来的回调照常调用；每帧只扫一遍场景根节点，不新建对象）
  {
    const prev = scene.onBeforeRender;
    const P = POOL, cp = camera.position;
    const UP = new Set(['area:restaurant', 'area:sportsdeck']), BELOW = new Set(['area:bar', 'area:snooker', 'area:cabins']);
    scene.onBeforeRender = function (...args) {
      const g = waterLo && waterLo.parent;
      if (g && g !== scene) {
        const inPool = cp.x > P.x1 - 0.3 && cp.x < P.x2 + 0.3 && cp.z > P.z1 - 0.3 && cp.z < P.z2 + 0.3 && cp.y > P.bottom - 0.3 && cp.y < Y;
        const inRest = cp.y > 5 && cp.y < 9.6 && Math.abs(cp.x) < 13.7 && cp.z > 10 && cp.z < 40;
        if (inPool || inRest) g.visible = true;
        if (inPool) {
          const ch = scene.children;
          for (let i = 0; i < ch.length; i++) {
            const c = ch[i];
            if (UP.has(c.name)) c.visible = true; else if (BELOW.has(c.name)) c.visible = false;
          }
        }
      }
      return prev.apply(this, args);
    };
  }
  let flow = 0;
  onUpdate((dt, t) => {
    nightK = lerp(nightK, world.night ? 1 : 0, damp(3, dt));
    U.uTime.value = t; U.uNight.value = nightK;
    flow += dt * 5.5; surfU.uFlow.value = flow;
    if (surfNor) surfNor.offset.y -= dt * 5.5 * 0.18;
    updateFloats(dt, t);
    updateSpray(dt);
    ambient();
  });
}

// 调试 / 测试接口
export const poolTest = {
  S, SF, sY, sZ, loungers, npcs, floats, startSurf, endRide, lieDown, getUpLounger, treat, NS,
  get waterHi() { return waterHi; }, get waterLo() { return waterLo; }, waterPass,
};

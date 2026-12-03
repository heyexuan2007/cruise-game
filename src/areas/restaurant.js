// ============================================================
//  areas/restaurant.js —— 2 层「海风自助餐厅」
//   外壳：x=±13.7 两侧大窗墙、z=40 后墙（背光云石 + 金字招牌）、z=10 玻璃前墙 + 感应推拉门
//   装修：人字拼木地板 + 两块花纹地毯、藻井吊顶 + 水晶吊灯 + 桌上吊灯、护墙板、壁柱、窗帘、海景油画
//   家具：12 张圆桌（落地桌布、全套餐具、花瓶烛台）+ 48 把餐椅（dining_chair_02，实例化）
//   自助台：7 个档口（沙拉/面包/寿司/牛排/意面/水果/甜品），防喷溅玻璃、保温餐炉、加热灯
//   NPC：厨师（台后取菜）、服务员（巡场、来给你倒水）、几位正在聊天吃饭的客人
//   玩法：E 取餐 → 选菜 → 拿盘子沿台取菜 → 走到空桌 → 拉椅子坐下 → 用叉子吃 → 服务员倒水 → 起身
// ============================================================
import {
  THREE, V3, scene, camera, renderer, world, HIGH, addCollider, addInteract, pbr, mat, canvasTex, textTex, loadGLTF, modelPath,
  placeModel, onUpdate, onNight, getMode, freezeTree, pLight, interiorLights, boxGeo, planeGeo, clamp, lerp, damp, easeInOut, FONT, raycaster, smoothCam, movingCollider,
} from '../core.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { player, avatar, actions, wait, tween, cam, splash } from '../player.js';
import { createAvatar, calibration } from '../avatar.js';
import { check, toast, showMini, hideMini, openMenu } from '../ui.js';
import { sfx } from '../audio.js';
import { rebuildTouchButtons } from '../input.js';
import { DECK, ROOMS } from '../layout.js';
import { bakeLODGen, lodJob, lodWarmMeshes } from '../lod.js';

// ---------- 尺寸 ----------
const Y0 = DECK.d2;              // 地板 5
const YC = DECK.d3 - 0.4;        // 天花（3 层楼板底）9.6
const XI = 13.5;                 // 侧墙内表面
const XO = 13.7;                 // 侧墙外表面
const ZF = 10;                   // 前墙
const ZB = 39.8;                 // 后墙内表面
const SILL = Y0 + 0.8;           // 窗台
const HEAD = Y0 + 3.9;           // 窗顶
const WINS = [[14, 18], [19.5, 23.5], [25, 29], [30.5, 34.5]];
const TABLE_H = 0.76;
const CHAIR_R = 1.12;            // 椅子中心到桌心
const TAU = Math.PI * 2;
const TABLES = [];
for (const z of [16, 21.5, 27]) for (const x of [-10, -5, 5, 10]) TABLES.push({ x, z, i: TABLES.length });
const X_A = [-12.5, -7.5, -2.5, 2.5, 7.5, 12.5];
const Z_A = [13.25, 18.75, 24.25, 29.75];
const ISLAND = { x1: -8.6, x2: 8.6, z1: 35.0, z2: 36.1, top: Y0 + 0.9 };
const STATION_Z = 34.35;         // 取菜时站的位置
const PLATE_X = -7.95;

// ---------- 小工具 ----------
const GC = {};
const gk = (k, f) => GC[k] || (GC[k] = f());
function boxUV(g) {
  if (!g.attributes.normal) g.computeVertexNormals();
  const p = g.attributes.position, n = g.attributes.normal;
  const uv = g.attributes.uv || new THREE.BufferAttribute(new Float32Array(p.count * 2), 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (ax >= ay && ax >= az) uv.setXY(i, p.getZ(i), p.getY(i));
    else if (ay >= az) uv.setXY(i, p.getX(i), p.getZ(i));
    else uv.setXY(i, p.getX(i), p.getY(i));
  }
  g.setAttribute('uv', uv);
  return g;
}
// 性能：圆角盒/圆柱/球的分段数按尺寸封顶（小东西用很少的面，光滑法线照样看着圆）
function rbox(w, h, d, r = 0.02, seg = 2) {
  const mn = Math.min(w, h, d);
  if (mn < 0.012 || r < 0.004) return bx(w, h, d);            // 亚厘米倒角看不见
  const rr = Math.max(0.001, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001));
  const s2 = HIGH && Math.max(w, h, d) > 1.0 && rr >= 0.02 ? Math.min(seg, 2) : 1;
  return gk(`rb${w.toFixed(3)},${h.toFixed(3)},${d.toFixed(3)},${rr.toFixed(3)},${s2}`, () => boxUV(new RoundedBoxGeometry(w, h, d, s2, rr)));
}
const bx = (w, h, d) => gk(`b${w.toFixed(3)},${h.toFixed(3)},${d.toFixed(3)}`, () => boxGeo(w, h, d));
const segCap = (r) => (r < 0.008 ? 5 : r < 0.02 ? 8 : r < 0.05 ? 12 : r < 0.15 ? 16 : 24);
const cyl = (rt, rb, h, seg = 16, open = false, ts = 0, tl = TAU) => {
  const s = Math.max(4, Math.min(HIGH ? seg : Math.max(6, seg >> 1), segCap(Math.max(rt, rb))));
  return gk(`c${rt},${rb},${h},${s},${open},${ts},${tl}`, () => new THREE.CylinderGeometry(rt, rb, h, s, 1, open, ts, tl));
};
const sph = (r, ws = 12, hs = 8) => {
  const w = Math.max(5, Math.min(HIGH ? ws : Math.max(6, ws >> 1), segCap(r), 24));
  const h = Math.max(3, Math.min(HIGH ? hs : Math.max(4, hs >> 1), Math.ceil(w * 0.67), 16));
  return gk(`s${r},${w},${h}`, () => new THREE.SphereGeometry(r, w, h));
};
const lathe = (key, pts, seg = 24) => gk('l' + key, () => {
  const R = Math.max(...pts.map((p) => p[0]));
  const s = Math.max(6, Math.min(HIGH ? seg : Math.max(10, seg >> 1), segCap(R) + 4, 24));
  return new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), s);
});
// 静态装饰都挂到 S 下，最后按材质合并（大幅减少绘制调用）
const S = new THREE.Group(); S.name = 'restaurant-static';
function part(geo, m, x, y, z, o = {}) {
  const me = new THREE.Mesh(geo, m);
  me.position.set(x, y, z);
  if (o.order) me.rotation.order = o.order;
  if (o.rx) me.rotation.x = o.rx; if (o.ry) me.rotation.y = o.ry; if (o.rz) me.rotation.z = o.rz;
  if (o.s) { if (typeof o.s === 'number') me.scale.setScalar(o.s); else me.scale.set(o.s[0], o.s[1], o.s[2]); }
  me.castShadow = !!o.cast; me.receiveShadow = o.receive !== false;
  (o.parent || S).add(me);
  // cam / walk 只做标记：bake() 合并后再把（合并后的）网格登记到 world.camBlockers / walkables
  if (o.cam) me.userData.cam = true;
  if (o.walk) me.userData.walk = true;
  if (o.keep) me.userData.keep = true;
  if ((o.cam || o.walk) && o.parent && o.parent !== S) { if (o.cam) world.camBlockers.push(me); if (o.walk) world.walkables.push(me); me.userData.keep = true; }
  return me;
}
function blk(w, h, d, m, x, yb, z, o = {}) { return part(o.r ? rbox(w, h, d, o.r, o.seg || 2) : bx(w, h, d), m, x, yb + h / 2, z, o); }
// 碰撞盒：同时登记进 NPC 导航网格（地面以上 1.6 米内会挡人的东西）；pad = 导航时额外外扩（椅子是斜放的，脚踏范围比碰撞盒大）
const NAVB = [];
function col(x1, x2, y1, y2, z1, z2, pad = 0) {
  const b = addCollider(x1, x2, y1, y2, z1, z2);
  if (y1 < Y0 + 1.6 && y2 > Y0 + 0.05) NAVB.push([b.min.x - pad, b.max.x + pad, b.min.z - pad, b.max.z + pad]);
  return b;
}
function navOnly(x1, x2, z1, z2) { NAVB.push([Math.min(x1, x2), Math.max(x1, x2), Math.min(z1, z2), Math.max(z1, z2)]); }
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const R0 = rng(20261122);
const rr = (a, b) => a + R0() * (b - a);
function angleLerp(a, b, t) { let d = b - a; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return a + d * t; }
function rotXZ(v, yaw) { const c = Math.cos(yaw), s = Math.sin(yaw); return new V3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c); }
async function tryModel(id, o) { try { return await placeModel(id, o); } catch (e) { console.warn('餐厅模型失败', id, e); return null; } }
/**
 * 同一个模型摆很多份：每个子网格变成一个 InstancedMesh（N 份只要“子网格数”个绘制调用）。
 *  spots: [{x, y, z, rotY}]；o: height, cast, skip(mesh)→true 丢掉, mat(mesh)→替换材质
 *  返回 { meshes, local(box 信息) } 或 null（模型不存在）
 */
async function instModel(id, spots, o = {}) {
  let g = null;
  try { g = await loadGLTF(modelPath(id)); } catch (e) { g = null; }
  if (!g || !spots.length) return null;
  const root = g.scene; root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root); const size = box.getSize(new V3()); const c = box.getCenter(new V3());
  const s = o.height ? o.height / Math.max(size.y, 1e-4) : 1;
  const base = new THREE.Matrix4().makeTranslation(-c.x * s, -box.min.y * s, -c.z * s).multiply(new THREE.Matrix4().makeScale(s, s, s));
  const out = []; const placed = spots.map((p) => new THREE.Matrix4().compose(new V3(p.x, p.y, p.z), new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), p.rotY || 0), new V3(1, 1, 1)));
  const meshes = []; root.traverse((m) => { if (m.isMesh && !m.isSkinnedMesh) meshes.push(m); });
  for (const m of meshes) {
    if (o.skip && o.skip(m)) continue;
    const local = base.clone().multiply(m.matrixWorld);
    const im = new THREE.InstancedMesh(m.geometry, (o.mat && o.mat(m)) || m.material, spots.length);
    placed.forEach((P, i) => im.setMatrixAt(i, P.clone().multiply(local)));
    im.castShadow = o.cast !== false; im.receiveShadow = true;
    im.computeBoundingSphere();
    (o.parent || scene).add(im); out.push(im);
  }
  return { meshes: out, base, root };
}

// ============================================================
//  静态合并（瘦身版）
//  1) 所有静态网格（含静止的 InstancedMesh）展开到世界坐标，按“贴图组”归类：
//     · A 组：纯色材质 + 画布贴图材质（食物、油画、菜牌、柳编……）。画布贴图拼进一张图集，
//       材质参数（颜色 / 粗糙度 / 金属度 / 自发光 / 清漆 / 绒光 / 环境光强度）写进顶点属性 → 一个材质画完
//     · P 组：共用同一套 PBR 贴图的材质（黄铜 + 不锈钢、亮漆木 + 哑光木、天花 + 横梁……），参数同样写进顶点
//     · T 组：无贴图的透明材质（玻璃、水晶杯、纱帘、水、酒）；B 组：不受光的纯色自发光件
//     · 双面材质：复制一份反向三角形（法线取反、法线贴图切线翻转），和原来的双面渲染逐像素一致
//  2) 所有静态投影物合成一个只在阴影贴图里画的替身（只有位置）
//  3) 可站立 / 挡镜头的网格各合成一个不渲染、只给射线检测用的替身
// ============================================================
let UBER_ON = true;
const MAP_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap'];
const _pv = new V3(), _nv = new V3(), _nm3 = new THREE.Matrix3(), _im4 = new THREE.Matrix4();
const isCanvasTex = (t) => !!t && !!t.image && typeof HTMLCanvasElement !== 'undefined' && t.image instanceof HTMLCanvasElement && t.image.width > 0 && t.image.height > 0
  && t.colorSpace === THREE.SRGBColorSpace && !t.rotation && t.channel === 0 && t.image.width <= 1024 && t.image.height <= 1024;
function physOK(m) {
  if (!m.isMeshPhysicalMaterial) return true;
  return !(m.transmission > 0 || m.iridescence > 0 || m.anisotropy > 0 || m.specularIntensity !== 1 || m.specularColor.getHex() !== 0xffffff || Math.abs(m.ior - 1.5) > 1e-6
    || m.clearcoatMap || m.clearcoatNormalMap || m.clearcoatRoughnessMap || m.sheenColorMap || m.sheenRoughnessMap || m.specularIntensityMap || m.specularColorMap
    || m.thicknessMap || m.transmissionMap || m.iridescenceMap || m.iridescenceThicknessMap || m.anisotropyMap);
}
function stdOK(m) {
  return m.isMeshStandardMaterial && physOK(m) && !m.alphaMap && !(m.alphaTest > 0) && !m.wireframe && !m.flatShading && !m.polygonOffset && !m.envMap && !m.lightMap && !m.bumpMap
    && !m.displacementMap && !m.emissiveMap && m.blending === THREE.NormalBlending && m.depthTest && m.side !== THREE.BackSide && m.visible && !m.userData.own
    && m.onBeforeCompile === THREE.Material.prototype.onBeforeCompile && m.fog && m.toneMapped && !(m.clippingPlanes && m.clippingPlanes.length)
    && MAP_SLOTS.every((k) => !m[k] || (m[k].channel === 0 && !m[k].rotation));
}
function uvRange(g) {
  const u = g.attributes.uv; if (!u) return [0, 0, 0, 0];
  let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
  for (let i = 0; i < u.count; i++) { const x = u.getX(i), y = u.getY(i); if (x < a) a = x; if (x > b) b = x; if (y < c) c = y; if (y > d) d = y; }
  return [a, b, c, d];
}
function groupKey(it) {
  const m = it.mat, r = it.recv ? 'r' : 'n', ro = it.ro;
  const own = () => `O|${m.uuid}|${r}|${ro}`;
  if (m.isMeshBasicMaterial) {
    if (m.userData.own || m.alphaMap || m.alphaTest > 0 || m.blending !== THREE.NormalBlending || !m.visible || m.envMap || m.lightMap || m.aoMap || m.side === THREE.BackSide || m.vertexColors) return own();
    if (!m.map && !m.transparent) return `B|${m.toneMapped}|${m.fog}|${ro}`;
    if (m.map && m.transparent && isCanvasTex(m.map) && m.map.repeat.x === 1 && m.map.repeat.y === 1 && !m.map.offset.x && !m.map.offset.y && m.side === THREE.FrontSide) {
      const [a, b, c, d] = uvRange(it.geo);
      if (a >= -1e-5 && b <= 1 + 1e-5 && c >= -1e-5 && d <= 1 + 1e-5) return `G|${m.toneMapped}|${m.depthWrite}|${m.opacity}|${m.color.getHex()}|${ro}`;
    }
    return own();
  }
  if (!stdOK(m)) return own();
  // 双面材质（单遍画）单独成组，合并后的材质也用双面——不必复制一份反向三角形
  const ds = !it.local && m.side === THREE.DoubleSide && (!m.transparent || m.forceSinglePass) ? '|d' : ''; // 小道具里三角形少：复制反面比多一个绘制调用划算
  if (m.transparent) {
    if (MAP_SLOTS.some((k) => m[k]) || m.vertexColors) return own();
    return `T|${ro >= 2 ? 'hi' : 'lo'}${ds}`;
  }
  if (!m.depthWrite) return own();
  const cc = m.isMeshPhysicalMaterial && m.clearcoat > 0, sh = m.isMeshPhysicalMaterial && m.sheen > 0;
  const other = MAP_SLOTS.slice(1).some((k) => m[k]);
  if (!other && (!m.map || (UBER_ON && isCanvasTex(m.map)))) return `A|${cc ? 'c' : ''}${sh ? 's' : ''}|${ro}${ds}`;
  const sig = MAP_SLOTS.map((k) => (m[k] ? m[k].source.uuid : '-')).join(',') + '|' + (m.normalMap ? m.normalScale.x + ',' + m.normalScale.y : '') + '|' + (m.aoMap ? m.aoMapIntensity : '');
  return `P|${sig}|${ro}${ds}`;
}
/** P 组：src 材质的贴图坐标变换 → 参考材质 ref 的坐标（各张贴图的比例必须一致，否则返回 null） */
function uvRemap(src, ref) {
  let res = null;
  for (const k of MAP_SLOTS) {
    const a = src[k], b = ref[k]; if (!a && !b) continue; if (!a || !b) return null;
    const rx = a.repeat.x / b.repeat.x, ry = a.repeat.y / b.repeat.y, ox = (a.offset.x - b.offset.x) / b.repeat.x, oy = (a.offset.y - b.offset.y) / b.repeat.y;
    if (!res) res = [rx, ry, ox, oy];
    else if (Math.abs(res[0] - rx) > 1e-6 || Math.abs(res[1] - ry) > 1e-6 || Math.abs(res[2] - ox) > 1e-6 || Math.abs(res[3] - oy) > 1e-6) return null;
  }
  return res || [1, 1, 0, 0];
}

// ---------- 图集 ----------
function buildAtlas(images, pad, white) {
  const cells = [...images].map((img) => ({ img, w: img.width, h: img.height }));
  if (white) cells.push({ img: null, w: 8, h: 8 });
  cells.sort((a, b) => b.h - a.h || b.w - a.w);
  const W = 2048;
  let x = 0, y = 0, rowH = 0;
  for (const c of cells) {
    const cw = c.w + pad * 2, ch = c.h + pad * 2;
    if (x + cw > W) { y += rowH; x = 0; rowH = 0; }
    c.x = x + pad; c.y = y + pad; x += cw; rowH = Math.max(rowH, ch);
  }
  const H = Math.ceil((y + rowH) / 4) * 4;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const rects = new Map();
  for (const c of cells) {
    g.save(); g.beginPath(); g.rect(c.x - pad, c.y - pad, c.w + pad * 2, c.h + pad * 2); g.clip();
    if (!c.img) { g.fillStyle = '#ffffff'; g.fillRect(c.x - pad, c.y - pad, c.w + pad * 2, c.h + pad * 2); }
    else for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) g.drawImage(c.img, c.x + dx * c.w, c.y + dy * c.h);
    g.restore();
    rects.set(c.img, [c.x / W, 1 - (c.y + c.h) / H, c.w / W, c.h / H]);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return { tex, rects, white: rects.get(null) };
}

// ---------- “顶点参数”材质 ----------
const ATLAS_MAP = `#ifdef USE_MAP
	vec2 uvA = vMapUv;
	vec2 cs = abs( vUR.zw );
	vec2 cuv = vUR.z < 0.0 ? clamp( uvA, 0.0, 1.0 ) : fract( uvA );
	vec4 sampledDiffuseColor = textureGrad( map, vUR.xy + cuv * cs, dFdx( uvA ) * cs, dFdy( uvA ) * cs );
	diffuseColor *= sampledDiffuseColor;
#endif`;
const UBER_DECL = 'varying vec4 vUA;\nvarying vec4 vUB;\nvarying vec4 vUC;\nvarying vec4 vUD;\n';
// ---------- 合并后仍会动的件（“活动件”）：椅子拉出、餐巾挪开、推拉门 ----------
// 合并几何里每个顶点带一个 uS：-1 = 不动；否则 uS = 种类 × 128 + 槽位。
//   种类 0：整件平移 MOV[槽位].xyz（椅子沿桌心方向拉出、门扇横移）
//   种类 1 / 2：同一块餐巾的“原位 / 挪开”两份，MOV[槽位].w < 0.5 时只显示原位那份，否则只显示挪开那份（另一份顶点收成一点）
// 槽位 0–47 = 座位，48、49 = 两扇门。只改一个 uniform 数组，不用重传几何。
const MOV_N = 52, MOV_DOOR = 48;
const MOV = Array.from({ length: MOV_N }, () => new THREE.Vector4());
const MOV_U = { value: MOV };
const MOV_DECL = `#define REST_MOV\nattribute float uS;\nuniform vec4 restMov[ ${MOV_N} ];\n`;
const MOV_CODE = `
	if ( uS > -0.5 ) {
		float kd = floor( ( uS + 0.5 ) / 128.0 );
		vec4 mv = restMov[ int( uS - kd * 128.0 + 0.5 ) ];
		if ( kd < 0.5 ) transformed += mv.xyz;
		else if ( ( kd < 1.5 ) == ( mv.w > 0.5 ) ) transformed = vec3( 0.0 );
	}`;
function movPatchVS(sh) {
  sh.uniforms.restMov = MOV_U;
  sh.vertexShader = MOV_DECL + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + MOV_CODE);
}
function uberPatch(sh, atlas, mov) {
  const C = THREE.ShaderChunk;
  if (mov) movPatchVS(sh);
  sh.vertexShader = 'attribute vec4 uA;\nattribute vec4 uB;\nattribute vec4 uC;\nattribute vec4 uD;\n' + UBER_DECL + (atlas ? 'attribute vec4 uR;\nvarying vec4 vUR;\n' : '')
    + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvUA = uA; vUB = uB; vUC = uC; vUD = uD;' + (atlas ? ' vUR = uR;' : ''));
  let f = sh.fragmentShader;
  const rep = (a, b) => { if (!f.includes(a)) console.warn('餐厅材质补丁没找到', a); f = f.replace(a, b); };
  rep('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = vUB.rgb * 4.0;');
  rep('#include <roughnessmap_fragment>', C.roughnessmap_fragment.replace('float roughnessFactor = roughness;', 'float roughnessFactor = vUA.x;'));
  rep('#include <metalnessmap_fragment>', C.metalnessmap_fragment.replace('float metalnessFactor = metalness;', 'float metalnessFactor = vUA.y;'));
  rep('#include <normal_fragment_begin>', C.normal_fragment_begin + '\n#ifdef USE_NORMALMAP_TANGENTSPACE\n\ttbn[0] *= vUA.w * 2.0 - 1.0;\n\ttbn[1] *= vUA.w * 2.0 - 1.0;\n#endif\n');
  rep('#include <lights_physical_fragment>', C.lights_physical_fragment.replace('material.clearcoat = clearcoat;', 'material.clearcoat = vUB.a;')
    .replace('material.clearcoatRoughness = clearcoatRoughness;', 'material.clearcoatRoughness = vUD.x;')
    .replace('material.sheenColor = sheenColor;', 'material.sheenColor = vUC.rgb;').replace('clamp( sheenRoughness, 0.07, 1.0 )', 'clamp( vUC.a, 0.07, 1.0 )'));
  // 接不接收阴影按顶点（vUD.y），这样“接收 / 不接收”的件也能合进同一个网格
  rep('#include <lights_fragment_begin>', C.lights_fragment_begin.split('&& receiveShadow )').join('&& receiveShadow && vUD.y > 0.5 )'));
  rep('#include <envmap_physical_pars_fragment>', C.envmap_physical_pars_fragment.split('envMapIntensity').join('( vUA.z * 4.0 )'));
  if (atlas) rep('#include <map_fragment>', ATLAS_MAP);
  sh.fragmentShader = UBER_DECL + (atlas ? 'varying vec4 vUR;\n' : '') + f;
}
function uberMat(o) {
  const r = o.ref || {};
  const m = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, vertexColors: true, roughness: 1, metalness: 0,
    map: o.atlas || r.map || null, normalMap: r.normalMap || null, normalScale: r.normalMap ? r.normalScale.clone() : new THREE.Vector2(1, 1),
    roughnessMap: r.roughnessMap || null, metalnessMap: r.metalnessMap || null, aoMap: r.aoMap || null, aoMapIntensity: r.aoMap ? r.aoMapIntensity : 1,
    clearcoat: o.cc ? 1 : 0, sheen: o.sheen ? 1 : 0, sheenColor: new THREE.Color(1, 1, 1),
    transparent: !!o.transparent, depthWrite: !o.transparent,
    side: o.dbl ? THREE.DoubleSide : THREE.FrontSide, forceSinglePass: !!o.dbl,
  });
  const atlas = !!o.atlas, mov = !!o.mov;
  m.onBeforeCompile = (sh) => uberPatch(sh, atlas, mov);
  m.customProgramCacheKey = () => 'restUber' + (atlas ? 'A' : 'P') + (mov ? 'M' : '');
  m.name = 'uber:' + o.name;
  return m;
}

// ---------- 把一个“件”转成世界坐标、带所需属性的索引几何 ----------
const u16 = (v) => Math.max(0, Math.min(65535, Math.round(v * 65535)));
function prep(it, sp) {
  const g = it.geo, P = g.attributes.position, N = g.attributes.normal, UV = g.attributes.uv, m = it.mat;
  const VC = m.vertexColors ? g.attributes.color : null;
  const n = P.count, ds = !!sp.dup && m.side === THREE.DoubleSide, nv = ds ? n * 2 : n;
  const mir = it.mtx.determinant() < 0;
  const out = new THREE.BufferGeometry();
  const pos = new Float32Array(nv * 3);
  for (let i = 0; i < n; i++) { _pv.fromBufferAttribute(P, i).applyMatrix4(it.mtx); pos[i * 3] = _pv.x; pos[i * 3 + 1] = _pv.y; pos[i * 3 + 2] = _pv.z; }
  if (ds) pos.copyWithin(n * 3, 0, n * 3);
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (sp.normal) {
    const nor = new Float32Array(nv * 3); _nm3.getNormalMatrix(it.mtx);
    for (let i = 0; i < n; i++) {
      if (N) _nv.fromBufferAttribute(N, i).applyMatrix3(_nm3).normalize(); else _nv.set(0, 1, 0);
      nor[i * 3] = _nv.x; nor[i * 3 + 1] = _nv.y; nor[i * 3 + 2] = _nv.z;
      if (ds) { nor[(n + i) * 3] = -_nv.x; nor[(n + i) * 3 + 1] = -_nv.y; nor[(n + i) * 3 + 2] = -_nv.z; }
    }
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  }
  if (sp.uv) {
    const uv = new Float32Array(nv * 2), T = sp.uv;
    for (let i = 0; i < n; i++) { const x = UV ? UV.getX(i) : 0, y = UV ? UV.getY(i) : 0; uv[i * 2] = x * T[0] + T[2]; uv[i * 2 + 1] = y * T[1] + T[3]; }
    if (ds) uv.copyWithin(n * 2, 0, n * 2);
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }
  if (sp.color === 'src') { // 原样保留顶点色（单材质合并）
    const a = g.attributes.color, k = a.itemSize, c = new Float32Array(nv * k);
    for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) c[i * k + j] = a.getComponent(i, j);
    if (ds) c.copyWithin(n * k, 0, n * k);
    out.setAttribute('color', new THREE.BufferAttribute(c, k));
  } else if (sp.color) { // 材质颜色 × 顶点色（线性空间），透明组带 alpha
    const k = sp.color, c = new Uint16Array(nv * k), mc = m.color;
    const vk = VC ? VC.itemSize : 0;
    for (let i = 0; i < n; i++) {
      c[i * k] = u16(mc.r * (VC ? VC.getX(i) : 1)); c[i * k + 1] = u16(mc.g * (VC ? VC.getY(i) : 1)); c[i * k + 2] = u16(mc.b * (VC ? VC.getZ(i) : 1));
      if (k === 4) c[i * k + 3] = u16((m.transparent ? m.opacity : 1) * (vk === 4 ? VC.getW(i) : 1));
    }
    if (ds) c.copyWithin(n * k, 0, n * k);
    out.setAttribute('color', new THREE.BufferAttribute(c, k, true));
  }
  if (sp.uber) {
    const ph = m.isMeshPhysicalMaterial;
    const A = [m.roughness, m.metalness, (m.envMapIntensity ?? 1) / 4, 1];
    const B = [m.emissive.r * m.emissiveIntensity / 4, m.emissive.g * m.emissiveIntensity / 4, m.emissive.b * m.emissiveIntensity / 4, ph ? m.clearcoat : 0];
    const Cc = ph && m.sheen > 0 ? [m.sheenColor.r * m.sheen, m.sheenColor.g * m.sheen, m.sheenColor.b * m.sheen, m.sheenRoughness] : [0, 0, 0, 1];
    const D = [ph ? m.clearcoatRoughness : 0, it.recv ? 1 : 0, 0, 0];
    for (const [name, vals] of [['uA', A], ['uB', B], ['uC', Cc], ['uD', D]]) {
      const arr = new Uint16Array(nv * 4), q = vals.map(u16);
      for (let i = 0; i < nv; i++) { arr[i * 4] = q[0]; arr[i * 4 + 1] = q[1]; arr[i * 4 + 2] = q[2]; arr[i * 4 + 3] = q[3]; }
      if (name === 'uA' && ds) for (let i = n; i < nv; i++) arr[i * 4 + 3] = 0; // 反面：切线翻转
      out.setAttribute(name, new THREE.BufferAttribute(arr, 4, true));
    }
  }
  if (sp.mov) out.setAttribute('uS', new THREE.BufferAttribute(new Int16Array(nv).fill(it.mov ?? -1), 1));
  if (sp.rect) {
    const R = sp.rect, arr = new Float32Array(nv * 4);
    for (let i = 0; i < nv; i++) { arr[i * 4] = R[0]; arr[i * 4 + 1] = R[1]; arr[i * 4 + 2] = R[2]; arr[i * 4 + 3] = R[3]; }
    out.setAttribute('uR', new THREE.BufferAttribute(arr, 4));
  }
  const src = g.index ? g.index.array : null, ni = src ? src.length : n;
  const idx = new Uint32Array(ds ? ni * 2 : ni);
  for (let t = 0, o = 0; t + 2 < ni; t += 3) {
    const a = src ? src[t] : t; let b = src ? src[t + 1] : t + 1, c = src ? src[t + 2] : t + 2;
    if (mir) { const s = b; b = c; c = s; }
    idx[o++] = a; idx[o++] = b; idx[o++] = c;
    if (ds) { idx[o++] = a + n; idx[o++] = c + n; idx[o++] = b + n; }
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}
/** 只有位置的合并几何（阴影替身 / 射线替身）；dup：双面材质的三角形再加一份反向的 */
function posGeo(list, dup, mov) {
  let nv = 0, ni = 0;
  for (const it of list) { const g = it.geo, n = g.attributes.position.count; nv += n; ni += (g.index ? g.index.count : n) * (dup && it.mat.side === THREE.DoubleSide ? 2 : 1); }
  const pos = new Float32Array(nv * 3), idx = new Uint32Array(ni), us = mov ? new Int16Array(nv) : null;
  let vo = 0, io = 0;
  for (const it of list) {
    const g = it.geo, P = g.attributes.position, n = P.count, src = g.index ? g.index.array : null, k = src ? src.length : n;
    if (us) us.fill(it.mov ?? -1, vo, vo + n);
    for (let i = 0; i < n; i++) { _pv.fromBufferAttribute(P, i).applyMatrix4(it.mtx); pos[(vo + i) * 3] = _pv.x; pos[(vo + i) * 3 + 1] = _pv.y; pos[(vo + i) * 3 + 2] = _pv.z; }
    const mir = it.mtx.determinant() < 0, d = dup && it.mat.side === THREE.DoubleSide;
    for (let t = 0; t + 2 < k; t += 3) {
      const a = (src ? src[t] : t) + vo; let b = (src ? src[t + 1] : t + 1) + vo, c = (src ? src[t + 2] : t + 2) + vo;
      if (mir) { const s = b; b = c; c = s; }
      idx[io++] = a; idx[io++] = b; idx[io++] = c;
      if (d) { idx[io++] = a; idx[io++] = c; idx[io++] = b; }
    }
    vo += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setIndex(new THREE.BufferAttribute(idx.subarray(0, io), 1));
  if (us) out.setAttribute('uS', new THREE.BufferAttribute(us, 1));
  out.computeBoundingSphere(); out.computeBoundingBox();
  return out;
}
/** 阴影替身里有活动件（椅子）时用的深度材质：和合并网格同一段顶点位移 */
let movDepthMat = null;
function movDepth() {
  if (movDepthMat) return movDepthMat;
  movDepthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  movDepthMat.onBeforeCompile = movPatchVS;
  movDepthMat.customProgramCacheKey = () => 'restMovDepth';
  return movDepthMat;
}
/** 多材质网格按 group 拆成几块（非索引） */
function splitGroups(g, mats) {
  const ng = g.index ? g.toNonIndexed() : g, out = [];
  for (const gr of g.groups) {
    const m = mats[gr.materialIndex]; if (!m) continue;
    const sub = new THREE.BufferGeometry();
    const end = Math.min(gr.start + gr.count, ng.attributes.position.count);
    for (const k of Object.keys(ng.attributes)) { const a = ng.attributes[k]; sub.setAttribute(k, new THREE.BufferAttribute(a.array.slice(gr.start * a.itemSize, end * a.itemSize), a.itemSize, a.normalized)); }
    out.push([sub, m]);
  }
  return out;
}

// ---------- 手机：从餐厅外面（泳池甲板、船头、海上）看时的简化版 ----------
// 隔着玻璃前墙看，整间餐厅原本要画 20 多个合并网格（每种贴图组合一个），手机上每次绘制都很贵。
// 简化版把所有不透明的件合成两个网格（单面 / 双面各一个）：贴图换成颜色写进顶点（平铺的贴图取平均色，
// 模型自己的贴图按顶点取色），粗糙度 / 金属度 / 自发光 / 接不接收阴影也写进顶点；法线贴图、清漆这些细节省掉。
// 半径 < 6cm 的小件（刀叉、小食物）不进简化版。活动件（椅子、门、餐巾）照样跟着 MOV 动。
const LOD = { meshes: [], full: [], on: null, verts: 0, force: undefined };   // on=null：启动预热时两套都画一遍（着色器按真实灯光编译好）
const URLP_LOD = new URLSearchParams(location.search).get('rlod') !== '0';   // ?rlod=0 关闭（对比用）
// 简化版在后台分帧做（见 lod.js 的 lodJob），做好之前一直用原样；材质先挂两个小网格让预热编译好
function buildLOD(items, root, full) {
  const list = items.filter((it) => !it.shadowOnly && !it.failed && !it.local);
  for (const me of lodWarmMeshes(movPatchVS, 'restaurant-lod')) root.add(me);
  lodJob('restaurant-lod', bakeLODGen(list, { name: 'restaurant-lod', patchVS: movPatchVS, minR: 0.06 }), (meshes) => {
    if (!meshes || !meshes.length || !root.parent) return;
    for (const me of meshes) { me.userData.noBatch = true; me.visible = !!LOD.on; root.add(me); me.updateMatrixWorld(true); LOD.meshes.push(me); LOD.verts += me.userData.verts; }
    LOD.full.push(...full);
  });
}
/** 手机：镜头在餐厅外面、离玻璃前墙 4m 以上 → 简化版；进来 / 走近玻璃 → 原样 */
function lodWanted() {
  if (!LOD.meshes.length) return false;
  if (LOD.force !== undefined) return LOD.force;   // 调试：__restaurant.lod.force = true / false
  const p = camera.position;
  const inside = Math.abs(p.x) < XO + 0.3 && p.y > Y0 - 0.6 && p.y < YC + 0.3 && p.z > ZF - (LOD.on ? 3.6 : 4.0);
  return !inside;
}
function setLOD(on) {
  if (on === LOD.on) return;
  LOD.on = on;
  for (const m of LOD.meshes) m.visible = on;
  for (const m of LOD.full) m.visible = !on;
}

// ---------- 阴影替身：材质平时不可见，只在阴影贴图渲染期间打开 ----------
function shadowProxyMat() {
  const sm = renderer.shadowMap;
  if (!sm.__restaurantMats) {
    sm.__restaurantMats = [];
    const orig = sm.render;
    sm.render = function (lights, sc, cam) {
      const will = this.enabled && (this.autoUpdate || this.needsUpdate) && lights && lights.length > 0;
      if (!will) return orig.call(this, lights, sc, cam);
      for (const m of this.__restaurantMats) m.visible = true;
      try { return orig.call(this, lights, sc, cam); } finally { for (const m of this.__restaurantMats) m.visible = false; }
    };
  }
  const m = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, name: 'restaurantShadowProxy' });
  m.visible = false; sm.__restaurantMats.push(m);
  return m;
}
const RAY_MATS = {};
const rayMat = (side) => RAY_MATS[side] || (RAY_MATS[side] = Object.assign(new THREE.MeshBasicMaterial({ side, name: 'restaurantRayProxy' }), { visible: false }));

/** 活动件编号：InstancedMesh 用 userData.movOf(i)，普通网格往上找 userData.mov（到 root 为止）；-1 = 不动 */
function movCode(o, i, root) {
  if (o.isInstancedMesh && o.userData.movOf) return o.userData.movOf(i);
  for (let p = o; p && p !== root; p = p.parent) if (p.userData.mov !== undefined) return p.userData.mov;
  return -1;
}
/**
 * opt.local：root 自己会动（服务员托盘、厨师帽……）——合并到 root 的局部坐标，替身也挂在 root 下跟着走；不做射线替身
 */
function bake(root, opt = {}) {
  UBER_ON = !!renderer.capabilities.isWebGL2;
  root.updateMatrixWorld(true);
  const inv = opt.local ? root.matrixWorld.clone().invert() : null;
  const items = [], removed = [];
  root.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh) return;
    for (let p = o; p && p !== root; p = p.parent) if (p.userData.keep || !p.visible) return;
    const g = o.geometry;
    if (!g || !g.attributes.position || (g.morphAttributes && g.morphAttributes.position)) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (!g.attributes.normal && mats.some((m) => !m.isMeshBasicMaterial)) return;
    if (o.isInstancedMesh && o.instanceColor) return;
    let parts;
    if (Array.isArray(o.material)) { if (!g.groups.length) return; parts = splitGroups(g, o.material); } else parts = [[g, o.material]];
    const mtxs = [];
    if (o.isInstancedMesh) for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, _im4); mtxs.push(o.matrixWorld.clone().multiply(_im4)); }
    else mtxs.push(o.matrixWorld.clone());
    if (inv) for (const m of mtxs) m.premultiply(inv);
    mtxs.forEach((mtx, i) => {
      const mv = movCode(o, i, root);
      for (const [geo, mat] of parts) items.push({ geo, mat, mtx, recv: !!o.receiveShadow, cast: !!o.castShadow, ro: o.renderOrder || 0, walk: !inv && !!o.userData.walk, cam: !inv && !!o.userData.cam, order: items.length, src: o, mov: mv >= 0 ? mv : undefined, local: !!inv, shadowOnly: !!o.userData.shadowOnly });
    });
    removed.push(o);
  });
  // 归组
  const groups = new Map();
  const put = (k, it) => { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); };
  for (const it of items) if (!it.shadowOnly) put(groupKey(it), it); // 只投影的替身件（简化椅子）不进可见网格
  for (const [k, list] of [...groups]) {
    if (k[0] !== 'P') continue;
    const ref = list[0].mat, bad = [];
    for (const it of list) { it.uvT = uvRemap(it.mat, ref); if (!it.uvT) bad.push(it); }
    if (bad.length) { groups.set(k, list.filter((it) => it.uvT)); for (const it of bad) put(`O|${it.mat.uuid}|${it.recv ? 'r' : 'n'}|${it.ro}`, it); }
  }
  const distinct = (list) => new Set(list.map((it) => it.mat)).size;
  const hasMov = (list) => list.some((it) => it.mov !== undefined);
  // 活动件只能走“顶点参数”材质（A / P / T 组），落到别的组里就当静态件处理会出错：保留原网格
  for (const [k, list] of groups) if (!'APT'.includes(k[0]) && hasMov(list)) { console.warn('餐厅活动件不能合并', k); for (const it of list) it.failed = true; groups.set(k, []); }
  // 画布贴图图集（只收进“确实要和别的材质合并”的 A 组里的贴图）
  const imgs = new Set();
  for (const [k, list] of groups) if (k[0] === 'A' && (distinct(list) > 1 || hasMov(list))) for (const it of list) if (it.mat.map) imgs.add(it.mat.map.image);
  const atlas = imgs.size ? buildAtlas(imgs, 8, true) : null;
  const signImgs = new Set();
  for (const [k, list] of groups) if (k[0] === 'G' && list.length > 1) for (const it of list) signImgs.add(it.mat.map.image);
  const signAtlas = signImgs.size ? buildAtlas(signImgs, 16, false) : null;
  let nMesh = 0;
  const made = [];
  const addMesh = (geos, mat, list, ro) => {
    const g = mergeGeometries(geos, false); geos.forEach((x) => x.dispose());
    if (!g) throw new Error('合并失败 ' + mat.name);
    g.computeBoundingSphere(); g.computeBoundingBox();
    const me = new THREE.Mesh(g, mat);
    me.receiveShadow = mat.name.startsWith('uber:') || list[0].recv; me.castShadow = false; // 顶点参数材质：接收与否在顶点里 me.renderOrder = ro ?? list[0].ro;
    me.matrixAutoUpdate = false; me.name = 'baked:' + (mat.name || mat.type);
    root.add(me); nMesh++; made.push(me);
    return me;
  };
  for (const [k, list0] of groups) {
    if (!list0.length) continue;
    const list = list0.slice().sort((a, b) => a.ro - b.ro || a.order - b.order);
    const type = k[0], m0 = list[0].mat, mov = hasMov(list), dbl = k.endsWith('|d');
    try {
      const sameRecv = list.every((it) => it.recv === list[0].recv);
      if (type === 'O' || (distinct(list) === 1 && type !== 'G' && !mov && sameRecv)) {
        const hasMap = MAP_SLOTS.some((s) => m0[s]);
        const sp = { normal: !!list[0].geo.attributes.normal && !m0.isMeshBasicMaterial || !!m0.normalMap, uv: hasMap ? [1, 1, 0, 0] : null, color: m0.vertexColors && list[0].geo.attributes.color ? 'src' : 0 };
        if (sp.color === 'src' && list.some((it) => !it.geo.attributes.color || it.geo.attributes.color.itemSize !== list[0].geo.attributes.color.itemSize)) sp.color = 0;
        addMesh(list.map((it) => prep(it, sp)), m0, list);
      } else if (type === 'B') {
        const mat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: m0.toneMapped, fog: m0.fog, name: 'bakedBasic' });
        addMesh(list.map((it) => prep(it, { color: 3, dup: true })), mat, list);
      } else if (type === 'G') {
        const mat = new THREE.MeshBasicMaterial({ map: signAtlas.tex, transparent: true, toneMapped: m0.toneMapped, depthWrite: m0.depthWrite, opacity: m0.opacity, color: m0.color.clone(), name: 'signAtlas' });
        addMesh(list.map((it) => { const R = signAtlas.rects.get(it.mat.map.image); return prep(it, { uv: [R[2], R[3], R[0], R[1]] }); }), mat, list);
      } else {
        const cc = list.some((it) => it.mat.isMeshPhysicalMaterial && it.mat.clearcoat > 0), sheen = list.some((it) => it.mat.isMeshPhysicalMaterial && it.mat.sheen > 0);
        if (type === 'A') {
          const mapped = !!atlas && list.some((it) => it.mat.map);
          const mat = uberMat({ atlas: mapped ? atlas.tex : null, cc, sheen, mov, dbl, name: k });
          addMesh(list.map((it) => {
            if (!mapped) return prep(it, { normal: true, color: 3, uber: true, dup: !dbl, mov });
            const t = it.mat.map, R = t ? atlas.rects.get(t.image) : atlas.white;
            const T = t ? [t.repeat.x, t.repeat.y, t.offset.x, t.offset.y] : [0, 0, 0, 0];
            let clampIt = !t;
            if (t) { const [a, b, c, d] = uvRange(it.geo); const x0 = a * T[0] + T[2], x1 = b * T[0] + T[2], y0 = c * T[1] + T[3], y1 = d * T[1] + T[3]; clampIt = Math.min(x0, x1) >= -1e-4 && Math.max(x0, x1) <= 1 + 1e-4 && Math.min(y0, y1) >= -1e-4 && Math.max(y0, y1) <= 1 + 1e-4; }
            return prep(it, { normal: true, uv: T, color: 3, uber: true, dup: !dbl, mov, rect: [R[0], R[1], clampIt ? -R[2] : R[2], R[3]] });
          }), mat, list);
        } else if (type === 'T') {
          const mat = uberMat({ transparent: true, cc, sheen, mov, dbl, name: k });
          addMesh(list.map((it) => prep(it, { normal: true, color: 4, uber: true, dup: !dbl, mov })), mat, list, k.startsWith('T|hi') ? 2 : 0);
        } else { // P
          const mat = uberMat({ ref: m0, cc, sheen, mov, dbl, name: k });
          addMesh(list.map((it) => prep(it, { normal: true, uv: it.uvT, color: 3, uber: true, dup: !dbl, mov })), mat, list);
        }
      }
    } catch (e) {
      console.warn('餐厅合并失败，保留原网格', k, e);
      for (const it of list) it.failed = true;
    }
  }

  if (opt.lod && !HIGH && URLP_LOD) {
    try {
      // 会被简化版替换的整件（不透明的合并网格）不进合批：切换时整件开关
      const full = made.filter((me) => !me.material.transparent);
      for (const me of full) me.userData.noBatch = true;
      buildLOD(items, root, full);
    } catch (e) { console.warn('餐厅简化版失败', e); }
  }
  // 阴影替身（所有静态投影物 → 一个只有位置的网格）
  const failedSrc0 = new Set(items.filter((it) => it.failed).map((it) => it.src));
  // 和 main.js 的 pruneShadowCasters 同一规则：普通网格包围球半径 < 0.3 m 的小件本来就不投影（实例化的照旧投影）
  const bigEnough = (it) => { if (it.src.isInstancedMesh) return true; const g = it.geo; if (!g.boundingSphere) g.computeBoundingSphere(); return g.boundingSphere.radius * it.mtx.getMaxScaleOnAxis() >= 0.3; };
  const casters = items.filter((it) => it.cast && !failedSrc0.has(it.src) && bigEnough(it));
  if (casters.length) {
    const cm = hasMov(casters);
    const sh = new THREE.Mesh(posGeo(casters, true, cm), shadowProxyMat());
    if (cm) sh.customDepthMaterial = movDepth();
    sh.castShadow = true; sh.receiveShadow = false; sh.matrixAutoUpdate = false; sh.name = (opt.name || 'restaurant') + '-shadow-proxy';
    root.add(sh);
  }
  // 射线替身：可站立 / 挡镜头
  const walk = items.filter((it) => it.walk), camF = items.filter((it) => it.cam && it.mat.side !== THREE.DoubleSide), camD = items.filter((it) => it.cam && it.mat.side === THREE.DoubleSide);
  if (inv) walk.length = camF.length = camD.length = 0;
  for (const [list, side, reg] of [[walk, THREE.FrontSide, world.walkables], [camF, THREE.FrontSide, world.camBlockers], [camD, THREE.DoubleSide, world.camBlockers]]) {
    if (!list.length) continue;
    const me = new THREE.Mesh(posGeo(list, false), rayMat(side)); me.matrixAutoUpdate = false; me.name = 'restaurant-ray-proxy';
    me.castShadow = false; me.receiveShadow = false; root.add(me); reg.push(me);
  }
  // 合并失败的组：原网格整个保留（连同它自己的投影）
  const failedSrc = new Set(); for (const it of items) if (it.failed) failedSrc.add(it.src);
  for (const o of removed) if (!failedSrc.has(o)) o.parent && o.parent.remove(o);
  const empties = []; root.traverse((o) => { if (o !== root && !o.isMesh && o.children.length === 0 && !o.isLight) empties.push(o); });
  for (const o of empties) o.parent && o.parent.remove(o);
  return { items: items.length, meshes: nMesh, groups: groups.size };
}


// ---------- 材质 ----------
const M = {};
function physFrom(base, o) {
  return new THREE.MeshPhysicalMaterial({ map: base.map, normalMap: base.normalMap, normalScale: base.normalScale, roughnessMap: base.roughnessMap, color: base.color.clone(), roughness: 0.7, metalness: 0, ...o });
}
function noiseTex(w, h, fn, o) { return canvasTex(w, h, fn, o); }
function makeMaterials() {
  M.floor = physFrom(pbr('floorwood', { tile: 2.6 }), { roughness: 0.55, clearcoat: 0.6, clearcoatRoughness: 0.16 });
  const carpetN = pbr('carpet', { tile: 0.5 });
  const carpetTex = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#1d2b45'; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(201,164,92,0.55)'; g.lineWidth = 6;
    g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w, h / 2); g.lineTo(w / 2, h); g.lineTo(0, h / 2); g.closePath(); g.stroke();
    g.lineWidth = 2; g.strokeStyle = 'rgba(201,164,92,0.35)';
    g.beginPath(); g.moveTo(w / 2, 40); g.lineTo(w - 40, h / 2); g.lineTo(w / 2, h - 40); g.lineTo(40, h / 2); g.closePath(); g.stroke();
    const rose = (cx, cy, r) => {
      g.fillStyle = 'rgba(201,164,92,0.75)';
      for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; g.beginPath(); g.ellipse(cx + Math.cos(a) * r * 0.5, cy + Math.sin(a) * r * 0.5, r * 0.42, r * 0.16, a, 0, TAU); g.fill(); }
      g.fillStyle = '#8a2f2f'; g.beginPath(); g.arc(cx, cy, r * 0.25, 0, TAU); g.fill();
      g.fillStyle = 'rgba(201,164,92,0.9)'; g.beginPath(); g.arc(cx, cy, r * 0.1, 0, TAU); g.fill();
    };
    rose(w / 2, h / 2, 70); rose(0, 0, 50); rose(w, 0, 50); rose(0, h, 50); rose(w, h, 50);
    for (let i = 0; i < 2500; i++) { g.fillStyle = `rgba(255,255,255,${Math.random() * 0.04})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
  });
  carpetTex.repeat.set(1 / 2.2, 1 / 2.2);
  M.carpet = new THREE.MeshStandardMaterial({ map: carpetTex, normalMap: carpetN.normalMap, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 1 });
  const borderTex = canvasTex(512, 64, (g, w, h) => {
    g.fillStyle = '#7a2a2a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#c9a45c'; g.fillRect(0, 6, w, 4); g.fillRect(0, h - 10, w, 4);
    for (let x = 0; x < w; x += 32) { g.beginPath(); g.moveTo(x, h / 2); g.lineTo(x + 16, 16); g.lineTo(x + 32, h / 2); g.lineTo(x + 16, h - 16); g.closePath(); g.fill(); }
  });
  borderTex.repeat.set(1 / 1.6, 1 / 0.2);
  M.carpetBorder = new THREE.MeshStandardMaterial({ map: borderTex, normalMap: carpetN.normalMap, roughness: 1 });
  // 墙纸：香槟色暗纹
  const damask = canvasTex(256, 384, (g, w, h) => {
    g.fillStyle = '#e8dcc3'; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(160,130,80,0.18)';
    const motif = (cx, cy, s) => {
      g.beginPath(); g.ellipse(cx, cy, s * 0.22, s * 0.45, 0, 0, TAU); g.fill();
      for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(cx + sx * s * 0.32, cy + s * 0.08, s * 0.24, s * 0.1, sx * 0.7, 0, TAU); g.fill(); g.beginPath(); g.ellipse(cx + sx * s * 0.25, cy - s * 0.3, s * 0.16, s * 0.07, -sx * 0.6, 0, TAU); g.fill(); }
      g.beginPath(); g.arc(cx, cy - s * 0.55, s * 0.07, 0, TAU); g.fill(); g.beginPath(); g.arc(cx, cy + s * 0.55, s * 0.07, 0, TAU); g.fill();
    };
    motif(w / 2, h / 2, 150); motif(0, 0, 150); motif(w, 0, 150); motif(0, h, 150); motif(w, h, 150);
    for (let i = 0; i < 1500; i++) { g.fillStyle = `rgba(90,70,40,${Math.random() * 0.04})`; g.fillRect(Math.random() * w, Math.random() * h, 1, 3); }
  });
  damask.repeat.set(1 / 0.7, 1 / 1.05);
  const lin = pbr('linen', { tile: 0.6 });
  M.wallpaper = new THREE.MeshStandardMaterial({ map: damask, normalMap: lin.normalMap, normalScale: new THREE.Vector2(0.35, 0.35), roughness: 0.9 });
  M.panel = physFrom(pbr('wallpanel', { tile: 2.1, color: 0x9a7a5c }), { roughness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.3 });
  M.lacq = physFrom(pbr('darkwood', { tile: 1 }), { roughness: 0.5, clearcoat: 0.8, clearcoatRoughness: 0.12 });
  M.dark = pbr('darkwood', { tile: 1, roughness: 0.75 });
  M.ceiling = pbr('plaster', { color: 0xfff8ec, tile: 3, roughness: 1, emissive: 0x3a3126 });
  M.beam = pbr('plaster', { color: 0xf1ebdf, tile: 2, roughness: 0.95, emissive: 0x231f1a });
  M.white = mat(0xf4f3ef, { roughness: 0.4, metalness: 0.05 });
  M.gold = mat(0xc9a25a, { metalness: 1, roughness: 0.32 });
  M.goldPol = mat(0xe3c07a, { metalness: 1, roughness: 0.16 });
  M.brass = pbr('metal', { color: 0xd8b26a, metalness: 1, roughness: 0.38, tile: 1 });
  M.steel = pbr('metal', { color: 0xe8eaec, metalness: 1, roughness: 0.22, tile: 0.6 });
  M.steelDS = M.steel.clone(); M.steelDS.side = THREE.DoubleSide;
  M.steelDark = mat(0x3a3c40, { metalness: 0.8, roughness: 0.35 });
  M.bronze = mat(0x3a2e24, { metalness: 0.75, roughness: 0.35 });
  M.black = mat(0x111214, { roughness: 0.45 });
  M.marble = physFrom(pbr('marble', { tile: 1.6 }), { roughness: 0.28, clearcoat: 0.6, clearcoatRoughness: 0.08 });
  M.marbleDark = physFrom(pbr('marbledark', { tile: 1.6 }), { roughness: 0.25, clearcoat: 0.7, clearcoatRoughness: 0.08 });
  M.marbleFloor = pbr('marble', { tile: 1.4, roughness: 0.35 });
  M.onyx = (() => { const b = pbr('marble', { tile: 2.2, color: 0xffd8a0 }); return new THREE.MeshStandardMaterial({ map: b.map, color: 0xffcf96, emissive: 0xffb466, emissiveMap: b.map, emissiveIntensity: 0.85, roughness: 0.25 }); })();
  M.glass = new THREE.MeshPhysicalMaterial({ color: 0xd9eef4, transparent: true, opacity: 0.14, roughness: 0.03, metalness: 0, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.6 });
  M.guard = new THREE.MeshPhysicalMaterial({ color: 0xeaf6f8, transparent: true, opacity: 0.18, roughness: 0.02, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 2.0 });
  M.crystal = new THREE.MeshPhysicalMaterial({ color: 0xf4fbff, transparent: true, opacity: 0.32, roughness: 0.02, metalness: 0, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 2.2, clearcoat: 1 });
  M.porcelain = new THREE.MeshPhysicalMaterial({ color: 0xfbfaf6, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 });
  M.cloth = new THREE.MeshPhysicalMaterial({ map: pbr('linen', { tile: 0.35 }).map, normalMap: pbr('linen', { tile: 0.35 }).normalMap, normalScale: new THREE.Vector2(0.5, 0.5), color: 0xffffff, roughness: 0.85, sheen: 0.6, sheenColor: new THREE.Color(0xffffff), sheenRoughness: 0.6 });
  M.napkin = new THREE.MeshPhysicalMaterial({ color: 0x1f3a5a, roughness: 0.85, sheen: 0.5, sheenColor: new THREE.Color(0x8aa0c0) });
  M.velvet = new THREE.MeshPhysicalMaterial({ color: 0x1d4a4f, roughness: 0.9, sheen: 1, sheenColor: new THREE.Color(0x6fb3b0), sheenRoughness: 0.5, side: THREE.DoubleSide });
  M.sheer = new THREE.MeshStandardMaterial({ color: 0xf7f2e8, transparent: true, opacity: 0.45, roughness: 1, side: THREE.DoubleSide, depthWrite: false });
  M.lampShade = new THREE.MeshStandardMaterial({ color: 0xf6ead2, emissive: 0xffc683, emissiveIntensity: 0.55, roughness: 0.9, side: THREE.DoubleSide });
  M.lampGlow = new THREE.MeshBasicMaterial({ color: 0xfff1d6, toneMapped: false });
  M.cove = new THREE.MeshBasicMaterial({ color: 0xffd9a8, toneMapped: false });
  M.flame = new THREE.MeshBasicMaterial({ color: 0xffc46b, toneMapped: false });
  M.blueFlame = new THREE.MeshBasicMaterial({ color: 0x5aa8ff, transparent: true, opacity: 0.85, toneMapped: false });
  M.heatLamp = new THREE.MeshBasicMaterial({ color: 0xff7a2a, toneMapped: false });
  M.candle = new THREE.MeshPhysicalMaterial({ color: 0xfff6e6, roughness: 0.5, transmission: 0, emissive: 0x3a2410 });
  M.leaf = mat(0x3d6b35, { roughness: 0.7, side: THREE.DoubleSide });
  M.leaf2 = mat(0x5f8a3e, { roughness: 0.7, side: THREE.DoubleSide });
  M.soil = mat(0x2f2219, { roughness: 1 });
  M.water = new THREE.MeshPhysicalMaterial({ color: 0xcfeef5, transparent: true, opacity: 0.42, roughness: 0.02, depthWrite: false, envMapIntensity: 1.5 });
  M.wine = new THREE.MeshPhysicalMaterial({ color: 0x6a0d1c, transparent: true, opacity: 0.88, roughness: 0.05, clearcoat: 1 });
  M.extWhite = mat(0xf2f1ec, { roughness: 0.4, metalness: 0.05 });
  M.wicker = (() => { const t = canvasTex(256, 128, (g, w, h) => { g.fillStyle = '#8a5f30'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 8) for (let x = 0; x < w; x += 16) { const o = (y / 8) % 2 ? 8 : 0; g.fillStyle = '#c08a4a'; g.beginPath(); g.ellipse(x + o + 8, y + 4, 7, 3.2, 0, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,230,180,0.25)'; g.fillRect(x + o + 4, y + 2, 7, 1); } }); t.repeat.set(4, 2); return new THREE.MeshStandardMaterial({ map: t, roughness: 0.9 }); })();
  M.slate = mat(0x2a2d30, { roughness: 0.8 });
  M.board = pbr('teak', { tile: 0.6, color: 0xd8a878, roughness: 0.6 });
  M.juice = new THREE.MeshPhysicalMaterial({ color: 0xf7a21b, transparent: true, opacity: 0.88, roughness: 0.1, clearcoat: 1 });
}

// ---------- 食物 ----------
const F = {};
function foodMats() {
  const stripe = (c1, c2, n = 6, angle = 0.5) => canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = c1; g.fillRect(0, 0, w, h);
    g.save(); g.translate(w / 2, h / 2); g.rotate(angle); g.fillStyle = c2;
    for (let i = -n; i <= n; i++) { g.beginPath(); g.ellipse(i * (w / n), 0, w / n * 0.16, h, 0, 0, TAU); g.fill(); }
    g.restore();
  });
  const phys = (o) => new THREE.MeshPhysicalMaterial({ roughness: 0.5, ...o });
  F.crust = phys({ map: canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#5b2d15'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(${30 + Math.random() * 60},${10 + Math.random() * 20},5,${Math.random() * 0.5})`; g.fillRect(Math.random() * w, Math.random() * h, 3, 3); }
    g.strokeStyle = 'rgba(20,8,2,0.85)'; g.lineWidth = 7;
    for (let i = -3; i < 6; i++) { g.beginPath(); g.moveTo(i * 26, 0); g.lineTo(i * 26 + 70, h); g.stroke(); }
  }), roughness: 0.55, clearcoat: 0.45, clearcoatRoughness: 0.3 });
  F.crust.map.repeat.set(7, 7);
  F.beefCut = phys({ map: canvasTex(128, 64, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#4a220f'); gr.addColorStop(0.12, '#9a3b2c'); gr.addColorStop(0.35, '#d4706a'); gr.addColorStop(0.65, '#d4706a'); gr.addColorStop(0.88, '#9a3b2c'); gr.addColorStop(1, '#4a220f');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 60; i++) { g.fillStyle = 'rgba(255,220,210,0.25)'; g.fillRect(Math.random() * w, h * 0.3 + Math.random() * h * 0.4, 6, 1); }
  }), roughness: 0.45, clearcoat: 0.5 });
  F.asparagus = mat(0x5f8f2f, { roughness: 0.55 });
  F.aspTip = mat(0x45702a, { roughness: 0.7 });
  F.mash = phys({ color: 0xf2e2b4, roughness: 0.75 });
  F.butter = phys({ color: 0xf7e08a, roughness: 0.35, clearcoat: 0.5 });
  F.tomato = phys({ color: 0xd3261a, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 });
  F.sauceBrown = phys({ color: 0x3d1a0c, roughness: 0.15, clearcoat: 1 });
  F.rice = phys({ map: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#efeae0'; g.fillRect(0, 0, w, h); for (let i = 0; i < 260; i++) { g.fillStyle = Math.random() < 0.5 ? '#ffffff' : '#ddd6c8'; g.beginPath(); g.ellipse(Math.random() * w, Math.random() * h, 5, 2.4, Math.random() * 3, 0, TAU); g.fill(); } }), roughness: 0.7 });
  F.rice.map.repeat.set(12, 12);
  F.salmon = phys({ map: stripe('#f27a45', '#ffd8c0', 5, 0.6), roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.15 });
  F.tuna = phys({ map: stripe('#a51f2d', '#c8505a', 6, 0.55), roughness: 0.3, clearcoat: 0.7 });
  F.tamago = phys({ color: 0xf2c232, roughness: 0.55 });
  F.shrimpN = phys({ map: stripe('#ff8a5c', '#fff1e6', 4, 0), roughness: 0.35, clearcoat: 0.6 });
  F.nori = mat(0x172117, { roughness: 0.55 });
  const roll = (center) => canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#172117'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#f2eee6'; g.beginPath(); g.arc(w / 2, h / 2, w * 0.44, 0, TAU); g.fill();
    for (let i = 0; i < 70; i++) { const a = Math.random() * TAU, r = Math.random() * w * 0.42; g.fillStyle = '#d9d2c4'; g.beginPath(); g.ellipse(w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r, 4, 2, a, 0, TAU); g.fill(); }
    g.fillStyle = center; g.beginPath(); g.arc(w / 2, h / 2, w * 0.17, 0, TAU); g.fill();
  });
  F.makiS = [F.nori, phys({ map: roll('#f27a45'), roughness: 0.6 }), F.nori];
  F.makiC = [F.nori, phys({ map: roll('#5d9a3a'), roughness: 0.6 }), F.nori];
  F.wasabi = phys({ color: 0x8cbf3e, roughness: 0.6 });
  F.ginger = phys({ color: 0xf6b9a6, roughness: 0.3, transparent: true, opacity: 0.9, clearcoat: 0.8 });
  F.pasta = phys({ color: 0xf0c56a, roughness: 0.45, clearcoat: 0.35 });
  F.sauce = phys({ color: 0xb3301c, roughness: 0.25, clearcoat: 0.8 });
  F.basil = mat(0x2d7a33, { roughness: 0.5, side: THREE.DoubleSide });
  F.parm = mat(0xf3e8c6, { roughness: 0.7 });
  F.clam = phys({ color: 0x3a302a, roughness: 0.35, clearcoat: 0.6 });
  F.clamIn = mat(0xe8d6b8, { roughness: 0.5 });
  F.lettuce = mat(0x80b548, { roughness: 0.55, side: THREE.DoubleSide });
  F.lettuce2 = mat(0x4f8a2b, { roughness: 0.55, side: THREE.DoubleSide });
  F.radicchio = mat(0x7a2550, { roughness: 0.5, side: THREE.DoubleSide });
  F.cucumber = [mat(0x2f5a1e, { roughness: 0.5 }), new THREE.MeshStandardMaterial({ map: canvasTex(64, 64, (g, w, h) => { g.fillStyle = '#2f5a1e'; g.fillRect(0, 0, w, h); g.fillStyle = '#cfe3a2'; g.beginPath(); g.arc(w / 2, h / 2, w * 0.45, 0, TAU); g.fill(); g.fillStyle = '#e9f2c9'; g.beginPath(); g.arc(w / 2, h / 2, w * 0.25, 0, TAU); g.fill(); g.fillStyle = '#b9d27f'; for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; g.beginPath(); g.ellipse(w / 2 + Math.cos(a) * w * 0.15, h / 2 + Math.sin(a) * w * 0.15, 3, 1.6, a, 0, TAU); g.fill(); } }), roughness: 0.4 })];
  F.cucumber.push(F.cucumber[1]);
  F.crouton = phys({ color: 0xc78d3b, roughness: 0.8 });
  F.carrot = mat(0xef7d22, { roughness: 0.5 });
  F.corn = phys({ color: 0xf5c518, roughness: 0.4, clearcoat: 0.4 });
  F.dressing = phys({ color: 0xf4efe0, roughness: 0.3, clearcoat: 0.6 });
  F.pastry = phys({ map: canvasTex(64, 64, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#9a5a1f'); gr.addColorStop(0.5, '#d29a48'); gr.addColorStop(1, '#9a5a1f'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }), roughness: 0.45, clearcoat: 0.55, clearcoatRoughness: 0.25 });
  F.crustBread = phys({ color: 0xb87333, roughness: 0.75 });
  F.crumb = [F.crustBread, new THREE.MeshStandardMaterial({ map: canvasTex(64, 64, (g, w, h) => { g.fillStyle = '#9a5a26'; g.fillRect(0, 0, w, h); g.fillStyle = '#f1dcae'; g.beginPath(); g.arc(w / 2, h / 2, w * 0.44, 0, TAU); g.fill(); for (let i = 0; i < 40; i++) { g.fillStyle = 'rgba(180,140,80,0.6)'; g.beginPath(); g.arc(w / 2 + (Math.random() - 0.5) * w * 0.7, h / 2 + (Math.random() - 0.5) * h * 0.7, Math.random() * 3 + 1, 0, TAU); g.fill(); } }), roughness: 0.9 })];
  F.crumb.push(F.crumb[1]);
  F.roll = phys({ color: 0xc8863e, roughness: 0.4, clearcoat: 0.6 });
  F.melon = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.4, clearcoat: 0.5 });
  F.seed = mat(0x1a1210, { roughness: 0.3 });
  F.grape = phys({ color: 0x4b1d52, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1 });
  F.grapeG = phys({ color: 0xa6c24f, roughness: 0.25, clearcoat: 1 });
  const radial = (rim, flesh, seg, seeds) => canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = rim; g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff7e0'; g.beginPath(); g.arc(w / 2, h / 2, w * 0.46, 0, TAU); g.fill();
    for (let k = 0; k < seg; k++) { const a0 = k / seg * TAU + 0.04, a1 = (k + 1) / seg * TAU - 0.04; g.fillStyle = flesh; g.beginPath(); g.moveTo(w / 2, h / 2); g.arc(w / 2, h / 2, w * 0.42, a0, a1); g.closePath(); g.fill(); }
    if (seeds) { g.fillStyle = '#f4f2dc'; g.beginPath(); g.arc(w / 2, h / 2, w * 0.1, 0, TAU); g.fill(); g.fillStyle = '#151008'; for (let k = 0; k < 28; k++) { const a = k / 28 * TAU; g.beginPath(); g.ellipse(w / 2 + Math.cos(a) * w * 0.17, h / 2 + Math.sin(a) * w * 0.17, 3, 1.3, a, 0, TAU); g.fill(); } }
  });
  F.orange = [mat(0xf08c1c, { roughness: 0.6 }), new THREE.MeshPhysicalMaterial({ map: radial('#f08c1c', '#f7a531', 10, false), roughness: 0.3, clearcoat: 0.8 })];
  F.orange.push(F.orange[1]);
  F.kiwi = [mat(0x7b5a35, { roughness: 0.9 }), new THREE.MeshPhysicalMaterial({ map: radial('#6d8a2a', '#8fb43a', 1, true), roughness: 0.3, clearcoat: 0.8 })];
  F.kiwi.push(F.kiwi[1]);
  F.straw = phys({ map: canvasTex(64, 64, (g, w, h) => { g.fillStyle = '#d0141e'; g.fillRect(0, 0, w, h); g.fillStyle = '#f5d96b'; for (let y = 3; y < h; y += 7) for (let x = (y % 14) ? 2 : 5; x < w; x += 7) { g.beginPath(); g.ellipse(x, y, 1.2, 1.8, 0, 0, TAU); g.fill(); } }), roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1 });
  F.calyx = mat(0x3c7a2a, { roughness: 0.6, side: THREE.DoubleSide });
  F.cake = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.6, clearcoat: 0.15 });
  F.cream = phys({ color: 0xfffaf0, roughness: 0.5 });
  F.choco = phys({ color: 0x3b2116, roughness: 0.35, clearcoat: 0.5 });
  F.cocoa = mat(0x4a2a1a, { roughness: 1 });
  F.mint = mat(0x3f9a45, { roughness: 0.5, side: THREE.DoubleSide });
  F.mac = [0xf4a7b9, 0xb9d98a, 0xf6e27a, 0xc7b2e0, 0x9ad0ec].map((c) => phys({ color: c, roughness: 0.6 }));
  F.macFill = mat(0xfff3e0, { roughness: 0.6 });
  F.pineapple = phys({ map: canvasTex(64, 64, (g, w, h) => { g.fillStyle = '#b8892a'; g.fillRect(0, 0, w, h); g.strokeStyle = '#6b4a14'; g.lineWidth = 3; for (let i = -8; i < 16; i++) { g.beginPath(); g.moveTo(i * 8, 0); g.lineTo(i * 8 + 64, h); g.stroke(); g.beginPath(); g.moveTo(i * 8 + 64, 0); g.lineTo(i * 8, h); g.stroke(); } }), roughness: 0.7 });
  F.pineLeaf = mat(0x4c7a32, { roughness: 0.6, side: THREE.DoubleSide });
  F.soup = phys({ color: 0xe0a24a, roughness: 0.2, clearcoat: 1 });
}

// 几何体：牛排轮廓
function steakGeo() {
  return gk('steak', () => {
    const s = new THREE.Shape();
    const n = 18;
    for (let i = 0; i <= n; i++) { const a = i / n * TAU; const r = 1 + 0.12 * Math.sin(a * 2 + 0.6) + 0.06 * Math.sin(a * 3 + 1.7); const x = Math.cos(a) * 0.072 * r, y = Math.sin(a) * 0.05 * r * (a > Math.PI ? 0.92 : 1); if (i === 0) s.moveTo(x, y); else s.lineTo(x, y); }
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.016, bevelEnabled: true, bevelThickness: 0.007, bevelSize: 0.007, bevelSegments: 1, curveSegments: 3 });
    g.rotateX(-Math.PI / 2); g.translate(0, 0.007, 0);
    return g;
  });
}
function leafGeo(w, l, curl, seed) {
  return gk(`leaf${w},${l},${curl},${seed}`, () => {
    const r = rng(seed);
    const g = new THREE.PlaneGeometry(w, l, 2, 4); const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i);
      const t = (y / l) + 0.5;
      const half = w / 2 * Math.sin(Math.PI * Math.min(1, t * 1.05)) + 0.002;
      const nx = x / (w / 2) * half;
      p.setX(i, nx);
      p.setZ(i, (nx * nx) * curl * 40 + Math.sin(t * 9 + r() * 6) * 0.004 + t * t * 0.01);
    }
    g.rotateX(-Math.PI / 2 + 0.25); g.translate(0, 0.01, -l * 0.25);
    g.computeVertexNormals();
    return g;
  });
}
/** 扇形（蛋糕、西瓜）：shape 在 xz 平面，y 向上挤出；按 半径/高度 上顶点色 */
function sectorGeo(key, R, ang, h, colorFn, steps = 1) {
  return gk('sec' + key, () => {
    const s = new THREE.Shape(); s.moveTo(0, 0);
    const n = Math.max(3, Math.round(ang / TAU * 48));
    for (let i = 0; i <= n; i++) { const a = -ang / 2 + i / n * ang; s.lineTo(Math.cos(a) * R, Math.sin(a) * R); }
    s.lineTo(0, 0);
    let g = new THREE.ExtrudeGeometry(s, { depth: h, steps, bevelEnabled: false, curveSegments: 6 });
    g.rotateX(-Math.PI / 2);
    if (g.index) g = g.toNonIndexed();
    const p = g.attributes.position; const col = new Float32Array(p.count * 3); const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) { colorFn(Math.hypot(p.getX(i), p.getZ(i)) / R, p.getY(i) / h, c); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  });
}
const C_MELON = (r, _y, c) => { if (r > 0.97) c.set(0x2f6b25); else if (r > 0.9) c.set(0x9cc46a); else if (r > 0.84) c.set(0xf2f0c8); else c.set(0xe8343e).lerp(new THREE.Color(0xff5a5f), r * 0.6); };
const C_CAKE = (_r, y, c) => { if (y > 0.86) c.set(0xfffaf2); else if (y > 0.66) c.set(0xf3d9a4); else if (y > 0.56) c.set(0xf7b6c2); else if (y > 0.36) c.set(0xf3d9a4); else if (y > 0.26) c.set(0xfff3e0); else c.set(0xeacb8f); };
const C_CHOC = (_r, y, c) => { if (y > 0.85) c.set(0x2e170e); else if (y > 0.62) c.set(0x5a3320); else if (y > 0.52) c.set(0xf1e2c6); else if (y > 0.3) c.set(0x5a3320); else if (y > 0.2) c.set(0xf1e2c6); else c.set(0x4a2817); };

function strawberry(g, x, y, z, s = 1, ry = 0) {
  const geo = lathe('straw', [[0, 0], [0.006, 0.002], [0.012, 0.01], [0.0145, 0.02], [0.0135, 0.028], [0.008, 0.033], [0, 0.034]], 14);
  part(geo, F.straw, x, y, z, { parent: g, s: [s, s, s], rz: Math.PI, ry });
  const st = part(gk('calyx', () => { const sh = new THREE.Shape(); for (let k = 0; k <= 10; k++) { const a = k / 10 * TAU; const rr2 = k % 2 ? 0.006 : 0.016; if (!k) sh.moveTo(Math.cos(a) * rr2, Math.sin(a) * rr2); else sh.lineTo(Math.cos(a) * rr2, Math.sin(a) * rr2); } const gg = new THREE.ShapeGeometry(sh); gg.rotateX(-Math.PI / 2); return gg; }), F.calyx, x, y + 0.034 * s, z, { parent: g, s: [s, s, s], ry });
  return st;
}
function cherryTomato(g, x, y, z, r = 0.011) { part(sph(r, 12, 8), F.tomato, x, y + r * 0.85, z, { parent: g }); part(cyl(0.0012, 0.0012, 0.006, 4), F.calyx, x, y + r * 1.8, z, { parent: g }); }

const MASH_PTS = [[0, 0], [0.034, 0], [0.036, 0.008], [0.03, 0.02], [0.018, 0.03], [0.008, 0.036], [0, 0.038]];
// 每道菜：在 group 里摆一份（盘面 y=0，盘子半径约 0.11）
const FOOD = {
  steak(g) {
    const st = part(steakGeo(), F.crust, -0.015, 0, -0.01, { parent: g, ry: 0.3 });
    st.userData.bite = 1;
    for (let i = 0; i < 2; i++) { const sl = part(rbox(0.06, 0.02, 0.022, 0.004), F.beefCut, 0.04 + i * 0.012, 0.012 + i * 0.002, 0.045 - i * 0.022, { parent: g, ry: 0.4, rz: -0.25 }); sl.userData.bite = 1; }
    for (let i = 0; i < 4; i++) { part(cyl(0.0042, 0.0048, 0.11, 6), F.asparagus, 0.0, 0.006, 0, { parent: g, rz: Math.PI / 2, ry: 0.7 + i * 0.05 }).position.set(-0.03 + i * 0.006, 0.006 + (i % 2) * 0.004, 0.06 - i * 0.008); }
    const mash = part(lathe('mash', MASH_PTS, 16), F.mash, -0.065, 0, 0.045, { parent: g });
    mash.userData.bite = 1;
    part(rbox(0.012, 0.008, 0.012, 0.002), F.butter, -0.063, 0.036, 0.046, { parent: g, ry: 0.5 });
    cherryTomato(g, 0.075, 0, -0.035); cherryTomato(g, 0.065, 0, -0.06, 0.01);
    part(gk('drizzle', () => new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(-0.06, 0, -0.06), new V3(-0.02, 0, -0.075), new V3(0.03, 0, -0.07), new V3(0.06, 0, -0.08)]), 16, 0.003, 5)), F.sauceBrown, 0, 0.002, 0, { parent: g });
  },
  sushi(g) {
    const tops = [F.salmon, F.tuna, F.salmon, F.tamago, F.shrimpN];
    for (let i = 0; i < 5; i++) {
      const x = -0.075 + i * 0.037, z = -0.03;
      const n = new THREE.Group(); n.position.set(x, 0, z); n.rotation.y = 0.15; g.add(n); n.userData.bite = 1;
      part(rbox(0.026, 0.017, 0.042, 0.008), F.rice, 0, 0.0085, 0, { parent: n });
      part(rbox(0.03, 0.006, 0.05, 0.003), tops[i], 0, 0.019, 0, { parent: n, rx: 0.05 });
      if (tops[i] === F.tamago) part(bx(0.031, 0.004, 0.008), F.nori, 0, 0.016, 0, { parent: n });
    }
    for (let i = 0; i < 4; i++) { const m = part(cyl(0.015, 0.015, 0.02, 16), i % 2 ? F.makiC : F.makiS, -0.045 + i * 0.032, 0.01, 0.045, { parent: g }); m.userData.bite = 1; }
    part(sph(0.012, 8, 6), F.wasabi, 0.085, 0.006, 0.04, { parent: g, s: [1, 0.6, 1.2] });
    for (let i = 0; i < 3; i++) part(sph(0.012, 8, 4), F.ginger, 0.075 + i * 0.006, 0.004 + i * 0.002, 0.065, { parent: g, s: [1.1, 0.18, 0.8], rx: 0.3 });
  },
  pasta(g) {
    const nest = part(gk('pasta', () => {
      const r = rng(77); const geos = [];
      for (let k = 0; k < (HIGH ? 11 : 7); k++) {
        const pts = []; const a0 = r() * TAU; const rad = 0.02 + r() * 0.05; const turns = 1.2 + r() * 1.4;
        for (let i = 0; i <= 12; i++) { const t = i / 12; const a = a0 + t * turns * TAU; const rr3 = rad * (0.6 + 0.4 * Math.sin(t * Math.PI)); pts.push(new V3(Math.cos(a) * rr3, 0.006 + Math.sin(t * Math.PI) * (0.035 - rad * 0.3) + r() * 0.004, Math.sin(a) * rr3)); }
        geos.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.0026, 3));
      }
      return mergeGeometries(geos);
    }), F.pasta, 0, 0, 0, { parent: g });
    nest.userData.bite = 1;
    const sauce = part(sph(0.03, 14, 8), F.sauce, 0.005, 0.034, 0, { parent: g, s: [1.3, 0.35, 1.1] }); sauce.userData.bite = 1;
    const shrimp = gk('shrimp', () => new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(0, 0, 0.014), new V3(0.012, 0.004, 0.01), new V3(0.016, 0.006, -0.004), new V3(0.006, 0.005, -0.016), new V3(-0.006, 0.003, -0.012)]), 12, 0.0055, 6));
    for (let i = 0; i < 3; i++) { const a = i / 3 * TAU + 0.4; const sh = part(shrimp, F.shrimpN, Math.cos(a) * 0.05, 0.03, Math.sin(a) * 0.05, { parent: g, ry: -a }); sh.userData.bite = 1; }
    for (let i = 0; i < 2; i++) { const a = i * 2.6 + 1.2; const c = new THREE.Group(); c.position.set(Math.cos(a) * 0.075, 0.008, Math.sin(a) * 0.075); g.add(c); part(sph(0.014, 10, 6, 0), F.clam, 0, 0, 0, { parent: c, s: [1, 0.35, 0.8] }); part(sph(0.011, 8, 4), F.clamIn, 0, 0.003, 0, { parent: c, s: [1, 0.3, 0.8] }); }
    for (let i = 0; i < 3; i++) part(leafGeo(0.014, 0.024, 0.3, 5 + i), F.basil, -0.01 + i * 0.012, 0.045, 0.005 - i * 0.008, { parent: g, ry: i * 2.1 });
    for (let i = 0; i < 5; i++) part(bx(0.008, 0.001, 0.004), F.parm, rr(-0.03, 0.03), 0.042, rr(-0.03, 0.03), { parent: g, ry: rr(0, 3) });
  },
  salad(g) {
    const mats = [F.lettuce, F.lettuce2, F.lettuce, F.radicchio];
    for (let i = 0; i < (HIGH ? 12 : 7); i++) { const a = i / 7 * TAU + rr(-0.3, 0.3); const rad = i < 7 ? 0.045 : 0.015; const l = part(leafGeo(0.05, 0.07, 0.6, i), mats[i % 4], Math.cos(a) * rad, 0.004 + (i >= 7 ? 0.018 : 0), Math.sin(a) * rad, { parent: g, ry: -a + Math.PI / 2 }); l.userData.bite = 1; }
    for (let i = 0; i < 4; i++) { const a = i * 1.7; cherryTomato(g, Math.cos(a) * 0.045, 0.02, Math.sin(a) * 0.045, 0.01); }
    for (let i = 0; i < 4; i++) { const a = i * 1.3 + 0.5; part(cyl(0.013, 0.013, 0.004, 14), F.cucumber, Math.cos(a) * 0.03, 0.03, Math.sin(a) * 0.03, { parent: g, rx: 0.4, rz: 0.3 }).userData.bite = 1; }
    for (let i = 0; i < 6; i++) part(rbox(0.01, 0.01, 0.01, 0.002), F.crouton, rr(-0.035, 0.035), 0.032, rr(-0.035, 0.035), { parent: g, ry: rr(0, 3), rx: rr(0, 1) });
    for (let i = 0; i < 4; i++) part(bx(0.002, 0.002, 0.03), F.carrot, rr(-0.03, 0.03), 0.034, rr(-0.03, 0.03), { parent: g, ry: rr(0, 3) });
    for (let i = 0; i < 8; i++) part(sph(0.0035, 6, 4), F.corn, rr(-0.04, 0.04), 0.03, rr(-0.04, 0.04), { parent: g });
    part(gk('dress', () => new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(-0.04, 0.035, -0.02), new V3(-0.01, 0.04, 0.02), new V3(0.02, 0.038, -0.01), new V3(0.04, 0.034, 0.025)]), 16, 0.0018, 4)), F.dressing, 0, 0, 0, { parent: g });
  },
  bread(g) {
    const cro = gk('croissant', () => {
      const geos = [];
      for (let k = 0; k < 7; k++) {
        const t = k / 6 - 0.5; const a = t * 2.2; const rad = 0.032; const s = 0.016 * (1 - Math.abs(t) * 1.15) + 0.004;
        const sg = new THREE.SphereGeometry(1, 7, 5); sg.scale(s * 1.25, s, s * 0.85); sg.rotateY(-a); sg.translate(Math.sin(a) * rad, s * 0.8, -Math.cos(a) * rad + rad * 0.7);
        geos.push(sg);
      }
      return mergeGeometries(geos);
    });
    part(cro, F.pastry, -0.03, 0, -0.025, { parent: g, ry: 0.4 }).userData.bite = 1;
    for (let i = 0; i < 2; i++) part(cyl(0.022, 0.022, 0.012, 16), F.crumb, 0.045 + i * 0.012, 0.012 + i * 0.006, -0.03 + i * 0.01, { parent: g, rx: 0.5 + i * 0.2 }).userData.bite = 1;
    const roll = part(sph(0.026, 14, 10), F.roll, 0.0, 0.012, 0.04, { parent: g, s: [1, 0.72, 1] }); roll.userData.bite = 1;
    part(bx(0.002, 0.003, 0.03), F.crustBread, 0.0, 0.031, 0.04, { parent: g, ry: 0.5 });
    part(rbox(0.022, 0.008, 0.016, 0.002), F.butter, 0.06, 0.004, 0.05, { parent: g, ry: 0.3 });
    part(rbox(0.022, 0.008, 0.016, 0.002), F.butter, 0.07, 0.004, 0.03, { parent: g, ry: -0.2 });
  },
  fruit(g) {
    for (let i = 0; i < 3; i++) { const w = part(sectorGeo('melon', 0.07, 0.75, 0.014, C_MELON), F.melon, -0.06, 0.0, -0.035 + i * 0.016, { parent: g, rx: -Math.PI / 2 + 0.25, ry: 0.3 + i * 0.1, order: 'YXZ' }); w.userData.bite = 1; }
    const gr = new THREE.Group(); gr.position.set(0.04, 0, -0.035); g.add(gr); gr.userData.bite = 1;
    const r = rng(9);
    for (let i = 0; i < (HIGH ? 16 : 9); i++) { const lay = Math.floor(i / 6); const a = i * 1.9; const rad = 0.022 * (1 - lay * 0.3) * r(); part(sph(0.009, 10, 8), i % 5 ? F.grape : F.grapeG, Math.cos(a) * rad, 0.009 + lay * 0.013, Math.sin(a) * rad, { parent: gr, s: [1, 1.12, 1] }); }
    for (let i = 0; i < 2; i++) part(cyl(0.03, 0.03, 0.007, 20, false, 0, Math.PI), F.orange, 0.02 + i * 0.03, 0.022, 0.045, { parent: g, rx: Math.PI / 2 - 0.25, ry: 0.2 }).userData.bite = 1;
    for (let i = 0; i < 2; i++) part(cyl(0.02, 0.02, 0.006, 16), F.kiwi, -0.03 + i * 0.022, 0.005 + i * 0.004, 0.05, { parent: g, rx: 0.2 }).userData.bite = 1;
    strawberry(g, 0.075, 0, 0.01, 1, 0.3); strawberry(g, 0.062, 0, 0.028, 0.9, 1.3);
  },
  dessert(g) {
    const sl = part(sectorGeo('cake', 0.09, 0.62, 0.065, C_CAKE, HIGH ? 12 : 6), F.cake, -0.055, 0, -0.01, { parent: g, ry: 0.2 }); sl.userData.bite = 1;
    part(rbox(0.04, 0.012, 0.012, 0.005), F.cream, -0.01, 0.068, -0.0, { parent: g, ry: 0.2 });
    strawberry(g, -0.008, 0.07, -0.01, 0.85, 0.5);
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Group(); m.position.set(0.03 + (i % 2) * 0.03, 0, -0.045 + i * 0.03); g.add(m); m.userData.bite = 1;
      const mm = F.mac[i % F.mac.length];
      part(sph(0.017, 14, 8), mm, 0, 0.004, 0, { parent: m, s: [1, 0.36, 1] });
      part(cyl(0.015, 0.015, 0.005, 16), F.macFill, 0, 0.0095, 0, { parent: m });
      part(sph(0.017, 14, 8), mm, 0, 0.015, 0, { parent: m, s: [1, 0.36, 1] });
    }
    const cup = new THREE.Group(); cup.position.set(0.005, 0, 0.055); g.add(cup); cup.userData.bite = 1;
    part(cyl(0.02, 0.016, 0.006, 16), F.choco, 0, 0.003, 0, { parent: cup });
    part(cyl(0.021, 0.02, 0.016, 16), F.cream, 0, 0.014, 0, { parent: cup });
    part(cyl(0.022, 0.021, 0.012, 16), F.choco, 0, 0.028, 0, { parent: cup });
    part(cyl(0.022, 0.022, 0.002, 16), F.cocoa, 0, 0.035, 0, { parent: cup });
    part(leafGeo(0.01, 0.018, 0.3, 3), F.mint, 0, 0.036, 0, { parent: cup });
    part(cyl(0.025, 0.02, 0.045, 18, true), M.crystal, 0, 0.0225, 0, { parent: cup });
  },
};
const DISHES = [
  { key: 'salad', t: '田园沙拉', d: '生菜、小番茄、黄瓜和面包丁，淋油醋汁', icon: '🥗', x: -6.45 },
  { key: 'bread', t: '烘焙面包', d: '牛角包、法棍切片、黄油小餐包', icon: '🥐', x: -4.3 },
  { key: 'sushi', t: '寿司拼盘', d: '三文鱼、金枪鱼、玉子握寿司，配卷寿司', icon: '🍣', x: -2.15 },
  { key: 'steak', t: '香煎牛排', d: '五分熟西冷，配芦笋、土豆泥和小番茄', icon: '🥩', x: 0 },
  { key: 'pasta', t: '海鲜意面', d: '大虾、蛤蜊、番茄罗勒酱', icon: '🍝', x: 2.15 },
  { key: 'fruit', t: '缤纷水果', d: '西瓜、葡萄、草莓、橙子和猕猴桃', icon: '🍉', x: 4.3 },
  { key: 'dessert', t: '精致甜品', d: '草莓奶油蛋糕、马卡龙、巧克力慕斯杯', icon: '🍰', x: 6.45 },
];

// ---------- 餐具 ----------
const PLATE_PTS = [[0, 0], [0.068, 0], [0.072, 0.004], [0.088, 0.005], [0.125, 0.016], [0.134, 0.021], [0.133, 0.024], [0.124, 0.023], [0.088, 0.012], [0, 0.012]];
const CHARGER_PTS = [[0, 0], [0.15, 0], [0.158, 0.008], [0.16, 0.013], [0.152, 0.014], [0.12, 0.006], [0, 0.006]];
const WINE_PTS = [[0, 0], [0.034, 0], [0.008, 0.008], [0.0045, 0.014], [0.0045, 0.1], [0.03, 0.125], [0.041, 0.165], [0.035, 0.214], [0.0335, 0.214], [0.039, 0.165], [0.028, 0.128], [0, 0.118]];
const WATER_PTS = [[0, 0], [0.03, 0], [0.031, 0.003], [0.006, 0.008], [0.005, 0.03], [0.022, 0.045], [0.037, 0.075], [0.04, 0.12], [0.0385, 0.12], [0.0355, 0.077], [0.02, 0.05], [0, 0.044]];
const plateGeo = () => lathe('plate', PLATE_PTS, 24);
function cutlery(kind) {
  return gk('cut' + kind, () => {
    const s = new THREE.Shape();
    if (kind === 'fork') {
      s.moveTo(-0.004, 0); s.lineTo(0.004, 0); s.lineTo(0.005, 0.11); s.quadraticCurveTo(0.012, 0.13, 0.011, 0.15);
      for (let k = 0; k < 4; k++) { const x0 = 0.011 - k * 0.0062; s.lineTo(x0, 0.19); s.lineTo(x0 - 0.0028, 0.19); s.lineTo(x0 - 0.0032, 0.155); s.lineTo(x0 - 0.0034, 0.155); }
      s.lineTo(-0.011, 0.19); s.lineTo(-0.012, 0.15); s.quadraticCurveTo(-0.012, 0.13, -0.005, 0.11); s.lineTo(-0.004, 0);
    } else if (kind === 'knife') {
      s.moveTo(-0.005, 0); s.lineTo(0.005, 0); s.lineTo(0.005, 0.1); s.lineTo(0.009, 0.11); s.quadraticCurveTo(0.011, 0.19, 0.0, 0.215); s.lineTo(-0.004, 0.11); s.lineTo(-0.005, 0.1); s.lineTo(-0.005, 0);
    } else {
      s.moveTo(-0.004, 0); s.lineTo(0.004, 0); s.lineTo(0.0035, 0.12); s.lineTo(-0.0035, 0.12); s.lineTo(-0.004, 0);
    }
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.0025, bevelEnabled: false, curveSegments: 3 });
    if (kind === 'spoon') { const b = new THREE.SphereGeometry(0.021, 8, 4, 0, TAU, 0, Math.PI / 2); b.scale(0.7, 1.4, 0.35); b.rotateX(Math.PI); b.translate(0, 0.145, 0.004); g.deleteAttribute('uv'); b.deleteAttribute('uv'); return mergeGeometries([g.index ? g.toNonIndexed() : g, b.toNonIndexed()]).rotateX(-Math.PI / 2); }
    g.rotateX(-Math.PI / 2);
    return g;
  });
}

// ---------- 实例化工具 ----------
const INST = {};
function inst(key, geo, m, matrix, o = {}) {
  if (!INST[key]) INST[key] = { geo, m, list: [], cast: !!o.cast };
  INST[key].list.push(matrix.clone());
  return INST[key].list.length - 1;
}
const instMeshes = {};
function flushInst() {
  for (const k in INST) {
    const e = INST[k];
    const im = new THREE.InstancedMesh(e.geo, e.m, e.list.length);
    e.list.forEach((mm, i) => im.setMatrixAt(i, mm));
    im.castShadow = e.cast; im.receiveShadow = true;
    im.computeBoundingSphere();
    S.add(im); instMeshes[k] = im; // 挂到 S：bake() 时连同其它静态件一起按材质合并
  }
  // 餐巾：原位 / 挪开两份都合并进去，由 MOV[座位].w 决定显示哪份（见 MOV_CODE）
  if (instMeshes.napkin) { if (instMeshes.napkinM) instMeshes.napkin.userData.movOf = (i) => 128 + i; else instMeshes.napkin.userData.keep = true; }
  if (instMeshes.napkinM) instMeshes.napkinM.userData.movOf = (i) => 256 + i;
  // 烛火颜色每帧闪烁（改的是 M.flame 本身）：合并时保留原材质
  M.flame.userData.own = true;
}
const _m4 = new THREE.Matrix4(), _q4 = new THREE.Quaternion(), _e4 = new THREE.Euler(), _s4 = new V3(1, 1, 1);
function mtx(x, y, z, ry = 0, rx = 0, rz = 0, s = 1) { _e4.set(rx, ry, rz, 'YXZ'); _q4.setFromEuler(_e4); return _m4.compose(new V3(x, y, z), _q4, typeof s === 'number' ? _s4.set(s, s, s) : _s4.set(s[0], s[1], s[2])).clone(); }

// ---------- 外壳 ----------
function buildShell() {
  // 地板
  const floor = part(gk('floorG', () => { const g = planeGeo(XI * 2, ZB - ZF); g.rotateX(-Math.PI / 2); return g; }), M.floor, 0, Y0 + 0.004, (ZF + ZB) / 2, { walk: true });
  floor.receiveShadow = true;
  // 入口大理石拼花
  const medal = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#efe9df'; g.fillRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2;
    g.fillStyle = '#20262b'; g.beginPath(); g.arc(cx, cy, 240, 0, TAU); g.fill();
    g.fillStyle = '#efe9df'; g.beginPath(); g.arc(cx, cy, 226, 0, TAU); g.fill();
    for (let k = 0; k < 16; k++) { const a = k / 16 * TAU; const L = k % 2 ? 150 : 215; g.fillStyle = k % 4 === 0 ? '#b89148' : k % 2 ? '#8a9aa3' : '#20262b'; g.beginPath(); g.moveTo(cx + Math.cos(a) * L, cy + Math.sin(a) * L); g.lineTo(cx + Math.cos(a + 0.2) * 40, cy + Math.sin(a + 0.2) * 40); g.lineTo(cx, cy); g.lineTo(cx + Math.cos(a - 0.2) * 40, cy + Math.sin(a - 0.2) * 40); g.closePath(); g.fill(); }
    g.fillStyle = '#b89148'; g.beginPath(); g.arc(cx, cy, 26, 0, TAU); g.fill();
  });
  const mm = new THREE.MeshPhysicalMaterial({ map: medal, roughness: 0.25, clearcoat: 0.8, clearcoatRoughness: 0.05 });
  const mg = new THREE.CircleGeometry(1.5, HIGH ? 64 : 32); mg.rotateX(-Math.PI / 2);
  part(mg, mm, 0, Y0 + 0.007, 12.0, { keep: true });
  const ring = new THREE.RingGeometry(1.5, 1.62, HIGH ? 64 : 32); ring.rotateX(-Math.PI / 2);
  part(ring, M.gold, 0, Y0 + 0.007, 12.0);
  // 地毯（两块，带边）
  for (const sx of [-1, 1]) {
    const x1 = sx < 0 ? -13.1 : 3.0, x2 = sx < 0 ? -3.0 : 13.1, z1 = 13.7, z2 = 29.6;
    const w = x2 - x1, d = z2 - z1, cx = (x1 + x2) / 2, cz = (z1 + z2) / 2;
    const c = part(bx(w - 0.4, 0.012, d - 0.4), M.carpet, cx, Y0 + 0.006 + 0.006, cz, { walk: true });
    c.receiveShadow = true;
    for (const [bw, bd, bx2, bz] of [[w, 0.2, cx, z1 + 0.1], [w, 0.2, cx, z2 - 0.1], [0.2, d - 0.4, x1 + 0.1, cz], [0.2, d - 0.4, x2 - 0.1, cz]]) part(bx(bw, 0.013, bd), M.carpetBorder, bx2, Y0 + 0.0125, bz, { walk: true, ry: bw < bd ? 0 : 0 });
  }
  // 天花
  const ceil = part(gk('ceilG', () => { const g = planeGeo(XO * 2, ZB - ZF + 0.2); g.rotateX(Math.PI / 2); return g; }), M.ceiling, 0, YC - 0.01, (ZF + ZB) / 2, { cam: true });
  ceil.receiveShadow = false;

  buildSideWalls();
  buildBackWall();
  buildFrontWall();
  buildCeiling();
}

function buildSideWalls() {
  for (const sx of [-1, 1]) {
    const xc = sx * (XI + XO) / 2, th = XO - XI;
    // 结构墙（外白）：窗下、窗上、窗间
    blk(th, SILL - Y0, ZB + 0.2 - ZF, M.extWhite, xc, Y0, (ZF + ZB + 0.2) / 2, { cam: true });
    blk(th, YC - HEAD, ZB + 0.2 - ZF, M.extWhite, xc, HEAD, (ZF + ZB + 0.2) / 2, { cam: true });
    const piers = [[ZF, WINS[0][0]]]; for (let i = 0; i < WINS.length - 1; i++) piers.push([WINS[i][1], WINS[i + 1][0]]); piers.push([WINS[WINS.length - 1][1], ZB + 0.2]);
    for (const [z1, z2] of piers) blk(th, HEAD - SILL, z2 - z1, M.extWhite, xc, SILL, (z1 + z2) / 2, { cam: true });
    col(sx * XI, sx * (XO + 0.05), Y0, YC, ZF, ZB + 0.2);
    navOnly(sx * (XI - 0.24), sx * XI, ZF, ZB + 0.2); // 壁柱、窗台、窗帘凸出墙面约 0.2 米
    // 内饰：护墙板（窗台以下）+ 踢脚 + 腰线
    const xi = sx * (XI - 0.012);
    blk(0.024, SILL - Y0 - 0.14, ZB - ZF - 0.02, M.panel, xi, Y0 + 0.14, (ZF + ZB) / 2);
    blk(0.04, 0.14, ZB - ZF - 0.02, M.lacq, sx * (XI - 0.02), Y0, (ZF + ZB) / 2);
    blk(0.06, 0.05, ZB - ZF - 0.02, M.lacq, sx * (XI - 0.03), SILL - 0.05, (ZF + ZB) / 2, { r: 0.012 });
    blk(0.07, 0.012, ZB - ZF - 0.02, M.gold, sx * (XI - 0.035), SILL - 0.004, (ZF + ZB) / 2);
    // 窗间：墙纸 + 壁柱
    for (const [z1, z2] of piers) {
      const zz1 = Math.max(z1, ZF + 0.1), zz2 = Math.min(z2, ZB);
      blk(0.02, HEAD - SILL, zz2 - zz1, M.wallpaper, sx * (XI - 0.01), SILL, (zz1 + zz2) / 2);
      if (zz2 - zz1 < 2.5) pilaster(sx, (zz1 + zz2) / 2);
      else { pilaster(sx, zz1 + 0.45); pilaster(sx, zz2 - 0.45); }
    }
    // 窗上檐壁 + 顶线
    blk(0.02, YC - HEAD, ZB - ZF, M.wallpaper, sx * (XI - 0.01), HEAD, (ZF + ZB) / 2);
    blk(0.12, 0.1, ZB - ZF, M.white, sx * (XI - 0.06), YC - 0.1, (ZF + ZB) / 2, { r: 0.03 });
    blk(0.08, 0.025, ZB - ZF, M.gold, sx * (XI - 0.05), YC - 0.13, (ZF + ZB) / 2);
    // 窗：玻璃 + 古铜窗框 + 窗帘
    for (const [z1, z2] of WINS) {
      const zc = (z1 + z2) / 2, w = z2 - z1, h = HEAD - SILL;
      const gl = part(gk(`win${w}`, () => new THREE.PlaneGeometry(w, h)), M.glass, sx * (XI + XO) / 2, (SILL + HEAD) / 2, zc, { ry: Math.PI / 2, cam: true });
      gl.renderOrder = 2;
      const fx = sx * (XI + 0.02);
      blk(0.06, 0.06, w, M.bronze, fx, SILL - 0.01, zc); blk(0.06, 0.06, w, M.bronze, fx, HEAD - 0.05, zc);
      blk(0.06, h, 0.06, M.bronze, fx, SILL, z1 + 0.03); blk(0.06, h, 0.06, M.bronze, fx, SILL, z2 - 0.03);
      blk(0.05, h, 0.05, M.bronze, fx, SILL, zc); blk(0.05, 0.05, w, M.bronze, fx, SILL + h * 0.72, zc);
      // 窗台（大理石）
      blk(0.22, 0.04, w + 0.2, M.marble, sx * (XI - 0.08), SILL - 0.02, zc, { r: 0.01 });
      // 窗帘：两侧天鹅绒 + 中间纱帘
      for (const side of [-1, 1]) drape(sx, zc + side * (w / 2 + 0.05), 0.75, M.velvet, side);
      part(gk(`sheer${w}`, () => { const g = new THREE.PlaneGeometry(w - 0.6, HEAD - Y0 + 0.2, HIGH ? 32 : 16, 1); const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 22) * 0.025); g.computeVertexNormals(); return g; }), M.sheer, sx * (XI - 0.12), (Y0 + HEAD + 0.2) / 2 + 0.25, zc, { ry: -sx * Math.PI / 2 });
      part(cyl(0.018, 0.018, w + 1.6, 10), M.brass, sx * (XI - 0.16), HEAD + 0.32, zc, { rx: Math.PI / 2 });
      for (const e of [-1, 1]) part(sph(0.035, 10, 8), M.brass, sx * (XI - 0.16), HEAD + 0.32, zc + e * (w / 2 + 0.8), {});
    }
  }
}
function pilaster(sx, z) {
  const x = sx * (XI - 0.05);
  blk(0.1, HEAD - SILL - 0.5, 0.42, M.white, x, SILL + 0.2, z, { r: 0.02 });
  for (let k = -2; k <= 2; k++) blk(0.02, HEAD - SILL - 0.7, 0.03, M.beam, sx * (XI - 0.105), SILL + 0.3, z + k * 0.075);
  blk(0.14, 0.2, 0.5, M.white, sx * (XI - 0.07), SILL, z, { r: 0.02 });
  blk(0.16, 0.16, 0.54, M.white, sx * (XI - 0.08), HEAD - 0.32, z, { r: 0.03 });
  blk(0.17, 0.025, 0.56, M.gold, sx * (XI - 0.085), HEAD - 0.34, z);
  // 壁灯（金属臂 + 灯罩，自发光）
  const lx = sx * (XI - 0.3);
  part(cyl(0.008, 0.008, 0.3, 6), M.brass, sx * (XI - 0.17), SILL + 1.85, z, { rz: Math.PI / 2 });
  part(cyl(0.06, 0.08, 0.14, 14, true), M.lampShade, lx, SILL + 1.95, z, {});
  part(sph(0.02, 8, 6), M.lampGlow, lx, SILL + 1.9, z, {});
}
function drape(sx, z, w, m, side) {
  const h = HEAD - Y0 + 0.35;
  const g = gk(`drape${w}`, () => {
    const gg = new THREE.PlaneGeometry(w, h, HIGH ? 20 : 12, 4); const p = gg.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i); const t = 1 - (y / h + 0.5); const pinch = t > 0.55 && t < 0.62 ? 0.55 : 1; p.setX(i, x * (t < 0.58 ? 1 : 0.85) * (t > 0.5 && t < 0.66 ? 0.7 + 0.3 * Math.abs(t - 0.58) / 0.08 : 1)); p.setZ(i, Math.sin(x * 26) * 0.035 * pinch + Math.sin(x * 9) * 0.01); }
    gg.computeVertexNormals(); return gg;
  });
  part(g, m, sx * (XI - 0.14), Y0 + h / 2 - 0.02, z, { ry: -sx * Math.PI / 2, cast: false });
  // 束带
  part(gk('tie', () => new THREE.TorusGeometry(0.2, 0.012, 6, 16)), M.gold, sx * (XI - 0.14), Y0 + h * 0.42, z, { ry: Math.PI / 2, s: [1, 0.35, 1.6] });
}

function buildBackWall() {
  const z = ZB;
  blk(XO * 2, YC - Y0, 0.2, M.extWhite, 0, Y0, z + 0.1, { cam: true });
  col(-XO, XO, Y0, YC, z - 0.02, z + 0.2);
  // 护墙板 + 墙纸
  blk(XI * 2, SILL - Y0 - 0.14, 0.024, M.panel, 0, Y0 + 0.14, z - 0.012);
  blk(XI * 2, 0.14, 0.04, M.lacq, 0, Y0, z - 0.02);
  blk(XI * 2, YC - SILL, 0.02, M.wallpaper, 0, SILL, z - 0.01);
  blk(XI * 2, 0.1, 0.12, M.white, 0, YC - 0.1, z - 0.06, { r: 0.03 });
  // 中央背光云石墙 + 深色木框 + 招牌
  blk(13.4, 3.0, 0.06, M.lacq, 0, Y0 + 0.95, z - 0.05);
  blk(12.6, 2.4, 0.03, M.onyx, 0, Y0 + 1.15, z - 0.09);
  for (let k = -3; k <= 3; k++) blk(0.05, 2.4, 0.05, M.gold, k * 1.8, Y0 + 1.15, z - 0.1);
  blk(12.7, 0.05, 0.06, M.gold, 0, Y0 + 1.12, z - 0.1); blk(12.7, 0.05, 0.06, M.gold, 0, Y0 + 3.53, z - 0.1);
  blk(7.4, 0.62, 0.08, M.lacq, 0, Y0 + 3.75, z - 0.06, { r: 0.02 });
  const signT = textTex('海风自助餐厅', { w: 1024, h: 128, size: 92, color: '#e8c987', glow: 'rgba(255,200,120,0.55)', blur: 14 });
  const sg = new THREE.Mesh(new THREE.PlaneGeometry(6.6, 0.82), new THREE.MeshBasicMaterial({ map: signT, transparent: true, toneMapped: false }));
  sg.position.set(0, Y0 + 4.06, z - 0.11); sg.rotation.y = Math.PI; S.add(sg);
}

const doors = { k: 0, leaves: [], open: false, boxes: [] };
function buildFrontWall() {
  const z = ZF;
  const DH = 2.7;
  // 底座、门头横梁、顶框
  for (const [x1, x2] of [[-XO, -2], [2, XO]]) {
    const w = x2 - x1, cx = (x1 + x2) / 2;
    blk(w, 0.16, 0.16, M.bronze, cx, Y0, z);
    const gl = part(gk(`fg${w}`, () => new THREE.PlaneGeometry(w, DH - 0.16)), M.glass, cx, Y0 + 0.16 + (DH - 0.16) / 2, z, { cam: true });
    gl.renderOrder = 2;
    for (let x = x1 + 0.02; x <= x2 + 0.01; x += w / Math.round(w / 2.3)) blk(0.07, YC - Y0, 0.12, M.bronze, Math.min(x, x2 - 0.035), Y0, z);
    col(x1, x2, Y0, YC, z - 0.08, z + 0.08);
  }
  blk(XO * 2, 0.14, 0.18, M.bronze, 0, Y0 + DH, z);
  const tg = part(gk('transom', () => new THREE.PlaneGeometry(XO * 2, YC - Y0 - DH - 0.14)), M.glass, 0, (Y0 + DH + 0.14 + YC) / 2, z, { cam: true });
  tg.renderOrder = 2;
  blk(XO * 2, 0.1, 0.16, M.bronze, 0, YC - 0.1, z);
  for (const x of [-2, 2]) blk(0.1, YC - Y0, 0.16, M.bronze, x + (x < 0 ? -0.05 : 0.05), Y0, z);
  navOnly(-2.2, 2.2, z - 0.1, z + 0.3); // 服务员不出门
  // 门外招牌（面向泳池甲板）
  blk(6.4, 1.25, 0.08, M.lacq, 0, Y0 + DH + 0.32, z - 0.1, { r: 0.02 });
  blk(6.5, 0.035, 0.1, M.gold, 0, Y0 + DH + 0.3, z - 0.1); blk(6.5, 0.035, 0.1, M.gold, 0, Y0 + DH + 1.57, z - 0.1);
  const t1 = textTex('海风自助餐厅', { w: 1024, h: 160, size: 104, color: '#e8c987', glow: 'rgba(255,200,120,0.5)', blur: 12 });
  const s1 = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.87), new THREE.MeshBasicMaterial({ map: t1, transparent: true, toneMapped: false }));
  s1.position.set(0, Y0 + DH + 1.06, z - 0.15); s1.rotation.y = Math.PI; S.add(s1);
  const t2 = textTex('早餐 7:00 – 10:00  ·  午餐 11:30 – 14:00  ·  晚餐 17:30 – 21:30', { w: 1024, h: 64, size: 34, color: '#d9c49a', weight: 'normal' });
  const s2 = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.35), new THREE.MeshBasicMaterial({ map: t2, transparent: true, toneMapped: false }));
  s2.position.set(0, Y0 + DH + 0.56, z - 0.15); s2.rotation.y = Math.PI; S.add(s2);
  // 推拉门（两扇玻璃门，带黄铜框和竖拉手）
  for (const side of [-1, 1]) {
    // 门扇挂在 S 下一起合并（userData.mov：合并后靠 MOV[48/49].x 横移）；组本身仍跟着动，里面留一块只给镜头射线用的隐形玻璃
    const g = new THREE.Group(); g.position.set(side * 1.0, Y0, z + 0.12); g.userData.mov = MOV_DOOR + doors.leaves.length; S.add(g);
    const glassG = gk('doorGlass', () => new THREE.PlaneGeometry(1.92, DH - 0.12));
    const glassV = new THREE.Mesh(glassG, M.glass); glassV.position.y = DH / 2; glassV.renderOrder = 2; g.add(glassV);
    const glass = new THREE.Mesh(glassG, rayMat(M.glass.side)); glass.position.y = DH / 2; glass.userData.keep = true; g.add(glass);
    world.camBlockers.push(glass); // 镜头不穿门
    // 门扇碰撞盒（跟着门扇滑动）：门还没开到位时人走不过去，不会穿过玻璃
    doors.boxes.push(addCollider(side * 0.04, side * 1.96, Y0, Y0 + DH, z + 0.06, z + 0.18));
    // 门框四根合成一个网格、两根拉手合成一个网格（每扇门 3 个绘制调用）
    const frame = gk('doorFrame', () => mergeGeometries([[2.0, 0.08, 0, 0.04], [2.0, 0.06, 0, DH - 0.06], [0.05, DH, -0.975, DH / 2], [0.05, DH, 0.975, DH / 2]].map(([w, h, x, y]) => boxGeo(w, h, 0.05).translate(x, y, 0))));
    g.add(new THREE.Mesh(frame, M.brass));
    const hg = gk('doorHandle' + side, () => mergeGeometries([-0.05, 0.05].map((fz) => new THREE.CylinderGeometry(0.014, 0.014, 0.9, 10).translate(-side * 0.85, 1.1, fz))));
    g.add(new THREE.Mesh(hg, M.goldPol));
    doors.leaves.push({ g, side });
  }
}

function buildCeiling() {
  const y = YC - 0.38;
  // 藻井：纵梁 + 横梁
  const XB = [-12.5, -7.5, -2.9, 2.9, 7.5, 12.5];
  const ZBm = [13.25, 18.75, 24.25, 29.75, 33.2];
  for (const x of XB) {
    blk(0.32, 0.38, ZB - ZF - 0.4, M.beam, x, y, (ZF + ZB) / 2);
    blk(0.34, 0.02, ZB - ZF - 0.4, M.gold, x, y - 0.01, (ZF + ZB) / 2);
  }
  for (const z of ZBm) {
    blk(XI * 2 - 0.2, 0.38, 0.32, M.beam, 0, y, z);
    blk(XI * 2 - 0.2, 0.02, 0.34, M.gold, 0, y - 0.01, z);
  }
  // 中央长藻井的暗藏灯带
  for (const sx of [-1, 1]) blk(0.06, 0.03, ZBm[ZBm.length - 1] - ZBm[0], M.cove, sx * 2.72, YC - 0.08, (ZBm[0] + ZBm[ZBm.length - 1]) / 2);
  // 每张桌子上方的天花灯盘（同心圆浮雕）
  const rosette = lathe('rosette', [[0.5, 0], [0.48, 0.03], [0.4, 0.035], [0.36, 0.06], [0.22, 0.065], [0.18, 0.09], [0.06, 0.1], [0, 0.1]], 32);
  for (const t of TABLES) part(rosette, M.beam, t.x, YC - 0.1, t.z, { rx: Math.PI });
}

// ---------- 桌椅 / 餐具 ----------
const CH = { info: null, meshes: [], base: null };
const seats = [];   // {t, k, pos(V3 椅子中心,地面), dir(从桌心指向椅子), yaw(坐着面向桌心), idx, free}
function tableclothGeo() {
  return gk('cloth', () => {
    const pts = [[0.875, 0.0], [0.865, 0.02], [0.84, 0.28], [0.812, 0.56], [0.795, 0.7], [0.786, 0.738], [0.775, 0.756], [0.755, 0.765], [0.5, 0.766], [0, 0.766]];
    const g = new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), HIGH ? 48 : 32);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (y > 0.74) continue;
      const a = Math.atan2(z, x); const r = Math.hypot(x, z);
      const k = Math.pow(1 - y / 0.74, 0.7);
      const dr = k * (0.028 * Math.sin(a * 11) + 0.012 * Math.sin(a * 23 + 1.3));
      p.setX(i, x / r * (r + dr)); p.setZ(i, z / r * (r + dr));
    }
    g.computeVertexNormals();
    return g;
  });
}
function buildTables() {
  const cloth = tableclothGeo();
  for (const t of TABLES) {
    inst('cloth', cloth, M.cloth, mtx(t.x, Y0, t.z, t.i * 0.7), { cast: true });
    col(t.x - 0.84, t.x + 0.84, Y0, Y0 + 0.8, t.z - 0.84, t.z + 0.84);
    // 桌心：玻璃花瓶 + 鲜花 + 烛台
    centerpiece(t.x, t.z, t.i);
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + k * Math.PI / 2 + (t.i % 2 ? 0 : 0);
      const dir = new V3(Math.cos(a), 0, Math.sin(a));
      const pos = new V3(t.x + dir.x * CHAIR_R, Y0, t.z + dir.z * CHAIR_R);
      const s = { t, k, a, dir, pos, yaw: Math.atan2(-dir.x, -dir.z), idx: seats.length, free: true, off: 0 };
      seats.push(s);
      placeSetting(s);
    }
  }
}
function placeSetting(s) {
  const { t, dir } = s;
  const f = new V3(-dir.x, 0, -dir.z);                  // 坐着的人面向桌心
  const l = new V3(f.z, 0, -f.x);                       // 他的左手边
  const c = new V3(t.x + dir.x * 0.5, Y0 + TABLE_H + 0.002, t.z + dir.z * 0.5);
  const yaw = Math.atan2(f.x, f.z);
  s.plateAt = c.clone();
  s.charger = inst('charger', lathe('charger', CHARGER_PTS, 20), M.gold, mtx(c.x, c.y, c.z), {});
  const napG = gk('napkinG', () => { const g = new THREE.ConeGeometry(0.06, 0.15, 4, 1); g.scale(1, 1, 0.42); g.translate(0, 0.075, 0); return g; });
  s.napkin = inst('napkin', napG, M.napkin, napkinMtx(s, false), { cast: false });
  if (renderer.capabilities.isWebGL2) inst('napkinM', napG, M.napkin, napkinMtx(s, true), { cast: false }); // “挪开”那份（合并后由着色器切换）
  const at = (dl, df) => new V3(c.x + l.x * dl + f.x * df, c.y, c.z + l.z * dl + f.z * df);
  const fk = at(0.2, -0.08); inst('fork', cutlery('fork'), M.steel, mtx(fk.x, fk.y + 0.003, fk.z, yaw + Math.PI), {});
  const kn = at(-0.2, -0.09); inst('knife', cutlery('knife'), M.steel, mtx(kn.x, kn.y + 0.003, kn.z, yaw + Math.PI), {});
  const sp = at(-0.24, -0.08); inst('spoon', cutlery('spoon'), M.steel, mtx(sp.x, sp.y + 0.003, sp.z, yaw + Math.PI), {});
  const wg = at(-0.17, 0.17); s.waterAt = wg.clone();
  inst('water', lathe('waterG', WATER_PTS, 12), M.crystal, mtx(wg.x, wg.y, wg.z), {});
  const wn = at(-0.06, 0.22); s.wineAt = wn.clone();
  inst('wine', lathe('wineG', WINE_PTS, 12), M.crystal, mtx(wn.x, wn.y, wn.z), {});
  const bp = at(0.2, 0.17);
  inst('bplate', lathe('bplate', PLATE_PTS.map(([x, y]) => [x * 0.55, y * 0.7]), 16), M.porcelain, mtx(bp.x, bp.y, bp.z), {});
}
function centerpiece(x, z, i) {
  const y = Y0 + TABLE_H;
  inst('vase', lathe('vaseG', [[0, 0], [0.045, 0], [0.05, 0.02], [0.04, 0.08], [0.026, 0.14], [0.03, 0.17], [0.034, 0.18], [0.031, 0.18], [0.024, 0.14], [0.036, 0.08], [0.044, 0.02], [0, 0.005]], 20), M.crystal, mtx(x, y, z), {});
  inst('vaseW', cyl(0.038, 0.042, 0.06, 14), M.water, mtx(x, y + 0.035, z), {});
  const cols = [0xf5f0e6, 0xf2b6c3, 0xe85d75, 0xfff4d6];
  const r = rng(100 + i);
  for (let k = 0; k < 7; k++) {
    const a = k / 7 * TAU + r(), tilt = 0.25 + r() * 0.35, L = 0.2 + r() * 0.12;
    const top = new V3(x + Math.cos(a) * Math.sin(tilt) * L, y + 0.17 + Math.cos(tilt) * L, z + Math.sin(a) * Math.sin(tilt) * L);
    _e4.set(Math.sin(a) * tilt, 0, -Math.cos(a) * tilt);
    inst('stem', gk('stemG', () => { const g = new THREE.CylinderGeometry(0.0025, 0.0025, 1, 4); g.translate(0, 0.5, 0); return g; }), M.leaf, new THREE.Matrix4().compose(new V3(x, y + 0.03, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.sin(a) * tilt, 0, -Math.cos(a) * tilt)), new V3(1, L + 0.14, 1)), {});
    inst('bloom' + (k % 4), gk('bloomG', () => { const gs = []; for (let p = 0; p < 5; p++) { const s = new THREE.SphereGeometry(0.023, 6, 4); s.scale(1, 0.55, 0.62); s.translate(0.016, 0, 0); s.rotateY(p / 5 * TAU); gs.push(s); } const c = new THREE.SphereGeometry(0.012, 6, 4); gs.push(c); return mergeGeometries(gs); }), mat(cols[k % 4], { roughness: 0.6 }), mtx(top.x, top.y, top.z, r() * 3, r() * 0.5), {});
  }
  // 两支烛台（小玻璃杯 + 蜡烛 + 火焰）
  for (const e of [-1, 1]) {
    const cx = x + e * 0.16, cz = z + e * 0.05;
    inst('votive', cyl(0.028, 0.025, 0.07, 14, true), M.crystal, mtx(cx, y + 0.035, cz), {});
    inst('candle', cyl(0.02, 0.02, 0.04, 12), M.candle, mtx(cx, y + 0.02, cz), {});
    inst('flame', gk('flameG', () => { const g = new THREE.SphereGeometry(0.008, 8, 6); g.scale(1, 2.2, 1); return g; }), M.flame, mtx(cx, y + 0.055, cz), {});
  }
}

/**
 * 餐椅：程序化软包餐椅（原 dining_chair_02 每把 2.2 万面 × 48 把 = 105 万面，太重）。
 * 按材质合并成 3 份几何（木框 / 丝绒软包 / 黄铜脚套），每份一个 InstancedMesh。
 * 椅子局部坐标：正面朝 +z，椅背在 -z。
 */
function chairGeos() {
  const wood = [], fab = [], brass = [];
  const put = (arr, g, x, y, z, rx = 0, rz = 0) => { g = g.index ? g.toNonIndexed() : g; if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz); g.translate(x, y, z); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); arr.push(g); };
  const seg = 6;
  // 前腿（略收分）+ 黄铜脚套
  for (const sx of [-1, 1]) {
    put(wood, new THREE.CylinderGeometry(0.021, 0.015, 0.40, seg), sx * 0.19, 0.24, 0.18);
    put(brass, new THREE.CylinderGeometry(0.0165, 0.0165, 0.04, seg, 1, true), sx * 0.19, 0.02, 0.18);
    // 后腿：向后外撇，向上延伸成椅背立柱
    put(wood, new THREE.CylinderGeometry(0.018, 0.015, 0.44, seg), sx * 0.185, 0.22, -0.2, -0.1);
    put(brass, new THREE.CylinderGeometry(0.0165, 0.0165, 0.04, seg, 1, true), sx * 0.185, 0.02, -0.218);
    put(wood, new THREE.CylinderGeometry(0.017, 0.019, 0.52, seg), sx * 0.185, 0.70, -0.215, 0.12);
  }
  // 座框 + 前横档
  put(wood, boxUV(new RoundedBoxGeometry(0.44, 0.06, 0.42, 1, 0.012)), 0, 0.40, -0.01);
  put(wood, new THREE.BoxGeometry(0.34, 0.025, 0.025), 0, 0.14, 0.18);
  // 坐垫：鼓起的软包（顶面微凸）
  const cushion = boxUV(new RoundedBoxGeometry(0.44, 0.075, 0.43, 1, 0.03));
  { const p = cushion.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.03) { const x = p.getX(i) / 0.22, z = p.getZ(i) / 0.215; p.setY(i, p.getY(i) + 0.012 * (1 - x * x) * (1 - z * z)); } cushion.computeVertexNormals(); }
  put(fab, cushion, 0, 0.465, 0.0);
  // 椅背软包 + 木质顶梁
  const back = boxUV(new RoundedBoxGeometry(0.34, 0.38, 0.05, 1, 0.022));
  put(fab, back, 0, 0.75, -0.235, 0.12);
  put(wood, boxUV(new RoundedBoxGeometry(0.42, 0.05, 0.05, 1, 0.015)), 0, 0.965, -0.268, 0.12);
  const merge = (arr) => { const g = mergeGeometries(arr, false); arr.forEach((x) => x.dispose()); return g; };
  return { wood: merge(wood), fab: merge(fab), brass: merge(brass) };
}
/** 只投影用的椅子：和 chairGeos 同样的位置尺寸，圆柱 / 圆角盒都换成方盒（只留 position） */
function chairShadowGeo() {
  const gs = [];
  const put = (w, h, d, x, y, z, rx = 0, rz = 0) => { const g = new THREE.BoxGeometry(w, h, d); if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz); g.translate(x, y, z); g.deleteAttribute('normal'); g.deleteAttribute('uv'); gs.push(g); };
  for (const sx of [-1, 1]) {
    put(0.036, 0.40, 0.036, sx * 0.19, 0.24, 0.18);
    put(0.033, 0.44, 0.033, sx * 0.185, 0.22, -0.2, -0.1);
    put(0.036, 0.52, 0.036, sx * 0.185, 0.70, -0.215, 0.12);
  }
  put(0.44, 0.06, 0.42, 0, 0.40, -0.01);
  put(0.34, 0.025, 0.025, 0, 0.14, 0.18);
  put(0.44, 0.087, 0.43, 0, 0.471, 0.0);
  put(0.34, 0.38, 0.05, 0, 0.75, -0.235, 0.12);
  put(0.42, 0.05, 0.05, 0, 0.965, -0.268, 0.12);
  const g = mergeGeometries(gs, false); gs.forEach((x) => x.dispose());
  return g;
}
async function buildChairs() {
  const G = chairGeos();
  M.chairFab = M.chairFab || new THREE.MeshPhysicalMaterial({ color: 0x1f4c52, roughness: 0.88, sheen: 1, sheenColor: new THREE.Color(0x7fc2bd), sheenRoughness: 0.45, normalMap: M.cloth.normalMap, normalScale: new THREE.Vector2(0.4, 0.4) });
  CH.info = { backSign: -1, seatY: 0.505, seatZ: 0.04, base: new THREE.Matrix4() };
  const N = seats.length;
  // 投影另用一把简化的椅子（全是方盒，132 面）：差别只有 1 cm 的圆角，阴影贴图 2 cm 一个像素，看不出来；
  // 它的材质平时不画、只在阴影贴图里出现，合并时只进阴影替身
  CH.meshes = [[G.wood, M.lacq, false], [G.fab, M.chairFab, false], [G.brass, M.goldPol, false], [chairShadowGeo(), shadowProxyMat(), HIGH, true]].map(([geo, m, cast, so]) => {
    const im = new THREE.InstancedMesh(geo, m, N);
    im.castShadow = cast; im.receiveShadow = !so; im.userData.local = new THREE.Matrix4();
    im.userData.movOf = (i) => i; // 合并后靠 MOV[座位] 平移（拉椅子）
    if (so) im.userData.shadowOnly = true;
    S.add(im); return im;
  });
  for (const st of seats) setChair(st, 0);
  for (const im of CH.meshes) im.computeBoundingSphere();
  chairColliders();
}
/** 椅子碰撞盒：NPC 客人坐的椅子稍微拉出来一点（腿不戳进桌布），碰撞盒覆盖拉出后的位置 */
function chairColliders() {
  const diner = new Set(DINERS.filter((d) => d.t === DINER_TABLE).map((d) => d.t * 4 + d.k));
  for (const st of seats) {
    const off = diner.has(st.idx) ? DINER_OFF : 0;
    const ex = st.dir.x * off, ez = st.dir.z * off;
    col(st.pos.x + Math.min(0, ex) - 0.24, st.pos.x + Math.max(0, ex) + 0.24, Y0, Y0 + 0.9, st.pos.z + Math.min(0, ez) - 0.24, st.pos.z + Math.max(0, ez) + 0.24, 0.07);
  }
}
function chairYaw(st) { // 椅子正面朝向桌心
  const d = new V3(-st.dir.x, 0, -st.dir.z); const fz = -CH.info.backSign;
  return Math.atan2(d.x / fz, d.z / fz);
}
const _cm = new THREE.Matrix4(), _cm2 = new THREE.Matrix4(), _cq = new THREE.Quaternion(), _cp = new V3(), _cs = new V3(1, 1, 1), _UP = new V3(0, 1, 0);
/** off = 椅子被拉出的距离（沿 dir 向外）。每帧补间里会调用：不分配新对象 */
function setChair(st, off) {
  st.off = off;
  if (!CH.info) { if (st.fb) st.fb.position.set(st.pos.x + st.dir.x * off, Y0, st.pos.z + st.dir.z * off); return; }
  // 已合并：只改平移量（相对合并时的位置）
  if (st.bakedOff !== undefined) { const d = off - st.bakedOff; MOV[st.idx].set(st.dir.x * d, 0, st.dir.z * d, MOV[st.idx].w); }
  _cp.set(st.pos.x + st.dir.x * off, Y0, st.pos.z + st.dir.z * off);
  _cm.compose(_cp, _cq.setFromAxisAngle(_UP, chairYaw(st)), _cs);
  for (const im of CH.meshes) { if (!im.parent) continue; im.setMatrixAt(st.idx, _cm2.copy(_cm).multiply(im.userData.local)); im.instanceMatrix.needsUpdate = true; }
}
/**
 * 坐下时骨盆的位置（世界坐标，y=坐垫顶面）。
 * 骨盆放在坐垫中心偏后 5 cm：臀部（骨盆后约 10 cm）正好落在坐垫后半、背贴近靠背，腿不至于戳进桌布。
 */
const SEAT_BACK = 0.05;
function seatPoint(st, off = st.off) {
  const sy = CH.info ? CH.info.seatY : 0.47;
  const r = off + SEAT_BACK;
  return new V3(st.pos.x + st.dir.x * r, Y0 + sy, st.pos.z + st.dir.z * r);
}
function fallbackChairs() {
  const wood = M.lacq, pad = pbr('fabric', { tile: 0.4, color: 0x2a4a6a });
  for (const st of seats) {
    const g = new THREE.Group(); const yaw = Math.atan2(-st.dir.x, -st.dir.z); g.rotation.y = yaw; scene.add(g); st.fb = g;
    const add = (geo, m, x, y, z) => { const me = new THREE.Mesh(geo, m); me.position.set(x, y, z); me.castShadow = true; g.add(me); };
    add(rbox(0.44, 0.06, 0.44, 0.02), pad, 0, 0.45, 0);
    for (const lx of [-0.19, 0.19]) for (const lz of [-0.19, 0.19]) add(cyl(0.018, 0.015, 0.44, 8), wood, lx, 0.22, lz);
    add(rbox(0.42, 0.5, 0.04, 0.02), wood, 0, 0.75, -0.2);
    setChair(st, 0);
  }
  chairColliders();
}

// ---------- 自助餐台 ----------
const stationAt = {};
function buildBuffet() {
  const { x1, x2, z1, z2, top } = ISLAND;
  const w = x2 - x1, d = z2 - z1, cx = (x1 + x2) / 2, cz = (z1 + z2) / 2;
  // 台身：深色亮漆面板 + 黄铜踢脚 + 灯带 + 大理石台面
  blk(w - 0.1, 0.1, d - 0.12, M.brass, cx, Y0, cz);
  blk(w - 0.06, top - Y0 - 0.15, d - 0.06, M.lacq, cx, Y0 + 0.1, cz, { r: 0.02, cast: true });
  for (let x = x1 + 0.6; x < x2 - 0.3; x += 1.2) blk(0.9, 0.5, 0.012, M.dark, x + 0.3, Y0 + 0.22, z1 + 0.025, { r: 0.004 });
  blk(w, 0.025, 0.02, M.cove, cx, Y0 + 0.1, z1 + 0.03);
  blk(w + 0.08, 0.05, d + 0.08, M.marbleDark, cx, top - 0.05, cz, { r: 0.015, cast: true });
  col(x1 - 0.05, x2 + 0.05, Y0, top + 0.6, z1 - 0.05, z2 + 0.05);
  navOnly(x1 - 0.1, x2 + 0.1, z1 - 0.3, z2); // 托盘滑轨伸到台前
  // 托盘滑轨（客人一侧）
  blk(w - 0.4, 0.03, 0.26, M.steel, cx, top - 0.2, z1 - 0.13, { r: 0.008 });
  for (let x = x1 + 0.4; x <= x2 - 0.4; x += 2.1) blk(0.03, 0.18, 0.2, M.steel, x, top - 0.38, z1 - 0.1);
  // 防喷溅玻璃罩：立柱 + 斜玻璃 + 顶层玻璃搁板 + 菜名牌
  const gy = top + 0.42;
  const postX = [x1 + 0.1, ...DISHES.slice(1).map((d0, i) => (d0.x + DISHES[i].x) / 2), x2 - 0.1];
  for (const x of postX) {
    part(cyl(0.014, 0.014, 0.5, 10), M.brass, x, top + 0.25, z1 + 0.12, {});
    part(cyl(0.014, 0.014, 0.5, 10), M.brass, x, top + 0.25, z1 + 0.62, {});
    part(cyl(0.012, 0.012, 0.52, 8), M.brass, x, gy + 0.02, z1 + 0.37, { rx: Math.PI / 2 });
  }
  const gw = w - 0.2;
  const g1 = part(gk('guard1', () => new THREE.PlaneGeometry(gw, 0.42)), M.guard, cx, gy - 0.1, z1 + 0.1, { rx: -0.55 }); g1.renderOrder = 3;
  const g2 = part(gk('guard2', () => new THREE.PlaneGeometry(gw, 0.5)), M.guard, cx, gy + 0.03, z1 + 0.37, { rx: -Math.PI / 2 }); g2.renderOrder = 3;
  part(bx(gw, 0.012, 0.012), M.brass, cx, gy + 0.02, z1 + 0.12);
  part(bx(gw, 0.012, 0.012), M.brass, cx, gy + 0.02, z1 + 0.62);
  // 每个档口
  for (const d2 of DISHES) {
    stationAt[d2.key] = d2.x;
    // 斜立的菜名牌：黄铜底座 + 深色背板 + 米色卡片（面朝客人、略微仰起）；七张卡片共用一张图集
    const di = DISHES.indexOf(d2);
    const cg = new THREE.PlaneGeometry(0.3, 0.075); { const uv = cg.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setY(k, 1 - (di + 1 - uv.getY(k)) / DISHES.length); }
    const card = part(cg, cardAtlas(), d2.x, top + 0.062, z1 + 0.07, {});
    card.rotation.order = 'YXZ'; card.rotation.set(-0.45, Math.PI, 0);
    const back = part(rbox(0.32, 0.095, 0.008, 0.003), M.lacq, d2.x, top + 0.062, z1 + 0.079, { order: 'YXZ', ry: Math.PI, rx: -0.45 });
    back.rotation.set(-0.45, Math.PI, 0);
    blk(0.2, 0.014, 0.05, M.brass, d2.x, top, z1 + 0.09, { r: 0.004 });
    DISPLAY[d2.key](d2.x, top, (z1 + z2) / 2 + 0.05);
  }
  // 餐盘堆（拿盘子）
  plateStack.base = new V3(PLATE_X, top, z1 + 0.32);
  plateStackMesh(PLATE_X, top + 0.002, z1 + 0.32, 14);
  part(cyl(0.16, 0.16, 0.012, 24), M.steel, PLATE_X, top + 0.004, z1 + 0.32);
  plateStack.topY = top + 0.002 + 14 * 0.012;
  // 右端大花艺
  bigFlowers(8.15, top, 35.5);
  // 台后：厨师备餐台 + 背墙
  blk(12, 0.9, 0.7, M.lacq, 0, Y0, 39.0, { r: 0.02, cast: true });
  blk(12.1, 0.05, 0.76, M.marble, 0, Y0 + 0.9, 39.0, { r: 0.01 });
  col(-6.05, 6.05, Y0, Y0 + 1.2, 38.6, 39.8);
  // 备餐台上的东西：汤桶、调料架、切板、盘子
  for (const x of [-4.8, -4.1]) { part(cyl(0.16, 0.16, 0.34, 20), M.steel, x, Y0 + 0.95 + 0.17, 39.05, {}); part(cyl(0.165, 0.165, 0.02, 20), M.steel, x, Y0 + 1.29 + 0.01, 39.05, {}); part(sph(0.025, 8, 6), M.black, x, Y0 + 1.32, 39.05, {}); }
  blk(0.6, 0.03, 0.4, M.board, 1.5, Y0 + 0.95, 39.0, { r: 0.008 });
  for (let k = 0; k < 6; k++) part(cyl(0.025, 0.025, 0.09, 10), k % 2 ? M.dark : M.steel, -1.5 + k * 0.08, Y0 + 0.95 + 0.045, 39.25, {});
  plateStackMesh(3.6, Y0 + 0.952, 39.0, 8); plateStackMesh(4.0, Y0 + 0.952, 39.0, 8);
  // 加热灯（牛排档口上方）
  for (const e of [-0.45, 0.45]) {
    part(cyl(0.008, 0.008, 0.55, 6), M.brass, e, gy + 0.3, z1 + 0.37, {});
    part(cyl(0.05, 0.11, 0.12, 16, true), M.brass, e, gy + 0.03 + 0.6 - 0.12, z1 + 0.37, {});
    part(sph(0.045, 10, 8), M.heatLamp, e, gy + 0.5, z1 + 0.37, {});
  }
}
const plateStack = { base: null, topY: 0 };
/** 一摞盘子：下面 n-2 个合成一个带棱的车削体，最上面两只是真盘子 */
function plateStackMesh(x, y, z, n) {
  const k = n - 2, H = k * 0.012;
  const pts = [[0, 0], [0.07, 0], [0.09, 0.005], [0.128, 0.016]];
  for (let i = 1; i <= k; i++) pts.push([0.134, i * 0.012 - 0.003], [0.13, i * 0.012]);
  pts.push([0.12, H], [0, H]);
  part(lathe('pstack' + n, pts, 24), M.porcelain, x, y, z, {});
  for (let i = 0; i < 2; i++) part(plateGeo(), M.porcelain, x, y + H + i * 0.012, z, {});
}
function cardAtlas() {
  if (M.cardAtlas) return M.cardAtlas;
  const W = 320, H = 80;
  const tex = canvasTex(W, H * DISHES.length, (g) => {
    g.fillStyle = '#f6efe2'; g.fillRect(0, 0, W, H * DISHES.length);
    g.font = `bold 40px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#3a2a18';
    DISHES.forEach((d, i) => g.fillText(d.t, W / 2, H * i + H / 2));
  });
  M.cardAtlas = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 });
  return M.cardAtlas;
}
function chafing(x, y, z, w, d, fill) {
  // 长方形保温餐炉：支架 + 水盆 + 食物盘 + 半开翻盖 + 酒精炉
  const g = new THREE.Group(); g.position.set(x, y, z); S.add(g);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) part(cyl(0.008, 0.008, 0.14, 6), M.steel, sx * (w / 2 - 0.02), 0.07, sz * (d / 2 - 0.02), { parent: g });
  part(rbox(w, 0.08, d, 0.015), M.steel, 0, 0.14 + 0.04, 0, { parent: g, cast: true });
  part(bx(w - 0.04, 0.01, d - 0.04), M.steelDark, 0, 0.215, 0, { parent: g });
  const food = new THREE.Group(); food.position.y = 0.21; g.add(food); fill(food, w - 0.06, d - 0.06);
  const lid = part(cyl(d / 2, d / 2, w, 20, true, 0, Math.PI * 0.55), M.steel, 0, 0.22, -d * 0.02, { parent: g, rz: Math.PI / 2, rx: 0 });
  lid.rotation.order = 'ZYX'; lid.rotation.set(Math.PI / 2 + 0.9, 0, Math.PI / 2);
  part(bx(0.05, 0.015, 0.015), M.goldPol, 0, 0.22 + d * 0.5, -d * 0.2, { parent: g });
  for (const sx of [-0.25, 0.25]) { part(cyl(0.03, 0.03, 0.05, 10), M.steelDark, sx * w, 0.03, 0, { parent: g }); part(gk('bf', () => { const c = new THREE.ConeGeometry(0.018, 0.05, 8); return c; }), M.blueFlame, sx * w, 0.075, 0, { parent: g }); }
  return g;
}
function roundChafing(x, y, z, r, fill) {
  const g = new THREE.Group(); g.position.set(x, y, z); S.add(g);
  part(cyl(r + 0.01, r - 0.02, 0.12, 24), M.steel, 0, 0.06 + 0.04, 0, { parent: g, cast: true });
  for (let k = 0; k < 3; k++) { const a = k / 3 * TAU; part(cyl(0.008, 0.008, 0.1, 6), M.goldPol, Math.cos(a) * r * 0.8, 0.05, Math.sin(a) * r * 0.8, { parent: g }); }
  const food = new THREE.Group(); food.position.y = 0.16; g.add(food); fill(food, r);
  // 打开的圆顶盖立在后方（铰链）
  // 圆顶翻盖：绕后沿铰链掀开约 110°
  const hinge = new THREE.Group(); hinge.position.set(0, 0.165, -r - 0.005); hinge.rotation.x = -1.9; g.add(hinge);
  part(gk('dome' + r, () => { const d = new THREE.SphereGeometry(r + 0.008, HIGH ? 28 : 16, HIGH ? 10 : 6, 0, TAU, 0, Math.PI / 2); d.scale(1, 0.55, 1); return d; }), M.steelDS, 0, 0, r + 0.005, { parent: hinge, cast: true });
  part(cyl(r + 0.012, r + 0.012, 0.012, 28, true), M.steel, 0, 0.004, r + 0.005, { parent: hinge });
  part(sph(0.018, 10, 8), M.goldPol, 0, (r + 0.008) * 0.55 + 0.012, r + 0.005, { parent: hinge });
  part(cyl(0.006, 0.006, 0.03, 6), M.goldPol, 0, (r + 0.008) * 0.55, r + 0.005, { parent: hinge });
  for (const sx of [-1, 1]) part(bx(0.02, 0.04, 0.02), M.steel, sx * r * 0.5, 0.17, -r - 0.01, { parent: g });
  part(gk('bf2', () => new THREE.ConeGeometry(0.02, 0.05, 8)), M.blueFlame, 0, 0.035, 0, { parent: g });
  return g;
}
function bowl(x, y, z, r, h, m = M.porcelain) {
  const pts = [[0, 0], [r * 0.45, 0], [r * 0.5, 0.01], [r * 0.85, h * 0.45], [r, h], [r * 0.97, h + 0.006], [r * 0.9, h * 0.8], [r * 0.45, 0.02], [0, 0.018]];
  return part(lathe(`bowl${r},${h}`, pts, 32), m, x, y, z, { cast: true });
}
/** 把一份菜在 group 里复制 n 次，排成一片（用于展示） */
function spread(g, key, n, w, d, s = 1) {
  const cols = Math.ceil(Math.sqrt(n * w / d)), rows = Math.ceil(n / cols);
  for (let i = 0; i < n; i++) {
    const c = i % cols, r = Math.floor(i / cols);
    const sub = new THREE.Group(); sub.position.set((c + 0.5) / cols * w - w / 2, 0, (r + 0.5) / rows * d - d / 2); sub.rotation.y = rr(0, TAU); sub.scale.setScalar(s); g.add(sub);
    FOOD[key](sub);
  }
}
const DISPLAY = {
  salad(x, y, z) {
    bowl(x - 0.3, y, z - 0.05, 0.26, 0.13);
    const g = new THREE.Group(); g.position.set(x - 0.3, y + 0.07, z - 0.05); g.scale.setScalar(2.4); S.add(g); FOOD.salad(g);
    const g2 = new THREE.Group(); g2.position.set(x - 0.42, y + 0.07, z - 0.1); g2.scale.setScalar(2.1); g2.rotation.y = 2; S.add(g2); FOOD.salad(g2);
    for (const [bx2, key] of [[0.18, 'tom'], [0.45, 'crou'], [0.32, 'corn']]) {
      bowl(x + bx2, y, z + (key === 'corn' ? 0.25 : 0), 0.1, 0.07);
      for (let i = 0; i < 10; i++) {
        const px = x + bx2 + rr(-0.05, 0.05), pz = z + (key === 'corn' ? 0.25 : 0) + rr(-0.05, 0.05), py = y + 0.055 + rr(0, 0.015);
        if (key === 'tom') part(sph(0.012, 10, 8), F.tomato, px, py, pz, {});
        else if (key === 'crou') part(rbox(0.014, 0.014, 0.014, 0.003), F.crouton, px, py, pz, { ry: rr(0, 3) });
        else for (let k = 0; k < 3; k++) part(sph(0.005, 6, 4), F.corn, px + rr(-0.01, 0.01), py, pz + rr(-0.01, 0.01), {});
      }
    }
    part(cyl(0.006, 0.006, 0.28, 6), M.steel, x - 0.05, y + 0.16, z - 0.1, { rz: 0.9 });
  },
  bread(x, y, z) {
    for (const [ox, s] of [[-0.3, 1], [0.3, 0.9]]) {
      part(lathe('basket', [[0, 0], [0.2, 0], [0.24, 0.06], [0.26, 0.1], [0.25, 0.105], [0.22, 0.06], [0.18, 0.01], [0, 0.01]], 24), M.wicker, x + ox, y, z, { s, cast: true });
      const g = new THREE.Group(); g.position.set(x + ox, y + 0.03, z); S.add(g);
      for (let i = 0; i < 6; i++) { const sub = new THREE.Group(); const a = i / 6 * TAU; sub.position.set(Math.cos(a) * 0.1, (i % 2) * 0.02, Math.sin(a) * 0.1); sub.rotation.y = -a; sub.scale.setScalar(1.6); g.add(sub); FOOD.bread(sub); }
    }
    // 切板上的整根法棍
    blk(0.5, 0.025, 0.2, M.board, x, y, z + 0.27, { r: 0.006 });
    part(cyl(0.032, 0.032, 0.44, 16), F.crustBread, x, y + 0.055, z + 0.27, { rz: Math.PI / 2, s: [1, 1, 0.8] });
    for (let k = 0; k < 5; k++) part(bx(0.006, 0.006, 0.05), F.crumb[1], x - 0.16 + k * 0.08, y + 0.082, z + 0.27, { ry: 0.6 });
  },
  sushi(x, y, z) {
    for (const ox of [-0.3, 0.3]) {
      blk(0.52, 0.02, 0.32, M.slate, x + ox, y, z, { r: 0.006, cast: true });
      for (const sx of [-1, 1]) blk(0.03, 0.03, 0.3, M.dark, x + ox + sx * 0.2, y - 0.03 + 0.03, z, {});
      const g = new THREE.Group(); g.position.set(x + ox, y + 0.02, z); g.scale.setScalar(1.25); S.add(g);
      FOOD.sushi(g);
      const g2 = new THREE.Group(); g2.position.set(x + ox, y + 0.02, z + 0.09); g2.scale.setScalar(1.25); S.add(g2); FOOD.sushi(g2);
    }
  },
  steak(x, y, z) {
    // 切肉板 + 烤牛肉
    blk(0.6, 0.04, 0.38, M.board, x, y, z, { r: 0.01, cast: true });
    const roast = part(sph(0.12, 20, 14), F.crust, x - 0.06, y + 0.07, z, { s: [1.5, 0.7, 0.85], cast: true });
    part(cyl(0.085, 0.085, 0.01, 20), F.beefCut, x + 0.12, y + 0.07, z, { rz: Math.PI / 2, s: [0.75, 1, 0.95] });
    for (let k = 0; k < 4; k++) part(rbox(0.11, 0.012, 0.075, 0.004), F.beefCut, x + 0.2 + k * 0.012, y + 0.05 + k * 0.004, z - 0.1 + k * 0.05, { ry: 0.3, rz: -0.35 });
    part(cyl(0.004, 0.004, 0.3, 6), M.steel, x + 0.05, y + 0.15, z + 0.15, { rz: 1.2 });
    chafing(x - 0.55, y, z, 0.42, 0.3, (g, w, d) => { for (let i = 0; i < 6; i++) { const sub = new THREE.Group(); sub.position.set(-w / 2 + (i % 3 + 0.5) * w / 3, 0, -d / 4 + Math.floor(i / 3) * d / 2); sub.scale.setScalar(1.05); sub.rotation.y = rr(-0.4, 0.4); g.add(sub); part(steakGeo(), F.crust, 0, 0.003, 0, { parent: sub }); } });
    chafing(x + 0.55, y, z, 0.42, 0.3, (g, w, d) => { for (let i = 0; i < 12; i++) part(cyl(0.0042, 0.0048, 0.13, 6), F.asparagus, rr(-w / 2.5, w / 2.5), 0.008 + (i % 3) * 0.006, rr(-d / 3, d / 3), { parent: g, rz: Math.PI / 2, ry: rr(-0.3, 0.3) }); for (let i = 0; i < 6; i++) part(lathe('mash', MASH_PTS, 16), F.mash, rr(-w / 3, w / 3), 0, rr(-d / 3, d / 3), { parent: g, s: 1.2 }); });
  },
  pasta(x, y, z) {
    roundChafing(x - 0.32, y, z, 0.2, (g, r) => { for (let i = 0; i < 4; i++) { const sub = new THREE.Group(); const a = i / 4 * TAU; sub.position.set(Math.cos(a) * r * 0.45, 0, Math.sin(a) * r * 0.45); sub.scale.setScalar(1.3); g.add(sub); FOOD.pasta(sub); } });
    roundChafing(x + 0.32, y, z, 0.2, (g, r) => { part(cyl(r - 0.01, r - 0.01, 0.01, 24), F.soup, 0, 0.0, 0, { parent: g }); for (let i = 0; i < 6; i++) part(sph(0.012, 8, 6), F.carrot, rr(-r / 2, r / 2), 0.008, rr(-r / 2, r / 2), { parent: g, s: [1, 0.5, 1] }); });
    part(sph(0.04, 10, 6, 0), M.steel, x + 0.42, y + 0.2, z + 0.05, { s: [1, 0.5, 1] });
    part(cyl(0.005, 0.005, 0.3, 6), M.steel, x + 0.36, y + 0.32, z + 0.05, { rz: 0.5 });
  },
  fruit(x, y, z) {
    // 两层水果架
    part(cyl(0.3, 0.3, 0.02, 32), M.porcelain, x - 0.15, y + 0.01, z, { cast: true });
    part(cyl(0.015, 0.015, 0.26, 8), M.goldPol, x - 0.15, y + 0.15, z, {});
    part(cyl(0.18, 0.18, 0.015, 28), M.porcelain, x - 0.15, y + 0.28, z, {});
    const g = new THREE.Group(); g.position.set(x - 0.15, y + 0.02, z); g.scale.setScalar(1.8); S.add(g); FOOD.fruit(g);
    const g2 = new THREE.Group(); g2.position.set(x - 0.15, y + 0.29, z); g2.scale.setScalar(1.3); g2.rotation.y = 1.5; S.add(g2); FOOD.fruit(g2);
    // 整个菠萝
    part(sph(0.07, 14, 10), F.pineapple, x + 0.32, y + 0.09, z + 0.05, { s: [1, 1.35, 1] });
    for (let k = 0; k < 9; k++) part(leafGeo(0.025, 0.16, 0.2, k), F.pineLeaf, x + 0.32, y + 0.17, z + 0.05, { rx: -1.2 + (k % 3) * 0.25, ry: k / 9 * TAU, order: 'YXZ' });
    // 半个西瓜
    part(sectorGeo('halfmelon', 0.16, TAU, 0.02, C_MELON), F.melon, x + 0.3, y + 0.0, z - 0.18, { rx: 0 });
    part(sph(0.16, 18, 10, 0), mat(0x2f6b25, { roughness: 0.4 }), x + 0.3, y + 0.0, z - 0.18, { s: [1, -0.0001, 1] });
  },
  dessert(x, y, z) {
    // 两个蛋糕架上放整只蛋糕（切掉一块），旁边马卡龙塔、慕斯杯
    for (const [ox, fn, key] of [[-0.32, C_CAKE, 'wholeCake'], [0.05, C_CHOC, 'wholeChoc']]) {
      part(cyl(0.02, 0.06, 0.12, 12), M.goldPol, x + ox, y + 0.06, z - 0.02, {});
      part(cyl(0.16, 0.16, 0.012, 32), M.porcelain, x + ox, y + 0.126, z - 0.02, {});
      part(sectorGeo(key, 0.13, TAU * 0.84, 0.1, fn, HIGH ? 14 : 7), F.cake, x + ox, y + 0.132, z - 0.02, { ry: 0.6, cast: true });
      for (let k = 0; k < 8; k++) { const a = 0.6 + (k + 0.5) / 8 * TAU * 0.84 - TAU * 0.42; if (fn === C_CAKE) strawberry(S, x + ox + Math.cos(a) * 0.1, y + 0.232, z - 0.02 - Math.sin(a) * 0.1, 0.9, a); else part(sph(0.012, 8, 6), F.cream, x + ox + Math.cos(a) * 0.1, y + 0.238, z - 0.02 - Math.sin(a) * 0.1, {}); }
    }
    // 马卡龙塔
    const mx = x + 0.38, mz = z - 0.05;
    for (let lay = 0; lay < 6; lay++) {
      const rad = 0.09 - lay * 0.014, n = Math.max(3, Math.round(rad * 70));
      for (let k = 0; k < n; k++) {
        const a = k / n * TAU + lay * 0.3; const mm = F.mac[(k + lay) % F.mac.length];
        const px = mx + Math.cos(a) * rad, pz = mz + Math.sin(a) * rad, py = y + 0.02 + lay * 0.04;
        part(sph(0.017, 12, 8), mm, px, py, pz, { s: [1, 0.36, 1], rz: 1.3, ry: -a, order: 'YXZ' });
      }
    }
    part(cyl(0.004, 0.035, 0.26, 10), M.goldPol, mx, y + 0.13, mz, {});
    for (let i = 0; i < 6; i++) { const g = new THREE.Group(); g.position.set(x - 0.4 + (i % 3) * 0.07, y, z + 0.24 + Math.floor(i / 3) * 0.08 - 0.06); g.scale.setScalar(1.1); S.add(g); part(cyl(0.02, 0.016, 0.006, 14), F.choco, 0, 0.003, 0, { parent: g }); part(cyl(0.021, 0.02, 0.016, 14), F.cream, 0, 0.014, 0, { parent: g }); part(cyl(0.022, 0.021, 0.012, 14), F.choco, 0, 0.028, 0, { parent: g }); part(cyl(0.022, 0.022, 0.002, 14), F.cocoa, 0, 0.035, 0, { parent: g }); part(cyl(0.025, 0.02, 0.045, 14, true), M.crystal, 0, 0.0225, 0, { parent: g }); }
  },
};
function bigFlowers(x, y, z) {
  part(lathe('bigvase', [[0, 0], [0.12, 0], [0.16, 0.08], [0.15, 0.25], [0.09, 0.4], [0.1, 0.45], [0.095, 0.45], [0.08, 0.4], [0, 0.39]], 28), M.porcelain, x, y, z, { cast: true });
  const cols = [0xf5f0e6, 0xf2b6c3, 0xe85d75, 0xfff4d6, 0xc9a2d8];
  for (let k = 0; k < (HIGH ? 26 : 14); k++) {
    const a = rr(0, TAU), tilt = rr(0.1, 0.8), L = rr(0.35, 0.6);
    const tx = x + Math.cos(a) * Math.sin(tilt) * L, ty = y + 0.4 + Math.cos(tilt) * L, tz = z + Math.sin(a) * Math.sin(tilt) * L;
    const stem = part(gk('stemG2', () => { const g = new THREE.CylinderGeometry(0.004, 0.004, 1, 4); g.translate(0, 0.5, 0); return g; }), M.leaf, x, y + 0.38, z, { s: [1, L, 1] });
    stem.rotation.set(Math.sin(a) * tilt, 0, -Math.cos(a) * tilt);
    const b = part(gk('bloomG', () => null) || sph(0.04, 10, 8), mat(cols[k % cols.length], { roughness: 0.6 }), tx, ty, tz, { s: 1.8 });
    if (k % 3 === 0) part(leafGeo(0.06, 0.16, 0.3, k), M.leaf2, x, y + 0.4, z, { ry: a, rx: -0.6 });
  }
}

// ---------- 角落：饮品台 + 蛋糕柜 + 迎宾台 + 柱子 + 绿植 + 油画 ----------
function buildDrinks() {
  const x1 = 10.2, x2 = 13.45, z1 = 38.55, z2 = 39.75, top = Y0 + 0.92;
  const cx = (x1 + x2) / 2, cz = (z1 + z2) / 2;
  blk(x2 - x1, top - Y0 - 0.05, z2 - z1, M.lacq, cx, Y0, cz, { r: 0.02, cast: true });
  blk(x2 - x1 + 0.06, 0.05, z2 - z1 + 0.06, M.marble, cx, top - 0.05, cz, { r: 0.01 });
  col(x1, x2, Y0, top + 0.5, z1, z2);
  // 果汁分配器 ×3
  const juices = [0xf7a21b, 0xd8263b, 0xf4e58a];
  juices.forEach((c, i) => {
    const x = x1 + 0.45 + i * 0.4;
    part(cyl(0.1, 0.1, 0.06, 20), M.steel, x, top + 0.03, z1 + 0.5, {});
    part(cyl(0.085, 0.085, 0.32, 20, true), M.crystal, x, top + 0.22, z1 + 0.5, {});
    part(cyl(0.08, 0.08, 0.24, 20), new THREE.MeshPhysicalMaterial({ color: c, transparent: true, opacity: 0.85, roughness: 0.1, clearcoat: 1 }), x, top + 0.18, z1 + 0.5, {});
    part(cyl(0.09, 0.09, 0.03, 20), M.steel, x, top + 0.395, z1 + 0.5, {});
    part(bx(0.03, 0.05, 0.05), M.steel, x, top + 0.09, z1 + 0.38, {});
    if (i === 2) for (let k = 0; k < 3; k++) part(cyl(0.03, 0.03, 0.004, 14), F.orange, x + rr(-0.03, 0.03), top + 0.12 + k * 0.06, z1 + 0.5, { rx: 1.2 });
  });
  // 咖啡机
  const kx = x2 - 0.55;
  blk(0.5, 0.45, 0.45, M.steel, kx, top, z1 + 0.6, { r: 0.04, cast: true });
  blk(0.44, 0.08, 0.06, M.black, kx, top + 0.32, z1 + 0.37, { r: 0.01 });
  for (const e of [-0.1, 0.1]) part(cyl(0.025, 0.02, 0.05, 10), M.black, kx + e, top + 0.24, z1 + 0.42, {});
  blk(0.42, 0.012, 0.16, M.steelDark, kx, top + 0.02, z1 + 0.4);
  for (let i = 0; i < 4; i++) part(lathe('cup', [[0, 0], [0.03, 0], [0.04, 0.06], [0.042, 0.065], [0.038, 0.062], [0.028, 0.006], [0, 0.006]], 16), M.porcelain, kx - 0.32 + i * 0.0, top + i * 0.05, z1 + 0.2, {});
  // 玻璃杯架
  for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) part(cyl(0.035, 0.03, 0.12, 14, true), M.crystal, x1 + 0.4 + c * 0.09, top + 0.06, z1 + 0.15 + r * 0.09, {});
  const lab = textTex('饮品 · 咖啡', { w: 512, h: 96, size: 60, color: '#e8c987' });
  blk(1.8, 0.4, 0.04, M.lacq, cx, Y0 + 2.1, z2 + 0.02, { r: 0.01 });
  const s = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.3), new THREE.MeshBasicMaterial({ map: lab, transparent: true, toneMapped: false }));
  s.position.set(cx, Y0 + 2.3, z2 - 0.005); s.rotation.y = Math.PI; S.add(s);
}
function buildCakeCase() {
  const x1 = -13.45, x2 = -10.2, z1 = 38.55, z2 = 39.75, top = Y0 + 0.95;
  const cx = (x1 + x2) / 2, cz = (z1 + z2) / 2;
  blk(x2 - x1, top - Y0, z2 - z1, M.lacq, cx, Y0, cz, { r: 0.02, cast: true });
  blk(x2 - x1 - 0.1, 0.03, z2 - z1 - 0.1, M.cove, cx, top - 0.05, z1 + 0.01);
  col(x1, x2, Y0, top + 0.6, z1, z2);
  // 弧形玻璃柜罩
  const dome = part(gk('cakeDome', () => new THREE.CylinderGeometry(0.55, 0.55, x2 - x1 - 0.1, 24, 1, true, -Math.PI / 2, Math.PI)), M.guard, cx, top, cz, { rz: Math.PI / 2 });
  dome.renderOrder = 3; dome.scale.set(1, 1, 1);
  for (const ox of [-1.1, 0, 1.1]) {
    part(cyl(0.16, 0.16, 0.012, 28), M.porcelain, cx + ox, top + 0.006, cz, {});
    part(sectorGeo(ox ? 'caseCake' : 'caseChoc', 0.13, TAU * (ox ? 0.75 : 0.9), 0.11, ox ? C_CAKE : C_CHOC, HIGH ? 14 : 7), F.cake, cx + ox, top + 0.012, cz, { ry: ox });
    for (let k = 0; k < 6; k++) { const a = k / 6 * TAU; if (ox) strawberry(S, cx + ox + Math.cos(a) * 0.09, top + 0.122, cz + Math.sin(a) * 0.09, 0.8, a); }
  }
  const lab = textTex('甜品 · 蛋糕', { w: 512, h: 96, size: 60, color: '#e8c987' });
  blk(1.8, 0.4, 0.04, M.lacq, cx, Y0 + 2.1, z2 + 0.02, { r: 0.01 });
  const s = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.3), new THREE.MeshBasicMaterial({ map: lab, transparent: true, toneMapped: false }));
  s.position.set(cx, Y0 + 2.3, z2 - 0.005); s.rotation.y = Math.PI; S.add(s);
}
function column(x, z) {
  const h = YC - Y0;
  part(cyl(0.3, 0.3, 0.16, 24), M.marbleDark, x, Y0 + 0.08, z, { cast: true });
  part(cyl(0.26, 0.28, 0.08, 24), M.gold, x, Y0 + 0.2, z, {});
  part(cyl(0.22, 0.24, h - 0.7, 24), M.marble, x, Y0 + 0.24 + (h - 0.7) / 2, z, { cast: true });
  for (let k = 0; k < 12; k++) { const a = k / 12 * TAU; part(cyl(0.012, 0.012, h - 0.9, 6), M.beam, x + Math.cos(a) * 0.228, Y0 + 0.34 + (h - 0.9) / 2, z + Math.sin(a) * 0.228, {}); }
  part(lathe('capital', [[0.24, 0], [0.26, 0.04], [0.3, 0.12], [0.36, 0.2], [0.38, 0.26], [0.38, 0.3], [0, 0.3]], 28), M.gold, x, YC - 0.46, z, {});
  part(cyl(0.4, 0.4, 0.16, 4), M.white, x, YC - 0.08, z, { ry: Math.PI / 4 });
  col(x - 0.3, x + 0.3, Y0, YC, z - 0.3, z + 0.3);
}
function drawSea(g, w, h, seed) {
  {
    const r = rng(seed);
    const sunset = seed % 2 === 0;
    const sky = g.createLinearGradient(0, 0, 0, h * 0.6);
    if (sunset) { sky.addColorStop(0, '#2b3a67'); sky.addColorStop(0.55, '#e07a5f'); sky.addColorStop(1, '#f2cc8f'); } else { sky.addColorStop(0, '#5fa8d3'); sky.addColorStop(1, '#e8f1f2'); }
    g.fillStyle = sky; g.fillRect(0, 0, w, h * 0.6);
    g.fillStyle = sunset ? 'rgba(255,220,150,0.9)' : 'rgba(255,255,240,0.9)'; g.beginPath(); g.arc(w * (0.3 + r() * 0.4), h * 0.52, 28, 0, TAU); g.fill();
    for (let i = 0; i < 9; i++) { g.fillStyle = `rgba(255,255,255,${0.15 + r() * 0.25})`; g.beginPath(); g.ellipse(r() * w, r() * h * 0.4, 40 + r() * 60, 8 + r() * 10, 0, 0, TAU); g.fill(); }
    const sea = g.createLinearGradient(0, h * 0.6, 0, h);
    sea.addColorStop(0, sunset ? '#3d5a80' : '#1d6fa3'); sea.addColorStop(1, sunset ? '#1b2a41' : '#0b3c5d');
    g.fillStyle = sea; g.fillRect(0, h * 0.6, w, h * 0.4);
    for (let i = 0; i < 160; i++) { g.strokeStyle = `rgba(255,255,255,${r() * 0.3})`; g.lineWidth = 1 + r() * 2; const y = h * 0.6 + r() * h * 0.4; const x = r() * w; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 10, y - 3, x + 20 + r() * 20, y); g.stroke(); }
    // 帆船
    const bx2 = w * (0.55 + r() * 0.3), by = h * 0.66;
    g.fillStyle = '#2a1a12'; g.beginPath(); g.moveTo(bx2 - 40, by); g.lineTo(bx2 + 40, by); g.lineTo(bx2 + 30, by + 10); g.lineTo(bx2 - 30, by + 10); g.fill();
    g.fillStyle = '#f7f1e3'; g.beginPath(); g.moveTo(bx2, by - 4); g.lineTo(bx2, by - 90); g.lineTo(bx2 + 36, by - 8); g.fill();
    g.beginPath(); g.moveTo(bx2 - 3, by - 6); g.lineTo(bx2 - 3, by - 70); g.lineTo(bx2 - 34, by - 8); g.fill();
    for (let i = 0; i < 2000; i++) { g.fillStyle = `rgba(0,0,0,${r() * 0.05})`; g.fillRect(r() * w, r() * h, 2, 2); }
  }
}
// 四幅海景画画在同一张图集上（2×2），画布网格合并成一个绘制调用
const SEA_SEEDS = [3, 4, 6, 7];
function seaAtlas() {
  if (M.seaAtlas) return M.seaAtlas;
  const tex = canvasTex(1024, 704, (g) => {
    SEA_SEEDS.forEach((seed, i) => { g.save(); g.translate((i % 2) * 512, Math.floor(i / 2) * 352); g.beginPath(); g.rect(0, 0, 512, 352); g.clip(); drawSea(g, 512, 352, seed); g.restore(); });
  });
  M.seaAtlas = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75 });
  return M.seaAtlas;
}
function painting(x, y, z, ry, w, h, seed) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; S.add(g);
  const fr = 0.08;
  for (const [fw, fh, fx, fy] of [[w + fr * 2, fr, 0, h / 2 + fr / 2], [w + fr * 2, fr, 0, -h / 2 - fr / 2], [fr, h, -w / 2 - fr / 2, 0], [fr, h, w / 2 + fr / 2, 0]]) {
    const m = new THREE.Mesh(rbox(fw, fh, 0.06, 0.02), M.gold); m.position.set(fx, fy, 0.03); g.add(m);
  }
  const pg = new THREE.PlaneGeometry(w, h); const i = SEA_SEEDS.indexOf(seed); const u0 = (i % 2) * 0.5, v0 = 0.5 - Math.floor(i / 2) * 0.5;
  { const uv = pg.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, u0 + uv.getX(k) * 0.5, v0 + uv.getY(k) * 0.5); }
  const c = new THREE.Mesh(pg, seaAtlas()); c.position.z = 0.02; g.add(c);
  // 画灯
  const lamp = new THREE.Mesh(cyl(0.02, 0.02, w * 0.6, 10), M.brass); lamp.rotation.z = Math.PI / 2; lamp.position.set(0, h / 2 + 0.18, 0.18); g.add(lamp);
  const glow = new THREE.Mesh(bx(w * 0.58, 0.01, 0.02), M.lampGlow); glow.position.set(0, h / 2 + 0.165, 0.19); g.add(glow);
}
/** 把一组几何（只留 position/normal/color）合并成一个 */
function mergeList(arr, keep = ['position', 'normal', 'color']) {
  const gs = arr.map((g) => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (!keep.includes(k)) g.deleteAttribute(k); g.clearGroups(); return g; });
  const out = mergeGeometries(gs, false); gs.forEach((g) => g.dispose()); return out;
}
function tint(g, c) { const n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; }
/** 散尾葵：一丛拱形羽状叶（叶轴 = 细管，小叶 = 4 个三角形的长条），顶点色由深到浅 */
function palmGeo(seed) {
  const r = rng(seed); const parts = []; const pos = [], col = [];
  const cDark = new THREE.Color(0x2f5a26), cLight = new THREE.Color(0x77a548), cStem = new THREE.Color(0x5b6e2c), c = new THREE.Color();
  const n = 11, base = 0.46;
  const up = new V3(0, 1, 0), side = new V3(), d = new V3(), wv = new V3(), P = new V3(), T = new V3();
  const push = (v, cc) => { pos.push(v.x, v.y, v.z); col.push(cc.r, cc.g, cc.b); };
  for (let k = 0; k < n; k++) {
    const a = k / n * TAU + r() * 0.5, L = 0.85 + r() * 0.5, el = k < 3 ? 0.15 + r() * 0.15 : 0.35 + r() * 0.45;
    const pts = [];
    for (let j = 0; j <= 6; j++) { const t = j / 6; const h = L * (0.06 + 0.62 * el) * Math.pow(t, 1.15); const y = base + L * (0.95 - 0.45 * el) * t - L * 0.5 * el * t * t; pts.push(new V3(Math.cos(a) * h, y, Math.sin(a) * h)); }
    const curve = new THREE.CatmullRomCurve3(pts);
    parts.push(tint(new THREE.TubeGeometry(curve, 10, 0.0065, 3), cStem));
    for (let i = 2; i <= 13; i++) {
      const t = i / 14; curve.getPoint(t, P); curve.getTangent(t, T);
      side.crossVectors(T, up).normalize();
      const ll = 0.06 + 0.2 * Math.pow(Math.sin(Math.PI * t), 0.7), w = 0.012 + 0.012 * Math.sin(Math.PI * t);
      c.copy(cDark).lerp(cLight, t * 0.8 + r() * 0.2);
      for (const sgn of [-1, 1]) {
        d.copy(side).multiplyScalar(sgn * 0.85).addScaledVector(T, 0.55).add(new V3(0, -0.25 - t * 0.35, 0)).normalize();
        wv.copy(T).addScaledVector(d, -T.dot(d)).normalize().multiplyScalar(w);
        const q = (f, ww, droop) => P.clone().addScaledVector(d, ll * f).addScaledVector(wv, ww).add(new V3(0, -droop * ll, 0));
        const b0 = P.clone(), ml = q(0.4, 1, 0.03), mr = q(0.4, -1, 0.03), l2 = q(0.75, 0.6, 0.1), r2v = q(0.75, -0.6, 0.1), tip = q(1, 0, 0.2);
        for (const [x, y, z] of [[b0, ml, mr], [ml, l2, mr], [mr, l2, r2v], [l2, tip, r2v]]) { push(x, c); push(y, c); push(z, c); }
      }
    }
  }
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); lg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); lg.computeVertexNormals();
  parts.push(lg);
  return mergeList(parts);
}
function buildPlants(spots) {
  M.palm = M.palm || new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, side: THREE.DoubleSide });
  M.planter = M.planter || new THREE.MeshPhysicalMaterial({ color: 0x1d3346, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.12 });
  const R = 0.25, H = 0.5;
  const prof = [[0, 0], [0.7, 0], [0.76, 0.04], [0.86, 0.3], [0.95, 0.72], [0.98, 0.9], [1.03, 0.94], [1.03, 1.0], [0.93, 1.0], [0.92, 0.92], [0, 0.9]];
  const pot = new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x * R, y * H)), 20);
  const rim = new THREE.TorusGeometry(R * 1.03, 0.012, 6, 24).rotateX(Math.PI / 2).translate(0, H * 0.97, 0);
  const soil = new THREE.CircleGeometry(R * 0.92, 16).rotateX(-Math.PI / 2).translate(0, H * 0.9 + 0.002, 0);
  const mk = (geo, m, list, cast) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(geo, m, list.length);
    list.forEach((p, i) => im.setMatrixAt(i, mtx(p.x, p.y, p.z, p.rotY, 0, 0, p.s || 1)));
    im.castShadow = cast; im.receiveShadow = true; im.computeBoundingSphere(); S.add(im);
  };
  mk(pot, M.planter, spots, true); mk(rim, M.gold, spots, false); mk(soil, M.soil, spots, false);
  for (const v of [0, 1]) mk(palmGeo(31 + v * 17), M.palm, spots.filter((p) => p.v === v).map((p) => ({ ...p, s: 1 + (p.rotY % 0.2) })), true);
}
/**
 * 水晶吊灯（程序化）：金色灯柱 + 两层 S 形灯臂（8 + 6）+ 烛台 + 灯泡 + 八面体水晶坠和串珠。
 * 局部坐标 y=0 为最下端，y=1.3 接天花吊杆。按材质合并 → 4 个 InstancedMesh 画三盏。
 */
function chandelierGeos() {
  const gold = [], crys = [], wax = [], glow = [];
  const at = (r, a, y) => new V3(Math.cos(a) * r, y, Math.sin(a) * r);
  const facet = (g) => { g = g.index ? g.toNonIndexed() : g; g.computeVertexNormals(); return g; };
  const drop = (p, s = 1) => { crys.push(facet(new THREE.OctahedronGeometry(0.016 * s)).scale(1, 2.3, 1).translate(p.x, p.y - 0.035 * s, p.z)); crys.push(facet(new THREE.OctahedronGeometry(0.008 * s)).translate(p.x, p.y, p.z)); };
  const stem = [[0, 0.16], [0.03, 0.18], [0.08, 0.24], [0.1, 0.3], [0.08, 0.36], [0.03, 0.4], [0.025, 0.5], [0.05, 0.55], [0.025, 0.6], [0.02, 0.86], [0.045, 0.9], [0.02, 0.94], [0.014, 1.3], [0, 1.3]];
  gold.push(new THREE.LatheGeometry(stem.map(([x, y]) => new THREE.Vector2(x, y)), 16));
  gold.push(new THREE.ConeGeometry(0.022, 0.09, 10).rotateX(Math.PI).translate(0, 0.115, 0));
  const tiers = [{ n: 8, y: 0.42, R: 0.56, off: 0 }, { n: 6, y: 0.8, R: 0.34, off: Math.PI / 6 }];
  for (const tr of tiers) {
    const cups = [];
    for (let i = 0; i < tr.n; i++) {
      const a = i / tr.n * TAU + tr.off, y = tr.y;
      const pts = [at(0.03, a, y + 0.02), at(tr.R * 0.35, a, y - 0.07), at(tr.R * 0.75, a, y - 0.05), at(tr.R * 0.97, a, y + 0.03), at(tr.R, a, y + 0.075)];
      gold.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.0085, 5));
      const cp = at(tr.R, a, y + 0.075); cups.push(cp);
      gold.push(new THREE.LatheGeometry([[0, 0], [0.03, 0.004], [0.048, 0.018], [0.046, 0.024], [0.02, 0.012], [0, 0.012]].map(([x, yy]) => new THREE.Vector2(x, yy)), 12).translate(cp.x, cp.y, cp.z));
      wax.push(new THREE.CylinderGeometry(0.011, 0.012, 0.08, 8).translate(cp.x, cp.y + 0.05, cp.z));
      glow.push(new THREE.SphereGeometry(0.017, 8, 6).scale(1, 1.6, 1).translate(cp.x, cp.y + 0.115, cp.z));
      drop(at(tr.R + 0.04, a, y + 0.06), 1.1);
    }
    // 相邻烛台之间垂下的水晶串珠
    for (let i = 0; i < tr.n; i++) {
      const p0 = cups[i], p1 = cups[(i + 1) % tr.n];
      for (let k = 1; k < 8; k++) { const t = k / 8; const p = p0.clone().lerp(p1, t); p.x *= 1.04; p.z *= 1.04; p.y = p0.y - 0.01 - Math.sin(t * Math.PI) * 0.1; crys.push(facet(new THREE.OctahedronGeometry(0.009)).translate(p.x, p.y, p.z)); }
      const mid = p0.clone().lerp(p1, 0.5); mid.x *= 1.04; mid.z *= 1.04; mid.y = p0.y - 0.11; drop(mid, 0.9);
    }
  }
  // 灯盘下方一圈水晶坠
  for (let i = 0; i < 16; i++) drop(at(0.1, i / 16 * TAU, 0.2), 0.9);
  return { gold: mergeList(gold), crys: mergeList(crys), wax: mergeList(wax), glow: mergeList(glow) };
}
function buildChandeliers(spots) {
  const G = chandelierGeos();
  M.chCrystal = M.chCrystal || new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.03, metalness: 0.1, transparent: true, opacity: 0.7, envMapIntensity: 3, emissive: 0x4a3a22, emissiveIntensity: 0.5, clearcoat: 1, depthWrite: false });
  for (const [geo, m] of [[G.gold, M.goldPol], [G.crys, M.chCrystal], [G.wax, M.candle], [G.glow, M.lampGlow]]) {
    const im = new THREE.InstancedMesh(geo, m, spots.length);
    spots.forEach((p, i) => im.setMatrixAt(i, mtx(p.x, p.y, p.z, i * 0.4)));
    im.castShadow = false; im.receiveShadow = false; im.computeBoundingSphere(); S.add(im);
  }
}
// 不阻塞主体构建的模型（吊灯、墙钟）；build() 结尾最多再等 1.2 秒，让 perf 统计尽量包含它们
const lateDecor = [];
async function buildDecor() {
  // 先并行发起所有模型下载（loadGLTF 有缓存，后面按顺序 await 也不会串行等待）
  for (const id of ['modern_ceiling_lamp_01', 'wall_clock']) loadGLTF(modelPath(id)).catch(() => null);
  column(-3.6, 11.4); column(3.6, 11.4); column(-3.6, 31.8); column(3.6, 31.8);
  // 迎宾台
  const hx = -2.9, hz = 12.9;
  blk(0.9, 1.05, 0.5, M.lacq, hx, Y0, hz, { r: 0.03, cast: true });
  blk(0.95, 0.04, 0.55, M.marble, hx, Y0 + 1.05, hz, { r: 0.01 });
  blk(0.86, 0.03, 0.02, M.gold, hx, Y0 + 0.9, hz - 0.255);
  part(cyl(0.006, 0.006, 0.25, 6), M.brass, hx + 0.25, Y0 + 1.2, hz, {});
  part(cyl(0.05, 0.07, 0.07, 12, true), M.lampShade, hx + 0.25, Y0 + 1.33, hz, {});
  blk(0.3, 0.02, 0.22, M.black, hx - 0.1, Y0 + 1.09, hz, { ry: 0.2 });
  col(hx - 0.48, hx + 0.48, Y0, Y0 + 1.2, hz - 0.28, hz + 0.28);
  // 立式菜单牌
  const mb = textTex('今日推荐\n香煎牛排 · 海鲜意面\n寿司拼盘 · 精致甜品', { w: 512, h: 640, size: 52, color: '#f1e3c2', bg: '#1d2621' });
  blk(0.62, 0.8, 0.04, M.lacq, 2.7, Y0 + 0.9, 12.6, { r: 0.01 });
  const ms = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.7), new THREE.MeshStandardMaterial({ map: mb, roughness: 0.8 })); ms.position.set(2.7, Y0 + 1.3, 12.575); ms.rotation.y = Math.PI; S.add(ms);
  for (const e of [-0.25, 0.25]) part(cyl(0.012, 0.012, 1.3, 8), M.brass, 2.7 + e, Y0 + 0.65, 12.62, {});
  col(2.35, 3.05, Y0, Y0 + 1.6, 12.45, 12.8);
  // 油画：侧墙窗间 + 前墙内侧
  const pierCenters = [(WINS[0][1] + WINS[1][0]) / 2, (WINS[1][1] + WINS[2][0]) / 2, (WINS[2][1] + WINS[3][0]) / 2];
  // 端墙段（较宽）挂大画
  for (const sx of [-1, 1]) {
    painting(sx * (XI - 0.03), Y0 + 2.4, 12.0, -sx * Math.PI / 2, 2.2, 1.5, sx > 0 ? 3 : 4);
    painting(sx * (XI - 0.03), Y0 + 2.4, 36.4, -sx * Math.PI / 2, 2.0, 1.4, sx > 0 ? 6 : 7);
  }
  // 绿植：程序化散尾葵（每盆约 1.7 千面；原模型叶子 1 万多面 + 泥土 5 万多面）+ 釉面花盆，全部实例化
  const plants = [[-12.9, 10.7], [12.9, 10.7], [-12.9, 37.6], [12.9, 37.6], [-4.4, 10.7], [4.4, 10.7], [-9.3, 36.6], [9.3, 36.6]];
  buildPlants(plants.map(([x, z], i) => ({ x, y: Y0, z, rotY: rr(0, TAU), v: i % 2 })));
  for (const [x, z] of plants) col(x - 0.3, x + 0.3, Y0, Y0 + 1.2, z - 0.3, z + 0.3);
  // 吊灯：中央三盏程序化水晶吊灯（实例化；原模型每盏 2.6 万面）+ 自助台上方五盏玻璃吊灯（模型，实例化）
  const chand = [[0, 16], [0, 21.5], [0, 27]];
  buildChandeliers(chand.map(([x, z]) => ({ x, y: YC - 1.45, z })));
  for (const [x, z] of chand) {
    part(cyl(0.008, 0.008, 0.2, 6), M.gold, x, YC - 0.12, z, {});
    part(sph(0.13, 12, 8), M.lampGlow, x, YC - 0.95, z, { s: [1, 0.5, 1] });
    part(cyl(0.18, 0.12, 0.06, 20), M.gold, x, YC - 0.04, z, {});
  }
  const glowMat = (re, col, k) => { const cache = new Map(); return (m) => { if (!m.material || !re.test(m.material.name || '') && !(k && m.material.transparent)) return null; if (!cache.has(m.material)) { const c = m.material.clone(); c.emissive = new THREE.Color(col); c.emissiveIntensity = k || 1.2; cache.set(m.material, c); } return cache.get(m.material); }; };
  const pend = [-6.4, -3.2, 0, 3.2, 6.4];
  // 下面两个模型不阻塞构建：下载完再挂到 S（S 已在本区域的组里，会随区域一起隐藏）
  lateDecor.push(instModel('modern_ceiling_lamp_01', pend.map((x) => ({ x, y: YC - 1.25, z: 35.55 })), { parent: S, height: 1.25, cast: false, mat: glowMat(/glass|bulb|light/i, 0xffe0b0, 1.4) }).then((lm) => {
    if (!lm && !disposed) for (const x of pend) { part(cyl(0.004, 0.004, 1.0, 4), M.black, x, YC - 0.5, 35.55, {}); part(sph(0.12, 14, 10), M.lampShade, x, YC - 1.1, 35.55, {}); }
  }).catch((e) => console.warn('餐厅吊灯', e)));
  // 每张桌子上方的鼓形布艺吊灯
  for (const t of TABLES) {
    const y = Y0 + 2.55;
    part(cyl(0.005, 0.005, YC - 0.1 - y - 0.15, 4), M.black, t.x, (YC - 0.1 + y + 0.15) / 2, t.z, {});
    part(cyl(0.3, 0.3, 0.24, 32, true), M.lampShade, t.x, y, t.z, {});
    part(gk('drumIn', () => new THREE.CircleGeometry(0.29, 32).rotateX(Math.PI / 2)), M.lampGlow, t.x, y - 0.06, t.z, {});
    part(cyl(0.3, 0.3, 0.014, 32, true), M.gold, t.x, y + 0.12, t.z, {});
    part(cyl(0.3, 0.3, 0.014, 32, true), M.gold, t.x, y - 0.12, t.z, {});
    part(cyl(0.05, 0.05, 0.05, 12), M.gold, t.x, y + 0.15, t.z, {});
  }
  // 墙钟（迎宾台后的前墙内侧玻璃上没地方，挂在后墙右侧）
  lateDecor.push(tryModel('wall_clock', { parent: S, x: 9.0, y: Y0 + 2.7, z: ZB - 0.03, width: 0.5, rotY: Math.PI, cast: false }).then((clock) => {
  // 钟面玻璃用了 transmission：会让渲染器多跑一遍整场景的透射通道（绘制调用翻倍），换成普通半透明
    // 双面半透明的钟面玻璃默认要画两遍（先背面再正面），薄薄一片画一遍就够
    if (clock) clock.traverse((o) => { if (o.isMesh && o.material && o.material.transparent && o.material.side === THREE.DoubleSide) o.material.forceSinglePass = true; });
    const cl = new Map(); // 同一个原材质只克隆一次（两块钟面玻璃共用一个：合并后一个绘制调用）
    if (clock) clock.traverse((o) => { if (o.isMesh && o.material && o.material.transmission > 0) { const src = o.material; if (cl.has(src)) { o.material = cl.get(src); return; } o.material = src.clone(); cl.set(src, o.material); o.material.transmission = 0; o.material.transparent = true; o.material.opacity = 0.22; o.material.depthWrite = false; o.material.forceSinglePass = true; } });
  }).catch(() => null));
}

// ---------- 灯光 ----------
const lights = [];
function buildLights() {
  lights.push(pLight(0xffd3a0, 26, 22, -7.5, 8.4, 21.5, { decay: 1.4 }));
  lights.push(pLight(0xffd3a0, 26, 22, 7.5, 8.4, 21.5, { decay: 1.4 }));
  lights.push(pLight(0xffe0bc, 22, 15, 0, 7.9, 35.2, { decay: 1.4 }));
  onNight((n) => { lights[0].intensity = lights[1].intensity = n ? 34 : 26; lights[2].intensity = n ? 28 : 22; M.onyx.emissiveIntensity = n ? 1.1 : 0.85; });
}

// ---------- 动画骨骼辅助 ----------
const _a = new V3(), _b = new V3(), _c = new V3(), _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qp = new THREE.Quaternion();
/** 让骨骼 bone 指向世界方向 dir（child 为下一节骨骼），权重 w */
function aimBone(bone, child, dir, w) {
  if (!bone || !child || w <= 0.001) return;
  bone.getWorldPosition(_a); child.getWorldPosition(_b);
  _c.subVectors(_b, _a).normalize();
  _qa.setFromUnitVectors(_c, dir);
  bone.getWorldQuaternion(_qb); _qa.multiply(_qb);
  bone.parent.getWorldQuaternion(_qp).invert(); _qa.premultiply(_qp);
  bone.quaternion.slerp(_qa, w);
  bone.updateMatrixWorld(true);
}
const _FR = { f: new V3(), l: new V3(), u: new V3(0, 1, 0) };
function frameOf(yaw) { _FR.f.set(Math.sin(yaw), 0, Math.cos(yaw)); _FR.l.set(Math.cos(yaw), 0, -Math.sin(yaw)); return _FR; } // 每帧调用：复用向量，不分配
const _d1 = new V3(), _d2 = new V3();
/** 双手端盘子的手臂姿势 */
function holdArms(a, w, yaw) {
  if (!a || a.kind !== 'skinned' || w <= 0.001) return;
  const B = a.bones; const { f, l, u } = frameOf(yaw);
  a.root.updateMatrixWorld(true);
  for (const side of [1, -1]) {
    const sfx2 = side > 0 ? '_l' : '_r';
    _d1.copy(u).multiplyScalar(-0.9).addScaledVector(f, 0.34).addScaledVector(l, 0.2 * side).normalize();
    aimBone(B['upperarm' + sfx2], B['lowerarm' + sfx2], _d1, w);
    _d2.copy(f).multiplyScalar(0.92).addScaledVector(u, 0.16).addScaledVector(l, -0.4 * side).normalize();
    aimBone(B['lowerarm' + sfx2], B['hand' + sfx2], _d2, w);
  }
}
/** 单臂伸向目标点（倒水） */
function reachArm(a, w, side, target, yaw) {
  if (!a || a.kind !== 'skinned' || w <= 0.001) return;
  const B = a.bones; const { f, l, u } = frameOf(yaw); const s2 = side > 0 ? '_l' : '_r';
  a.root.updateMatrixWorld(true);
  _d1.copy(u).multiplyScalar(-0.5).addScaledVector(f, 0.75).addScaledVector(l, 0.12 * side).normalize();
  aimBone(B['upperarm' + s2], B['lowerarm' + s2], _d1, w);
  B['lowerarm' + s2].getWorldPosition(_a);
  _d2.subVectors(target, _a).normalize();
  aimBone(B['lowerarm' + s2], B['hand' + s2], _d2, w);
}
/** 托盘（左手前臂水平） */
function trayArm(a, w, yaw) {
  if (!a || a.kind !== 'skinned' || w <= 0.001) return;
  const B = a.bones; const { f, l, u } = frameOf(yaw);
  a.root.updateMatrixWorld(true);
  _d1.copy(u).multiplyScalar(-0.95).addScaledVector(f, 0.18).addScaledVector(l, 0.12).normalize();
  aimBone(B.upperarm_l, B.lowerarm_l, _d1, w);
  _d2.copy(f).multiplyScalar(0.95).addScaledVector(u, 0.2).addScaledVector(l, 0.05).normalize();
  aimBone(B.lowerarm_l, B.hand_l, _d2, w);
}
/**
 * 坐着用叉子吃：动作库的 eat（Consume）是站姿动作，坐着播会“站起来”穿过椅子和桌子，
 * 所以坐着吃一律保持坐姿（sit），右臂用程序化的“叉菜 → 送到嘴边”循环叠加上去。
 */
const _ea = new V3(), _eb = new V3(), _ec = new V3();
function eatArm(a, w, yaw, plate, t) {
  if (!a || a.kind !== 'skinned' || w <= 0.001 || !plate) return;
  const B = a.bones; if (!B.upperarm_r || !B.lowerarm_r || !B.hand_r) return;
  const { f, l, u } = frameOf(yaw);
  const ph = (t % 2.6) / 2.6;
  const k = ph < 0.45 ? easeInOut(ph / 0.45) : ph < 0.6 ? 1 : 1 - easeInOut((ph - 0.6) / 0.4); // 0 = 盘子，1 = 嘴边
  a.root.updateMatrixWorld(true);
  _d1.copy(u).multiplyScalar(-lerp(0.5, 0.88, k)).addScaledVector(f, lerp(0.8, 0.32, k)).addScaledVector(l, -0.2).normalize();
  aimBone(B.upperarm_r, B.lowerarm_r, _d1, w);
  (B.Head || B.neck_01 || B.spine_03).getWorldPosition(_ea); _ea.addScaledVector(f, 0.12); _ea.y -= 0.1;
  _eb.copy(plate); _eb.y += 0.06; _eb.addScaledVector(l, -0.06);
  _ec.lerpVectors(_eb, _ea, k);
  B.lowerarm_r.getWorldPosition(_a); _d2.subVectors(_ec, _a).normalize();
  aimBone(B.lowerarm_r, B.hand_r, _d2, w);
}
function handPos(a, side, out) {
  const b = a.bones && a.bones[side > 0 ? 'hand_l' : 'hand_r'];
  if (b) return b.getWorldPosition(out);
  return out.copy(a.root.position).add(new V3(0, 1.0, 0));
}

// ---------- 路线 ----------
function sidePoint(st, rad, tang) {
  const tan = new V3(-st.dir.z, 0, st.dir.x);
  return new V3(st.t.x + st.dir.x * rad + tan.x * tang, Y0, st.t.z + st.dir.z * rad + tan.z * tang);
}
async function faceTo(a, yaw, dur = 0.35) {
  const y0 = a.root.rotation.y;
  await tween(dur, (k) => { a.root.rotation.y = angleLerp(y0, yaw, easeInOut(k)); });
}

// ---------- 导航网格（NPC / 自动走路不穿桌椅、柱子、自助台、墙、门） ----------
// 0.2 米一格；格子中心离任何障碍盒（NAVB）都 ≥ NPC_R 才算可走。构建时算一次，寻路只在 NPC 换目标时跑（几毫秒）。
const NPC_R = 0.27;
const NAV = { x0: -XI, z0: ZF, cs: 0.2, nx: 0, nz: 0, grid: null, g: null, par: null, seen: null, closed: null, stamp: 0 };
function navFree(x, z, r = NPC_R) {
  for (let i = 0; i < NAVB.length; i++) {
    const b = NAVB[i];
    if (x <= b[0] - r || x >= b[1] + r || z <= b[2] - r || z >= b[3] + r) continue;
    const cx = x < b[0] ? b[0] : x > b[1] ? b[1] : x, cz = z < b[2] ? b[2] : z > b[3] ? b[3] : z;
    if ((x - cx) * (x - cx) + (z - cz) * (z - cz) < r * r) return false;
  }
  return true;
}
function buildNav() {
  NAV.nx = Math.ceil((2 * XI) / NAV.cs); NAV.nz = Math.ceil((ZB - ZF) / NAV.cs);
  const N = NAV.nx * NAV.nz;
  NAV.grid = new Uint8Array(N); NAV.g = new Float32Array(N); NAV.par = new Int32Array(N); NAV.seen = new Uint32Array(N); NAV.closed = new Uint32Array(N);
  for (let iz = 0; iz < NAV.nz; iz++) for (let ix = 0; ix < NAV.nx; ix++) NAV.grid[iz * NAV.nx + ix] = navFree(NAV.x0 + (ix + 0.5) * NAV.cs, NAV.z0 + (iz + 0.5) * NAV.cs) ? 1 : 0;
}
const cellX = (i) => NAV.x0 + ((i % NAV.nx) + 0.5) * NAV.cs;
const cellZ = (i) => NAV.z0 + (Math.floor(i / NAV.nx) + 0.5) * NAV.cs;
function cellOf(x, z) {
  const ix = clamp(Math.floor((x - NAV.x0) / NAV.cs), 0, NAV.nx - 1), iz = clamp(Math.floor((z - NAV.z0) / NAV.cs), 0, NAV.nz - 1);
  return iz * NAV.nx + ix;
}
function inAvoid(av, x, z) { return av && (x - av.x) * (x - av.x) + (z - av.z) * (z - av.z) < av.r * av.r; }
/** 离 (x,z) 最近的可走格（螺旋向外找，最多 2 米） */
function nearestFree(x, z, av) {
  const c = cellOf(x, z);
  if (NAV.grid[c] && !inAvoid(av, cellX(c), cellZ(c))) return c;
  const ix0 = c % NAV.nx, iz0 = Math.floor(c / NAV.nx);
  let best = -1, bd = 1e9;
  for (let r = 1; r <= 10 && best < 0; r++) {
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      const ix = ix0 + dx, iz = iz0 + dz; if (ix < 0 || iz < 0 || ix >= NAV.nx || iz >= NAV.nz) continue;
      const j = iz * NAV.nx + ix; if (!NAV.grid[j]) continue;
      const cx = cellX(j), cz = cellZ(j); if (inAvoid(av, cx, cz)) continue;
      const d = (cx - x) * (cx - x) + (cz - z) * (cz - z); if (d < bd) { bd = d; best = j; }
    }
  }
  return best;
}
/** 线段是否整段可走（按网格采样） */
function lineFree(ax, az, bx2, bz, av) {
  const L = Math.hypot(bx2 - ax, bz - az), n = Math.max(1, Math.ceil(L / 0.08));
  for (let k = 1; k <= n; k++) {
    const t = k / n, x = ax + (bx2 - ax) * t, z = az + (bz - az) * t;
    if (!NAV.grid[cellOf(x, z)] || inAvoid(av, x, z)) return false;
  }
  return true;
}
const HEAP = { i: [], f: [] };
function heapPush(i, f) {
  const H = HEAP; let k = H.i.length; H.i.push(i); H.f.push(f);
  while (k > 0) { const p = (k - 1) >> 1; if (H.f[p] <= f) break; H.i[k] = H.i[p]; H.f[k] = H.f[p]; k = p; }
  H.i[k] = i; H.f[k] = f;
}
function heapPop() {
  const H = HEAP; const top = H.i[0]; const li = H.i.pop(), lf = H.f.pop(); const n = H.i.length;
  if (n) {
    let k = 0;
    for (;;) { let c = 2 * k + 1; if (c >= n) break; if (c + 1 < n && H.f[c + 1] < H.f[c]) c++; if (H.f[c] >= lf) break; H.i[k] = H.i[c]; H.f[k] = H.f[c]; k = c; }
    H.i[k] = li; H.f[k] = lf;
  }
  return top;
}
const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
/**
 * 从 from 走到 to 的折线（不含起点）。av = 临时避让的圆 {x,z,r}（挡路的玩家）。
 * exact：终点本身在障碍边上也要走到（玩家拉椅子入座）。找不到路返回 null。
 */
function findPath(from, to, o = {}) {
  if (!NAV.grid) return [new V3(to.x, Y0, to.z)];
  // 避让圆（挡路的人）：圆半径调到不把起点围住
  const av0 = o.avoid || null;
  const av = av0 ? { x: av0.x, z: av0.z, r: Math.min(av0.r, Math.hypot(from.x - av0.x, from.z - av0.z) - 0.08) } : null;
  if (av && av.r < 0.3) av.r = 0.3;
  const s = nearestFree(from.x, from.z, av), gl = nearestFree(to.x, to.z, av);
  if (s < 0 || gl < 0) return null;
  const nx = NAV.nx, gx = gl % nx, gz = Math.floor(gl / nx);
  const st = ++NAV.stamp; HEAP.i.length = 0; HEAP.f.length = 0;
  const h = (j) => { const dx = Math.abs((j % nx) - gx), dz = Math.abs(Math.floor(j / nx) - gz); return (dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz)); };
  NAV.g[s] = 0; NAV.seen[s] = st; NAV.par[s] = -1; heapPush(s, h(s));
  let found = s === gl, guard = 0;
  while (HEAP.i.length && !found && guard++ < 40000) {
    const i = heapPop();
    if (NAV.closed[i] === st) continue;
    NAV.closed[i] = st;
    if (i === gl) { found = true; break; }
    const ix = i % nx, iz = Math.floor(i / nx);
    for (const [dx, dz, c] of NB) {
      const jx = ix + dx, jz = iz + dz; if (jx < 0 || jz < 0 || jx >= nx || jz >= NAV.nz) continue;
      const j = jz * nx + jx; if (!NAV.grid[j] || NAV.closed[j] === st) continue;
      if (dx && dz && (!NAV.grid[iz * nx + jx] || !NAV.grid[jz * nx + ix])) continue; // 不切角
      if (av && inAvoid(av, cellX(j), cellZ(j))) continue;
      const ng = NAV.g[i] + c;
      if (NAV.seen[j] !== st || ng < NAV.g[j]) { NAV.seen[j] = st; NAV.g[j] = ng; NAV.par[j] = i; heapPush(j, ng + h(j)); }
    }
  }
  if (!found) return null;
  const cells = []; for (let i = gl; i >= 0 && cells.length < 4000; i = NAV.par[i]) { cells.push(i); if (i === s) break; }
  cells.reverse();
  // 拉直：从当前锚点尽量往远处直线走
  const out = [];
  let ax = from.x, az = from.z;
  const startFree = NAV.grid[cellOf(from.x, from.z)];
  if (!startFree) { ax = cellX(s); az = cellZ(s); out.push(new V3(ax, Y0, az)); }
  let k = 0;
  while (k < cells.length - 1) {
    let j = k + 1;
    while (j + 1 < cells.length && lineFree(ax, az, cellX(cells[j + 1]), cellZ(cells[j + 1]), av)) j++;
    ax = cellX(cells[j]); az = cellZ(cells[j]); out.push(new V3(ax, Y0, az)); k = j;
  }
  const endFree = navFree(to.x, to.z) && !inAvoid(av, to.x, to.z) && lineFree(ax, az, to.x, to.z, av);
  if (o.exact || endFree) {
    if (out.length && endFree) { const pv = out.length > 1 ? out[out.length - 2] : new V3(from.x, Y0, from.z); if (lineFree(pv.x, pv.z, to.x, to.z, av)) out.pop(); }
    out.push(new V3(to.x, Y0, to.z));
  }
  return out;
}

/**
 * 逐帧走路的“移动器”：沿 findPath 的折线走，转身先原地转；前方 0.8 米内有人（blockers）就停下等，
 * 等 1.2 秒还不让开就绕开他重新规划。可随时被新目标打断（旧的 Promise 以 false 结束）。
 */
const movers = [];
function makeMover(a, o = {}) {
  const m = { a, pts: [], i: 0, res: null, speed: 1.25, pose: 'walk', idle: 'idle', blockT: 0, waitT: 0, target: null, exact: false, blockers: o.blockers || (() => []), player: !!o.player, walking: false };
  movers.push(m);
  return m;
}
function cancelMove(m) { if (m.res) { const r = m.res; m.res = null; r(false); } m.pts = []; m.walking = false; }
function moveTo(m, target, o = {}) {
  cancelMove(m);
  const from = m.a.root.position;
  const pts = findPath(from, target, { exact: o.exact, avoid: o.avoid }) || (o.exact ? [new V3(target.x, Y0, target.z)] : []);
  return new Promise((res) => {
    Object.assign(m, { pts, i: 0, res, speed: o.speed ?? 1.25, pose: o.pose || 'walk', idle: o.idle || 'idle', blockT: 0, waitT: 0, target: new V3(target.x, Y0, target.z), exact: !!o.exact, walking: false, detour: false, yieldMax: o.yieldMax ?? 1e9 });
  });
}
const _mv = new V3();
function stepMover(m, dt) {
  if (!m.res) return;
  const a = m.a, p = a.root.position;
  let wp = m.pts[m.i];
  while (wp && Math.hypot(wp.x - p.x, wp.z - p.z) < 0.02) { p.x = wp.x; p.z = wp.z; m.i++; wp = m.pts[m.i]; m.detour = false; }
  if (!wp) {
    m.walking = false; a.play(m.idle);
    if (m.player) { player.pos.copy(p); player.yaw = a.root.rotation.y; }
    const r = m.res; m.res = null; r(true); return;
  }
  const dx = wp.x - p.x, dz = wp.z - p.z, d = Math.hypot(dx, dz);
  const yaw = Math.atan2(dx, dz);
  let dy = yaw - a.root.rotation.y; while (dy > Math.PI) dy -= TAU; while (dy < -Math.PI) dy += TAU;
  const turn = Math.sign(dy) * Math.min(Math.abs(dy), (m.walking ? 4.5 : 6) * dt);
  a.root.rotation.y += turn;
  if (Math.abs(dy) > 1.1) { if (m.walking) { m.walking = false; a.play(m.idle); } return; } // 大角度：先原地转身
  // 有人挡路：停下等
  const bl = m.blockers();
  let blocked = null;
  for (const b of bl) {
    if (!b) continue;
    const vx = b.x - p.x, vz = b.z - p.z, bd = Math.hypot(vx, vz);
    // 正在绕开他：只有迎面直撞（< 0.5 米且几乎正前方）才再停
    if (m.detour ? bd < 0.5 && (vx * dx + vz * dz) / (bd * d + 1e-6) > 0.85 : bd < 0.8 && (vx * dx + vz * dz) / (bd * d + 1e-6) > 0.25) { blocked = b; break; }
  }
  if (blocked && m.waitT < m.yieldMax) {
    m.blockT += dt; m.waitT += dt;
    if (m.walking) { m.walking = false; a.play(m.idle); }
    if (m.blockT > 1.2) {
      m.blockT = 0;
      const np = findPath(p, m.target, { exact: m.exact, avoid: { x: blocked.x, z: blocked.z, r: 0.85 } });
      if (np && np.length) { m.pts = np; m.i = 0; m.detour = true; }
    }
    return;
  }
  m.blockT = Math.max(0, m.blockT - dt);
  if (!m.walking) { m.walking = true; a.play(m.pose); }
  const s = Math.min(d, m.speed * dt);
  p.x += dx / d * s; p.z += dz / d * s; p.y = lerp(p.y, Y0, Math.min(1, dt * 8));
  if (m.player) { player.pos.copy(p); player.yaw = a.root.rotation.y; }
}
/** 玩家自动走路（取餐、入座、接饮料）：走导航网格，碰到服务员会等他让开 */
let playerMover = null;
function playerWalk(target, o = {}) {
  if (!playerMover || playerMover.a !== avatar) {
    if (playerMover) { cancelMove(playerMover); movers.splice(movers.indexOf(playerMover), 1); }
    playerMover = makeMover(avatar, { player: true, blockers: () => [waiter.a && waiter.a.root.position] });
  }
  const w = waiter.a && waiter.a.root.position;
  return moveTo(playerMover, target, { speed: o.speed ?? 1.35, pose: o.pose || 'walk', exact: o.exact !== false, avoid: w && !waiter.m.walking ? { x: w.x, z: w.z, r: 0.6 } : null, yieldMax: 3 });
}

// ---------- NPC ----------
const npcs = [];
const chef = { a: null, m: null, col: null, job: 0, busy: false, target: 0, timer: 3, tongs: null };
const waiter = { a: null, m: null, col: null, job: 0, serving: null, idx: 0, state: 'patrol', tray: null, pitcher: null, trayW: 1, pourW: 0, pourT: 0, tilt: 0, tiltT: 0, target: null };
const LOOP = [[2.5, 31.0], [7.5, 31.0], [7.5, 18.75], [2.5, 18.75], [-2.5, 18.75], [-7.5, 18.75], [-7.5, 31.0], [-2.5, 31.0]];
const DINER_TABLE = 6;     // 有 NPC 客人的那张桌子（性能：只放一桌两位）
const DINER_OFF = 0.15;    // 客人的椅子拉出来一点：腿不戳进落地桌布
const DINERS = [
  { t: 1, k: 0, o: { female: true, hairStyle: 'Long', hair: 0x3a2418, shirt: 0xb03a48, pants: 0x1f2533, longPants: true, shoes: 0x2a1a14 } },
  { t: 1, k: 2, o: { hairStyle: 'SimpleParted', hair: 0x1a1410, shirt: 0xf2f2f2, longSleeve: true, pants: 0x2b2f3a, longPants: true, shoes: 0x1a1a1a, glasses: true } },
  { t: 6, k: 1, o: { female: true, hairStyle: 'Buns', hair: 0x5a3a22, shirt: 0x2f6f73, pants: 0xe9dcc0, longPants: true, shoes: 0xf2f2f2 } },
  { t: 6, k: 3, o: { hairStyle: 'Buzzed', hair: 0x2a1d15, beard: true, shirt: 0x3a4b6b, longSleeve: true, pants: 0x3a3330, longPants: true, shoes: 0x3a2a1a } },
  { t: 8, k: 2, o: { female: true, hairStyle: 'Long', hair: 0xd8b070, shirt: 0xf4e6c8, pants: 0x6b4a3a, longPants: true, shoes: 0xc8a080 } },
  { t: 11, k: 0, o: { hairStyle: 'SimpleParted', hair: 0x8a8a8a, shirt: 0x6b3a2a, longSleeve: true, pants: 0x2b2b2b, longPants: true, shoes: 0x1a1a1a, glasses: true } },
];
/** 客人入座：和玩家 sitAt 同一套算法（骨盆落在坐垫中心偏后、高出坐垫 10 cm）；返回骨盆目标点，之后每帧微调 */
function seatAvatar(a, st) {
  const c = calibration();
  const sp = seatPoint(st, st.off);
  if (c && a.kind === 'skinned') { const off = rotXZ(c.sit.pelvis, st.yaw); a.root.position.set(sp.x - off.x, sp.y + 0.1 - c.sit.pelvis.y, sp.z - off.z); }
  else a.root.position.set(sp.x, sp.y - 0.43, sp.z);
  a.root.rotation.y = st.yaw;
  return { pelvis: new V3(sp.x, sp.y + 0.1, sp.z), root0: a.root.position.clone() };
}
function buildNPCs() {
  const list = DINERS.filter((d) => d.t === DINER_TABLE); // 性能：骨骼动画 NPC 最多 4 个（厨师 + 服务员 + 一桌两位客人）
  for (const d of list) {
    const st = seats[d.t * 4 + d.k]; if (!st) continue;
    st.free = false; st.t.busy = true;
    setChair(st, DINER_OFF);
    const a = createAvatar(d.o); scene.add(a.root);
    const seatFix = seatAvatar(a, st);
    a.play('sitTalk');
    // 他们面前的菜
    const g = new THREE.Group(); g.position.copy(st.plateAt).add(new V3(0, 0.014, 0)); S.add(g);
    part(plateGeo(), M.porcelain, 0, 0, 0, { parent: g });
    const fg = new THREE.Group(); fg.position.y = 0.012; fg.scale.setScalar(0.85); fg.rotation.y = rr(0, TAU); g.add(fg);
    FOOD[pick2(['steak', 'pasta', 'sushi', 'salad', 'dessert', 'fruit'], d.t + d.k)](fg);
    if (instMeshes.napkin) { /* 由 flushInst 之后统一处理 */ }
    st.hideNapkin = true;
    // 杯里有酒
    part(cyl(0.03, 0.02, 0.04, 14), M.wine, st.wineAt.x, st.wineAt.y + 0.135, st.wineAt.z, {});
    part(cyl(0.036, 0.03, 0.07, 14), M.water, st.waterAt.x, st.waterAt.y + 0.075, st.waterAt.z, {});
    // 手里的叉子（吃的时候才拿着）
    let fork = null;
    try { fork = new THREE.Group(); const fm = new THREE.Mesh(cutlery('fork'), M.steel); fm.rotation.set(-Math.PI / 2 - 0.4, 0, 0); fm.position.set(0, -0.02, 0.06); fm.scale.setScalar(0.9); fork.add(fm); a.attach(fork, 'handR'); fork.visible = false; } catch (e) { fork = null; }
    npcs.push({ a, st, timer: rr(1, 5), mode: 'talk', fork, seatFix });
  }
  // 厨师
  const ca = createAvatar({ chefHat: true, hairStyle: 'Buzzed', shirt: 0xffffff, longSleeve: true, pants: 0x1d1d1f, longPants: true, shoes: 0x1a1a1a, skin: 0xe0ac7e });
  ca.root.position.set(0, Y0, 37.4); ca.root.rotation.y = Math.PI; scene.add(ca.root);
  chef.a = ca;
  chef.m = makeMover(ca, { blockers: () => [playerBlocker()] });
  chef.col = movingCollider(ca.root, 0.28, 1.85);
  const tongs = new THREE.Group();
  for (const e of [-0.008, 0.008]) { const m = new THREE.Mesh(bx(0.012, 0.26, 0.004), M.steel); m.position.set(e, -0.1, 0.02); m.rotation.z = e * 6; tongs.add(m); }
  ca.attach(tongs, 'handR'); chef.tongs = tongs;
  // 围裙（贴在身上的一片布：跟随 spine）
  if (ca.bones && ca.bones.spine_01) {
    const apron = new THREE.Mesh(gk('apron', () => { const g = new THREE.PlaneGeometry(0.42, 0.62, 4, 6); const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, -Math.pow(p.getX(i) / 0.21, 2) * 0.05); g.computeVertexNormals(); return g; }), new THREE.MeshStandardMaterial({ color: 0x1f2a36, roughness: 0.9, side: THREE.DoubleSide }));
    apron.userData.follow = true; scene.add(apron); chef.apron = apron;
  }
  // 服务员
  const wa = createAvatar({ hairStyle: 'SimpleParted', hair: 0x14100c, shirt: 0xf6f6f2, longSleeve: true, pants: 0x151518, longPants: true, shoes: 0x0d0d0d });
  wa.root.position.set(LOOP[0][0], Y0, LOOP[0][1]); scene.add(wa.root);
  waiter.a = wa;
  waiter.m = makeMover(wa, { blockers: () => [playerBlocker()] });
  waiter.col = movingCollider(wa.root, 0.28, 1.75);
  // 马甲（深色，跟随上身）
  const tray = new THREE.Group();
  tray.add(Object.assign(new THREE.Mesh(cyl(0.18, 0.18, 0.012, 28), M.steel), { castShadow: true }));
  for (let k = 0; k < 2; k++) { const gl = new THREE.Mesh(lathe('waterG', WATER_PTS, 12), M.crystal); gl.position.set(-0.06 + k * 0.1, 0.006, 0.03 - k * 0.05); tray.add(gl); }
  scene.add(tray); waiter.tray = tray;
  const pitcher = new THREE.Group();
  const body = new THREE.Mesh(lathe('pitcher', [[0, 0], [0.05, 0], [0.058, 0.03], [0.06, 0.12], [0.05, 0.19], [0.045, 0.22], [0.052, 0.235], [0.05, 0.237], [0.042, 0.22], [0.047, 0.19], [0.056, 0.12], [0.054, 0.03], [0, 0.006]], 24), M.crystal); body.position.y = -0.12; pitcher.add(body);
  const wat = new THREE.Mesh(cyl(0.052, 0.05, 0.13, 20), M.water); wat.position.y = -0.12 + 0.07; pitcher.add(wat); waiter.pitcherWater = wat;
  const handle = new THREE.Mesh(gk('phandle', () => new THREE.TorusGeometry(0.05, 0.008, 6, 14, Math.PI)), M.crystal); handle.position.set(0, -0.12 + 0.12, -0.06); handle.rotation.set(0, Math.PI / 2, Math.PI / 2); pitcher.add(handle);
  const lemon = new THREE.Mesh(cyl(0.03, 0.03, 0.005, 14), F.orange); lemon.position.set(0.01, -0.12 + 0.08, 0.0); lemon.rotation.x = 1.2; pitcher.add(lemon);
  scene.add(pitcher); waiter.pitcher = pitcher;
  waiter.spout = new V3(0, 0.11, 0.055);
}
function pick2(arr, i) { return arr[i % arr.length]; }

/** bake(S) 之后：活动件切换到 MOV、NPC 手持道具各自合并、NPC 眼睛眉毛不投影 */
function afterBake() {
  // 椅子：原 InstancedMesh 已被合并拿走 → setChair 改用 MOV 平移（相对合并时的位置）
  if (CH.meshes && CH.meshes.some((im) => !im.parent)) for (const st of seats) st.bakedOff = st.off;
  // 餐巾“挪开”那份没合并成功：拿掉，回到直接改实例矩阵的办法
  const nm = instMeshes.napkinM;
  if (nm && nm.parent) { nm.parent.remove(nm); instMeshes.napkinM = null; for (const st of seats) hideNapkin(st, MOV[st.idx].w > 0.5); }
  // 会动的道具：每件内部按材质合并（托盘 + 两只杯子、水壶 + 水 + 把手 + 柠檬片、夹子两片、厨师帽两段）
  const props = new Set([waiter.tray, waiter.pitcher, chef.tongs].filter(Boolean));
  for (const a of [chef.a, waiter.a, ...npcs.map((n) => n.a)]) {
    if (!a) continue;
    a.root.traverse((o) => {
      if (o.isSkinnedMesh) { if (/^(Eyes|Eyebrows)/.test(o.name)) o.castShadow = false; return; } // 在头部轮廓里面，影子看不出来
      if (o.isMesh && o.parent && !o.parent.isBone && o.parent.children.filter((c) => c.isMesh).length > 1) props.add(o.parent);
    });
  }
  // 预热用的隐藏样品：静态件合并后，原材质（餐盘、各道菜、杯子……）在场景里没人用了，main.js 的 prewarm 就不会编译它们，
  // 第一次端盘子 / 接饮料时才编译会卡一下。renderer.compile 会遍历隐藏物体，挂一组看不见的样品就够了（从不渲染）。
  const warm = new THREE.Group(); warm.name = 'restaurant-prewarm'; warm.visible = false;
  const wg = bx(0.01, 0.01, 0.01);
  for (const m of new Set([...Object.values(M), ...Object.values(F)])) if (m && m.isMaterial) warm.add(new THREE.Mesh(wg, m));
  S.add(warm);
  for (const g of props) {
    // 只合并“一组都是不再有子节点的普通网格”的道具（各段不会各自动）
    if (!g.children.every((c) => c.isMesh && !c.isSkinnedMesh && c.children.length === 0) || g.children.length < 2) continue;
    try { bake(g, { local: true, name: 'restaurant-prop' }); } catch (e) { console.warn('餐厅道具合并失败', e); } }
}

const _hp = new V3(), _hq = new V3(), _fw = new V3(), _sp = new V3(), _top = new V3();
/** 挡路的玩家（坐在桌边吃饭时不算：服务员要走到他身边倒水） */
function playerBlocker() {
  const p = avatar ? avatar.root.position : player.pos;
  if (Math.abs(p.y - Y0) > 1.2) return null;
  if (meal.seated) return null;
  return p;
}
function updateNPCs(dt, t) {
  for (const n of npcs) {
    n.timer -= dt;
    if (n.timer <= 0) {
      n.timer = rr(4, 9);
      const r = R0();
      n.mode = r < 0.45 ? 'talk' : r < 0.8 ? 'eat' : 'sit';
      n.a.play(n.mode === 'talk' ? 'sitTalk' : 'sit'); // 吃饭也保持坐姿，手臂另外叠加
      if (n.fork) n.fork.visible = n.mode === 'eat';
    }
    n.a.update(dt, { speed: 0 });
    n.eatW = lerp(n.eatW || 0, n.mode === 'eat' ? 1 : 0, damp(4, dt)); n.eatT = (n.eatT || 0) + dt;
    if (n.eatW > 0.01) eatArm(n.a, n.eatW, n.a.root.rotation.y, n.st.plateAt, n.eatT);
    // 坐姿动作（聊天 / 吃饭 / 静坐）的骨盆位置各不相同：慢慢把骨盆拉回坐垫上（最多修正 12 cm）
    const pb = n.a.bones && n.a.bones.pelvis;
    if (pb && n.seatFix) {
      pb.getWorldPosition(_hp);
      const k = damp(2.5, dt), r0 = n.seatFix.root0, P = n.a.root.position, T = n.seatFix.pelvis;
      P.x = clamp(P.x + (T.x - _hp.x) * k, r0.x - 0.12, r0.x + 0.12);
      P.y = clamp(P.y + (T.y - _hp.y) * k, r0.y - 0.12, r0.y + 0.12);
      P.z = clamp(P.z + (T.z - _hp.z) * k, r0.z - 0.12, r0.z + 0.12);
    }
  }
  // 逐帧走路（服务员、厨师、玩家自动走）
  for (const m of movers) if (m.res) stepMover(m, dt);
  // 厨师：在台后左右走动、给档口补菜；玩家来取菜时走到对应档口
  if (chef.a) {
    const a = chef.a;
    if (!chef.busy) {
      chef.timer -= dt;
      if (chef.timer <= 0) { chef.timer = rr(5, 10); chefGoTo(rr(-6, 6)); }
    }
    a.update(dt, { speed: 0 });
    if (chef.apron && a.bones && a.bones.spine_01) {
      const sp = a.bones.spine_01; sp.getWorldPosition(_hp);
      const yaw = a.root.rotation.y;
      chef.apron.position.set(_hp.x + Math.sin(yaw) * 0.13, _hp.y - 0.3, _hp.z + Math.cos(yaw) * 0.13);
      chef.apron.rotation.set(0, yaw, 0);
    }
  }
  // 服务员
  if (waiter.a) {
    const a = waiter.a;
    a.update(dt, { speed: 0 });
    const yaw = a.root.rotation.y;
    waiter.trayW = lerp(waiter.trayW, waiter.state === 'pour' ? 0 : 1, damp(5, dt));
    waiter.pourW = lerp(waiter.pourW, waiter.pourT, damp(4, dt));
    waiter.tilt = lerp(waiter.tilt, waiter.tiltT, damp(4, dt));
    if (waiter.pourT === 0 && waiter.pourW < 0.02) waiter.target = null;
    trayArm(a, waiter.trayW, yaw);
    if (waiter.target) reachArm(a, waiter.pourW, -1, waiter.target, yaw);
    handPos(a, 1, _hp);
    _fw.set(Math.sin(yaw), 0, Math.cos(yaw));
    waiter.tray.position.set(_hp.x + _fw.x * 0.06, _hp.y + 0.05, _hp.z + _fw.z * 0.06);
    waiter.tray.rotation.set(0, yaw, 0);
    waiter.tray.visible = waiter.trayW > 0.3;
    handPos(a, -1, _hq);
    waiter.pitcher.position.set(_hq.x + _fw.x * 0.03, _hq.y - 0.02, _hq.z + _fw.z * 0.03);
    waiter.pitcher.rotation.set(waiter.tilt, yaw, 0, 'YXZ');
  }
}
async function chefGoTo(x) {
  const a = chef.a; if (!a) return;
  const job = ++chef.job;
  chef.busy = true;
  x = clamp(x, -6.2, 6.2);
  const ok = await moveTo(chef.m, new V3(x, Y0, 37.4), { speed: 1.1, pose: 'walk' });
  if (!ok || job !== chef.job) return;
  await faceTo(a, Math.PI);
  if (job !== chef.job) return;
  await a.once('interact');
  if (job === chef.job) chef.busy = false;
}
async function waiterLoop() {
  // 巡场循环：沿过道走（走导航网格，可被“去倒水”随时打断），每走三段停一下
  while (!disposed) {
    if (waiter.state !== 'patrol') { await wait(0.3); continue; }
    const p = LOOP[waiter.idx % LOOP.length];
    const ok = await moveTo(waiter.m, new V3(p[0], Y0, p[1]), { speed: 1.25, pose: 'walkFormal' });
    if (!ok || waiter.state !== 'patrol') continue;
    waiter.idx++;
    if (waiter.idx % 3 === 0) await wait(rr(1.5, 3));
  }
}
function nearestLoopIdx(p) { let bi = 0, bd = 1e9; LOOP.forEach(([x, z], i) => { const d = Math.hypot(x - p.x, z - p.z); if (d < bd) { bd = d; bi = i; } }); return bi; }
/** 倒水时站的位置：桌边离杯子最近、又不挡玩家入座/起身那一侧的可走点 */
function pourSpot(st) {
  const g = st.waterAt, t = st.t, seat = seatPoint(st, 0.08);
  let best = null, bd = 1e9;
  for (let R = 1.0; R <= 1.65; R += 0.05) for (let k = 0; k < 72; k++) {
    const an = k / 72 * TAU, x = t.x + Math.cos(an) * R, z = t.z + Math.sin(an) * R;
    if (!navFree(x, z, NPC_R + 0.02)) continue;
    if (Math.hypot(x - seat.x, z - seat.z) < 0.7) continue;
    let s = Math.hypot(x - g.x, z - g.z);
    if (meal.A) s += Math.max(0, 1.0 - Math.hypot(x - meal.A.x, z - meal.A.z)) * 3;
    if (s < bd) { bd = s; best = new V3(x, Y0, z); }
  }
  return best || sidePoint(st, 1.5, -0.62);
}
/** 服务员过来给玩家倒水：玩家一选好座位他就动身，客人开吃后马上倒（吃饭进行中，不是吃完） */
async function waiterServe(st) {
  const a = waiter.a; if (!a) return;
  const job = ++waiter.job;
  waiter.serving = st; waiter.state = 'go';
  const live = () => job === waiter.job && meal.active && meal.st === st && meal.phase !== 'leave';
  const W = pourSpot(st);
  await moveTo(waiter.m, W, { speed: 1.45, pose: 'walkFormal', exact: true });
  if (job !== waiter.job) return;
  // 早到了就站在桌边等客人坐下开吃
  while (live() && meal.phase !== 'eat') await wait(0.2);
  if (live()) await wait(0.5);
  if (!live()) { endServe(job); return; }
  const glass = st.waterAt.clone().add(new V3(0, 0.13, 0));
  await faceTo(a, Math.atan2(glass.x - a.root.position.x, glass.z - a.root.position.z), 0.4);
  if (!live()) { endServe(job); return; }
  waiter.state = 'pour'; waiter.target = glass.clone().add(new V3(0, 0.12, 0));
  toast('服务员：您好，给您加点柠檬水～', 2.4);
  waiter.pourT = 1; await wait(0.8);
  if (live()) { waiter.tiltT = 1.05; await wait(0.6); }
  if (live()) {
    sfx('pour');
    meal.stream.visible = true;
    await tween(2.0, (k) => {
      if (!live()) { meal.stream.visible = false; return; }
      meal.water.scale.y = Math.max(0.02, k);
      meal.water.position.y = st.waterAt.y + 0.012 + k * 0.04;
      waiter.pitcher.localToWorld(_sp.copy(waiter.spout));
      _top.set(st.waterAt.x, st.waterAt.y + 0.02 + k * 0.08, st.waterAt.z);
      const len = Math.max(0.01, _sp.y - _top.y);
      meal.stream.position.set((_sp.x + _top.x) / 2, (_sp.y + _top.y) / 2, (_sp.z + _top.z) / 2);
      meal.stream.scale.set(1, len, 1);
      if (Math.random() < 0.15) splash(_top.clone(), 1, 0.25, [0xe8f8ff]);
    });
    meal.stream.visible = false;
    if (job === waiter.job && meal.st === st) meal.watered = true;
  }
  waiter.tiltT = 0; await wait(0.5);
  waiter.pourT = 0; await wait(0.5);
  if (job !== waiter.job) return;
  if (live()) { a.play('yes'); await wait(0.9); }
  endServe(job);
}
function endServe(job) {
  if (job !== waiter.job) return;
  if (meal.stream) meal.stream.visible = false;
  waiter.tiltT = 0; waiter.pourT = 0; waiter.serving = null;
  waiterBack(job);
}
async function waiterBack(job = waiter.job) {
  const a = waiter.a;
  waiter.state = 'back';
  const i = nearestLoopIdx(a.root.position);
  const L = LOOP[i];
  const ok = await moveTo(waiter.m, new V3(L[0], Y0, L[1]), { speed: 1.25, pose: 'walkFormal' });
  if (!ok || job !== waiter.job) return;
  waiter.idx = i + 1; waiter.state = 'patrol';
}

// ---------- 吃饭玩法 ----------
const meal = { id: 0, active: false, st: null, dish: null, plate: null, food: null, holdW: 0, holdTarget: 0, follow: 'none', fork: null, phase: '', progress: 0, water: null, stream: null, watered: false, seated: false, A: null };
function makePlate(dishKey) {
  const g = new THREE.Group();
  const p = new THREE.Mesh(plateGeo(), M.porcelain); p.castShadow = true; g.add(p);
  const rim = new THREE.Mesh(gk('plateRim', () => new THREE.TorusGeometry(0.128, 0.0016, 4, 48).rotateX(Math.PI / 2)), M.goldPol); rim.position.y = 0.0225; g.add(rim);
  const food = new THREE.Group(); food.position.y = 0.012; g.add(food);
  if (dishKey) FOOD[dishKey](food);
  food.traverse((o) => { if (o.isMesh) o.castShadow = false; });
  return { g, food };
}
function chooseSeat() {
  // 优先：没人坐的桌子、离自助台近的；同一张桌子挑面朝餐厅中间的
  let best = null, bd = 1e9;
  for (const st of seats) {
    if (!st.free || st.t.busy) continue;
    const d = Math.hypot(st.pos.x - player.pos.x, st.pos.z - (STATION_Z)) * 0.6 + Math.abs(st.pos.z - 30) * 0.4 + (st.dir.z > 0 ? 0.6 : 0) + Math.abs(st.pos.x) * 0.05;
    if (d < bd) { bd = d; best = st; }
  }
  return best;
}
function openBuffet() {
  if (meal.active) return;
  sfx('ui');
  openMenu('海风自助餐厅', '厨师：欢迎光临！今天想吃点什么？', DISHES.map((d) => ({ t: d.t, d: d.d, icon: d.icon, fn: () => startMeal(d) })), () => {});
}
let mealBusyKey = null;
function setBusy(key, touch) { actions.busy(key, touch); mealBusyKey = key; rebuildTouchButtons(); }
async function startMeal(d) {
  if (meal.active) return;
  meal.active = true; meal.dish = d; meal.watered = false; meal.phase = 'fetch'; meal.seated = false; meal.A = null; meal.id++;
  setBusy(null, []);
  showMini(`<div class="row"><span>${d.icon} ${d.t}</span><b>取餐中</b></div><div class="hint">拿盘子 → 取菜 → 找座位，自动进行</div>`);
  const a = avatar;
  try {
    // 1) 走到餐盘处，拿起一个盘子
    const P = a.root.position.clone();
    await playerWalk(new V3(PLATE_X, Y0, STATION_Z), { speed: 1.5 });
    await faceTo(a, 0);
    const pl = makePlate(null); meal.plate = pl.g; meal.food = pl.food; scene.add(pl.g);
    pl.g.position.set(PLATE_X, plateStack.topY, ISLAND.z1 + 0.32);
    const picked = a.once('pickUp', { speed: 1.2 });
    await wait(0.55);
    sfx('clink');
    const from = pl.g.position.clone();
    meal.follow = 'hands'; meal.holdTarget = 1;
    await tween(0.45, (k) => { meal.followK = easeInOut(k); meal.followFrom = from; });
    await picked;
    meal.followK = 1;
    // 2) 端着盘子走到档口，厨师过来给你夹菜
    chefGoTo(d.x);
    await playerWalk(new V3(d.x, Y0, STATION_Z), { speed: 1.1 });
    await faceTo(a, 0);
    toast(`厨师：${d.t}，给您多来点！`, 2.2);
    a.play('idle');
    // 菜一样一样落到盘子里
    FOOD[d.key](meal.food);
    const items = meal.food.children.slice();
    items.forEach((o) => { o.userData.s0 = o.scale.clone(); o.scale.setScalar(0.0001); o.traverse((m) => { if (m.isMesh) m.castShadow = false; }); });
    for (const o of items) {
      const s0 = o.userData.s0; const y0 = o.position.y;
      tween(0.28, (k) => { const e = easeOutBack(k); o.scale.set(s0.x * e, s0.y * e, s0.z * e); o.position.y = y0 + (1 - k) * 0.05; });
      if (items.indexOf(o) % 2 === 0) sfx('pop');
      await wait(Math.min(0.22, 2.2 / items.length));
    }
    await wait(0.4);
    // 3) 找座位
    const st = chooseSeat();
    if (!st) { toast('暂时没有空位，先拿着吧'); throw new Error('no seat'); }
    meal.st = st; st.free = false;
    const A = sidePoint(st, 1.42, 0.62); meal.A = A;
    waiterServe(st); // 服务员现在就动身：先到桌边等，客人一开吃就倒水
    showMini(`<div class="row"><span>${d.icon} ${d.t}</span><b>找座位</b></div><div class="hint">去 ${st.t.i + 1} 号桌</div>`);
    await playerWalk(sidePoint(st, 2.1, 0.62), { speed: 1.25 });
    // 拉开椅子
    const chairPull = tween(0.6, (k) => setChair(st, 0.3 * easeInOut(k)));
    sfx('cushion');
    await playerWalk(A, { speed: 1.0, exact: true });
    await chairPull;
    // 放下盘子
    const target = st.plateAt.clone().add(new V3(0, 0.016, 0));
    await faceTo(a, Math.atan2(target.x - a.root.position.x, target.z - a.root.position.z), 0.35);
    hideNapkin(st, true);
    const p0 = meal.plate.position.clone(); const r0 = meal.plate.rotation.y;
    meal.follow = 'none'; meal.holdTarget = 0;
    a.once('interact', { speed: 1.3 });
    await tween(0.7, (k) => { const e = easeInOut(k); meal.plate.position.set(lerp(p0.x, target.x, e), lerp(p0.y, target.y, e) + Math.sin(e * Math.PI) * 0.04, lerp(p0.z, target.z, e)); meal.plate.rotation.y = angleLerp(r0, st.yaw + Math.PI, e); });
    sfx('clink');
    await wait(0.3);
    // 4) 坐下 + 把椅子推进去
    await actions.sitAt({ seat: seatPoint(st, 0.3), yaw: st.yaw });
    const rp = avatar.root.position.clone();
    await tween(0.55, (k) => { const off = 0.3 - 0.22 * easeInOut(k); setChair(st, off); avatar.root.position.set(rp.x - st.dir.x * (0.3 - off), rp.y, rp.z - st.dir.z * (0.3 - off)); });
    player.pos.copy(avatar.root.position);
    meal.seated = true;
    // 5) 开吃
    await eat(st, d);
  } catch (e) {
    if (e && e.message !== 'no seat') console.warn('餐厅流程出错', e);
    abortMeal();
  }
}
function easeOutBack(k) { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2); }
function napkinMtx(st, hide) {
  const c = st.plateAt; const f = new V3(-st.dir.x, 0, -st.dir.z); const yaw = Math.atan2(f.x, f.z);
  // 藏起来的餐巾挪到盘子左边平放
  const l = new V3(f.z, 0, -f.x);
  return hide ? mtx(c.x + l.x * 0.3 + f.x * 0.02, c.y + 0.002, c.z + l.z * 0.3 + f.z * 0.02, yaw, Math.PI / 2, 0, [1, 0.25, 1]) : mtx(c.x, c.y + 0.008, c.z, yaw);
}
function hideNapkin(st, hide) {
  MOV[st.idx].w = hide ? 1 : 0;              // 合并后的餐巾（两份切换）
  const im = instMeshes.napkin;              // 没合并成功时：老办法，直接改实例矩阵
  if (!im || !im.parent || instMeshes.napkinM && instMeshes.napkinM.parent) return;
  im.setMatrixAt(st.napkin, napkinMtx(st, hide));
  im.instanceMatrix.needsUpdate = true;
}
function abortMeal() {
  hideMini();
  if (meal.plate) { scene.remove(meal.plate); meal.plate = null; }
  if (meal.st) { setChair(meal.st, 0); meal.st.free = true; hideNapkin(meal.st, false); }
  meal.follow = 'none'; meal.holdTarget = 0; meal.active = false; meal.st = null; meal.seated = false; meal.phase = '';
  if (playerMover) cancelMove(playerMover);
  if (meal.water) meal.water.visible = false;
  if (meal.stream) meal.stream.visible = false;
  if (meal.fork) { meal.fork.parent && meal.fork.parent.remove(meal.fork); }
  actions.setCam(null);
  if (getModeSafe() === 'busy') { actions.setPose('idle'); actions.standUp({}).catch(() => {}); }
}
function getModeSafe() { try { return window.__cruise ? window.__cruise.getMode() : ''; } catch (e) { return ''; } }

function eatCam(st) {
  const f = new V3(-st.dir.x, 0, -st.dir.z), r = new V3(-f.z, 0, f.x);
  const seat = seatPoint(st, 0.08);
  const look = st.plateAt.clone().lerp(seat, 0.3).add(new V3(0, 0.28, 0));
  const want = seat.clone().addScaledVector(f, -1.05).addScaledVector(r, -0.75).add(new V3(0, 1.05, 0));
  // 防穿墙
  const dir = want.clone().sub(look); const L = dir.length(); dir.normalize();
  raycaster.set(look, dir); raycaster.far = L;
  const hit = raycaster.intersectObjects(world.camBlockers, false)[0];
  if (hit) want.copy(look).addScaledVector(dir, Math.max(0.5, hit.distance - 0.25));
  return { want, look };
}
async function eat(st, d) {
  meal.phase = 'eat'; meal.progress = 0;
  // 叉子在右手
  const fork = new THREE.Mesh(cutlery('fork'), M.steel);
  fork.rotation.set(-Math.PI / 2 - 0.4, 0, 0); fork.position.set(0, -0.02, 0.06);
  fork.scale.setScalar(0.9);
  const fh = new THREE.Group(); fh.add(fork);
  avatar.attach(fh, 'handR'); meal.fork = fh;
  actions.setPose('sit'); // 坐姿 + 程序化吃饭手臂（见 eatArm）
  const { want, look } = eatCam(st);
  actions.setCam((dt) => { smoothCam(want, look, dt, 3); });
  // 杯子里的水（等服务员倒）
  if (!meal.water) {
    meal.water = new THREE.Mesh(gk('glassWater', () => { const g = new THREE.CylinderGeometry(0.035, 0.022, 0.08, 18); g.translate(0, 0.04, 0); return g; }), M.water);
    meal.stream = new THREE.Mesh(gk('stream', () => { const g = new THREE.CylinderGeometry(0.004, 0.003, 1, 6); return g; }), M.water);
    scene.add(meal.water, meal.stream);
  }
  meal.water.position.set(st.waterAt.x, st.waterAt.y + 0.012, st.waterAt.z); meal.water.scale.set(1, 0.02, 1); meal.water.visible = true;
  meal.stream.visible = false;
  setBusy(eatKey, [{ code: 'KeyE', label: '起身', icon: '🚶' }]);
  const hint = '<div class="hint">慢慢吃 · E / Esc 提前起身</div>';
  const show = () => showMini(`<div class="row"><span>${d.icon} ${d.t}</span><b>${Math.round(meal.progress * 100)}%</b></div><div class="meter"><div class="zone" style="left:0;width:${meal.progress * 100}%"></div></div>${meal.phase === 'full' ? '<div class="hint">吃饱啦！按 E 起身</div>' : hint}`);
  show();
  // 一口一口吃：食物逐个变小
  const bites = [];
  meal.food.traverse((o) => { if (o.userData.bite) bites.push(o); });
  if (!bites.length) meal.food.children.forEach((o) => bites.push(o));
  bites.forEach((o) => { o.userData.s1 = (o.userData.s0 || o.scale).clone(); });
  const DUR = 9;
  let t = 0, tt = 0, lastBite = -1;
  const id = meal.id;
  while (meal.phase === 'eat' && meal.id === id && t < DUR) {
    await wait(0.1);
    if (meal.phase !== 'eat' || meal.id !== id) break; // 提前起身时别再把面板打开
    t += 0.1; tt += 0.1;
    // 服务员还在路上/正在倒：最后一口先留着，等水倒上再吃完（最多多等 12 秒）
    if (!meal.watered && waiter.serving === st && tt < DUR + 12) t = Math.min(t, DUR * 0.8);
    meal.progress = clamp(t / DUR, 0, 1);
    const n = Math.floor(meal.progress * bites.length * 1.0);
    // 第 i 个食物在 [i/N, (i+1)/N] 区间内缩小
    bites.forEach((o, i) => { const k = clamp(meal.progress * bites.length - i, 0, 1); const s = 1 - k * 0.92; const s1 = o.userData.s1; o.scale.set(s1.x * s, s1.y * Math.max(0.1, s), s1.z * s); o.visible = s > 0.1; });
    if (Math.floor(t / 1.3) !== lastBite) { lastBite = Math.floor(t / 1.3); sfx('cutlery'); }
    show();
  }
  if (meal.phase !== 'eat' || meal.id !== id) return;
  meal.phase = 'full';
  actions.setPose('sit');
  // 叉子放回盘子
  if (meal.fork) { meal.fork.parent && meal.fork.parent.remove(meal.fork); const f2 = new THREE.Mesh(cutlery('fork'), M.steel); f2.position.set(0.03, 0.024, 0.02); f2.rotation.y = 0.6; meal.plate.add(f2); meal.fork = null; }
  sfx('burp');
  toast('吃饱啦，好满足！', 2.4);
  setBusy(eatKey, [{ code: 'KeyE', label: '起身', icon: '🚶' }]);
  show();
}
function eatKey(code, down) {
  if (!down) return;
  if (code === 'KeyE' || code === 'Escape' || code === 'Space') {
    if (meal.phase === 'eat' || meal.phase === 'full') leaveTable(meal.phase === 'eat');
  }
}
async function leaveTable(early) {
  const st = meal.st; if (!st || meal.phase === 'leave') return;
  const wasFull = meal.phase === 'full';
  meal.phase = 'leave'; meal.seated = false;
  hideMini();
  setBusy(null, []);
  if (meal.fork) { meal.fork.parent && meal.fork.parent.remove(meal.fork); meal.fork = null; }
  actions.setPose('sit');
  actions.setCam(null);
  // 镜头提前转到起身后的朝向，避免切回行走时跳一下
  const c = calibration();
  const sp = seatPoint(st, 0.3);
  const off = c ? rotXZ(c.sit.pelvis, st.yaw) : new V3();
  const front = new V3(sp.x - off.x, Y0, sp.z - off.z);
  const A = meal.A || sidePoint(st, 1.42, 0.62);
  cam.yaw = Math.atan2(A.x - front.x, A.z - front.z) + Math.PI;
  // 椅子 + 人一起往后挪
  const rp = avatar.root.position.clone(); const o0 = st.off;
  sfx('cushion');
  await tween(0.5, (k) => { const o = lerp(o0, 0.3, easeInOut(k)); setChair(st, o); avatar.root.position.set(rp.x + st.dir.x * (o - o0), rp.y, rp.z + st.dir.z * (o - o0)); });
  await actions.standUp({ to: A });
  // 椅子推回去
  tween(0.6, (k) => setChair(st, 0.3 * (1 - easeInOut(k))));
  if (wasFull) check('eat');
  else toast('还没吃完呢，下次再来～');
  meal.active = false; meal.phase = ''; meal.seated = false; meal.st = null;
  if (meal.stream) meal.stream.visible = false;
  // 盘子过一会儿被收走（按游戏时间；期间又开了一顿饭也不会误伤新这顿的座位、水杯和面板）
  const plate = meal.plate; meal.plate = null;
  const id = meal.id;
  await wait(6);
  if (plate) tween(0.6, (k) => { plate.scale.setScalar(Math.max(0.001, 1 - k)); }).then(() => { scene.remove(plate); });
  if (meal.id === id && meal.water) meal.water.visible = false;
  if (meal.st !== st) { hideNapkin(st, false); st.free = true; }
}

// 每帧：端盘子手臂 + 盘子跟手
const _ph = new V3(), _pl = new V3();
function updateMeal(dt) {
  meal.eatW = lerp(meal.eatW || 0, meal.phase === 'eat' && meal.seated ? 1 : 0, damp(4, dt)); meal.eatT = (meal.eatT || 0) + dt;
  if (avatar && meal.eatW > 0.01 && meal.st) eatArm(avatar, meal.eatW, avatar.root.rotation.y, meal.st.plateAt, meal.eatT);
  meal.holdW = lerp(meal.holdW, meal.holdTarget, damp(6, dt));
  if (avatar && meal.holdW > 0.002) holdArms(avatar, meal.holdW, avatar.root.rotation.y);
  if (meal.plate && meal.follow === 'hands' && avatar) {
    handPos(avatar, 1, _ph); handPos(avatar, -1, _pl);
    const yaw = avatar.root.rotation.y; const f = new V3(Math.sin(yaw), 0, Math.cos(yaw));
    const tx = (_ph.x + _pl.x) / 2 + f.x * 0.06, ty = (_ph.y + _pl.y) / 2 + 0.035, tz = (_ph.z + _pl.z) / 2 + f.z * 0.06;
    const k = meal.followK ?? 1;
    const fr = meal.followFrom || meal.plate.position;
    meal.plate.position.set(lerp(fr.x, tx, k), lerp(fr.y, ty, k) + Math.sin(k * Math.PI) * 0.05, lerp(fr.z, tz, k));
    meal.plate.rotation.set(0, yaw, 0);
    if (k >= 1) meal.followFrom = null;
  }
}

// 感应门
function updateDoors(dt) {
  const p = avatar ? avatar.root.position : player.pos;
  let near = Math.abs(p.y - Y0) < 1.6 && Math.abs(p.x) < 3.2 && Math.abs(p.z - ZF) < 3.0;
  if (waiter.a) { const w = waiter.a.root.position; if (Math.abs(w.x) < 3 && Math.abs(w.z - ZF) < 2.5) near = true; }
  if (near && !doors.open) { doors.open = true; sfx('door'); }
  if (!near && doors.open && doors.k > 0.95) doors.open = false;
  doors.k = lerp(doors.k, doors.open ? 1 : 0, damp(near ? 6 : 3, dt));
  const e = easeInOut(clamp(doors.k, 0, 1));
  doors.leaves.forEach((l, i) => {
    const cx = l.side * (1.0 + e * 1.95); l.g.position.x = cx; MOV[MOV_DOOR + i].x = cx - l.side * 1.0;
    const b = doors.boxes[i]; if (b) { b.min.x = cx - 0.96; b.max.x = cx + 0.96; }
  });
}

// 烛光闪烁
let flick = 0;
function updateFx(dt, t) {
  flick += dt;
  const s = 0.85 + Math.sin(t * 13.1) * 0.06 + Math.sin(t * 7.3) * 0.05;
  M.flame.color.setRGB(1.0 * s + 0.1, 0.77 * s, 0.42 * s);
}

// ---------- 入口 ----------
let disposed = false;
const SNAP = {};
const snapKeys = ['walkables', 'colliders', 'camBlockers', 'interactables', 'updaters', 'nightListeners'];
/** 测试用热重载：拆掉本模块建的一切（只在 build 期间新增的对象） */
function dispose() {
  disposed = true;
  for (const o of SNAP.added || []) o.parent && o.parent.remove(o);
  for (const k of snapKeys) { const mine = SNAP[k]; if (mine) world[k] = world[k].filter((x) => !mine.has(x)); }
  if (SNAP.lights) for (const l of SNAP.lights) { const i = interiorLights.indexOf(l); if (i >= 0) interiorLights.splice(i, 1); }
  if (meal.plate) scene.remove(meal.plate);
  for (const o of [waiter.tray, waiter.pitcher, chef.apron, meal.water, meal.stream]) if (o && o.parent) o.parent.remove(o);
}
export async function build() {
  const before = new Set(scene.children);
  const beforeW = {}; for (const k of snapKeys) beforeW[k] = new Set(world[k]);
  const beforeL = new Set(interiorLights);
  try {
    makeMaterials(); foodMats();
    // 双面透明材质默认要画两遍（先背面再正面）；薄玻璃/纱帘画一遍就够
    for (const m of Object.values(M)) if (m && m.isMaterial && m.transparent && m.side === THREE.DoubleSide) m.forceSinglePass = true;
    scene.add(S);
    buildShell();
    buildTables();
    buildBuffet();
    buildDrinks();
    buildCakeCase();
    buildLights();
    await Promise.all([buildChairs().catch((e) => { console.warn('餐椅', e); fallbackChairs(); }), buildDecor().catch((e) => console.warn('餐厅装饰', e))]);
    buildNav();
    try { buildNPCs(); } catch (e) { console.warn('餐厅 NPC', e); }
    flushInst();
    for (const st of seats) if (st.hideNapkin) hideNapkin(st, true);
    // 吊灯 / 墙钟模型先等一会儿（一般早就下载好了），赶上的话一起合并；赶不上就以原网格挂上去
    await Promise.race([Promise.all(lateDecor), new Promise((r) => setTimeout(r, 1200))]);
    const n = bake(S, { lod: true });
    afterBake();
    // 互动
    addInteract({ x: 0, y: Y0, z: 34, r: 2, area: [ISLAND.x1 - 0.3, ISLAND.x2 + 0.3, 32.4, 34.95], label: '取餐 · 自助餐台', action: openBuffet, when: () => !meal.active });
    addInteract({ x: 11.8, y: Y0, z: 37.8, r: 1.6, label: '接一杯饮料', action: openDrinks, when: () => !meal.active });
    // 整个区域被隐藏（玩家不在附近）时只跑必要的：NPC 动画/门/烛光都跳过；吃饭流程进行中照常更新
    const shown = () => { for (let p = S.parent; p; p = p.parent) if (!p.visible) return false; return true; };
    // 门每帧都要更新（门扇碰撞盒跟着门走：区域隐藏时也不能把门口堵死）
    // 手机：镜头在餐厅外面时换简化版、客人和服务员不投影（影子落在餐厅里，隔着玻璃几乎看不出），
    // 离玻璃 6m 以外 NPC 动画隔帧更新（累计时间，和泳池、运动甲板错开帧）
    const roots = [chef.a, waiter.a, ...npcs.map((n) => n.a)].filter(Boolean).map((a) => a.root).concat([waiter.tray, waiter.pitcher].filter(Boolean));
    const casters = [];   // 出去时正在投影的（进来时只恢复这些）
    let outside = false, accDt = 0, frozen = false;
    const farHidden = new Set(), _npcW = new V3();
    const freezeNPC = (f) => { if (f === frozen) return; frozen = f; for (const r of roots) freezeTree(r, f); freezeTree(chef.apron, f); };
    onUpdate((dt, t) => {
      try {
        updateDoors(dt);
        const vis = shown();
        if (!HIGH && getMode() !== 'loading' && getMode() !== 'intro') {   // 启动预热前后不切（预热时两套都要画到）
          const o = vis && !meal.active && lodWanted();
          setLOD(o);
          if (o !== outside) {
            outside = o;
            if (o) { casters.length = 0; for (const r of roots) r.traverse((m) => { if (m.isMesh && m.castShadow) { casters.push(m); m.castShadow = false; } }); } else for (const m of casters) m.castShadow = true;
          }
        }
        // 手机：在外面、离得 40m 以上的客人 / 服务员 / 厨师干脆不画（隔着玻璃只有几个像素高，每人一次蒙皮绘制）
        if (!HIGH) {
          const cp = camera.position;
          for (let i = 0; i < roots.length; i++) {
            const r = roots[i]; if (!r.parent) continue;
            _npcW.setFromMatrixPosition(r.matrixWorld);
            const far = outside && _npcW.distanceToSquared(cp) > 1600;
            if (far && r.visible) { r.visible = false; farHidden.add(r); } else if (!far && farHidden.has(r)) { r.visible = true; farHidden.delete(r); }
          }
        }
        if (!vis && !meal.active) return;
        if (outside && camera.position.z < ZF - 6) {
          accDt += dt;
          // 不更新的这一帧 NPC 一点没动：整棵（含骨骼）跳过位置矩阵重算
          if ((world.tick | 0) % 2 !== 1) { updateMeal(dt); freezeNPC(true); return; }
          dt = Math.min(accDt, 0.1); accDt = 0;
        } else accDt = 0;
        freezeNPC(false);
        updateNPCs(dt, t); updateMeal(dt); updateFx(dt, t);
      } catch (e) { if (!build._err) { build._err = 1; console.warn('餐厅更新', e); } }
    });
    if (waiter.a) waiterLoop();
    window.__restaurant = {
      meal, seats, openBuffet, NAV, NAVB, findPath, navFree, movers, drink: (c = 0xf7a21b) => drink(c), startMeal: (i = 3) => startMeal(DISHES[i]), leave: () => leaveTable(false), waiter, chef, DISHES, baked: n, npcs, MOV, lod: LOD,
      // 热重载（测试用）：await __restaurant.reload()
      async reload() { dispose(); const m = await import('./restaurant.js?v=' + Date.now()); await m.build(); return window.__restaurant; },
    };
  } catch (e) {
    console.error('餐厅构建失败', e);
  }
  SNAP.added = scene.children.filter((o) => !before.has(o));
  for (const k of snapKeys) SNAP[k] = new Set(world[k].filter((x) => !beforeW[k].has(x)));
  SNAP.lights = interiorLights.filter((l) => !beforeL.has(l));
}

// ---------- 饮品台：接一杯果汁喝掉 ----------
function openDrinks() {
  openMenu('饮品台', '自助饮品，随便喝', [
    { t: '鲜榨橙汁', d: '酸甜清爽', icon: '🍊', fn: () => drink(0xf7a21b) },
    { t: '西瓜汁', d: '冰冰凉凉', icon: '🍉', fn: () => drink(0xd8263b) },
    { t: '柠檬水', d: '解腻必备', icon: '🍋', fn: () => drink(0xf4e58a) },
    { t: '现磨咖啡', d: '香浓提神', icon: '☕', fn: () => drink(0x3a2418) },
  ], () => {});
}
async function drink(color) {
  if (meal.active) return;
  meal.active = true;
  setBusy(null, []);
  try {
    const a = avatar;
    const spot = new V3(11.4, Y0, 37.85);
    await playerWalk(spot, { speed: 1.2 });
    await faceTo(a, 0);
    const done = a.once('interact');
    await wait(0.5); sfx('pour');
    await done;
    const g = new THREE.Group();
    const gl = new THREE.Mesh(cyl(0.035, 0.03, 0.12, 14, true), M.crystal); gl.position.y = 0.06; g.add(gl);
    M.juice.color.set(color); // 预先建好的材质（和果汁机里的同一种着色器）：运行时不新建材质，避免卡顿
    const liq = new THREE.Mesh(cyl(0.032, 0.028, 0.09, 14), M.juice); liq.position.y = 0.05; g.add(liq);
    g.position.set(0, 0, 0.04);
    a.attach(g, 'handR');
    await actions.playOnce('drink', 2.2);
    sfx('gulp');
    g.parent && g.parent.remove(g);
    toast('好喝！', 1.6);
    await wait(0.3);
  } finally {
    meal.active = false;
    actions.setCam(null);
    actions.standUp({}).catch(() => {});
  }
}

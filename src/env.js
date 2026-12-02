// ============================================================
//  env.js —— 真实天空（HDRI）、海面（自写海洋着色器）、太阳/月光、日夜切换、航迹浪花、远岛
//   海面：极坐标网格 + 5 组 Gerstner 浪（顶点）+ 4 层滚动法线（像素）+ 环境贴图反射（随距离变粗糙）
//         航迹、船首浪、船侧白浪都在同一个着色器里按船体轮廓算出来，泡沫跟着海水往船尾漂（船在前进）
//   手机（HIGH=false）：网格更稀、法线层更少、不投影、无船首水花
// ============================================================
import { THREE, V3, scene, renderer, world, onUpdate, manager, ASSET, HIGH, rand } from './core.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { WATER_Y } from './layout.js';

/** 船速（米/秒，约 12.6 节）：海浪图案、泡沫、远岛都按这个速度向船尾移动 */
export const SHIP_SPEED = 6.5;

export const hemi = new THREE.HemisphereLight(0xdff2ff, 0x5b6670, 0.3);
scene.add(hemi);
export const sun = new THREE.DirectionalLight(0xfff0d8, 3.0);
sun.castShadow = true;
sun.shadow.mapSize.set(HIGH ? 4096 : 1024, HIGH ? 4096 : 1024);
Object.assign(sun.shadow.camera, { left: -78, right: 78, top: 78, bottom: -78, near: 20, far: 520 });
sun.shadow.bias = -0.00025; sun.shadow.normalBias = 0.035;
scene.add(sun, sun.target);

const pmrem = new THREE.PMREMGenerator(renderer);
export const skies = { day: null, night: null };
const SUN_DEFAULT = new V3(-0.45, 0.62, 0.64).normalize();
const MOON_DEFAULT = new V3(0.42, 0.5, -0.76).normalize();
export const sunDir = SUN_DEFAULT.clone();

// ---------- HDRI 分析：太阳方向 / 地平线颜色 ----------
function hdrReader(tex) {
  const img = tex.image; const d = img.data;
  const f = d instanceof Uint16Array ? THREE.DataUtils.fromHalfFloat : (x) => x;
  return { W: img.width, H: img.height, px: (r, c) => { const i = (r * img.width + c) * 4; return [f(d[i]), f(d[i + 1]), f(d[i + 2])]; } };
}
/** 等距柱状投影像素 → 方向（与 three.js EquirectangularReflectionMapping 一致） */
function pxDir(r, c, W, H) {
  const v = 1 - (r + 0.5) / H, u = (c + 0.5) / W;
  const phi = (v - 0.5) * Math.PI, ang = (u - 0.5) * Math.PI * 2;
  return new V3(Math.cos(ang) * Math.cos(phi), Math.sin(phi), Math.sin(ang) * Math.cos(phi)).normalize();
}
function brightestDir(tex) {
  // 找最亮的一团（亮度加权的质心，避免被单个噪点带偏），只看地平线以上
  const { W, H, px } = hdrReader(tex);
  const step = Math.max(1, Math.floor(W / 1024));
  let best = -1, br = 0, bc = 0;
  for (let r = 0; r < H / 2; r += step) for (let c = 0; c < W; c += step) {
    const [R, G, B] = px(r, c); const l = R * 0.2126 + G * 0.7152 + B * 0.0722;
    if (l > best) { best = l; br = r; bc = c; }
  }
  const acc = new V3(); let wsum = 0; const rad = Math.max(2, Math.round(W / 512));
  for (let r = Math.max(0, br - rad * 4); r <= Math.min(H - 1, br + rad * 4); r++) for (let c = bc - rad * 4; c <= bc + rad * 4; c++) {
    const cc = (c + W) % W; const [R, G, B] = px(r, cc); const l = R * 0.2126 + G * 0.7152 + B * 0.0722;
    if (l < best * 0.35) continue; acc.addScaledVector(pxDir(r, cc, W, H), l); wsum += l;
  }
  const dir = wsum > 0 ? acc.normalize() : pxDir(br, bc, W, H);
  return { dir, lum: best, raw: dir.clone() };
}
/** 地平线略上方一圈的平均颜色（雾色用）；row 用仰角给出 */
function ringColor(tex, elevDeg) {
  const { W, H, px } = hdrReader(tex);
  const r0 = Math.round((0.5 - elevDeg / 180) * H);
  let R = 0, G = 0, B = 0, n = 0;
  for (let c = 0; c < W; c += 8) { const [a, b, d] = px(r0, c); R += a; G += b; B += d; n++; }
  return new THREE.Color(R / n, G / n, B / n);
}
/**
 * envScale：把 HDR 数据整体乘一个系数再生成 PMREM 环境光。
 *  r160 没有 scene.environmentIntensity，夜里要压暗环境光只能这样做；天空背景再用 backgroundIntensity / envScale 补回来。
 */
function scaleHDR(t, k, tint = [1, 1, 1]) {
  if (k === 1 && tint.every((v) => v === 1)) return;
  const d = t.image.data, K = [k * tint[0], k * tint[1], k * tint[2]];
  if (d instanceof Uint16Array) {
    const f = THREE.DataUtils.fromHalfFloat, h = THREE.DataUtils.toHalfFloat;
    for (let i = 0; i < d.length; i++) { const c = i & 3; if (c !== 3) d[i] = h(f(d[i]) * K[c]); }
  } else for (let i = 0; i < d.length; i++) { const c = i & 3; if (c !== 3) d[i] *= K[c]; }
  t.needsUpdate = true;
}
/**
 * 环境光贴图统一重采样成 2048×1024 再生成 PMREM。
 * 白天 HDR 是 4K、夜晚是 2K，尺寸不同的 PMREM 会让所有材质编译不同的着色器变体，
 * three.js 又会释放暂时不用的着色器 → 每次切昼夜都要重新编译、冻住好几秒。尺寸统一后昼夜共用同一套着色器。
 */
const ENV_W = HIGH ? 2048 : 1024; // 手机：环境图 1K，省显存
function resampleEquirect(t, w = ENV_W) {
  if (!t.image || t.image.width === w) return t;
  const rt = new THREE.WebGLRenderTarget(w, w / 2, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
  const mtl = new THREE.ShaderMaterial({
    uniforms: { src: { value: t } }, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform sampler2D src; varying vec2 vUv; void main(){ gl_FragColor = texture2D(src, vUv); }',
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mtl); quad.frustumCulled = false;
  const sc = new THREE.Scene(); sc.add(quad);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const prev = renderer.getRenderTarget(), prevTM = renderer.toneMapping;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setRenderTarget(rt); renderer.render(sc, cam); renderer.setRenderTarget(prev);
  renderer.toneMapping = prevTM;
  mtl.dispose(); quad.geometry.dispose();
  rt.texture.mapping = THREE.EquirectangularReflectionMapping;
  return rt.texture;
}
function loadHDR(file, envScale = 1, tint) {
  return new Promise((res) => {
    new RGBELoader(manager).load(ASSET + 'hdri/' + (HIGH ? file : file.replace('.hdr', '_1k.hdr')), (t) => {
      t.mapping = THREE.EquirectangularReflectionMapping;
      let info = null;
      try { info = { sun: brightestDir(t), horizon: ringColor(t, 1.5) }; } catch (e) { console.warn('HDR 分析失败', e); }
      try { scaleHDR(t, envScale, tint); if (info && tint) info.horizon.multiply(new THREE.Color(...tint)); } catch (e) { envScale = 1; }
      const env = pmrem.fromEquirectangular(resampleEquirect(t)).texture;
      res({ bg: t, env, scale: envScale, sun: info?.sun || { dir: SUN_DEFAULT.clone(), lum: 1 }, horizon: info?.horizon || new THREE.Color(0.7, 0.8, 0.9) });
    }, undefined, () => res(null));
  });
}

// ---------- 船体水线轮廓（ship.js 调 setHullProfile 传进来，海面泡沫用） ----------
const HULL_Z0 = -70, HULL_Z1 = 80, HULL_N = 256;
const hullData = new Uint8Array(HULL_N * 4);
const hullTex = new THREE.DataTexture(hullData, HULL_N, 1, THREE.RGBAFormat);
hullTex.magFilter = hullTex.minFilter = THREE.LinearFilter; hullTex.needsUpdate = true;
let hullFn = (z) => (z > -60 && z < 40 ? 14 : (z >= 40 && z < 70 ? 14 * Math.sqrt(Math.max(0, 1 - ((z - 40) / 30) ** 2)) : 0));
let bowTipZ = 69, sternZ = -59.2;
/** fn(z) → 水线处船体半宽（米，0 = 船外） */
export function setHullProfile(fn, o = {}) {
  hullFn = fn;
  if (o.bowTip) bowTipZ = o.bowTip;
  if (o.stern) sternZ = o.stern;
  for (let i = 0; i < HULL_N; i++) {
    const z = HULL_Z0 + (HULL_Z1 - HULL_Z0) * i / (HULL_N - 1);
    hullData[i * 4] = Math.round(clamp01(hullFn(z) / 16) * 255);
  }
  hullTex.needsUpdate = true;
  if (ocean) { ocean.material.userData.u.uBow.value = bowTipZ; ocean.material.userData.u.uStern.value = sternZ; }
}
function clamp01(v) { return Math.max(0, Math.min(1, v)); }

// ---------- 海面 ----------
export let ocean = null;
const OU = {
  uTime: { value: 0 }, uTravel: { value: 0 }, uNormals: { value: null }, uHullW: { value: hullTex },
  uBow: { value: bowTipZ }, uStern: { value: sternZ }, uSSS: { value: new THREE.Color(0x0d5e66) }, uFoam: { value: 1 },
  uDetail: { value: HIGH ? 1 : 0 }, uFoamGlow: { value: 0 },
};
setHullProfile(hullFn);
function oceanGeometry() {
  // 极坐标网格：船附近 2m 一圈，往外按 6% 递增，最外缘略微翘起，保证远处海面接到地平线
  const segs = HIGH ? 224 : 112;
  const radii = [0];
  const near = HIGH ? 2 : 4, lim = HIGH ? 110 : 90;
  let r = 0;
  while (r < lim) { r += near; radii.push(r); }
  while (r < 5600) { r *= HIGH ? 1.055 : 1.1; radii.push(Math.min(r, 5600)); }
  const pos = [], idx = [];
  pos.push(0, 0, 6);
  for (let i = 1; i < radii.length; i++) {
    const rr = radii[i], lift = 45 * Math.pow(Math.max(0, (rr - 3800) / 1800), 2);
    for (let j = 0; j < segs; j++) { const a = j / segs * Math.PI * 2; pos.push(Math.cos(a) * rr, lift, 6 + Math.sin(a) * rr); }
  }
  for (let j = 0; j < segs; j++) idx.push(0, 1 + ((j + 1) % segs), 1 + j);
  for (let i = 1; i < radii.length - 1; i++) {
    const a0 = 1 + (i - 1) * segs, a1 = 1 + i * segs;
    for (let j = 0; j < segs; j++) {
      const j1 = (j + 1) % segs;
      idx.push(a0 + j, a0 + j1, a1 + j, a0 + j1, a1 + j1, a1 + j);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const nrm = new Float32Array(pos.length); for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new V3(0, 0, 6), 6000);
  return g;
}

const OCEAN_VERT_PRE = /* glsl */`
uniform float uTime, uTravel;
varying vec3 vWPos; varying vec3 vWNrm; varying float vCrest;
void gWave(vec2 p, vec2 d, float L, float Q, float fade, inout vec3 disp, inout vec3 tx, inout vec3 tz){
  float k = 6.2831853 / L; float c = sqrt(9.8 / k); d = normalize(d);
  float f = k * (dot(d, p) - c * uTime);
  float qa = Q * fade; float a = qa / k;
  float s = sin(f), co = cos(f);
  disp += vec3(d.x * a * co, a * s, d.y * a * co);
  tx += vec3(-d.x * d.x * qa * s, d.x * qa * co, -d.x * d.y * qa * s);
  tz += vec3(-d.x * d.y * qa * s, d.y * qa * co, -d.y * d.y * qa * s);
}
`;
const OCEAN_VERT_NORMAL = /* glsl */`
  vec3 wp0 = (modelMatrix * vec4(position, 1.0)).xyz;
  vec2 gq = abs(wp0.xz - vec2(0.0, 5.0)) - vec2(14.0, 66.0);
  float dShip = length(max(gq, 0.0));
  float nearK = mix(0.28, 1.0, smoothstep(4.0, 110.0, dShip));
  float rC = length(wp0.xz - vec2(0.0, 6.0));
  vec2 gp = wp0.xz + vec2(0.0, uTravel);
  vec3 gD = vec3(0.0), gTx = vec3(1.0, 0.0, 0.0), gTz = vec3(0.0, 0.0, 1.0);
  gWave(gp, vec2(0.35, 1.0), 78.0, 0.075, nearK * (1.0 - smoothstep(1400.0, 3200.0, rC)), gD, gTx, gTz);
  gWave(gp, vec2(1.0, 0.55), 43.0, 0.065, nearK * (1.0 - smoothstep(700.0, 1600.0, rC)), gD, gTx, gTz);
  gWave(gp, vec2(-0.45, 1.0), 24.0, 0.06, nearK * (1.0 - smoothstep(320.0, 700.0, rC)), gD, gTx, gTz);
  gWave(gp, vec2(0.95, -0.4), 14.5, 0.05, nearK * (1.0 - smoothstep(170.0, 330.0, rC)), gD, gTx, gTz);
  gWave(gp, vec2(-0.8, -0.35), 9.5, 0.04, nearK * (1.0 - smoothstep(100.0, 180.0, rC)), gD, gTx, gTz);
  vec3 objectNormal = normalize(cross(gTz, gTx));
  vWNrm = objectNormal;
  vCrest = gD.y;
#ifdef USE_TANGENT
  vec3 objectTangent = vec3(1.0, 0.0, 0.0);
#endif
`;

const OCEAN_FRAG_PRE = /* glsl */`
uniform float uTime, uTravel, uBow, uStern, uFoam, uDetail, uFoamGlow;
uniform sampler2D uNormals, uHullW;
uniform vec3 uSSS;
varying vec3 vWPos; varying vec3 vWNrm; varying float vCrest;
float oHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec2 oHash2(vec2 p){ return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
float oNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(oHash(i), oHash(i + vec2(1.0, 0.0)), f.x), mix(oHash(i + vec2(0.0, 1.0)), oHash(i + vec2(1.0, 1.0)), f.x), f.y); }
// 每一层都转个角度：不然值噪声的格子会排成一块块方形
const mat2 oRot = mat2(0.8, -0.6, 0.6, 0.8);
float oFbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * oNoise(p); p = oRot * p * 2.07 + vec2(1.7, 9.2); a *= 0.5; } return s; }
// 泡沫网：Worley 的 F2-F1，越小越靠近“泡泡”之间的边 → 真实海沫那种蕾丝状的网
float oCell(vec2 p){ vec2 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)); vec2 r = g + oHash2(i + g) - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; }
  return sqrt(d2) - sqrt(d1); }
float hullW(float z){ return texture2D(uHullW, vec2(clamp((z + 70.0) / 150.0, 0.0, 1.0), 0.5)).r * 16.0; }
vec3 nSample(vec2 uv){ vec3 t = texture2D(uNormals, uv).rgb * 2.0 - 1.0; return vec3(t.x, t.z, t.y); }
`;

const OCEAN_FRAG_FOAM = /* glsl */`
  #include <color_fragment>
  float oDist = length(vWPos - cameraPosition);
  vec2 oP = vWPos.xz + vec2(0.0, uTravel);
  float ox = abs(vWPos.x), oz = vWPos.z;
  // ---- 泡沫覆盖率：船侧白浪 / 船首浪 / 开尔文尾迹两臂 / 螺旋桨尾流 ----
  float hw = hullW(oz);
  float dh = ox - hw;
  float inHull = step(uStern - 1.0, oz) * step(oz, uBow + 1.0);
  float bowK = smoothstep(uBow - 40.0, uBow - 2.0, oz);
  float side = inHull * (1.0 - smoothstep(0.0, 1.2 + bowK * 4.0, dh)) * (0.4 + 0.7 * bowK) * step(-0.5, dh);
  float tip = (1.0 - smoothstep(0.0, 6.0, length(vec2(ox, oz - uBow)))) * 0.9;
  float back = uBow - oz;
  // 边缘扰动（跟着海水漂）：尾迹两边不是直线，而是忽宽忽窄、带小漩涡的边
  float wob = oFbm(vec2(oP.y * 0.018, vWPos.x > 0.0 ? 3.0 : 7.0)) - 0.5;
  float wob2 = oFbm(oP * 0.07 + 5.0) - 0.5;
  float kel = 0.0;
  if (back > 0.0) {
    // 开尔文两臂（约 19.5°）：一条条断续的碎浪线
    float armX = 0.354 * back + 1.5 + wob * (1.0 + back * 0.02);
    float w = 0.9 + back * 0.02;
    kel = 0.5 * exp(-pow((ox - armX) / w, 2.0)) * exp(-back / 420.0) * smoothstep(0.0, 3.0, dh) * smoothstep(0.0, 25.0, back);
    float sb = uStern - oz;
    if (sb > 0.0) {
      float sw = 13.0 + sb * 0.2 + wob * (2.0 + sb * 0.03);
      kel += 0.35 * exp(-pow((ox - sw) / (1.3 + sb * 0.025), 2.0)) * exp(-sb / 240.0);
    }
  }
  float dz = uStern - oz;
  float dzp = max(dz, 0.0);
  // 湍流尾迹：从船尾宽度起步，前 40m 两股螺旋桨水流汇合，之后慢慢变宽、变淡（几百米外还能看见一条浅色带）
  //  （往后张开得更快：一条越走越宽的扇面，而不是一道等宽的光带）
  float halfW = 9.0 + 6.0 * (1.0 - exp(-dzp / 40.0)) + dzp * 0.075;
  float oxw = ox + wob * (3.0 + dzp * 0.08) + wob2 * 2.6;
  float born = smoothstep(-3.0, 3.0, dz);
  float wash = (1.0 - smoothstep(halfW * 0.45, halfW * 1.1, oxw)) * born * exp(-dzp / 320.0);
  float propX = 4.6 * (1.0 - smoothstep(0.0, 45.0, dzp));
  float prop = exp(-pow((ox - propX) / (1.8 + dzp * 0.11), 2.0)) * born * exp(-dzp / 40.0);
  float washNear = exp(-dzp / 70.0);
  // 碎：顺着水流拉长的条纹噪声把尾流泡沫切成一缕一缕、一块一块
  float streak = oFbm(vec2(vWPos.x * 0.22, oP.y * 0.035) + 3.7);
  float brk = smoothstep(0.32, 0.68, streak);
  float wcov = (wash * (0.58 + 0.3 * washNear) + prop * 0.3) * (0.22 + 1.15 * brk);
  float cov = max(max(side, tip), max(kel, min(wcov, 0.82)));
  // 尾流占主导的地方：泡沫总带着蕾丝状的破洞，不画成一整片实心的白
  float lace = smoothstep(0.0, 0.25, wcov - max(side, tip));
  float foam = 0.0;
  if (cov > 0.004) {
    // 扭一下坐标（域扭曲），泡沫才是一团团、一缕缕（顺着水流拉长）的，而不是规则的格子
    vec2 q = oP * vec2(0.5, 0.26);
    q += 1.8 * vec2(oFbm(oP * 0.09 + 2.0), oFbm(oP * 0.09 + 8.3)) - 0.9;
    float blobs = oFbm(q * 0.7) * 0.75 + oFbm(q * 2.3 + 4.1) * 0.25;
    float thr = 0.98 - cov * 0.62;
    float foamPatch = smoothstep(thr - 0.1, thr + 0.12, blobs);
    // 新鲜的泡沫是实心的一片；快散掉的只剩泡泡之间的细边（蕾丝状），远处不画细节（会闪）
    float near = 1.0 - smoothstep(25.0, 140.0, oDist);
    float holes = smoothstep(0.06, 0.3, oCell(q * 2.2)) * near;
    float fresh = smoothstep(0.35, 0.9, cov + foamPatch * 0.25) * (1.0 - 0.45 * lace * smoothstep(0.35, 0.65, oFbm(q * 0.9 + 6.0)));
    foam = foamPatch * (1.0 - holes * (1.0 - fresh) * 0.85);
    foam *= smoothstep(0.0, 0.2, cov) * (0.55 + 0.45 * fresh);
    foam = clamp(foam, 0.0, 1.0) * uFoam;
  }
  // 尾流里被搅起的气泡让海水变浅：灰白偏一点点青（不要发亮的青绿色光带），中间有浓有淡
  float aerK = clamp((wash * (0.2 + 0.3 * washNear) + prop * 0.25 + side * 0.3) * smoothstep(0.25, 0.75, oFbm(oP * 0.04 + 1.0)) * (0.4 + 0.8 * brk), 0.0, 0.45);
  vec3 aer = mix(diffuseColor.rgb * 1.5 + vec3(0.02, 0.035, 0.04), vec3(0.15, 0.2, 0.21), washNear * 0.7);
  diffuseColor.rgb = mix(diffuseColor.rgb, aer, aerK);
  // 浪峰稍浅（短程散射）
  diffuseColor.rgb += vec3(0.0, 0.012, 0.014) * clamp(vCrest, 0.0, 1.5);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.88, 0.9), foam);
`;
const OCEAN_FRAG_ROUGH = /* glsl */`
  float roughnessFactor = mix(0.045, 0.2, smoothstep(60.0, 2600.0, oDist));
  roughnessFactor = mix(roughnessFactor, 0.75, foam);
`;
const OCEAN_FRAG_NORMAL = /* glsl */`
  {
    vec3 nG = normalize(vWNrm);
    float det = 1.0 - 0.8 * smoothstep(80.0, 1400.0, oDist);
    float tt = uTime;
    vec3 n1 = nSample(oP / 37.0 + vec2(tt * 0.011, tt * 0.017));
    vec3 n2 = nSample(oP / 14.0 + vec2(-tt * 0.019, tt * 0.010));
    vec3 n4 = nSample(oP / 113.0 + vec2(-tt * 0.004, -tt * 0.007));
    vec2 sl = n1.xz * 0.9 + n2.xz * 0.7 + n4.xz * 0.8;
    if (uDetail > 0.5) {
      vec3 n3 = nSample(oP / 5.1 + vec2(tt * 0.035, -tt * 0.024));
      sl += n3.xz * 0.55 * (1.0 - smoothstep(12.0, 110.0, oDist));
    }
    // 尾流里水面被搅乱：再叠一层更碎、更强的法线
    float churn = clamp(wash * washNear * 0.8 + prop * 0.6, 0.0, 1.0) * (0.4 + 0.6 * brk);
    vec3 n5 = nSample(oP / 3.3 + vec2(tt * 0.05, tt * 0.03));
    sl += n5.xz * 1.1 * churn;
    sl *= 0.16 * det * (1.0 - foam * 0.6);
    vec3 nW = normalize(nG / max(nG.y, 0.2) + vec3(sl.x, 0.0, sl.y));
    normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
  }
`;
const OCEAN_FRAG_EMIS = /* glsl */`
  #include <emissivemap_fragment>
  {
    // 次表面散射：背光看浪峰时透出的青绿
    vec3 vdir = normalize(cameraPosition - vWPos);
    float crest = clamp(vCrest * 0.8 + 0.25, 0.0, 1.2);
    float back = pow(clamp(1.0 - abs(vdir.y), 0.0, 1.0), 2.0);
    totalEmissiveRadiance += uSSS * crest * back * (1.0 - foam) * 0.22;
    // 夜里：月光下的白沫和被搅亮的海水（不然尾迹在夜里几乎看不见）
    totalEmissiveRadiance += uFoamGlow * (vec3(0.62, 0.7, 0.78) * foam + vec3(0.08, 0.11, 0.12) * aerK);
  }
`;

function buildOcean() {
  const normals = new THREE.TextureLoader(manager).load(ASSET + 'water/waternormals.jpg');
  normals.wrapS = normals.wrapT = THREE.RepeatWrapping;
  normals.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  OU.uNormals.value = normals;
  const m = new THREE.MeshStandardMaterial({ color: 0x072233, roughness: 0.05, metalness: 0, envMapIntensity: 1.0 });
  m.userData.u = OU;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, OU);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + OCEAN_VERT_PRE)
      .replace('#include <beginnormal_vertex>', OCEAN_VERT_NORMAL)
      .replace('#include <begin_vertex>', 'vec3 transformed = vec3(position) + gD;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + OCEAN_FRAG_PRE)
      .replace('#include <color_fragment>', OCEAN_FRAG_FOAM)
      .replace('#include <roughnessmap_fragment>', OCEAN_FRAG_ROUGH)
      .replace('#include <normal_fragment_maps>', OCEAN_FRAG_NORMAL)
      .replace('#include <emissivemap_fragment>', OCEAN_FRAG_EMIS);
  };
  m.customProgramCacheKey = () => 'ocean-v4' + (HIGH ? 'h' : 'l');
  ocean = new THREE.Mesh(oceanGeometry(), m);
  ocean.position.y = WATER_Y;
  ocean.receiveShadow = HIGH;
  ocean.castShadow = false;
  ocean.frustumCulled = false;
  ocean.renderOrder = -1;
  scene.add(ocean);
  if (HIGH) buildSpray();
}

// ---------- 船首水花（只在高画质） ----------
let spray = null;
function buildSpray() {
  const N = 160;
  const g = new THREE.BufferGeometry();
  const P = new Float32Array(N * 3), A = new Float32Array(N), S = new Float32Array(N);
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('aAlpha', new THREE.BufferAttribute(A, 1));
  g.setAttribute('aSize', new THREE.BufferAttribute(S, 1));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uBright: { value: 1 }, uScale: { value: 300 } },
    vertexShader: `attribute float aAlpha, aSize; varying float vA; uniform float uScale;
      void main(){ vA = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = aSize * uScale / -mv.z; }`,
    fragmentShader: `uniform float uBright; varying float vA;
      void main(){ vec2 c = gl_PointCoord - 0.5; float d = length(c); if (d > 0.5) discard;
        float a = smoothstep(0.5, 0.1, d) * vA; gl_FragColor = vec4(vec3(0.93, 0.96, 0.98) * uBright, a * 0.75); }`,
  });
  spray = new THREE.Points(g, m);
  spray.frustumCulled = false;
  spray.renderOrder = 3;
  scene.add(spray);
  const parts = [];
  for (let i = 0; i < N; i++) parts.push({ life: -Math.random() * 1.4, max: 1, p: new V3(), v: new V3(), s: 1 });
  spray.userData.parts = parts;
}
function updateSpray(dt) {
  if (!spray) return;
  const parts = spray.userData.parts; const P = spray.geometry.attributes.position.array;
  const A = spray.geometry.attributes.aAlpha.array, S = spray.geometry.attributes.aSize.array;
  for (let i = 0; i < parts.length; i++) {
    const q = parts[i];
    q.life += dt;
    if (q.life >= q.max) {
      // 从船首两侧水线出生：沿船体向外、向上、向后
      const sx = Math.random() < 0.5 ? -1 : 1;
      const z = bowTipZ - 1.0 - Math.random() * 9;
      const w = hullFn(z);
      q.p.set(sx * (w + 0.2), WATER_Y + 0.1, z);
      q.v.set(sx * rand(1.2, 3.6), rand(1.4, 4.2), -SHIP_SPEED * rand(0.55, 0.9));
      q.max = rand(0.8, 1.5); q.life = 0; q.s = rand(0.8, 2.2);
    }
    if (q.life < 0) { A[i] = 0; continue; }
    q.v.y -= 9.8 * dt; q.p.addScaledVector(q.v, dt);
    if (q.p.y < WATER_Y) { q.p.y = WATER_Y; q.v.y = 0; }
    const k = q.life / q.max;
    P[i * 3] = q.p.x; P[i * 3 + 1] = q.p.y; P[i * 3 + 2] = q.p.z;
    A[i] = Math.sin(Math.min(1, k) * Math.PI) * 0.9; S[i] = q.s * (0.6 + k * 1.6);
  }
  spray.geometry.attributes.position.needsUpdate = true;
  spray.geometry.attributes.aAlpha.needsUpdate = true;
  spray.geometry.attributes.aSize.needsUpdate = true;
  spray.material.uniforms.uScale.value = renderer.domElement.height * 0.9;
}

// ---------- 远处的岛：噪声地形 + 顶点色（沙滩 / 植被 / 岩石），随雾变淡 ----------
const islands = [];
function hash2(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm2(x, y) { let s = 0, a = 0.5; for (let i = 0; i < 5; i++) { s += a * vnoise(x, y); x = x * 2.03 + 3.1; y = y * 2.03 + 1.7; a *= 0.5; } return s; }
function islandGeo(R, H, seed) {
  // 低矮、平缓的远山：长条形岛（z 方向拉长），几道起伏的山脊线，海岸是一圈缓坡，不要尖峰
  const n = HIGH ? 64 : 36;
  const g = new THREE.PlaneGeometry(R * 2.4, R * 2.4, n, n); g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  const humps = [[rand(-0.25, 0.25) * R, rand(-0.3, 0.3) * R, 1, rand(0.38, 0.5) * R]];
  for (let i = 0; i < 3; i++) humps.push([rand(-0.6, 0.6) * R, rand(-0.6, 0.6) * R, rand(0.35, 0.7), rand(0.22, 0.38) * R]);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const coast = R * (0.82 + 0.36 * (fbm2(x / R * 1.4 + seed, z / R * 1.4 - seed) - 0.5));
    const d = Math.hypot(x, z) / coast;
    let h = 0;
    for (const [px, pz, ph, ps] of humps) h = Math.max(h, ph * Math.exp(-((x - px) ** 2 + (z - pz) ** 2) / (2 * ps * ps)));
    h = H * h * (0.75 + 0.5 * fbm2(x / R * 3 + seed, z / R * 3));
    const shore = 1 - Math.min(1, Math.max(0, (d - 0.62) / 0.4));
    h = h * shore * shore * (3 - 2 * shore) + 2 * shore - 10 * (1 - shore);
    if (d > 1.1) h = -16;
    p.setY(i, h);
  }
  g.computeVertexNormals();
  // 远处的岛被大气“冲淡”：暗绿 → 青灰，岸边一线浅色岩石
  const nr = g.attributes.normal; const col = new Float32Array(p.count * 3);
  const rockC = new THREE.Color(0x6d6c64), green = new THREE.Color(0x2f4a33), dark = new THREE.Color(0x22362a), haze = new THREE.Color(0x5d7480);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), h = p.getY(i), slope = 1 - nr.getY(i);
    const v = fbm2(x * 0.02 + seed, z * 0.02);
    if (h < 2.5) c.copy(rockC);
    else c.copy(green).lerp(dark, v).lerp(rockC, Math.min(0.6, Math.max(0, slope - 0.3) * 2));
    c.lerp(haze, 0.35);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
const islandX = () => rand(2300, 3700);
function buildIslands() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  // [舷侧, 横向距离, 半径, 高度]：高宽比约 1:8，像远处低矮的海岛，而不是一座座小尖山
  const specs = [[-1, 2600, 520, 62], [1, 3200, 640, 84], [-1, 3600, 560, 55], [1, 2400, 300, 34]];
  specs.forEach(([side, dist, R, H], i) => {
    const mesh = new THREE.Mesh(islandGeo(R, H, i * 7.3), m);
    mesh.position.set(side * dist, WATER_Y, rand(-2400, 2400));
    mesh.rotation.y = rand(-0.3, 0.3);
    mesh.scale.set(1, 1, rand(1.5, 2.1));
    mesh.receiveShadow = false; mesh.castShadow = false;
    mesh.matrixAutoUpdate = true;
    scene.add(mesh); islands.push(mesh);
  });
}

// ---------- 日夜 ----------
let nightLevel = 0;
const NIGHT_ENV = 0.25;   // 夜里环境光（月光天空）压到 25%
const NIGHT_SKY = 0.15;   // 夜空背景亮度
const NIGHT_TINT = [0.72, 0.88, 1.25];   // 月光夜：整体偏蓝（天空、环境光、雾一起）
export function applyNight(n) {
  world.night = n;
  const sky = n ? (skies.night || skies.day) : skies.day;
  if (sky) {
    scene.background = sky.bg; scene.environment = sky.env;
    // 夜空：HDR 原始亮度的 15%（深蓝夜空 + 星星），白天原样
    const bgEff = n && sky === skies.night ? NIGHT_SKY : 1;
    scene.backgroundIntensity = bgEff / (sky.scale || 1);
    // 雾色 = HDRI 地平线颜色 × 背景亮度，海天交界才不会有一条线
    const h = sky.horizon;
    scene.fog.color.setRGB(h.r * bgEff, h.g * bgEff, h.b * bgEff);
  }
  if (n) {
    const md = skies.night && skies.night.sun.lum > 3 ? skies.night.sun.dir.clone() : MOON_DEFAULT.clone();
    if (md.y < 0.3) { md.y = 0.3; md.normalize(); }
    sunDir.copy(md);
  } else {
    const sd = skies.day ? skies.day.sun.dir.clone() : SUN_DEFAULT.clone();
    if (sd.y < 0.2) { sd.y = 0.2; sd.normalize(); }
    sunDir.copy(sd);
  }
  sun.position.copy(sunDir).multiplyScalar(260).add(new V3(0, 0, 6)); sun.target.position.set(0, 0, 6);
  sun.intensity = n ? 0.38 : 3.0; sun.color.set(n ? 0x8ea8e6 : 0xfff1dc);
  hemi.intensity = n ? 0.035 : 0.22;
  hemi.color.set(n ? 0x7f95c8 : 0xdff2ff); hemi.groundColor.set(n ? 0x10141c : 0x4c5560);
  renderer.toneMappingExposure = n ? 1.0 : 0.8;
  if (ocean) {
    ocean.material.color.set(n ? 0x02080f : 0x072233);
    OU.uSSS.value.set(n ? 0x01060a : 0x0d5e66);
    OU.uFoam.value = 1;
    OU.uFoamGlow.value = n ? 0.08 : 0;
    ocean.material.envMapIntensity = n ? 1.7 : 1.0;
  }
  if (spray) spray.material.uniforms.uBright.value = n ? 0.22 : 1;
  nightLevel = n ? 1 : 0;
  world.nightListeners.forEach((f) => f(n));
}
export function setNight(n) { applyNight(n); }

export async function initEnv() {
  scene.fog = new THREE.FogExp2(0xcbe7f6, 0.00034);
  buildOcean();
  buildIslands();
  const [day, night] = await Promise.all([loadHDR('day.hdr'), loadHDR('night.hdr', NIGHT_ENV, NIGHT_TINT)]);
  skies.day = day; skies.night = night;
  if (!day) {
    scene.background = new THREE.Color(0x8cc6ee);
    console.warn('day.hdr 加载失败，使用纯色天空');
  }
  applyNight(world.night);
}

let envTime = 0;
onUpdate((dt) => {
  envTime += dt;
  OU.uTime.value = envTime;
  OU.uTravel.value = (OU.uTravel.value + dt * SHIP_SPEED) % 20000;
  updateSpray(dt);
  for (const g of islands) { g.position.z -= SHIP_SPEED * dt; if (g.position.z < -3200) { g.position.z = 3200; g.position.x = Math.sign(g.position.x) * islandX(); } }
});
export { nightLevel };

// ================= 海风号邮轮 =================
import * as THREE from 'three';

const V3 = THREE.Vector3;
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const damp = (k, dt) => 1 - Math.exp(-k * dt);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// ---------- 渲染器 ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.prepend(renderer.domElement);
const canvasEl = renderer.domElement;

const scene = new THREE.Scene();
const FOG_NEAR = 180, FOG_FAR = 1300;
scene.fog = new THREE.Fog(0xcbe7f6, FOG_NEAR, FOG_FAR);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.05, 4000);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------- 注册表 ----------
const walkables = [];
const colliders = [];
const camBlockers = [];
const interactables = [];
const updaters = [];

const WATER_Y = -3.8;
const POOL = { x1: -7, x2: 7, z1: -24, z2: -2, bottom: 3.4, water: 4.75 };
const inPoolRect = (p) => p.x > POOL.x1 && p.x < POOL.x2 && p.z > POOL.z1 && p.z < POOL.z2;

function mat(color, o = {}) { return new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0, ...o }); }

function addBox(w, h, d, material, x, y, z, o = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y + h / 2, z);
  m.castShadow = o.cast !== false; m.receiveShadow = true;
  (o.parent || scene).add(m);
  if (o.walk) walkables.push(m);
  if (o.solid) colliders.push(new THREE.Box3(new V3(x - w / 2, y, z - d / 2), new V3(x + w / 2, y + h, z + d / 2)));
  if (o.cam) camBlockers.push(m);
  return m;
}
function addCollider(x1, x2, y1, y2, z1, z2) {
  colliders.push(new THREE.Box3(new V3(Math.min(x1, x2), y1, Math.min(z1, z2)), new V3(Math.max(x1, x2), y2, Math.max(z1, z2))));
}
function addMesh(geo, material, x, y, z, o = {}) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = o.cast !== false; m.receiveShadow = o.receive !== false;
  (o.parent || scene).add(m);
  return m;
}

// ---------- 贴图 ----------
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
function rep(tex, rx, ry) { const t = tex.clone(); t.repeat.set(rx, ry); t.needsUpdate = true; return t; }
const FONT = '"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif';
function textTex(text, o = {}) {
  const w = o.w || 512, h = o.h || 128;
  return canvasTex(w, h, (g) => {
    if (o.bg) { g.fillStyle = o.bg; g.fillRect(0, 0, w, h); }
    g.font = `${o.weight || 'bold'} ${o.size || 64}px ${FONT}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (o.glow) { g.shadowColor = o.glow; g.shadowBlur = o.blur || 24; }
    g.fillStyle = o.color || '#fff';
    const lines = String(text).split('\n');
    lines.forEach((ln, i) => g.fillText(ln, w / 2, h / 2 + (i - (lines.length - 1) / 2) * (o.size || 64) * 1.2));
    if (o.glow) g.fillText(lines[0], w / 2, h / 2 - (lines.length - 1) / 2 * (o.size || 64) * 1.2);
  });
}

const teakTex = canvasTex(256, 256, (g, w, h) => {
  const n = 16, pw = w / n;
  for (let i = 0; i < n; i++) {
    let y = -Math.random() * 120;
    while (y < h) {
      const len = 90 + Math.random() * 110;
      g.fillStyle = `hsl(${26 + Math.random() * 6},${40 + Math.random() * 10}%,${46 + Math.random() * 10}%)`;
      g.fillRect(i * pw, y, pw, len);
      g.fillStyle = 'rgba(40,22,10,.55)'; g.fillRect(i * pw, y, pw, 1.5);
      y += len;
    }
    g.fillStyle = 'rgba(35,20,10,.65)'; g.fillRect(i * pw, 0, 1.5, h);
  }
  g.globalAlpha = 0.07; g.strokeStyle = '#3a2210';
  for (let k = 0; k < 120; k++) { const x = Math.random() * w; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + rand(-3, 3), h); g.stroke(); }
  g.globalAlpha = 1;
});
const tileTex = canvasTex(128, 128, (g, w, h) => {
  g.fillStyle = '#58c3e4'; g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 2;
  for (let i = 0; i <= 8; i++) {
    g.beginPath(); g.moveTo(i * 16, 0); g.lineTo(i * 16, h); g.stroke();
    g.beginPath(); g.moveTo(0, i * 16); g.lineTo(w, i * 16); g.stroke();
  }
});
function carpetTex(base, line, kind) {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    g.strokeStyle = line; g.fillStyle = line; g.lineWidth = 3;
    if (kind === 'diamond') {
      for (let i = -4; i < 8; i++) {
        g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64 + 256, 256); g.stroke();
        g.beginPath(); g.moveTo(i * 64 + 256, 0); g.lineTo(i * 64, 256); g.stroke();
      }
    } else if (kind === 'grid') {
      g.globalAlpha = 0.6;
      for (let i = 0; i <= 4; i++) { g.fillRect(i * 64 - 1, 0, 2, h); g.fillRect(0, i * 64 - 1, w, 2); }
    } else if (kind === 'dots') {
      for (let y = 16; y < h; y += 32) for (let x = 16 + ((y / 32) % 2) * 16; x < w; x += 32) { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); }
    } else if (kind === 'stripe') {
      g.globalAlpha = 0.5; for (let i = 0; i < 8; i++) g.fillRect(i * 32, 0, 8, h);
    }
  });
}
const shirtTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#1aa0a6'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 16; i++) {
    const x = rand(0, w), y = rand(0, h), r = rand(14, 24);
    g.fillStyle = '#0d6b58';
    g.beginPath(); g.ellipse(x + r * 0.9, y + r * 0.5, r * 0.7, r * 0.25, 0.6, 0, 7); g.fill();
    g.fillStyle = i % 3 ? '#ff7d8e' : '#ffe08a';
    for (let k = 0; k < 5; k++) {
      const a = k / 5 * Math.PI * 2;
      g.beginPath(); g.ellipse(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, r * 0.5, r * 0.3, a, 0, 7); g.fill();
    }
    g.fillStyle = '#fff6c8'; g.beginPath(); g.arc(x, y, r * 0.18, 0, 7); g.fill();
  }
});

// ---------- 材质 ----------
const M = {
  hullWhite: mat(0xf6f4ef, { roughness: 0.45 }),
  hullRed: mat(0xc2353b, { roughness: 0.5 }),
  hullNavy: mat(0x16264a, { roughness: 0.55 }),
  wall: mat(0xf3f0ea, { roughness: 0.6 }),
  wallInt: mat(0xe9e1d3),
  ceiling: mat(0xf1efe9),
  step: mat(0xc39467),
  rail: mat(0xe6e6e6, { metalness: 0.5, roughness: 0.3 }),
  glass: new THREE.MeshStandardMaterial({ color: 0xa8dcf0, transparent: true, opacity: 0.28, roughness: 0.05, metalness: 0.2, depthWrite: false, side: THREE.DoubleSide }),
  window: mat(0x3b6f96, { roughness: 0.15, metalness: 0.4, emissive: 0x0c2236 }),
  dark: mat(0x22252b),
  black: mat(0x111111),
  wood: mat(0x7a4a2a, { roughness: 0.55 }),
  woodLight: mat(0xb58358),
  marble: mat(0xf0ece6, { roughness: 0.25 }),
  white: mat(0xffffff),
  orange: mat(0xff8a2a),
  red: mat(0xd8343c),
  blue: mat(0x2f6fdc),
  green: mat(0x3e9a4f),
  plant: mat(0x3f8f4a),
  pot: mat(0xd9c9b0),
  cushion: mat(0xfafafa),
  tile: new THREE.MeshStandardMaterial({ map: rep(tileTex, 6, 6), roughness: 0.3 }),
  bulb: new THREE.MeshStandardMaterial({ color: 0xfff2c8, emissive: 0xffd27a, emissiveIntensity: 0.4 }),
};
function teakMat(w, d) { return new THREE.MeshStandardMaterial({ map: rep(teakTex, w / 4, d / 4), roughness: 0.75 }); }
function texMat(tex, w, d, o = {}) { return new THREE.MeshStandardMaterial({ map: rep(tex, w / 4, d / 4), roughness: 0.85, ...o }); }

// ---------- 天空 ----------
const skyU = {
  uTop: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() },
  uSunDir: { value: new V3() }, uSunColor: { value: new THREE.Color() }, uSunSharp: { value: 900 },
};
const sky = new THREE.Mesh(new THREE.SphereGeometry(1800, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, uniforms: skyU,
  vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `uniform vec3 uTop,uHorizon,uSunDir,uSunColor; uniform float uSunSharp; varying vec3 vDir;
    void main(){
      vec3 d = normalize(vDir); float h = max(d.y,0.);
      vec3 c = mix(uHorizon, uTop, pow(h,0.45));
      if(d.y<0.) c = uHorizon;
      float s = max(dot(d, normalize(uSunDir)),0.);
      c += uSunColor*(smoothstep(1.0-1.6/uSunSharp, 1.0-0.9/uSunSharp, s)*3.0 + pow(s,10.)*0.35);
      gl_FragColor = vec4(c,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
}));
sky.renderOrder = -1;
scene.add(sky);

const stars = (() => {
  const n = 1400, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = Math.random(), v = Math.random() * 0.9 + 0.05;
    const th = u * Math.PI * 2, ph = Math.acos(v);
    pos[i * 3] = Math.sin(ph) * Math.cos(th) * 1600; pos[i * 3 + 1] = Math.cos(ph) * 1600; pos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * 1600;
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 2, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85 }));
  p.visible = false; scene.add(p); return p;
})();

// ---------- 灯光 ----------
const hemi = new THREE.HemisphereLight(0xdff2ff, 0x5b6670, 1.25);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0d8, 2.8);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -85, right: 85, top: 85, bottom: -85, near: 10, far: 450 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
const SUN_DAY = new V3(-0.45, 0.78, 0.43).normalize();
const MOON = new V3(0.5, 0.55, -0.66).normalize();

// ---------- 海面 ----------
const oceanU = {
  uTime: { value: 0 },
  uDeep: { value: new THREE.Color(0x0a4a73) }, uSky: { value: new THREE.Color(0x8cc6e8) },
  uSunDir: { value: SUN_DAY.clone() }, uSunColor: { value: new THREE.Color(0xfff1d0) },
  uFogColor: { value: new THREE.Color(0xcbe7f6) }, uFogNear: { value: FOG_NEAR }, uFogFar: { value: FOG_FAR },
  uFoam: { value: 1 },
};
const ocean = (() => {
  const g = new THREE.PlaneGeometry(4000, 4000, 400, 400); g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: oceanU,
    vertexShader: `uniform float uTime; varying vec3 vWorld; varying vec3 vN;
      void main(){
        vec3 p = position; vec2 q = p.xz + vec2(0.0, uTime*6.0);
        float h = 0.0; vec2 grad = vec2(0.0);
        #define W(dx,dz,f,a,s) { vec2 d = normalize(vec2(dx,dz)); float ph = dot(d,q)*f + uTime*s; h += a*sin(ph); grad += a*f*cos(ph)*d; }
        W(1.0,0.3,0.06,0.42,0.9)
        W(-0.4,1.0,0.11,0.24,1.3)
        W(0.7,-0.8,0.23,0.11,2.1)
        W(-0.9,-0.2,0.41,0.05,2.9)
        p.y += h;
        vN = normalize(vec3(-grad.x, 1.0, -grad.y));
        vec4 wp = modelMatrix*vec4(p,1.0); vWorld = wp.xyz;
        gl_Position = projectionMatrix*viewMatrix*wp;
      }`,
    fragmentShader: `uniform vec3 uDeep,uSky,uSunDir,uSunColor,uFogColor; uniform float uFogNear,uFogFar,uTime,uFoam;
      varying vec3 vWorld; varying vec3 vN;
      float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
      void main(){
        vec2 q = vWorld.xz + vec2(0., uTime*6.);
        vec3 n = normalize(vN + vec3(noise(q*0.5+uTime*0.3)-0.5, 0., noise(q*0.5+7.3-uTime*0.25)-0.5)*0.3);
        vec3 v = normalize(cameraPosition - vWorld);
        float fres = pow(1.0 - max(dot(n,v),0.0), 3.0);
        vec3 col = mix(uDeep, uSky, clamp(fres*0.9+0.06,0.,1.));
        vec3 hv = normalize(v + normalize(uSunDir));
        col += uSunColor*pow(max(dot(n,hv),0.),220.)*2.0;
        float fn = noise(q*0.35)*0.6 + noise(q*1.3)*0.4;
        float ax = abs(vWorld.x);
        float hw = vWorld.z < 40.0 ? 14.0 : 14.0*pow(clamp((72.0-vWorld.z)/32.0,0.,1.),0.6);
        float foam = 0.0;
        if (vWorld.z > -60.0 && vWorld.z < 74.0) foam = smoothstep(3.0, 0.0, abs(ax-hw)) * smoothstep(0.3,0.65,fn);
        foam = max(foam, smoothstep(10.0,0.0,length(vWorld.xz-vec2(0.,71.)))*smoothstep(0.25,0.6,fn));
        float dz = -60.0 - vWorld.z;
        if (dz > 0.0) {
          float spread = 11.0 + dz*0.17;
          float w = smoothstep(spread, spread*0.25, ax) * exp(-dz*0.006);
          foam = max(foam, w*smoothstep(0.3,0.72,fn));
        }
        col = mix(col, vec3(0.93,0.96,0.98)*max(uFoam,0.25), foam*0.85);
        float dist = length(cameraPosition - vWorld);
        col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, dist));
        gl_FragColor = vec4(col,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  m.position.y = WATER_Y;
  scene.add(m);
  return m;
})();

// ---------- 远处的岛和云 ----------
const islands = [];
for (let i = 0; i < 5; i++) {
  const g = new THREE.Group();
  const r = rand(40, 90);
  addMesh(new THREE.CylinderGeometry(r * 1.05, r * 1.15, 4, 24), mat(0xe8d5a6), 0, 0, 0, { parent: g, cast: false });
  addMesh(new THREE.ConeGeometry(r, r * rand(0.5, 0.9), 24), mat(0x3f7f4a), 0, r * 0.3, 0, { parent: g, cast: false });
  g.position.set((i % 2 ? 1 : -1) * rand(500, 900), WATER_Y, rand(-1500, 1500));
  scene.add(g); islands.push(g);
}
const cloudMat = mat(0xffffff, { roughness: 1 });
const clouds = [];
for (let i = 0; i < 14; i++) {
  const g = new THREE.Group();
  for (let k = 0; k < 6; k++) addMesh(new THREE.SphereGeometry(rand(18, 34), 12, 8), cloudMat, rand(-40, 40), rand(-6, 8), rand(-18, 18), { parent: g, cast: false, receive: false });
  g.scale.y = 0.55;
  const a = rand(0, Math.PI * 2), d = rand(650, 1150);
  g.position.set(Math.cos(a) * d, rand(150, 280), Math.sin(a) * d);
  scene.add(g); clouds.push(g);
}
updaters.push((dt) => {
  for (const g of islands) { g.position.z -= 6 * dt; if (g.position.z < -1600) g.position.z = 1600; }
  for (const g of clouds) { g.position.z -= 1.5 * dt; if (g.position.z < -1300) g.position.z = 1300; }
});

// ======================================================
//                        船 体
// ======================================================
function hullShape(s) {
  const sh = new THREE.Shape();
  sh.moveTo(-14, s * -60); sh.lineTo(14, s * -60); sh.lineTo(14, s * 40);
  sh.quadraticCurveTo(13, s * 62, 0, s * 72);
  sh.quadraticCurveTo(-13, s * 62, -14, s * 40);
  sh.lineTo(-14, s * -60);
  return sh;
}
function hullHalfWidth(z) {
  if (z <= 40) return 14;
  // 二次曲线 (14,40)-(13,62)-(0,72) 的近似
  let best = 0;
  for (let i = 0; i <= 40; i++) {
    const t = i / 40, a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t;
    const x = a * 14 + b * 13, zz = a * 40 + b * 62 + c * 72;
    if (zz <= z) best = x;
  }
  return best;
}

function wallZ(z, x1, x2, y, h, t, material, gaps = [], o = {}) {
  let cur = x1;
  const segs = [];
  for (const [a, b] of gaps.slice().sort((p, q) => p[0] - q[0])) {
    if (a > cur) segs.push([cur, a]);
    const lh = h - 2.7;
    if (lh > 0.05) addBox(b - a, lh, t, material, (a + b) / 2, y + 2.7, z, { cam: true });
    cur = b;
  }
  if (x2 > cur) segs.push([cur, x2]);
  for (const [a, b] of segs) addBox(b - a, h, t, material, (a + b) / 2, y, z, { solid: true, cam: true, cast: o.cast });
}
function wallX(x, z1, z2, y, h, t, material, gaps = [], o = {}) {
  let cur = z1;
  const segs = [];
  for (const [a, b] of gaps.slice().sort((p, q) => p[0] - q[0])) {
    if (a > cur) segs.push([cur, a]);
    const lh = h - 2.7;
    if (lh > 0.05) addBox(t, lh, b - a, material, x, y + 2.7, (a + b) / 2, { cam: true });
    cur = b;
  }
  if (z2 > cur) segs.push([cur, z2]);
  for (const [a, b] of segs) addBox(t, h, b - a, material, x, y, (a + b) / 2, { solid: true, cam: true, cast: o.cast });
}
function windowsX(x, z1, z2, y, skip = []) {
  for (let z = z1; z <= z2; z += 3.6) {
    if (skip.some(([a, b]) => z > a - 1.4 && z < b + 1.4)) continue;
    addBox(0.48, 1.25, 2.3, M.window, x, y + 1.35, z, { cast: false });
  }
}

// 栏杆
const postGeo = new THREE.CylinderGeometry(0.035, 0.035, 1.1, 6);
function railSeg(ax, az, bx, bz, y, o = {}) {
  const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
  if (len < 0.05) return;
  const ang = Math.atan2(dx, dz), cx = (ax + bx) / 2, cz = (az + bz) / 2;
  const g = addMesh(new THREE.BoxGeometry(0.04, 0.95, len), M.glass, cx, y + 0.52, cz, { cast: false, receive: false }); g.rotation.y = ang;
  const r = addMesh(new THREE.BoxGeometry(0.09, 0.07, len), M.rail, cx, y + 1.08, cz, { cast: false }); r.rotation.y = ang;
  const n = Math.max(1, Math.round(len / 2.4));
  for (let i = 0; i <= n; i++) addMesh(postGeo, M.rail, ax + dx * i / n, y + 0.55, az + dz * i / n, { cast: false });
  if (o.collide !== false) addCollider(Math.min(ax, bx) - 0.12, Math.max(ax, bx) + 0.12, y, y + 2.6, Math.min(az, bz) - 0.12, Math.max(az, bz) + 0.12);
}
function railLine(pts, y, o) { for (let i = 0; i < pts.length - 1; i++) railSeg(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], y, o); }

function stairs(xc, w, z0, z1, y0, y1, n) {
  const dz = (z1 - z0) / n, dh = (y1 - y0) / n;
  for (let i = 0; i < n; i++) {
    const top = y0 + dh * (i + 1);
    addBox(w, top - y0, dz, M.step, xc, y0, z0 + dz * (i + 0.5), { walk: true, solid: true });
  }
  const len = Math.hypot(z1 - z0, y1 - y0), ang = Math.atan2(y1 - y0, z1 - z0);
  for (const sx of [-1, 1]) {
    const r = addMesh(new THREE.BoxGeometry(0.08, 0.08, len), M.rail, xc + sx * (w / 2 - 0.05), (y0 + y1) / 2 + 1.0, (z0 + z1) / 2, { cast: false });
    r.rotation.x = -ang;
  }
}

function deckSlab(x1, x2, z1, z2, yTop) {
  const w = x2 - x1, d = z2 - z1;
  const mats = [M.wall, M.wall, teakMat(w, d), M.ceiling, M.wall, M.wall];
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.4, d), mats);
  m.position.set((x1 + x2) / 2, yTop - 0.2, (z1 + z2) / 2);
  m.castShadow = true; m.receiveShadow = true; scene.add(m);
  walkables.push(m); camBlockers.push(m);
  colliders.push(new THREE.Box3(new V3(x1, yTop - 0.4, z1), new V3(x2, yTop, z2)));
  return m;
}
function floorPlane(x1, x2, z1, z2, y, material) {
  const g = new THREE.PlaneGeometry(x2 - x1, z2 - z1); g.rotateX(-Math.PI / 2);
  const m = addMesh(g, material, (x1 + x2) / 2, y, (z1 + z2) / 2, { cast: false });
  return m;
}
function signPlane(tex, w, h, x, y, z, rotY, emissive = false) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), emissive
    ? new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false })
    : new THREE.MeshStandardMaterial({ map: tex, transparent: true }));
  m.position.set(x, y, z); m.rotation.y = rotY; scene.add(m); return m;
}
const interiorLights = [];
function pLight(color, intensity, dist, x, y, z) {
  const l = new THREE.PointLight(color, intensity, dist, 1.6); l.position.set(x, y, z); scene.add(l); interiorLights.push(l); return l;
}

function buildHull() {
  for (const [d, y0, m] of [[3.2, 0, M.hullWhite], [0.45, -3.2, M.hullRed], [6.4, -3.65, M.hullNavy]]) {
    const g = new THREE.ExtrudeGeometry(hullShape(1), { depth: d, bevelEnabled: false, curveSegments: 24 });
    g.rotateX(Math.PI / 2);
    const mesh = addMesh(g, m, 0, y0, 0);
    if (y0 === 0) camBlockers.push(mesh);
  }
  const fg = new THREE.ShapeGeometry(hullShape(-1), 24); fg.rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshStandardMaterial({ map: rep(teakTex, 0.25, 0.25), roughness: 0.75 });
  const floor = addMesh(fg, floorMat, 0, 0.02, 0, { cast: false });
  walkables.push(floor);

  // 船名
  const nameTex = textTex('海风号  SEABREEZE', { w: 1024, h: 128, size: 76, color: '#16264a' });
  signPlane(nameTex, 16, 2, 14.03, -1.6, 22, Math.PI / 2);
  signPlane(nameTex, 16, 2, -14.03, -1.6, 22, -Math.PI / 2);
  const sternTex = textTex('海风号', { w: 512, h: 128, size: 80, color: '#16264a' });
  signPlane(sternTex, 7, 1.75, 0, -1.6, -60.03, Math.PI);

  // 救生艇
  const boatMat = mat(0xff7a1a, { roughness: 0.5 });
  for (const sx of [-1, 1]) for (const z of [-36, -24, 16, 28]) {
    const b = addMesh(new THREE.CapsuleGeometry(0.95, 5, 4, 12), boatMat, sx * 15.25, 2.4, z);
    b.rotation.x = Math.PI / 2; b.scale.set(1, 1, 0.75);
    addMesh(new THREE.BoxGeometry(1.5, 0.35, 5.2), M.white, sx * 15.25, 3.05, z);
    for (const dz of [-2.3, 2.3]) addBox(0.12, 1.4, 0.12, M.rail, sx * 14.6, 3.1, z + dz, { cast: false });
  }
}

function buildDeck1() {
  // 外墙
  wallX(-13.7, -44, 40, 0, 4.6, 0.4, M.wall);
  wallX(13.7, -44, 40, 0, 4.6, 0.4, M.wall);
  windowsX(-13.7, -42, 38, 0);
  windowsX(13.7, -42, 38, 0);
  wallZ(-44, -13.9, 13.9, 0, 4.6, 0.4, M.wall, [[-2, 2]]);
  wallZ(40, -13.9, 13.9, 0, 4.6, 0.4, M.wall, [[-2, 2]]);

  // 隔墙：酒吧 | 台球房 (z=-28)
  wallZ(-28, -13.5, 13.5, 0, 4.6, 0.25, M.wallInt, [[-2, 2]]);
  // 台球房 | 电竞室 (z=-16) —— 泳池底部在上方，中间段只到 3.3
  addBox(13.5 - 7.2, 4.6, 0.25, M.wallInt, -(7.2 + 13.5) / 2, 0, -16, { solid: true, cam: true });
  addBox(13.5 - 7.2, 4.6, 0.25, M.wallInt, (7.2 + 13.5) / 2, 0, -16, { solid: true, cam: true });
  addBox(5.2, 3.3, 0.25, M.wallInt, -4.6, 0, -16, { solid: true, cam: true });
  addBox(5.2, 3.3, 0.25, M.wallInt, 4.6, 0, -16, { solid: true, cam: true });
  addBox(4, 0.6, 0.25, M.wallInt, 0, 2.7, -16, { cam: true });
  // 电竞室 | 客房 (z=6)
  wallZ(6, -13.5, -2, 0, 4.6, 0.25, M.wallInt);
  wallZ(6, 2, 13.5, 0, 4.6, 0.25, M.wallInt);
  // 客房走廊
  const cabinZ = [[6, 17.33], [17.33, 28.67], [28.67, 40]];
  const doors = cabinZ.map(([a, b]) => { const c = (a + b) / 2; return [c - 0.8, c + 0.8]; });
  wallX(-2, 6, 40, 0, 4.6, 0.25, M.wallInt, doors);
  wallX(2, 6, 40, 0, 4.6, 0.25, M.wallInt, doors);
  for (const z of [17.33, 28.67]) { wallZ(z, -13.5, -2, 0, 4.6, 0.25, M.wallInt); wallZ(z, 2, 13.5, 0, 4.6, 0.25, M.wallInt); }

  // 船尾平台栏杆 & 船头栏杆
  railSeg(-13.9, -59.9, 13.9, -59.9, 0);
  railSeg(-13.9, -60, -13.9, -44, 0);
  railSeg(13.9, -60, 13.9, -44, 0);
  const bow = [];
  for (let i = 0; i <= 14; i++) { const z = 40 + (72 - 40) * (i / 14); bow.push([hullHalfWidth(z) - 0.15, Math.min(z, 71.7)]); }
  railLine(bow, 0);
  railLine(bow.map(([x, z]) => [-x, z]), 0);
  // 船尾旗杆
  addBox(0.12, 5, 0.12, M.rail, 0, 0, -59.3, { cast: false });
  buildFlag();
  // 船头的缆桩
  for (const [x, z] of [[-4, 50], [4, 50], [-3, 60], [3, 60]]) {
    addMesh(new THREE.CylinderGeometry(0.28, 0.32, 0.6, 12), M.dark, x, 0.3, z);
  }
  addMesh(new THREE.CylinderGeometry(0.7, 0.7, 0.18, 20), mat(0xd94c3c), 0, 0.12, 66, { cast: false });
}

let flagGeo;
function buildFlag() {
  const tex = canvasTex(256, 160, (g, w, h) => {
    g.fillStyle = '#1b3a73'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ffffff'; g.lineWidth = 14; g.beginPath();
    for (let x = 0; x <= w; x += 4) g.lineTo(x, h * 0.62 + Math.sin(x / w * Math.PI * 2) * 14);
    g.stroke();
    g.fillStyle = '#ffcc4d'; g.beginPath(); g.arc(w * 0.28, h * 0.32, 22, 0, 7); g.fill();
  });
  flagGeo = new THREE.PlaneGeometry(2.2, 1.35, 16, 6);
  const f = new THREE.Mesh(flagGeo, new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide }));
  f.position.set(0, 4.3, -60.45); f.rotation.y = Math.PI / 2;
  scene.add(f);
  const base = flagGeo.attributes.position.array.slice();
  updaters.push((dt, t) => {
    const a = flagGeo.attributes.position;
    for (let i = 0; i < a.count; i++) {
      const x = base[i * 3] + 1.1;
      a.setZ(i, Math.sin(x * 2.6 - t * 7) * 0.12 * x);
    }
    a.needsUpdate = true;
  });
  f.position.z = -60.4; f.position.x = 0;
}

function buildDeck2() {
  deckSlab(-14, 14, -44, -24, 5);
  deckSlab(-14, -7, -24, -2, 5);
  deckSlab(7, 14, -24, -2, 5);
  deckSlab(-14, 14, -2, 40, 5);
  // 泳池
  addBox(14, 0.1, 22, M.tile, 0, 3.3, -13, { walk: true, cam: true, cast: false });
  addBox(0.2, 1.2, 22.4, M.tile, -7.1, 3.4, -13, { solid: true, cast: false });
  addBox(0.2, 1.2, 22.4, M.tile, 7.1, 3.4, -13, { solid: true, cast: false });
  addBox(14, 1.2, 0.2, M.tile, 0, 3.4, -24.1, { solid: true, cast: false });
  addBox(14, 1.2, 0.2, M.tile, 0, 3.4, -1.9, { solid: true, cast: false });
  // 池边白色压边
  for (const [w, d, x, z] of [[14.8, 0.4, 0, -24.2], [14.8, 0.4, 0, -1.8], [0.4, 22.8, -7.2, -13], [0.4, 22.8, 7.2, -13]])
    addBox(w, 0.06, d, M.marble, x, 5, z, { cast: false });
  buildPoolWater();

  // 栏杆（滑梯穿过的地方栏杆不画，但碰撞保留）
  railSeg(-13.9, -44, -13.9, -14, 5); railSeg(-13.9, -7, -13.9, 10, 5);
  addCollider(-14.05, -13.75, 5, 7.6, -14, -7);
  railSeg(13.9, -44, 13.9, 10, 5);
  railSeg(-13.9, -43.9, -12.2, -43.9, 5);
  railSeg(-8.8, -43.9, 13.9, -43.9, 5);
  // 楼梯
  stairs(-10.5, 3, -58, -44, 0, 5, 15);
  stairs(11.5, 3, -2, 10, 5, 10, 15);

  // 餐厅
  wallX(-13.7, 10, 40, 5, 4.6, 0.4, M.wall);
  wallX(13.7, 10, 40, 5, 4.6, 0.4, M.wall);
  windowsX(-13.7, 13, 38, 5);
  windowsX(13.7, 13, 38, 5);
  wallZ(40, -13.9, 13.9, 5, 4.6, 0.4, M.wall);
  for (const [a, b] of [[-13.5, -2], [2, 13.5]]) {
    addBox(b - a, 4.6, 0.12, M.glass, (a + b) / 2, 5, 10, { solid: true, cast: false });
    for (let x = a; x <= b + 0.01; x += (b - a) / 4) addBox(0.12, 4.6, 0.16, M.wall, x, 5, 10, { cast: false });
  }
  addBox(4, 1.9, 0.3, M.wall, 0, 7.7, 10, { cam: true });
  const restSign = textTex('海风自助餐厅', { w: 512, h: 96, size: 54, color: '#7a4a2a' });
  signPlane(restSign, 4.2, 0.8, 0, 9.1, 9.83, Math.PI);

  // 躺椅 + 遮阳伞
  const loungerMat = mat(0xffffff, { roughness: 0.5 });
  const padMat = mat(0x2f8fd6);
  for (const sx of [-1, 1]) for (const z of [-22, -17, -12, -7]) {
    addBox(0.75, 0.32, 2.0, loungerMat, sx * 10.6, 5, z, { solid: true });
    addBox(0.7, 0.07, 1.3, padMat, sx * 10.6, 5.32, z + 0.3, { cast: false });
    const back = addBox(0.7, 0.07, 0.8, padMat, sx * 10.6, 5.5, z - 0.75);
    back.rotation.x = 0.7;
  }
  const umbMat = [mat(0xff6b5a), mat(0xffd166), mat(0x4cc9f0)];
  for (const [x, z, i] of [[-11.8, -19.5, 0], [11.8, -19.5, 1], [-11.8, -9.5, 2], [11.8, -9.5, 0]]) {
    addBox(0.08, 2.6, 0.08, M.rail, x, 5, z, { cast: false });
    const c = addMesh(new THREE.ConeGeometry(1.7, 0.7, 10), umbMat[i], x, 7.9, z); c.castShadow = true;
  }
  // 灯串
  const bulbGeo = new THREE.SphereGeometry(0.08, 8, 6);
  const bulbs = new THREE.InstancedMesh(bulbGeo, M.bulb, 160);
  let bi = 0; const mtx = new THREE.Matrix4();
  for (const sx of [-1, 1]) {
    for (const z of [-27, 1]) addBox(0.12, 3.6, 0.12, M.rail, sx * 9.2, 5, z, { cast: false });
    for (let i = 0; i < 70; i++) {
      const t = i / 69, z = lerp(-27, 1, t);
      const y = 8.55 - Math.sin(t * Math.PI * 4) ** 2 * 0.45;
      mtx.setPosition(sx * 9.2, y, z); bulbs.setMatrixAt(bi++, mtx);
    }
  }
  bulbs.count = bi; scene.add(bulbs);
  // 花盆
  for (const [x, z] of [[-12.8, -42.5], [12.8, -42.5], [-12.8, 8.5], [12.8, 8.5], [-12.8, -27], [12.8, -27]]) {
    addMesh(new THREE.CylinderGeometry(0.55, 0.45, 0.8, 12), M.pot, x, 5.4, z);
    addMesh(new THREE.SphereGeometry(0.8, 10, 8), M.plant, x, 6.3, z);
    addCollider(x - 0.6, x + 0.6, 5, 7, z - 0.6, z + 0.6);
  }
  // 冰淇淋小车
  addBox(2.2, 1.0, 1.0, mat(0xffb5c5), -3.5, 5, 6.5, { solid: true });
  addBox(2.4, 0.08, 1.2, M.white, -3.5, 6.9, 6.5);
  for (const dx of [-1.1, 1.1]) addBox(0.06, 0.9, 0.06, M.rail, -3.5 + dx, 6.0, 6.5, { cast: false });
  for (let i = 0; i < 4; i++) addMesh(new THREE.SphereGeometry(0.12, 10, 8), [mat(0xfff1c1), mat(0xff9fb5), mat(0x9b6a43), mat(0xb6f0c8)][i], -4.2 + i * 0.45, 6.08, 6.5, { cast: false });
}

const poolU = { uTime: { value: 0 }, uNight: { value: 0 } };
function buildPoolWater() {
  const g = new THREE.PlaneGeometry(14, 22); g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: poolU,
    vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform float uTime, uNight; varying vec3 vW;
      void main(){
        vec2 p = vW.xz*0.9; float c = 0.;
        c += sin(p.x*1.7 + uTime*1.3 + sin(p.y*1.3 + uTime));
        c += sin(p.y*2.1 - uTime*1.1 + sin(p.x*1.1 - uTime*0.7));
        c = pow(abs(sin(c*1.3)), 6.);
        vec3 base = mix(vec3(0.18,0.68,0.88), vec3(0.05,0.4,0.85), uNight);
        vec3 col = base + c*mix(0.35, 0.5, uNight);
        gl_FragColor = vec4(col, 0.72);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  m.position.set(0, POOL.water, -13);
  scene.add(m);
}

const slideTowerC = new V3(-8, 10, 17);
let slideCurve, slideLen;
function buildDeck3() {
  deckSlab(-14, 14, 10, 40, 10);
  railSeg(-13.9, 10, -13.9, 12, 10); railSeg(-13.9, 17.5, -13.9, 40, 10);
  addCollider(-14.05, -13.75, 10, 12.6, 12, 17.5);
  railSeg(13.9, 10, 13.9, 40, 10);
  railSeg(-13.9, 39.9, 13.9, 39.9, 10);
  railSeg(-13.9, 10.1, 9.8, 10.1, 10);

  // 篮球场
  const courtTex = canvasTex(448, 768, (g, w, h) => {
    const s = 32;
    g.fillStyle = '#d97a3f'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#2b6cb0';
    g.fillRect(w / 2 - 2.45 * s, 0, 4.9 * s, 5.8 * s); g.fillRect(w / 2 - 2.45 * s, h - 5.8 * s, 4.9 * s, 5.8 * s);
    g.strokeStyle = '#ffffff'; g.lineWidth = 4;
    g.strokeRect(4, 4, w - 8, h - 8);
    g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
    g.beginPath(); g.arc(w / 2, h / 2, 1.8 * s, 0, 7); g.stroke();
    g.strokeRect(w / 2 - 2.45 * s, 0, 4.9 * s, 5.8 * s); g.strokeRect(w / 2 - 2.45 * s, h - 5.8 * s, 4.9 * s, 5.8 * s);
    g.beginPath(); g.arc(w / 2, 1.3 * s, 6 * s, 0, Math.PI); g.stroke();
    g.beginPath(); g.arc(w / 2, h - 1.3 * s, 6 * s, Math.PI, Math.PI * 2); g.stroke();
  });
  courtTex.wrapS = courtTex.wrapT = THREE.ClampToEdgeWrapping;
  floorPlane(-1, 13, 13, 37, 10.02, new THREE.MeshStandardMaterial({ map: courtTex, roughness: 0.6 }));
  const netMat = new THREE.MeshBasicMaterial({ color: 0x223344, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false });
  for (const z of [12.3, 37.7]) {
    const n = addMesh(new THREE.PlaneGeometry(14.6, 4), netMat, 6, 12, z, { cast: false, receive: false });
    addBox(14.6, 0.08, 0.08, M.rail, 6, 13.95, z, { cast: false });
  }
  const sideNet = addMesh(new THREE.PlaneGeometry(25.4, 4), netMat, -1.3, 12, 25, { cast: false, receive: false });
  sideNet.rotation.y = Math.PI / 2;
  for (const h of HOOPS) buildHoop(h);
  // 长凳
  for (const z of [16, 34]) addBox(0.6, 0.45, 3, M.woodLight, -2.5, 10, z, { solid: true });

  // 烟囱
  const funnel = addMesh(new THREE.CylinderGeometry(2.2, 2.6, 7, 24), M.white, -8, 13.5, 33);
  funnel.scale.z = 1.4;
  const band = addMesh(new THREE.CylinderGeometry(2.25, 2.25, 1.4, 24), M.hullRed, -8, 16.3, 33); band.scale.z = 1.4;
  const cap = addMesh(new THREE.CylinderGeometry(2.0, 2.2, 0.5, 24), M.hullNavy, -8, 17.25, 33); cap.scale.z = 1.4;
  addCollider(-10.6, -5.4, 10, 17, 29.5, 36.5);
  camBlockers.push(funnel);

  // 滑梯塔
  const stripeTex = canvasTex(64, 256, (g, w, h) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#ffffff' : '#ff5a7a'; g.fillRect(0, i * 32, w, 32); } });
  const tower = addMesh(new THREE.CylinderGeometry(1.4, 1.6, 12, 20), new THREE.MeshStandardMaterial({ map: stripeTex }), slideTowerC.x, 16, slideTowerC.z);
  camBlockers.push(tower);
  addCollider(slideTowerC.x - 1.5, slideTowerC.x + 1.5, 10, 22, slideTowerC.z - 1.5, slideTowerC.z + 1.5);
  addMesh(new THREE.CylinderGeometry(4.6, 4.6, 0.3, 28), M.white, slideTowerC.x, 21.85, slideTowerC.z);
  addMesh(new THREE.ConeGeometry(4.2, 1.6, 20), mat(0xffcf4a), slideTowerC.x, 25.2, slideTowerC.z);
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; addBox(0.1, 2.6, 0.1, M.rail, slideTowerC.x + Math.cos(a) * 4, 22, slideTowerC.z + Math.sin(a) * 4, { cast: false }); }
  const sign = textTex('高空滑梯\n按 E 出发', { w: 512, h: 256, size: 64, color: '#ffffff', bg: '#ff5a7a' });
  signPlane(sign, 2.0, 1.0, slideTowerC.x + 1.2, 12.2, slideTowerC.z - 1.25, Math.PI * 0.82);

  // 滑道曲线
  const pts = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24, a = Math.PI / 2 + t * 1.25 * Math.PI * 2;
    pts.push(new V3(slideTowerC.x + 4 * Math.cos(a), 22.6 - 10.4 * t, slideTowerC.z + 4 * Math.sin(a)));
  }
  pts.push(new V3(-14.6, 11.6, 13.5), new V3(-17.5, 10.6, 9), new V3(-18.3, 9.5, 3), new V3(-18.3, 8.3, -3),
    new V3(-16.8, 7.2, -8.5), new V3(-11.5, 6.2, -12.5), new V3(-6.5, 5.5, -13.5), new V3(-2.5, 4.9, -13.5));
  slideCurve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  slideLen = slideCurve.getLength();
  const tubeMat = new THREE.MeshStandardMaterial({ color: 0xff5a7a, transparent: true, opacity: 0.55, roughness: 0.2, side: THREE.DoubleSide, depthWrite: false });
  addMesh(new THREE.TubeGeometry(slideCurve, 500, 0.9, 16, false), tubeMat, 0, 0, 0, { cast: false, receive: false });
  const stripe = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 });
  addMesh(new THREE.TubeGeometry(slideCurve, 500, 0.92, 4, false), new THREE.MeshStandardMaterial({ color: 0xffd166, wireframe: true }), 0, 0, 0, { cast: false });
  // 支撑
  for (let s = 0.04; s < 0.95; s += 0.06) {
    const p = slideCurve.getPointAt(s);
    if (p.x > -14 && p.z > 10 && p.y > 11) {
      const h = p.y - 0.9 - 10;
      addMesh(new THREE.CylinderGeometry(0.08, 0.08, h, 6), stripe, p.x, 10 + h / 2, p.z, { cast: false });
    } else if (p.x < -14.2) {
      const base = new V3(-13.9, Math.max(p.y - 3, 5.2), p.z);
      const top = new V3(p.x, p.y - 0.9, p.z);
      const len = base.distanceTo(top);
      const c = addMesh(new THREE.CylinderGeometry(0.08, 0.08, len, 6), stripe, (base.x + top.x) / 2, (base.y + top.y) / 2, (base.z + top.z) / 2, { cast: false });
      c.lookAt(top); c.rotateX(Math.PI / 2);
    }
  }
}

// ---------- 篮筐 ----------
const RIM_Y = 13.05;
const HOOPS = [
  { rim: new V3(6, RIM_Y, 14.3), board: 13.9, s: -1 },
  { rim: new V3(6, RIM_Y, 35.7), board: 36.1, s: 1 },
];
function buildHoop(h) {
  const poleZ = h.board + h.s * 1.0;
  addBox(0.18, 4.4, 0.18, M.dark, 6, 10, poleZ, { solid: true });
  addBox(0.12, 0.12, 1.0, M.dark, 6, 13.8, (poleZ + h.board) / 2);
  const boardTex = canvasTex(256, 150, (g, w, hh) => {
    g.fillStyle = 'rgba(255,255,255,.92)'; g.fillRect(0, 0, w, hh);
    g.strokeStyle = '#d8343c'; g.lineWidth = 8; g.strokeRect(4, 4, w - 8, hh - 8);
    g.strokeRect(w / 2 - 40, hh - 70, 80, 56);
  });
  const b = addBox(1.8, 1.05, 0.05, new THREE.MeshStandardMaterial({ map: boardTex, transparent: true }), 6, 12.9, h.board);
  const rim = addMesh(new THREE.TorusGeometry(0.23, 0.02, 8, 24), mat(0xff5a1f, { metalness: 0.3 }), h.rim.x, RIM_Y, h.rim.z);
  rim.rotation.x = Math.PI / 2;
  const net = addMesh(new THREE.CylinderGeometry(0.23, 0.15, 0.42, 12, 3, true), new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true }), h.rim.x, RIM_Y - 0.21, h.rim.z, { cast: false });
}

// ======================================================
//                        室内
// ======================================================
const barStools = [];
const pcSeats = [];
const beds = [];
const dining = {};
const snookerTables = [];

function screenTex(kind) {
  return canvasTex(256, 150, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, kind ? '#1b1140' : '#071a2e'); gr.addColorStop(1, kind ? '#3d1a5e' : '#0b3a4a');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 14; i++) {
      g.fillStyle = pick(['#ff4fd8', '#39e6ff', '#ffe14f', '#7cff6b']);
      g.globalAlpha = rand(0.4, 0.9);
      if (kind) g.fillRect(rand(0, w), rand(0, h), rand(8, 40), rand(4, 12));
      else { g.beginPath(); g.arc(rand(0, w), rand(0, h), rand(4, 14), 0, 7); g.fill(); }
    }
    g.globalAlpha = 1; g.fillStyle = '#ffffff'; g.font = `bold 18px ${FONT}`; g.fillText(kind ? 'LV.27  ★★★' : 'SCORE 08820', 10, 22);
  });
}

function buildBar() {
  floorPlane(-13.5, 13.5, -43.8, -28.15, 0.04, texMat(carpetTex('#5a1a22', 'rgba(220,170,90,.35)', 'diamond'), 27, 15.6));
  // 吧台
  addBox(1.0, 1.1, 10, M.wood, -9.8, 0, -36.5, { solid: true });
  addBox(1.3, 0.08, 10.2, M.marble, -9.8, 1.1, -36.5);
  // 酒架
  for (const y of [1.3, 1.9, 2.5]) addBox(0.45, 0.06, 10, M.wood, -13.25, y, -36.5, { cast: false });
  addBox(0.05, 1.8, 10, new THREE.MeshStandardMaterial({ color: 0x331a0a, emissive: 0xffa040, emissiveIntensity: 0.6 }), -13.48, 1.2, -36.5, { cast: false });
  const bottleGeo = new THREE.CylinderGeometry(0.06, 0.07, 0.34, 8);
  const bottles = new THREE.InstancedMesh(bottleGeo, new THREE.MeshStandardMaterial({ roughness: 0.15, metalness: 0.1, emissive: 0x221100 }), 60);
  const mtx = new THREE.Matrix4(); const col = new THREE.Color(); let i = 0;
  for (const y of [1.3, 1.9, 2.5]) for (let z = -41.2; z < -31.8; z += 0.48) {
    if (i >= 60) break;
    mtx.setPosition(-13.2, y + 0.2, z + rand(-0.05, 0.05)); bottles.setMatrixAt(i, mtx);
    bottles.setColorAt(i, col.set(pick([0x2e8b57, 0x8b2e2e, 0xd4a017, 0x3a6fd8, 0xe8e8e8, 0x5b2a86]))); i++;
  }
  bottles.count = i; scene.add(bottles);
  // 吧凳
  const stoolMat = mat(0xb8342e, { roughness: 0.5 });
  for (let z = -40.5; z <= -32.5; z += 2) {
    addMesh(new THREE.CylinderGeometry(0.05, 0.05, 0.75, 8), M.rail, -8.65, 0.375, z, { cast: false });
    addMesh(new THREE.CylinderGeometry(0.25, 0.25, 0.1, 14), stoolMat, -8.65, 0.75, z);
    barStools.push(new V3(-8.65, 0, z));
  }
  // 沙发区
  const sofaMat = mat(0x2b4c7e, { roughness: 0.9 });
  for (const z of [-41, -35.5, -30.5]) {
    addBox(3, 0.45, 0.9, sofaMat, 9.5, 0, z - 1.0, { solid: true });
    addBox(3, 0.9, 0.25, sofaMat, 9.5, 0, z - 1.55, { solid: true });
    addMesh(new THREE.CylinderGeometry(0.6, 0.6, 0.05, 20), M.marble, 9.5, 0.5, z + 0.3);
    addMesh(new THREE.CylinderGeometry(0.06, 0.06, 0.5, 8), M.dark, 9.5, 0.25, z + 0.3, { cast: false });
    addCollider(8.9, 10.1, 0, 0.6, z - 0.3, z + 0.9);
  }
  // 钢琴（简单造型）
  addBox(1.6, 1.0, 1.9, M.black, 3.5, 0, -41.5, { solid: true });
  addBox(1.4, 0.06, 0.25, M.white, 3.5, 1.0, -40.5, { cast: false });
  // 招牌
  const t = textTex('海风酒吧', { w: 512, h: 160, size: 84, color: '#ffd7f0', glow: '#ff4fa8', blur: 30 });
  signPlane(t, 3.6, 1.1, -7, 3.3, -28.15, Math.PI, true);
  const t2 = textTex('BAR', { w: 256, h: 128, size: 80, color: '#cff8ff', glow: '#39e6ff', blur: 28 });
  signPlane(t2, 1.6, 0.8, -13.45, 3.6, -36.5, Math.PI / 2, true);
  pLight(0xffb36b, 26, 16, -8, 3.8, -36.5);
  pLight(0xff8ad8, 12, 14, 8, 3.8, -36);
}

function buildSnookerRoom() {
  floorPlane(-13.5, 13.5, -27.85, -16.15, 0.04, texMat(carpetTex('#1f3a2c', 'rgba(255,230,160,.12)', 'grid'), 27, 11.7));
  const tableXs = [-10.3, -5.3, 5.3, 10.3];
  for (const x of tableXs) snookerTables.push(buildSnookerTable(x, -22));
  // 墙上的球杆架和记分板
  const rackMat = M.wood;
  for (const x of [-12, 12]) {
    addBox(1.6, 1.6, 0.08, rackMat, x, 1.0, -27.75, { cast: false });
    for (let k = 0; k < 6; k++) { const c = addMesh(new THREE.CylinderGeometry(0.012, 0.02, 1.5, 6), mat(0xe0c48a), x - 0.6 + k * 0.24, 1.8, -27.65, { cast: false }); }
  }
  const t = textTex('海风球房', { w: 512, h: 160, size: 84, color: '#fff4c2', glow: '#ffcc4d', blur: 26 });
  signPlane(t, 3.4, 1.05, 0, 3.75, -27.85, 0, true);
  pLight(0xfff0d0, 26, 18, 0, 3.1, -22);
}

const BALL_R = 0.04;
const TB = { W2: 0.89, L2: 1.78, top: 0.86 };
function buildSnookerTable(cx, cz) {
  const g = new THREE.Group(); g.position.set(cx, 0, cz); scene.add(g);
  const cloth = mat(0x1f7a3c, { roughness: 0.95 });
  const frame = mat(0x5a3218, { roughness: 0.45 });
  const W2 = TB.W2, L2 = TB.L2, top = TB.top;
  addBox(W2 * 2 + 0.3, 0.09, L2 * 2 + 0.3, frame, 0, top - 0.12, 0, { parent: g });
  addBox(W2 * 2, 0.02, L2 * 2, cloth, 0, top - 0.02, 0, { parent: g, cast: false });
  // 库边
  const cushion = mat(0x17652f);
  addBox(0.08, 0.06, L2 * 2, cushion, W2 + 0.04, top, 0, { parent: g, cast: false });
  addBox(0.08, 0.06, L2 * 2, cushion, -W2 - 0.04, top, 0, { parent: g, cast: false });
  addBox(W2 * 2 + 0.16, 0.06, 0.08, cushion, 0, top, L2 + 0.04, { parent: g, cast: false });
  addBox(W2 * 2 + 0.16, 0.06, 0.08, cushion, 0, top, -L2 - 0.04, { parent: g, cast: false });
  addBox(0.15, 0.08, L2 * 2 + 0.3, frame, W2 + 0.155, top, 0, { parent: g });
  addBox(0.15, 0.08, L2 * 2 + 0.3, frame, -W2 - 0.155, top, 0, { parent: g });
  addBox(W2 * 2 + 0.6, 0.08, 0.15, frame, 0, top, L2 + 0.155, { parent: g });
  addBox(W2 * 2 + 0.6, 0.08, 0.15, frame, 0, top, -L2 - 0.155, { parent: g });
  // 袋口
  const pockets = [[W2, L2], [-W2, L2], [W2, -L2], [-W2, -L2], [W2, 0], [-W2, 0]];
  for (const [px, pz] of pockets) {
    const p = addMesh(new THREE.CylinderGeometry(0.085, 0.085, 0.03, 16), M.black, px, top + 0.005, pz, { parent: g, cast: false });
  }
  // 开球线
  addBox(W2 * 2, 0.002, 0.01, M.white, 0, top, L2 * 0.6, { parent: g, cast: false });
  // 桌腿
  for (const [lx, lz] of [[W2, L2], [-W2, L2], [W2, -L2], [-W2, -L2], [W2, 0], [-W2, 0]])
    addBox(0.16, top - 0.12, 0.16, frame, lx * 0.95, 0, lz * 0.95, { parent: g });
  addCollider(cx - W2 - 0.25, cx + W2 + 0.25, 0, 1, cz - L2 - 0.25, cz + L2 + 0.25);
  // 吊灯
  addBox(0.9, 0.12, 2.4, M.dark, 0, 2.4, 0, { parent: g, cast: false });
  addBox(0.8, 0.02, 2.3, new THREE.MeshBasicMaterial({ color: 0xfff3d6 }), 0, 2.39, 0, { parent: g, cast: false });
  // 球
  const balls = [];
  const ballGeo = new THREE.SphereGeometry(BALL_R, 16, 12);
  const mk = (kind, color, pts) => {
    const m = new THREE.Mesh(ballGeo, mat(color, { roughness: 0.2 }));
    m.castShadow = true; g.add(m);
    const b = { kind, pts, x: 0, z: 0, vx: 0, vz: 0, alive: true, mesh: m }; balls.push(b); return b;
  };
  mk('cue', 0xfdfdf5, 0);
  for (let i = 0; i < 6; i++) mk('red', 0xc81e2a, 1);
  mk('black', 0x111111, 7);
  const tbl = { g, cx, cz, balls, pockets };
  rackTable(tbl);
  return tbl;
}
function rackTable(t) {
  const [cue, ...rest] = t.balls;
  const d = BALL_R * 2 + 0.003;
  cue.x = 0.18; cue.z = TB.L2 * 0.7;
  let i = 0;
  for (let row = 0; row < 3; row++) for (let k = 0; k <= row; k++) {
    const b = rest[i++]; b.x = (k - row / 2) * d; b.z = -TB.L2 * 0.25 - row * d * 0.88;
  }
  const black = rest[rest.length - 1]; black.x = 0; black.z = -TB.L2 * 0.78;
  for (const b of t.balls) { b.vx = b.vz = 0; b.alive = true; b.mesh.visible = true; b.mesh.position.set(b.x, TB.top + BALL_R, b.z); }
}

function buildEsports() {
  floorPlane(-13.5, 13.5, -15.85, 5.85, 0.04, texMat(carpetTex('#141327', 'rgba(140,90,255,.5)', 'grid'), 27, 21.7));
  const deskMat = mat(0x1d1f27, { roughness: 0.4 });
  const chairMat = mat(0xe0303a, { roughness: 0.5 });
  const scr = [screenTex(0), screenTex(1)];
  const rows = [-11, -4.5];
  const xs = [-10.5, -6, 6, 10.5];
  let idx = 0;
  for (const z of rows) for (const x of xs) {
    addBox(1.6, 0.75, 0.8, deskMat, x, 0, z, { solid: true });
    const mats = [M.dark, M.dark, M.dark, M.dark, new THREE.MeshBasicMaterial({ map: scr[idx % 2], toneMapped: false }), M.dark];
    const mon = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.58, 0.05), mats);
    mon.position.set(x, 1.15, z - 0.2); scene.add(mon);
    addBox(0.6, 0.03, 0.2, new THREE.MeshBasicMaterial({ color: pick([0xff4fd8, 0x39e6ff, 0x7cff6b]) }), x, 0.76, z + 0.15, { cast: false });
    addBox(0.55, 0.12, 0.55, chairMat, x, 0.45, z + 0.95);
    addBox(0.55, 0.8, 0.1, chairMat, x, 0.57, z + 1.25);
    pcSeats.push({ seat: new V3(x, 0, z + 0.95), yaw: Math.PI, idx: idx++ });
  }
  // 大屏
  const big = textTex('海风杯 · 电竞挑战赛\nSEABREEZE CUP', { w: 1024, h: 420, size: 72, color: '#ffffff', bg: '#20104a', glow: '#b26bff', blur: 30 });
  signPlane(big, 8, 3.3, -7.75, 2.5, 5.84, Math.PI, true);
  const rank = textTex('今日排行\n1. 船长   9200\n2. 小海   8800\n3. 你？', { w: 512, h: 420, size: 56, color: '#cff8ff', bg: '#0a2a3a' });
  signPlane(rank, 4.2, 3.4, 7.75, 2.5, 5.84, Math.PI, true);
  // 霓虹灯带
  const neonA = new THREE.MeshBasicMaterial({ color: 0xb26bff }), neonB = new THREE.MeshBasicMaterial({ color: 0x39e6ff });
  addBox(0.04, 0.06, 21, neonA, -13.45, 3.0, -5, { cast: false });
  addBox(0.04, 0.06, 21, neonB, 13.45, 3.0, -5, { cast: false });
  pLight(0xb26bff, 16, 14, -7, 2.8, -8); pLight(0x39e6ff, 16, 14, 7, 2.8, -8);
}

function buildCabins() {
  floorPlane(-2, 2, 6.1, 39.8, 0.04, texMat(carpetTex('#24406e', 'rgba(255,255,255,.18)', 'stripe'), 4, 33.7));
  const cabinZ = [[6, 17.33], [17.33, 28.67], [28.67, 40]];
  const blankets = [0xff8a5c, 0x6cc4a1, 0xf6c445, 0x7aa6ff, 0xe76f9a, 0x9b8cff];
  let n = 0;
  for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
    const [z1, z2] = cabinZ[i]; const zc = (z1 + z2) / 2;
    const xIn = side * 2.13, xOut = side * 13.5;
    floorPlane(Math.min(xIn, xOut), Math.max(xIn, xOut), z1 + 0.13, z2 - 0.13, 0.04, texMat(carpetTex('#d9cbb2', 'rgba(140,110,70,.25)', 'dots'), 11.4, 11));
    // 床：床头靠外墙
    const bx = side * 11.9, bz = zc + 1.6;
    addBox(2.3, 0.42, 2.0, M.woodLight, bx, 0, bz, { solid: true });
    addBox(2.2, 0.2, 1.9, M.white, bx, 0.42, bz, { cast: false });
    addBox(1.4, 0.06, 1.95, mat(blankets[n % 6]), bx - side * 0.4, 0.62, bz, { cast: false });
    addBox(0.4, 0.14, 0.7, M.white, bx + side * 0.85, 0.64, bz - 0.45, { cast: false });
    addBox(0.4, 0.14, 0.7, M.white, bx + side * 0.85, 0.64, bz + 0.45, { cast: false });
    addBox(0.12, 1.2, 2.1, M.wood, side * 13.35, 0, bz, { cast: false });
    // 床头柜和台灯
    addBox(0.5, 0.55, 0.5, M.wood, side * 12.9, 0, bz - 1.4, { solid: true });
    addMesh(new THREE.CylinderGeometry(0.14, 0.18, 0.28, 12), new THREE.MeshStandardMaterial({ color: 0xfff1cc, emissive: 0xffc66b, emissiveIntensity: 0.8 }), side * 12.9, 0.75, bz - 1.4, { cast: false });
    // 书桌和小沙发
    addBox(1.4, 0.75, 0.6, M.woodLight, side * 8.5, 0, z1 + 0.6, { solid: true });
    addBox(1.6, 0.45, 0.8, mat(0x6b7b8c), side * 7.5, 0, z2 - 0.8, { solid: true });
    // 门牌
    const num = side < 0 ? 8011 + i * 2 : 8012 + i * 2;
    const mine = num === 8012;
    const tex = textTex(mine ? `${num}\n你的房间` : `${num}`, { w: 256, h: 192, size: mine ? 46 : 60, color: mine ? '#1b1b1b' : '#ffffff', bg: mine ? '#ffb347' : '#24406e' });
    signPlane(tex, 0.6, 0.45, side * 1.86, 1.9, zc - 1.25, side < 0 ? Math.PI / 2 : -Math.PI / 2);
    beds.push({ bed: new V3(bx, 0, bz), stand: new V3(side * 10.3, 0, bz), side, num });
    n++;
  }
  pLight(0xffe2b0, 16, 24, 0, 3.8, 23);
  for (const z of [10, 18, 26, 34]) addBox(0.8, 0.04, 0.8, new THREE.MeshBasicMaterial({ color: 0xfff4dc }), 0, 4.56, z, { cast: false });
}

function buildRestaurant() {
  floorPlane(-13.5, 13.5, 10.15, 39.8, 5.03, texMat(carpetTex('#e8dcc4', 'rgba(150,110,60,.3)', 'diamond'), 27, 29.6));
  const tableMat = M.white, chairMat = mat(0x9b6a43);
  const tables = [];
  for (const z of [16, 22.5, 29]) for (const x of [-9, -4.5, 4.5, 9]) tables.push([x, z]);
  for (const [x, z] of tables) {
    addMesh(new THREE.CylinderGeometry(0.85, 0.85, 0.06, 24), tableMat, x, 5.77, z);
    addMesh(new THREE.CylinderGeometry(0.08, 0.3, 0.75, 10), M.dark, x, 5.38, z, { cast: false });
    addCollider(x - 0.7, x + 0.7, 5, 6, z - 0.7, z + 0.7);
    for (const [dx, dz] of [[1.25, 0], [-1.25, 0], [0, 1.25], [0, -1.25]]) {
      addBox(0.5, 0.08, 0.5, chairMat, x + dx, 5.45, z + dz, { cast: false });
      for (const lx of [-0.2, 0.2]) for (const lz of [-0.2, 0.2]) addBox(0.05, 0.45, 0.05, chairMat, x + dx + lx, 5, z + dz + lz, { cast: false });
      const bx = dx ? dx * 1.2 : 0, bz = dz ? dz * 1.2 : 0;
      const back = addBox(dx ? 0.06 : 0.5, 0.55, dz ? 0.06 : 0.5, chairMat, x + dx + Math.sign(dx) * 0.23, 5.53, z + dz + Math.sign(dz) * 0.23, { cast: false });
    }
    addMesh(new THREE.SphereGeometry(0.22, 12, 8), new THREE.MeshStandardMaterial({ color: 0xfff1cc, emissive: 0xffc66b, emissiveIntensity: 0.9 }), x, 8.4, z, { cast: false });
    addMesh(new THREE.CylinderGeometry(0.01, 0.01, 1.2, 4), M.dark, x, 9.0, z, { cast: false });
  }
  // 自助餐台
  addBox(14, 0.95, 1.1, mat(0x7a4a2a), 0, 5, 36.5, { solid: true });
  addBox(14.2, 0.06, 1.3, M.marble, 0, 5.95, 36.5);
  addBox(13.8, 0.04, 0.5, M.glass, 0, 6.55, 36.3, { cast: false });
  const foods = [0xd9a441, 0xe85d3c, 0x7cc46b, 0xf2e6c9, 0xb6442f, 0xffd166, 0x9ad0ec];
  for (let i = 0; i < 12; i++) {
    const x = -6.3 + i * 1.15;
    addMesh(new THREE.BoxGeometry(0.9, 0.08, 0.55), M.rail, x, 6.02, 36.5, { cast: false });
    for (let k = 0; k < 5; k++) addMesh(new THREE.SphereGeometry(0.09, 8, 6), mat(foods[(i + k) % foods.length]), x + rand(-0.3, 0.3), 6.1, 36.5 + rand(-0.15, 0.15), { cast: false });
  }
  dining.chair = new V3(4.5, 5, 30.25); dining.yaw = Math.PI; dining.plate = new V3(4.5, 5.81, 29.45);
  pLight(0xffe2b0, 18, 18, -4.5, 8.8, 20); pLight(0xffe2b0, 18, 18, 4.5, 8.8, 31);
}

// 冲浪池
const SURF = { x0: 1, x1: 12, zLow: -30.5, zHigh: -42, yLow: 5.3, yHigh: 7.2 };
const surfY = (z) => lerp(SURF.yLow, SURF.yHigh, (SURF.zLow - z) / (SURF.zLow - SURF.zHigh));
let surfTex;
function buildSurf() {
  surfTex = canvasTex(256, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#2bb3e8'); gr.addColorStop(1, '#1580c9');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 3;
    for (let i = 0; i < 26; i++) { const x = rand(0, w), y = rand(0, h), l = rand(20, 60); g.beginPath(); g.moveTo(x, y); g.lineTo(x + rand(-6, 6), y + l); g.stroke(); }
  });
  surfTex.repeat.set(2, 2);
  const len = Math.hypot(SURF.zLow - SURF.zHigh, SURF.yHigh - SURF.yLow);
  const a = Math.atan2(SURF.yHigh - SURF.yLow, SURF.zLow - SURF.zHigh);
  const bed = new THREE.Mesh(new THREE.PlaneGeometry(11, len), new THREE.MeshStandardMaterial({ map: surfTex, roughness: 0.2 }));
  bed.rotation.x = -Math.PI / 2 + a;
  bed.position.set(6.5, (SURF.yLow + SURF.yHigh) / 2, (SURF.zLow + SURF.zHigh) / 2);
  bed.receiveShadow = true; scene.add(bed);
  const pad = mat(0x1d4e89);
  addBox(0.5, 2.6, 12, pad, 0.75, 5, -36.2);
  addBox(0.5, 2.6, 12, pad, 12.25, 5, -36.2);
  addBox(12, 2.8, 0.5, pad, 6.5, 5, -42.4);
  addBox(11, 0.3, 0.4, mat(0xffd166), 6.5, 5, -30.3, { cast: false });
  addCollider(0.5, 12.5, 5, 8, -42.6, -30.2);
  const t = textTex('甲板冲浪', { w: 512, h: 128, size: 72, color: '#ffffff', bg: '#1d4e89' });
  signPlane(t, 3.2, 0.8, 6.5, 8.2, -42.1, 0);
  updaters.push((dt) => { surfTex.offset.y += dt * 1.4; });
}

// ======================================================
//                        角 色
// ======================================================
const SKIN = [0xf2c9a0, 0xe0ac7e, 0xc68a5e, 0x8d5a3b];
const eyeMat = mat(0x111111);
function makeChar(o = {}) {
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const skin = mat(o.skin ?? pick(SKIN));
  const shirt = o.shirtMat ?? mat(o.shirt ?? 0x3aa0ff);
  const pants = mat(o.pants ?? 0x2b3a55);
  const hair = mat(o.hair ?? 0x2a1d15);
  const shoe = mat(o.shoes ?? 0xffffff);
  const part = (geo, m, x, y, z, parent = body) => { const mesh = new THREE.Mesh(geo, m); mesh.position.set(x, y, z); mesh.castShadow = true; parent.add(mesh); return mesh; };
  part(new THREE.BoxGeometry(0.5, 0.62, 0.28), shirt, 0, 1.27, 0);
  part(new THREE.BoxGeometry(0.47, 0.16, 0.27), pants, 0, 0.92, 0);
  part(new THREE.CylinderGeometry(0.07, 0.08, 0.1, 8), skin, 0, 1.62, 0);
  const head = new THREE.Group(); head.position.set(0, 1.8, 0); body.add(head);
  part(new THREE.SphereGeometry(0.2, 16, 12), skin, 0, 0, 0, head);
  part(new THREE.SphereGeometry(0.212, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), hair, 0, 0.015, -0.015, head);
  for (const ex of [-0.07, 0.07]) part(new THREE.SphereGeometry(0.026, 6, 6), eyeMat, ex, 0.0, 0.185, head);
  if (o.glasses) part(new THREE.BoxGeometry(0.3, 0.07, 0.03), eyeMat, 0, 0.01, 0.19, head);
  if (o.chefHat) { part(new THREE.CylinderGeometry(0.17, 0.15, 0.26, 12), M.white, 0, 0.28, 0, head); part(new THREE.SphereGeometry(0.2, 12, 8), M.white, 0, 0.44, 0, head); }
  if (o.cap) part(new THREE.CylinderGeometry(0.215, 0.215, 0.08, 14), mat(o.cap), 0, 0.12, 0, head);
  const limb = (x, y) => { const p = new THREE.Group(); p.position.set(x, y, 0); body.add(p); return p; };
  const armL = limb(0.32, 1.52), armR = limb(-0.32, 1.52);
  for (const a of [armL, armR]) {
    part(new THREE.BoxGeometry(0.15, 0.2, 0.16), shirt, 0, -0.08, 0, a);
    part(new THREE.BoxGeometry(0.12, 0.5, 0.12), skin, 0, -0.38, 0, a);
  }
  const legL = limb(0.12, 0.88), legR = limb(-0.12, 0.88);
  for (const l of [legL, legR]) {
    part(new THREE.BoxGeometry(0.19, 0.3, 0.2), pants, 0, -0.12, 0, l);
    part(new THREE.BoxGeometry(0.14, 0.52, 0.14), skin, 0, -0.52, 0, l);
    part(new THREE.BoxGeometry(0.16, 0.08, 0.26), shoe, 0, -0.84, 0.04, l);
  }
  scene.add(root);
  return { root, body, head, armL, armR, legL, legR, phase: Math.random() * 6 };
}
function poseReset(c) {
  c.body.rotation.set(0, 0, 0); c.body.position.set(0, 0, 0); c.head.rotation.set(0, 0, 0);
  for (const l of [c.armL, c.armR, c.legL, c.legR]) l.rotation.set(0, 0, 0);
}
function animWalk(c, dt, speed) {
  c.phase += dt * speed * 2.3;
  const a = Math.min(speed / 4.5, 1.3) * 0.6;
  c.legL.rotation.x = Math.sin(c.phase) * a; c.legR.rotation.x = -Math.sin(c.phase) * a;
  c.armL.rotation.x = -Math.sin(c.phase) * a * 0.9; c.armR.rotation.x = Math.sin(c.phase) * a * 0.9;
  c.armL.rotation.z = 0.06; c.armR.rotation.z = -0.06;
  c.body.position.y = Math.abs(Math.sin(c.phase)) * 0.045 * a;
}
function animIdle(c, t) {
  c.legL.rotation.x = c.legR.rotation.x = 0;
  c.armL.rotation.x = Math.sin(t * 1.6) * 0.04; c.armR.rotation.x = -Math.sin(t * 1.6) * 0.04;
  c.armL.rotation.z = 0.08; c.armR.rotation.z = -0.08;
  c.body.position.y = Math.sin(t * 2) * 0.008;
}
function poseSit(c) { c.legL.rotation.x = c.legR.rotation.x = -Math.PI / 2; c.armL.rotation.x = c.armR.rotation.x = -0.4; }

// ---------- 玩家 ----------
const P = makeChar({ shirtMat: new THREE.MeshStandardMaterial({ map: shirtTex }), pants: 0xf0e2c0, hair: 0x1f1510, glasses: true, skin: SKIN[0], shoes: 0xff6b4a });
const SPAWN = new V3(-2, 5, -33);
const player = { pos: SPAWN.clone(), vel: new V3(), yaw: 0, onGround: true, wasWater: false, swimTime: 0 };
const buffs = { speed: 0, jump: 0 };

// ---------- 乘客 ----------
const npcs = [];
function addNPC(o, x, y, z, yaw, update) {
  const c = makeChar(o); c.root.position.set(x, y, z); c.root.rotation.y = yaw;
  npcs.push({ c, update: update || ((dt, t) => animIdle(c, t)) });
  return c;
}
const SHIRTS = [0xff6b6b, 0xffd166, 0x06d6a0, 0x118ab2, 0xef476f, 0x8e7dff, 0xf4a261, 0x2ec4b6];
function buildNPCs() {
  // 调酒师
  const bart = addNPC({ shirt: 0x1b1b1b, pants: 0x1b1b1b, hair: 0x3b2a20 }, -11.6, 0, -36.5, Math.PI / 2, (dt, t) => {
    animIdle(bart, t); bart.armR.rotation.x = -1.1 + Math.sin(t * 3) * 0.25; bart.armR.rotation.z = -0.3;
  });
  addBox(0.4, 0.04, 0.4, M.white, -11.2, 1.1, -36.5, { cast: false });
  // 厨师
  const chef = addNPC({ shirt: 0xffffff, pants: 0x333333, chefHat: true }, 0, 5, 38.3, Math.PI, (dt, t) => {
    animIdle(chef, t); chef.armL.rotation.x = -0.9 + Math.sin(t * 2.4) * 0.3; chef.armR.rotation.x = -0.9 + Math.cos(t * 2.4) * 0.3;
  });
  // 晒太阳的
  for (const [x, z] of [[-10.6, -17], [10.6, -7], [10.6, -22]]) {
    const c = addNPC({ shirt: pick(SHIRTS), pants: pick(SHIRTS) }, x, 5.5, z + 0.7, Math.PI, (dt, t) => {});
    c.body.rotation.x = -Math.PI / 2 + 0.35; c.armL.rotation.z = 0.25; c.armR.rotation.z = -0.25;
  }
  // 绕泳池散步
  const path = [[-8.6, -25.6], [8.6, -25.6], [8.6, -0.6], [-8.6, -0.6]];
  for (let k = 0; k < 2; k++) {
    const st = { seg: k * 2, t: 0 };
    const c = addNPC({ shirt: pick(SHIRTS), pants: 0xf0e2c0, cap: k ? 0xffffff : null }, 0, 5, 0, 0, (dt) => {
      const a = path[st.seg], b = path[(st.seg + 1) % 4];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      st.t += dt * 1.25 / L;
      if (st.t >= 1) { st.t = 0; st.seg = (st.seg + 1) % 4; }
      const x = lerp(a[0], b[0], st.t), z = lerp(a[1], b[1], st.t);
      c.root.position.set(x, 5, z);
      c.root.rotation.y = Math.atan2(b[0] - a[0], b[1] - a[1]);
      animWalk(c, dt, 1.25);
    });
  }
  // 游泳的
  const sw = { z: -20, dir: 1 };
  const swimmer = addNPC({ shirt: 0xff4f6d, pants: 0xff4f6d, cap: 0xffd166 }, 3.5, 3.4, -20, 0, (dt, t) => {
    sw.z += sw.dir * dt * 1.4;
    if (sw.z > -5) { sw.dir = -1; } if (sw.z < -21) { sw.dir = 1; }
    swimmer.root.position.set(3.5, 3.4, sw.z);
    swimmer.root.rotation.y = sw.dir > 0 ? 0 : Math.PI;
    swimPose(swimmer, t * 4, POOL.water - 0.12 - 3.4);
  });
  // 打游戏的
  for (const i of [1, 6]) {
    const s = pcSeats[i]; s.taken = true;
    const g = addNPC({ shirt: pick(SHIRTS), pants: 0x2b3a55, cap: i === 1 ? 0x111111 : null }, s.seat.x, 0.55 - 0.86, s.seat.z, Math.PI, (dt, t) => {
      g.armL.rotation.x = -1.25 + Math.sin(t * 13 + i) * 0.04; g.armR.rotation.x = -1.25 + Math.cos(t * 11) * 0.04;
      g.head.rotation.y = Math.sin(t * 0.7) * 0.15;
    });
    poseSit(g);
  }
  // 吃饭的
  for (const [x, z, yaw] of [[-9, 23.75, Math.PI], [-4.5, 15.75, 0]]) {
    const d = addNPC({ shirt: pick(SHIRTS), pants: 0x2b3a55 }, x, 5.53 - 0.86 + 5 - 5, z, yaw, (dt, t) => {
      d.armR.rotation.x = -0.9 + Math.sin(t * 2.2) * 0.35;
    });
    d.root.position.y = 5.53 - 0.86;
    poseSit(d);
  }
  // 船尾看风景的
  const watcher = addNPC({ shirt: 0x8e7dff, pants: 0xf0e2c0 }, 5, 0, -58.9, Math.PI, (dt, t) => {
    animIdle(watcher, t); watcher.armL.rotation.x = watcher.armR.rotation.x = -1.2;
  });
  // 打台球的
  const t3 = snookerTables[3];
  const cueGuy = addNPC({ shirt: 0x2a2a2a, pants: 0x2b3a55 }, t3.cx - 1.25, 0, t3.cz + 0.4, Math.PI / 2, (dt, t) => {
    animIdle(cueGuy, t); cueGuy.body.rotation.x = 0.55; cueGuy.armR.rotation.x = -1.3 + Math.sin(t * 2) * 0.25; cueGuy.armL.rotation.x = -1.4;
  });
  // 篮球场的
  const baller = addNPC({ shirt: 0xffffff, pants: 0xd8343c }, 3, 10, 20, 0, (dt, t) => {
    animIdle(baller, t); baller.armR.rotation.x = -0.6;
    ballNpc.position.set(3 - 0.35, 10.12 + Math.abs(Math.sin(t * 4.2)) * 0.75, 20.25);
  });
  const ballNpc = addMesh(new THREE.SphereGeometry(0.12, 14, 10), mat(0xe2702c), 3, 10.5, 20.3);
}
function swimPose(c, phase, liftToWater) {
  c.body.rotation.x = 1.3;
  c.body.position.set(0, liftToWater, -0.9);
  c.armL.rotation.x = -(phase % (Math.PI * 2));
  c.armR.rotation.x = -((phase + Math.PI) % (Math.PI * 2));
  c.armL.rotation.z = c.armR.rotation.z = 0;
  c.legL.rotation.x = Math.sin(phase * 2.2) * 0.3; c.legR.rotation.x = -Math.sin(phase * 2.2) * 0.3;
}

// ======================================================
//                     粒子 / 音效 / UI
// ======================================================
const PMAX = 400;
const pMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.07, 6, 4), new THREE.MeshBasicMaterial({ color: 0xffffff }), PMAX);
pMesh.frustumCulled = false; scene.add(pMesh);
const parts = [];
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new V3(), _c = new THREE.Color();
for (let i = 0; i < PMAX; i++) { _m.makeScale(0, 0, 0); pMesh.setMatrixAt(i, _m); pMesh.setColorAt(i, _c.set(0xffffff)); }
function burst(pos, n, spd, colors = [0xffffff, 0xd8f4ff], up = 1) {
  for (let i = 0; i < n; i++) {
    if (parts.length >= PMAX) parts.shift();
    const a = Math.random() * Math.PI * 2, r = Math.random() * spd;
    parts.push({ p: pos.clone(), v: new V3(Math.cos(a) * r, rand(0.5, 1) * spd * up, Math.sin(a) * r), life: rand(0.6, 1.2), max: 1.2, s: rand(0.6, 1.6), col: pick(colors) });
  }
}
updaters.push((dt) => {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]; p.v.y -= 9.8 * dt; p.p.addScaledVector(p.v, dt); p.life -= dt;
    if (p.life <= 0) parts.splice(i, 1);
  }
  for (let i = 0; i < PMAX; i++) {
    const p = parts[i];
    if (p) { const k = p.s * clamp(p.life / p.max, 0, 1); _m.compose(p.p, _q, _s.set(k, k, k)); pMesh.setColorAt(i, _c.set(p.col)); }
    else _m.makeScale(0, 0, 0);
    pMesh.setMatrixAt(i, _m);
  }
  pMesh.instanceMatrix.needsUpdate = true; if (pMesh.instanceColor) pMesh.instanceColor.needsUpdate = true;
});

// 音效
let AC = null, master, oceanGain, rushGain, rushFilter;
function noiseBuffer(sec, brown = false) {
  const b = AC.createBuffer(1, AC.sampleRate * sec, AC.sampleRate); const d = b.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; }
  return b;
}
let NB;
function initAudio() {
  if (AC) return;
  try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
  master = AC.createGain(); master.gain.value = 0.7; master.connect(AC.destination);
  NB = noiseBuffer(2);
  const src = AC.createBufferSource(); src.buffer = noiseBuffer(6, true); src.loop = true;
  const lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520;
  oceanGain = AC.createGain(); oceanGain.gain.value = 0.25;
  const lfo = AC.createOscillator(); lfo.frequency.value = 0.11; const lfoG = AC.createGain(); lfoG.gain.value = 0.08;
  lfo.connect(lfoG); lfoG.connect(oceanGain.gain); lfo.start();
  src.connect(lp); lp.connect(oceanGain); oceanGain.connect(master); src.start();
  const r = AC.createBufferSource(); r.buffer = NB; r.loop = true;
  rushFilter = AC.createBiquadFilter(); rushFilter.type = 'bandpass'; rushFilter.frequency.value = 600; rushFilter.Q.value = 0.7;
  rushGain = AC.createGain(); rushGain.gain.value = 0;
  r.connect(rushFilter); rushFilter.connect(rushGain); rushGain.connect(master); r.start();
}
function env(node, t0, a, peak, d) { node.gain.setValueAtTime(0.0001, t0); node.gain.exponentialRampToValueAtTime(peak, t0 + a); node.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d); }
function tone(type, f0, f1, dur, vol, delay = 0) {
  if (!AC) return; const t = AC.currentTime + delay;
  const o = AC.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
  const g = AC.createGain(); env(g, t, 0.005, vol, dur); o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
}
function noise(fType, f0, f1, dur, vol, q = 0.8, delay = 0) {
  if (!AC) return; const t = AC.currentTime + delay;
  const s = AC.createBufferSource(); s.buffer = NB; s.playbackRate.value = rand(0.85, 1.15);
  const f = AC.createBiquadFilter(); f.type = fType; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = AC.createGain(); env(g, t, 0.01, vol, dur); s.connect(f); f.connect(g); g.connect(master); s.start(t); s.stop(t + dur + 0.05);
}
function sfx(name) {
  if (!AC) return;
  const v = rand(0.92, 1.08);
  switch (name) {
    case 'splash': noise('bandpass', 1400 * v, 260, 0.8, 0.7, 0.6); noise('lowpass', 500, 120, 0.5, 0.5); break;
    case 'bigsplash': noise('bandpass', 1800 * v, 200, 1.3, 0.9, 0.5); noise('lowpass', 400, 80, 0.9, 0.7); break;
    case 'swish': noise('highpass', 3000, 1800, 0.28, 0.35, 0.5); tone('sine', 900, 1400, 0.25, 0.12, 0.05); break;
    case 'rim': tone('triangle', 520 * v, 500, 0.35, 0.35); tone('triangle', 790 * v, 760, 0.3, 0.2); break;
    case 'board': tone('sine', 170 * v, 90, 0.18, 0.5); noise('lowpass', 900, 200, 0.12, 0.3); break;
    case 'bounce': tone('sine', 150 * v, 65, 0.14, 0.55); break;
    case 'cheer': for (let i = 0; i < 4; i++) noise('bandpass', rand(900, 1800), rand(700, 1500), 1.2, 0.18, 1.5, i * 0.06); tone('square', 660, 660, 0.08, 0.05, 0.05); tone('square', 880, 880, 0.12, 0.05, 0.14); break;
    case 'ui': tone('sine', 620 * v, 960, 0.09, 0.18); break;
    case 'gulp': tone('sine', 320, 170, 0.12, 0.35); tone('sine', 300, 160, 0.12, 0.35, 0.22); break;
    case 'burp': tone('sawtooth', 95, 62, 0.55, 0.22); noise('lowpass', 300, 120, 0.5, 0.25); break;
    case 'hit': tone('square', 880 * v, 1320, 0.07, 0.12); break;
    case 'miss': tone('square', 240, 180, 0.12, 0.08); break;
    case 'clack': tone('sine', 2400 * v, 1800, 0.05, 0.35); noise('highpass', 4000, 3000, 0.04, 0.2); break;
    case 'pot': tone('sine', 320 * v, 140, 0.25, 0.35); noise('lowpass', 700, 150, 0.2, 0.3, 0.7, 0.05); break;
    case 'cushion': tone('sine', 220 * v, 120, 0.08, 0.2); break;
    case 'jump': tone('sine', 280, 420, 0.1, 0.08); break;
    case 'step': noise('lowpass', 500, 300, 0.05, 0.05); break;
    case 'whistle': tone('sine', 1800, 2300, 0.2, 0.1); tone('sine', 2300, 1700, 0.25, 0.1, 0.2); break;
    case 'pop': tone('sine', 500 * v, 1400, 0.06, 0.25); break;
    case 'chime': [523, 659, 784, 1046].forEach((f, i) => tone('triangle', f, f, 0.35, 0.16, i * 0.09)); break;
    case 'snore': tone('sawtooth', 70, 55, 0.9, 0.1); break;
    case 'wind': noise('bandpass', 400, 900, 2.5, 0.35, 0.4); break;
  }
}
function setRush(vol, freq) {
  if (!AC) return;
  rushGain.gain.setTargetAtTime(vol, AC.currentTime, 0.08);
  rushFilter.frequency.setTargetAtTime(freq, AC.currentTime, 0.08);
}

// 打卡清单
const TASKS = [
  ['swim', '在泳池游一会儿'], ['slide', '坐一次高空滑梯'], ['surf', '冲浪坚持 10 秒'], ['hoop', '投进一个篮球'],
  ['snooker', '在球房打进一颗球'], ['drink', '在酒吧喝一杯'], ['eat', '在餐厅吃一顿'], ['game', '在电竞室打一局'],
  ['sleep', '回客房睡一觉'], ['bow', '去船头吹吹风'],
];
let done = {};
try { done = JSON.parse(localStorage.getItem('cruise-done') || '{}'); } catch (e) { done = {}; }
function renderTodo() {
  const ul = $('todo'); ul.innerHTML = '';
  let n = 0;
  for (const [k, label] of TASKS) {
    const li = document.createElement('li'); if (done[k]) { li.className = 'done'; n++; }
    li.innerHTML = `<i>${done[k] ? '✓' : ''}</i><span>${label}</span>`; ul.appendChild(li);
  }
  $('cnt').textContent = `${n}/${TASKS.length}`;
  return n;
}
function check(k) {
  if (done[k]) return;
  done[k] = true;
  try { localStorage.setItem('cruise-done', JSON.stringify(done)); } catch (e) {}
  const n = renderTodo();
  sfx('chime');
  const label = TASKS.find((t) => t[0] === k)[1];
  setTimeout(() => toast(`✅ 打卡：${label}`), 900);
  if (n === TASKS.length) setTimeout(() => {
    $('banner').classList.remove('hidden'); sfx('cheer');
    burst(player.pos.clone().add(new V3(0, 2, 0)), 120, 6, [0xff5a7a, 0xffd166, 0x39e6ff, 0x7cff6b]);
    setTimeout(() => $('banner').classList.add('hidden'), 6000);
  }, 2600);
}
let toastTimer = 0;
function toast(msg, sec = 2.6) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); toastTimer = sec; }
let promptText = '';
function setPrompt(key, text) {
  const s = text ? `${key}|${text}` : '';
  if (s === promptText) return; promptText = s;
  const el = $('prompt');
  if (!text) { el.style.opacity = 0; return; }
  el.innerHTML = `<b>${key}</b>${text}`; el.style.opacity = 1;
}
function areaName(p) {
  const { x, y, z } = p;
  if (y > 8.5) {
    if (Math.hypot(x - slideTowerC.x, z - slideTowerC.z) < 5) return ['滑梯塔', '3 层'];
    if (x > -1.5 && z > 12.5 && z < 37.5) return ['篮球场', '3 层'];
    return ['运动甲板', '3 层'];
  }
  if (y > 2.5) {
    if (inPoolRect(p)) return ['泳池', '2 层'];
    if (z > 10) return ['自助餐厅', '2 层'];
    if (z < -29 && x > 0) return ['冲浪池', '2 层'];
    return ['泳池甲板', '2 层'];
  }
  if (z < -44) return ['船尾平台', '1 层'];
  if (z < -28) return ['海风酒吧', '1 层'];
  if (z < -16) return ['海风球房', '1 层'];
  if (z < 6) return ['电竞室', '1 层'];
  if (z < 40) return [Math.abs(x) < 2.1 ? '客房走廊' : '客房', '1 层'];
  return ['船头甲板', '1 层'];
}
const isIndoor = (p) => (p.y < 2.5 && p.z > -44 && p.z < 40) || (p.y >= 2.5 && p.y < 8.5 && p.z > 10);

function renderBuffs() {
  const el = $('buffs'); let h = '';
  if (buffs.speed > 0) h += `<div class="panel">☕ 跑得更快 ${Math.ceil(buffs.speed)}s</div>`;
  if (buffs.jump > 0) h += `<div class="panel">🌊 跳得更高 ${Math.ceil(buffs.jump)}s</div>`;
  el.innerHTML = h;
}

// 菜单
let menuState = null;
function openMenu(title, sub, opts, onClose) {
  $('menuTitle').textContent = title; $('menuSub').textContent = sub;
  const box = $('menuOpts'); box.innerHTML = '';
  opts.forEach((o, i) => {
    const b = document.createElement('button'); b.className = 'opt';
    b.innerHTML = `<kbd>${i + 1}</kbd><div><div class="t">${o.t}</div><div class="d">${o.d}</div></div>`;
    b.onclick = () => chooseMenu(i); box.appendChild(b);
  });
  menuState = { opts, onClose };
  $('menu').classList.remove('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
}
function chooseMenu(i) {
  const m = menuState; if (!m || !m.opts[i]) return;
  $('menu').classList.add('hidden'); menuState = null; sfx('ui'); m.opts[i].fn();
}
function closeMenu() {
  const m = menuState; $('menu').classList.add('hidden'); menuState = null;
  if (m && m.onClose) m.onClose();
}
$('menuClose').onclick = closeMenu;

// ======================================================
//                        输入
// ======================================================
const keys = {};
let mode = 'loading';
const cam = { yaw: Math.PI, pitch: 0.32, dist: 5.5, cur: 5.5, look: new V3() };
addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.repeat) { keys[e.code] = true; return; }
  keys[e.code] = true;
  onKey(e.code);
});
addEventListener('keyup', (e) => { keys[e.code] = false; onKeyUp(e.code); });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

let dragging = false;
canvasEl.addEventListener('mousedown', (e) => {
  if (mode === 'loading') return;
  if (mode === 'hoop') { hoopShoot(); return; }
  dragging = true;
  if ((mode === 'walk' || mode === 'snooker') && !menuState && !document.pointerLockElement) {
    try { const r = canvasEl.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (err) {}
  }
});
addEventListener('mouseup', () => { dragging = false; });
addEventListener('mousemove', (e) => {
  const locked = document.pointerLockElement === canvasEl;
  if (!locked && !dragging) return;
  const dx = e.movementX || 0, dy = e.movementY || 0;
  if (mode === 'walk') {
    cam.yaw -= dx * 0.0028; cam.pitch = clamp(cam.pitch + dy * 0.0024, -0.35, 1.25);
  } else if (mode === 'snooker') {
    snk.aim -= dx * (keys.ShiftLeft || keys.ShiftRight ? 0.0006 : 0.0025);
  }
});
canvasEl.addEventListener('wheel', (e) => { cam.dist = clamp(cam.dist + Math.sign(e.deltaY) * 0.6, 2.2, 11); }, { passive: true });

function onKey(code) {
  if (mode === 'loading') return;
  if (menuState) {
    if (code === 'Escape') closeMenu();
    const n = { Digit1: 0, Digit2: 1, Digit3: 2, Numpad1: 0, Numpad2: 1, Numpad3: 2 }[code];
    if (n !== undefined) chooseMenu(n);
    return;
  }
  if (code === 'KeyN' && keys.ShiftLeft) { night = !night; applyTime(); return; }
  switch (mode) {
    case 'walk':
      if (code === 'KeyE' && currentInteract) currentInteract.action();
      if (code === 'Space') {
        if (player.inWater) climbOut();
        else if (player.onGround) { player.vel.y = buffs.jump > 0 ? 11 : 8.2; player.onGround = false; sfx('jump'); }
      }
      break;
    case 'hoop':
      if (code === 'Space') hoopShoot();
      if (code === 'KeyE' || code === 'Escape') exitHoop();
      break;
    case 'surf':
      if (code === 'Space') surfTrick();
      if (code === 'KeyE' || code === 'Escape') { if (surf.wipe <= 0) { surf.wipe = 0.01; surf.quit = true; } }
      break;
    case 'snooker':
      if (code === 'Space' && snk.ready && !snk.charging) { snk.charging = true; snk.power = 0; }
      if (code === 'KeyR') { rackTable(snk.t); snk.score = 0; toast('重新摆好了球'); }
      if (code === 'KeyE' || code === 'Escape') exitSnooker();
      break;
    case 'arcade':
      if (code === 'Escape') exitArcade();
      break;
  }
}
function onKeyUp(code) {
  if (mode === 'snooker' && code === 'Space' && snk.charging) snookerShoot();
}

// ======================================================
//                        行 走
// ======================================================
const rayc = new THREE.Raycaster();
const DOWN = new V3(0, -1, 0);
const _o = new V3();
function groundAt(x, y, z) {
  rayc.set(_o.set(x, y + 0.75, z), DOWN); rayc.far = 80;
  const h = rayc.intersectObjects(walkables, false);
  return h.length ? h[0].point.y : -100;
}
function collide(p, radius, footY, headY) {
  for (const b of colliders) {
    if (b.max.y <= footY + 0.36 || b.min.y >= headY) continue;
    if (p.x < b.min.x - radius || p.x > b.max.x + radius || p.z < b.min.z - radius || p.z > b.max.z + radius) continue;
    const cx = clamp(p.x, b.min.x, b.max.x), cz = clamp(p.z, b.min.z, b.max.z);
    const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
    if (d2 > radius * radius) continue;
    if (d2 > 1e-8) { const d = Math.sqrt(d2); p.x = cx + dx / d * radius; p.z = cz + dz / d * radius; }
    else {
      const l = p.x - b.min.x, r = b.max.x - p.x, n = p.z - b.min.z, f = b.max.z - p.z, m = Math.min(l, r, n, f);
      if (m === l) p.x = b.min.x - radius; else if (m === r) p.x = b.max.x + radius; else if (m === n) p.z = b.min.z - radius; else p.z = b.max.z + radius;
    }
  }
}
function angleLerp(a, b, t) { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return a + d * t; }

let stepTimer = 0;
function updateWalk(dt, t) {
  const f = new V3(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
  const r = new V3(Math.cos(cam.yaw), 0, -Math.sin(cam.yaw));
  const mv = new V3();
  if (keys.KeyW || keys.ArrowUp) mv.add(f);
  if (keys.KeyS || keys.ArrowDown) mv.sub(f);
  if (keys.KeyD || keys.ArrowRight) mv.add(r);
  if (keys.KeyA || keys.ArrowLeft) mv.sub(r);
  const moving = mv.lengthSq() > 0; if (moving) mv.normalize();
  const inWater = inPoolRect(player.pos) && player.pos.y > 3 && player.pos.y < POOL.water - 0.5;
  player.inWater = inWater;
  if (inWater && !player.wasWater) { sfx('splash'); burst(new V3(player.pos.x, POOL.water, player.pos.z), 40, 3.5); }
  player.wasWater = inWater;
  let speed = inWater ? 2.6 : ((keys.ShiftLeft || keys.ShiftRight) ? 8 : 4.4);
  if (buffs.speed > 0) speed *= 1.55;
  const k = player.onGround || inWater ? 12 : 3;
  player.vel.x = lerp(player.vel.x, mv.x * speed, damp(k, dt));
  player.vel.z = lerp(player.vel.z, mv.z * speed, damp(k, dt));
  player.vel.y -= (inWater ? 8 : 24) * dt;
  player.pos.x += player.vel.x * dt; player.pos.z += player.vel.z * dt;
  collide(player.pos, 0.36, player.pos.y, player.pos.y + 1.8);
  const g = groundAt(player.pos.x, player.pos.y, player.pos.z);
  player.pos.y += player.vel.y * dt;
  if (player.pos.y <= g) { player.pos.y = g; player.vel.y = 0; player.onGround = true; }
  else if (player.onGround && player.vel.y <= 0 && player.pos.y - g < 0.45) { player.pos.y = g; player.vel.y = 0; }
  else player.onGround = false;

  if (player.pos.y < -2) {
    player.pos.copy(SPAWN); player.vel.set(0, 0, 0);
    sfx('bigsplash'); toast('扑通！掉进海里了……救生员把你捞了回来');
  }
  const hs = Math.hypot(player.vel.x, player.vel.z);
  if (hs > 0.3) player.yaw = angleLerp(player.yaw, Math.atan2(player.vel.x, player.vel.z), damp(12, dt));
  P.root.position.copy(player.pos); P.root.rotation.set(0, player.yaw, 0);
  poseReset(P);
  if (inWater) {
    player.swimTime += dt; if (player.swimTime > 3) check('swim');
    if (hs > 0.4) swimPose(P, t * 5, POOL.water - 0.12 - player.pos.y);
    else { P.body.position.y = Math.sin(t * 2) * 0.03; P.armL.rotation.z = 0.9 + Math.sin(t * 3) * 0.3; P.armR.rotation.z = -0.9 - Math.sin(t * 3) * 0.3; }
  } else if (!player.onGround) {
    P.legL.rotation.x = -0.5; P.legR.rotation.x = 0.3; P.armL.rotation.x = -0.8; P.armR.rotation.x = -0.8;
  } else if (hs > 0.3) {
    animWalk(P, dt, hs);
    stepTimer -= dt * hs; if (stepTimer < 0) { stepTimer = 1.6; sfx('step'); }
  } else animIdle(P, t);

  // 互动检测
  currentInteract = null;
  if (inWater) {
    const d = Math.min(player.pos.x - POOL.x1, POOL.x2 - player.pos.x, player.pos.z - POOL.z1, POOL.z2 - player.pos.z);
    setPrompt('空格', d < 1.6 ? '上岸' : '游到池边可以上岸');
    return;
  }
  let best = null, bd = 1e9;
  for (const it of interactables) {
    if (Math.abs(player.pos.y - it.p.y) > 1.6) continue;
    let d;
    if (it.area) { const [x1, x2, z1, z2] = it.area; if (player.pos.x < x1 || player.pos.x > x2 || player.pos.z < z1 || player.pos.z > z2) continue; d = it.r; }
    else { d = Math.hypot(player.pos.x - it.p.x, player.pos.z - it.p.z); if (d > it.r) continue; }
    if (d < bd) { bd = d; best = it; }
  }
  currentInteract = best;
  if (best) setPrompt('E', typeof best.label === 'function' ? best.label() : best.label); else setPrompt('', '');
}
let currentInteract = null;
function addInteract(x, y, z, r, label, action, area) { interactables.push({ p: new V3(x, y, z), r, label, action, area }); }

function climbOut() {
  const p = player.pos;
  const opts = [[p.x - POOL.x1, () => { p.x = POOL.x1 - 0.6; }], [POOL.x2 - p.x, () => { p.x = POOL.x2 + 0.6; }],
    [p.z - POOL.z1, () => { p.z = POOL.z1 - 0.6; }], [POOL.z2 - p.z, () => { p.z = POOL.z2 + 0.6; }]];
  opts.sort((a, b) => a[0] - b[0]);
  if (opts[0][0] > 1.6) return;
  opts[0][1](); p.y = 5; player.vel.set(0, 0, 0); player.inWater = false; player.wasWater = false; sfx('splash');
}

function followCam(dt, targetY = 1.55) {
  const target = new V3(player.pos.x, player.pos.y + (player.inWater ? 1.1 : targetY), player.pos.z);
  const cp = Math.cos(cam.pitch);
  const dir = new V3(Math.sin(cam.yaw) * cp, Math.sin(cam.pitch), Math.cos(cam.yaw) * cp);
  let d = cam.dist;
  for (const oy of [0, 0.35, -0.35]) {
    const o = target.clone().add(new V3(0, oy, 0));
    rayc.set(o, dir); rayc.far = cam.dist + 0.3;
    const hits = rayc.intersectObjects(camBlockers, false);
    if (hits.length) d = Math.min(d, Math.max(0.35, hits[0].distance - 0.3));
  }
  cam.cur = d < cam.cur ? d : lerp(cam.cur, d, damp(4, dt));
  camera.position.copy(target).addScaledVector(dir, cam.cur);
  camera.lookAt(target); cam.look.copy(target);
  P.root.visible = cam.cur > 0.75;
}
function smoothCam(pos, look, dt, k = 6) {
  camera.position.lerp(pos, damp(k, dt)); cam.look.lerp(look, damp(k, dt)); camera.lookAt(cam.look);
}

// ======================================================
//                     各个项目
// ======================================================
// ---- 滑梯 ----
const slide = { s: 0, v: 0, wait: 0 };
function startSlide() {
  mode = 'slide'; slide.s = 0; slide.v = 2; slide.wait = 1.4; setPrompt('', '');
  toast('3、2、1……冲！', 1.4); sfx('whistle');
}
function updateSlide(dt, t) {
  if (slide.wait > 0) slide.wait -= dt;
  else {
    const tan = slideCurve.getTangentAt(Math.min(slide.s, 1));
    slide.v += (-tan.y * 9.8 * 0.95 - slide.v * 0.05) * dt;
    slide.v = clamp(slide.v, 3, 17);
    slide.s += slide.v * dt / slideLen;
  }
  const s = Math.min(slide.s, 1);
  const p = slideCurve.getPointAt(s), tan = slideCurve.getTangentAt(s);
  poseReset(P);
  P.root.position.copy(p).add(new V3(0, -0.72, 0));
  P.root.lookAt(P.root.position.clone().add(tan));
  P.body.rotation.x = -1.2; P.armL.rotation.x = P.armR.rotation.x = -2.9;
  P.root.visible = true;
  setRush(slide.wait > 0 ? 0 : clamp(slide.v * 0.03, 0, 0.5), 300 + slide.v * 70);
  const flat = new V3(tan.x, 0, tan.z).normalize();
  const cp = slide.wait > 0 ? p.clone().addScaledVector(flat, -5).add(new V3(0, 3, 0)) : p.clone().addScaledVector(tan, -4.2).add(new V3(0, 1.5, 0));
  smoothCam(cp, p.clone().addScaledVector(tan, 3), dt, 9);
  if (slide.s >= 1) {
    setRush(0, 300);
    mode = 'walk'; poseReset(P);
    player.pos.set(p.x - 0.5, POOL.bottom, p.z); player.vel.set(-2, 0, 0);
    player.inWater = true; player.wasWater = true;
    sfx('bigsplash'); burst(new V3(p.x, POOL.water, p.z), 90, 6);
    cam.yaw = Math.PI / 2; cam.pitch = 0.35;
    check('slide'); toast('哗——！刺激！');
  }
}

// ---- 冲浪 ----
const surf = { t: 0, lean: 0, tricks: 0, trick: 0, wipe: 0, ph: [0, 0, 0], best: 0, quit: false };
let surfBoard, miniRefs = {};
function startSurf() {
  mode = 'surf'; setPrompt('', '');
  Object.assign(surf, { t: 0, lean: 0, tricks: 0, trick: 0, wipe: 0, quit: false, ph: [rand(0, 6), rand(0, 6), rand(0, 6)] });
  if (!surfBoard) {
    surfBoard = new THREE.Group();
    const b = addMesh(new THREE.BoxGeometry(1.5, 0.07, 0.48), mat(0xffd166), 0, 0, 0, { parent: surfBoard });
    addMesh(new THREE.BoxGeometry(1.4, 0.075, 0.08), mat(0xff5a7a), 0, 0.002, 0, { parent: surfBoard, cast: false });
    scene.add(surfBoard);
  }
  surfBoard.visible = true;
  showMini(`<div class="row"><span>坚持 <b id="sT">0.0</b> 秒</span><span>得分 <b id="sS">0</b></span><span>最高 <b>${surf.best}</b></span></div>
    <div class="meter"><div class="warn" style="left:0;width:12%"></div><div class="warn" style="right:0;width:12%"></div>
    <div class="zone" style="left:32%;width:36%"></div><div class="needle" id="sN" style="left:50%"></div></div>
    <div class="hint">A / D 把白色指针拉回中间，别碰到两边红区 · 空格 做花式动作 +100 · E 下来</div>`);
  miniRefs = { t: $('sT'), s: $('sS'), n: $('sN') };
  setRush(0.18, 900);
}
function surfTrick() {
  if (surf.wipe > 0 || surf.trick > 0) return;
  surf.trick = 0.75; surf.lean += rand(-0.25, 0.25); sfx('pop');
}
function updateSurf(dt, t) {
  let x, z;
  if (surf.wipe > 0) {
    surf.wipe -= dt;
    P.body.rotation.x += 9 * dt; P.root.position.z -= 5 * dt; P.root.position.y = surfY(P.root.position.z) + 0.4;
    surfBoard.position.z -= 7 * dt; surfBoard.rotation.z += 6 * dt;
    if (surf.wipe <= 0) endSurf();
  } else {
    surf.t += dt;
    const diff = 0.35 + surf.t * 0.045;
    const [a, b, c] = surf.ph;
    const nz = Math.sin(surf.t * 1.7 + a) * 0.6 + Math.sin(surf.t * 2.9 + b) * 0.4 + Math.sin(surf.t * 0.7 + c) * 0.5;
    const input = ((keys.KeyD || keys.ArrowRight) ? 1 : 0) - ((keys.KeyA || keys.ArrowLeft) ? 1 : 0);
    surf.lean += (surf.lean * 0.7 + nz * diff * 0.8 + input * 2.4) * dt;
    if (surf.trick > 0) {
      surf.trick -= dt;
      if (surf.trick <= 0) { surf.tricks++; sfx('cheer'); toast('漂亮的转身！+100', 1.2); }
    }
    if (Math.abs(surf.lean) > 1) {
      surf.wipe = 1.4; sfx('bigsplash');
      burst(P.root.position.clone().add(new V3(0, 0.5, 0)), 70, 5);
    }
    x = 6.5 + Math.sin(surf.t * 0.8) * 3.2; z = -33.6 + Math.sin(surf.t * 0.55) * 1.4;
    poseReset(P);
    P.root.position.set(x, surfY(z) + 0.1, z);
    P.root.rotation.set(0, surf.trick > 0 ? (1 - surf.trick / 0.75) * Math.PI * 2 : 0, 0);
    P.body.rotation.z = -surf.lean * 0.55;
    P.legL.rotation.z = 0.28; P.legR.rotation.z = -0.28; P.legL.rotation.x = -0.25; P.legR.rotation.x = -0.25;
    P.body.position.y = -0.12;
    P.armL.rotation.z = 1.25 + surf.lean * 0.3; P.armR.rotation.z = -1.25 + surf.lean * 0.3;
    surfBoard.position.set(x, surfY(z) + 0.1, z); surfBoard.rotation.set(-Math.atan2(1.9, 11.5), 0, -surf.lean * 0.15);
    if (Math.random() < 0.5) burst(new V3(x + rand(-0.7, 0.7), surfY(z) + 0.1, z + 0.2), 1, 1.5);
    const score = Math.floor(surf.t * 10) + surf.tricks * 100;
    miniRefs.t.textContent = surf.t.toFixed(1); miniRefs.s.textContent = score;
    miniRefs.n.style.left = `${clamp((surf.lean + 1) / 2, 0, 1) * 100}%`;
  }
  P.root.visible = true;
  const rp = P.root.position;
  smoothCam(new V3(6.5 + (rp.x - 6.5) * 0.5, 8.1, -27.0), new V3(rp.x, rp.y + 0.9, rp.z), dt, 5);
}
function endSurf() {
  const score = Math.floor(surf.t * 10) + surf.tricks * 100;
  surf.best = Math.max(surf.best, score);
  if (surf.t >= 10) check('surf');
  toast(surf.quit ? `下来了 · 坚持 ${surf.t.toFixed(1)} 秒，得分 ${score}` : `摔进水里啦！坚持 ${surf.t.toFixed(1)} 秒，得分 ${score}${surf.t < 10 ? '（坚持 10 秒才算打卡）' : ''}`, 3.2);
  surfBoard.visible = false; hideMini(); setRush(0, 300);
  mode = 'walk'; poseReset(P);
  player.pos.set(6.5, 5, -28.6); player.vel.set(0, 0, 0); cam.yaw = 0; cam.pitch = 0.3;
}

// ---- 投篮 ----
const hoop = { h: null, phase: 0, ball: null, ready: true, score: 0, streak: 0, shots: 0, start: new V3() };
let ballMesh;
function enterHoop() {
  const p = player.pos;
  const h = HOOPS.reduce((a, b) => (a.rim.distanceTo(p) < b.rim.distanceTo(p) ? a : b));
  const d = Math.hypot(h.rim.x - p.x, h.rim.z - p.z);
  if (d < 2.5) { toast('离篮筐太近啦，往后退几步再投'); return; }
  mode = 'hoop'; hoop.h = h; hoop.ready = true; hoop.phase = 0; setPrompt('', '');
  player.yaw = Math.atan2(h.rim.x - p.x, h.rim.z - p.z);
  if (!ballMesh) {
    const tex = canvasTex(128, 64, (g, w, hh) => { g.fillStyle = '#e2702c'; g.fillRect(0, 0, w, hh); g.strokeStyle = '#3a1a08'; g.lineWidth = 3; for (const x of [0, 32, 64, 96]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, hh); g.stroke(); } g.beginPath(); g.moveTo(0, hh / 2); g.lineTo(w, hh / 2); g.stroke(); });
    ballMesh = addMesh(new THREE.SphereGeometry(0.12, 18, 12), new THREE.MeshStandardMaterial({ map: tex }), 0, 0, 0);
  }
  ballMesh.visible = true;
  const pts = d > 6 ? 3 : 2;
  const hw = clamp(0.15 / (0.6 * d), 0.025, 0.12);
  hoop.hw = hw; hoop.dist = d; hoop.pts = pts;
  showMini(`<div class="row"><span>得分 <b id="hS">${hoop.score}</b></span><span>连进 <b id="hK">${hoop.streak}</b></span><span>${d.toFixed(1)} 米 · ${pts} 分球</span></div>
    <div class="meter"><div class="zone" style="left:${(0.5 - hw) * 100}%;width:${hw * 200}%"></div><div class="needle" id="hN"></div></div>
    <div class="hint">按空格或点鼠标出手，白色指针停在绿区就能进 · 离得越远绿区越窄 · E 离开</div>`);
  miniRefs = { s: $('hS'), k: $('hK'), n: $('hN') };
  if (document.pointerLockElement) document.exitPointerLock();
}
function exitHoop() { mode = 'walk'; ballMesh.visible = false; hideMini(); poseReset(P); }
function hoopPower() { return 0.5 - 0.5 * Math.cos(hoop.phase * 3.3); }
function hoopShoot(force) {
  if (mode !== 'hoop' || !hoop.ready) return;
  const pw = typeof force === 'number' ? force : hoopPower();
  const h = hoop.h, p = player.pos;
  const fwd = new V3(Math.sin(player.yaw), 0, Math.cos(player.yaw));
  const S = new V3(p.x, p.y + 2.15, p.z).addScaledVector(fwd, 0.3);
  const dx = h.rim.x - S.x, dz = h.rim.z - S.z, d = Math.hypot(dx, dz), hh = h.rim.y - S.y;
  const th = 52 * Math.PI / 180, c = Math.cos(th);
  const v = Math.sqrt(9.8 * d * d / (2 * c * c * (d * Math.tan(th) - hh)));
  const f = 1 + (pw - 0.5) * 0.3;
  const vel = new V3(dx / d * v * c * f, v * Math.sin(th) * f, dz / d * v * c * f);
  hoop.ball = { p: S, v: vel, prevY: S.y, scored: false, rim: false, age: 0 };
  hoop.ready = false; hoop.shots++;
  sfx('pop');
}
function hoopScored() {
  const b = hoop.ball; if (b.scored) return; b.scored = true;
  hoop.score += hoop.pts; hoop.streak++;
  sfx('swish'); setTimeout(() => sfx('cheer'), 150);
  burst(hoop.h.rim.clone().add(new V3(0, -0.3, 0)), 40, 3, [0xff5a7a, 0xffd166, 0x39e6ff, 0x7cff6b]);
  toast(hoop.pts === 3 ? `三分命中！+3${hoop.streak > 1 ? ` · 连进 ${hoop.streak}` : ''}` : `空心入网！+2${hoop.streak > 1 ? ` · 连进 ${hoop.streak}` : ''}`, 1.6);
  check('hoop');
}
function updateHoop(dt, t) {
  hoop.phase += dt;
  const h = hoop.h, p = player.pos;
  poseReset(P);
  P.root.position.copy(p); P.root.rotation.set(0, player.yaw, 0);
  const fwd = new V3(Math.sin(player.yaw), 0, Math.cos(player.yaw));
  if (hoop.ready) {
    P.armL.rotation.x = P.armR.rotation.x = -2.5; P.legL.rotation.x = P.legR.rotation.x = -0.1;
    ballMesh.position.set(p.x, p.y + 2.15, p.z).addScaledVector(fwd, 0.3);
    miniRefs.n.style.left = `${hoopPower() * 100}%`;
  } else {
    P.armL.rotation.x = P.armR.rotation.x = -2.9;
    const b = hoop.ball; b.age += dt;
    const n = 6, sdt = dt / n;
    for (let i = 0; i < n; i++) {
      b.v.y -= 9.8 * sdt; b.p.addScaledVector(b.v, sdt);
      const rel = h.s * (b.p.z - h.board);
      if (rel > -0.12 && rel < 0.3 && Math.abs(b.p.x - 6) < 0.9 && b.p.y > 12.9 && b.p.y < 13.95 && h.s * b.v.z > 0) {
        b.p.z = h.board - h.s * 0.12; b.v.z *= -0.55; b.v.x *= 0.8; sfx('board');
      }
      if (b.prevY > RIM_Y && b.p.y <= RIM_Y && b.v.y < 0) {
        const ddx = b.p.x - h.rim.x, ddz = b.p.z - h.rim.z, dd = Math.hypot(ddx, ddz);
        if (dd < 0.15) { hoopScored(); b.v.x *= 0.25; b.v.z *= 0.25; }
        else if (dd < 0.36) {
          if (dd < 0.25 && !b.rim && Math.random() < 0.45) { sfx('rim'); hoopScored(); b.v.multiplyScalar(0.25); b.p.x = lerp(b.p.x, h.rim.x, 0.7); b.p.z = lerp(b.p.z, h.rim.z, 0.7); }
          else { const nx = ddx / dd, nz = ddz / dd; b.v.y = Math.abs(b.v.y) * 0.45 + 0.6; b.v.x = nx * 2 + b.v.x * 0.2; b.v.z = nz * 2 + b.v.z * 0.2; b.p.y = RIM_Y + 0.01; b.rim = true; sfx('rim'); }
        }
      }
      b.prevY = b.p.y;
      if (b.p.y < 10.12) { b.p.y = 10.12; if (Math.abs(b.v.y) > 1) sfx('bounce'); b.v.y = -b.v.y * 0.62; b.v.x *= 0.8; b.v.z *= 0.8; }
    }
    ballMesh.position.copy(b.p);
    ballMesh.rotation.x += dt * 8;
    if (b.age > 2.4) {
      if (!b.scored) { hoop.streak = 0; toast(pick(['差一点！', '打铁了……', '再来一次！']), 1.2); }
      hoop.ready = true; hoop.phase = 0;
      miniRefs.s.textContent = hoop.score; miniRefs.k.textContent = hoop.streak;
    }
  }
  const right = new V3(fwd.z, 0, -fwd.x);
  smoothCam(p.clone().addScaledVector(fwd, -3.6).addScaledVector(right, -0.9).add(new V3(0, 2.9, 0)), h.rim.clone().add(new V3(0, -0.4, 0)), dt, 6);
}

// ---- 斯诺克 ----
const snk = { t: null, aim: 0, power: 0, charging: false, ready: true, score: 0, foul: false, potted: [], cueStick: null, aimLine: null };
function enterSnooker(t) {
  mode = 'snooker'; snk.t = t; snk.charging = false; snk.power = 0; snk.ready = true; snk.score = 0;
  setPrompt('', '');
  const cue = t.balls[0];
  snk.aim = Math.atan2(-cue.x, -cue.z - TB.L2 * 0.4);
  if (!snk.cueStick) {
    snk.cueStick = new THREE.Group();
    const c = addMesh(new THREE.CylinderGeometry(0.008, 0.016, 1.45, 8), mat(0xe0c48a), 0, 0, -0.78, { parent: snk.cueStick });
    c.rotation.x = Math.PI / 2;
    const tip = addMesh(new THREE.CylinderGeometry(0.009, 0.009, 0.02, 8), mat(0x3a6fd8), 0, 0, -0.05, { parent: snk.cueStick, cast: false });
    tip.rotation.x = Math.PI / 2;
    scene.add(snk.cueStick);
    const lg = new THREE.BufferGeometry().setFromPoints([new V3(), new V3(0, 0, 1)]);
    snk.aimLine = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 }));
    scene.add(snk.aimLine);
  }
  snk.cueStick.visible = snk.aimLine.visible = true;
  P.root.visible = false;
  P.root.position.set(t.cx, 0, t.cz + TB.L2 + 0.6);
  showMini(`<div class="row"><span>得分 <b id="kS">0</b></span><span>剩余红球 <b id="kR">6</b></span><span>力度</span></div>
    <div class="meter"><div class="zone" id="kP" style="left:0;width:0%;background:linear-gradient(90deg,#5fe0a0,#ffd166,#ff6b6b)"></div></div>
    <div class="hint">A / D 或鼠标瞄准（按住 Shift 微调）· 按住空格蓄力，松开出杆 · 红球 1 分，黑球 7 分 · R 重新摆球 · E 离开</div>`);
  miniRefs = { s: $('kS'), r: $('kR'), p: $('kP') };
  updateSnookerHud();
}
function exitSnooker() {
  mode = 'walk'; snk.cueStick.visible = snk.aimLine.visible = false; hideMini(); P.root.visible = true;
  if (document.pointerLockElement) document.exitPointerLock();
}
function updateSnookerHud() {
  miniRefs.s.textContent = snk.score;
  miniRefs.r.textContent = snk.t.balls.filter((b) => b.kind === 'red' && b.alive).length;
}
function snookerShoot() {
  snk.charging = false;
  if (!snk.ready) return;
  const cue = snk.t.balls[0];
  const sp = 0.35 + snk.power * 3.4;
  cue.vx = Math.sin(snk.aim) * sp; cue.vz = Math.cos(snk.aim) * sp;
  snk.ready = false; snk.shotPots = 0; snk.foul = false; snk.shotAnim = 0.12;
  sfx('clack');
}
function snookerPhysics(dt) {
  const t = snk.t, balls = t.balls, r = BALL_R;
  const n = 10, h = dt / n;
  for (let s = 0; s < n; s++) {
    for (const b of balls) {
      if (!b.alive) continue;
      const sp = Math.hypot(b.vx, b.vz);
      if (sp > 0) { const ns = Math.max(0, sp - 0.5 * h); b.vx *= ns / sp; b.vz *= ns / sp; }
      b.x += b.vx * h; b.z += b.vz * h;
      for (const [px, pz] of t.pockets) {
        if (Math.hypot(b.x - px, b.z - pz) < 0.085) { potBall(b); break; }
      }
      if (!b.alive) continue;
      if (Math.abs(b.x) > TB.W2 - r) { b.x = Math.sign(b.x) * (TB.W2 - r); b.vx *= -0.78; if (Math.abs(b.vx) > 0.15) sfx('cushion'); }
      if (Math.abs(b.z) > TB.L2 - r) { b.z = Math.sign(b.z) * (TB.L2 - r); b.vz *= -0.78; if (Math.abs(b.vz) > 0.15) sfx('cushion'); }
    }
    for (let i = 0; i < balls.length; i++) for (let j = i + 1; j < balls.length; j++) {
      const a = balls[i], b = balls[j]; if (!a.alive || !b.alive) continue;
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
      if (d >= 2 * r || d < 1e-6) continue;
      const nx = dx / d, nz = dz / d;
      const rel = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
      const ov = (2 * r - d) / 2;
      a.x -= nx * ov; a.z -= nz * ov; b.x += nx * ov; b.z += nz * ov;
      if (rel > 0) {
        const imp = rel * 0.97;
        a.vx -= imp * nx; a.vz -= imp * nz; b.vx += imp * nx; b.vz += imp * nz;
        if (rel > 0.08) sfx('clack');
      }
    }
  }
  for (const b of balls) if (b.alive) {
    b.mesh.position.set(b.x, TB.top + r, b.z);
    b.mesh.rotation.x += b.vz * dt / r; b.mesh.rotation.z -= b.vx * dt / r;
  }
}
function potBall(b) {
  b.alive = false; b.vx = b.vz = 0; b.mesh.visible = false; sfx('pot');
  if (b.kind === 'cue') { snk.foul = true; return; }
  snk.score += b.pts; snk.shotPots++;
  toast(b.kind === 'black' ? '黑球进袋！+7' : '红球进袋！+1', 1.4);
  check('snooker');
  updateSnookerHud();
}
function updateSnooker(dt) {
  const t = snk.t, cue = t.balls[0];
  snookerPhysics(dt);
  const moving = t.balls.some((b) => b.alive && Math.hypot(b.vx, b.vz) > 0.003);
  if (!moving && !snk.ready) {
    for (const b of t.balls) { b.vx = b.vz = 0; }
    snk.ready = true;
    const reds = t.balls.filter((b) => b.kind === 'red' && b.alive).length;
    const black = t.balls.find((b) => b.kind === 'black');
    if (snk.foul) {
      snk.score = Math.max(0, snk.score - 4);
      cue.alive = true; cue.mesh.visible = true; cue.x = 0.18; cue.z = TB.L2 * 0.7;
      toast('白球落袋，犯规 -4');
    }
    if (!black.alive && reds > 0) { black.alive = true; black.mesh.visible = true; black.x = 0; black.z = -TB.L2 * 0.78; toast('黑球放回原位'); }
    if (!black.alive && reds === 0) { toast(`清台！总分 ${snk.score}`, 3); sfx('cheer'); setTimeout(() => { if (snk.t === t) rackTable(t); }, 1200); }
    updateSnookerHud();
  }
  const turn = (keys.KeyA || keys.ArrowLeft ? 1 : 0) - (keys.KeyD || keys.ArrowRight ? 1 : 0);
  snk.aim += turn * dt * ((keys.ShiftLeft || keys.ShiftRight) ? 0.25 : 1.3);
  if (snk.charging) snk.power = Math.min(1, snk.power + dt * 0.8);
  miniRefs.p.style.width = `${snk.power * 100}%`;
  const dir = new V3(Math.sin(snk.aim), 0, Math.cos(snk.aim));
  const cueW = new V3(t.cx + cue.x, TB.top + BALL_R, t.cz + cue.z);
  // 球杆
  if (snk.shotAnim > 0) snk.shotAnim -= dt;
  const back = snk.ready ? 0.06 + snk.power * 0.3 : 0.02;
  snk.cueStick.visible = snk.ready || snk.shotAnim > 0;
  snk.cueStick.position.copy(cueW).addScaledVector(dir, -back - BALL_R).add(new V3(0, 0.03, 0));
  snk.cueStick.lookAt(snk.cueStick.position.clone().add(dir));
  snk.cueStick.rotateX(-0.06);
  // 瞄准线
  snk.aimLine.visible = snk.ready && cue.alive;
  if (snk.aimLine.visible) {
    let best = 3;
    for (const b of t.balls) {
      if (b === cue || !b.alive) continue;
      const ox = b.x - cue.x, oz = b.z - cue.z;
      const proj = ox * dir.x + oz * dir.z; if (proj <= 0) continue;
      const perp2 = ox * ox + oz * oz - proj * proj, rr = (2 * BALL_R) ** 2;
      if (perp2 < rr) best = Math.min(best, proj - Math.sqrt(rr - perp2));
    }
    const lim = (v, d, bound) => (d > 1e-6 ? (bound - v) / d : d < -1e-6 ? (-bound - v) / d : 9);
    best = Math.min(best, lim(cue.x, dir.x, TB.W2 - BALL_R), lim(cue.z, dir.z, TB.L2 - BALL_R));
    const pos = snk.aimLine.geometry.attributes.position;
    pos.setXYZ(0, cueW.x, cueW.y, cueW.z);
    pos.setXYZ(1, cueW.x + dir.x * best, cueW.y, cueW.z + dir.z * best);
    pos.needsUpdate = true; snk.aimLine.geometry.computeBoundingSphere();
  }
  const camPos = cueW.clone().addScaledVector(dir, -1.35).add(new V3(0, 0.75, 0));
  smoothCam(camPos, cueW.clone().addScaledVector(dir, 0.7), dt, 7);
}

// ---- 酒吧 ----
let cupMesh;
function sitAt(seat, yaw, seatTop) {
  mode = 'sit'; setPrompt('', '');
  poseReset(P); poseSit(P);
  P.root.position.set(seat.x, seatTop - 0.86, seat.z); P.root.rotation.set(0, yaw, 0); P.root.visible = true;
  player.yaw = yaw;
  sitCam.seat = seat.clone(); sitCam.yaw = yaw; sitCam.top = seatTop;
}
const sitCam = { seat: new V3(), yaw: 0, top: 0 };
const sitTask = { t: 0, total: 0, onTick: null, onDone: null };
function standUp(at) {
  mode = 'walk'; poseReset(P);
  player.pos.copy(at); player.vel.set(0, 0, 0); P.root.visible = true;
  cam.yaw = player.yaw + Math.PI;
}
function openBar() {
  const p = player.pos;
  const st = barStools.reduce((a, b) => (a.distanceTo(p) < b.distanceTo(p) ? a : b));
  sitAt(st, -Math.PI / 2, 0.8);
  sitTask.onDone = null; sitTask.total = 0;
  openMenu('海风酒吧', '调酒师：想喝点什么？（全部无酒精特调）', [
    { t: '浓缩咖啡', d: '30 秒内跑得更快', fn: () => drink(0x4a2c17, () => { buffs.speed = 30; toast('☕ 精神百倍！30 秒内跑得更快'); }) },
    { t: '蓝色海洋', d: '30 秒内跳得更高', fn: () => drink(0x2f9be0, () => { buffs.jump = 30; toast('🌊 浑身轻飘飘！30 秒内跳得更高'); }) },
    { t: '冰镇可乐', d: '气泡超足……', fn: () => drink(0x3a1a0c, () => { sfx('burp'); toast('嗝～～～（旁边的人都看过来了）'); }) },
  ], () => standUp(new V3(st.x + 1.0, 0, st.z)));
  sitTask.stool = st;
}
function drink(color, after) {
  if (!cupMesh) {
    cupMesh = new THREE.Group();
    addMesh(new THREE.CylinderGeometry(0.05, 0.04, 0.14, 12), new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 }), 0, 0, 0, { parent: cupMesh, cast: false });
    cupMesh.liquid = addMesh(new THREE.CylinderGeometry(0.045, 0.036, 0.1, 12), mat(color), 0, -0.015, 0, { parent: cupMesh, cast: false });
    P.armR.add(cupMesh); cupMesh.position.set(0, -0.66, 0.06);
  }
  cupMesh.liquid.material.color.set(color);
  cupMesh.visible = true;
  sitTask.t = 0; sitTask.total = 2.2;
  sitTask.onTick = (k) => { P.armR.rotation.x = k < 0.25 ? -0.4 - k * 6 : -1.9 + Math.sin(k * 12) * 0.05; if (k > 0.3 && k < 0.33) sfx('gulp'); };
  sitTask.onDone = () => { cupMesh.visible = false; check('drink'); after(); const st = sitTask.stool; standUp(new V3(st.x + 1.0, 0, st.z)); };
}

// ---- 餐厅 ----
let plateGroup;
function openBuffet() {
  const dish = (name, build) => ({ t: name.t, d: name.d, fn: () => eat(build) });
  openMenu('海风自助餐厅', '厨师：今天的招牌，挑一样吧！', [
    dish({ t: '香煎牛排', d: '配西兰花和土豆泥' }, (g) => {
      addMesh(new THREE.BoxGeometry(0.22, 0.05, 0.15), mat(0x6b3a1e), 0, 0.03, 0, { parent: g });
      for (let i = 0; i < 3; i++) addMesh(new THREE.SphereGeometry(0.035, 8, 6), mat(0x3e9a4f), 0.13, 0.03, -0.06 + i * 0.06, { parent: g });
      addMesh(new THREE.SphereGeometry(0.05, 8, 6), mat(0xf3e3b5), -0.12, 0.03, 0.04, { parent: g });
    }),
    dish({ t: '寿司拼盘', d: '三文鱼、玉子、金枪鱼' }, (g) => {
      for (let i = 0; i < 6; i++) {
        addMesh(new THREE.CylinderGeometry(0.03, 0.03, 0.04, 10), M.white, -0.13 + i * 0.052, 0.025, 0, { parent: g });
        addMesh(new THREE.BoxGeometry(0.045, 0.012, 0.065), mat([0xff8a5c, 0xffd166, 0xc0392b][i % 3]), -0.13 + i * 0.052, 0.05, 0, { parent: g });
      }
    }),
    dish({ t: '海鲜意面', d: '虾仁、蛤蜊、番茄酱' }, (g) => {
      const s = addMesh(new THREE.SphereGeometry(0.12, 12, 8), mat(0xf2c66b), 0, 0.0, 0, { parent: g }); s.scale.y = 0.35;
      for (let i = 0; i < 4; i++) { const t = addMesh(new THREE.TorusGeometry(0.025, 0.01, 6, 10, Math.PI * 1.3), mat(0xff7f50), Math.cos(i) * 0.07, 0.05, Math.sin(i) * 0.07, { parent: g }); t.rotation.x = Math.PI / 2; }
    }),
  ]);
}
function eat(build) {
  sitAt(dining.chair, dining.yaw, 5.53);
  if (plateGroup) scene.remove(plateGroup);
  plateGroup = new THREE.Group(); plateGroup.position.copy(dining.plate); scene.add(plateGroup);
  addMesh(new THREE.CylinderGeometry(0.2, 0.16, 0.02, 20), M.white, 0, 0, 0, { parent: plateGroup });
  const food = new THREE.Group(); plateGroup.add(food); build(food);
  sitTask.t = 0; sitTask.total = 4.5;
  sitTask.onTick = (k) => {
    P.armR.rotation.x = -0.9 + Math.sin(k * 30) * 0.35; P.armL.rotation.x = -0.6;
    food.scale.setScalar(Math.max(0.05, 1 - k * 1.1));
    if (Math.floor(k * 30) % 7 === 0 && Math.random() < 0.08) sfx('pop');
  };
  sitTask.onDone = () => { scene.remove(plateGroup); plateGroup = null; check('eat'); toast('吃饱啦，好满足！'); standUp(new V3(dining.chair.x + 1.4, 5, dining.chair.z + 0.4)); };
}
function updateSit(dt, t) {
  if (sitTask.total > 0) {
    sitTask.t += dt;
    const k = sitTask.t / sitTask.total;
    if (sitTask.onTick) sitTask.onTick(k);
    if (k >= 1) { sitTask.total = 0; const f = sitTask.onDone; sitTask.onDone = null; sitTask.onTick = null; if (f) f(); return; }
  }
  const fwd = new V3(Math.sin(sitCam.yaw), 0, Math.cos(sitCam.yaw));
  const right = new V3(fwd.z, 0, -fwd.x);
  const base = new V3(sitCam.seat.x, sitCam.top, sitCam.seat.z);
  smoothCam(base.clone().addScaledVector(fwd, -1.5).addScaledVector(right, -1.3).add(new V3(0, 1.75, 0)), base.clone().addScaledVector(fwd, 1.0).add(new V3(0, 0.2, 0)), dt, 5);
}

// ---- 电竞 ----
const AR = { c: $('arcadeCanvas'), g: null, running: false, t: 0, score: 0, combo: 0, targets: [], spawn: 0, best: 0, fx: [], seat: null, played: false };
AR.g = AR.c.getContext('2d');
function enterArcade(s) {
  sitAt(s.seat, s.yaw, 0.6);
  mode = 'arcade'; AR.seat = s;
  $('arcade').classList.remove('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  arcadeStart();
}
function exitArcade() {
  $('arcade').classList.add('hidden'); AR.running = false;
  standUp(new V3(AR.seat.seat.x + 1.0, 0, AR.seat.seat.z + 0.4));
}
function arcadeStart() { Object.assign(AR, { running: true, t: 20, score: 0, combo: 0, targets: [], spawn: 0.3, fx: [] }); sfx('ui'); }
$('arcadeAgain').onclick = arcadeStart;
$('arcadeQuit').onclick = exitArcade;
AR.c.addEventListener('mousedown', (e) => {
  if (!AR.running) return;
  const r = AR.c.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width * AR.c.width, y = (e.clientY - r.top) / r.height * AR.c.height;
  let hit = -1;
  AR.targets.forEach((tg, i) => { if (Math.hypot(tg.x - x, tg.y - y) < tg.r + 6) hit = i; });
  if (hit >= 0) {
    const tg = AR.targets[hit]; AR.targets.splice(hit, 1);
    AR.combo++; const gain = 100 + AR.combo * 10; AR.score += gain;
    AR.fx.push({ x: tg.x, y: tg.y, t: 0.5, txt: `+${gain}`, col: tg.col });
    sfx('hit');
  } else { AR.combo = 0; sfx('miss'); AR.fx.push({ x, y, t: 0.4, txt: 'MISS', col: '#ff6b6b' }); }
});
function updateArcade(dt) {
  const g = AR.g, W = AR.c.width, H = AR.c.height;
  if (AR.running) {
    AR.t -= dt; AR.spawn -= dt;
    if (AR.spawn <= 0) {
      AR.spawn = Math.max(0.3, 0.62 - (20 - AR.t) * 0.014);
      AR.targets.push({ x: rand(60, W - 60), y: rand(90, H - 50), life: 1.35, max: 1.35, r: 34, col: pick(['#ff4fd8', '#39e6ff', '#ffe14f', '#7cff6b']) });
    }
    for (let i = AR.targets.length - 1; i >= 0; i--) {
      const tg = AR.targets[i]; tg.life -= dt; tg.r = 10 + 28 * Math.sqrt(Math.max(tg.life, 0) / tg.max);
      if (tg.life <= 0) { AR.targets.splice(i, 1); AR.combo = 0; }
    }
    if (AR.t <= 0) {
      AR.running = false; AR.t = 0; AR.targets = [];
      AR.best = Math.max(AR.best, AR.score); check('game'); sfx('chime');
    }
  }
  const gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, '#120a2a'); gr.addColorStop(1, '#2a0f3f');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(160,110,255,.15)'; g.lineWidth = 1;
  for (let x = 0; x < W; x += 40) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
  for (let y = 0; y < H; y += 40) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  for (const tg of AR.targets) {
    g.shadowColor = tg.col; g.shadowBlur = 18; g.strokeStyle = tg.col; g.lineWidth = 5;
    g.beginPath(); g.arc(tg.x, tg.y, tg.r, 0, 7); g.stroke();
    g.lineWidth = 3; g.beginPath(); g.arc(tg.x, tg.y, tg.r * 0.45, 0, 7); g.stroke();
    g.fillStyle = tg.col; g.beginPath(); g.arc(tg.x, tg.y, 4, 0, 7); g.fill();
  }
  g.shadowBlur = 0;
  for (let i = AR.fx.length - 1; i >= 0; i--) {
    const f = AR.fx[i]; f.t -= dt; f.y -= dt * 40;
    g.globalAlpha = clamp(f.t * 2.5, 0, 1); g.fillStyle = f.col; g.font = `bold 22px ${FONT}`; g.textAlign = 'center'; g.fillText(f.txt, f.x, f.y);
    if (f.t <= 0) AR.fx.splice(i, 1);
  }
  g.globalAlpha = 1; g.textAlign = 'left'; g.fillStyle = '#e9e2ff'; g.font = `bold 20px ${FONT}`;
  g.fillText(`剩余 ${AR.t.toFixed(1)} 秒`, 18, 34);
  g.textAlign = 'center'; g.fillText(`得分 ${AR.score}`, W / 2, 34);
  g.textAlign = 'right'; g.fillText(`连击 ×${AR.combo}`, W - 18, 34);
  if (!AR.running) {
    g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, 0, W, H);
    g.textAlign = 'center'; g.fillStyle = '#ffffff'; g.font = `bold 44px ${FONT}`;
    g.fillText(`本局得分 ${AR.score}`, W / 2, H / 2 - 10);
    g.font = `20px ${FONT}`; g.fillStyle = '#cdbfff';
    g.fillText(`最高 ${AR.best} · 点「再来一局」继续`, W / 2, H / 2 + 34);
  } else if (AR.t > 18.5) {
    g.textAlign = 'center'; g.fillStyle = '#ffffff'; g.font = `bold 26px ${FONT}`;
    g.fillText('靶子出现就点它！越快连击分越高', W / 2, H - 24);
  }
  // 屏幕后面的角色动作
  P.armL.rotation.x = -1.25 + Math.sin(performance.now() / 60) * 0.03; P.armR.rotation.x = -1.25 + Math.cos(performance.now() / 70) * 0.05;
  const s = AR.seat.seat;
  smoothCam(new V3(s.x + 0.9, 1.7, s.z + 1.6), new V3(s.x, 1.0, s.z - 1), dt, 5);
}

// ---- 客房 ----
let night = false;
const sleep = { t: 0, b: null, switched: false };
function goSleep(b) {
  mode = 'sleep'; setPrompt('', ''); sleep.t = 0; sleep.b = b; sleep.switched = false;
  poseReset(P);
  P.root.position.set(b.bed.x - b.side * 0.9, 0.62, b.bed.z); P.root.rotation.set(0, -b.side * Math.PI / 2, 0);
  P.body.rotation.x = -Math.PI / 2;
  $('fade').style.opacity = 1; sfx('snore');
}
function updateSleep(dt) {
  sleep.t += dt;
  const b = sleep.b;
  smoothCam(new V3(b.stand.x, 2.6, b.stand.z + 2.2), new V3(b.bed.x, 0.7, b.bed.z), dt, 4);
  if (sleep.t > 1.4 && !sleep.switched) { sleep.switched = true; night = !night; applyTime(); sfx('snore'); }
  if (sleep.t > 2.4) $('fade').style.opacity = 0;
  if (sleep.t > 3.0) {
    check('sleep');
    toast(night ? '一觉睡到晚上 · 甲板上的灯都亮了 🌙' : '早上好！阳光正好 ☀️', 3);
    player.yaw = b.side > 0 ? -Math.PI / 2 : Math.PI / 2;
    standUp(b.stand.clone());
  }
}

// ---- 船头 ----
const bowS = { t: 0 };
function goBow() {
  mode = 'bow'; setPrompt('', ''); bowS.t = 0;
  player.pos.set(0, 0, 66.6); player.yaw = 0;
  poseReset(P); P.root.position.copy(player.pos); P.root.rotation.set(0, 0, 0); P.root.visible = true;
  sfx('wind');
}
function updateBow(dt, t) {
  bowS.t += dt;
  const k = clamp(bowS.t / 0.8, 0, 1);
  P.armL.rotation.z = 1.45 * k; P.armR.rotation.z = -1.45 * k;
  P.head.rotation.x = -0.15 * k;
  const a = -0.9 + bowS.t * 0.22;
  smoothCam(new V3(Math.sin(a) * 6, 2.4 + bowS.t * 0.2, 66.6 + Math.cos(a) * 6), new V3(0, 1.6, 66.6), dt, 3);
  if (bowS.t > 1 && bowS.t < 1.05) toast('海风扑面而来～', 2.5);
  if (bowS.t > 6) { check('bow'); player.yaw = Math.PI; standUp(new V3(0, 0, 64.5)); }
}

// ---- UI 小面板 ----
function showMini(html) { const m = $('mini'); m.innerHTML = html; m.classList.remove('hidden'); }
function hideMini() { $('mini').classList.add('hidden'); }

// ======================================================
//                     互动点注册
// ======================================================
function registerInteracts() {
  addInteract(slideTowerC.x, 10, slideTowerC.z, 3.6, '爬上滑梯塔，滑下去', startSlide);
  addInteract(6.5, 5, -29.3, 2.4, '上冲浪板', startSurf);
  addInteract(6, 10, 25, 1, '投篮', enterHoop, [-1, 13, 13, 37]);
  addInteract(-8.6, 0, -36.5, 2.6, '在吧台坐下点饮料', openBar, [-9.3, -7.3, -41.5, -31.5]);
  addInteract(0, 5, 35, 3.2, '去自助餐台取餐', openBuffet);
  for (const s of pcSeats) if (!s.taken) addInteract(s.seat.x, 0, s.seat.z, 1.2, '坐下打一局电竞', () => enterArcade(s));
  for (const b of beds) addInteract(b.bed.x, 0, b.bed.z, 2.6, () => (night ? '睡到天亮' : '睡一觉（醒来就是晚上）'), () => goSleep(b));
  for (const t of snookerTables) addInteract(t.cx, 0, t.cz, 2.9, '打一局斯诺克', () => enterSnooker(t));
  addInteract(0, 0, 66, 3.2, '站上船头，张开双臂', goBow);
}

// ======================================================
//                     日夜切换
// ======================================================
const deckLamps = [];
function applyTime() {
  const N = night;
  skyU.uTop.value.set(N ? 0x050b1e : 0x2f86d6);
  skyU.uHorizon.value.set(N ? 0x1a2848 : 0xcbe7f6);
  const d = N ? MOON : SUN_DAY;
  skyU.uSunDir.value.copy(d); skyU.uSunColor.value.set(N ? 0xc9d6ff : 0xffe2b0); skyU.uSunSharp.value = N ? 1500 : 900;
  sun.position.copy(d).multiplyScalar(220); sun.target.position.set(0, 0, 0);
  sun.intensity = N ? 0.35 : 2.8; sun.color.set(N ? 0x9fb4ff : 0xfff0d8);
  hemi.intensity = N ? 0.4 : 1.25; hemi.color.set(N ? 0x5a6c9c : 0xdff2ff); hemi.groundColor.set(N ? 0x101522 : 0x5b6670);
  scene.fog.color.set(N ? 0x16213b : 0xcbe7f6);
  oceanU.uDeep.value.set(N ? 0x021020 : 0x0a4a73); oceanU.uSky.value.set(N ? 0x1b2a4c : 0x8cc6e8);
  oceanU.uFogColor.value.copy(scene.fog.color); oceanU.uSunDir.value.copy(d); oceanU.uSunColor.value.set(N ? 0x6f7fb0 : 0xfff1d0);
  oceanU.uFoam.value = N ? 0.3 : 1;
  M.window.emissive.set(N ? 0xffc46b : 0x0c2236); M.window.emissiveIntensity = N ? 1.3 : 1;
  M.bulb.emissiveIntensity = N ? 3.5 : 0.4;
  poolU.uNight.value = N ? 1 : 0;
  stars.visible = N;
  cloudMat.color.set(N ? 0x6a7590 : 0xffffff);
  for (const l of deckLamps) l.intensity = N ? 40 : 0;
  renderer.toneMappingExposure = N ? 1.15 : 1.0;
}

// ======================================================
//                        主循环
// ======================================================
buildHull();
buildDeck1();
buildBar();
buildSnookerRoom();
buildEsports();
buildCabins();
buildDeck2();
buildRestaurant();
buildSurf();
buildDeck3();
buildNPCs();
registerInteracts();
applyTime();
renderTodo();

const clock = new THREE.Clock();
let time = 0, locTimer = 0;
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.1);
  time += dt;
  oceanU.uTime.value = time; poolU.uTime.value = time;
  if (buffs.speed > 0) buffs.speed -= dt;
  if (buffs.jump > 0) buffs.jump -= dt;
  if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) $('toast').classList.remove('show'); }

  switch (mode) {
    case 'loading': {
      const a = time * 0.06;
      camera.position.set(Math.sin(a) * 95, 38, Math.cos(a) * 95 - 5);
      camera.lookAt(0, 4, 0);
      break;
    }
    case 'walk': {
      const n = Math.ceil(dt / 0.025);
      for (let i = 0; i < n; i++) updateWalk(dt / n, time);
      followCam(dt); break;
    }
    case 'slide': updateSlide(dt, time); break;
    case 'surf': updateSurf(dt, time); break;
    case 'hoop': updateHoop(dt, time); break;
    case 'snooker': updateSnooker(dt); break;
    case 'sit': updateSit(dt, time); break;
    case 'arcade': updateArcade(dt); break;
    case 'sleep': updateSleep(dt); break;
    case 'bow': updateBow(dt, time); break;
  }
  if (mode !== 'walk' && mode !== 'loading') setPrompt('', '');
  for (const n of npcs) n.update(dt, time);
  for (const u of updaters) u(dt, time);
  sky.position.copy(camera.position); stars.position.copy(camera.position);

  locTimer -= dt;
  if (locTimer <= 0 && mode !== 'loading') {
    locTimer = 0.25;
    const p = mode === 'walk' ? player.pos : P.root.position;
    const [a, b] = areaName(p);
    $('loc').innerHTML = `📍 ${a}<small>${b}</small>`;
    renderBuffs();
    if (AC) oceanGain.gain.setTargetAtTime(isIndoor(p) ? 0.06 : 0.25, AC.currentTime, 0.5);
  }
  renderer.render(scene, camera);
}
loop();

const go = $('go');
go.disabled = false; go.textContent = '点击登船';
go.onclick = () => {
  $('start').classList.add('hidden');
  $('loc').classList.remove('hidden'); $('checklist').classList.remove('hidden');
  initAudio();
  mode = 'walk';
  player.yaw = 0; cam.yaw = Math.PI;
  toast('欢迎登上海风号！按 E 和周围的东西互动', 3.5);
  try { const r = canvasEl.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) {}
};

// 调试用
window.__cruise = {
  player, cam, renderer, snk, hoop, hoopShoot, enterSnooker: (i) => enterSnooker(snookerTables[i]), startSlide, startSurf, enterHoop, openBar, openBuffet, enterArcade: () => enterArcade(pcSeats[0]), goSleep: (i) => goSleep(beds[i]), goBow, teleport: (x, y, z) => { player.pos.set(x, y, z); player.vel.set(0, 0, 0); },
  get mode() { return mode; }, setNight: (v) => { night = v; applyTime(); }, check, done, keys,
  start: () => go.onclick(),
};

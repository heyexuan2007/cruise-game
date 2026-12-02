// ============================================================
//  areas/snooker.js —— 海风球房（1 层）：4 张标准斯诺克球台 + 单人练习局
//   球台局部坐标：u = 长边方向（-u 开球区 baulk，+u 顶库/黑球端），v = 短边方向（+v = 从开球端看向顶库时的右手边）
//   球台组 rotation.y = -π/2：世界 x = cx - v，世界 z = cz + u
// ============================================================
import {
  THREE, V3, scene, camera, renderer, clamp, lerp, damp, easeInOut, addBox, addMesh, addCollider, floorPlane,
  canvasTex, pLight, pbr, mat, loadGLTF, modelPath, addInteract, registerMode, setMode, getMode, onUpdate, onNight,
  HIGH, IS_TOUCH, FONT, smoothCam, camLook, scaleUV, boxGeo, planeGeo, world, rand, movingCollider, canvasEl,
} from '../core.js';
import { ROOMS, POOL_SOFFIT, CEIL } from '../layout.js';
import { player, actions, avatar, followCam, cam } from '../player.js';
import { toast, showMini, hideMini, check, setPrompt, $, openMenu as uiOpenMenu, isMenuOpen, closeMenu } from '../ui.js';
import { sfx, hit } from '../audio.js';
import { keys, rebuildTouchButtons, input, lockMouse } from '../input.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------------- 尺寸（米） ----------------
const R = 0.02625, DIA = R * 2;                 // 球直径 52.5 mm
const HA = 3.569 / 2, HB = 1.778 / 2;           // 台面半长 / 半宽
const CW = 0.048;                                // 库边（胶条）宽
const RW = 0.088;                                // 木框台边宽
const AO = HA + CW + RW, BO = HB + CW + RW;      // 外框半长 / 半宽
const BED = 0.835;                               // 台呢面高度
const RAIL_TOP = BED + 0.042;                    // 台边顶面
// 台灯灯罩底面高度（11-27 用户要求挂高：原来台面上 1.05 m，挡第一人称 / 俯看的视线；现在台面上 1.88 m，
// 球台都在泳池下面的低天花（POOL_SOFFIT y=3.3，木格梁底约 3.17）范围里，灯罩顶 ≈ 2.88，吊杆够得着天花）
const CANOPY_Y = BED + 1.88;
const BAULK_U = -HA + 0.737, D_R = 0.292;        // 开球线 / D 区半径
// 斯诺克袋口：库边鼻线到袋口顺着一段圆弧（“牙口”圆角，半径 rj）拐进袋里，再接上袋口大圆（圆心 H 在袋轴上、半径 rw：
// 台边开口、皮革包边、落袋孔都是这个圆）。W = 两边牙口之间最窄处的宽度（真斯诺克台：底袋约 86 mm、中袋约 105 mm）。
// 中袋比底袋宽，但袋口大圆更往里缩、牙口更圆，斜着进中袋的球会被牙口弹出来——和真台一样“中袋吃直球”。
const POCKET_SPEC = { corner: { W: 0.086, rj: 0.04, rw: 0.062 }, middle: { W: 0.105, rj: 0.03, rw: 0.058 } };
const NET_BOTTOM = 0.50;
const SPOTS = { 2: [BAULK_U, D_R], 3: [BAULK_U, -D_R], 4: [BAULK_U, 0], 5: [0, 0], 6: [HA / 2, 0], 7: [HA - 0.324, 0] };
const COLOUR_ID = { 2: 16, 3: 17, 4: 18, 5: 19, 6: 20, 7: 21 };
const NAME = { 1: '红球', 2: '黄球', 3: '绿球', 4: '咖啡球', 5: '蓝球', 6: '粉球', 7: '黑球' };
const BALL_COL = { 0: 0xf4efe2, 1: 0xa8121c, 2: 0xf2c200, 3: 0x0b6e34, 4: 0x5a3018, 5: 0x1242ad, 6: 0xf07ca0, 7: 0x0b0b0b };
const valueOf = (id) => (id === 0 ? 0 : id <= 15 ? 1 : id - 14);
const isRed = (id) => id >= 1 && id <= 15;

/** 库边鼻线（过 K、沿 d 走向袋口，nm = 指向库边里面）末端的牙口：圆角圆心 C 与袋口大圆 (H, rw) 外切 */
function jawEnd(K, d, nm, rj, H, rw) {
  const qx = K[0] + nm[0] * rj - H[0], qy = K[1] + nm[1] * rj - H[1];
  const b = qx * d[0] + qy * d[1], c = qx * qx + qy * qy - (rw + rj) * (rw + rj), disc = Math.max(0, b * b - c);
  const t = -b - Math.sqrt(disc);
  const C = [K[0] + d[0] * t + nm[0] * rj, K[1] + d[1] * t + nm[1] * rj];
  const N = [K[0] + d[0] * t, K[1] + d[1] * t];                                       // 鼻线上的切点
  const k = rj / (rw + rj), T = [C[0] + (H[0] - C[0]) * k, C[1] + (H[1] - C[1]) * k]; // 牙口圆弧和袋口大圆的切点
  // 袋口大圆和库边背线（鼻线往里 CW）的交点
  const q2x = K[0] + nm[0] * CW - H[0], q2y = K[1] + nm[1] * CW - H[1];
  const b2 = q2x * d[0] + q2y * d[1], c2 = q2x * q2x + q2y * q2y - rw * rw, l2 = -b2 - Math.sqrt(Math.max(0, b2 * b2 - c2));
  const B = [K[0] + nm[0] * CW + d[0] * l2, K[1] + nm[1] * CW + d[1] * l2];
  return { C, N, T, B, rj, d, nm };
}
/** 解一个袋：袋口大圆往袋里放多深，最窄处才正好是 W（二分） */
function solvePocket(K, ax, ends, sp, corner) {
  let lo = -0.06, hi = 0.25, J = null, H = null;
  for (let i = 0; i < 50; i++) {
    const s = (lo + hi) / 2; H = [K[0] + ax[0] * s, K[1] + ax[1] * s];
    J = ends.map(([d, nm]) => jawEnd(K, d, nm, sp.rj, H, sp.rw));
    const w = Math.hypot(J[0].C[0] - J[1].C[0], J[0].C[1] - J[1].C[1]) - 2 * sp.rj;
    if (w > sp.W) lo = s; else hi = s;
  }
  const mid = [(J[0].C[0] + J[1].C[0]) / 2, (J[0].C[1] + J[1].C[1]) / 2];
  // 皮革包边覆盖的角度：从一边背线交点绕到另一边（走离球台远的那一侧）
  const a0 = Math.atan2(ax[1], ax[0]), aB = Math.atan2(J[0].B[1] - H[1], J[0].B[0] - H[0]);
  let half = Math.abs(aB - a0); while (half > Math.PI) half = Math.abs(half - Math.PI * 2);
  return { corner, ax, mid, w: sp.W, hole: H, hr: sp.rw, drop: sp.rw - 0.006, jaws: J, span: 2 * half };
}
// 6 个袋：ax = 袋轴（指向袋内）、mid = 最窄处中点、w = 最窄宽度、hole / hr = 袋口大圆、drop = 球心进到这个半径以内就落袋、jaws = 两边牙口
const S2 = Math.SQRT1_2;
const POCKETS = [];
for (const su of [-1, 1]) for (const sv of [-1, 1]) {
  POCKETS.push(solvePocket([su * HA, sv * HB], [su * S2, sv * S2], [[[su, 0], [0, sv]], [[0, sv], [su, 0]]], POCKET_SPEC.corner, true));
}
for (const sv of [-1, 1]) POCKETS.push(solvePocket([0, sv * HB], [0, sv], [[[-1, 0], [0, sv]], [[1, 0], [0, sv]]], POCKET_SPEC.middle, false));

// ---------------- 2D 小工具 ----------------
const V2 = (u, v) => new THREE.Vector2(u, -v); // 形状坐标：x = u，y = -v（rotateX(-π/2) 后正好落到 (u, 0, v)）
function rayRect(dx, dy, hx, hy) { return Math.min(Math.abs(dx) > 1e-9 ? hx / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? hy / Math.abs(dy) : Infinity); }
function rayCircle(dx, dy, cx, cy, r) { const b = dx * cx + dy * cy, c = cx * cx + cy * cy - r * r, disc = b * b - c; if (disc < 0) return null; const s = Math.sqrt(disc); return [b - s, b + s]; }
/** 以中心为原点的放射采样轮廓：矩形 ∪ 圆（union）或 矩形 − 圆（cut） */
function radialOutline(hx, hy, circles, mode, n) {
  // 均匀角度采样 + 矩形四个角的精确角度，最后把共线点删掉（直边只剩两端点，圆弧保留够用的点）
  const ths = []; for (let i = 0; i < n; i++) ths.push((i / n) * Math.PI * 2);
  for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) { let a = Math.atan2(sy * hy, sx * hx); if (a < 0) a += Math.PI * 2; ths.push(a); }
  ths.sort((a, b) => a - b);
  const pts = [];
  for (const th of ths) {
    const dx = Math.cos(th), dy = Math.sin(th);
    let t = rayRect(dx, dy, hx, hy);
    for (const [cx, cy, r] of circles) {
      const h = rayCircle(dx, dy, cx, cy, r); if (!h) continue;
      if (mode === 'union') { if (h[0] <= t + 1e-6 && h[1] > t) t = h[1]; }
      else if (h[0] < t && h[1] >= t) t = Math.max(0.01, h[0]);
    }
    pts.push(V2(dx * t, dy * t));
  }
  return simplifyRing(pts, 0.0006);
}
/** 闭合折线简化：偏离弦线 < tol 的点删掉 */
function simplifyRing(pts, tol) {
  const n = pts.length, out = [pts[0]];
  const dev = (p, a, b) => { const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey || 1e-12; const t = clamp(((p.x - a.x) * ex + (p.y - a.y) * ey) / l2, 0, 1); return Math.hypot(a.x + ex * t - p.x, a.y + ey * t - p.y); };
  let a = 0;
  while (a < n - 1) {
    let j = a + 2, ok = a + 1;
    while (j <= n) {
      const B = pts[j % n]; let good = true;
      for (let k = a + 1; k < j; k++) if (dev(pts[k], pts[a], B) > tol) { good = false; break; }
      if (!good) break; ok = j; j++;
    }
    if (ok >= n) break;
    out.push(pts[ok]); a = ok;
  }
  return out;
}

// ---------------- 静态合批：同材质的静态几何烘焙到世界坐标后合成一个网格 ----------------
const BATCH = new Map(); // key → { mat, geos: [], tag }
const _dummy = new THREE.Object3D();
/** 把 geo 按 (父矩阵 × 局部 位置/旋转/缩放) 烘焙后放进 mat 的批次；tag 用来分组（比如灯罩要能整体隐藏） */
function bake(geo, m, parentMatrix, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, order = 'XYZ', tag = '') {
  _dummy.position.set(x, y, z); _dummy.rotation.set(rx, ry, rz, order); _dummy.scale.set(sx, sy, sz); _dummy.updateMatrix();
  const mtx = parentMatrix ? new THREE.Matrix4().multiplyMatrices(parentMatrix, _dummy.matrix) : _dummy.matrix.clone();
  bakeM(geo, m, mtx, tag);
}
function bakeM(geo, m, mtx, tag = '') {
  let g = geo.clone();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  if (!g.attributes.normal) g.computeVertexNormals();
  if (g.index) g = g.toNonIndexed();
  g.applyMatrix4(mtx);
  g.morphAttributes = {};
  const key = m.uuid + '|' + tag;
  if (!BATCH.has(key)) BATCH.set(key, { mat: m, geos: [], tag });
  BATCH.get(key).geos.push(g);
}
function bakeObj(obj, tag = '') {
  // 把一个临时搭好的 Object3D 层级（不加进场景）里的所有网格烘焙进批次
  obj.updateMatrixWorld(true);
  obj.traverse((o) => { if (o.isMesh && !o.isInstancedMesh) bakeM(o.geometry, o.material, o.matrixWorld, tag); });
}
const batchMeshes = {};
const batchByKey = new Map(); // 分几次 flush 时，同材质同 tag 的接到同一个网格上（少一次绘制）
function flushBatches() {
  for (const [key, { mat: m, geos, tag }] of BATCH) {
    const prev = batchByKey.get(key);
    const g = mergeGeometries(prev ? [prev.geometry, ...geos] : geos, false); if (!g) continue;
    for (const x of geos) x.dispose();
    if (prev) { prev.geometry.dispose(); prev.geometry = g; continue; }
    const mesh = new THREE.Mesh(g, m); mesh.castShadow = false; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
    scene.add(mesh); batchByKey.set(key, mesh);
    (batchMeshes[tag] = batchMeshes[tag] || []).push(mesh);
  }
  BATCH.clear();
}
/** 和 bakeM 一样的清理（只留 position/normal/uv、非索引），再乘上矩阵 */
function cleanGeo(geo, mtx) {
  let g = geo.clone();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  if (!g.attributes.normal) g.computeVertexNormals();
  if (g.index) g = g.toNonIndexed();
  g.morphAttributes = {};
  if (mtx) g.applyMatrix4(mtx);
  return g;
}
function roundRectShape(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
/** 形状沿 +y 拉伸（底面在 y=0），带倒角 */
function extrudeUp(shape, depth, bevel = 0, seg = 2, curveSeg = 8) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: seg, curveSegments: curveSeg });
  g.rotateX(-Math.PI / 2); g.translate(0, bevel, 0);
  return g;
}

// ---------------- 库边（物理折线 + 可视形状同源） ----------------
/** 圆弧采样（从 a0 转到 a1，走短的那一边），不含起点 */
function arcPts(cx, cy, r, a0, a1, n, out) {
  let da = a1 - a0; while (da > Math.PI) da -= Math.PI * 2; while (da < -Math.PI) da += Math.PI * 2;
  for (let k = 1; k <= n; k++) { const a = a0 + da * k / n; out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
}
/** 一段牙口：从背线交点 B 沿袋口大圆到切点 T（凹），再沿牙口圆角到鼻线切点 N（凸）；rev = 反过来走 */
function jawChain(p, j, rev) {
  const H = p.hole, pts = [j.B];
  arcPts(H[0], H[1], p.hr, Math.atan2(j.B[1] - H[1], j.B[0] - H[0]), Math.atan2(j.T[1] - H[1], j.T[0] - H[0]), 3, pts);
  arcPts(j.C[0], j.C[1], j.rj, Math.atan2(j.T[1] - j.C[1], j.T[0] - j.C[0]), Math.atan2(j.N[1] - j.C[1], j.N[0] - j.C[0]), 12, pts);
  return rev ? pts.reverse() : pts;
}
/** 6 段库边：每段 = 一个袋的牙口 → 鼻线 → 另一个袋的牙口（库面那一侧的折线）；闭合时沿背线回去 */
function cushionPieces() {
  const P = [];
  const jawOf = (pi, d) => POCKETS[pi].jaws.find((j) => j.d[0] === d[0] && j.d[1] === d[1]);
  const cornerIdx = (su, sv) => (su < 0 ? 0 : 2) + (sv < 0 ? 0 : 1);
  for (const sv of [-1, 1]) for (const su of [-1, 1]) {
    // 长边：底袋（su）牙口 → 中袋牙口
    const ci = cornerIdx(su, sv), mi = 4 + (sv < 0 ? 0 : 1);
    P.push([...jawChain(POCKETS[ci], jawOf(ci, [su, 0]), false), ...jawChain(POCKETS[mi], jawOf(mi, [-su, 0]), true)]);
  }
  for (const su of [-1, 1]) {
    // 短边：sv = -1 的底袋牙口 → sv = +1 的底袋牙口
    const a = cornerIdx(su, -1), b = cornerIdx(su, 1);
    P.push([...jawChain(POCKETS[a], jawOf(a, [0, -1]), false), ...jawChain(POCKETS[b], jawOf(b, [0, 1]), true)]);
  }
  return P;
}
const CUSHIONS = cushionPieces();
const SEGS = []; // [ax, ay, bx, by, 包围盒 minx, miny, maxx, maxy（已外扩一个球半径）]
for (const pts of CUSHIONS) {
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    if (Math.hypot(bx - ax, by - ay) < 1e-6) continue;
    SEGS.push([ax, ay, bx, by, Math.min(ax, bx) - R, Math.min(ay, by) - R, Math.max(ax, bx) + R, Math.max(ay, by) + R]);
  }
}
function segClosest(px, py, s) {
  const dx = s[2] - s[0], dy = s[3] - s[1];
  const t = clamp(((px - s[0]) * dx + (py - s[1]) * dy) / (dx * dx + dy * dy), 0, 1);
  return [s[0] + dx * t, s[1] + dy * t];
}
function minSegDist(px, py) { let m = 9; for (const s of SEGS) { if (px < s[4] - 0.05 || px > s[6] + 0.05 || py < s[5] - 0.05 || py > s[7] + 0.05) continue; const q = segClosest(px, py, s); m = Math.min(m, Math.hypot(px - q[0], py - q[1])); } return m; }

// ---------------- 球台顶面高度（和实际网格一致、偏保守几毫米）：杆 / 架杆从库边、台边、袋角皮革上方过去要用 ----
// extrudeUp(depth, bevel) 的实体从 y=0 到 depth + 2·bevel，侧壁往外鼓 bevel、顶面是原轮廓：
//   库边：BED − 0.004 起，顶面 BED + 0.038，鼻线（侧壁）往台里鼓 4 mm；台边：顶面 RAIL_TOP，内沿往里鼓 8 mm（在库边背上）；
//   袋角皮革：RAIL_TOP − 0.004 起，顶面 RAIL_TOP + 0.010，内外各鼓 4 mm，内侧还有一圈往袋里包下去的皮边
const CUSH_TOP = BED - 0.004 + 0.034 + 0.008, LEATHER_TOP = RAIL_TOP - 0.004 + 0.006 + 0.008;
const RAIL_BULGE = Math.max(0, POCKETS[5].hole[1] + POCKETS[5].hr + 0.045 - BO); // 中袋外侧台边鼓出来的那一点（railOuter）
const POCKET_A = POCKETS.map((p) => Math.atan2(p.ax[1], p.ax[0]));
/** 球台局部 (u, v) 那一竖条上实体的最高点；-1 = 在台框外面 */
const TT_RO = AO - POCKETS[3].hole[0], TT_CU = AO - TT_RO, TT_CV = BO - TT_RO; // 台框外沿四个角是圆角（同 FRAME_RO）
function tableTop(u, v) {
  const au = Math.abs(u), av = Math.abs(v);
  if (au > AO + 0.008 || av > BO + RAIL_BULGE + 0.05) return -1;
  if (au > TT_CU && av > TT_CV && Math.hypot(au - TT_CU, av - TT_CV) > TT_RO + 0.0095) return -1; // 圆角外面（网格最外 8 mm，留 1.5 mm）
  let hole = false;
  if ((au > HA - 0.17 || au < 0.17) && av > HB - 0.17) {
    for (let i = 0; i < 6; i++) {
      const p = POCKETS[i], dx = u - p.hole[0], dy = v - p.hole[1], d2 = dx * dx + dy * dy, lim = p.hr + 0.05;
      if (d2 > lim * lim) continue;
      const d = Math.sqrt(d2), span = p.corner ? POCKETS[3].span : POCKETS[5].span, W = p.corner ? 0.04 : 0.034;
      let da = Math.atan2(dy, dx) - POCKET_A[i]; while (da > Math.PI) da -= Math.PI * 2; while (da < -Math.PI) da += Math.PI * 2;
      if (Math.abs(da) <= span / 2 + 0.1) { // 两端尖角的倒角往外鼓 4 mm
        const k = clamp(da / span + 0.5, 0, 1), w = W * (0.35 + 0.65 * Math.pow(Math.sin(Math.PI * k), 0.45));
        if (d >= p.hr - 0.0125 && d <= p.hr + w + 0.0075) return LEATHER_TOP; // 内侧：皮边往袋里包下去那一圈（顶在 RAIL_TOP + 6 mm）+ 倒角（真实网格外沿最多到 hr + w + 4.5 mm、内沿 hr − 7.3 mm，见 leatherEdge）
      }
      if (d < p.hr - 0.014) hole = true; // 台边内沿的倒角往袋口里鼓 8 mm（袋口圆和库边背线相接的尖角处更多）
    }
  }
  const vOut = au < 0.208 ? BO + RAIL_BULGE * Math.pow(Math.cos(Math.PI * Math.min(au, 0.2) / 0.4), 2) : BO;
  if (av > vOut + 0.013) return -1; // 外沿倒角 8 mm（中袋外鼓包那段斜着，量出来要多 4–5 mm）
  if (!hole && (au >= HA + CW - 0.008 || av >= HB + CW - 0.008)) return RAIL_TOP;
  if (au >= HA - 0.0045 || av >= HB - 0.0045) return CUSH_TOP; // 库边胶条立面在 HA − 4 mm（多留 0.5 mm：正好落在立面上的点也算库边）
  return BED;
}
/** 半径 r 的圆柱截面在 (u, v) 附近：取中心和外侧四点里最高的 */
function topNear(u, v, r) {
  let m = tableTop(u, v);
  if (r > 0) {
    m = Math.max(m, tableTop(u + r, v), tableTop(u - r, v), tableTop(u, v + r), tableTop(u, v - r));
    // 台框四个圆角那里：再沿径向（斜 45°）各取一点（只取上下左右四点时，圆角斜着那一侧会少算约 0.3 r）
    const au = Math.abs(u), av = Math.abs(v);
    if (au > TT_CU - r && av > TT_CV - r) { const d = r * 0.7072; m = Math.max(m, tableTop(u + d, v + d), tableTop(u + d, v - d), tableTop(u - d, v + d), tableTop(u - d, v - d)); }
  }
  return m;
}
/** 杆身半径：离杆头 x 米处（球杆 / 长杆 / 加长把里取最粗的，偏保守） */
const shaftR = (x) => (x < 0.022 ? 0.0049 : Math.min(0.0168, 0.00501 + (x - 0.022) * 0.0097));
const CUE_CLR = 0.003; // 杆身离库边 / 台边 / 皮革至少 3 mm
/**
 * 杆线经过台边时要多高：白球 (bu, bv)、出杆方向 (du, dv) → 沿杆线往后每一处 x（水平距离）要求
 * “杆轴离球心的高度 Δ + x·tanθ ≥ c”。只采样离开台呢中间那块以后的地方（库边 / 台边 / 袋角），横向看杆身截面的五个点。
 */
const PROF_X = new Float64Array(400), PROF_C = new Float64Array(400); let PROF_N = 0, PROF_KEY = '';
const PROF_L = [[0, 1], [0.7, 0.714], [-0.7, 0.714], [1, 0.05], [-1, 0.05]];
function cueProfile(bu, bv, du, dv) {
  const key = bu.toFixed(5) + ',' + bv.toFixed(5) + ',' + du.toFixed(6) + ',' + dv.toFixed(6);
  if (key === PROF_KEY) return PROF_N;
  PROF_KEY = key; PROF_N = 0;
  const lx = -dv, ly = du, base = BED + R;
  for (let x = 0.01; x < 3.6 && PROF_N < 400; ) {
    const u = bu - du * x, v = bv - dv * x, au = Math.abs(u), av = Math.abs(v);
    if (au > AO + 0.06 || av > BO + RAIL_BULGE + 0.06) break;
    const inner = au < HA - 0.035 && av < HB - 0.035 && !(au < 0.2 && av > HB - 0.1);
    if (!inner) {
      const r = shaftR(x); let need = -1;
      for (const [l, dep] of PROF_L) { const tp = tableTop(u + lx * l * r, v + ly * l * r); if (tp > 0) need = Math.max(need, tp + dep * r + CUE_CLR); }
      if (need > 0) { PROF_X[PROF_N] = Math.max(0.005, x - 0.003); PROF_C[PROF_N] = need - base; PROF_N++; } // 记在采样间隔的前端（杆往后越来越高：偏保守）
    }
    x += inner ? 0.02 : 0.003;
  }
  return PROF_N;
}
/** 这条杆线在仰角 tanθ 下，杆轴离球心最少要抬多高（Δ） */
function cueDMin(T) { let m = -1; for (let i = 0; i < PROF_N; i++) m = Math.max(m, PROF_C[i] - PROF_X[i] * T); return m; }
/** 杆轴抬高 Δ 时最少要多大的 tanθ */
function cueTFor(D) { let T = 0; for (let i = 0; i < PROF_N; i++) T = Math.max(T, (PROF_C[i] - D) / PROF_X[i]); return T; }
/**
 * 白球贴库：按真实库边 / 台边 / 皮革的高度定杆的仰角和击球点（真人就是这样：杆尾抬高、桥手架在台边上、打白球上半部分）。
 * 返回 [tanθ, Δ]：Δ = 杆轴在球心上方多高（= ty·0.85R·cosθ）。想要的击球点够得着就照打；稍抬一点杆（≤ 0.1 rad）能保住就抬；
 * 再不行就打高一点（最多 0.75 个最大击球点），还不够才继续抬杆尾
 */
function cueLift(bu, bv, du, dv, T0, dWant) {
  cueProfile(bu, bv, du, dv);
  if (!PROF_N || cueDMin(T0) <= dWant) return [T0, dWant];
  const T1 = cueTFor(dWant);
  if (Math.atan(T1) - Math.atan(T0) <= 0.1) return [T1, dWant];
  const cap = 0.75 * TIP_MAX * 0.85 * R, d0 = cueDMin(T0);
  if (d0 <= cap) return [T0, Math.max(dWant, d0)];
  const D = Math.max(dWant, cap);
  return [Math.max(T0, cueTFor(D)), D];
}

// ---------------- 材质 ----------------
const M = {};
let roomEnv = null;
function makeRoomEnv() {
  // 室内反射环境：暗暖色房间 + 正上方一块长方形灯箱（球上那道方形高光就是它）
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.BoxGeometry(24, 7, 24), new THREE.MeshBasicMaterial({ color: 0x2a211b, side: THREE.BackSide })));
  const fl = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), new THREE.MeshBasicMaterial({ color: 0x0b1220 })); fl.rotation.x = -Math.PI / 2; fl.position.y = -0.85; s.add(fl);
  const lampM = new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 8.2, 7) });
  for (const z of [-1.82, -0.61, 0.61, 1.82]) { const l = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 1.04), lampM); l.rotation.x = Math.PI / 2; l.position.set(0, CANOPY_Y - BED, z); s.add(l); }
  const dim = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.4, 1.1) });
  for (const [x, z] of [[11, 0], [-11, 0], [0, 10], [0, -10]]) { const l = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 2.6), dim); l.rotation.x = Math.PI / 2; l.position.set(x, 2.2, z); s.add(l); }
  const win = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 0.6, 0.75) });
  for (const sx of [-1, 1]) for (const z of [-6, -2, 2, 6]) { const w = new THREE.Mesh(new THREE.PlaneGeometry(2, 1.1), win); w.position.set(sx * 11.9, 1.0, z); w.rotation.y = -sx * Math.PI / 2; s.add(w); }
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(s, 0.02);
  pm.dispose();
  return rt.texture;
}
function physFrom(name, o) {
  // 借 pbr 贴图做 MeshPhysicalMaterial（清漆木 / 皮革）
  const b = pbr(name, { tile: o.tile });
  const m = new THREE.MeshPhysicalMaterial({
    map: o.noMap ? null : b.map, normalMap: b.normalMap, normalScale: new THREE.Vector2(o.ns ?? 0.6, o.ns ?? 0.6), roughnessMap: o.noRough ? null : b.roughnessMap,
    color: o.color ?? 0xffffff, roughness: o.roughness ?? 0.5, metalness: 0, clearcoat: o.clearcoat ?? 0, clearcoatRoughness: o.ccr ?? 0.2,
    envMap: roomEnv, envMapIntensity: o.env ?? 0.8,
  });
  return m;
}
function envify(m, k = 0.6) { m.envMap = roomEnv; m.envMapIntensity = k; m.needsUpdate = true; return m; }
function lin(r, g, b) { return new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace); }

function initMaterials() {
  roomEnv = makeRoomEnv();
  // 桃花心木：用“上漆樱桃木”贴图（没有地板拼缝），压暗偏红
  M.mahogany = physFrom('darkwood', { tile: 0.7, color: lin(0.62, 0.3, 0.22), roughness: 0.4, clearcoat: 0.8, ccr: 0.1, ns: 0.35, env: 0.9 });
  M.mahoganyDark = physFrom('darkwood', { tile: 0.7, color: lin(0.36, 0.16, 0.11), roughness: 0.45, clearcoat: 0.7, ccr: 0.14, ns: 0.35, env: 0.8 });
  M.leather = physFrom('leather', { tile: 0.18, color: lin(0.95, 0.62, 0.38), roughness: 0.55, clearcoat: 0.18, ccr: 0.4, ns: 0.9, env: 0.7 });
  M.leather.side = THREE.DoubleSide;
  const cloth = pbr('fabric', { tile: 0.32, color: lin(0.045, 0.42, 0.1), roughness: 1, normalScale: 0.35 }).clone();
  M.clothEmissiveTex = canvasTex(512, 256, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    g.filter = 'blur(28px)'; g.fillStyle = '#fff'; g.fillRect(w * 0.14, h * 0.22, w * 0.72, h * 0.56);
    g.filter = 'blur(12px)'; g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillRect(w * 0.2, h * 0.3, w * 0.6, h * 0.4);
  });
  M.clothEmissiveTex.repeat.set(1 / (2 * AO), 1 / (2 * BO)); M.clothEmissiveTex.offset.set(0.5, 0.5);
  M.clothEmissiveTex.wrapS = M.clothEmissiveTex.wrapT = THREE.ClampToEdgeWrapping;
  cloth.emissive = lin(0.04, 0.3, 0.075); cloth.emissiveMap = M.clothEmissiveTex; cloth.emissiveIntensity = 1;
  envify(cloth, 0.25);
  M.cloth = cloth;
  const cush = cloth.clone(); cush.emissive = lin(0.02, 0.15, 0.04); cush.emissiveMap = null; M.cushion = cush;
  M.black = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.9, side: THREE.DoubleSide });
  M.brass = new THREE.MeshPhysicalMaterial({ color: 0xc9a050, metalness: 1, roughness: 0.28, clearcoat: 0.3, envMap: roomEnv, envMapIntensity: 1.2 });
  M.canopy = new THREE.MeshPhysicalMaterial({ color: 0x0e2a1d, metalness: 0.55, roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.2, envMap: roomEnv, envMapIntensity: 0.9 });
  M.diffuser = new THREE.MeshBasicMaterial({ color: 0xfff1d8, toneMapped: false });
  M.line = new THREE.MeshBasicMaterial({ color: 0xeef4e6, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  M.netTex = canvasTex(64, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.strokeStyle = '#fff'; g.lineWidth = 5;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(w, h); g.moveTo(w, 0); g.lineTo(0, h); g.stroke();
  });
  M.netTex.repeat.set(14, 7);
  M.net = new THREE.MeshStandardMaterial({ color: 0xf2eee4, map: M.netTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9 });
  M.ball = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.07, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, envMap: roomEnv, envMapIntensity: 1.25 });
  M.shadowTex = canvasTex(64, 64, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(0,0,0,0.85)'); gr.addColorStop(0.45, 'rgba(0,0,0,0.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  M.shadow = new THREE.MeshBasicMaterial({ map: M.shadowTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 });
  // 球杆：一张贴图画出 枪尾胶头 / 乌木杆尾 / 四个尖角镶接 / 白蜡木杆身 / 铜箍 / 蓝色皮头
  M.cueTex = canvasTex(64, 1024, (g, w, h) => {
    const Y = (f) => h - f * h; // f=0 杆尾，f=1 杆头
    g.fillStyle = '#e9cf9c'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(150,105,55,${0.08 + Math.random() * 0.12})`; g.fillRect(Math.random() * w, Y(0.35 + Math.random() * 0.63), 1 + Math.random() * 2, -30 - Math.random() * 90); }
    g.fillStyle = '#1a0f09'; g.fillRect(0, Y(0.4), w, Y(0) - Y(0.4));
    for (let k = 0; k < 4; k++) { const x0 = (k / 4) * w; g.beginPath(); g.moveTo(x0, Y(0.4)); g.lineTo(x0 + w / 8, Y(0.58)); g.lineTo(x0 + w / 4, Y(0.4)); g.closePath(); g.fill(); }
    g.fillStyle = '#c9a050'; g.fillRect(0, Y(0.07), w, 6); g.fillRect(0, Y(0.4), w, 4);
    g.fillStyle = '#080808'; g.fillRect(0, Y(0.022), w, Y(0) - Y(0.022));
    g.fillStyle = '#f3efe6'; g.fillRect(0, Y(0.995), w, Y(0.985) - Y(0.995));
    g.fillStyle = '#2f5fa8'; g.fillRect(0, 0, w, Y(0.995));
  });
  M.cueTex.wrapS = M.cueTex.wrapT = THREE.ClampToEdgeWrapping;
  M.cue = new THREE.MeshPhysicalMaterial({ map: M.cueTex, roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.1, envMap: roomEnv, envMapIntensity: 0.9 });
  M.wallpanel = envify(pbr('wallpanel', { tile: 2.1, color: 0xc89a78, roughness: 0.5, normalScale: 0.8 }).clone(), 1.6);
  M.wallpanel.emissive = lin(0.035, 0.018, 0.01);
  // 上半墙：墨绿色暗纹墙布（canvas 画的大马士革纹，乘在灰泥贴图上）
  const damask = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#2c5a44'; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(150,200,160,0.16)'; g.lineWidth = 3; g.fillStyle = 'rgba(150,200,160,0.10)';
    const motif = (cx, cy, s) => {
      g.beginPath(); g.moveTo(cx, cy - 46 * s);
      g.bezierCurveTo(cx + 34 * s, cy - 20 * s, cx + 30 * s, cy + 24 * s, cx, cy + 46 * s);
      g.bezierCurveTo(cx - 30 * s, cy + 24 * s, cx - 34 * s, cy - 20 * s, cx, cy - 46 * s); g.fill(); g.stroke();
      g.beginPath(); g.arc(cx, cy, 9 * s, 0, 7); g.stroke();
    };
    motif(w / 2, h / 2, 1.2); motif(0, 0, 1.2); motif(w, 0, 1.2); motif(0, h, 1.2); motif(w, h, 1.2);
  });
  damask.repeat.set(1 / 0.7, 1 / 0.7);
  M.green = new THREE.MeshStandardMaterial({ map: damask, color: 0xffffff, roughness: 0.92, envMap: roomEnv, envMapIntensity: 1.3, emissive: lin(0.006, 0.014, 0.01) });
  M.trim = M.mahoganyDark;
  M.carpet = envify(pbr('carpet', { tile: 0.6, color: lin(0.16, 0.2, 0.4), roughness: 1 }).clone(), 0.9);
  M.ceil = envify(pbr('plaster', { tile: 2.5, color: 0xe9dcc6, roughness: 0.95, normalScale: 0.3 }).clone(), 0.8);
  M.ceil.emissive = lin(0.05, 0.042, 0.033);
  M.beam = new THREE.MeshStandardMaterial({ color: 0x3a1c12, roughness: 0.55, envMap: roomEnv, envMapIntensity: 1.0 });
  M.gilt = new THREE.MeshPhysicalMaterial({ color: 0xb8913f, metalness: 0.9, roughness: 0.35, envMap: roomEnv, envMapIntensity: 1 });
  M.glow = new THREE.MeshBasicMaterial({ color: 0xfff0c8, toneMapped: false });
  M.plate = new THREE.MeshPhysicalMaterial({ map: plateTex(), metalness: 0.9, roughness: 0.3, envMap: roomEnv, envMapIntensity: 1.1 });
  M.diffuserM = new THREE.MeshBasicMaterial({ map: diffuserTex(), toneMapped: false });
}

// ---------------- 共享几何 ----------------
const G = {};
function initGeometry() {
  const N = 2880; // 只在建造时采样，简化后点数很少
  const holes = POCKETS.map((p) => [p.hole[0], p.hole[1], p.hr]);
  // 台呢（盖到库边底下，袋口挖空）
  const clothShape = new THREE.Shape(radialOutline(HA + CW + 0.01, HB + CW + 0.01, holes.map(([x, y, r]) => [x, y, r - 0.004]), 'cut', N));
  G.cloth = new THREE.ShapeGeometry(clothShape); G.cloth.rotateX(-Math.PI / 2);
  // 石板（同样在袋口挖空，望进袋里是黑衬和袋网，而不是一块平板）
  G.slab = extrudeUp(new THREE.Shape(radialOutline(HA + CW + 0.01, HB + CW + 0.01, holes, 'cut', N)), 0.045, 0, 1);
  // 木框台边：外轮廓的四个圆角和底袋袋口同心、中袋外侧微微鼓出一点（皮革包边落在木头上），内挖“库边背线矩形 ∪ 袋口大圆”
  const rail = new THREE.Shape(railOuter());
  rail.holes.push(new THREE.Path(radialOutline(HA + CW, HB + CW, holes, 'union', N)));
  G.rail = extrudeUp(rail, 0.03, 0.008, 2, 6);
  // 库边：每段一个形状，顶部倒圆
  G.cushions = mergeGeometries(CUSHIONS.map((pts) => extrudeUp(new THREE.Shape(pts.map((p) => V2(p[0], p[1]))), 0.034, 0.004, 2)));
  // 台身裙板（袋下开缺口让袋网露出来）+ 底部踢脚线
  const notch = POCKETS.map((p) => [p.hole[0], p.hole[1], p.hr + 0.03]);
  G.frieze = extrudeUp(new THREE.Shape(radialOutline(AO - 0.03, BO - 0.03, notch, 'cut', N)), 0.2, 0.016, 2);
  G.plinth = extrudeUp(new THREE.Shape(radialOutline(AO - 0.02, BO - 0.02, notch.map(([x, y, r]) => [x, y, r - 0.01]), 'cut', N)), 0.03, 0.01, 2);
  // 皮革袋角：沿袋孔的一圈弧形皮
  G.leatherC = leatherBand(POCKETS[3], 0.04, POCKETS[3].span);
  G.leatherM = leatherBand(POCKETS[5], 0.034, POCKETS[5].span);
  // 袋内黑衬（短漏斗）+ 白色袋网（圆底网兜）
  const linPts = [[1.0, 0], [0.97, -0.4], [0.9, -0.85], [0.86, -1]].map(([r, y]) => new THREE.Vector2(r, y));
  G.liner = new THREE.LatheGeometry(linPts, 16);
  const netPts = []; for (let i = 0; i <= 9; i++) { const k = i / 9; netPts.push(new THREE.Vector2(Math.max(0.01, 0.92 + 0.14 * Math.sin(k * Math.PI * 0.8) - 0.95 * Math.pow(k, 4)), -k)); }
  G.net = new THREE.LatheGeometry(netPts, 16);
  G.netRing = new THREE.TorusGeometry(1, 0.06, 4, 16); G.netRing.rotateX(Math.PI / 2);
  // 车削桌腿（上方方块 + 大鼓肚 + 车线）
  const prof = [[0.064, 0], [0.072, 0.018], [0.066, 0.04], [0.052, 0.06], [0.058, 0.1], [0.08, 0.17], [0.092, 0.24], [0.086, 0.3], [0.066, 0.36], [0.05, 0.4], [0.06, 0.425], [0.05, 0.445], [0.056, 0.47], [0.074, 0.49], [0.074, 0.51], [0.062, 0.53]];
  const curve = new THREE.SplineCurve(prof.map(([r, y]) => new THREE.Vector2(r, y)));
  const legL = new THREE.LatheGeometry(curve.getPoints(16), 12); scaleUV(legL, 0.5, 0.6); // 32 条腿：16×12 足够圆
  const block = boxGeo(0.17, 0.08, 0.17); block.translate(0, 0.565, 0);
  const ni = (g) => (g.index ? g.toNonIndexed() : g);
  G.leg = mergeGeometries([ni(legL), ni(block)]);
  // 浮雕面板
  G.panel = extrudeUp(roundRectShape(0.6, 0.1, 0.02), 0.006, 0.006, 2); // 用时再缩放
  // 球
  G.ball = new THREE.SphereGeometry(R, 24, 16);
  G.shadow = new THREE.PlaneGeometry(DIA * 1.9, DIA * 1.9); G.shadow.rotateX(-Math.PI / 2);
  // 球杆（杆尾在 z=-1.45，杆头在 z=0）
  // 杆身是分段直线锥度：只取转折点，UV 按长度重算（贴图沿杆身不变形）
  const L = 1.45, rr = (f) => (f < 0.4 ? 0.0148 - f * 0.004 : 0.0132 - (f - 0.4) / 0.6 * 0.0084);
  const cuePts = [[0.0001, 0], [0.0135, 0.0005], [rr(1 / 60), L / 60], [rr(0.4), 0.4 * L], [rr(0.985), 0.985 * L], [0.0049, 0.9851 * L], [0.0047, L - 0.0006], [0.0001, L]].map(([r, y]) => new THREE.Vector2(r, y));
  G.cue = new THREE.LatheGeometry(cuePts, 10);
  { const pa = G.cue.attributes.position, uv = G.cue.attributes.uv; for (let k = 0; k < pa.count; k++) uv.setY(k, pa.getY(k) / L); }
  G.cue.rotateX(Math.PI / 2); G.cue.translate(0, 0, -L);
  // 灯罩
  G.canopy = extrudeUp(roundRectShape(3.0, 0.66, 0.08), 0.12, 0.018, 2, 4);
  const trim = roundRectShape(3.07, 0.73, 0.1); trim.holes.push(roundRectShape(2.99, 0.65, 0.07));
  G.canopyTrim = extrudeUp(trim, 0.018, 0.004, 1, 4);
  G.strip = new THREE.PlaneGeometry(1, 1); G.strip.rotateX(-Math.PI / 2); G.strip.translate(0.5, 0, 0);
  G.dLine = new THREE.RingGeometry(D_R - 0.0016, D_R + 0.0016, 48, 1, Math.PI / 2, Math.PI); G.dLine.rotateX(-Math.PI / 2);
  G.spot = new THREE.CircleGeometry(0.0042, 10); G.spot.rotateX(-Math.PI / 2);
  G.plate = new THREE.PlaneGeometry(0.26, 0.07);
  G.diffuser = new THREE.PlaneGeometry(2.9, 0.56);
}
/** 台边外轮廓（形状坐标）：圆角半径让圆角和底袋袋口大圆同心；长边中间（中袋外）一个平滑的小鼓包 */
function railOuter() {
  const pc = POCKETS[3], RO = AO - pc.hole[0], pm = POCKETS[5];
  const bulge = Math.max(0, pm.hole[1] + pm.hr + 0.045 - BO), BW = 0.2;
  const pts = [];
  const side = (u0, u1, v, n, bump) => { for (let k = 0; k <= n; k++) { const u = u0 + (u1 - u0) * k / n; let vv = v; if (bump && Math.abs(u) < BW) vv += Math.sign(v) * bulge * Math.pow(Math.cos(Math.PI * u / (2 * BW)), 2); pts.push(V2(u, vv)); } };
  const arc = (cu, cv, a0, a1) => { for (let k = 1; k < 10; k++) { const a = a0 + (a1 - a0) * k / 10; pts.push(V2(cu + Math.cos(a) * RO, cv + Math.sin(a) * RO)); } };
  const cu = AO - RO, cv = BO - RO;
  side(-cu, cu, -BO, 40, true); arc(cu, -cv, -Math.PI / 2, 0);
  pts.push(V2(AO, -cv), V2(AO, cv)); arc(cu, cv, 0, Math.PI / 2);
  side(cu, -cu, BO, 40, true); arc(-cu, cv, Math.PI / 2, Math.PI);
  pts.push(V2(-AO, cv), V2(-AO, -cv)); arc(-cu, -cv, Math.PI, Math.PI * 1.5);
  return simplifyRing(pts, 0.0003);
}
function setCanopies(on) { for (const m of batchMeshes.canopy || []) m.visible = on; }
/** 皮革袋角：台边顶面上的一圈弧形厚皮（两端收窄）+ 向袋内包下去的一圈皮边。原点 = 袋孔中心，顶面在 y≈0.012 */
function leatherBand(p, width, span) {
  const a0 = Math.atan2(p.ax[1], p.ax[0]);
  const pts = []; const n = 20;
  for (let i = 0; i <= n; i++) {
    const k = i / n, a = a0 - span / 2 + span * k;
    const w = width * (0.35 + 0.65 * Math.pow(Math.sin(Math.PI * k), 0.45)); // 两端收窄成尖角，像真球台的包皮
    pts.push(V2(Math.cos(a) * (p.hr + w), Math.sin(a) * (p.hr + w)));
  }
  for (let i = n; i >= 0; i--) { const a = a0 - span / 2 + span * i / n; pts.push(V2(Math.cos(a) * (p.hr - 0.003), Math.sin(a) * (p.hr - 0.003))); }
  const top = extrudeUp(new THREE.Shape(pts), 0.006, 0.004, 2, 4);
  // 袋内包边：开口圆柱面（CylinderGeometry 的 θ：x = r·sinθ，z = r·cosθ）
  const h = 0.085, lip = new THREE.CylinderGeometry(p.hr - 0.003, p.hr - 0.006, h, n, 1, true, Math.PI / 2 - a0 - span / 2, span);
  lip.translate(0, 0.01 - h / 2, 0);
  const ni = (g) => (g.index ? g.toNonIndexed() : g);
  const g = mergeGeometries([ni(top), ni(lip)]);
  return g;
}

// ---------------- 球台 ----------------
const TABLES = [];
const LEG_POS = []; for (const u of [-1.45, -0.48, 0.48, 1.45]) for (const v of [-1, 1]) LEG_POS.push([u, v * (BO - 0.115)]);

function buildTable(cx, cz, idx) {
  const grp = new THREE.Group(); grp.position.set(cx, 0, cz); grp.rotation.y = -Math.PI / 2; scene.add(grp);
  grp.updateMatrixWorld(true);
  const W = grp.matrixWorld;
  // 静态部分全部烘焙进全局批次（4 张台同材质合成一个网格）；只有球、球影、瞄准线、球杆留在 grp 里
  const add = (geo, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, order = 'XYZ', tag = '') => bake(geo, m, W, x, y, z, rx, ry, rz, sx, sy, sz, order, tag);
  add(G.cloth, M.cloth, 0, BED, 0);
  add(G.cushions, M.cushion, 0, BED - 0.004, 0);
  add(G.rail, M.mahogany, 0, RAIL_TOP - 0.046, 0);
  add(G.frieze, M.mahogany, 0, 0.6, 0);
  add(G.plinth, M.mahoganyDark, 0, 0.585, 0);
  // 台面下的石板 / 暗处（从袋缺口望进去不是空的）
  add(G.slab, M.black, 0, BED - 0.047, 0);
  // 浮雕面板：长边 4 块 × 2，端头各 1 块
  for (const sv of [-1, 1]) for (const [u0, u1] of [[-1.36, -0.57], [-0.39, -0.1], [0.1, 0.39], [0.57, 1.36]]) {
    add(G.panel, M.mahoganyDark, (u0 + u1) / 2, 0.67, sv * (BO - 0.016), sv * Math.PI / 2, 0, 0, (u1 - u0) / 0.6, 1, 1.05);
  }
  for (const su of [-1, 1]) add(G.panel, M.mahoganyDark, su * (AO - 0.016), 0.67, 0, su * Math.PI / 2, Math.PI / 2, 0, 1.3 / 0.6, 1, 1.05, 'YXZ');
  // 袋：皮革袋角 + 黑衬 + 袋网
  for (const p of POCKETS) {
    const ang = Math.atan2(p.ax[1], p.ax[0]), ref = p.corner ? Math.atan2(POCKETS[3].ax[1], POCKETS[3].ax[0]) : Math.atan2(POCKETS[5].ax[1], POCKETS[5].ax[0]);
    add(p.corner ? G.leatherC : G.leatherM, M.leather, p.hole[0], RAIL_TOP - 0.004, p.hole[1], 0, -(ang - ref), 0);
    add(G.liner, M.black, p.hole[0], BED - 0.03, p.hole[1], 0, 0, 0, p.hr * 0.95, 0.09, p.hr * 0.95);
    add(G.netRing, M.brass, p.hole[0], BED - 0.12, p.hole[1], 0, 0, 0, p.hr * 0.83, p.hr * 0.83, p.hr * 0.83);
    add(G.net, M.net, p.hole[0], BED - 0.12, p.hole[1], 0, 0, 0, p.hr * 0.82, BED - 0.12 - NET_BOTTOM + 0.02, p.hr * 0.82);
  }
  // 线：开球线、D、置球点
  add(G.strip, M.line, BAULK_U, BED + 0.0006, -HB, 0, -Math.PI / 2, 0, 2 * HB, 1, 0.0032);
  add(G.dLine, M.line, BAULK_U, BED + 0.0006, 0);
  for (const k of [5, 6, 7]) add(G.spot, M.line, SPOTS[k][0], BED + 0.0006, SPOTS[k][1]);
  // 铜铭牌（开球端裙板）
  add(G.plate, M.plate, -AO - 0.006, 0.72, 0, 0, -Math.PI / 2, 0);
  // 灯罩：深绿金属罩 + 铜边 + 四格灯片 + 吊杆（tag=canopy：俯视时整体隐藏）
  const CY = CANOPY_Y;
  add(G.canopy, M.canopy, 0, CY, 0, 0, 0, 0, 1, 1, 1, 'XYZ', 'canopy');
  add(G.canopyTrim, M.brass, 0, CY - 0.006, 0, 0, 0, 0, 1, 1, 1, 'XYZ', 'canopy');
  add(G.diffuser, M.diffuserM, 0, CY - 0.001, 0, Math.PI / 2, 0, 0, 1, 1, 1, 'XYZ', 'canopy');
  // 灯罩挡镜头：一个不进场景的简易盒子（第三人称镜头被它挡住时拉近，而不是隔着灯罩看人）
  {
    const px = new THREE.Mesh(G.canopyProxy || (G.canopyProxy = new THREE.BoxGeometry(3.07, 0.16, 0.73)));
    px.matrixAutoUpdate = false; px.matrixWorld.multiplyMatrices(W, new THREE.Matrix4().makeTranslation(0, CY + 0.07, 0));
    world.camBlockers.push(px);
  }
  const YS = POOL_SOFFIT.y - 0.064 - 0.03; // 天花面下方（吊盘中心）
  const rodG = G.rod || (G.rod = new THREE.CylinderGeometry(0.006, 0.006, YS - (CY + 0.16), 6, 1, true));
  const roseG = G.rose || (G.rose = new THREE.CylinderGeometry(0.045, 0.05, 0.03, 16));
  for (const u of [-1.2, 1.2]) for (const v of [-0.22, 0.22]) {
    add(rodG, M.brass, u, (CY + 0.16 + YS) / 2, v, 0, 0, 0, 1, 1, 1, 'XYZ', 'canopy');
    add(roseG, M.brass, u, YS + 0.015, v, 0, 0, 0, 1, 1, 1, 'XYZ', 'canopy');
  }
  // 腿
  for (const [u, v] of LEG_POS) add(G.leg, M.mahogany, u, 0, v);
  // 球
  const inst = new THREE.InstancedMesh(G.ball, M.ball, 22); inst.castShadow = false; inst.receiveShadow = false; inst.frustumCulled = false; grp.add(inst);
  const shd = new THREE.InstancedMesh(G.shadow, M.shadow, 22); shd.frustumCulled = false; grp.add(shd); shd.renderOrder = 1;
  for (let i = 0; i < 22; i++) inst.setColorAt(i, new THREE.Color(BALL_COL[i === 0 ? 0 : isRed(i) ? 1 : valueOf(i)]));
  inst.instanceColor.needsUpdate = true;
  // 碰撞
  addCollider(cx - BO, cx + BO, 0, 1.0, cz - AO, cz + AO);
  const t = {
    idx, cx, cz, grp, inst, shd, balls: [], aim: 0, score: 0, brk: 0, best: 0, pen: 0, phase: 'red', seq: 2, over: false,
    state: 'idle', shot: null, netCount: Array(6).fill(0),
    mode: 'practice', match: null, inHand: true,
  };
  for (let i = 0; i < 22; i++) t.balls.push(newBall(i, true));
  rack(t);
  TABLES.push(t);
  return t;
}
function plateTex() {
  return canvasTex(256, 70, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#e8c878'); gr.addColorStop(0.5, '#b88a38'); gr.addColorStop(1, '#8a6424');
    g.fillStyle = gr; g.fillRect(0, 0, w, h); g.strokeStyle = '#5a3f12'; g.lineWidth = 3; g.strokeRect(5, 5, w - 10, h - 10);
    g.fillStyle = '#3d2a0a'; g.font = `bold 30px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('海风号 · 斯诺克', w / 2, h / 2 + 1);
  });
}
let _diffTex = null;
function diffuserTex() {
  if (_diffTex) return _diffTex;
  _diffTex = canvasTex(512, 96, (g, w, h) => {
    g.fillStyle = '#1a1a14'; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 4; k++) {
      const x = 8 + k * (w - 16) / 4 + 5, ww = (w - 16) / 4 - 10;
      const gr = g.createRadialGradient(x + ww / 2, h / 2, 4, x + ww / 2, h / 2, ww * 0.7);
      gr.addColorStop(0, '#fffaf0'); gr.addColorStop(1, '#f3dcb4'); g.fillStyle = gr; g.fillRect(x, 8, ww, h - 16);
    }
  });
  return _diffTex;
}

// ---------------- 摆球 / 置球 ----------------
function rack(t) {
  const B = t.balls;
  for (const b of B) { b.on = true; b.fall = null; b.vu = b.vv = 0; }
  clearSpin(t);
  B[0].u = BAULK_U - 0.04; B[0].v = 0.13;
  const pinkU = SPOTS[6][0];
  let k = 1; const rowDx = DIA * Math.sqrt(3) / 2 + 0.0004;
  for (let row = 0; row < 5; row++) for (let j = 0; j <= row; j++) {
    const b = B[k++]; b.u = pinkU + DIA + 0.002 + row * rowDx; b.v = (j - row / 2) * (DIA + 0.0004);
  }
  for (let val = 2; val <= 7; val++) { const b = B[COLOUR_ID[val]]; b.u = SPOTS[val][0]; b.v = SPOTS[val][1]; }
  t.score = 0; t.brk = 0; t.pen = 0; t.phase = 'red'; t.seq = 2; t.over = false; t.netCount.fill(0);
  t.inHand = true; // 开球：母球在 D 区里自由摆放
  // 开球瞄准：红球堆右后侧
  const tgt = [pinkU + DIA + 4 * rowDx, 2 * (DIA + 0.0004) + DIA * 0.7];
  t.aim = Math.atan2(tgt[1] - B[0].v, tgt[0] - B[0].u);
  renderBalls(t);
}
function free(t, u, v, except) {
  for (const b of t.balls) if (b.on && !b.fall && b !== except && Math.hypot(b.u - u, b.v - v) < DIA + 0.001) return false;
  return true;
}
function respot(t, b) {
  const val = valueOf(b.id);
  const tryAt = (u, v) => { if (free(t, u, v, b)) { b.u = u; b.v = v; b.on = true; b.fall = null; b.vu = b.vv = 0; return true; } return false; };
  if (tryAt(SPOTS[val][0], SPOTS[val][1])) return;
  for (let k = 7; k >= 2; k--) if (tryAt(SPOTS[k][0], SPOTS[k][1])) return;
  for (let d = 0.002; d < 2 * HA; d += 0.002) { if (SPOTS[val][0] + d < HA - R && tryAt(SPOTS[val][0] + d, SPOTS[val][1])) return; if (tryAt(SPOTS[val][0] - d, SPOTS[val][1])) return; }
}
function ballInHand(t) {
  const c = t.balls[0];
  for (const [u, v] of [[BAULK_U - 0.04, 0.13], [BAULK_U - 0.04, -0.13], [BAULK_U - 0.15, 0.05], [BAULK_U - 0.15, -0.08], [BAULK_U - 0.22, 0.18], [BAULK_U - 0.22, -0.18], [BAULK_U - 0.06, 0.24]]) {
    if (free(t, u, v, c)) { c.u = u; c.v = v; break; }
  }
  c.on = true; c.fall = null; c.vu = c.vv = 0; c.slide = false; c.w = 0;
}
/** 球心在 D 区内（含开球线上、半圆弧上） */
const inD = (u, v) => u <= BAULK_U + 1e-6 && (u - BAULK_U) * (u - BAULK_U) + v * v <= D_R * D_R + 1e-7;
/** 把一个点夹回 D 区（写进 out） */
function clampToD(u, v, out) {
  if (u > BAULK_U) u = BAULK_U;
  const du = u - BAULK_U, r = Math.hypot(du, v), lim = D_R - 0.0004;
  if (r > lim) { u = BAULK_U + du / r * lim; v = v / r * lim; }
  out[0] = u; out[1] = v; return out;
}

// ---------------- 渲染球 ----------------
const _m = new THREE.Matrix4(), _p = new V3(), _s = new V3(), _q = new THREE.Quaternion(), _ax = new V3(), _q2 = new THREE.Quaternion();
function renderBalls(t) {
  for (const b of t.balls) {
    let y = BED + R, u = b.u, v = b.v, vis = true, sh = true;
    if (b.fall) {
      const f = b.fall, k = clamp(f.t / f.dur, 0, 1);
      if (k < 1) { u = lerp(f.u0, f.hu, Math.min(1, k * 1.6)); v = lerp(f.v0, f.hv, Math.min(1, k * 1.6)); y = BED + R - (BED + R - f.y1) * k * k; sh = k < 0.15; }
      else { u = f.nu; v = f.nv; y = f.y1; sh = false; }
    } else if (!b.on) vis = false;
    _p.set(u, y, v); _s.setScalar(vis ? 1 : 0);
    _m.compose(_p, b.rot, _s); t.inst.setMatrixAt(b.id, _m);
    _p.set(u, BED + 0.0007, v); _s.setScalar(vis && sh ? 1 : 0); _m.compose(_p, _q.identity(), _s); t.shd.setMatrixAt(b.id, _m);
  }
  t.inst.instanceMatrix.needsUpdate = true; t.shd.instanceMatrix.needsUpdate = true;
}

// ---------------- 物理 ----------------
// 杆法模型（只有母球带旋转；目标球被撞后直接按“自然滚动”走，和老陈算力度的公式一致）：
//   ru, rv = 母球的“滚动速度”（= R·ω 的水平分量，球按这个转速纯滚时的速度）；slide = 还在台呢上打滑
//   打滑时摩擦力沿 (v − r) 反方向：v 每秒变 MU_S，r 反向变 2.5·MU_S（实心球 I = 2/5 mR²），5v + 2r 守恒
//   → 中杆（r = 0）撞球后定住；高杆（r > v）撞后往前跟；低杆（r < 0）撞后往回缩
//   w = 侧旋（左右塞，R·ωz，>0 = 右塞），碰库时给切向速度一个推力；扎杆 = 侧旋轴倾斜 → r 带横向分量，母球走弧线
const E_BALL = 0.94, E_CUSH = 0.78;
let MU_S = 0.8;            // 打滑摩擦减速度 m/s²（μ·g；比真台呢略小，杆法效果更明显）
const K_TIP = 1.9;         // 击球点上下偏移（控件坐标，±0.7）→ 初始滚动速度 / 出球速度
const K_SIDE = 1.9;        // 左右偏移 → 侧旋
const K_MASSE = 1.0;       // 扎杆：侧旋里倒向水平的那部分 → 横向滚动
const SQUIRT = 0.025;      // 加塞的“偏杆”：母球往塞的反方向偏（弧度 / 单位偏移）
const ELEV0 = 0.04;        // 平常出杆杆尾也略抬（一点点弧线）
const TIP_MAX = 0.7;       // 击球点离中心最远 0.7 个半径（再远就滑杆）
// 击球声：每一对球 / 每颗球各自一个冷却（开球时几十次碰撞都能出声，只是同一对球贴着连撞不重复响）
let sndClock = 0, sndOfs = 0;                     // sndClock = 物理时钟（秒）；sndOfs = 这一子步在本帧里的时间偏移
const pairT = new Float64Array(22 * 22).fill(-1), cushB = new Float64Array(22).fill(-1);
const PAIR_CD = 0.03, CUSH_CD = 0.04;
function newBall(id, on = false) { return { id, u: 0, v: 0, vu: 0, vv: 0, ru: 0, rv: 0, w: 0, slide: false, on, fall: null, rot: new THREE.Quaternion() }; }
/** 给母球出杆：sp = 杆速，tx / ty = 击球点（右 / 上为正，单位 = 球半径），elevDeg = 杆的仰角（扎杆） */
function strikeCue(b, aim, sp, tx = 0, ty = 0, elevDeg = 0) {
  const th = elevDeg * Math.PI / 180, cth = Math.cos(th);
  const a = aim - SQUIRT * tx * cth; // 偏杆
  const du = Math.cos(a), dv = Math.sin(a);
  const v = sp * (1 - 0.55 * Math.sin(th)); // 杆越竖，往前推的越少（一部分力压进了台呢）
  const roll = K_TIP * ty * sp, lat = K_MASSE * tx * Math.sin(th + ELEV0) * sp;
  b.vu = du * v; b.vv = dv * v;
  b.ru = du * roll - dv * lat; b.rv = dv * roll + du * lat; // 右手方向 = (−dv, du)
  b.w = K_SIDE * tx * sp * cth;
  b.slide = true;
}
/** 打滑一步（物理和瞄准预测共用） */
function slideStep(b, h) {
  const su = b.vu - b.ru, sv = b.vv - b.rv, sl = Math.hypot(su, sv), dv = MU_S * h;
  if (sl <= 3.5 * dv) { // 这一步之内就“咬住”台呢：转成纯滚
    b.vu = b.ru = (5 * b.vu + 2 * b.ru) / 7; b.vv = b.rv = (5 * b.vv + 2 * b.rv) / 7; b.slide = false;
  } else { const k = dv / sl; b.vu -= su * k; b.vv -= sv * k; b.ru += 2.5 * su * k; b.rv += 2.5 * sv * k; }
}
function spinDecay(b, h) { if (b.w) { const d = (0.35 + 0.5 * Math.abs(b.w)) * h; b.w = Math.abs(b.w) <= d ? 0 : b.w - Math.sign(b.w) * d; } }
function clearSpin(t) { for (const b of t.balls) { b.slide = false; b.w = 0; b.ru = b.rv = 0; } }
function physics(t, dt) {
  const B = t.balls;
  let vmax = 0;
  for (const b of B) if (b.on && !b.fall) vmax = Math.max(vmax, Math.hypot(b.vu, b.vv));
  const n = clamp(Math.ceil(dt * Math.max(vmax, 0.5) / (R * 0.3)), 1, 400);
  const h = dt / n;
  for (let s = 0; s < n; s++) { if (!SIM.on) { sndOfs = s * h; sndClock += h; } step(t, h); }
  for (const b of B) if (b.fall) b.fall.t += dt;
}
/** SIM.on：AI 推演 / 离台快进时用同一套物理，但不出声音、不转高光 */
const SIM = { on: false };
function step(t, h) {
  const B = t.balls, shot = t.shot;
  for (const b of B) {
    if (!b.on || b.fall) continue;
    if (b.w) spinDecay(b, h);
    if (b.slide) slideStep(b, h);
    if (b.vu === 0 && b.vv === 0 && !b.slide) { b.w = 0; continue; }
    b.u += b.vu * h; b.v += b.vv * h;
    const sp = Math.hypot(b.vu, b.vv);
    // 滚动：绕水平轴转（只是为了高光会随球滚动——纯色球几乎看不出来，但白球上的反光会动）；打滑时按自身转速转
    if (!SIM.on) {
      const qu = b.slide ? b.ru : b.vu, qv = b.slide ? b.rv : b.vv, qs = Math.hypot(qu, qv);
      if (qs > 1e-6) { _ax.set(qv, 0, -qu).normalize(); _q2.setFromAxisAngle(_ax, -qs * h / R); b.rot.premultiply(_q2); }
    }
    if (b.slide) { if (sp < 0.004 && Math.hypot(b.ru, b.rv) < 0.004) { b.vu = b.vv = b.ru = b.rv = 0; b.slide = false; } continue; }
    const dec = (0.15 + 0.1 * sp) * h;
    if (sp <= dec || sp < 0.006) { b.vu = 0; b.vv = 0; b.w = 0; } else { const k = (sp - dec) / sp; b.vu *= k; b.vv *= k; }
  }
  // 球与球
  for (let i = 0; i < 22; i++) {
    const a = B[i]; if (!a.on || a.fall) continue;
    for (let j = i + 1; j < 22; j++) {
      const b = B[j]; if (!b.on || b.fall) continue;
      const du = b.u - a.u, dv = b.v - a.v; const d2 = du * du + dv * dv;
      if (d2 >= DIA * DIA || d2 < 1e-12) continue;
      const d = Math.sqrt(d2);
      let nu = du / d, nv = dv / d, back = 0;
      let vn = (a.vu - b.vu) * nu + (a.vv - b.vv) * nv;
      if (vn > 0) {
        // 连续碰撞：两球已经“穿进去”一点了，先退回到刚好接触的那一刻再算法线
        // （不退的话穿得越深切角越偏，半球切能差 2°，瞄准线和实际走向对不上）
        const wu = b.vu - a.vu, wv = b.vv - a.vv, w2 = wu * wu + wv * wv;
        if (w2 > 1e-10) {
          const rw = du * wu + dv * wv, s = (rw + Math.sqrt(Math.max(0, rw * rw - w2 * (d2 - DIA * DIA)))) / w2;
          if (s > 0 && s < h * 1.5 + 1e-6) {
            a.u -= a.vu * s; a.v -= a.vv * s; b.u -= b.vu * s; b.v -= b.vv * s;
            const cu = b.u - a.u, cv = b.v - a.v, cl = Math.hypot(cu, cv) || DIA;
            nu = cu / cl; nv = cv / cl; back = s;
            vn = (a.vu - b.vu) * nu + (a.vv - b.vv) * nv;
          }
        }
      }
      if (!back) { const ov = (DIA - d) / 2; a.u -= nu * ov; a.v -= nv * ov; b.u += nu * ov; b.v += nv * ov; }
      if (vn <= 0) { if (back) { a.u += a.vu * back; a.v += a.vv * back; b.u += b.vu * back; b.v += b.vv * back; } continue; }
      const imp = vn * (1 + E_BALL) / 2;
      // 母球（永远是 a）：球和球之间几乎没有摩擦，转速不变、速度变了 → 开始打滑（跟 / 缩 / 定就是从这来的）
      if (i === 0 && !a.slide) { a.ru = a.vu; a.rv = a.vv; }
      a.vu -= imp * nu; a.vv -= imp * nv; b.vu += imp * nu; b.vv += imp * nv;
      if (i === 0) a.slide = true;
      if (back) { a.u += a.vu * back; a.v += a.vv * back; b.u += b.vu * back; b.v += b.vv * back; } // 用碰后的速度把退回的时间走完
      if (shot && shot.firstHit == null && i === 0) shot.firstHit = j;
      if (!SIM.on && vn > 0.015) { const k = i * 22 + j; if (sndClock - pairT[k] > PAIR_CD) { pairT[k] = sndClock; hit('ball', vn, sndOfs); } }
    }
  }
  // 库边 / 袋
  for (const b of B) {
    if (!b.on || b.fall) continue;
    if (Math.abs(b.u) < HA - R - 0.004 && Math.abs(b.v) < HB - R - 0.004) continue;
    for (const s of SEGS) {
      if (b.u < s[4] || b.u > s[6] || b.v < s[5] || b.v > s[7]) continue;
      const q = segClosest(b.u, b.v, s);
      const du = b.u - q[0], dv = b.v - q[1], d2 = du * du + dv * dv;
      if (d2 >= R * R || d2 < 1e-14) continue;
      const d = Math.sqrt(d2), nu = du / d, nv = dv / d;
      b.u = q[0] + nu * R; b.v = q[1] + nv * R;
      const vn = b.vu * nu + b.vv * nv;
      if (vn < 0) {
        let tu = b.vu - vn * nu, tv = b.vv - vn * nv;
        const e = E_CUSH - Math.min(0.12, -vn * 0.03);
        if (b.w) {
          // 侧旋：库边胶条“搓”着球的侧面，沿库边方向推一下（右塞往右手方向跑），推力受摩擦限制；侧旋随之消耗
          // 顺塞（转向和球沿库边的走向一致）出球角变大、跑得更长；逆塞出球角变小
          const kick = clamp(0.28 * b.w, -0.25 * (1 + e) * -vn, 0.25 * (1 + e) * -vn);
          tu += nv * kick; tv += -nu * kick; // 切向 = left(n) = (nv, −nu)
          b.w -= kick * 1.6;
        }
        b.vu = tu * 0.96 - e * vn * nu; b.vv = tv * 0.96 - e * vn * nv;
        if (b.slide) { const rn = b.ru * nu + b.rv * nv; if (rn < 0) { b.ru -= (1 + e) * rn * nu; b.rv -= (1 + e) * rn * nv; } }
        if (shot) shot.cushions++;
        if (!SIM.on && -vn > 0.05 && sndClock - cushB[b.id] > CUSH_CD) {
          cushB[b.id] = sndClock;
          // 袋口附近碰到的是包皮革的袋角（更硬、更“咔”）；其他地方是橡胶库边
          let jaw = false; for (const p of POCKETS) { const du2 = b.u - p.hole[0], dv2 = b.v - p.hole[1]; if (du2 * du2 + dv2 * dv2 < (p.hr + 0.075) * (p.hr + 0.075)) { jaw = true; break; } }
          hit(jaw ? 'jaw' : 'cushion', -vn, sndOfs);
        }
      }
    }
    // 落袋：球心越过袋口大圆的边（台呢在这里断开，球没有支撑就掉下去）
    for (let pi = 0; pi < 6; pi++) {
      const p = POCKETS[pi], ru = b.u - p.hole[0], rv = b.v - p.hole[1];
      if (ru * ru + rv * rv < p.drop * p.drop) { pot(t, b, pi); break; }
    }
    if (b.on && !b.fall && (Math.abs(b.u) > HA + CW + 0.03 || Math.abs(b.v) > HB + CW + 0.03)) {
      // 跳出台面（数值意外）：算出界
      b.on = false; b.vu = b.vv = 0; if (shot) shot.offTable.push(b.id);
    }
  }
}
function pot(t, b, pi) {
  const p = POCKETS[pi];
  const k = t.netCount[pi]++;
  const a = k * 2.4;
  b.fall = { pi, t: 0, dur: 0.38, u0: b.u, v0: b.v, hu: p.hole[0], hv: p.hole[1], nu: p.hole[0] + Math.cos(a) * 0.014 * Math.min(k, 1), nv: p.hole[1] + Math.sin(a) * 0.014 * Math.min(k, 1), y1: NET_BOTTOM + R + 0.015 + Math.min(k, 4) * 0.034 };
  const sp = Math.hypot(b.vu, b.vv);
  b.vu = b.vv = 0; b.slide = false; b.w = 0;
  if (t.shot) t.shot.potted.push(b.id);
  if (!SIM.on) hit('pot', sp, sndOfs + 0.02);
}
function moving(t) {
  for (const b of t.balls) {
    if (b.fall && b.fall.t < b.fall.dur) return true;
    if (b.on && !b.fall && (b.vu !== 0 || b.vv !== 0 || (b.slide && (b.ru !== 0 || b.rv !== 0)))) return true;
  }
  return false;
}

// ---------------- 规则 ----------------
function ballOnText(t) {
  if (t.over) return '本局结束';
  if (t.phase === 'red') return '红球';
  if (t.phase === 'colour') return '任意彩球';
  return NAME[t.seq];
}
function redsLeft(t) { let n = 0; for (let i = 1; i <= 15; i++) { const b = t.balls[i]; if (b.on && !b.fall) n++; } return n; }
function legalFirst(t, id) { return onBall(t.phase, t.seq, id); }
/** 某个阶段下 id 是不是“目标球”（彩球阶段 = 任意彩球，打哪颗就算叫哪颗） */
function onBall(phase, seq, id) {
  if (phase === 'red') return isRed(id);
  if (phase === 'colour') return id >= 16;
  return id >= 16 && valueOf(id) === seq;
}
/** 台面上还剩多少分（落后的一方据此判断要不要认输） */
function remainingPts(t) {
  if (t.phase === 'seq') { let s = 0; for (let k = t.seq; k <= 7; k++) s += k; return s; }
  return redsLeft(t) * 8 + 27 + (t.phase === 'colour' ? 7 : 0);
}
const OPP = '老陈';
const matchOf = (t) => (t && t.mode === 'match' && t.match ? t.match : null);
const whoName = (who) => (who ? OPP : '你');
function evaluate(t) {
  const s = t.shot; t.shot = null;
  const B = t.balls;
  clearSpin(t);
  const mt = matchOf(t), who = mt ? mt.turn : 0;
  const potted = s.potted.filter((id) => id !== 0);
  const cuePotted = s.potted.includes(0) || s.offTable.includes(0);
  const wasLastBlack = t.phase === 'seq' && t.seq === 7;
  let foul = '', pen = 4;
  // 罚分 = max(4, 目标球分值, 先碰到的球, 打进的球)；彩球阶段先碰到哪颗彩球就算“叫”的哪颗
  const onVal = t.phase === 'seq' ? t.seq : t.phase === 'colour' && s.firstHit != null && s.firstHit >= 16 ? valueOf(s.firstHit) : 4;
  pen = Math.max(pen, onVal);
  if (s.firstHit == null) foul = '没有碰到任何球';
  else if (!legalFirst(t, s.firstHit)) { foul = `先碰到了${NAME[valueOf(s.firstHit)]}`; pen = Math.max(pen, valueOf(s.firstHit)); }
  if (cuePotted) foul = foul || '白球落袋';
  // 打进非目标球
  let goodPts = 0; const colourPots = potted.filter((id) => id >= 16);
  for (const id of potted) {
    let ok;
    if (t.phase === 'red') ok = isRed(id);
    else if (t.phase === 'colour') ok = id === s.firstHit && colourPots.length === 1;
    else ok = valueOf(id) === t.seq && colourPots.length === 1;
    if (!ok) { foul = foul || `打进了${NAME[valueOf(id)]}`; pen = Math.max(pen, valueOf(id)); }
    else goodPts += valueOf(id);
  }
  for (const id of s.offTable) if (id !== 0) { foul = foul || '球跳出台面'; pen = Math.max(pen, valueOf(id)); }
  if (potted.length && who === 0) check('snooker'); // 打卡只算玩家自己打进的
  const pfx = mt ? (who ? `${OPP}：` : '你：') : '';
  const add = (v) => { if (mt) mt.scores[who] += v; else t.score += v; t.brk += v; };

  const reds = redsLeft(t);
  let keep = false; // 这一杆之后是不是还由同一个人接着打
  if (foul) {
    t.brk = 0;
    // 犯规：彩球一律放回；红球不放回
    for (const id of [...potted, ...s.offTable]) if (id >= 16) respot(t, B[id]); else if (id !== 0) { B[id].on = false; }
    if (cuePotted) { ballInHand(t); t.inHand = true; }
    if (reds > 0) t.phase = 'red'; else if (t.phase !== 'seq') { t.phase = 'seq'; t.seq = 2; }
    if (mt) { mt.scores[1 - who] += pen; note(`${whoName(who)}犯规：${foul}，${whoName(1 - who)}得 ${pen} 分${t.inHand ? '，D 区自由球' : ''}`, true); }
    else { t.pen += pen; note(`犯规：${foul}，罚 ${pen} 分`, true); }
    sfx('whistle');
  } else if (t.phase === 'red') {
    const n = potted.length;
    for (const id of potted) B[id].on = false;
    if (n > 0) { add(n); keep = true; t.phase = 'colour'; note(pfx + (n > 1 ? `一杆进 ${n} 颗红球 +${n}` : '红球进袋 +1')); }
    else { endBreak(t, who); if (reds === 0) { t.phase = 'seq'; t.seq = 2; } }
  } else if (t.phase === 'colour') {
    if (colourPots.length === 1) {
      const id = colourPots[0]; add(valueOf(id)); keep = true;
      respot(t, B[id]);
      note(pfx + `${NAME[valueOf(id)]}进袋 +${valueOf(id)}`);
    } else endBreak(t, who);
    if (reds > 0) t.phase = 'red'; else { t.phase = 'seq'; t.seq = 2; if (!colourPots.length) note('红球已清，开始按顺序打彩球'); }
  } else {
    if (colourPots.length === 1) {
      const v = valueOf(colourPots[0]); add(v); keep = true; B[colourPots[0]].on = false;
      t.seq++;
      if (t.seq > 7) {
        if (!mt) { t.over = true; note(`清台！本局得分 ${t.score}`); sfx('cheer'); }
      } else note(pfx + `${NAME[v]}进袋 +${v}，下一颗：${NAME[t.seq]}`);
    } else endBreak(t, who);
  }
  if (mt) {
    mt.best[who] = Math.max(mt.best[who], t.brk);
    if (foul || !keep) mt.turn = 1 - who;
    // 一局结束：黑球打进（或最后一颗黑球犯规）；打平就重置黑球决胜
    if (t.seq > 7 || (foul && wasLastBlack)) {
      if (mt.scores[0] === mt.scores[1]) {
        const blk = B[COLOUR_ID[7]]; blk.on = false; respot(t, blk);
        t.seq = 7; t.phase = 'seq'; ballInHand(t); t.inHand = true; mt.turn = 1 - who;
        note(`比分打平！重置黑球决胜，${whoName(1 - who)} D 区自由球先打`);
      } else finishFrame(t, mt.scores[0] > mt.scores[1] ? 0 : 1, false);
    }
  } else { t.best = Math.max(t.best, t.brk); saveBest(t); }
  if (t.balls[0].fall) { ballInHand(t); t.inHand = true; }
  // 已放回台面的球清掉 fall 状态
  for (const b of B) if (b.on && b.fall) { const keepInNet = isRed(b.id) || (t.phase === 'seq' && b.id >= 16 && valueOf(b.id) < t.seq); if (!keepInNet) b.fall = null; }
  // 袋网计数按网里实际的球重算
  t.netCount.fill(0);
  for (const b of B) if (b.fall && !b.on && b.fall.pi != null) t.netCount[b.fall.pi]++;
  renderBalls(t);
  updateScoreboard(t);
  return { foul, keep };
}
function endBreak(t, who = 0) {
  if (t.brk > 0) note(matchOf(t) ? `${whoName(who)}本杆 ${t.brk} 分，换${whoName(1 - who)}上场` : `本杆结束：${t.brk} 分`);
  else if (matchOf(t)) note(`${whoName(who)}没进，换${whoName(1 - who)}`);
  t.brk = 0;
}
/** 一局结束（winner 0 = 玩家，1 = 老陈） */
function finishFrame(t, winner, conceded) {
  const mt = matchOf(t); if (!mt || mt.over) return;
  mt.over = true; t.over = true; mt.winner = winner; mt.conceded = conceded; mt.wins[winner]++;
  t.brk = 0;
  const sc = `${mt.scores[0]} : ${mt.scores[1]}`;
  if (conceded) note(winner === 0 ? `${OPP}认输了！你赢下这一局（${sc}）` : `你认输了，${OPP}赢下这一局（${sc}）`);
  else note(winner === 0 ? `你赢了！${sc}` : `${OPP}赢了这一局，${sc}`);
  sfx(winner === 0 ? 'cheer' : 'whistle');
  G2.resultT = 1.8; // 稍等一下再弹结算菜单
  updateScoreboard(t);
}
let bestAll = 0;
try { bestAll = +localStorage.getItem('cruise-snooker-best') || 0; } catch (e) { /* ignore */ }
function saveBest(t) { if (t.best > bestAll) { bestAll = t.best; try { localStorage.setItem('cruise-snooker-best', String(bestAll)); } catch (e) { /* ignore */ } } }
function note(msg, bad) { toast(msg, bad ? 2.6 : 1.8); }

// ---------------- 记分牌（墙上大屏，跟随当前球台） ----------------
let board = null;
function makeScoreboard() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 384;
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  board = { c, g: c.getContext('2d'), tex };
  drawScoreboard(null);
  return tex;
}
function drawScoreboard(t) {
  if (!board) return;
  const { g, c } = board, w = c.width, h = c.height;
  const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#0d1a14'); gr.addColorStop(1, '#06100b');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#c9a050'; g.lineWidth = 6; g.strokeRect(10, 10, w - 20, h - 20);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#e8cf8a'; g.font = `bold 56px ${FONT}`; g.fillText('海风球房', w / 2, 66);
  const mt = matchOf(t);
  g.font = `26px ${FONT}`; g.fillStyle = '#9fb8a8';
  g.fillText(t ? (mt ? `第 ${t.idx + 1} 台 · 人机对战（${DIFF[mt.diff].name}）· 局分 ${mt.wins[0]} : ${mt.wins[1]}` : `第 ${t.idx + 1} 台 · 练习局`) : '斯诺克 · 欢迎来打一局', w / 2, 116);
  const cols = mt ? [[mt.turn === 0 && !mt.over ? '▶ 你' : '你', mt.scores[0]], ['本杆', t.brk], ['剩余红球', redsLeft(t)], [mt.turn === 1 && !mt.over ? `▶ ${OPP}` : OPP, mt.scores[1]]]
    : [['得分', t ? t.score : 0], ['本杆', t ? t.brk : 0], ['剩余红球', t ? redsLeft(t) : 15], ['最高单杆', Math.max(bestAll, t ? t.best : 0)]];
  cols.forEach(([k, v], i) => {
    const x = w * (i + 0.5) / 4;
    g.fillStyle = '#9fb8a8'; g.font = `28px ${FONT}`; g.fillText(k, x, 180);
    g.fillStyle = '#fff6dc'; g.font = `bold 92px ${FONT}`; g.fillText(String(v), x, 262);
  });
  g.fillStyle = '#e8cf8a'; g.font = `26px ${FONT}`;
  g.fillText(t ? (mt ? (mt.over ? `本局结束 · ${mt.winner === 0 ? '你赢了' : OPP + '赢了'}` : `目标球：${ballOnText(t)}    轮到：${whoName(mt.turn)}`) : `目标球：${ballOnText(t)}    罚分：${t.pen}`) : '按 E 到任意一张球台开打', w / 2, 340);
  board.tex.needsUpdate = true;
}
function updateScoreboard(t) { drawScoreboard(t); updateHud(t); }

// ---------------- 球杆 / 瞄准辅助 ----------------
let cueWorld = null, cueHand = null, chalk = null, aimGfx = null;
function makeCue() { const m = new THREE.Mesh(G.cue, M.cue); m.castShadow = false; return m; }
function makeAimGfx() {
  const lineM = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false });
  const objM = new THREE.MeshBasicMaterial({ color: 0xffe6a0, transparent: true, opacity: 0.7, depthWrite: false, toneMapped: false });
  const cueM = new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false });
  const g = new THREE.Group();
  const main = new THREE.Mesh(G.strip, lineM), obj = new THREE.Mesh(G.strip, objM), cuePath = new THREE.Mesh(G.strip, cueM);
  const ghost = new THREE.Mesh(G.ball, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false }));
  const ringG = new THREE.RingGeometry(R * 0.92, R * 1.05, 32); ringG.rotateX(-Math.PI / 2);
  const ring = new THREE.Mesh(ringG, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false }));
  // 扎杆 / 加塞：母球预计走的弧线（一串淡蓝小点）
  const dotG = new THREE.CircleGeometry(0.0055, 10); dotG.rotateX(-Math.PI / 2);
  const curve = new THREE.InstancedMesh(dotG, new THREE.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false }), CURVE_N);
  curve.frustumCulled = false; curve.count = 0;
  for (const o of [main, obj, cuePath, ghost, ring, curve]) { o.renderOrder = 3; g.add(o); }
  aimGfx = { g, main, obj, cuePath, ghost, ring, curve };
  return g;
}
function trace(t) {
  const c = t.balls[0], du = Math.cos(t.aim), dv = Math.sin(t.aim);
  let best = Infinity, hit = null;
  for (const b of t.balls) {
    if (b.id === 0 || !b.on || b.fall) continue;
    const ru = b.u - c.u, rv = b.v - c.v, proj = ru * du + rv * dv;
    if (proj <= 0) continue;
    const p2 = ru * ru + rv * rv - proj * proj; if (p2 >= DIA * DIA) continue;
    const tt = proj - Math.sqrt(DIA * DIA - p2); if (tt < best) { best = tt; hit = b; }
  }
  let cush = Infinity;
  for (let s = 0; s < Math.min(best, 4.4); s += 0.004) {
    const pu = c.u + du * s, pv = c.v + dv * s;
    if (Math.abs(pu) < HA - R - 0.003 && Math.abs(pv) < HB - R - 0.003) continue;
    if (minSegDist(pu, pv) < R) { cush = s; break; }
    if (Math.abs(pu) > HA + 0.05 || Math.abs(pv) > HB + 0.05) { cush = s; break; }
  }
  if (hit && best < cush) {
    const gu = c.u + du * best, gv = c.v + dv * best;
    const nu = (hit.u - gu) / DIA, nv = (hit.v - gv) / DIA;
    const cosT = du * nu + dv * nv;
    let tu = du - cosT * nu, tv = dv - cosT * nv; const tl = Math.hypot(tu, tv) || 1; tu /= tl; tv /= tl;
    return { dist: best, gu, gv, hit, nu, nv, cosT, tu, tv };
  }
  return { dist: Math.min(cush, 4.4), gu: c.u + du * Math.min(cush, 4.4), gv: c.v + dv * Math.min(cush, 4.4), hit: null };
}
function placeStrip(o, u0, v0, du, dv, len, wid) {
  o.position.set(u0, BED + 0.0012, v0); o.rotation.set(0, Math.atan2(-dv, du), 0); o.scale.set(Math.max(len, 0.0001), 1, wid); o.visible = len > 0.002;
}
function updateAimGfx(t, show) {
  if (!aimGfx) return;
  if (aimGfx.g.parent !== t.grp) t.grp.add(aimGfx.g);
  aimGfx.g.visible = show;
  if (!show) return;
  const c = t.balls[0], du = Math.cos(t.aim), dv = Math.sin(t.aim);
  const r = trace(t);
  const wk = fpView() ? 1.7 : 1; // 第一人称视线贴着台面：线加粗一点，远处才看得清
  placeStrip(aimGfx.main, c.u + du * R, c.v + dv * R, du, dv, r.dist - R * (r.hit ? 1 : 0), 0.0022 * wk);
  aimGfx.ghost.position.set(r.gu, BED + R, r.gv); aimGfx.ghost.visible = !!r.hit;
  aimGfx.ring.position.set(r.gu, BED + 0.0013, r.gv);
  if (r.hit) {
    const L = 0.12 + 0.5 * Math.max(0, r.cosT);
    placeStrip(aimGfx.obj, r.hit.u + r.nu * R, r.hit.v + r.nv * R, r.nu, r.nv, L, 0.003 * wk);
    placeStrip(aimGfx.cuePath, r.gu, r.gv, r.tu, r.tv, 0.06 + 0.3 * Math.sqrt(Math.max(0, 1 - r.cosT * r.cosT)), 0.0022 * wk);
  } else { aimGfx.obj.visible = false; aimGfx.cuePath.visible = false; }
  predictCurve(t, r.dist);
}
const CURVE_N = 48, _pb = newBall(0, true);
/** 扎杆（仰角 ≥ 5° 且加了塞）时，按当前力度（没蓄力时按中等力度）推演母球自己会走的弧线，画到第一次碰球 / 碰库的直线距离为止 */
function predictCurve(t, lim) {
  const C = aimGfx.curve;
  if (G2.elev < 5 || Math.abs(G2.tipX) < 0.03) { C.count = 0; C.visible = false; return; }
  const c = t.balls[0], h = 1 / 240;
  _pb.u = c.u; _pb.v = c.v;
  strikeCue(_pb, t.aim, cueSpeed(G2.charging ? Math.max(G2.power, 0.15) : 0.45), G2.tipX, G2.tipY, G2.elev);
  let k = 0, len = 0, acc = 0;
  for (let i = 0; i < 1500 && k < CURVE_N; i++) {
    spinDecay(_pb, h);
    if (_pb.slide) slideStep(_pb, h);
    const sp = Math.hypot(_pb.vu, _pb.vv);
    if (!_pb.slide) { const dec = (0.15 + 0.1 * sp) * h; if (sp <= dec || sp < 0.006) break; const q = (sp - dec) / sp; _pb.vu *= q; _pb.vv *= q; }
    _pb.u += _pb.vu * h; _pb.v += _pb.vv * h; len += sp * h; acc += sp * h;
    if (len > lim || Math.abs(_pb.u) > HA - R || Math.abs(_pb.v) > HB - R) break;
    if (acc >= 0.045) { acc = 0; _p.set(_pb.u, BED + 0.0014, _pb.v); _s.setScalar(1); _m.compose(_p, _q.identity(), _s); C.setMatrixAt(k++, _m); }
  }
  C.count = k; C.visible = k > 0; C.instanceMatrix.needsUpdate = true;
}

// ---------------- 坐标换算 ----------------
const l2w = (t, u, v, y = 0, out = new V3()) => out.set(t.cx - v, y, t.cz + u);
const _w1 = new V3(), _w2 = new V3(), _w3 = new V3(); // 每帧用的临时向量（不在每帧 new，少一点垃圾回收卡顿）
const w2l = (t, x, z) => [z - t.cz, t.cx - x];
const dirW = (du, dv) => [-dv, du];           // 局部方向 → 世界 (x, z)
// 绕台一圈的走位矩形（局部）
const PA = AO + 0.36, PB = BO + 0.36, PER = 4 * (PA + PB);
function perimPoint(s) {
  s = ((s % PER) + PER) % PER;
  if (s < 2 * PA) return [-PA + s, -PB];
  s -= 2 * PA; if (s < 2 * PB) return [PA, -PB + s];
  s -= 2 * PB; if (s < 2 * PA) return [PA - s, PB];
  s -= 2 * PA; return [-PA, PB - s];
}
function perimParam(u, v) {
  const cand = [[Math.abs(v + PB), clamp(u, -PA, PA) + PA], [Math.abs(u - PA), 2 * PA + clamp(v, -PB, PB) + PB], [Math.abs(v - PB), 2 * PA + 2 * PB + PA - clamp(u, -PA, PA)], [Math.abs(u + PA), 4 * PA + 2 * PB + PB - clamp(v, -PB, PB)]];
  cand.sort((a, b) => a[0] - b[0]); return cand[0][1];
}
function sDiff(a, b) { let d = b - a; d = ((d % PER) + PER) % PER; if (d > PER / 2) d -= PER; return d; }
/** 白球沿瞄准线反方向和走位矩形的交点 → 站位参数 */
function stanceParam(t) { return stanceFor(t.balls[0].u, t.balls[0].v, t.aim); }
const _st = { s: 0, dist: 0 };
/** 任意白球位置 + 出杆方向 → 站位参数（返回同一个对象，用完即弃） */
function stanceFor(cu, cv, aim) {
  const du = -Math.cos(aim), dv = -Math.sin(aim);
  let best = Infinity;
  if (Math.abs(du) > 1e-6) for (const lim of [PA, -PA]) { const tt = (lim - cu) / du; if (tt > 0 && tt < best) best = tt; }
  if (Math.abs(dv) > 1e-6) for (const lim of [PB, -PB]) { const tt = (lim - cv) / dv; if (tt > 0 && tt < best) best = tt; }
  _st.s = perimParam(cu + du * best, cv + dv * best); _st.dist = best;
  return _st;
}
/** 走位矩形上某点的外法线（局部） */
function perimNormal(p) { return Math.abs(Math.abs(p[0]) - PA) < 1e-3 ? [Math.sign(p[0]), 0] : [0, Math.sign(p[1]) || 1]; }
// 绕台走的路线 = 走位矩形往外让 out 米；四个角上法线在 ±PCR 米内平滑转过去（让开的路线在拐角是圆弧，人不会在角上“瞬移”一截）
const PCR = 0.35, SIDE_N = [[0, -1], [1, 0], [0, 1], [-1, 0]], CORNER_S = [0, 2 * PA, 2 * PA + 2 * PB, 4 * PA + 2 * PB];
const _pn = [0, 0];
function perimN(s) {
  s = ((s % PER) + PER) % PER;
  for (let k = 0; k < 4; k++) {
    const d = sDiff(CORNER_S[k], s);
    if (Math.abs(d) < PCR) {
      const a = SIDE_N[(k + 3) % 4], b = SIDE_N[k], x = clamp((d + PCR) / (2 * PCR), 0, 1), w = x * x * (3 - 2 * x);
      const nx = a[0] * (1 - w) + b[0] * w, ny = a[1] * (1 - w) + b[1] * w, l = Math.hypot(nx, ny) || 1;
      _pn[0] = nx / l; _pn[1] = ny / l; return _pn;
    }
  }
  const n = perimNormal(perimPoint(s)); _pn[0] = n[0]; _pn[1] = n[1]; return _pn;
}
/** 走位矩形上 s 处、往外让 out 米的点（局部 u, v） */
function perimPos(s, out, res = [0, 0]) { const p = perimPoint(s), n = perimN(s); res[0] = p[0] + n[0] * out; res[1] = p[1] + n[1] * out; return res; }
/** 局部点 (u, v) 相对走位矩形 s 处的“往外让了多少” */
function perimOut(u, v, s) { const p = perimPoint(s), n = perimN(s); return (u - p[0]) * n[0] + (v - p[1]) * n[1]; }

// ---------------- 玩法状态 ----------------
let active = null;
const G2 = {
  phase: 'none', t: 0, charging: false, power: 0, top: false, fine: false,
  gap: 0.03, strokeFrom: 0, strokeDur: 0.1, launched: false,
  s: 0, out: 0, walking: false, yaw: 0, standDown: 0, shotStance: null, exitTo: null, enterFrom: null, enterPath: [],
  // 第一人称击球视角：fpLift 0..1 = 视线高低（鼠标上下），fpDist = 眼睛在白球后多远（滚轮）
  // camK = 镜头跟随的硬度：每次换机位先从很软开始再慢慢变硬，过渡就是平滑的
  fpLift: 0.2, fpDist: 0.6, camK: 2,
  // 摆放母球：pu/pv = 光标（局部坐标）；placeOk = 光标位置合法；placeWhy = 不合法的原因
  pu: 0, pv: 0, placeOk: true, placeWhy: '',
  // 人机对战：striker = 这一杆是谁打的（0 玩家 / 1 老陈）；waitS / specSide = 老陈出杆时玩家站哪、镜头在哪一侧
  striker: 0, waitS: 0, specU: 0, specSide: 1, resultT: 0, hudKind: '',
  // 杆法：tipX / tipY = 击球点（右 / 上为正，单位 = 球半径，离中心 ≤ 0.7）；elev = 扎杆仰角（度）；freeMouse = 鼠标放开去点杆法控件（这时鼠标移动不转瞄准）
  tipX: 0, tipY: 0, elev: 0, freeMouse: false,
};
const softCam = () => { G2.camK = 1.3; };
/** 现在是不是第一人称（瞄准 / 出杆、且不是俯视） */
const fpView = () => !G2.top && (G2.phase === 'aim' || G2.phase === 'stroke');
/** 老陈在打：镜头在高处看整张台 */
const spectating = () => G2.phase === 'ai' || (G2.phase === 'roll' && G2.striker === 1);

/** 杆法文字：中杆 / 高杆 / 低杆 / 左塞 / 右塞 / 高杆右塞…；扎杆时前面加“扎杆 40°” */
function spinText(short) {
  const x = G2.tipX, y = G2.tipY, v = y > 0.06 ? '高杆' : y < -0.06 ? '低杆' : '', h = x > 0.06 ? '右塞' : x < -0.06 ? '左塞' : '';
  const base = v + h || '中杆';
  if (G2.elev < 5) return base;
  return short ? `${base} · 扎杆` : `扎杆 ${Math.round(G2.elev)}° ${base}`; // 控件里角度另有数字，文字短一点
}
const _dotC = new THREE.Color();
function updateHud(t) {
  if (!t || t !== active || getMode() !== 'snooker') return;
  const set = (id, v) => { const el = $(id); if (el && el.textContent !== String(v)) el.textContent = v; };
  const mt = matchOf(t);
  set('snkBrk', t.brk); set('snkReds', redsLeft(t)); set('snkOn', ballOnText(t)); set('snkSpin', spinText());
  if (mt) {
    set('snkP0', mt.scores[0]); set('snkP1', mt.scores[1]); set('snkWins', `${mt.wins[0]} : ${mt.wins[1]}`);
    set('snkTurn', mt.over ? (mt.winner === 0 ? '你赢了' : `${OPP}赢了`) : whoName(mt.turn));
    const tu = $('snkTurn'); if (tu) tu.style.color = mt.over ? '#ffd27a' : mt.turn === 0 ? '#8fe39a' : '#ffb27a';
  } else {
    set('snkScore', t.score); set('snkPen', t.pen); set('snkBest', Math.max(bestAll, t.best));
  }
  const dot = $('snkDot'); if (dot) { const v = t.phase === 'red' ? 1 : t.phase === 'colour' ? 0 : t.seq; dot.style.background = '#' + _dotC.setHex(BALL_COL[v === 0 ? 6 : v]).getHexString(); dot.style.display = t.over ? 'none' : ''; }
  updateHudMsg(t);
}
/** HUD 里那一行状态（摆球提示 / 老陈在干什么），只有文字变了才写 DOM */
function updateHudMsg(t) {
  const el = $('snkMsg'); if (!el) return;
  let s = '', col = '#ffd27a';
  if (G2.phase === 'place') { s = G2.placeOk ? '在开球区（D 区）内摆放母球' : `在开球区（D 区）内摆放母球 —— ${G2.placeWhy}`; col = G2.placeOk ? '#9fe8a8' : '#ff8a7a'; }
  else if (G2.phase === 'ai') s = AI.msg;
  else if (G2.phase === 'roll' && G2.striker === 1) s = `${OPP}出杆了…`;
  else if (t.over && matchOf(t)) s = '本局结束 · Esc / E 打开菜单（再来一局 / 离开）';
  if (el.textContent !== s) { el.textContent = s; el.style.color = col; el.style.display = s ? '' : 'none'; }
}
const HINTS = {
  place: () => (IS_TOUCH ? '拖动画面移动母球 · 点“放好了”确认' : '移动鼠标 / W A S D 移动母球（按住 Shift 微调）· 空格 / E / 左键 放好 · T 俯视全台 · Esc ' + (matchOf(active) ? '菜单' : '离开')),
  aim: () => (IS_TOUCH ? '拖动瞄准 · 按住蓄力松开出杆 · 右下角白球拖红点选杆法' : '鼠标左右 / A D 瞄准（按住 Shift 微调）· 鼠标上下 视线高低 · 滚轮 远近 · 按住空格蓄力，松开出杆 · 杆法：右下角白球拖红点，W S 高低杆 · Z C 左右塞 · V 扎杆 · X 复位 · Tab 放开鼠标 · T 俯视 · '
    + (matchOf(active) ? 'Esc / E 菜单（认输 / 离开）' : 'R 重新摆球 · E / Esc 离开')),
  ai: () => (IS_TOUCH ? `${OPP}在打，看着就好` : `${OPP}在打，看着就好 · T 俯视 · Esc 菜单`),
};
function hudKind() { return G2.phase === 'place' ? 'place' : spectating() ? 'ai' : 'aim'; }
function showHud(t) {
  const mt = matchOf(t), kind = hudKind();
  G2.hudKind = kind;
  const dotHtml = '<i id="snkDot" style="display:inline-block;width:12px;height:12px;border-radius:6px;vertical-align:-1px;margin:0 4px;box-shadow:0 0 0 1px rgba(255,255,255,.5)"></i>';
  const top = mt
    ? `<div class="row"><span>你 <b id="snkP0">0</b></span><span style="opacity:.75;font-size:13px">局分 <b id="snkWins" style="font-size:14px">0 : 0</b> · ${DIFF[mt.diff].name}</span><span>${OPP} <b id="snkP1">0</b></span><span>本杆 <b id="snkBrk">0</b></span></div>
       <div class="row" style="font-size:14px"><span>轮到 <b id="snkTurn" style="font-size:15px">你</b></span><span>目标球 ${dotHtml}<b id="snkOn" style="font-size:15px">红球</b></span><span>红球 <b id="snkReds" style="font-size:15px">15</b></span><span>杆法 <b id="snkSpin" style="font-size:15px">中杆</b></span></div>`
    : `<div class="row"><span>得分 <b id="snkScore">0</b></span><span>本杆 <b id="snkBrk">0</b></span><span>红球 <b id="snkReds">15</b></span><span>罚分 <b id="snkPen">0</b></span></div>
       <div class="row" style="font-size:14px"><span>目标球 ${dotHtml}<b id="snkOn" style="font-size:15px">红球</b></span><span>杆法 <b id="snkSpin" style="font-size:15px">中杆</b></span><span>最高单杆 <b id="snkBest" style="font-size:15px">0</b></span></div>`;
  showMini(`${top}
    <div class="row" id="snkMsg" style="font-size:14px;display:none"></div>
    <div class="meter"${kind === 'aim' ? '' : ' style="display:none"'}><div class="zone" id="snkPow" style="left:0;width:0%;transition:none"></div></div>
    <div class="hint">${HINTS[kind]()}</div>`);
  updateHud(t);
}
/** 阶段换了（摆球 / 瞄准 / 看老陈打）就重画 HUD、重建手机按钮 */
function refreshHud(t) {
  if (getMode() !== 'snooker' || G2.phase === 'enter' || G2.phase === 'exit') return;
  if (hudKind() !== G2.hudKind) { showHud(t); rebuildTouchButtons(); } else updateHud(t);
}
function setPowerBar(p) { const el = $('snkPow'); if (el) { el.style.width = `${Math.round(p * 100)}%`; el.style.background = p > 0.85 ? 'var(--bad)' : 'var(--good)'; } }

// ---------------- 杆法控件：右下角一颗白球，拖红点选击球点（高杆 / 低杆 / 左右塞），滑条选扎杆角度 ----------------
// 只在轮到玩家瞄准时显示；控件上的鼠标 / 手指事件都在控件里截住，不会传到画面去转瞄准
let tipUI = null;
function setTip(x, y, elev = G2.elev, ping = false) {
  const r = Math.hypot(x, y); if (r > TIP_MAX) { x *= TIP_MAX / r; y *= TIP_MAX / r; }
  G2.tipX = Math.abs(x) < 0.03 ? 0 : x; G2.tipY = Math.abs(y) < 0.03 ? 0 : y; G2.elev = clamp(Math.round(elev), 0, 70);
  drawTipUI();
  if (active && getMode() === 'snooker') updateHud(active);
  if (ping) sfx('ui');
}
/** 键盘微调：每次挪 1/4 个可用半径 */
function nudgeTip(dx, dy) { const st = TIP_MAX / 4; setTip(Math.round((G2.tipX + dx * st) / st) * st, Math.round((G2.tipY + dy * st) / st) * st, G2.elev, true); }
function makeTipUI() {
  const st = document.createElement('style');
  st.textContent = `#snkTip{position:fixed;right:calc(16px + env(safe-area-inset-right));bottom:calc(24px + env(safe-area-inset-bottom));z-index:11;width:142px;padding:10px 10px 8px;display:flex;flex-direction:column;align-items:center;gap:6px;touch-action:none;pointer-events:auto}
#snkTip .ball{width:110px;height:110px;display:block;touch-action:none;cursor:grab}
#snkTip .ball.drag{cursor:grabbing}
#snkTip .r2{display:flex;align-items:center;gap:5px;width:100%}
#snkTip .side{width:38px;height:28px;flex:none}
#snkTip input{flex:1;min-width:0;margin:0;height:18px;accent-color:#ffb347;cursor:pointer}
#snkTip .lab{font-size:11.5px;color:var(--sub);min-width:26px;text-align:right;white-space:nowrap}
#snkTip .r3{width:100%;text-align:center;font-size:12.5px;line-height:1.2}
#snkTip .r3 b{color:var(--accent);font-weight:600;white-space:nowrap}
#snkTip button{position:absolute;top:5px;right:5px;width:24px;height:24px;padding:0;font:inherit;font-size:14px;line-height:22px;border-radius:12px;border:1px solid var(--line);background:rgba(255,255,255,.08);color:var(--sub);cursor:pointer}
#snkTip button:hover{background:rgba(255,255,255,.16)}
.is-touch #snkTip{width:116px;padding:7px 7px 6px;gap:4px}
.is-touch #snkTip .ball{width:90px;height:90px}
.is-touch #snkTip .side{width:30px;height:22px}
.is-touch #snkTip .r3{font-size:12px}
.is-touch #snkTip button{width:28px;height:28px;line-height:26px}`;
  document.head.appendChild(st);
  const el = document.createElement('div');
  el.id = 'snkTip'; el.className = 'panel hidden';
  el.innerHTML = `<svg class="ball" viewBox="-55 -55 110 110" aria-label="击球点">
  <defs><radialGradient id="snkTipG" cx="40%" cy="34%" r="70%"><stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#eee8d8"/><stop offset="1" stop-color="#a9a291"/></radialGradient></defs>
  <circle r="50" fill="url(#snkTipG)" stroke="rgba(0,0,0,.4)" stroke-width="1"/>
  <path d="M-50 0H50M0 -50V50" stroke="rgba(110,100,80,.3)" stroke-width=".8"/>
  <circle r="35" fill="none" stroke="rgba(110,100,80,.55)" stroke-width="1" stroke-dasharray="3 3"/>
  <g font-size="9" fill="#8a8170" text-anchor="middle" font-family="sans-serif"><text y="-39">高</text><text y="45">低</text><text x="-42" y="3">左</text><text x="42" y="3">右</text></g>
  <circle id="snkTipDot" r="6.5" fill="#e0242c" stroke="#fff" stroke-width="1.6"/>
</svg>
<div class="r2"><svg class="side" viewBox="0 0 38 28"><path d="M0 25.5H38" stroke="rgba(160,220,170,.7)" stroke-width="1.5"/><line id="snkTipCue" x1="19" y1="18" x2="0" y2="18" stroke="#e9cf9c" stroke-width="2.4" stroke-linecap="round"/><circle cx="26" cy="18" r="7" fill="#f4efe2"/></svg>
<input id="snkTipElev" type="range" min="0" max="70" step="5" value="0" aria-label="扎杆角度"><span class="lab" id="snkTipElevL">0°</span></div>
<div class="r3"><b id="snkTipTxt">中杆</b></div><button id="snkTipReset" tabindex="-1" title="复位（中杆、不扎杆）" aria-label="复位">↺</button>`;
  document.body.appendChild(el);
  const ball = el.querySelector('.ball'), dot = el.querySelector('#snkTipDot'), cueL = el.querySelector('#snkTipCue');
  const rng = el.querySelector('#snkTipElev'), lab = el.querySelector('#snkTipElevL'), txt = el.querySelector('#snkTipTxt'), reset = el.querySelector('#snkTipReset');
  // 事件只在控件里处理：不冒泡到 window（input.js 的转视角在 window 上听 mousemove）
  for (const ev of ['pointerdown', 'mousedown', 'mousemove', 'touchstart', 'touchmove', 'wheel', 'click', 'dblclick', 'contextmenu']) el.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
  // 光标停在控件上 = 要用鼠标点控件：告诉 input.js 别自动锁鼠标（按 W/S 之类的键也不会把光标收走），点回画面才继续瞄准
  el.addEventListener('pointerenter', () => { if (!document.pointerLockElement) setCursorFree(true); });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  let drag = null, lastTap = 0;
  const fromPointer = (e) => {
    const r = ball.getBoundingClientRect(), k = (r.width / 2) * (50 / 55);
    setTip((e.clientX - (r.left + r.width / 2)) / k, -(e.clientY - (r.top + r.height / 2)) / k);
  };
  ball.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const now = performance.now();
    if (now - lastTap < 320) { lastTap = 0; setTip(0, 0, G2.elev, true); return; } // 双击 / 双点 = 回中杆
    lastTap = now;
    drag = e.pointerId; try { ball.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    ball.classList.add('drag'); fromPointer(e);
  });
  ball.addEventListener('pointermove', (e) => { if (drag === e.pointerId) { e.preventDefault(); fromPointer(e); } });
  const up = (e) => { if (drag !== e.pointerId) return; drag = null; ball.classList.remove('drag'); try { ball.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ } sfx('ui'); };
  ball.addEventListener('pointerup', up); ball.addEventListener('pointercancel', up);
  ball.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false }); // 手机：不滚动页面、不合成鼠标事件
  rng.addEventListener('input', () => setTip(G2.tipX, G2.tipY, +rng.value));
  const unfocus = () => rng.blur(); // 别让滑条留着焦点（方向键 / 空格是给瞄准和蓄力的）
  rng.addEventListener('change', unfocus); rng.addEventListener('pointerup', unfocus);
  reset.addEventListener('pointerdown', (e) => e.preventDefault());
  reset.addEventListener('click', () => { setTip(0, 0, 0, true); reset.blur(); });
  tipUI = { el, ball, dot, cueL, rng, lab, txt, shown: false, placeT: 0 };
  drawTipUI();
}
function drawTipUI() {
  const U = tipUI; if (!U) return;
  U.dot.setAttribute('cx', (G2.tipX * 50).toFixed(1)); U.dot.setAttribute('cy', (-G2.tipY * 50).toFixed(1));
  const th = G2.elev * Math.PI / 180, x1 = 19.5 - Math.cos(th) * 1.5, y1 = 18 - Math.sin(th) * 1.5;
  U.cueL.setAttribute('x1', x1.toFixed(1)); U.cueL.setAttribute('y1', y1.toFixed(1));
  U.cueL.setAttribute('x2', (x1 - Math.cos(th) * 24).toFixed(1)); U.cueL.setAttribute('y2', (y1 - Math.sin(th) * 24).toFixed(1));
  if (document.activeElement !== U.rng && +U.rng.value !== G2.elev) U.rng.value = String(G2.elev);
  U.lab.textContent = `${G2.elev}°`;
  const s = spinText(true); if (U.txt.textContent !== s) U.txt.textContent = s;
}
/**
 * 每帧：该显示时显示。手机上按顺序找一个不压住任何按钮 / 记分条 / 清单的位置：
 * 按钮整组的正上方（靠右）→ 最右一列按钮的正上方 → 左下角（横屏手机按钮占满右半边、上方放不下时，不挡住画面中下方的母球和球杆）
 */
function updateTipUI(t, dt) {
  const U = tipUI; if (!U) return;
  const mt = t && matchOf(t);
  const show = getMode() === 'snooker' && !!t && G2.phase === 'aim' && !t.over && !(mt && mt.turn !== 0) && !isMenuOpen();
  if (show !== U.shown) { U.shown = show; U.el.classList.toggle('hidden', !show); U.placeT = 0; if (!show) setCursorFree(false); } // 控件收起来了：下一次按键 / 点击就重新锁鼠标
  if (!show || !IS_TOUCH) return;
  U.placeT -= dt; if (U.placeT > 0) return;
  U.placeT = 0.4;
  const box = $('tbtns'); if (!box) return;
  const bb = box.getBoundingClientRect(); if (!bb.height) return;
  const w = U.el.offsetWidth, h = U.el.offsetHeight, m = 8;
  const obst = [];
  for (const b of box.children) obst.push(b.getBoundingClientRect());
  for (const id of ['mini', 'checklist', 'loc', 'prompt']) { const e = $(id); if (e && e.offsetParent !== null && getComputedStyle(e).opacity !== '0') { const r = e.getBoundingClientRect(); if (r.width && r.height) obst.push(r); } }
  const fits = (x, y) => x >= 4 && y >= 4 && x + w <= innerWidth - 4 && y + h <= innerHeight - 4
    && obst.every((r) => x + w + m <= r.left || x >= r.right + m || y + h + m <= r.top || y >= r.bottom + m);
  let colTop = bb.bottom; for (const r of obst.slice(0, box.children.length)) if (r.right > bb.right - 6) colTop = Math.min(colTop, r.top);
  const cands = [[bb.right - w, bb.top - m - h], [bb.right - w, colTop - m - h], [16, innerHeight - 24 - h]];
  const c = cands.find(([x, y]) => fits(x, y)) || cands[cands.length - 1];
  U.el.style.right = 'auto'; U.el.style.bottom = 'auto'; U.el.style.left = `${Math.round(c[0])}px`; U.el.style.top = `${Math.round(c[1])}px`;
}
/**
 * GTA 式鼠标：游戏里鼠标一直锁定（input.js 在点击 / 按键时自动重新锁）。要点杆法控件时“放开鼠标”：
 * input.cursorFree = true（input.js 不再自动锁）+ 退出锁定；点一下画面（input.js 的 mousedown 会把 cursorFree 清掉并锁定）或再按 Tab 回到瞄准。
 */
function setCursorFree(on) {
  G2.freeMouse = on; input.cursorFree = on;
  if (on) { try { if (document.pointerLockElement) document.exitPointerLock(); } catch (e) { /* ignore */ } }
}
canvasEl.addEventListener('mousedown', () => { G2.freeMouse = false; });
document.addEventListener('pointerlockchange', () => { if (document.pointerLockElement) { G2.freeMouse = false; input.cursorFree = false; } });

// ---------------- 选玩法菜单 ----------------
const DIFF = {
  // sigma = 出杆方向误差（弧度），pow = 力度相对误差；vars = 进攻时试的 [力度倍数, 高低杆]（+ 跟 / − 缩 / 0 定）
  easy: { name: '简单', sigma: 0.0052, pow: 0.13, safeErr: 0.55, potMin: 0.05, K: 2, posW: 0, vars: [[1, 0]], safe: [3, 3, 1], maxSims: 18, think: [0.6, 1.0] },
  normal: { name: '普通', sigma: 0.0011, pow: 0.045, potMin: 0.2, K: 4, posW: 0.15, vars: [[1, 0], [1.2, 0], [1, 0.3]], safe: [4, 5, 2], maxSims: 45, think: [0.8, 1.3] },
  hard: { name: '困难', sigma: 0.0006, pow: 0.025, potMin: 0.38, K: 6, posW: 0.4, vars: [[1, 0], [1.25, 0], [1, -0.35], [1.05, 0.3]], safe: [6, 5, 3], maxSims: 90, think: [1.0, 1.5] },
};
/** 球房自己的菜单：记住是我们开的（离开球台时顺手关掉），选项只在台面状态没变时才生效 */
let ourMenu = false;
function openMenu(title, sub, opts, onClose) {
  ourMenu = true;
  uiOpenMenu(title, sub, opts.map((o) => ({ ...o, fn: () => { ourMenu = false; o.fn(); } })), () => { ourMenu = false; if (onClose) onClose(); });
}
function closeOurMenu() { if (ourMenu && isMenuOpen()) closeMenu(); ourMenu = false; }
/** 只有还在这张台、还是这一局时才执行（菜单开着时局面可能已经变了） */
const guard = (t, mt, fn) => () => { if (getMode() === 'snooker' && active === t && t.match === mt) fn(); };
function tableMenu(t) {
  const mt = t.match;
  const opts = [];
  if (mt && !mt.over) opts.push({ t: '继续比赛', d: `你 ${mt.scores[0]} : ${mt.scores[1]} ${OPP}（${DIFF[mt.diff].name}）`, icon: '▶', fn: () => enterTable(t, 'resume') });
  opts.push({ t: '练习', d: mt ? '一个人打，重新摆球' : '一个人随便打，R 重新摆球', icon: '🎱', fn: () => enterTable(t, 'practice') });
  opts.push({ t: '人机对战 · 简单', d: `${OPP}手有点潮，常常打偏`, icon: '🙂', fn: () => enterTable(t, 'easy') });
  opts.push({ t: '人机对战 · 普通', d: '会算角度，进不了就做防守', icon: '😐', fn: () => enterTable(t, 'normal') });
  opts.push({ t: '人机对战 · 困难', d: '准头很好，还会走位、做斯诺克', icon: '😤', fn: () => enterTable(t, 'hard') });
  for (const o of opts) { const f = o.fn; o.fn = () => { if (getMode() === 'walk') f(); }; }
  openMenu(`${t.idx + 1} 号台 · 斯诺克`, mt && !mt.over ? '比赛还没打完，可以接着打' : `选一种玩法（${OPP}在 2 号台练球，随时可以陪你打）`, opts);
}
/** 比赛中按 Esc / E：暂停菜单 */
function pauseMenu(t) {
  const mt = matchOf(t); if (!mt) return;
  if (mt.over) { resultMenu(t); return; }
  openMenu('暂停', `你 ${mt.scores[0]} : ${mt.scores[1]} ${OPP} · 台面还剩 ${remainingPts(t)} 分`, [
    { t: '继续比赛', icon: '▶', fn: () => {} },
    { t: '认输', d: `直接结束这一局，算${OPP}赢`, icon: '🏳', fn: guard(t, mt, () => finishFrame(t, 1, true)) },
    { t: '离开球台', d: '比赛先留着，回来按 E 可以接着打', icon: '🚶', fn: guard(t, mt, () => exitTable()) },
  ]);
}
function resultMenu(t) {
  const mt = matchOf(t); if (!mt) return;
  const res = mt.winner === 0 ? '你赢了！' : `${OPP}赢了`;
  openMenu(`本局结束 · ${res}`, `你 ${mt.scores[0]} : ${mt.scores[1]} ${OPP}${mt.conceded ? '（认输）' : ''} · 最高单杆 ${mt.best[0]} / ${mt.best[1]} · 局分 ${mt.wins[0]} : ${mt.wins[1]}`, [
    { t: '再来一局', d: `还是${DIFF[mt.diff].name}，${mt.frameNo % 2 ? '你' : OPP}开球`, icon: '🔁', fn: guard(t, mt, () => { newMatch(t, mt.diff); beginTurn(t); }) },
    ...['easy', 'normal', 'hard'].filter((k) => k !== mt.diff).map((k) => ({ t: `换成${DIFF[k].name}`, d: '重新开一局', icon: '🎚', fn: guard(t, mt, () => { newMatch(t, k, true); beginTurn(t); }) })),
    { t: '离开球台', icon: '🚶', fn: guard(t, mt, () => exitTable()) },
  ]);
}
/** 新开一局人机对战（keepWins = false 时局分清零） */
function newMatch(t, diff, resetWins) {
  const prev = t.match && t.match.diff === diff && !resetWins ? t.match : null;
  t.mode = 'match';
  t.match = { diff, scores: [0, 0], turn: 0, frameNo: prev ? prev.frameNo + 1 : 0, wins: prev ? prev.wins : [0, 0], best: [0, 0], over: false, winner: -1, conceded: false };
  t.match.turn = t.match.frameNo % 2; // 轮流开球：第一局玩家先开
  rack(t); updateScoreboard(t);
  AI.st = ''; AI.gen = null; G2.resultT = 0; closeOurMenu();
}

/** 从走路状态进入某张球台：kind = practice / resume / easy / normal / hard */
function enterTable(t, kind = 'practice') {
  if (getMode() !== 'walk') return;
  // 别的台上没打完的比赛作废（老陈只有一个）
  for (const o of TABLES) if (o !== t && o.match) { o.match = null; o.mode = 'practice'; }
  if (kind === 'practice') { if (t.mode === 'match') rack(t); t.mode = 'practice'; t.match = null; oppGoHome(); }
  else if (kind === 'resume' && t.match) t.mode = 'match';
  else if (DIFF[kind]) { newMatch(t, kind, true); }
  if (matchOf(t)) { oppToWait(t, perimParam(-PA, 0)); }
  active = t;
  for (const o of TABLES) o.state = 'idle';
  // 关掉其他台的瞄准辅助
  G2.phase = 'enter'; G2.t = 0; G2.charging = false; G2.power = 0; G2.top = false; G2.launched = false; G2.out = 0; G2.striker = 0; G2.hudKind = '';
  const [pu, pv] = w2l(t, player.pos.x, player.pos.z);
  G2.s = perimParam(pu, pv);
  const p0 = perimPoint(G2.s);
  G2.enterPath = [p0];
  G2.walking = true;
  G2.yaw = avatar.root.rotation.y;
  setMode('snooker');
  // 走过去 + 擦巧粉要几秒：把步行提示换成球台提示，免得底部还写着“E 打一局斯诺克”
  setPrompt('', ''); showMini(`<div class="row"><span>正在走向 ${t.idx + 1} 号台，擦好巧粉就可以${t.inHand ? '摆母球' : '瞄准'}了…</span></div>`);
}
/** 球还在滚 / 这一杆还没判：直接快进到停下并判完（离开球台时用，回来时台面是静止的） */
function settle(t) {
  if (!t.shot && !moving(t)) return;
  SIM.on = true;
  for (let k = 0; k < 1800 && moving(t); k++) { physics(t, 1 / 60); if (t.shot) t.shot.travel = Math.hypot(t.balls[0].u - t.shot.u0, t.balls[0].v - t.shot.v0); }
  SIM.on = false;
  if (t.shot) evaluate(t);
  renderBalls(t);
}
function exitTable() {
  if (G2.phase === 'exit') return;
  const t = active;
  settle(t);
  closeOurMenu();
  AI.st = ''; AI.gen = null; G2.resultT = 0; hidePlaceGfx();
  if (opp) { opp.cueing = false; if (matchOf(t) && !t.match.over) oppToWait(t, G2.s); else oppGoHome(); }
  G2.phase = 'exit'; G2.t = 0; G2.charging = false; setPowerBar(0);
  // 站起来，退半步
  const p = perimPoint(G2.s), n = perimNormal(p), k = Math.max(0.45, G2.out + 0.25);
  G2.exitFrom = _exFrom.copy(avatar.root.position);
  G2.exitTo = l2w(t, p[0] + n[0] * k, p[1] + n[1] * k, 0, _exTo);
  avatar.play('walk'); cuePose(false);
  holdCue(true);
  const yaw = Math.atan2(G2.exitTo.x - G2.exitFrom.x, G2.exitTo.z - G2.exitFrom.z);
  G2.exitYaw = yaw;
  // 镜头放在球台外侧（不隔着灯罩），人退开后转身面向球台
  cam.yaw = yaw; cam.pitch = 0.32; cam.dist = Math.min(cam.dist, 4.2);
  // 退出镜头的起点 = 现在的机位（第一人称时就是眼睛的位置），弧线的顶点在人头顶上方
  _exCam0.copy(camera.position); _exLook0.copy(camLook);
  const H = avatar.bones && avatar.bones.Head;
  if (H) H.getWorldPosition(_exArc); else _exArc.set(avatar.root.position.x, 1.45, avatar.root.position.z);
  hideMini();
}
const _exFrom = new V3(), _exTo = new V3(), _exCam0 = new V3(), _exLook0 = new V3(), _exArc = new V3(), _exEnd = new V3(), _exLook = new V3(), _exFwd = new V3(), _exDir = new V3();
/**
 * 离开球台的镜头：终点就是走路模式的跟随镜头（切回走路时一帧都不跳）；
 * 路线是一条从眼睛位置先往上、越过头顶、再落到身后的弧线，不从头和身体里穿过去，
 * 所以人从第一帧起就能一直显示（只有镜头真在身体里、或贴着脸看着头时才藏）
 */
function exitCam(dt) {
  const r = avatar.root.position;
  followCam(dt, { target: r, height: 1.55 }); // 只用来算终点（含撞墙收镜头），下面会覆盖
  _exEnd.copy(camera.position); _exLook.set(r.x, r.y + 1.55, r.z);
  const u = clamp(G2.t / 1.2, 0, 1), e = 1 - Math.pow(1 - u, 2.4); // 先快后慢：头几帧就离开脸
  const soff = _exArc.x > POOL_SOFFIT.x1 && _exArc.x < POOL_SOFFIT.x2 && _exArc.z > POOL_SOFFIT.z1 && _exArc.z < POOL_SOFFIT.z2;
  const top = Math.min(Math.max(_exCam0.y, _exEnd.y) + 0.6, (soff ? POOL_SOFFIT.y : CEIL) - 0.25);
  const a = (1 - e) * (1 - e), b = 2 * e * (1 - e), c = e * e;
  camera.position.set(a * _exCam0.x + b * _exArc.x + c * _exEnd.x, a * _exCam0.y + b * top + c * _exEnd.y, a * _exCam0.z + b * _exArc.z + c * _exEnd.z);
  const w = e < 0.15 ? 0 : e > 0.9 ? 1 : ((x) => x * x * (3 - 2 * x))((e - 0.15) / 0.75); // 视线先保持原来的方向，镜头离远了再转向人
  camLook.lerpVectors(_exLook0, _exLook, w); camera.lookAt(camLook);
  avatar.root.visible = !exitHide();
}
function exitHide() {
  const r = avatar.root.position, cp = camera.position;
  const H = avatar.bones && avatar.bones.Head;
  if (H) H.getWorldPosition(_head); else _head.set(r.x, r.y + 1.45, r.z);
  _head.y += 0.08; // 骨骼原点在后脑下方，往上挪到头的中心
  if (Math.hypot(cp.x - r.x, cp.z - r.z) < 0.26 && cp.y < _head.y + 0.15) return true; // 镜头在身体里
  const d = cp.distanceTo(_head);
  if (d < 0.16) return true;                                                            // 镜头在头里
  if (d < 0.6) { camera.getWorldDirection(_exFwd); _exDir.subVectors(_head, cp).divideScalar(d); if (_exFwd.dot(_exDir) > 0.55) return true; } // 贴着脸、头在画面里
  return false;
}
function holdCue(inHand) { if (cueHand) cueHand.visible = inHand; if (cueWorld) cueWorld.visible = !inHand; }

// ---------------- 每帧：球台模式 ----------------
const _look = new V3(), _pos = new V3(), _ballW = new V3(), _head = new V3(), _fpP = new V3(), _fpL = new V3();
/**
 * 第一人称击球视角：眼睛在杆线正上方、白球后 0.6–0.9 m、台面上 0.22–0.66 m，顺着瞄准方向看；
 * 白球落在画面中线下方约 12°，前方的目标球和袋口都在画面上半部分，球杆从画面下方伸向白球
 */
function fpPose(t, pos, look) {
  const c = t.balls[0], base = G2.cueBase; // 出杆时白球已经飞出去了：镜头留在出杆那一刻的位置
  const bu = base ? base[0] : c.u, bv = base ? base[1] : c.v, aim = base ? base[2] : t.aim;
  const wx = -Math.sin(aim), wz = Math.cos(aim); // dirW(cos, sin)
  const k = G2.fpLift, h = 0.22 + k * 0.44, d = G2.fpDist + k * 0.25;
  pos.set(t.cx - bv - wx * d, BED + h, t.cz + bu - wz * d);
  const pitch = Math.atan2(h - R, d) - 0.21, cp = Math.cos(pitch) * 3;
  look.set(pos.x + wx * cp, pos.y - Math.sin(pitch) * 3, pos.z + wz * cp);
}
function aimCam(t, dt) {
  const c = t.balls[0];
  const du = Math.cos(t.aim), dv = Math.sin(t.aim);
  const wx = -dv, wz = du;
  const ball = _ballW.set(t.cx - c.v, BED + R, t.cz + c.u);
  G2.camK = Math.min(16, G2.camK + dt * 9); // 换机位后先软后硬
  if (G2.top) {
    const asp = camera.aspect, h = 2.25;
    const needV = asp >= 1 ? 2 * BO + 0.3 : 2 * AO + 0.3, needH = asp >= 1 ? 2 * AO + 0.3 : 2 * BO + 0.3;
    const fov = 2 * Math.atan(Math.max(needV, needH / asp) / 2 / h) * 180 / Math.PI;
    setFov(lerp(camera.fov, clamp(fov, 40, 95), damp(6, dt)));
    _pos.set(t.cx + (asp >= 1 ? 0.012 : 0), BED + h, t.cz - (asp >= 1 ? 0 : 0.012)); _look.set(t.cx, BED, t.cz);
    smoothCam(_pos, _look, dt, Math.min(G2.camK, 7));
    return;
  }
  if (G2.phase === 'place') {
    // 摆母球：在开球区正上方偏后一点往下看（画面上方 = 顶库方向），D 区占画面中下部
    setFov(lerp(camera.fov, 55, damp(5, dt)));
    l2w(t, BAULK_U - 0.62, 0, BED + 1.25, _pos); l2w(t, BAULK_U + 0.05, 0, BED, _look);
    smoothCam(_pos, _look, dt, Math.min(G2.camK, 4));
    return;
  }
  if (spectating()) { specCam(t, dt); return; }
  setFov(lerp(camera.fov, 62, damp(6, dt)));
  if (G2.phase === 'roll') {
    // 球在滚：镜头从第一人称升到出杆点后上方，看着正在动的球（人站起来的位置会被自动隐藏，不挡视线）
    // 镜头始终在人的前面（白球靠库时人离得近，镜头跟着往前收），人站起来也挡不住台面
    const st = G2.shotStance || ball, back = clamp((G2.shotStanceDist || 1.5) - 0.45, 0.15, 1.1);
    const rx = st.x - wx * back, rz = st.z - wz * back;
    _pos.set(rx, Math.min(BED + 1.32, CAM_LO - 0.05), rz); // 灯挂高以后镜头一直在灯罩下沿下面，看得到整张台
    let sx = 0, sz = 0, n = 0;
    for (const b of t.balls) if (b.on && !b.fall && (b.vu || b.vv)) { sx += t.cx - b.v; sz += t.cz + b.u; n++; }
    if (n) _look.set(lerp(sx / n, t.cx, 0.35), BED, lerp(sz / n, t.cz, 0.35)); else _look.set(t.cx, BED, t.cz);
    smoothCam(_pos, _look, dt, Math.min(G2.camK, 2.6));
    return;
  }
  if (G2.phase === 'aim' || G2.phase === 'stroke') {
    fpPose(t, _pos, _look);
    smoothCam(_pos, _look, dt, G2.camK);
    return;
  }
  // ---- 走向球台 / 擦巧粉：第三人称，在人的后上方 ----
  // 镜头在人身后上方约 2.3 m、看向人和白球之间：看得到人走到台边、擦巧粉，镜头不会贴着头或钻进身体
  const r = avatar.root.position;
  let fx = ball.x - r.x, fz = ball.z - r.z; const fl = Math.hypot(fx, fz);
  if (fl < 0.05) { fx = wx; fz = wz; } else { fx /= fl; fz /= fl; }
  _pos.set(r.x - fx * 2.3, r.y + 2.25, r.z - fz * 2.3);
  _look.set(lerp(r.x, ball.x, 0.6), BED + 0.1, lerp(r.z, ball.z, 0.6));
  smoothCam(_pos, _look, dt, 3);
}
/**
 * 人物要不要藏起来：第一人称时一直藏（头、手臂都会挡在镜头前）；
 * 其他时候（球在滚、离开球台）只要镜头贴近人的头或身体就藏，镜头不会从人身体里穿过去
 */
function avatarShouldHide() {
  if (!avatar || G2.top) return false;
  if (G2.phase === 'enter' || G2.phase === 'place') return false;
  if (spectating()) { const r = avatar.root.position, cp = camera.position; return Math.hypot(cp.x - r.x, cp.z - r.z) < 1.15; } // 镜头就是“你”站在旁边看
  if (fpView()) { fpPose(active, _fpP, _fpL); if (camera.position.distanceTo(_fpP) < 1.25) return true; }
  const r = avatar.root.position, cp = camera.position;
  if (Math.hypot(cp.x - r.x, cp.z - r.z) < 0.5 && cp.y < r.y + 2.3) return true;
  const H = avatar.bones && avatar.bones.Head;
  if (H) H.getWorldPosition(_head); else _head.set(r.x, r.y + 1.45, r.z);
  return cp.distanceTo(_head) < 0.6;
}
const CAM_LO = CANOPY_Y - 0.08;            // 灯罩底面下方
function setFov(f) { if (Math.abs(camera.fov - f) > 0.01) { camera.fov = f; camera.updateProjectionMatrix(); } }

/**
 * 玩家角色沿台边走位。tgt 不给 = 走到出杆站位（瞄准方向的反方向）；
 * tgt = { s, out, yaw } = 走到走位矩形上 s 处、再往外让 out 米、最后面朝 yaw（摆母球 / 看老陈打的时候）
 */
const _aoV = new V3();
/** 玩家绕台走时绕开老陈（人 0.6 m）和他手里的杆 / 架杆（0.36 m），也不被挤进球台 */
function avoidOpp(pos, zone = true) {
  const o = opp; if (!o || !o.a.root.visible) return false;
  const P = o.a.root.position, x0 = pos.x, z0 = pos.z;
  if (zone && o.gearBox && o.gearBox.min.x < 1e8 && o.borrow) boxPush(pos, o.gearBox, o.borrow.t, 0.24, 1e9); // 正在拿 / 放器材的那块地方
  let dx = pos.x - P.x, dz = pos.z - P.z, d = Math.hypot(dx, dz);
  if (d > 4) return false;
  if (d < 0.6 && d > 1e-4) { pos.x += dx / d * (0.6 - d); pos.z += dz / d * (0.6 - d); }
  for (let i = 0; i < (o.nSeg || 0); i++) {
    const [A, B] = o.segs[i];
    const ex = B.x - A.x, ez = B.z - A.z, l2 = ex * ex + ez * ez, kk = l2 > 1e-9 ? clamp(((pos.x - A.x) * ex + (pos.z - A.z) * ez) / l2, 0, 1) : 0;
    const qy = A.y + (B.y - A.y) * kk; if (qy > 1.8) continue;
    dx = pos.x - (A.x + ex * kk); dz = pos.z - (A.z + ez * kk); d = Math.hypot(dx, dz);
    if (d < 0.36) { if (d < 1e-4) { dx = pos.x - P.x; dz = pos.z - P.z; d = Math.hypot(dx, dz) || 1; pos.x += dx / d * 0.36; pos.z += dz / d * 0.36; } else { pos.x += dx / d * (0.36 - d); pos.z += dz / d * (0.36 - d); } }
  }
  for (const T of TABLES) {
    const u = pos.z - T.cz, v = T.cx - pos.x, mu = AO + 0.24 - Math.abs(u), mv = BO + 0.24 - Math.abs(v);
    if (mu > 0 && mv > 0) { if (mu < mv) l2w(T, Math.sign(u) * (AO + 0.24), v, 0, _aoV); else l2w(T, u, Math.sign(v) * (BO + 0.24), 0, _aoV); pos.x = _aoV.x; pos.z = _aoV.z; }
  }
  return Math.abs(pos.x - x0) + Math.abs(pos.z - z0) > 1e-5;
}
function updateAvatar(t, dt, tgt) {
  const st = stanceParam(t);
  const target = tgt ? tgt.s : st.s, stDist = st.dist;
  const diff = sDiff(G2.s, target);
  const canMove = tgt ? true : (G2.phase === 'aim' || G2.phase === 'enter');
  if (canMove && Math.abs(diff) > 0.14) G2.walking = true;
  let speed = 0;
  // 第一人称时人是藏起来的：换站位快速走过去（不用等人绕台走完才能出杆）
  const fp = fpView();
  if (G2.walking && canMove) {
    const stepL = Math.min(Math.abs(diff), (fp ? 6 : 1.5) * dt);
    G2.s += Math.sign(diff) * stepL; speed = stepL / Math.max(dt, 1e-4);
    if (Math.abs(diff) < 0.015) G2.walking = false;
  } else if (canMove) G2.s += diff * damp(10, dt);
  // 往外让开 / 回到台边
  const outT = tgt ? (tgt.out || 0) : 0, dOut = outT - G2.out;
  const outWalk = Math.abs(dOut) > 0.02;
  if (Math.abs(dOut) > 1e-4) { const so = Math.min(Math.abs(dOut), (fp ? 4 : 1.1) * dt); G2.out += Math.sign(dOut) * so; speed = Math.max(speed, so / Math.max(dt, 1e-4)); }
  const p = perimPoint(G2.s), nrm = perimNormal(p);
  const pos = l2w(t, p[0] + nrm[0] * G2.out, p[1] + nrm[1] * G2.out, 0, _w1);
  // 站姿时身体往瞄准线左边让一点，让球杆从右手下穿过
  const du = Math.cos(t.aim), dv = Math.sin(t.aim);
  const [wx, wz] = dirW(du, dv);
  const aimYaw = Math.atan2(wx, wz);
  let yawT = tgt && tgt.yaw != null ? tgt.yaw : aimYaw;
  const moving = G2.walking || outWalk;
  if (moving) {
    if (G2.walking) { const p2 = perimPoint(G2.s + Math.sign(diff) * 0.05); const n2 = perimNormal(p2); const w2 = l2w(t, p2[0] + n2[0] * G2.out, p2[1] + n2[1] * G2.out, 0, _w2); yawT = Math.atan2(w2.x - pos.x, w2.z - pos.z); }
    else { const sg = Math.sign(dOut); yawT = Math.atan2(-nrm[1] * sg, nrm[0] * sg); }
    avatar.play('walk'); cuePose(false);
    if (!fp) holdCue(true); // 第一人称：球杆留在台面上（画面下方那支杆不会一转就消失）
  } else if (tgt) { if (avatar.current === 'walk') avatar.play('idle'); cuePose(false); holdCue(true); }
  G2.yaw = angLerp(G2.yaw, yawT, damp(moving ? 10 : 7, dt));
  const lat = moving || tgt ? 0 : 0.11;
  pos.x += Math.cos(G2.yaw) * lat; pos.z += -Math.sin(G2.yaw) * lat;
  if (!fp) avoidOpp(pos);
  avatar.root.position.lerp(pos, damp(16, dt));
  if (!fp) avoidOpp(avatar.root.position, false); // 老陈的杆 / 架杆这一帧挪过来了：人也不和它重叠（不只是走路的时候）
  avatar.root.rotation.set(0, G2.yaw, 0);
  player.pos.copy(avatar.root.position); player.yaw = G2.yaw;
  playerPose().update(dt, { speed: moving ? Math.max(speed, 1.2) : 0 });
  return { arrived: !moving, stanceDist: stDist };
}

// ---------------- 俯身击球姿势层 ----------------
// avatar 自带的 'cue' 叠加是每帧“乘”到骨骼上的；而动画里数值不变的骨骼，混合器不会每帧重写
// （PropertyMixer 只在值变化时写回），结果脊柱越转越多、离开球台后还弯着。
// 这里自己记住每帧的动画值：叠加前先还原上一帧的动画值，再乘一次姿势，绝不累积。
// 数值是在骨骼角色上逐骨测出来的（角色局部 +z 朝前）：上身压低到头约 1.2 m、在杆线正上方；
// 左手伸到身前约 0.65 m 的台面上架桥，右手肘抬起、右手在髋旁握杆尾
const CUE_POSE = (t) => ({
  spine_01: [0.6, 0, 0], spine_02: [0.45, 0, 0], spine_03: [0.35, 0, 0], neck_01: [-0.55, 0, 0], Head: [-0.45, 0, 0],
  upperarm_l: [1.62, 1.02, 0.98], lowerarm_l: [-0.08, 0.09, -0.07],
  upperarm_r: [0.6, -0.6, 0.08], lowerarm_r: [0.69 + Math.sin(t * 2) * 0.06, 0.08, -0.08],
});
const _pe = new THREE.Euler(), _pq = new THREE.Quaternion();
function poseLayer(av) {
  const base = {}; let w = 0, target = 0, applied = false, time = 0;
  const restore = () => { if (applied) for (const bn in base) { const b = av.bones && av.bones[bn]; if (b) b.quaternion.copy(base[bn]); } applied = false; };
  return {
    get on() { return target > 0; },
    set(on) { target = on ? 1 : 0; },
    update(dt, o) {
      restore();
      av.update(dt, o);
      time += dt; w = lerp(w, target, damp(8, dt));
      if (target === 0 && w < 0.003) { w = 0; return; }
      const ofs = CUE_POSE(time);
      for (const bn in ofs) {
        const b = av.bones && av.bones[bn]; if (!b) continue;
        (base[bn] || (base[bn] = new THREE.Quaternion())).copy(b.quaternion);
        const [x, y, z] = ofs[bn]; _pe.set(x * w, y * w, z * w); b.quaternion.multiply(_pq.setFromEuler(_pe));
      }
      applied = true;
    },
    reset() { restore(); w = 0; target = 0; },
  };
}
let _pp = null, _ppAv = null;
function playerPose() { if (!_pp || _ppAv !== avatar) { _pp = poseLayer(avatar); _ppAv = avatar; } return _pp; }
/** 俯身（on）/ 站直：底层动画用 idle，弯腰由姿势层叠加 */
function cuePose(on) {
  if (avatar.kind !== 'skinned') { if (on) avatar.play('cue'); return; } // 程序化角色：自带的 cue 姿势不会累积
  if (on && avatar.current !== 'idle' && avatar.current !== 'interact') avatar.play('idle');
  playerPose().set(on);
}
function angLerp(a, b, k) { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return a + d * k; }
function angDiff(a, b) { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }

// ---------------- 击球姿势（骨骼逆运动学） ----------------
// 站位 / 杆线 / 桥手 / 握杆点全在世界坐标里算好，再把骨骼摆过去：
//   骨盆 + 三节脊柱绕“杆线右手轴”前倾，头骨高度对准杆线上方约 20 cm（下巴贴近球杆）；
//   左臂两段 IK 把手腕送到白球后约 30 cm 的台呢上（台边太近就架在台边上），手掌平贴、手指朝前；
//   右臂两段 IK 握住杆上的握杆点（大臂向后上、小臂下垂），出杆时握杆点跟着杆前后走 = 小臂摆动；
//   头抬起来顺着杆线看。整套姿势按权重 w 和动画值做球面插值，进出都平滑。
// 所有旋转都按“世界空间增量”加到骨骼上，不依赖骨骼局部轴的朝向。
const BEND_T = 1.0, RISE_T = 1.0; // 俯身 / 站起要多久（秒）
const STOOP_MAX = 0.9, SQUAT_MAX = 0.38; // 站着够低处：腰最多弯多少（弧度）、骨盆最多往下蹲多少（米）
/** 五次缓动（smootherstep）：两头的速度和加速度都是 0，不会“一下”起身 */
const ease5 = (x) => { x = clamp(x, 0, 1); return x * x * x * (x * (x * 6 - 15) + 10); };
const STANCE_OPEN = 0.28;     // 开放式站姿：脚和胯比杆线往左转一点，上身再拧回来
const TWIST0 = -STANCE_OPEN * 0.75;
const BRIDGE_S = 0.3;         // 桥手（掌心）离白球中心多远
const REACH_H = 0.4;          // 左肩到桥手手腕的水平距离（左臂基本伸直）
const GRIP_BACK = 0.2;        // 握杆点在右肩后方多远（小臂竖直下垂、大臂往后）
const SB_MAX = 0.6;           // 手架最远离白球多远；再远就用架杆
const REST_S = 0.34, REST_H = 0.062; // 架杆头离白球多远、杆搁在架杆头上的高度（离台呢）
const _rq = new THREE.Quaternion(), _rq2 = new THREE.Quaternion(), _rq3 = new THREE.Quaternion();
const _ra = new V3(), _rb = new V3(), _rc = new V3(), _rd = new V3(), _re = new V3(), _rf = new V3(), _rg = new V3();
const _rm1 = new THREE.Matrix4(), _rm2 = new THREE.Matrix4();
/** 骨骼 b 在世界空间里再转 dq（换算成局部旋转），并刷新它和子骨骼的世界矩阵 */
function rotWorld(b, dq) {
  b.parent.getWorldQuaternion(_rq2); b.getWorldQuaternion(_rq3);
  _rq3.premultiply(dq); b.quaternion.copy(_rq2.invert().multiply(_rq3));
  b.updateMatrixWorld(true);
}
const wpos = (b, out) => { b.updateWorldMatrix(true, false); return out.setFromMatrixPosition(b.matrixWorld); };
/** 两段 IK：up → lo → hand，把 hand 送到 T，肘往 pole 那边弯 */
function ik2(up, lo, hand, T, pole) {
  const A = wpos(up, _ra), B = wpos(lo, _rb).clone(), C = wpos(hand, _rc).clone();
  const la = B.distanceTo(A), lb = C.distanceTo(B);
  const dir = _rd.subVectors(T, A); let d = dir.length(); if (d < 1e-5) return; dir.divideScalar(d);
  d = clamp(d, Math.abs(la - lb) + 1e-3, (la + lb) * 0.9985);
  const ca = clamp((la * la + d * d - lb * lb) / (2 * la * d), -1, 1), along = la * ca, h = la * Math.sqrt(1 - ca * ca);
  const pn = _re.subVectors(pole, A); pn.addScaledVector(dir, -pn.dot(dir)); if (pn.lengthSq() < 1e-8) pn.set(0, 1, 0); pn.normalize();
  const E = _rf.copy(A).addScaledVector(dir, along).addScaledVector(pn, h);
  _rq.setFromUnitVectors(_rg.subVectors(B, A).normalize(), E.clone().sub(A).normalize()); rotWorld(up, _rq);
  const C2 = wpos(hand, _rc), E2 = wpos(lo, _rb);
  const Tc = A.clone().addScaledVector(dir, d);
  _rq.setFromUnitVectors(_rg.subVectors(C2, E2).normalize(), Tc.sub(E2).normalize()); rotWorld(lo, _rq);
}
/** 把手转到：手指方向 fdT、食指→小指连线方向 ldT（都是世界方向） */
const _hf = new V3(), _hl = new V3(), _hx = new V3(), _ht = new V3(), _hu = new V3();
function orientHand(bn, side, fdT, ldT) {
  const h = bn['hand_' + side], m = bn['middle_01_' + side], i = bn['index_01_' + side], p = bn['pinky_01_' + side];
  if (!h || !m || !i || !p) return;
  const H = wpos(h, _ra); _hf.subVectors(wpos(m, _rb), H).normalize();
  _hl.subVectors(wpos(i, _rb), wpos(p, _rc)); _hl.addScaledVector(_hf, -_hl.dot(_hf)).normalize();
  _ht.copy(fdT).normalize(); _hu.copy(ldT); _hu.addScaledVector(_ht, -_hu.dot(_ht)).normalize();
  _rm1.makeBasis(_hf, _hl, _hx.crossVectors(_hf, _hl)); _rm2.makeBasis(_ht, _hu, _rd.crossVectors(_ht, _hu));
  _rm2.multiply(_rm1.transpose()); _rq.setFromRotationMatrix(_rm2); rotWorld(h, _rq);
}
const FINGERS = ['index', 'middle', 'ring', 'pinky'];
/** 手指往掌心那边弯（握杆）：palm = 掌心朝向（世界） */
const _palm = new V3();
function curlFingers(bn, side, palmDir, amt) {
  const palm = _palm.copy(palmDir);
  for (const f of FINGERS) for (const [k, a] of [['01', 0.55], ['02', 0.7], ['03', 0.45]]) {
    const b = bn[`${f}_${k}_${side}`], c = bn[`${f}_${k === '01' ? '02' : k === '02' ? '03' : '04_leaf'}_${side}`]; if (!b || !c) continue;
    const dir = _rd.subVectors(wpos(c, _rb), wpos(b, _ra)); if (dir.lengthSq() < 1e-10) continue; dir.normalize();
    const ax = _re.crossVectors(dir, palm); if (ax.lengthSq() < 1e-8) continue; ax.normalize();
    _rq.setFromAxisAngle(ax, a * amt); rotWorld(b, _rq);
  }
}
const RIG_BONES = ['pelvis', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', 'upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r'];
for (const f of FINGERS) for (const k of ['01', '02', '03']) RIG_BONES.push(`${f}_${k}_r`, `${f}_${k}_l`);
/**
 * 骨骼角色的击球姿势层。用法：每帧 rig.update(dt, {speed}, ctx)；ctx = 这一帧的站位（见 solveStance）或 null。
 * set(true / false) 俯身 / 站起；w = 当前混合权重（0 站直 … 1 完全俯身）。
 * off = 完全俯身时左右肩、头相对脚底的位置（角色局部：x 左、z 前），站位求解要用，每次完全俯身都会刷新。
 */
function cueRig(av) {
  const bn = av.bones || {};
  const base = {}, baseP = new V3(), full = {};
  let applied = false, w = 0, target = 0;
  const off = { rs: new V3(-0.19, 1.1, 0.42), ls: new V3(0.2, 1.1, 0.46), hd: new V3(0.02, 1.15, 0.6), ok: false };
  // 头的“前 / 上”方向（头骨局部）：建角色时头朝根节点 +z
  let headF = null, headU = null;
  if (bn.Head) {
    av.root.updateMatrixWorld(true);
    const rq = av.root.getWorldQuaternion(new THREE.Quaternion()), hq = bn.Head.getWorldQuaternion(new THREE.Quaternion());
    const rel = rq.invert().multiply(hq).invert();
    headF = new V3(0, 0, 1).applyQuaternion(rel); headU = new V3(0, 1, 0).applyQuaternion(rel);
  }
  const restore = () => {
    if (!applied) return;
    for (const n of RIG_BONES) { const b = bn[n]; if (b && base[n]) b.quaternion.copy(base[n]); }
    if (bn.pelvis) bn.pelvis.position.copy(baseP);
    applied = false;
  };
  const saveBase = () => {
    for (const n of RIG_BONES) { const b = bn[n]; if (b) (base[n] || (base[n] = new THREE.Quaternion())).copy(b.quaternion); }
    if (bn.pelvis) baseP.copy(bn.pelvis.position);
  };
  const resetTo = (names) => { for (const n of names) { const b = bn[n]; if (b) b.quaternion.copy(base[n]); } };
  const SPINE = ['pelvis', 'thigh_l', 'thigh_r', 'spine_01', 'spine_02', 'spine_03'];
  const _hip = new V3(), _hip2 = new V3(), _pw = new V3();
  /** 前倾 beta（弧度）：骨盆 30%，三节脊柱 70%；腿反向转回去、骨盆平移把胯关节留在原地（脚不动） */
  function bend(beta, fwd, twist) {
    resetTo(SPINE); bn.pelvis.position.copy(baseP); bn.pelvis.updateMatrixWorld(true);
    wpos(bn.thigh_l, _hip); _hip.add(wpos(bn.thigh_r, _hip2)).multiplyScalar(0.5);
    const ax = _rc.crossVectors(_Y, fwd).normalize().clone();
    const qp = new THREE.Quaternion().setFromAxisAngle(ax, beta * 0.3);
    rotWorld(bn.pelvis, qp);
    const qi = qp.clone().invert(); rotWorld(bn.thigh_l, qi); rotWorld(bn.thigh_r, qi);
    // 胯关节被骨盆转动带走的那一点位移补回来
    wpos(bn.thigh_l, _hip2); _hip2.add(wpos(bn.thigh_r, _ra)).multiplyScalar(0.5);
    wpos(bn.pelvis, _pw).add(_hip).sub(_hip2); bn.pelvis.parent.worldToLocal(_pw); bn.pelvis.position.copy(_pw); bn.pelvis.updateMatrixWorld(true);
    rotWorld(bn.spine_01, _rq.setFromAxisAngle(_Y, twist));
    for (const [n, k] of [['spine_01', 0.26], ['spine_02', 0.24], ['spine_03', 0.2]]) rotWorld(bn[n], _rq.setFromAxisAngle(ax, beta * k));
  }
  /** 头：顺着杆线往前看（略低头）；脖子转一半、头再转剩下的 */
  function headLook(fwd) {
    if (!bn.Head || !headF) return;
    const tgtF = _rf.copy(fwd).multiplyScalar(Math.cos(0.22)).addScaledVector(_Y, -Math.sin(0.22));
    for (const [n, k] of [['neck_01', 0.5], ['Head', 1]]) {
      const b = bn[n]; if (!b) continue;
      const hq = bn.Head.getWorldQuaternion(_rq3.clone());
      const cf = _hf.copy(headF).applyQuaternion(hq), cu = _hl.copy(headU).applyQuaternion(hq);
      const tu = _hu.copy(_Y).addScaledVector(tgtF, -tgtF.y).normalize();
      _rm1.makeBasis(cf, cu, _hx.crossVectors(cf, cu)); _rm2.makeBasis(tgtF, tu, _rd.crossVectors(tgtF, tu));
      _rm2.multiply(_rm1.transpose()); _rq.setFromRotationMatrix(_rm2);
      if (k < 1) _rq.slerpQuaternions(_rq2.identity(), _rq.clone(), k);
      rotWorld(b, _rq);
    }
  }
  // 标定表：在 idle 姿势上按不同前倾角各摆一遍，记下左右肩、头相对脚底的位置（角色局部）。
  // 站位求解按“这一杆要弯多少”查表（不再拿上一杆的姿势去估这一杆：台边低杆和台中平杆弯腰差很多，估错了人会站偏、头不在杆线上）
  const CAL = [];
  function calib() {
    if (!bn.pelvis || !bn.spine_01 || !bn.Head || !bn.upperarm_l || !bn.upperarm_r) return;
    restore(); av.root.updateMatrixWorld(true); saveBase();
    const y = av.root.rotation.y - STANCE_OPEN, fwd = new V3(Math.sin(y), 0, Math.cos(y));
    const inv = new THREE.Matrix4().copy(av.root.matrixWorld).invert();
    for (let k = 0; k <= 31; k++) {
      const beta = 0.2 + k * 0.05;
      bend(beta, fwd, TWIST0); headLook(fwd);
      CAL.push([beta, wpos(bn.upperarm_r, new V3()).applyMatrix4(inv), wpos(bn.upperarm_l, new V3()).applyMatrix4(inv), wpos(bn.Head, new V3()).applyMatrix4(inv)]);
    }
    // 膝盖、脚尖（弯腰时腿不动）：站位求解要保证它们不顶进台身
    off.legs = ['calf_l', 'calf_r', 'ball_l', 'ball_r'].filter((n) => bn[n]).map((n) => [wpos(bn[n], new V3()).applyMatrix4(inv), n.startsWith('calf') ? 0.1 : 0.06]);
    resetTo(RIG_BONES); bn.pelvis.position.copy(baseP); av.root.updateMatrixWorld(true);
    if (bn.lowerarm_l && bn.hand_l) armLen = wpos(bn.upperarm_l, new V3()).distanceTo(wpos(bn.lowerarm_l, new V3())) + wpos(bn.lowerarm_l, new V3()).distanceTo(wpos(bn.hand_l, new V3()));
    off.arm = armLen;
  }
  // ---- 站着伸手拿东西（挂钩上的架杆 / 加长把 / 长杆）：上身略前倾 + 手臂两段 IK，按权重和动画混合 ----
  let armLen = 0;
  const ARM_L = new Set(['upperarm_l', 'lowerarm_l', 'hand_l']), ARM_R = new Set(['upperarm_r', 'lowerarm_r', 'hand_r']);
  for (const f of FINGERS) for (const k of ['01', '02', '03']) { ARM_L.add(`${f}_${k}_l`); ARM_R.add(`${f}_${k}_r`); }
  const _rfw = new V3(), _rlf = new V3(), _pl = new V3(), _sh = new V3(), _stT = new V3(), _stM = new THREE.Matrix4();
  // 蹲：骨盆往下 d、两条腿两段 IK 把脚放回原地（脚底不动、膝盖往前弯），脚掌朝向也不变
  const LEGS = [['thigh_l', 'calf_l', 'foot_l'], ['thigh_r', 'calf_r', 'foot_r']].filter((L) => L.every((n) => bn[n]));
  const FEET = LEGS.map(() => ({ p: new V3(), q: new THREE.Quaternion() })), _sqP = new V3(), _sqQ = new THREE.Quaternion();
  const BODY = new Set([...SPINE, 'calf_l', 'calf_r', 'foot_l', 'foot_r']);
  function squat(d, fwd) {
    wpos(bn.pelvis, _pw); _pw.y -= d; bn.pelvis.parent.worldToLocal(_pw); bn.pelvis.position.copy(_pw); bn.pelvis.updateMatrixWorld(true);
    LEGS.forEach(([t, c, f], k) => {
      _sqP.copy(wpos(bn[c], _sqP)).addScaledVector(fwd, 0.6).addScaledVector(_Y, 0.1); // 膝盖往前
      ik2(bn[t], bn[c], bn[f], FEET[k].p, _sqP);
      bn[f].getWorldQuaternion(_sqQ); rotWorld(bn[f], _sqQ.invert().premultiply(FEET[k].q));
    });
  }
  function applyReach(rc) {
    saveBase(); applied = true; av.root.updateMatrixWorld(true);
    const y = av.root.rotation.y; _rfw.set(Math.sin(y), 0, Math.cos(y)); _rlf.set(Math.cos(y), 0, -Math.sin(y));
    const sq = LEGS.length === 2 ? rc.squat || 0 : 0;
    if (sq > 0.002) LEGS.forEach(([, , f], k) => { wpos(bn[f], FEET[k].p); bn[f].getWorldQuaternion(FEET[k].q); });
    if (rc.beta > 0.005) bend(rc.beta, _rfw, 0);
    if (sq > 0.002) squat(sq, _rfw);
    for (const [sd, wgt, T, sg] of [['l', rc.lw, rc.lp, 1], ['r', rc.rw, rc.rp, -1]]) {
      if (wgt <= 0.001) continue;
      const up = bn['upperarm_' + sd], lo = bn['lowerarm_' + sd], hd = bn['hand_' + sd]; if (!up || !lo || !hd) continue;
      wpos(up, _sh); _pl.copy(_sh).addScaledVector(_rlf, 0.35 * sg).addScaledVector(_Y, -0.3).addScaledVector(_rfw, -0.15); // 肘往外、往下
      ik2(up, lo, hd, T, _pl);
      if (sd === 'r' && rc.rgrip) {
        // 右手在腰前竖着握杆：手指往左绕过杆身、虎口朝上
        orientHand(bn, 'r', _rd.copy(_rlf).addScaledVector(_rfw, 0.3).normalize(), _rg.set(0, -1, 0));
        if (bn.index_01_r) curlFingers(bn, 'r', _rf.copy(_rlf).negate(), 1.2);
      } else {
        orientHand(bn, sd, _rd.copy(_rfw).multiplyScalar(0.35).addScaledVector(_Y, -1).normalize(), _rg.copy(_rlf).multiplyScalar(-sg)); // 手掌朝下握住杆身
        if (bn['index_01_' + sd]) curlFingers(bn, sd, _rf.set(0, -1, 0), 1.0);
      }
    }
    // 弯腰 / 蹲的量本身已经按伸手的进度给好了（rc.beta、rc.squat）：身体和腿不再插值（插值会让脚底滑），只有手臂、头按权重混
    const s3 = (x) => x * x * (3 - 2 * x), eS = s3(Math.max(rc.lw, rc.rw)), eL = s3(rc.lw), eR = s3(rc.rw);
    for (const n of RIG_BONES) {
      const b = bn[n]; if (!b || !base[n] || BODY.has(n)) continue;
      const e = ARM_L.has(n) ? eL : ARM_R.has(n) ? eR : eS; if (e >= 0.999) continue;
      (full[n] || (full[n] = new THREE.Quaternion())).copy(b.quaternion); b.quaternion.slerpQuaternions(base[n], full[n], e);
    }
  }
  // 站着拿东西的手伸进了台框（走到台边时手往前 / 往里甩）：整只手往外挪 push（两段 IK，肘还在动画里那个平面上、手的朝向不变），
  // 杆 / 架杆跟着手走，不会和手分开。push 是连续的（刚碰到台框外 5.5 cm 那条线时为 0），所以不用权重淡入
  const _fT = new V3(), _fP = new V3(), _fq = new THREE.Quaternion(), _fq2 = new THREE.Quaternion();
  function applyFence(fn, k = 1, rc = null) {
    av.root.updateMatrixWorld(true);
    for (const sd of ['r', 'l']) {
      const up = bn['upperarm_' + sd], lo = bn['lowerarm_' + sd], hd = bn['hand_' + sd]; if (!up || !lo || !hd) continue;
      const push = fn(sd, hd); if (!push) continue;
      // 正在伸手拿东西的那只手：按伸手权重淡出（权重 0 时和站着时一样被推着，权重 1 时完全听 IK 的）
      let kk = k; if (rc) { const x = clamp(sd === 'l' ? rc.lw : rc.rw, 0, 1); kk *= 1 - x * x * (3 - 2 * x); }
      if (kk <= 1e-4) continue;
      if (!applied) { saveBase(); applied = true; }
      hd.getWorldQuaternion(_fq);
      wpos(hd, _fT).addScaledVector(push, kk); wpos(lo, _fP);
      ik2(up, lo, hd, _fT, _fP);
      hd.getWorldQuaternion(_fq2); rotWorld(hd, _fq2.invert().premultiply(_fq));
    }
  }
  /** 按前倾角查表，写进 off.rs / ls / hd */
  off.at = (beta) => {
    if (!CAL.length) return;
    const f = clamp((beta - 0.2) / 0.05, 0, CAL.length - 1.001), i = Math.floor(f), k = f - i, A = CAL[i], B = CAL[i + 1];
    off.rs.lerpVectors(A[1], B[1], k); off.ls.lerpVectors(A[2], B[2], k); off.hd.lerpVectors(A[3], B[3], k);
  };
  /** 头骨要到这个高度（离脚底），要弯多少 */
  off.betaFor = (hy) => {
    if (!CAL.length) return 1.1;
    for (let i = 0; i < CAL.length - 1; i++) {
      const a = CAL[i][3].y, b = CAL[i + 1][3].y;
      if ((hy <= a && hy >= b) || (hy >= a && hy <= b)) return CAL[i][0] + 0.05 * (a === b ? 0 : (hy - a) / (b - a));
    }
    return hy > CAL[0][3].y ? CAL[0][0] : CAL[CAL.length - 1][0];
  };
  let rate = 1;
  const api = {
    off, get w() { return w; }, get on() { return target > 0; },
    get rate() { return rate; }, set rate(v) { rate = v; },
    set(on) { target = on ? 1 : 0; },
    reset() { restore(); w = 0; target = 0; },
    calib,
    /** 站着要伸手够到 T（世界坐标）：上身要前倾多少（弧度；按标定表找肩膀离 T 不超过手臂长的最小前倾） */
    // 低处的东西：弯腰 + 屈膝下蹲（骨盆往下 d，腰最多弯 STOOP_MAX），取“弯腰 + 2.2 × 下蹲（米）”最小的那个组合；
    // 真人捡低处的东西也是这样：腰别弯太狠、膝盖弯下去。返回 { b = 前倾角, d = 骨盆下降 }
    stoopFor(side, T, out = { b: 0, d: 0 }) {
      out.b = 0; out.d = 0;
      if (!CAL.length || !armLen) return out;
      av.root.updateMatrixWorld(true);
      const lim = armLen * 0.97, tl = _stT.copy(T).applyMatrix4(_stM.copy(av.root.matrixWorld).invert()), i = side === 'l' ? 2 : 1;
      if (CAL[0][i].distanceTo(tl) <= lim) return out;
      let best = Infinity;
      for (const c of CAL) {
        if (c[0] > STOOP_MAX + 1e-6) break;
        const dx = c[i].x - tl.x, dz = c[i].z - tl.z, h2 = dx * dx + dz * dz; if (h2 > lim * lim) continue;
        const d = Math.max(0, c[i].y - tl.y - Math.sqrt(lim * lim - h2)); if (d > (LEGS.length === 2 ? SQUAT_MAX : 0)) continue;
        const cost = c[0] + 2.2 * d; if (cost < best) { best = cost; out.b = c[0]; out.d = d; }
      }
      if (best === Infinity) { out.b = STOOP_MAX; out.d = LEGS.length === 2 ? SQUAT_MAX : 0; } // 够不着（不该出现）：弯到最多
      return out;
    },
    /** ctx：{ fwd, root, yaw, headY, bridgeW, bridgeFd, gripW, palmR } —— 世界坐标；reach：{ lw, rw, lp, rp, beta } 站着伸手 */
    update(dt, o, ctx, reach) {
      restore();
      av.update(dt, o);
      w = target > w ? Math.min(target, w + dt * rate / BEND_T) : Math.max(target, w - dt * rate / RISE_T); // 俯身 / 站起各约 1 s（再经五次缓动：起止速度、加速度都是 0）；rate < 1 = 手里的东西太快了，放慢
      if (w <= 0 && reach && (reach.lw > 0.001 || reach.rw > 0.001) && bn.pelvis && bn.spine_01 && bn.upperarm_l && bn.upperarm_r) { applyReach(reach); if (reach.fence) applyFence(reach.fence, 1, reach); return; } // 伸手的那只手：台框外推 / 不甩随伸手的权重淡出（开始伸手、收回来时手不跳）
      if (w <= 0 && reach && reach.fence) { applyFence(reach.fence); return; }
      if (w <= 0 || !ctx || !bn.pelvis || !bn.spine_01 || !bn.upperarm_l) return;
      const e = ease5(w);
      saveBase(); applied = true;
      av.root.updateMatrixWorld(true);
      const fwd = ctx.fwd;
      // 1) 前倾 + 上身拧转：迭代几次让头骨高度对上、头在杆线正上方（偏左 2 cm）
      let beta = ctx.beta ?? ctx.betaP ?? 1.1, twist = ctx.twist ?? TWIST0;
      for (let it = 0; it < 6; it++) {
        bend(beta, fwd, twist); headLook(fwd);
        const H = wpos(bn.Head, _ra), hz = _rb.subVectors(H, wpos(bn.spine_01, _rc)); const reachH = Math.hypot(hz.x, hz.z), lever = Math.max(0.25, reachH * 0.5 + 0.25);
        const err = H.y - ctx.headY;
        const lat = (H.x - ctx.ball.x) * ctx.left.x + (H.z - ctx.ball.z) * ctx.left.z, errL = lat - 0.02;
        if (Math.abs(err) < 0.004 && Math.abs(errL) < 0.006) break;
        beta = clamp(beta + err / lever, 0.2, 1.75);
        twist = clamp(twist - errL / Math.max(0.3, reachH), TWIST0 - 0.45, TWIST0 + 0.45); // 绕竖轴正转 = 头往左：头偏左了就往回（往右）拧
      }
      ctx.beta = beta; ctx.twist = twist;
      // 3) 左臂：桥手
      const LS = wpos(bn.upperarm_l, new V3());
      // 肘往外（左）、略往上弯：小臂不贴着台呢、肘不戳进库边
      const rest = !!ctx.rest;
      const poleL = rest ? LS.clone().addScaledVector(ctx.left, 0.4).addScaledVector(fwd, -0.15)
        : LS.clone().addScaledVector(ctx.left, 0.45).addScaledVector(_Y, 0.12).addScaledVector(fwd, 0.1);
      ik2(bn.upperarm_l, bn.lowerarm_l, bn.hand_l, ctx.bridgeW, poleL);
      if (rest) { orientHand(bn, 'l', ctx.bridgeFd, _rg.copy(fwd).negate()); if (bn.index_01_l) curlFingers(bn, 'l', _rd.set(0, -1, 0), 0.9); } // 握住架杆
      else { orientHand(bn, 'l', ctx.bridgeFd, _rg.copy(ctx.left).negate()); if (bn.index_01_l) curlFingers(bn, 'l', _rd.set(0, -1, 0), -0.12); }
      // 4) 右臂：握杆（手架：肘往上、往后，小臂竖直；架杆：肘往右外侧撑开，手在胸前压着杆尾）
      const RS = wpos(bn.upperarm_r, new V3());
      const poleR = rest ? RS.clone().addScaledVector(ctx.left, -0.6).addScaledVector(_Y, 0.15).addScaledVector(fwd, -0.1)
        : RS.clone().addScaledVector(_Y, 0.7).addScaledVector(fwd, -0.35).addScaledVector(ctx.left, -0.12);
      ik2(bn.upperarm_r, bn.lowerarm_r, bn.hand_r, ctx.gripW, poleR);
      if (rest) {
        orientHand(bn, 'r', _rf.copy(_Y).multiplyScalar(-0.7).addScaledVector(ctx.left, 0.7).normalize(), fwd);
        if (bn.index_01_r) curlFingers(bn, 'r', _rd.copy(ctx.left).multiplyScalar(0.5).addScaledVector(_Y, -1).normalize(), 1.1);
      } else {
        const fdR = _rf.copy(_Y).negate().addScaledVector(fwd, 0.25).normalize();
        orientHand(bn, 'r', fdR, fwd);
        if (bn.index_01_r) curlFingers(bn, 'r', ctx.left, 1.25);
      }
      // 没有标定表（骨骼不全）时退回老办法：完全俯身时记下左右肩、头相对脚底的位置（站位求解用）
      if (w >= 0.999 && !CAL.length) {
        const inv = _rm1.copy(av.root.matrixWorld).invert();
        const k = off.ok ? 0.3 : 1;
        off.rs.lerp(wpos(bn.upperarm_r, _ra).applyMatrix4(inv), k);
        off.ls.lerp(wpos(bn.upperarm_l, _ra).applyMatrix4(inv), k);
        off.hd.lerp(wpos(bn.Head, _ra).applyMatrix4(inv), k);
        off.ok = true;
      }
      // 按权重和动画值插值
      if (e < 0.999) {
        for (const n of RIG_BONES) { const b = bn[n]; if (!b) continue; (full[n] || (full[n] = new THREE.Quaternion())).copy(b.quaternion); b.quaternion.slerpQuaternions(base[n], full[n], e); }
        bn.pelvis.position.lerpVectors(baseP, bn.pelvis.position.clone(), e);
        // 刚开始俯身 / 快站直时手还没离开台框边：站着时那一下“往外挪”跟着权重慢慢退掉（不会一帧弹回台框里）
        if (reach && reach.fence) applyFence(reach.fence, 1 - e);
      }
    },
  };
  return api;
}

/**
 * 站位求解（世界坐标）：白球 (bu, bv)、出杆方向 aim、骨骼缓存 off → 脚底位置 / 朝向、桥手、杆的仰角、握杆点。
 * 人站在杆线后方：右肩在杆线右边一点、头在杆线正上方，左手刚好够得着桥手；被球台挡住就往后站、桥手跟着往后挪（远球 = 伸长手 + 加长杆）；
 * 白球贴近自己这边的库边时桥手架在台边上，杆抬高。
 */
function solveStance(t, bu, bv, aim, off, st) {
  const du = Math.cos(aim), dv = Math.sin(aim);
  const fx = -dv, fz = du, lx = du, lz = dv; // 世界：前 (fx, fz)，左 (lx, lz)
  const B = l2w(t, bu, bv, BED + R, st.ball || (st.ball = new V3()));
  const yaw = Math.atan2(fx, fz) + STANCE_OPEN, cy = Math.cos(yaw), sy = Math.sin(yaw);
  const rot = (o) => [o.x * cy + o.z * sy, -o.x * sy + o.z * cy];
  const along = (p) => -(p[0] * fx + p[1] * fz), side = (p) => p[0] * lx + p[1] * lz;
  // 有标定表：先按上次的前倾角查表求站位 → 算出头要多高 → 反查前倾角，迭代几次就稳定了
  let beta = st.betaP ?? 1.2;
  for (let it = 0, n = off.at ? 4 : 1; it < n; it++) {
    if (off.at) off.at(beta);
    stanceOnce(t, bu, bv, du, dv, fx, fz, lx, lz, B, yaw, rot, along, side, off, st);
    if (!off.at) break;
    const nb = off.betaFor(st.headY - 0.0); if (Math.abs(nb - beta) < 0.005) { beta = nb; break; }
    beta = nb;
  }
  if (off.at) { st.betaP = beta; off.at(beta); stanceOnce(t, bu, bv, du, dv, fx, fz, lx, lz, B, yaw, rot, along, side, off, st); }
  return st;
}
function stanceOnce(t, bu, bv, du, dv, fx, fz, lx, lz, B, yaw, rot, along, side, off, st) {
  const rs = rot(off.rs), ls = rot(off.ls), hd = rot(off.hd);
  // 左右：右肩在杆线右边 6 cm、头在杆线左边 2 cm（两者折中）
  const Lr = -((side(rs) + 0.06) + (side(hd) - 0.02)) / 2;
  // 白球沿出杆反方向走到外框的距离（桥手最多架到台边外沿往里 5 cm）
  const ex = Math.abs(du) > 1e-6 ? ((du > 0 ? -AO : AO) - bu) / -du : Infinity, ey = Math.abs(dv) > 1e-6 ? ((dv > 0 ? -BO : BO) - bv) / -dv : Infinity;
  const edge = Math.min(ex, ey);
  let sb = Math.min(BRIDGE_S, Math.max(0.09, edge - 0.05));
  const lsSide = Lr + side(ls), latW = lsSide - 0.03;
  const reach = Math.sqrt(Math.max(0.01, REACH_H * REACH_H - latW * latW));
  // 自然站位：左肩在桥手手腕后方 reach
  let Dr = sb + 0.06 + reach - along(ls);
  // 不能站进球台：脚底离外框至少 0.2 m
  const clear = (x, z) => { const [u, v] = w2l(t, x, z); return Math.hypot(Math.max(0, Math.abs(u) - AO), Math.max(0, Math.abs(v) - BO)); };
  const okAt = (D, L = Lr) => {
    const x = B.x - fx * D + lx * L, z = B.z - fz * D + lz * L;
    if (clear(x, z) < 0.2) return false;
    if (obsHit(t, x, z, 0.26)) return false; // 也别站进别的东西里（墙、椅子、别的球台）
    if (off.legs) for (const [p, m] of off.legs) { const q = rot(p); if (clear(x + q[0], z + q[1]) < m) return false; } // 膝盖 / 脚尖也别顶进台身
    return true;
  };
  if (!okAt(Dr)) { let D = Dr; for (let k = 0; k < 400 && !okAt(D); k++) D += 0.01; Dr = D; sb = Math.max(sb, Dr + along(ls) - reach - 0.06); }
  st.fwd = st.fwd || new V3(); st.fwd.set(fx, 0, fz); st.left = st.left || new V3(); st.left.set(lx, 0, lz);
  st.yaw = yaw;
  // 白球离自己这边的台边太远、手架不过去：用架杆（真斯诺克也是这样）。人站在台边稍俯身，右手在胸前握杆尾，左手按住搁在台边上的架杆
  if (sb > SB_MAX) {
    const Lq = -(side(hd) - 0.02);
    let D = edge + 0.1; for (let k = 0; k < 400 && !okAt(D, Lq); k++) D += 0.01;
    // 杆尾要抬高（碰到东西）：架头往白球挪近一点，杆更斜；架头要落在库边以内的台呢上（白球离身后的库边近时不搁到库边上）
    const enx = Math.abs(du) > 1e-6 ? ((du > 0 ? -HA : HA) - bu) / -du : Infinity, eny = Math.abs(dv) > 1e-6 ? ((dv > 0 ? -HB : HB) - bv) / -dv : Infinity;
    const rMax = REST_S - 0.06 * (st.tilt || 0), sCl = Math.min(enx, eny) - 0.07;
    // 架头放哪：① 台呢上（离身后的库边 7 cm 以内）；② 白球离身后的库边近、台呢上只能放得很近（杆太斜）：架头搁在后面的台边顶面上，
    // 离白球远一点、杆就平一些（真人也是这样：白球贴库要用架杆时，架杆头架在台边上）。杆过库边 / 台边要够高（打高一点也不够就把架头往前挪、杆更斜）
    const restAt = restPlace(bu, bv, du, dv, edge, rMax, sCl);
    const rS = restAt[0], onRailH = restAt[1];
    const headY = onRailH ? RAIL_TOP : BED;
    const elev = Math.atan2(REST_H - R + (headY - BED), rS);
    // 杆搁在架头上（仰角定了）：杆身经过库边 / 台边不够高就打高一点
    { const ce = Math.cos(elev), dW = (st.wantTy || 0) * 0.85 * R * ce; cueProfile(bu, bv, du, dv); const dm = PROF_N ? cueDMin(Math.tan(elev)) : -1; st.cueD = Math.min(Math.max(dW, dm), TIP_MAX * 0.85 * R * ce); st.ty = st.cueD / (0.85 * R * ce); }
    st.root = st.root || new V3(); st.root.set(B.x - fx * D + lx * Lq, 0, B.z - fz * D + lz * Lq);
    st.rest = true; st.elev = elev; st.sb = rS; st.Dr = D; st.onCloth = !onRailH;
    st.gripS0 = st.gripS = (D + along(rs) - 0.17) / Math.cos(elev);     // 右手在右肩前面一点（肘往外撑）
    st.restH = st.restH || new V3(); st.restH.set(B.x - fx * rS, headY, B.z - fz * rS);
    // 左手按在台边上；架杆从架头斜着伸到左手、再往后伸出去：往左偏一点，伸出去的那截从人左边过去（不穿过身体）
    const bk = Math.max(rS + 0.3, edge - 0.07), lat = clamp(0.32 * (bk - rS) / Math.max(0.3, D + 0.2 - rS), 0.2, 0.32);
    st.restB = st.restB || new V3(); st.restB.set(B.x - fx * bk + lx * lat, RAIL_TOP + 0.012, B.z - fz * bk + lz * lat);
    restOverRail(t, st);
    // 左手：掌心朝下按在架杆上，手指横过杆身往右包
    st.bridgeFd = st.bridgeFd || new V3(); st.bridgeFd.set(-lx * 0.75 + fx * 0.35, -0.45, -lz * 0.75 + fz * 0.35).normalize();
    setRestHand(st);
    // 左手够不着按架杆的那一点（人被墙 / 椅子 / 别的台挡着站得远、或架杆斜着伸向身体一侧）：沿架杆往人这边挪（架杆本来就比这长，手握得靠后一点）
    st.reachL = 0; st.reachFix = 0; st.reachL2 = 0;
    if (off.arm) {
      const lim = off.arm * 0.95, shx = st.root.x + ls[0], shy = off.ls.y, shz = st.root.z + ls[1];
      const dist = () => Math.hypot(st.bridgeW.x - shx, st.bridgeW.y - shy, st.bridgeW.z - shz);
      st.reachL = dist();
      if (st.reachL > lim) {
        _ror.copy(st.restH); _ror.y += REST_AX; _gD.subVectors(st.restB, _ror).normalize(); _gE.copy(st.restB);
        let best = st.reachL, bt = 0;
        for (let t2 = 0.01; t2 <= 2.6; t2 += 0.01) { // 站得很远（杆线几乎贴着台边走、人只能站到台角外）：左手不按在台边上，握着架杆尾端（架杆不够长就换长架杆）
          st.restB.copy(_gE).addScaledVector(_gD, t2); setRestHand(st);
          const d2 = dist(); if (d2 < best - 1e-4) { best = d2; bt = t2; } if (d2 <= lim) break;
        }
        st.restB.copy(_gE).addScaledVector(_gD, bt); restOverRail(t, st); setRestHand(st); st.reachFix = bt; st.reachL2 = dist();
        // 顺着架杆往回挪也够不着（架杆斜着伸向台里、人站在台角外很远）：架杆从架头直接伸到左手跟前——左手在左肩前下方握住尾端
        if (st.reachL2 > lim) {
          _ror.copy(st.restH); _ror.y += REST_AX;
          _gD.set(shx, shy, shz).sub(_ror); const L0 = _gD.length(); _gD.multiplyScalar(1 / L0);
          for (let k = 0; k < 12; k++) {
            st.restB.copy(_ror).addScaledVector(_gD, Math.max(0.3, L0 - lim * (0.75 - 0.05 * k))); // 握点离左肩 0.75 臂长，够不着就再近一点
            restOverRail(t, st); setRestHand(st); st.reachL2 = dist(); st.reachFix = -1;
            if (st.reachL2 <= lim) break;
          }
        }
      }
    }
    const sHead = D + along(hd);
    st.headY = BED + R + Math.max(0, sHead) * Math.tan(elev) + 0.22;
    return st;
  }
  st.rest = false;
  // 桥手落点：台呢 / 台边
  const pu = bu - du * sb, pv = bv - dv * sb, onCloth = Math.abs(pu) < HA - 0.06 && Math.abs(pv) < HB - 0.06;
  const palmY = onCloth ? BED : RAIL_TOP, rest = onCloth ? BED + 0.042 : RAIL_TOP + 0.024; // 台边架杆：杆夹在食指、中指之间，离台边顶面 2–3 cm
  // tilt：杆尾碰到东西时把桥手架高（手指撑起来），杆更斜
  const elev0 = Math.max(0.035, Math.atan2(rest - (BED + R), sb)), elevT = elev0 + 0.045 * (st.tilt || 0);
  // 杆线经过库边 / 台边 / 袋角皮革：按真实高度抬杆尾、打高一点（cueLift）；桥手跟着架高（杆搁在桥手上：杆轴在桥手处高出 Δ + sb·(tanθ − tanθ0)）
  const [lT, lD] = cueLift(bu, bv, du, dv, Math.tan(elevT), (st.wantTy || 0) * 0.85 * R * Math.cos(elevT));
  const elev = Math.atan(lT), dyB = sb * (lT - Math.tan(elev0)) + Math.max(-0.012, lD);
  st.cueD = lD; st.ty = lD / (0.85 * R * Math.cos(elev));
  st.root = st.root || new V3(); st.root.set(B.x - fx * Dr + lx * Lr, 0, B.z - fz * Dr + lz * Lr);
  st.yaw = yaw; st.elev = elev; st.sb = sb; st.Dr = Dr; st.onCloth = onCloth;
  st.fwd = st.fwd || new V3(); st.fwd.set(fx, 0, fz); st.left = st.left || new V3(); st.left.set(lx, 0, lz);
  // 握杆点：右肩后方 GRIP_BACK 处、杆轴上（离球心的杆轴距离）；杆够不够长由 applyGear 处理（握点不超出杆尾）
  st.gripS0 = st.gripS = (Dr + along(rs) + GRIP_BACK) / Math.cos(elev);
  // 桥手：手掌在杆线左边（杆架在右侧拇指和食指根部的虎口上，不从手腕里穿过去），手指朝前略偏左，手腕在掌心后上方、离杆线约 4 cm
  const ca = Math.cos(0.2), sa = Math.sin(0.2);
  st.bridgeFd = st.bridgeFd || new V3(); st.bridgeFd.set(fx * ca + lx * sa, -0.24, fz * ca + lz * sa).normalize();
  st.palm = st.palm || new V3(); st.palm.set(B.x - fx * sb + lx * 0.056, palmY + 0.012, B.z - fz * sb + lz * 0.056);
  st.bridgeW = st.bridgeW || new V3(); st.bridgeW.copy(st.palm).addScaledVector(st.bridgeFd, -0.075); st.bridgeW.y = palmY + 0.045 + dyB;
  // 头骨高度：杆在头下方那一处的高度 + 0.2 m
  const sHead = Dr + along(hd);
  st.headY = BED + R + Math.max(0, sHead) * Math.tan(elev) + 0.2; // 头骨在杆上方 20 cm ≈ 下巴离杆 8–10 cm
  return st;
}
/**
 * 架杆头放哪（沿出杆反方向离白球 rS）：返回 [rS, 搁在台边顶面上?]。
 * 台呢上能放到 rMax 就放台呢上；白球离身后的库边近（台呢上最远只能放 sCl < rMax）就在台呢 / 后面的台边顶面两处里挑杆最平、又能让杆身过库边 / 台边的那个
 */
const _rpOut = [0, false];
function restPlace(bu, bv, du, dv, edge, rMax, sCl) {
  if (sCl >= rMax) { _rpOut[0] = rMax; _rpOut[1] = false; return _rpOut; }
  cueProfile(bu, bv, du, dv);
  const ok = (rS, hy) => { const T = hy / rS, ce = Math.cos(Math.atan(T)); return !PROF_N || cueDMin(T) <= TIP_MAX * 0.85 * R * ce; };
  // 杆身过库边 / 台边够高：rS 再大（杆更平）就不行了的那一点（rS 从 hi 往 lo 找）
  const fit = (lo, hi, hy) => { if (ok(hi, hy)) return hi; if (!ok(lo, hy)) return -1; let a = lo, b = hi; for (let i = 0; i < 10; i++) { const m = (a + b) / 2; if (ok(m, hy)) a = m; else b = m; } return a; };
  const hyC = REST_H - R, hyR = REST_H - R + (RAIL_TOP - BED);
  let best = null, bestT = Infinity;
  if (sCl >= 0.1) { const r = fit(0.1, Math.min(rMax, sCl), hyC); if (r > 0 && hyC / r < bestT) { bestT = hyC / r; best = [r, false]; } }
  // 后面的台边顶面：架头底座前后 3 cm 都在台边顶面上（不落到袋口、皮革、库边胶条上）
  const onRail = (s) => { for (const d of [-0.03, 0, 0.03]) if (tableTop(bu - du * (s + d), bv - dv * (s + d)) !== RAIL_TOP) return false; return true; };
  let s0 = -1, s1 = -1;
  for (let s = Math.max(0.05, sCl); s < Math.min(edge - 0.035, 1.2); s += 0.005) { if (onRail(s)) { if (s0 < 0) s0 = s; s1 = s; } else if (s0 >= 0) break; }
  if (s0 >= 0) { const r = fit(s0, clamp(rMax + 0.1, s0, s1), hyR); if (r > 0 && hyR / r < bestT) { bestT = hyR / r; best = [r, true]; } }
  if (!best) { // 都不行（不该出现）：照原来的放法（台呢上尽量远 / 台边顶面）
    const r = Math.min(rMax, Math.max(0.1, sCl)), pu = bu - du * r, pv = bv - dv * r; best = [r, Math.abs(pu) > HA - 0.03 || Math.abs(pv) > HB - 0.03];
  }
  _rpOut[0] = best[0]; _rpOut[1] = best[1]; return _rpOut;
}
/** 架杆从架头斜着往上伸到左手：经过库边 / 台边的那一截杆身要在台边顶面上方（半径 + 3 mm），不从台边里穿过去；不够高就把左手按的那一点抬高 */
const _ror = new V3();
function restOverRail(t, st) {
  const H = _ror.copy(st.restH); H.y += REST_AX;
  const B = st.restB, dx = B.x - H.x, dz = B.z - H.z;
  if (dx * dx + dz * dz < 1e-6) return;
  if (B.y < H.y + 0.005) B.y = H.y + 0.005; // 往手那边不往下走（架头搁在台边上时，后面那截不会往下插进台边）
  // 沿杆身（架头往后、直到伸出台框）按真实顶面（库边 / 台边 / 袋角皮革）逐点要求：杆身底下离台面 ≥ 3 mm（杆身半径按最粗的 11 mm）
  const hl = Math.hypot(dx, dz), ex = dx / hl, ez = dz / hl, r = 0.011;
  const u0 = H.z - t.cz, v0 = t.cx - H.x, eu = ez, ev = -ex, lu = -ev, lv = eu; // 局部：u = z − cz，v = cx − x
  let need = B.y, seen = false;
  for (let s = 0.03; s < 2.8; ) {
    const u = u0 + eu * s, v = v0 + ev * s, au = Math.abs(u), av = Math.abs(v);
    if (au > AO + 0.03 || av > BO + RAIL_BULGE + 0.06) { if (seen || s > 0.1) break; s += 0.006; continue; }
    seen = true;
    const inner = au < HA - 0.035 && av < HB - 0.035 && !(au < 0.2 && av > HB - 0.1);
    if (!inner) {
      let top = -1;
      for (const [l, dep] of PROF_L) { const tp = tableTop(u + lu * l * r, v + lv * l * r); if (tp > 0) top = Math.max(top, tp + dep * r + CUE_CLR); }
      const g = Math.max(0.005, s - 0.006) / hl; // 采样间隔前端（偏保守）
      if (top > H.y) need = Math.max(need, H.y + (top - H.y) / g);
    }
    s += inner ? 0.02 : 0.006;
  }
  B.y = need;
}
/** 从 A 沿 d 走多远（水平方向）才离开 t 台外框 m 以外（A 本身就在外面 = 0；最多 1.5 m） */
function sOutside(t, A, d, m) {
  if (!t) return 0;
  for (let s = 0; s < 1.5; s += 0.01) { const u = Math.abs(A.z + d.z * s - t.cz), v = Math.abs(t.cx - (A.x + d.x * s)); if (u > AO + m || v > BO + m) return s; }
  return 1.5;
}
/** 杆轴上离球心 s 处的世界坐标（gap 不算在内） */
function cueAxisPoint(st, s, out) { const ce = Math.cos(st.elev), se = Math.sin(st.elev); return out.set(st.ball.x - st.fwd.x * s * ce, st.ball.y + s * se, st.ball.z - st.fwd.z * s * ce); }
/** 把一支（挂在场景里的）杆摆到杆线上：杆头离白球 gap */
const _cq = new THREE.Quaternion(), _cp = new V3(), _cs = new V3(), _cq2 = new THREE.Quaternion(), _cp2 = new V3(), _cs2 = new V3(), _cm = new THREE.Matrix4();
function cueLineMatrix(st, gap, ty, out) {
  cueAxisPoint(st, R + gap, _cp); _cp.y += ty * R * 0.85 * Math.cos(st.elev);
  const ce = Math.cos(st.elev), se = Math.sin(st.elev);
  _rd.set(st.fwd.x * ce, -se, st.fwd.z * ce); // 杆尾 → 杆头
  _cq.setFromUnitVectors(_rg.set(0, 0, 1), _rd);
  _cs.set(1, 1, 1);
  return out.compose(_cp, _cq, _cs);
}

// ---------------- 球杆摆放 ----------------
/** 把一支杆摆到白球后面：base = [u, v, aim]，gap = 杆头离白球多远，st = 站位离白球多远（球离台边远的时候用加长杆） */
function placeCueMesh(mesh, t, base, gap, st, tx = 0, ty = 0, elevDeg = 0) {
  const du = Math.cos(base[2]), dv = Math.sin(base[2]);
  if (mesh.parent !== t.grp) t.grp.add(mesh);
  // 杆头对着击球点（左右 / 上下偏一点）；扎杆时杆尾抬起来
  const elev = 0.075 + elevDeg * Math.PI / 180, ce = Math.cos(elev), se = Math.sin(elev);
  const ox = tx * R * 0.85, oy = ty * R * 0.85 * Math.cos(elevDeg * Math.PI / 180);
  mesh.position.set(base[0] - du * (R + gap) * ce - dv * ox, BED + R + 0.004 + (R + gap) * se + oy, base[1] - dv * (R + gap) * ce + du * ox);
  mesh.rotation.set(elev, Math.atan2(du, dv), 0, 'YXZ');
  mesh.scale.set(1, 1, 1); // 杆长不变
  // 白球离站位远：杆尾拧一节加长把（固定长度的实物）。只在杆尾不在画面里的时候装 / 卸（第一人称时杆尾在镜头后面），不会凭空冒出来；扎杆时不用
  const ex = mesh.userData.ext, want = se <= 0.3 && st + 0.35 > CUE_LEN + 0.1;
  if (ex && ex.visible !== want) {
    mesh.updateMatrixWorld(true);
    if (!mesh.visible || (!onScreen(mesh, -CUE_LEN) && !onScreen(mesh, -CUE_LEN - EXT_LEN))) ex.visible = want;
  }
}
const _osv = new V3();
function onScreen(mesh, z) { _osv.set(0, 0, z).applyMatrix4(mesh.matrixWorld).project(camera); return _osv.z < 1 && Math.abs(_osv.x) < 1.15 && Math.abs(_osv.y) < 1.15; }
const _cb = [0, 0, 0];
function placeCue(t) {
  const c = t.balls[0];
  let base = G2.cueBase; if (!base) { _cb[0] = c.u; _cb[1] = c.v; _cb[2] = t.aim; base = _cb; }
  placeCueMesh(cueWorld, t, base, G2.gap, G2.lastStanceDist || 1, G2.tipX, G2.tipY, G2.elev);
}

// ---------------- 器材：加长把 / 长杆 / 普通架杆 / 长架杆 ----------------
// 都是固定长度的实物（不会伸缩）：每张台两条长边的裙板外各有一排铜挂钩，挂着一整套（实例化网格，一种器材一次绘制）。
// 老陈要用时走到挂钩前伸手取下，用完挂回原处。局部坐标：+z = 朝前（杆头 / 架头 / 加长把的接口那头），前端在 z = 0。
const CUE_LEN = 1.45, EXT_LEN = 0.6, LONG_LEN = 3.05;  // 球杆 / 加长把 / 长杆（10 英尺 long butt：竖着拿杆头 3.09 m，在低天花木梁 3.17 m 下面）
const GEAR_LEN = { cue: CUE_LEN, ext: CUE_LEN + EXT_LEN, long: LONG_LEN };
const REST_LEN = { restS: 1.55, restL: 2.75 };              // 普通架杆 / 长架杆
const REST_AX = 0.035;   // 架杆杆身轴线在架头原点上方多高（架头原点 = 架子底，搁在台呢上）
const BUTT_Y = 0.04;     // 站着拿：尾端离地多高
const GRAB_B = 0.76;     // 站着拿：手握在离尾端多远
const PIECE_LEN = { restS: REST_LEN.restS, restL: REST_LEN.restL, ext: EXT_LEN, longB: LONG_LEN, cue: CUE_LEN };
// 加长把握在接头那一头往下 13 cm（拧到提在肚子前的杆尾上时手在 0.8 m 左右，不用蹲下去；握中间要蹲到骨盆 0.55 m）
const PIECE_GRAB = { restS: GRAB_B, restL: GRAB_B, ext: EXT_LEN - 0.13, longB: GRAB_B, cue: GRAB_B };
// 挂钩上的位置（球台局部）：fu = 前端的 u，du = 前端朝 ±u，y = 杆轴高度，off = 杆轴在台边外沿外面多远
// 普通架杆和加长把在中袋两边的上排，长架杆、长杆在下排（横跨中袋，挂得更靠外，不碰袋网）；自己的杆换长杆时挂在长杆的位置上
const HOOK = {
  restS: { fu: 1.70, du: 1, y: 0.785, off: 0.045 },
  ext: { fu: -0.16, du: 1, y: 0.785, off: 0.022 },
  restL: { fu: -1.75, du: -1, y: 0.745, off: 0.065 },
  longB: { fu: -1.60, du: -1, y: 0.705, off: 0.03 },
  cue: { fu: -1.60 + LONG_LEN - CUE_LEN, du: -1, y: 0.705, off: 0.03 },
};
// 取放时站在离台框外沿多远（弯腰伸手够得着挂钩，头不伸到台面上方）。下排（杆 / 长杆，0.705 m）要屈膝蹲下去够：站远一点，
// 膝盖往前顶也离台身裙板 6 cm 以上；拧 / 卸加长把时右手还提着杆，也站远一点
const HOOK_STAND = 0.34, HOOK_STAND_P = { cue: 0.41, longB: 0.41, ext: 0.4, restL: 0.36, restS: 0.34 };
const HOOK_F = { restS: [0.2, 0.8], ext: [0.2, 0.75], restL: [0.2, 0.8], longB: [0.15, 0.644, 0.93] };
const GEARI = {};
const slotIdx = (t, sv) => t.idx * 2 + (sv > 0 ? 1 : 0);
function initGearGeometry() {
  const lathe = (pts, L) => {
    const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 10);
    const pa = g.attributes.position, uv = g.attributes.uv; for (let k = 0; k < pa.count; k++) uv.setY(k, pa.getY(k) / L);
    g.rotateX(Math.PI / 2); g.translate(0, 0, -L); return g;
  };
  // 加长把：乌木 + 胶头（贴图取球杆贴图里杆尾那一段：UV 0..0.4）
  G.ext = lathe([[0.0001, 0], [0.0136, 0.0005], [0.0149, 0.014], [0.0146, EXT_LEN - 0.004], [0.014, EXT_LEN], [0.0001, EXT_LEN]], EXT_LEN);
  { const uv = G.ext.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setY(k, uv.getY(k) * 0.4); }
  // 长杆（半截杆 / long butt，2.95 m）：和球杆同一张贴图，杆尾更粗
  const LL = LONG_LEN, rl = (f) => (f < 0.35 ? 0.0168 - f * 0.005 : 0.015 - (f - 0.35) / 0.65 * 0.0101);
  G.longB = lathe([[0.0001, 0], [0.0152, 0.0005], [rl(0.01), 0.01 * LL], [rl(0.35), 0.35 * LL], [rl(0.988), 0.988 * LL], [0.0049, 0.9881 * LL], [0.0047, LL - 0.0006], [0.0001, LL]], LL);
  // 架杆杆身（前细后粗）+ 铜“X”架头
  const shaft = (L) => { const g = new THREE.CylinderGeometry(0.0085, 0.011, L, 8, 1); g.rotateX(Math.PI / 2); g.translate(0, REST_AX, -L / 2 - 0.006); return g; };
  G.restShaftS = shaft(REST_LEN.restS - 0.006); G.restShaftL = shaft(REST_LEN.restL - 0.006);
  const xg = []; for (const s of [-1, 1]) { const b = new THREE.BoxGeometry(0.012, 0.1, 0.012); b.rotateZ(s * 0.62); b.translate(0, 0.04, 0); xg.push(b.toNonIndexed()); }
  const hub = new THREE.CylinderGeometry(0.014, 0.014, 0.03, 10); hub.rotateX(Math.PI / 2); hub.translate(0, REST_AX, -0.012); xg.push(hub.toNonIndexed());
  G.restHead = mergeGeometries(xg);
}
const _hkY = new V3(0, 1, 0), _hkZ = new V3();
/** 器材挂在 t 台 sv 那条长边挂钩上的姿态（p = 前端杆轴上的点，q = 朝向） */
function hookPose(piece, t, sv, out) {
  const H = HOOK[piece];
  l2w(t, H.fu, sv * (BO + H.off), H.y, out.p);
  _hkZ.set(0, 0, H.du); // 球台 +u = 世界 +z
  basisQ(_hkZ, _hkY, out.q);
  return out;
}
const _pm4 = new THREE.Matrix4(), _pv = new V3(), _one = new V3(1, 1, 1);
/** 把一件器材摆到姿态 P（只改位置 / 朝向，缩放永远是 1） */
function setPiece(piece, si, P) {
  if (piece === 'cue') { if (opp) { opp.cueW.position.copy(P.p); opp.cueW.quaternion.copy(P.q); } return; }
  const im = GEARI[piece]; if (!im) return;
  if (piece === 'restS' || piece === 'restL') {
    _pv.set(0, 1, 0).applyQuaternion(P.q).multiplyScalar(-REST_AX).add(P.p);
    _pm4.compose(_pv, P.q, _one);
    im.setMatrixAt(si, _pm4); im.instanceMatrix.needsUpdate = true;
    GEARI.head.setMatrixAt((piece === 'restS' ? 0 : 8) + si, _pm4); GEARI.head.instanceMatrix.needsUpdate = true;
    return;
  }
  _pm4.compose(P.p, P.q, _one); im.setMatrixAt(si, _pm4); im.instanceMatrix.needsUpdate = true;
}
/** 建造时：实例化网格 + 每张台两边的挂钩（烘焙进铜的批次，不多一次绘制） */
function buildGear() {
  initGearGeometry();
  const mk = (geo, m, n) => { const im = new THREE.InstancedMesh(geo, m, n); im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false; scene.add(im); return im; };
  GEARI.restS = mk(G.restShaftS, M.mahoganyDark, 8); GEARI.restL = mk(G.restShaftL, M.mahoganyDark, 8);
  GEARI.head = mk(G.restHead, M.brass, 16); GEARI.ext = mk(G.ext, M.cue, 8); GEARI.longB = mk(G.longB, M.cue, 8);
  const P = { p: new V3(), q: new THREE.Quaternion() };
  const hookG = boxGeo(0.012, 0.01, 1), lipG = boxGeo(0.012, 0.026, 0.008);
  for (const t of TABLES) for (const sv of [-1, 1]) {
    const si = slotIdx(t, sv);
    for (const pc of ['restS', 'restL', 'ext', 'longB']) {
      setPiece(pc, si, hookPose(pc, t, sv, P));
      // 铜挂钩：从裙板伸出来托住杆身，外头往上翘
      const H = HOOK[pc], len = PIECE_LEN[pc], r = pc === 'longB' ? 0.016 : pc === 'ext' ? 0.0148 : 0.011;
      for (const f of HOOK_F[pc]) {
        const u = H.fu - H.du * len * f, y = H.y - r - 0.005, v0 = BO - 0.022, v1 = BO + H.off + r + 0.006;
        bake(hookG, M.brass, t.grp.matrixWorld, u, y, sv * (v0 + v1) / 2, 0, 0, 0, 1, 1, v1 - v0);
        bake(lipG, M.brass, t.grp.matrixWorld, u, y + 0.012, sv * (v1 + 0.004));
      }
    }
  }
}

// ---- 选器材：最短够得着的那套；杆尾 / 架杆碰到房间里的东西就换站姿（抬一点杆尾） ----
/** 杆要多长：握杆点后面至少还要留一截（手架 10 cm、架杆 7.5 cm） */
/** 老陈够不够得着：白球沿出杆反方向到台框外沿的距离不能超过长杆（再远就得站到台尾外面老远，真人也打不了；人机避开这种杆） */
// 给了球台 t：白球离台框远（≥ 2.4 m）时再按真实站位看一眼——人只能站在台框外 20 cm 以外，长杆杆尾够不着右手（差 8 cm 以上）也算够不着
// （不然人机会去打这种杆：俯下去以后右手离杆尾几十厘米、架杆也够不着）
const _crSt = { wantTy: 0 };
function canReach(cu, cv, aim, t = null) {
  const du = Math.cos(aim), dv = Math.sin(aim);
  const ex = Math.abs(du) > 1e-6 ? ((du > 0 ? -AO : AO) - cu) / -du : Infinity, ey = Math.abs(dv) > 1e-6 ? ((dv > 0 ? -BO : BO) - cv) / -dv : Infinity;
  const e = Math.min(ex, ey);
  if (e > LONG_LEN - 0.03) return false;
  if (!t || e < 2.4) return true;
  solveGear(t, cu, cv, aim, opp && opp.rig ? opp.rig.off : DEF_OFF, _crSt);
  return _crSt.gripS >= _crSt.gripS0 - 0.08;
}
function chooseCue(st) {
  const need = st.gripS0 - R + (st.rest ? 0.075 : 0.1);
  return need <= CUE_LEN ? 'cue' : (need <= CUE_LEN + EXT_LEN || !st.rest) ? 'ext' : 'long';
}
/** 架杆要多长：架头到左手 + 手后面至少 12 cm */
function chooseRest(st) {
  if (!st.rest) return null;
  _gC.copy(st.restH); _gC.y += REST_AX;
  return st.restB.distanceTo(_gC) + 0.12 <= REST_LEN.restS ? 'restS' : 'restL';
}
/** 按拿着的器材修正站位：握杆点不能超出杆尾；架杆太短（极少）就让左手往台里多伸一点按住 */
function setRestHand(st) {
  st.palm = st.palm || new V3(); st.palm.copy(st.restB); st.palm.y += 0.028;
  st.bridgeW = st.bridgeW || new V3(); st.bridgeW.copy(st.palm).addScaledVector(st.bridgeFd, -0.07); st.bridgeW.y = st.restB.y + 0.048;
}
function applyGear(st, cue, rest) {
  st.Lc = GEAR_LEN[cue] || CUE_LEN;
  st.gripS = Math.min(st.gripS0, st.Lc + R - (st.rest ? 0.075 : 0.1));
  st.Lr = 0;
  if (st.rest && rest) {
    const Lr = REST_LEN[rest]; st.Lr = Lr;
    _gC.copy(st.restH); _gC.y += REST_AX;
    const d = st.restB.distanceTo(_gC);
    if (d > Lr - 0.12) { st.restB.sub(_gC).multiplyScalar((Lr - 0.12) / d).add(_gC); setRestHand(st); }
  }
  return st;
}
const _gA = new V3(), _gB = new V3(), _gC = new V3(), _gD = new V3(), _gE = new V3();
const _obsCache = new Map();
/** 球台附近会挡杆 / 挡人的碰撞盒（不含这张台自己、老陈自己）：建好以后就不变，缓存起来 */
function nearObstacles(t) {
  let L = _obsCache.get(t); if (L) return L;
  L = [];
  for (const b of world.colliders) {
    if (b.min.x > 1e8 || b.max.y < 0.3 || b.min.y > 2.4) continue;
    if (opp && (b === opp.mc.box || b === opp.homeBox || b === opp.gearBox)) continue;
    if (Math.abs(b.min.x - (t.cx - BO)) < 0.02 && Math.abs(b.max.z - (t.cz + AO)) < 0.02) continue; // 这张台自己（杆本来就架在台上）
    if (b.max.x < t.cx - BO - 4 || b.min.x > t.cx + BO + 4 || b.max.z < t.cz - AO - 4 || b.min.z > t.cz + AO + 4) continue;
    L.push(b);
  }
  if (world.colliders.length > 20) _obsCache.set(t, L);
  return L;
}
const inRoom = (x, z, m) => x > RM.x1 + m && x < RM.x2 - m && z > RM.z1 + m && z < RM.z2 - m;
/** 站位（脚底圆）碰不碰东西 */
function obsHit(t, x, z, r) {
  if (!inRoom(x, z, r)) return true;
  for (const b of nearObstacles(t)) if (x > b.min.x - r && x < b.max.x + r && z > b.min.z - r && z < b.max.z + r) return true;
  return false;
}
function segBox(A, B, r, b) {
  let t0 = 0, t1 = 1;
  for (const ax of ['x', 'y', 'z']) {
    const d = B[ax] - A[ax], lo = b.min[ax] - r, hi = b.max[ax] + r;
    if (Math.abs(d) < 1e-9) { if (A[ax] < lo || A[ax] > hi) return false; continue; }
    let ta = (lo - A[ax]) / d, tb = (hi - A[ax]) / d; if (ta > tb) { const s = ta; ta = tb; tb = s; }
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); if (t0 > t1) return false;
  }
  return true;
}
function segPt2(A, B, px, pz) {
  const dx = B.x - A.x, dz = B.z - A.z, l2 = dx * dx + dz * dz, k = l2 > 1e-9 ? clamp(((px - A.x) * dx + (pz - A.z) * dz) / l2, 0, 1) : 0;
  return Math.hypot(A.x + dx * k - px, A.z + dz * k - pz);
}
/** 一段杆（A → B）碰不碰：房间里的东西、墙、玩家（看老陈打球时玩家站的位置） */
const _plW = new V3();
function segHitAll(t, A, B, r) {
  if (!inRoom(B.x, B.z, r) || !inRoom(A.x, A.z, r)) return 'wall';
  for (const b of nearObstacles(t)) if (segBox(A, B, r, b)) return 'obstacle';
  if (avatar && active === t && getMode() === 'snooker') {
    let px = avatar.root.position.x, pz = avatar.root.position.z;
    if (G2.phase === 'ai' && G2.waitS != null) { perimPos(G2.waitS, 0.5, _opl2); l2w(t, _opl2[0], _opl2[1], 0, _plW); px = _plW.x; pz = _plW.z; }
    if (segPt2(A, B, px, pz) < 0.3 + r) return 'player';
  }
  return '';
}
const _opl2 = [0, 0];
/** 这一杆的杆（握杆点 → 杆尾）和架杆（左手 → 架杆尾）有没有戳到东西 */
function gearBlocked(t, st) {
  cueAxisPoint(st, st.gripS + 0.02, _gA); cueAxisPoint(st, R + 0.03 + st.Lc, _gB);
  let hit = segHitAll(t, _gA, _gB, 0.02); if (hit) return 'cue:' + hit;
  if (st.rest && st.Lr) {
    _gC.copy(st.restH); _gC.y += REST_AX; _gD.subVectors(st.restB, _gC).normalize(); _gE.copy(_gC).addScaledVector(_gD, st.Lr);
    hit = segHitAll(t, st.restB, _gE, 0.015); if (hit) return 'rest:' + hit;
  }
  return '';
}
/** 站位 + 器材：tilt 0 → 2 = 杆尾越抬越高（手架抬高、架杆架头往白球挪），直到什么都不碰 */
function solveGear(t, bu, bv, aim, off, st) {
  for (let tilt = 0; tilt <= 2; tilt++) {
    st.tilt = tilt;
    solveStance(t, bu, bv, aim, off, st);
    const cue = chooseCue(st), rest = chooseRest(st);
    applyGear(st, cue, rest);
    st.gear = { cue, rest };
    st.blocked = gearBlocked(t, st);
    if (!st.blocked) return st;
  }
  // 怎么都碰（目前球房里没有这种位置）：用不抬杆的那套
  const b = st.blocked; st.tilt = 0; solveStance(t, bu, bv, aim, off, st);
  const cue = chooseCue(st), rest = chooseRest(st); applyGear(st, cue, rest); st.gear = { cue, rest }; st.blocked = b;
  return st;
}

// ---------------- 自由球：在 D 区里摆母球 ----------------
let placeGfx = null, placeWarm = true;
function makePlaceGfx() {
  const g = new THREE.Group();
  const dG = new THREE.CircleGeometry(D_R, 40, Math.PI / 2, Math.PI); dG.rotateX(-Math.PI / 2);
  const dFill = new THREE.Mesh(dG, new THREE.MeshBasicMaterial({ color: 0xfff0a8, transparent: true, opacity: 0.14, depthWrite: false, toneMapped: false }));
  dFill.position.set(BAULK_U, BED + 0.0009, 0);
  const rG = new THREE.RingGeometry(R * 1.2, R * 1.6, 32); rG.rotateX(-Math.PI / 2);
  const ring = new THREE.Mesh(rG, new THREE.MeshBasicMaterial({ color: 0x7dff9a, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }));
  const ghost = new THREE.Mesh(G.ball, new THREE.MeshBasicMaterial({ color: 0xff5a4a, transparent: true, opacity: 0.4, depthWrite: false }));
  const handTex = canvasTex(128, 128, (cg, w, h) => {
    cg.clearRect(0, 0, w, h); cg.textAlign = 'center'; cg.textBaseline = 'middle';
    cg.font = '92px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
    cg.shadowColor = 'rgba(0,0,0,0.55)'; cg.shadowBlur = 8; cg.fillText('✋', w / 2, h / 2 + 6);
  });
  const hand = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 0.08), new THREE.MeshBasicMaterial({ map: handTex, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }));
  for (const o of [dFill, ring, ghost, hand]) { o.renderOrder = 4; g.add(o); }
  placeGfx = { g, dFill, ring, ghost, hand };
  return g;
}
/** 画 D 区高亮 + 母球下的圈（合法绿 / 不合法红）+ 光标处的虚影 + 悬在母球上方的“手” */
function showPlaceGfx(t, cu, cv, ok, hand, bob) {
  const P = placeGfx; if (!P) return;
  if (P.g.parent !== t.grp) t.grp.add(P.g);
  P.g.visible = true;
  const c = t.balls[0];
  P.dFill.material.opacity = 0.11 + 0.05 * Math.sin(G2.t * 4);
  if (ok) P.ring.position.set(c.u, BED + 0.0012, c.v); else P.ring.position.set(cu, BED + 0.0012, cv);
  P.ring.material.color.setHex(ok ? 0x7dff9a : 0xff5a4a);
  P.ghost.visible = !ok; P.ghost.position.set(cu, BED + R, cv);
  P.hand.visible = hand;
  if (hand) { P.hand.position.set(c.u, BED + R + 0.075 + bob, c.v); P.hand.quaternion.copy(t.grp.quaternion).invert().multiply(camera.quaternion); }
}
function hidePlaceGfx() { if (placeGfx) placeGfx.g.visible = false; }
const _cl = [0, 0];
function startPlace(t) {
  G2.phase = 'place'; G2.t = 0; G2.charging = false; G2.cueBase = null; setPowerBar(0); softCam();
  const c = t.balls[0];
  if (!c.on || c.fall || !inD(c.u, c.v) || !free(t, c.u, c.v, c)) ballInHand(t);
  G2.pu = c.u; G2.pv = c.v; G2.placeOk = true; G2.placeWhy = '';
  refreshHud(t);
}
/** 光标最多离开 D 区 6 cm（不会跑丢） */
function boundCursor() {
  G2.pu = clamp(G2.pu, -HA + R + 0.002, BAULK_U + 0.06);
  G2.pv = clamp(G2.pv, -HB + R, HB - R);
  const du = G2.pu - BAULK_U, r = Math.hypot(du, G2.pv), lim = D_R + 0.06;
  if (r > lim) { G2.pu = BAULK_U + du / r * lim; G2.pv = G2.pv / r * lim; }
}
/** 按“屏幕方向”移动光标（右 dx 米、上 dy 米）：从镜头朝向换算到台面局部坐标，俯视 / 斜看都对得上 */
const _sr = new V3(), _su = new V3();
function screenMove(dx, dy) {
  camera.updateMatrixWorld();
  _sr.setFromMatrixColumn(camera.matrixWorld, 0); _sr.y = 0;
  _su.setFromMatrixColumn(camera.matrixWorld, 1); _su.y = 0;
  if (_su.lengthSq() < 1e-6) { _su.setFromMatrixColumn(camera.matrixWorld, 2).negate(); _su.y = 0; }
  _sr.normalize(); _su.normalize();
  const wx = _sr.x * dx + _su.x * dy, wz = _sr.z * dx + _su.z * dy;
  G2.pu += wz; G2.pv -= wx; // 世界 → 局部：du = dz，dv = -dx
}
const _ray = new THREE.Raycaster(), _ndc = new THREE.Vector2(), _bedPl = new THREE.Plane(new V3(0, 1, 0), -(BED + R)), _hit = new V3();
/** 鼠标没锁定时：母球直接跟着光标走（射线打到台面上） */
function placeFromMouse(e) {
  const t = active; if (!t || G2.phase !== 'place' || getMode() !== 'snooker' || isMenuOpen()) return false;
  _ndc.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  _ray.setFromCamera(_ndc, camera);
  if (!_ray.ray.intersectPlane(_bedPl, _hit)) return false;
  G2.pu = _hit.z - t.cz; G2.pv = t.cx - _hit.x; boundCursor();
  return true;
}
addEventListener('mousemove', (e) => { if (IS_TOUCH || document.pointerLockElement || e.target !== canvasEl) return; placeFromMouse(e); });
function placeUpdate(t, dt) {
  const fine = keys.ShiftLeft || keys.ShiftRight || G2.fine;
  const rate = (fine ? 0.06 : 0.3) * dt;
  let mx = 0, my = 0;
  if (keys.KeyW || keys.ArrowUp) my += 1; if (keys.KeyS || keys.ArrowDown) my -= 1;
  if (keys.KeyD || keys.ArrowRight) mx += 1; if (keys.KeyA || keys.ArrowLeft) mx -= 1;
  if (mx || my) screenMove(mx * rate, my * rate);
  boundCursor();
  const c = t.balls[0];
  const okD = inD(G2.pu, G2.pv), okFree = free(t, G2.pu, G2.pv, c);
  G2.placeOk = okD && okFree;
  G2.placeWhy = !okD ? '超出 D 区了' : !okFree ? '和别的球挨得太近' : '';
  // 母球停在最近的合法位置（夹回 D 区）；夹回去也放不下就留在上一个合法位置
  if (G2.placeOk) { c.u = G2.pu; c.v = G2.pv; }
  else { clampToD(G2.pu, G2.pv, _cl); if (free(t, _cl[0], _cl[1], c)) { c.u = _cl[0]; c.v = _cl[1]; } }
  c.on = true; c.fall = null; c.vu = c.vv = 0;
  renderBalls(t);
  showPlaceGfx(t, G2.pu, G2.pv, G2.placeOk, true, Math.sin(G2.t * 5) * 0.006);
  updateHudMsg(t);
}
function confirmPlace(t) {
  if (G2.phase !== 'place') return;
  const c = t.balls[0];
  if (!inD(c.u, c.v) || !free(t, c.u, c.v, c)) { toast('这里放不下，换个位置', 1.4); return; }
  t.inHand = false; sfx('ui'); hidePlaceGfx();
  if (redsLeft(t) < 15 || t.phase !== 'red') t.aim = aimNearest(t, c.u, c.v); // 犯规后的自由球：瞄准线先对着最近的目标球（开球保留对着红球堆的方向）
  G2.phase = 'aim'; G2.t = 0; G2.cueBase = null; softCam(); cuePose(true);
  refreshHud(t);
}

// ---------------- 看老陈打：高处的旁观镜头（在玩家站的那一侧） ----------------
function specCam(t, dt) {
  const c = t.balls[0];
  setFov(lerp(camera.fov, 60, damp(4, dt)));
  // 画面里要同时有白球和老陈：镜头沿长边慢慢滑到两者中间
  let ou = c.u, ov = c.v;
  if (opp && opp.tbl === t) { const P = opp.a.root.position; ou = P.z - t.cz; ov = t.cx - P.x; }
  let su = 0, sv = 0, n = 0;
  if (G2.phase === 'roll') for (const b of t.balls) if (b.on && !b.fall && (b.vu || b.vv)) { su += b.u; sv += b.v; n++; }
  const fu = n ? su / n : c.u, fv = n ? sv / n : c.v;
  const mu = n ? lerp(fu, 0, 0.3) : clamp((c.u + ou) / 2, -1.6, 1.6);
  G2.specCamU = lerp(G2.specCamU ?? mu, mu, damp(1.2, dt));
  l2w(t, G2.specCamU * 0.75, G2.specSide * (PB + 1.05), BED + 1.7, _pos);
  l2w(t, n ? lerp(G2.specCamU, fu, 0.5) : G2.specCamU, n ? fv * 0.4 : lerp(fv, clamp(ov, -HB, HB), 0.35) * 0.6 - G2.specSide * 0.1, BED, _look);
  smoothCam(_pos, _look, dt, Math.min(G2.camK, 2.4));
}
const WAITS = [[-0.95, 1], [0, 1], [0.95, 1], [-0.95, -1], [0, -1], [0.95, -1]];
/** 等对手打的时候站哪：长边上离 avoidS（对手站位）最远的点 */
function chooseWait(avoidS, avoid2) {
  let best = 0, bd = -1;
  for (const [u, sv] of WAITS) { const s = perimParam(u, sv * PB), d = Math.min(Math.abs(sDiff(s, avoidS)), avoid2 != null ? Math.abs(sDiff(s, avoid2)) : Infinity); if (d > bd) { bd = d; best = s; } }
  return best;
}
/** 玩家等老陈打球时站的位置：离 avoidS（老陈的站位）最远；avoid2 = 还要避开的地方（老陈要去的挂钩） */
function setWait(t, avoidS, avoid2) {
  G2.waitS = chooseWait(avoidS, avoid2);
  const p = perimPoint(G2.waitS);
  G2.specSide = Math.sign(p[1]) || 1; G2.specU = p[0];
}
const _tgt = { s: 0, out: 0, yaw: 0 };
function waitTgt(t) { const r = avatar.root.position; _tgt.s = G2.waitS; _tgt.out = 0.5; _tgt.yaw = Math.atan2(t.cx - r.x, t.cz - r.z); return _tgt; }
function placeTgt(t) { _tgt.s = perimParam(-PA, clamp(t.balls[0].v, -0.6, 0.6)); _tgt.out = 0.05; _tgt.yaw = 0; return _tgt; }

// ---------------- 人机：选杆 ----------------
function erf(x) {
  const s = Math.sign(x); x = Math.abs(x);
  const k = 1 / (1 + 0.3275911 * x);
  return s * (1 - (((((1.061405429 * k - 1.453152027) * k) + 1.421413741) * k - 0.284496736) * k + 0.254829592) * k * Math.exp(-x * x));
}
function gauss() { let u = 0; while (u === 0) u = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random()); }
/** 线段 a→b 上有没有别的球挡着（白球 id 0 和 ex 不算） */
function pathClear(balls, au, av, bu, bv, ex) {
  const dx = bu - au, dy = bv - av, L2 = dx * dx + dy * dy || 1e-9, lim = (DIA * 0.985) * (DIA * 0.985);
  for (const b of balls) {
    if (b.id === 0 || b.id === ex || !b.on || b.fall) continue;
    const k = clamp(((b.u - au) * dx + (b.v - av) * dy) / L2, 0, 1);
    const qx = au + dx * k - b.u, qy = av + dy * k - b.v;
    if (qx * qx + qy * qy < lim) return false;
  }
  return true;
}
const POT_T = POCKETS.map((p) => [p.mid[0] + p.ax[0] * 0.012, p.mid[1] + p.ax[1] * 0.012]); // 瞄袋口稍里面一点
const _potT = [0, 0];
/**
 * 所有能直接打的进球线路（目标球 × 袋口），按“假想球”几何算：
 * 白球打到假想球位置 → 目标球沿假想球-目标球连线走；两段路上都不能有球挡着、切角不能太薄、进袋角度要在袋口能吃进的范围里。
 * P = 以 sigma 的瞄准误差打进的概率（允许的瞄准误差 = 袋口有效半宽 / 目标球路程 × 球径 × cos切角 / 白球路程）
 */
function potCands(balls, cu, cv, phase, seq, sigma, out) {
  out.length = 0;
  for (const b of balls) {
    if (b.id === 0 || !b.on || b.fall || !onBall(phase, seq, b.id)) continue;
    for (let pi = 0; pi < 6; pi++) {
      const p = POCKETS[pi], T0 = POT_T[pi];
      let ou = T0[0] - b.u, ov = T0[1] - b.v; let d2 = Math.hypot(ou, ov); if (d2 < 1e-4) continue; ou /= d2; ov /= d2;
      const ca = ou * p.ax[0] + ov * p.ax[1];
      if (ca < (p.corner ? 0.6 : 0.74)) continue;
      // 斜着进袋：圆牙口的“吃球窗口”往远端牙口那边偏（实测：底袋约 0.33 mm/度，中袋约 0.5 mm/度），瞄点跟着挪
      const sa = p.ax[0] * ov - p.ax[1] * ou, ang = Math.atan2(sa, ca), sh = ang * (p.corner ? 0.019 : 0.0287);
      const T = _potT; T[0] = T0[0] - ov * sh; T[1] = T0[1] + ou * sh;
      ou = T[0] - b.u; ov = T[1] - b.v; d2 = Math.hypot(ou, ov); ou /= d2; ov /= d2;
      const gu = b.u - ou * DIA, gv = b.v - ov * DIA;
      if (Math.abs(gu) > HA - R + 0.003 || Math.abs(gv) > HB - R + 0.003) continue;
      let au = gu - cu, av = gv - cv; const d1 = Math.hypot(au, av); if (d1 < 0.004) continue; au /= d1; av /= d1;
      const cosT = au * ou + av * ov; if (cosT < 0.26) continue;
      if (!pathClear(balls, cu, cv, gu, gv, b.id) || !pathClear(balls, b.u, b.v, T[0], T[1], b.id)) continue;
      // 有效半窗口（实测的连续进球宽度 / 2）：底袋正对 ≈ 28 mm、按 cos³ 收窄；中袋正对 ≈ 44 mm、按 cos 收窄
      const eff = Math.max(0.003, p.corner ? 0.0285 * ca * ca * ca : 0.044 * ca);
      const tolC = (eff / d2) * DIA * cosT / (d1 + DIA);
      const P = erf(tolC / (sigma * Math.SQRT2));
      out.push({ id: b.id, pi, aim: Math.atan2(av, au), d1, d2, cosT, P });
    }
  }
  out.sort((a, b) => b.P - a.P);
  return out;
}
const _pc = [];
function bestP(balls, cu, cv, phase, seq, sigma) { potCands(balls, cu, cv, phase, seq, sigma, _pc); return _pc.length ? _pc[0].P : 0; }
const rollDist = (v) => 10 * (v - 1.5 * Math.log(1 + v / 1.5)); // 和 step() 的减速一致：dv/dt = -(0.15 + 0.1 v)
function speedFor(d) { let lo = 0, hi = 9; for (let i = 0; i < 28; i++) { const m = (lo + hi) / 2; if (rollDist(m) < d) lo = m; else hi = m; } return hi; }
const cueSpeed = (p) => 0.25 + Math.pow(p, 1.35) * 6.2; // 力度 0..1 → 杆速 m/s
/** 母球以 v0 出杆、初始滚动速度 r0（同一方向，可为负 = 低杆），走 d 米时还剩多快（和 step() 的打滑 + 滚动一致） */
function cueArrive(v0, r0, d) {
  const s0 = v0 - r0, sg = Math.sign(s0), T = Math.abs(s0) / (3.5 * MU_S);
  const dS = v0 * T - 0.5 * sg * MU_S * T * T;
  if (d <= dS || v0 - sg * MU_S * T <= 0) { const q = v0 * v0 - 2 * sg * MU_S * d; return q > 0 ? Math.sqrt(q) : 0; }
  const v1 = (5 * v0 + 2 * r0) / 7; if (v1 <= 0) return 0;
  const rem = rollDist(v1) - (d - dS);
  return rem > 0 ? speedFor(rem) : 0;
}
/** 进球需要的力度：目标球到袋口还要剩一点速度；ty = 高 / 低杆（低杆在路上掉速更多，要多给一点力） */
function potPower(cd, ty = 0) {
  const vObj = speedFor(cd.d2 + 0.3);
  const vHit = vObj / (0.97 * Math.max(0.3, cd.cosT)) * 1.08;
  let lo = 0, hi = 1;
  for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2, sp = cueSpeed(m); if (cueArrive(sp, K_TIP * ty * sp, cd.d1) < vHit) lo = m; else hi = m; }
  return clamp(hi, 0.08, 0.92);
}
// 推演用的一张“影子球台”（建造时就分配好，推演时只改数字）
const simT = { balls: [], shot: null, netCount: [0, 0, 0, 0, 0, 0] };
for (let i = 0; i < 22; i++) simT.balls.push(newBall(i));
const simShotObj = { firstHit: null, potted: [], offTable: [], cushions: 0, spin: 0, travel: 0, u0: 0, v0: 0 };
const simStat = { n: 0, ms: 0 };
const SP_MAX = 0.25 + 6.2 * 1.05; // 杆速上限（补偿抬杆损失的那一点也不超过满力度 5%）
/**
 * 老陈这一杆实际怎么打：按站位来（白球贴库时杆尾抬高、打白球上半部分）→ { ty = 击球点上下, deg = 杆的仰角（度）, k = 杆速补偿 }。
 * 杆往下压着打，往前的那份力少一点（strikeCue 里 1 − 0.55·sinθ），真人会打重一点：k 把出球速度补回到计划的那样。
 * 想球（aiPlan）和真出杆用的是同一套：想的时候就知道贴库球只能打高杆
 */
const _sfSt = {}, _sf = { ty: 0, deg: 0, k: 1 };
function strikeOf(st, out = _sf) { const el = st.elev || 0; out.ty = st.ty ?? 0; out.deg = el * 180 / Math.PI; out.k = 1 / (1 - 0.55 * Math.sin(el)); return out; }
function strikeFor(t, u, v, aim, spin) { _sfSt.wantTy = spin || 0; solveGear(t, u, v, aim, opp && opp.rig ? opp.rig.off : DEF_OFF, _sfSt); return strikeOf(_sfSt); }
function aiSim(t, u, v, aim, power, spin = 0) { const s = strikeFor(t, u, v, aim, spin); return simShot(t, u, v, aim, power, s.ty, 0, s.deg, s.k); }
/** 用同一套物理把这一杆推演到底（白球从 cu,cv 出发） */
function simShot(t, cu, cv, aim, power, ty = 0, tx = 0, elev = 0, spK = 1) {
  const t0 = performance.now();
  const S = simT.balls;
  for (let i = 0; i < 22; i++) { const a = t.balls[i], b = S[i]; b.u = a.u; b.v = a.v; b.on = a.on && !a.fall; b.fall = null; b.vu = b.vv = 0; b.slide = false; b.w = 0; b.ru = b.rv = 0; }
  S[0].u = cu; S[0].v = cv; S[0].on = true;
  const sh = simShotObj; sh.firstHit = null; sh.potted.length = 0; sh.offTable.length = 0; sh.cushions = 0; sh.spin = ty; sh.travel = 0; sh.u0 = cu; sh.v0 = cv;
  simT.shot = sh; simT.netCount.fill(0);
  strikeCue(S[0], aim, Math.min(cueSpeed(power) * spK, SP_MAX), tx, ty, elev);
  SIM.on = true;
  for (let k = 0; k < 900; k++) { physics(simT, 1 / 60); sh.travel = Math.hypot(S[0].u - cu, S[0].v - cv); if (!moving(simT)) break; }
  SIM.on = false; simT.shot = null;
  simStat.n++; simStat.ms += performance.now() - t0;
  return sh;
}
/** 推演结果按规则判：犯规？得几分？ */
const _jd = { foul: false, pen: 4, pts: 0 };
function simJudge(phase, seq, sh) {
  let foul = sh.firstHit == null || !onBall(phase, seq, sh.firstHit) || sh.potted.includes(0) || sh.offTable.includes(0);
  let pen = Math.max(4, phase === 'seq' ? seq : 1, sh.firstHit != null ? valueOf(sh.firstHit) : 0);
  let colours = 0; for (const id of sh.potted) if (id >= 16) colours++;
  let pts = 0;
  for (const id of sh.potted) {
    if (id === 0) continue;
    const ok = phase === 'red' ? isRed(id) : phase === 'colour' ? (id === sh.firstHit && colours === 1) : (valueOf(id) === seq && colours === 1);
    if (ok) pts += valueOf(id); else { foul = true; pen = Math.max(pen, valueOf(id)); }
  }
  for (const id of sh.offTable) if (id !== 0) { foul = true; pen = Math.max(pen, valueOf(id)); }
  _jd.foul = foul; _jd.pen = pen; _jd.pts = foul ? 0 : pts;
  return _jd;
}
function simReds() { let n = 0; for (let i = 1; i <= 15; i++) { const b = simT.balls[i]; if (b.on && !b.fall) n++; } return n; }
/** 进了之后下一颗打什么（用来评估走位） */
function nextAfterPot(phase, seq) {
  if (phase === 'red') return ['colour', seq];
  if (phase === 'colour') return simReds() > 0 ? ['red', seq] : ['seq', 2];
  return seq + 1 > 7 ? null : ['seq', seq + 1];
}
/** 没进 / 防守之后对手打什么 */
function nextForOpp(t, phase, seq) {
  if (phase === 'seq') return ['seq', seq];
  if (phase === 'colour') return redsLeft(t) > 0 ? ['red', seq] : ['seq', 2];
  return ['red', seq];
}
function aimNearest(t, cu, cv) {
  let best = null, bd = 1e9;
  for (const b of t.balls) { if (!b.id || !b.on || b.fall || !onBall(t.phase, t.seq, b.id)) continue; const d = Math.hypot(b.u - cu, b.v - cv); if (d < bd) { bd = d; best = b; } }
  return best ? Math.atan2(best.v - cv, best.u - cu) : 0;
}
const D_SPOTS = [];
for (const du of [0, -0.07, -0.14, -0.21]) for (let dv = -0.26; dv <= 0.261; dv += 0.065) if (inD(BAULK_U + du, dv)) D_SPOTS.push([BAULK_U + du, dv]);
const SAFE_SPOTS = [[BAULK_U, 0.2], [BAULK_U, -0.2], [BAULK_U - 0.09, 0.06]];
/**
 * 老陈想这一杆（生成器：每推演一杆就 yield 一次，主循环每帧只跑几毫秒，不卡画面）
 * 1) 自由球：在 D 区里找进球机会最大的位置；2) 进攻：几何筛出最好的几条线路，逐条用真物理推演确认能进、看白球停哪（困难还比较几种力度和杆法）；
 * 3) 进球把握不够 → 防守：薄碰 / 轻推目标球，挑对手最难打、白球离目标球最远的那一杆；4) 被做了斯诺克 → 绕库解球
 */
function* aiPlan(t, D, out) {
  const phase = t.phase, seq = t.seq, B = t.balls, c = B[0];
  let sims = 0;
  out.kind = ''; out.score = -1e9; out.q = 0; out.spin = 0;
  let spots;
  if (t.inHand) {
    let best = null;
    for (const sp of D_SPOTS) {
      if (!free(t, sp[0], sp[1], c)) continue;
      const P = bestP(B, sp[0], sp[1], phase, seq, D.sigma);
      if (!best || P > best.P) best = { u: sp[0], v: sp[1], P };
    }
    yield;
    spots = best && best.P >= D.potMin ? [[best.u, best.v]] : SAFE_SPOTS.filter((s) => free(t, s[0], s[1], c));
    if (!spots.length) spots = [[c.u, c.v]];
  } else spots = [[c.u, c.v]];
  // ---- 进攻 ----
  const [pu, pv] = spots[0];
  const all0 = potCands(B, pu, pv, phase, seq, D.sigma, []);
  for (const cd of all0) if (!canReach(pu, pv, cd.aim, t)) cd.P *= 0.01; // 长杆也够不着的线路：不考虑（真人也打不了：俯下去手够不着杆尾 / 架杆）
  all0.sort((a, b) => b.P - a.P);
  const cands = all0.slice(0, D.K);
  for (const cd of cands) {
    for (const [pm, spin] of D.vars) {
      if (sims >= D.maxSims) break;
      const pow = clamp(potPower(cd, spin) * pm, 0.06, 0.95);
      const sh = aiSim(t, pu, pv, cd.aim, pow, spin); sims++;
      const j = simJudge(phase, seq, sh);
      const ok = !j.foul && sh.potted.includes(cd.id);
      let pos = 0;
      if (ok && D.posW > 0) { const nx = nextAfterPot(phase, seq); pos = nx ? bestP(simT.balls, simT.balls[0].u, simT.balls[0].v, nx[0], nx[1], D.sigma) : 1; }
      const q = cd.P * (ok ? 1 : j.foul ? 0.05 : 0.15);
      const score = q + D.posW * pos * q + 0.01 * valueOf(cd.id);
      if (score > out.score) Object.assign(out, { kind: 'pot', score, q, aim: cd.aim, power: pow, spin, u: pu, v: pv, target: cd.id, pi: cd.pi });
      yield;
    }
  }
  if (out.kind === 'pot' && out.q >= D.potMin) return out;
  // ---- 防守 ----
  const [opPh, opSeq] = nextForOpp(t, phase, seq);
  let safe = null;
  const all = [];
  const scoreSafe = (sh) => {
    const j = simJudge(phase, seq, sh), S = simT.balls;
    let s, legal = !j.foul;
    if (j.foul) s = -4 - j.pen * 0.3;
    else if (j.pts > 0) s = 1.5 + j.pts * 0.05; // 防守还顺手进了一颗，接着打
    else {
      const oppP = bestP(S, S[0].u, S[0].v, opPh, opSeq, 0.0022);
      let md = 9; for (const b of S) if (b.id && b.on && !b.fall && onBall(opPh, opSeq, b.id)) md = Math.min(md, Math.hypot(b.u - S[0].u, b.v - S[0].v));
      s = -2.4 * oppP + 0.3 * Math.min(md, 1.6) + (Math.abs(S[0].u) > HA - 0.25 || Math.abs(S[0].v) > HB - 0.2 ? 0.1 : 0);
    }
    return [s, legal];
  };
  const evalSafe = (sh, aim, pw, sp) => {
    let [s, legal] = scoreSafe(sh);
    if (!canReach(sp[0], sp[1], aim, t)) s -= 10; // 够不着的方向（别的方向全都够不着才会打）
    const c2 = { kind: 'safe', score: s, legal, aim, power: pw, spin: 0, u: sp[0], v: sp[1], q: 0 };
    all.push(c2);
    if (!safe || s > safe.score) safe = c2;
  };
  const [nb, no, np] = D.safe;
  const OFFS = [0, 0.55, -0.55, 0.85, -0.85].slice(0, no), POWS = [0.24, 0.34, 0.16].slice(0, np);
  for (const sp of spots.slice(0, t.inHand ? 2 : 1)) {
    const targets = B.filter((b) => b.id && b.on && !b.fall && onBall(phase, seq, b.id))
      .sort((a, b) => Math.hypot(a.u - sp[0], a.v - sp[1]) - Math.hypot(b.u - sp[0], b.v - sp[1])).slice(0, t.inHand ? Math.min(nb, 3) : nb);
    for (const b of targets) for (const off of OFFS) for (const pw of POWS) {
      if (sims >= D.maxSims) break;
      const dd = Math.hypot(b.u - sp[0], b.v - sp[1]);
      const aim = Math.atan2(b.v - sp[1], b.u - sp[0]) + Math.asin(clamp(off * DIA / Math.max(dd, DIA), -0.99, 0.99));
      evalSafe(aiSim(t, sp[0], sp[1], aim, pw, 0), aim, pw, sp); sims++;
      yield;
    }
  }
  // ---- 被做斯诺克：一圈角度试着绕库解球 ----
  if (!safe || !safe.legal) {
    const sp = spots[0];
    for (let k = 0; k < 36; k++) {
      const aim = (k / 36) * Math.PI * 2;
      for (const pw of [0.42, 0.6]) { evalSafe(aiSim(t, sp[0], sp[1], aim, pw, 0), aim, pw, sp); yield; }
      if (safe && safe.legal && safe.score > -1) break;
    }
  }
  // 稳妥一点：最好的几杆再按老陈自己的手感（瞄准 / 力度误差）各推演几次，取平均分最高的（免得挑到“差一点就白球落袋”的那杆）
  if (safe && safe.legal) {
    const top = all.filter((x) => x.legal).sort((x, y) => y.score - x.score).slice(0, 3);
    const PERT = [[2, 1], [-2, 1], [0, 1 + 1.5 * D.pow], [0, 1 - 1.5 * D.pow]];
    let bestMean = -1e9;
    for (const cd of top) {
      let sum = cd.score;
      for (const [ka, kp] of PERT) { sum += scoreSafe(aiSim(t, cd.u, cd.v, cd.aim + ka * D.sigma, clamp(cd.power * kp, 0.04, 1), 0))[0]; yield; }
      const mean = sum / (PERT.length + 1);
      if (mean > bestMean) { bestMean = mean; safe = cd; }
    }
  }
  if (safe && (safe.legal || out.kind !== 'pot')) Object.assign(out, safe);
  if (!out.kind) Object.assign(out, { kind: 'safe', aim: aimNearest(t, spots[0][0], spots[0][1]), power: 0.3, spin: 0, u: spots[0][0], v: spots[0][1] });
  return out;
}

// ---------------- 老陈（人机对手）：平时在 2 号台练球，开打后走过来 ----------------
let opp = null;
/**
 * rig = 骨骼角色的击球姿势层（程序化角色时为 null，退回自带的 cue 动作）。
 * 球杆：自己那支 1.45 m 的杆（cueW）在右手里——站着时竖着拿（杆尾离地几厘米）、俯身时顺着杆线放平，杆长永远不变。
 * 够不着的球不靠“伸缩”：去台边挂钩取一节加长把拧在杆尾，或者把自己的杆挂上、换长杆；架杆也有普通 / 长两种，
 * 每张台两条长边的挂钩上各挂一整套（见 HOOK）。器材只会在三个地方：挂钩上、手里、台面上。
 */
function initOpp(a, rig, homeCue, homeBox) {
  const t2 = TABLES[1];
  const cueH = new THREE.Group(); const ch = makeCue(); ch.rotation.x = -Math.PI / 2; ch.position.y = 0.62; cueH.add(ch); ch.visible = false;
  a.attach(cueH, 'handR');
  const cueW = makeCue(); cueW.visible = true; scene.add(cueW);
  if (homeCue) homeCue.visible = false;
  const [hu, hv] = w2l(t2, a.root.position.x, a.root.position.z);
  const c0 = t2.balls[0];
  const pose = () => ({ p: new V3(), q: new THREE.Quaternion() });
  opp = {
    a, rig, homeCue, homeBox, homeBak: homeBox ? homeBox.clone() : null, mc: movingCollider(a.root, 0.3, 1.75),
    cueH, cueW, tbl: t2, s: perimParam(hu, hv), out: 0, homeS: 0, homeOut: 0, legs: [], home: true, cueing: false, free: true,
    yaw: a.root.rotation.y, faceYaw: a.root.rotation.y, det: 0, turnStep: false,
    base: [c0.u, c0.v, t2.aim], homeBase: [c0.u, c0.v, t2.aim], gap: 0.03, tipY: 0, st: {}, stTbl: t2, homeT: 0,
    homeRoot: a.root.position.clone(), homeYaw: a.root.rotation.y,
    // 器材：held.cue = 'cue' | 'ext'（杆尾拧了加长把）| 'long'（换了长杆）| 'none'（自己的杆刚挂上、长杆还没拿）；held.rest = null | 'restS' | 'restL'
    held: { cue: 'cue', rest: null }, borrow: null, need: null, after: null, act: null, lift: 0, extOn: false,
    reach: { lw: 0, rw: 0, lp: new V3(), rp: new V3(), beta: 0 },
    cueDir: new V3(0, 1, 0), restDir: new V3(0, -1, 0), cueOK: false, stillT: 0, ready: false, cueInit: false,
    pR: pose(), pRest: pose(), pExt: pose(), lastCue: pose(), pAct: pose(),
  };
  opp.out = perimOut(hu, hv, opp.s);
  opp.homeS = opp.s; opp.homeOut = opp.out; opp.mc.enabled = false;
  // 拿 / 放器材的那一两秒：器材扫过的那块地方挡人（玩家不会走进正在竖起来的长架杆里）；平时放在远处
  opp.gearBox = new THREE.Box3(new V3(1e9, 1e9, 1e9), new V3(1e9, 1e9, 1e9)); world.colliders.push(opp.gearBox);
}
/** 在 2 号台练球的站位（老陈对着 2 号台上摆好的球堆练开球） */
function homeStance(a, rig) {
  const t2 = TABLES[1], c0 = t2.balls[0];
  const st = solveStance(t2, c0.u, c0.v, t2.aim, rig ? rig.off : { rs: new V3(-0.19, 1.1, 0.42), ls: new V3(0.2, 1.1, 0.46), hd: new V3(0.02, 1.15, 0.6) }, {});
  applyGear(st, 'cue', null);
  a.root.position.copy(st.root); a.root.rotation.y = st.yaw;
  return st;
}
/**
 * 老陈走到 t 台走位矩形上 s 处（再往外让 out 米）；不在这张台就先沿自己那张台走到过道一侧、穿过过道。
 * pt = { x, z, yaw }：最后再直着走到这个点（击球站位 / 家里的站位 / 挂钩前），走的最后半米身体慢慢转到 yaw（不原地拧脚）
 * 正在拿 / 放器材（o.act）时不打断：等这个动作做完再走
 */
function oppGoTo(t, s, out, then, pt) {
  const o = opp; if (!o) { if (then) then(); return; }
  if (o.act) { o.after = () => oppGoTo(t, s, out, then, pt); return; }
  const P = o.a.root.position, legs = [];
  const [u, v] = w2l(t, P.x, P.z);
  if (o.tbl === t || (!o.tbl && Math.abs(u) < PA + 0.9 && Math.abs(v) < PB + 0.9)) legs.push({ type: 'perim', t, s, out });
  else {
    const pts = []; let z0 = P.z;
    if (o.tbl) {
      const T0 = o.tbl, u0 = w2l(T0, P.x, P.z)[0], vA = Math.sign(T0.cx) * PB, uA = clamp(u0, -PA + 0.25, PA - 0.25);
      legs.push({ type: 'perim', t: T0, s: perimParam(uA, vA), out: 0 });
      const e = l2w(T0, uA, vA, 0, new V3()); z0 = e.z;
      pts.push([Math.sign(T0.cx) * 3.0, z0]);
    } else pts.push([clamp(P.x, -3, 3), P.z]);
    const vB = Math.sign(t.cx) * PB, uB = clamp(z0 - t.cz, -PA + 0.25, PA - 0.25), e2 = l2w(t, uB, vB, 0, new V3());
    pts.push([Math.sign(t.cx) * 3.0, e2.z], [e2.x, e2.z]);
    legs.push({ type: 'line', pts }, { type: 'perim', t, s, out });
  }
  if (pt) legs.push({ type: 'pt', t, x: pt.x, z: pt.z, yaw: pt.yaw });
  if (then) legs.push({ type: 'call', fn: then });
  o.legs = legs; o.home = false;
}
const PLAIN = { cue: 'cue', rest: null };
const carryLong = (o) => !!(o.rig && (o.held.rest || o.held.cue === 'long' || o.extOn));
const gearOK = (o, g) => !g || (o.held.cue === g.cue && o.held.rest === g.rest);
/** 走到击球站位：先看器材够不够（不够就先去挂钩换），再绕台走到站位旁边的走位矩形上，最后直着走过去 */
function oppGoStance(t, bu, bv, aim, then) {
  const o = opp; if (!o) { if (then) then(); return; }
  if (o.act) { o.after = () => oppGoStance(t, bu, bv, aim, then); return; }
  o.st.wantTy = o.tipY || 0;
  const st = solveGear(t, bu, bv, aim, o.rig ? o.rig.off : DEF_OFF, o.st);
  o.need = o.rig ? { cue: st.gear.cue, rest: st.gear.rest } : null;
  if (o.rig && !gearOK(o, o.need)) { planEquip(o, t, o.need, () => oppGoStance(t, bu, bv, aim, then)); return; }
  const [u, v] = w2l(t, st.root.x, st.root.z), s = perimParam(u, v);
  o.faceYaw = st.yaw; o.stTbl = t;
  oppGoTo(t, s, clamp(perimOut(u, v, s), 0, 0.8), then, { x: st.root.x, z: st.root.z, yaw: st.yaw });
}
const DEF_OFF = { rs: new V3(-0.19, 1.1, 0.42), ls: new V3(0.2, 1.1, 0.46), hd: new V3(0.02, 1.15, 0.6) };
function oppGoHome() {
  const o = opp; if (!o || o.home) return;
  if (o.act) { o.after = () => oppGoHome(); return; }
  o.cueing = false; o.need = PLAIN;
  const r = o.homeRoot;
  if (o.rig && o.borrow) { planEquip(o, o.borrow.t, PLAIN, () => oppGoHome()); return; } // 借的器材先挂回原来的挂钩
  oppGoTo(TABLES[1], o.homeS, Math.max(0, o.homeOut), () => { o.home = true; o.st.tilt = 0; o.faceYaw = o.homeYaw; o.base[0] = o.homeBase[0]; o.base[1] = o.homeBase[1]; o.base[2] = o.homeBase[2]; o.stTbl = TABLES[1]; o.homeT = 0; }, { x: r.x, z: r.z, yaw: o.homeYaw });
}
/** 轮到玩家：老陈先把借的器材挂回去，再让到离玩家站位远的长边上，面朝球台 */
function oppToWait(t, avoidS) {
  const o = opp; if (!o) return;
  if (o.act) { o.after = () => oppToWait(t, avoidS); return; }
  o.cueing = false; o.need = PLAIN;
  if (o.rig && o.borrow) { planEquip(o, o.borrow.t, PLAIN, () => oppToWait(t, avoidS)); return; }
  const s = chooseWait(avoidS);
  if (o.tbl === t && !o.free && !o.legs.length && Math.abs(sDiff(o.s, s)) < 0.05 && Math.abs(o.out - 0.55) < 0.05) return;
  oppGoTo(t, s, 0.55, () => { const P = o.a.root.position; o.faceYaw = Math.atan2(t.cx - P.x, t.cz - P.z); });
}

// ---- 器材：挂钩位置、拿 / 放动作 ----
/** 挂钩前的站位：正对这件器材的握持点、离台边外沿 0.3 m、面朝球台 */
const _sa = new V3();
function standAt(t, sv, piece, out) {
  const H = HOOK[piece], bu = H.fu - H.du * PIECE_LEN[piece], gu = bu + H.du * PIECE_GRAB[piece];
  // 面朝球台时人的左边 = 球台 -sv·u 方向：用左手拿的（架杆、加长把）站在握持点右边一点，用右手拿的（杆）站在左边一点——握持点正对着伸手那边的肩膀
  const left = piece === 'cue' || piece === 'longB' ? false : true, su = (left ? sv : -sv) * 0.22;
  const p = l2w(t, gu + su, sv * (BO + (HOOK_STAND_P[piece] ?? HOOK_STAND)), 0, _sa);
  out.x = p.x; out.z = p.z; out.yaw = Math.atan2(sv, 0);
  return out;
}
/** 从现在拿着的换到 need 要做哪几步（顺序：先还、再换杆、最后拿架杆） */
function equipSteps(o, need) {
  const h = o.held, steps = [];
  // 拧 / 卸加长把要用左手：左手拿着架杆就先挂回去，换好再拿
  const extChange = (h.cue === 'ext') !== (need.cue === 'ext');
  let rest = h.rest;
  if (rest && (rest !== need.rest || extChange)) { steps.push({ act: 'hangRest', piece: rest }); rest = null; }
  if (h.cue === 'ext' && need.cue !== 'ext') steps.push({ act: 'unfitExt', piece: 'ext' });
  if (h.cue === 'long' && need.cue !== 'long') steps.push({ act: 'hangLong', piece: 'longB' });
  if ((h.cue === 'long' || h.cue === 'none') && need.cue !== 'long') steps.push({ act: 'pickCue', piece: 'cue' });
  if (need.cue === 'long' && h.cue !== 'long') { if (h.cue !== 'none') steps.push({ act: 'hangCue', piece: 'cue' }); steps.push({ act: 'pickLong', piece: 'longB' }); }
  if (need.cue === 'ext' && h.cue !== 'ext') steps.push({ act: 'fitExt', piece: 'ext' });
  if (need.rest && rest !== need.rest) steps.push({ act: 'pickRest', piece: need.rest });
  return steps;
}
/** 去挂钩换器材：借过东西就回原来那个挂钩（东西要还回原处），否则挑离现在位置 + 站位最近的那条长边 */
function planEquip(o, t, need, then) {
  const steps = equipSteps(o, need);
  if (!steps.length) { then(); return; }
  let T = t, sv = 1;
  if (o.borrow) { T = o.borrow.t; sv = o.borrow.sv; }
  else {
    const P = o.a.root.position, goal = o.st && o.st.root ? o.st.root : P, [pu, pv] = w2l(T, P.x, P.z), ps = perimParam(pu, pv);
    let best = 1e9;
    for (const s of [-1, 1]) {
      const sp = standAt(T, s, steps[0].piece, {}), [su, sv2] = w2l(T, sp.x, sp.z);
      const d = (o.tbl === T ? Math.abs(sDiff(ps, perimParam(su, sv2))) : Math.hypot(sp.x - P.x, sp.z - P.z)) + Math.hypot(sp.x - goal.x, sp.z - goal.z);
      if (d < best) { best = d; sv = s; }
    }
  }
  const legs = [];
  for (const sp0 of steps) { const sp = standAt(T, sv, sp0.piece, {}); legs.push({ type: 'pt', t: T, x: sp.x, z: sp.z, yaw: sp.yaw }, { type: 'equip', act: sp0.act, piece: sp0.piece, t: T, sv }); }
  legs.push({ type: 'call', fn: then });
  const first = legs.shift(), [u, v] = w2l(T, first.x, first.z), s = perimParam(u, v);
  o.faceYaw = first.yaw; o.stTbl = T;
  // 玩家站在挂钩前面就让开（同时也别站到老陈等会儿的击球站位上）
  if (active === T && G2.phase === 'ai') {
    const sSt = o.st && o.st.root && o.stTbl === T ? perimParam(...w2l(T, o.st.root.x, o.st.root.z)) : null;
    if (Math.abs(sDiff(G2.waitS, s)) < 1.2 || (sSt != null && Math.abs(sDiff(G2.waitS, sSt)) < 1.2)) setWait(T, sSt != null ? sSt : s, s);
  }
  oppGoTo(T, s, clamp(perimOut(u, v, s), 0, 0.8), () => { o.legs = legs; }, first);
}
// ---- 拿 / 放器材时器材扫过的地方：挂钩上那一截 + 老陈身边（玩家别站在里面；动作进行中这一块挡人） ----
const PIECE_NAME = { restS: '架杆', restL: '长架杆', ext: '加长把', longB: '长杆', cue: '球杆' };
const _ez = { p: new V3(), q: new THREE.Quaternion() }, _ezB = new THREE.Box3(), _ezZ = new V3();
function equipZone(o, piece, t, sv, out) {
  hookPose(piece, t, sv, _ez); const F = _ez.p; _ezZ.set(0, 0, 1).applyQuaternion(_ez.q);
  const len = PIECE_LEN[piece], bx = F.x - _ezZ.x * len, bz = F.z - _ezZ.z * len, P = o.a.root.position;
  out.min.set(Math.min(F.x, bx, P.x) - 0.15, 0, Math.min(F.z, bz, P.z) - 0.15);
  out.max.set(Math.max(F.x, bx, P.x) + 0.15, 2.2, Math.max(F.z, bz, P.z) + 0.15);
  return out;
}
/** 玩家（人 0.24 m 半径）在不在这次拿 / 放要扫过的地方 */
function playerInZone(o, L) {
  if (!avatar || !avatar.root.visible || !o.rig) return false;
  equipZone(o, L.act === 'hangCue' || L.act === 'pickCue' ? 'cue' : L.piece, L.t, L.sv, _ezB);
  const p = avatar.root.position, r = 0.24;
  return p.x > _ezB.min.x - r && p.x < _ezB.max.x + r && p.z > _ezB.min.z - r && p.z < _ezB.max.z + r;
}
/**
 * 老陈要走到 / 站在挂钩前（或站位上），玩家挡着：玩家正在看球（站位是自动选的）就换到离这里远的那个等候位置（只换一次）；
 * 玩家自己在打 / 自由走动就说一声，等他让开
 */
function makeWay(o, T, L) {
  if (!avatar || !avatar.root.visible || L.wayAsked) return;
  const pp = avatar.root.position, x = L.x ?? o.a.root.position.x, z = L.z ?? o.a.root.position.z;
  if (Math.hypot(pp.x - x, pp.z - z) > 1.4) return;
  L.wayAsked = true;
  if (getMode() === 'snooker' && active === T && spectating()) {
    const sp = perimParam(...w2l(T, x, z)), sSt = o.st && o.st.root && o.stTbl === T ? perimParam(...w2l(T, o.st.root.x, o.st.root.z)) : sp;
    setWait(T, sSt, sp);
  } else if (L.type === 'pt' && !o.eqAsk) toast(`${OPP}：劳驾让一让～`, 2.2);
}
/** 自由走动时：把站在那里不动的玩家慢慢（≤ 0.9 m/s）推到这块区域外面 */
function nudgeOut(B, t, dt) { boxPush(player.pos, B, t, 0.26, 0.9 * dt); }
/** 点 p（半径 r）在盒子 B 里就往外挪（最多 maxStep）：挪到最近、又不是朝着 t 台的那一面外面 */
function boxPush(p, B, t, r, maxStep) {
  // 四个面里离人最近、又不是朝着球台那一面的（不把人往台子上推）
  const cx = (B.min.x + B.max.x) / 2, cz = (B.min.z + B.max.z) / 2, tx = t.cx - cx, tz = t.cz - cz;
  const faces = [[p.x - (B.min.x - r), -1, 0], [(B.max.x + r) - p.x, 1, 0], [p.z - (B.min.z - r), 0, -1], [(B.max.z + r) - p.z, 0, 1]];
  let best = null;
  for (const fc of faces) { if (fc[0] <= 0) return; if (fc[1] * tx + fc[2] * tz > 0.3 * Math.hypot(tx, tz)) continue; if (!best || fc[0] < best[0]) best = fc; }
  if (!best) return;
  const k = Math.min(best[0] + 0.01, maxStep); p.x += best[1] * k; p.z += best[2] * k;
}
const ACT_DUR_LONG = 2.5;
const ACT_DUR = { pickRest: 1.4, hangRest: 1.4, pickCue: 1.4, hangCue: 1.4, pickLong: 1.4, hangLong: 1.4, fitExt: 1.9, unfitExt: 1.9 };
const LEFT_ACTS = { pickRest: 1, hangRest: 1, fitExt: 1, unfitExt: 1 };
/** 开始一个拿 / 放动作（先检查还成立不成立：中途改过主意的就跳过） */
function startAct(o, L) {
  const h = o.held, a = L.act;
  const ok = a === 'pickRest' ? !h.rest : a === 'hangRest' ? h.rest === L.piece : a === 'fitExt' ? h.cue === 'cue' && !h.rest : a === 'unfitExt' ? h.cue === 'ext' && !h.rest
    : a === 'hangCue' ? h.cue === 'cue' : a === 'pickCue' || a === 'pickLong' ? h.cue === 'none' : a === 'hangLong' ? h.cue === 'long' : false;
  if (!ok) return false;
  if (!o.borrow) o.borrow = { t: L.t, sv: L.sv, si: slotIdx(L.t, L.sv) };
  const side = LEFT_ACTS[a] ? 'l' : 'r';
  // 长架杆 / 长杆（2.75 / 3.05 m）从挂钩上竖起来要慢一点：远端不会“甩”过去
  const long = L.piece === 'restL' || L.piece === 'longB';
  o.raiseS = null; o.reachS = null;
  o.act = { act: a, piece: L.piece, T: 0, dur: long && !a.endsWith('Ext') ? ACT_DUR_LONG : ACT_DUR[a], pk: long ? PK_LONG : PK, side, beta: 0 };
  if (a === 'hangCue' || a === 'pickCue') o.act.piece = 'cue';
  o.faceYaw = Math.atan2(L.sv, 0);
  return true;
}
function finishAct(o) {
  const A = o.act, h = o.held, b = o.borrow;
  if (A.act === 'pickRest') h.rest = A.piece;
  else if (A.act === 'hangRest') { h.rest = null; hookPose(A.piece, b.t, b.sv, o.pAct); setPiece(A.piece, b.si, o.pAct); }
  else if (A.act === 'fitExt') { h.cue = 'ext'; o.extOn = true; }
  else if (A.act === 'unfitExt') { h.cue = 'cue'; o.extOn = false; hookPose('ext', b.t, b.sv, o.pAct); setPiece('ext', b.si, o.pAct); }
  else if (A.act === 'hangCue') { h.cue = 'none'; hookPose('cue', b.t, b.sv, o.pAct); setPiece('cue', b.si, o.pAct); }
  else if (A.act === 'hangLong') { h.cue = 'none'; hookPose('longB', b.t, b.sv, o.pAct); setPiece('longB', b.si, o.pAct); }
  else if (A.act === 'pickCue') h.cue = 'cue';
  else if (A.act === 'pickLong') h.cue = 'long';
  o.act = null; o.reach.lw = o.reach.rw = 0; o.reach.beta = 0; o.reach.squat = 0;
  if (h.cue === 'cue' && !h.rest) o.borrow = null; // 全还回去了
}
// 拿 / 放动作的时间线（秒，按 1.2 s 的拿放）：伸手 → 从挂钩往外抽 → 转到手里（竖起来）→ 手收回到自然位置
// 伸手 / 收手各 0.5 s（蹲下去、站起来也在这一段里）：手和身子都不会“一下”弹回去
const PK = { reach: 0.5, out: 0.7, anchor: 1.1 }, PK_LONG = { reach: 0.5, out: 0.8, anchor: 1.95 };
const sm = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const seg = (T, a, b) => sm((T - a) / (b - a));
/** 器材的姿态用“握持点 + 朝向”来插值（绕手转，不是绕杆头转：长杆从挂钩上竖起来时杆尾不会扫到地上） */
const _ga = new V3(), _gb2 = new V3(), _gq = new THREE.Quaternion(), _gz = new V3();
function grabOf(piece, P, out) { _gz.set(0, 0, 1).applyQuaternion(P.q); return out.copy(P.p).addScaledVector(_gz, -(PIECE_LEN[piece] - PIECE_GRAB[piece])); }
function fromGrab(piece, g, q, out) { out.q.copy(q); _gz.set(0, 0, 1).applyQuaternion(q); out.p.copy(g).addScaledVector(_gz, PIECE_LEN[piece] - PIECE_GRAB[piece]); return out; }
function lerpPose(piece, A, B, e, out) {
  if (e <= 0) { out.p.copy(A.p); out.q.copy(A.q); return out; }
  if (e >= 1) { out.p.copy(B.p); out.q.copy(B.q); return out; }
  grabOf(piece, A, _ga); grabOf(piece, B, _gb2); _ga.lerp(_gb2, e); _gq.slerpQuaternions(A.q, B.q, e);
  return fromGrab(piece, _ga, _gq, out);
}
/** 站着拿在手里的“标准位置”（相对身体，不跟骨骼）：右手 / 左手在胯旁，器材竖直、尾端离地 4 cm */
const _anc = new V3(), _ancY = new V3();
function anchorPose(o, piece, side, out) {
  const r = o.a.root.position, y = o.yaw, cy = Math.cos(y), sy = Math.sin(y), lx = side === 'l' ? 0.21 : -0.21, fz = 0.1;
  _anc.set(r.x + lx * cy + fz * sy, BUTT_Y + PIECE_GRAB[piece], r.z - lx * sy + fz * cy);
  _ancY.set(-sy, 0, -cy); // 竖直时架头的“上方”朝身后
  basisQ(_Y, _ancY, out.q);
  return fromGrab(piece, _anc, out.q, out);
}
/** 挂钩上往外抽出来一点的位置（先离开台边下面，再竖起来，不会穿过台边） */
const _out = { p: new V3(), q: new THREE.Quaternion() };
function outPose(piece, t, sv, out) { hookPose(piece, t, sv, out); const w = dirW(0, sv); out.p.x += w[0] * 0.16; out.p.z += w[1] * 0.16; out.p.y += 0.03; return out; }
/** 每帧动作开始前：算这一帧手要伸到哪里（只用挂钩 / 标准位置 / 上一帧的杆，不用骨骼，免得绕圈） */
const _plan = { p: new V3(), q: new THREE.Quaternion() }, _hk = { p: new V3(), q: new THREE.Quaternion() }, _an = { p: new V3(), q: new THREE.Quaternion() };
function actPlan(o, T, out) {
  const A = o.act, b = o.borrow, pc = A.piece, D = A.dur;
  hookPose(pc, b.t, b.sv, _hk); outPose(pc, b.t, b.sv, _out);
  if (A.act === 'fitExt' || A.act === 'unfitExt') {
    // 右手把杆提到腰前（杆尾在手下面 10 cm），左手去挂钩拿加长把、对准杆尾推上去拧好（卸 = 倒过来）
    extFit(o.lastCue, 0.06, _an);
    const fit = extFit(o.lastCue, 0, o.pAct);
    if (A.act === 'fitExt') {
      if (T < 0.4) return lerpPose(pc, _hk, _hk, 0, out);
      if (T < 0.55) return lerpPose(pc, _hk, _out, seg(T, 0.4, 0.55), out);
      if (T < 0.95) return lerpPose(pc, _out, _an, seg(T, 0.55, 0.95), out);
      return lerpPose(pc, _an, fit, seg(T, 0.95, 1.25), out);
    }
    if (T < 0.4) return lerpPose(pc, fit, fit, 0, out);
    if (T < 0.7) return lerpPose(pc, fit, _an, seg(T, 0.4, 0.7), out);
    if (T < 1.05) return lerpPose(pc, _an, _out, seg(T, 0.7, 1.05), out);
    return lerpPose(pc, _out, _hk, seg(T, 1.05, 1.25), out);
  }
  anchorPose(o, pc, A.side, _an);
  const pick = A.act.startsWith('pick');
  const t2 = pick ? T : D - T; // 放 = 拿的倒放
  const K = A.pk || PK;
  if (t2 < K.reach) return lerpPose(pc, _hk, _hk, 0, out);
  if (t2 < K.out) return lerpPose(pc, _hk, _out, seg(t2, K.reach, K.out), out);
  if (t2 < K.anchor) return lerpPose(pc, _out, _an, seg(t2, K.out, K.anchor), out);
  return lerpPose(pc, _an, _an, 0, out);
}
/** 动作时间往前走 dt，但器材两端（按计划的姿态）这一帧最多挪 END_V·dt：太快就走慢一点（最慢 20%，不会停住） */
const _awP = { p: new V3(), q: new THREE.Quaternion() }, _awB = new V3();
function actEndsMove(o, T) {
  actPlan(o, T, _awP); _gz.set(0, 0, 1).applyQuaternion(_awP.q); _awB.copy(_awP.p).addScaledVector(_gz, -PIECE_LEN[o.act.piece]);
  return Math.max(_awP.p.distanceTo(o.actE.F), _awB.distanceTo(o.actE.B));
}
const EXT_K = 1.6; // 拧 / 卸加长把整段放慢到 1.6 倍（右手把杆提起来、杆在手里往上滑的那一下不快）
function actStep(o, dt) {
  const A = o.act, isExt = A.act === 'fitExt' || A.act === 'unfitExt';
  if (isExt) dt /= EXT_K;
  const T1 = A.T + dt;
  if (!o.actE || !o.actE.ok) return T1;
  const K = A.pk || PK, t2 = A.act.startsWith('pick') ? T1 : A.dur - T1;
  if (!isExt && t2 > K.anchor && (A.act.startsWith('pick') || A.dur - A.T > K.anchor)) return T1; // 跟着骨骼收到手里那一段不按计划走
  const lim = END_V * dt;
  if (actEndsMove(o, T1) <= lim) return T1;
  let lo = A.T + dt * 0.2, hi = T1;
  if (actEndsMove(o, lo) > lim) return lo;
  for (let i = 0; i < 7; i++) { const m = (lo + hi) / 2; if (actEndsMove(o, m) <= lim) lo = m; else hi = m; }
  return lo;
}
/** 手伸多少（0..1）：拿 = 伸过去、握着走完、到标准位置后松开；拿加长把也一样 */
function actReachW(A) {
  const T = A.T, D = A.dur;
  if (A.act === 'fitExt' || A.act === 'unfitExt') return T < 0.4 ? seg(T, 0, 0.4) : T < 1.25 ? 1 : 1 - seg(T, 1.25, 1.55);
  const t2 = A.act.startsWith('pick') ? T : D - T;
  const K = A.pk || PK;
  return t2 < K.reach ? seg(t2, 0, K.reach) : t2 < K.anchor ? 1 : 1 - seg(t2, K.anchor, D);
}
/** 拧 / 卸加长把时右手把杆提起来多少（0..1） */
function raiseW(A) { return A && (A.act === 'fitExt' || A.act === 'unfitExt') ? (A.T < 0.4 ? seg(A.T, 0, 0.4) : A.T < 1.25 ? 1 : 1 - seg(A.T, 1.25, 1.9)) : 0; }
/** 加长把对着杆尾的姿态：gap = 离杆尾还有多远（0 = 拧好了） */
function extFit(cue, gap, out) {
  _gz.set(0, 0, 1).applyQuaternion(cue.q);
  out.q.copy(cue.q); out.p.copy(cue.p).addScaledVector(_gz, -(CUE_LEN + gap));
  return out;
}
/** 手腕要到的位置：握持点外侧 / 上方几厘米 */
const _wB = new V3();
function wristAt(o, piece, P, out) {
  grabOf(piece, P, out); _gz.set(0, 0, 1).applyQuaternion(P.q);
  // 手腕在杆上方（垂直于杆的“上”方向）；杆快竖直时这个方向没了，换成身后方向——两者之间平滑过渡（以前到 0.2 时一下切过去，手跳 7 cm）
  _ga.set(0, 1, 0).addScaledVector(_gz, -_gz.y); const L = _ga.length(), t = sm((L - 0.1) / 0.3);
  _wB.set(-Math.sin(o.yaw), 0, -Math.cos(o.yaw)); _wB.addScaledVector(_gz, -_wB.dot(_gz)); if (_wB.lengthSq() > 1e-8) _wB.normalize();
  _ga.multiplyScalar(t / Math.max(L, 1e-6)).addScaledVector(_wB, 1 - t).normalize();
  return out.addScaledVector(_ga, 0.045);
}
/** 由朝向 z（器材“前方”）和参考上方 up 求四元数（局部 z = 前、y ≈ 上） */
const _bx = new V3(), _by = new V3(), _bz = new V3(), _bm = new THREE.Matrix4();
function basisQ(z, up, out) {
  _bz.copy(z).normalize(); _by.copy(up).addScaledVector(_bz, -up.dot(_bz));
  if (_by.lengthSq() < 1e-6) _by.set(1, 0, 0).addScaledVector(_bz, -_bz.x);
  _by.normalize(); _bx.crossVectors(_by, _bz);
  return out.setFromRotationMatrix(_bm.makeBasis(_bx, _by, _bz));
}
/** 竖着拿的东西：下端离球台外框至少 6 cm（太近就绕着手把下端往外摆一点） */
const _fb = new V3();
// 每张台都要看（不只是要去打的那张）：走回家、路过别的台的台角时，竖着的杆也不能插进台框
function fenceButt(dir, hand, gB) {
  for (const T of TABLES) {
    _fb.copy(hand).addScaledVector(dir, -gB);
    const u = _fb.z - T.cz, v = T.cx - _fb.x, m = 0.06, du = AO + m - Math.abs(u), dv = BO + m - Math.abs(v);
    if (du <= 0 || dv <= 0) continue;
    if (du < dv) l2w(T, Math.sign(u) * (AO + m), v, _fb.y, _fb); else l2w(T, u, Math.sign(v) * (BO + m), _fb.y, _fb);
    dir.subVectors(hand, _fb).normalize();
  }
  // 手和下端都在台框外、杆身却斜着从台角切过去（手在台尾外、下端在长边外）：沿杆身再查几点（台边顶面以下），
  // 哪一点伸进台框外扩 3 cm 的矩形就绕手把杆往外摆到那一点刚好在外面
  for (const T of TABLES) for (const f of [0.75, 0.5, 0.3]) {
    if (Math.abs(hand.z - T.cz) < AO + 0.035 && Math.abs(T.cx - hand.x) < BO + 0.035) break; // 手本身在台框上方（俯身时）：不管
    const sL = gB * f; _fb.copy(hand).addScaledVector(dir, -sL); if (_fb.y > RAIL_TOP + 0.01) continue;
    const u = _fb.z - T.cz, v = T.cx - _fb.x, m = 0.035, du = AO + m - Math.abs(u), dv = BO + m - Math.abs(v);
    if (du <= 0 || dv <= 0) continue;
    if (du < dv) l2w(T, Math.sign(u) * (AO + m), v, _fb.y, _fb); else l2w(T, u, Math.sign(v) * (BO + m), _fb.y, _fb);
    dir.subVectors(hand, _fb).normalize();
  }
}
/** 竖着拿时握的那一点伸进了台框（走到台边时手往前甩），整支往外挪一点（out = 挪过的点；k = 在 tb 台俯身的权重，俯身时不挪） */
const _fh = new V3();
function fenceHand(hand, tb, k, out, m = 0.04) {
  out.copy(hand);
  for (const T of TABLES) {
    const kk = T === tb ? k : 0; if (kk >= 1) continue; // 竖着的杆从手一直伸到地面：手在台框上方也一样会穿过台边
    const u = out.z - T.cz, v = T.cx - out.x, du = AO + m - Math.abs(u), dv = BO + m - Math.abs(v);
    if (du <= 0 || dv <= 0) continue;
    // 台框外沿的四个角是圆角（半径 FRAME_RO）：往外推到“外扩 m 的圆角矩形”上。角上按圆心径向推，
    // 这样推的方向在角附近是连续的（以前按矩形取近的那条边，手在台角斜线两边会一下换方向推，跳 10 多厘米）
    const ro = FRAME_RO + m, cu = AO - FRAME_RO, cv = BO - FRAME_RO, au = Math.abs(u), av = Math.abs(v);
    if (au > cu && av > cv) {
      const qu = au - cu, qv = av - cv, ql = Math.hypot(qu, qv);
      if (ql >= ro) continue;
      const k2 = ql > 1e-6 ? ro / ql : 0;
      l2w(T, Math.sign(u) * (cu + (ql > 1e-6 ? qu * k2 : ro * 0.7071)), Math.sign(v) * (cv + (ql > 1e-6 ? qv * k2 : ro * 0.7071)), out.y, _fh);
    } else if (du < dv) l2w(T, Math.sign(u) * (AO + m), v, out.y, _fh); else l2w(T, u, Math.sign(v) * (BO + m), out.y, _fh);
    out.lerp(_fh, 1 - kk);
  }
  return out;
}
const FRAME_RO = AO - POCKETS[3].hole[0]; // 台框外沿圆角半径（和底袋袋口同心，见 railOuter）
/** 竖着拿的东西最多斜 maxA（弧度） */
function limitTilt(d, maxA) { const a = Math.acos(clamp(d.y, -1, 1)); if (a <= maxA) return; const hz = Math.hypot(d.x, d.z); if (hz < 1e-6) return; const s = Math.sin(maxA) / hz; d.set(d.x * s, Math.cos(maxA), d.z * s); }
/** 长杆 / 长架杆从竖着放平的半路上，那一头不能戳进灯罩（只在灯罩正下方才压低），也不能顶到泳池下面那段低天花的木梁 */
// 灯罩：正下方最高到灯罩底面；灯罩外面越远允许越高（每离开 1 m 高 1.6 m），杆头靠近灯罩时是慢慢压低的，不会一进灯罩范围就“啪”地掉下去
function topAt(tb, x, z) {
  const S = POOL_SOFFIT, ceil = x > S.x1 && x < S.x2 && z > S.z1 && z < S.z2 ? S.y - 0.064 - 0.07 - 0.04 : CEIL - 0.1;
  if (!tb) return ceil;
  const u = Math.abs(z - tb.cz), v = Math.abs(tb.cx - x), dd = Math.hypot(Math.max(0, u - 1.62), Math.max(0, v - 0.45));
  return Math.min(ceil, CANOPY_Y - 0.05 + dd * 1.6);
}
/**
 * 竖着拿的长东西前端顶到天花 / 灯罩：先让它在手里往回缩一点（前端低一点、尾端离地不少于 2 cm），还不够再由 capCanopy 压低方向。
 * 快竖直的时候压方向会一下转很大的角度（前端“甩”过去），缩一点就平滑了
 */
function fitUnderTop(dir, P, h, L, tb) {
  if (dir.y <= 0.05) return h;
  const top = topAt(tb, P.x + dir.x * h, P.z + dir.z * h), hm = (top - P.y) / dir.y;
  if (h <= hm) return h;
  return Math.max(hm, L - (P.y - 0.02) / dir.y, 0.3);
}
function capCanopy(dir, P, h, tb, fallback) {
  if (h < 0.6) return;
  for (let it = 0; it < 4; it++) {
    const top = topAt(tb, P.x + dir.x * h, P.z + dir.z * h);
    if (P.y + dir.y * h <= top + 1e-4) return;
    const ny = clamp((top - P.y) / h, -1, 1); let hz = Math.hypot(dir.x, dir.z);
    if (hz < 1e-4 && fallback) { dir.x = fallback.x; dir.z = fallback.z; hz = Math.hypot(dir.x, dir.z); }
    if (hz < 1e-4) return;
    const k = Math.sqrt(Math.max(0, 1 - ny * ny)) / hz; dir.set(dir.x * k, ny, dir.z * k);
  }
}
/** 方向 cur 朝 tgt 转，最多转 maxA 弧度（沿大圆，不带滚转）；返回还差多少 */
const _tta = new V3();
function turnToward(cur, tgt, maxA) {
  const a = cur.angleTo(tgt);
  if (a <= maxA || a < 1e-6) { cur.copy(tgt); return 0; }
  _tta.crossVectors(cur, tgt); if (_tta.lengthSq() < 1e-12) _tta.set(0, 1, 0); _tta.normalize();
  cur.applyAxisAngle(_tta, maxA).normalize();
  return a - maxA;
}
// ---- 手里的长东西（杆 / 加长把 / 长杆 / 架杆）每帧都不穿过：地板、任何一张球台、灯罩 / 天花、玩家 ----
// 球台的实心部分 = 外框以内、台边顶面以下（库边以内只到台呢面；台边以下的裙板比外框往里收 1.4 cm）
const CLR = { own: null, mask: 31, px: 0, pz: 0, taper: false }; // taper：查的是杆（杆头细、杆尾粗）：半径按离杆头多远加上去
const CL_FLOOR = 1, CL_OWN = 2, CL_TABLES = 4, CL_PLAYER = 8, CL_TOP = 16;
function solidAt(x, y, z, r, m) {
  if ((m & CL_FLOOR) && y < r + 0.006) return CL_FLOOR;
  if (y <= LEATHER_TOP + r && (m & (CL_OWN | CL_TABLES))) for (const T of TABLES) {
    if (!(m & (T === CLR.own ? CL_OWN : CL_TABLES))) continue;
    const uu = z - T.cz, vv = T.cx - x, u = Math.abs(uu), v = Math.abs(vv);
    if (y < 0.83 - r) { if (u > AO - 0.014 + r || v > BO - 0.014 + r) continue; return T === CLR.own ? CL_OWN : CL_TABLES; } // 台边以下：裙板比外框往里收（按杆身半径算：轴在 0.83 以下一点、杆身上沿已经碰到台框那一层的也算台框）
    if (u > AO + 0.008 + r || v > BO + RAIL_BULGE + 0.05 + r) continue;
    if (y > BED + r && u < HA - 0.035 - r && v < HB - 0.035 - r && !(u < 0.2 + r && v > HB - 0.1 - r)) continue; // 台呢中间、台呢面以上是空的
    if (y >= topNear(uu, vv, r) + r) continue; // 按真实顶面：库边 / 台边 / 袋角皮革（tableTop）
    return T === CLR.own ? CL_OWN : CL_TABLES;
  }
  if ((m & CL_PLAYER) && y < 1.75 && Math.hypot(x - CLR.px, z - CLR.pz) < 0.3 + r) return CL_PLAYER; // 人 0.22 m + 这一帧里人还可能挪一点
  if (m & CL_TOP) {
    const S = POOL_SOFFIT, ceil = x > S.x1 && x < S.x2 && z > S.z1 && z < S.z2 ? S.y - 0.064 - 0.07 - 0.04 : CEIL - 0.1;
    if (y > ceil + 0.003) return CL_TOP; // 和 capCanopy 用同一条线（它把杆头压到正好这个高度）
    if (CLR.tight) { if (y > CANOPY_Y - 0.012 && y < CANOPY_Y + 0.15) for (const T of TABLES) if (Math.abs(z - T.cz) < 1.545 && Math.abs(T.cx - x) < 0.375) return CL_TOP; } // 灯罩真实大小（两端限速时用：只要不真穿进灯罩）
    else if (y > CANOPY_Y - 0.05 + 0.003 && y < CANOPY_Y + 0.2) for (const T of TABLES) if (Math.abs(z - T.cz) < 1.62 && Math.abs(T.cx - x) < 0.45) return CL_TOP;
  }
  return 0;
}
/** A 沿 d 走 len（半径 r）这一段碰不碰（每 4 cm 一个点）：返回碰到的种类，0 = 不碰 */
let _segS = 0;
function segSolid(A, d, len, r, m) {
  const n = Math.max(2, Math.ceil(len / 0.04));
  // 每 4 cm 一个点；离台边顶面不到 6 cm 高的那几段再加一个中点（2 cm）：斜着擦过台框外沿那条棱时接触的那一截很短，4 cm 一点会漏掉
  const lowY = LEATHER_TOP + 0.06 + r, near = (m & (CL_OWN | CL_TABLES)) !== 0;
  let pLow = false;
  for (let i = 0; i <= n; i++) {
    const s = len * i / n, y = A.y + d.y * s, low = near && y < lowY;
    if (i > 0 && (low || pLow)) { const s2 = s - len / n / 2, w2 = solidAt(A.x + d.x * s2, A.y + d.y * s2, A.z + d.z * s2, CLR.taper ? r + Math.max(0, shaftR(len - s2) - 0.0049) : r, m); if (w2) { _segS = s2; return w2; } }
    pLow = low;
    const w = solidAt(A.x + d.x * s, y, A.z + d.z * s, CLR.taper ? r + Math.max(0, shaftR(len - s) - 0.0049) : r, m); if (w) { _segS = s; return w; }
  }
  return 0;
}
/**
 * 手 H 握着一件长 L 的东西：d = 手 → 前端（杆头 / 架头）的单位方向（原地改），f = 手到前端多远；返回新的 f。
 * 碰到东西：① 尾端要钻进地板时让它在手里往上滑；② 前端绕手往上抬 / 往下压（取转得最少的那个）；③ 再不行就往各个方向斜一点。
 * 都不行就不动（那一帧保持原样）。
 */
const _cA = new V3(), _cD = new V3(), _cD0 = new V3(), _nY = new V3(0, -1, 0), _cuePrev = new V3(), _restPrev = new V3(), _hS = new V3(), _mp = new V3(), _mq = new THREE.Quaternion();
let _clrF = 0;
function clrTry(H, dd, f, L, r, m) {
  let ff = f;
  if (dd.y > 1e-3) { const bk = (H.y - 0.02) / dd.y; if (L - ff > bk) ff = Math.min(L - bk, L - 0.05); }
  _cA.copy(H).addScaledVector(dd, -(L - ff));
  const w = segSolid(_cA, dd, L, r, m); if (w) { CLR.why = w + '@' + _segS.toFixed(2) + '/' + L.toFixed(2); return false; }
  _clrF = ff; return true;
}
function clearPiece(H, d, f, L, r, m, dP, fP) {
  CLR.cand = 'ok';
  // 握的那一点本身在台框里（手按在台边上、正往下放）：那一截往上提到台边顶面上方（随着手往里伸慢慢提起来，不会跳）
  if (solidAt(H.x, H.y, H.z, r, m & (CL_OWN | CL_TABLES))) H.y = Math.max(H.y, RAIL_TOP + r + 0.004);
  if (clrTry(H, d, f, L, r, m)) return _clrF;
  CLR.why0 = CLR.why;
  _cD0.copy(d);
  // 前端绕手往上抬，抬到刚好不碰为止（每帧都按这一帧要转到的方向重新找：抬多少随手的位置连续变化，不会跳）
  if (_cD0.y < 0.999) for (let a = 0.03; a < 1.75; a += 0.03) {
    _cD.copy(_cD0); const left = turnToward(_cD, _Y, a);
    if (clrTry(H, _cD, f, L, r, m)) { d.copy(_cD); CLR.cand = 'up' + a.toFixed(2); return _clrF; }
    if (left <= 0) break;
  }
  // 竖着也碰（站在台角 / 玩家旁边）：往旁边斜一点
  for (let a = 0.06; a < 0.42; a += 0.06) for (let k = 0; k < 8; k++) {
    const hh = k / 8 * Math.PI * 2, tl = Math.tan(a);
    _cD.set(_cD0.x + Math.cos(hh) * tl, _cD0.y, _cD0.z + Math.sin(hh) * tl).normalize();
    if (clrTry(H, _cD, f, L, r, m)) { d.copy(_cD); CLR.cand = 'tl' + a.toFixed(2); return _clrF; }
  }
  // 都不行：上一帧的方向还不碰就先停在那里（等手挪开 / 转过去再动）
  if (dP && fP != null && clrTry(H, dP, fP, L, r, m)) { d.copy(dP); CLR.cand = 'prev'; return _clrF; }
  CLR.cand = 'x';
  return f;
}
/**
 * 两端限速（手里的长东西）：S = 上一帧显示的状态，P = 这一帧想摆的姿态 {p = 前端杆轴点, q}（原地改），L = 长度，H = 握着它的手。
 * 两端这一帧都最多挪 END_V·dt：不够就在“上一帧的摆法（相对手不动，整支跟着手平移）”和“这一帧想要的”之间取最大的 α；
 * 取到的姿态碰到东西（mask / r，同 segSolid）就把 α 往 1 加一点（宁可快一点也不穿）。返回 α（1 = 没限）
 */
const _rsW = new V3(), _rsF = new V3();
const END_V = 2.8, TURN_V = 2.0, HAND_V = 2.4, HARD_K = 1.07; // HARD_K：避让时两端最多再快到 END_V·HARD_K（≈ 3.0 m/s）
const _hcE = new V3(), _hcE0 = new V3(), _hcF = new V3(), _hcB = new V3(), _hcF0 = new V3(), _hcQ = new THREE.Quaternion(), _hcQ0 = new THREE.Quaternion(); // 两端限速（m/s）；杆 / 架杆绕手转时远端最快多少
const limState = () => ({ ok: false, F: new V3(), B: new V3(), q: new THREE.Quaternion(), h: 0, e: new V3() });
const _lzA = new V3(), _lF = new V3(), _lB = new V3(), _lE1 = new V3(), _lT = new V3(), _lq = new THREE.Quaternion();
const _lP = new V3(), _lN = new V3(), _lD = new V3(), _lW = new V3(), _lqr = new THREE.Quaternion(), _lAx = new V3();
function limCfg(P, H, outE) { _lzA.set(0, 0, 1).applyQuaternion(P.q); _lT.subVectors(P.p, H); const h = _lT.dot(_lzA); outE.copy(_lT).addScaledVector(_lzA, -h); return h; }
let _limTb = null, _limLim = 0.05;
function limEnds(S, P, L, H, h1, al) {
  _lq.slerpQuaternions(S.q, P.q, al); _lzA.set(0, 0, 1).applyQuaternion(_lq);
  _lF.copy(S.e).lerp(_lE1, al).add(H).addScaledVector(_lzA, lerp(S.h, h1, al));
  // 慢下来的姿态快到灯罩时也先慢慢把前端压低一点（capCanopy 的方向，每帧最多转半个限速），不等碰上了再一下转过去
  if (al < 1 && _limTb && _lzA.y > 0.05) {
    const hp = _lT.subVectors(_lF, H).dot(_lzA);
    if (hp > 0.6) {
      _lP.copy(_lF).addScaledVector(_lzA, -hp); _lD.copy(_lzA); capCanopy(_lD, _lP, hp, _limTb, null);
      const ang = _lD.angleTo(_lzA), mx = 0.5 * _limLim / hp;
      if (ang > 1e-6) {
        if (ang > mx) { _lW.copy(_lD); slerpDir(_lzA, _lW, mx / ang, _lD); }
        _lqr.setFromUnitVectors(_lzA, _lD); _lq.premultiply(_lqr); _lzA.copy(_lD); _lF.copy(_lP).addScaledVector(_lzA, hp);
      }
    }
  }
  _lB.copy(_lF).addScaledVector(_lzA, -L);
  return Math.max(_lF.distanceTo(S.F), _lB.distanceTo(S.B));
}
function limitEnds(S, P, L, H, dt, mask, r, tb = null, palm = null) {
  _limTb = tb; S.bump = 0;
  const lim = END_V * Math.max(dt, 1e-4); _limLim = lim; CLR.tight = true;
  let a = 1;
  const had = S.ok, gT = palm ? palmGap(P, L, palm) : 0; // 想要的姿态本身离手心多远（平移只把“慢下来”多出来的那一截收回去，不和想要的姿态较劲）
  if (S.ok) {
    const h1 = limCfg(P, H, _lE1);
    if (limEnds(S, P, L, H, h1, 1) > lim) {
      let lo = 0, hi = 1; for (let i = 0; i < 8; i++) { const m = (lo + hi) / 2; if (limEnds(S, P, L, H, h1, m) <= lim) lo = m; else hi = m; }
      a = lo;
      S.why = '';
      let slide = 0;
      limEnds(S, P, L, H, h1, a);
      const w0 = mask ? segSolid(_lB, _lzA, L, r, mask) : 0;
      if (w0) {
        // 慢下来的那个姿态碰到东西：① 前端顶到天花 / 灯罩就让它在手里往下滑一点（同 fitUnderTop）；② 或者少慢一点（α 往 1 加）。
        // 两种里取两端挪得少的那个
        let bestD = Infinity, bestA = 1, bestS = 0;
        // ⓪ 再慢一点（α 往 0 退）：上一帧的姿态跟着手平移，一般是不碰的
        for (let al = a - 0.05; al > -0.026; al -= 0.05) {
          const aa = Math.max(0, al), d = limEnds(S, P, L, H, h1, aa);
          if (d <= lim * 1.02 && !segSolid(_lB, _lzA, L, r, mask)) { bestD = d; bestA = aa; break; }
        }
        // ① 尾端碰到地板（手往下走、慢下来的那个姿态跟着往下）：让它在手里往上滑一点（前端往上、尾端离开地板），不用一下转过去
        if (bestD === Infinity && w0 === CL_FLOOR) {
          limEnds(S, P, L, H, h1, a);
          if (_lzA.y > 0.2) for (let sl = 0.005; sl <= 0.12; sl += 0.005) {
            _lT.copy(_lB).addScaledVector(_lzA, sl);
            if (!segSolid(_lT, _lzA, L, r, mask)) { bestD = Math.max(_lW.copy(_lF).addScaledVector(_lzA, sl).distanceTo(S.F), _lT.distanceTo(S.B)); bestA = a; bestS = -sl; break; }
          }
        }
        if (bestD === Infinity && w0 === CL_TOP && limEnds(S, P, L, H, h1, a) >= 0 && _lzA.y > 0.2) {
          limEnds(S, P, L, H, h1, a);
          _lT.copy(_lB).addScaledVector(_lzA, -0.35);
          if (!segSolid(_lT, _lzA, L, r, mask)) {
            let s0 = 0, s1 = 0.35;
            for (let i = 0; i < 7; i++) { const m = (s0 + s1) / 2; _lT.copy(_lB).addScaledVector(_lzA, -m); if (segSolid(_lT, _lzA, L, r, mask)) s0 = m; else s1 = m; }
            const d = Math.max(_lT.copy(_lF).addScaledVector(_lzA, -s1).distanceTo(S.F), _lT.copy(_lB).addScaledVector(_lzA, -s1).distanceTo(S.B));
            bestD = d; bestA = a; bestS = s1;
          }
          // ③ 绕手把前端往下压一点（绕握持点转）
          if (bestD > lim) {
            limEnds(S, P, L, H, h1, a);
            const hp = _lT.subVectors(_lF, H).dot(_lzA); _lP.copy(_lF).addScaledVector(_lzA, -hp); // 握持点（杆轴上离手最近）
            _lN.crossVectors(_lzA, _Y); if (_lN.lengthSq() > 1e-6) {
              _lN.normalize();
              // 往下压（离灯罩底面远）或者往回立（前端往外、往上越过灯罩），两边各找最少要转多少
              S.why3 = '';
              for (const sg of [-1, 1]) for (let b = 0.01; b <= 0.1; b += 0.01) {
                _lD.copy(_lzA).applyAxisAngle(_lN, sg * b); if (_lD.y > 0.999) break;
                _lT.copy(_lP).addScaledVector(_lD, hp - L);
                const w3 = segSolid(_lT, _lD, L, r, mask); if (w3) { if (b < 0.015) S.why3 += sg + ':' + w3 + '@' + _segS.toFixed(2) + ' '; continue; }
                const d = Math.max(_lT.distanceTo(S.B), _lW.copy(_lP).addScaledVector(_lD, hp).distanceTo(S.F));
                if (d < bestD) { bestD = d; bestA = -10 - sg * b; bestS = 0; } // 编码：−10 ∓ b（< −1 = 绕握持点转）
                break;
              }
            }
          }
        }
        // ④ 碰到台身 / 玩家（竖着拿着走到台边，尾端擦到裙板）：绕握持点往几个方向各斜一点，取两端挪得最少、又不碰的那个
        if (bestD > lim && (w0 & (CL_OWN | CL_TABLES | CL_PLAYER | CL_TOP))) { // 灯罩也算：长杆杆头卡在灯罩一头上方时往旁边斜着绕过去
          limEnds(S, P, L, H, h1, a);
          const hp = _lT.subVectors(_lF, H).dot(_lzA); _lP.copy(_lF).addScaledVector(_lzA, -hp);
          _lN.crossVectors(_lzA, _Y); if (_lN.lengthSq() < 1e-6) _lN.set(1, 0, 0); _lN.normalize();
          for (let j = 0; j < 8; j++) {
            _lW.copy(_lN).applyAxisAngle(_lzA, j * Math.PI / 4);
            for (let bb = 0.01; bb <= 0.16; bb += bb < 0.08 ? 0.01 : 0.02) {
              _lD.copy(_lzA).applyAxisAngle(_lW, bb);
              _lT.copy(_lP).addScaledVector(_lD, hp - L);
              if (segSolid(_lT, _lD, L, r, mask)) continue;
              const d = Math.max(_lT.distanceTo(S.B), _lE1.copy(_lP).addScaledVector(_lD, hp).distanceTo(S.F));
              if (d < bestD) { bestD = d; bestA = -20 - bb; bestS = 0; _lAx.copy(_lW); }
              break;
            }
          }
          limCfg(P, H, _lE1); // _lE1 被借用过：还原（limEnds 要用）
        }
        const dbg0 = [bestD, bestA];
        for (let al = a + 0.025; al < 1 + 1e-9; al += 0.025) {
          const d = limEnds(S, P, L, H, h1, Math.min(1, al));
          if (d >= bestD) break; // 越往后挪得越多
          if (!segSolid(_lB, _lzA, L, r, mask)) { bestD = d; bestA = Math.min(1, al); bestS = 0; break; }
        }
        if (!S.why) S.why = w0 + '/' + a.toFixed(2) + ' F' + _lF.y.toFixed(2) + ' B' + _lB.y.toFixed(2) + ' z' + _lzA.y.toFixed(2) + ' rot' + dbg0.map((x) => x.toFixed(3)) + ' fin' + bestD.toFixed(3) + '/' + bestA.toFixed(3);
        if (bestA < -15) { // ④：绕 _lAx 转 −(bestA + 20) 弧度
          limEnds(S, P, L, H, h1, a);
          const hp = _lT.subVectors(_lF, H).dot(_lzA); _lP.copy(_lF).addScaledVector(_lzA, -hp);
          _lqr.setFromAxisAngle(_lAx, -(bestA + 20)); _lq.premultiply(_lqr);
          _lzA.applyQuaternion(_lqr); _lF.copy(_lP).addScaledVector(_lzA, hp);
        } else if (bestA < -1) { // 绕握持点转 −(bestA + 10) 弧度（负 = 往下压）
          limEnds(S, P, L, H, h1, a);
          const hp = _lT.subVectors(_lF, H).dot(_lzA); _lP.copy(_lF).addScaledVector(_lzA, -hp);
          _lN.crossVectors(_lzA, _Y).normalize(); _lqr.setFromAxisAngle(_lN, -(bestA + 10)); _lq.premultiply(_lqr);
          _lzA.applyQuaternion(_lqr); _lF.copy(_lP).addScaledVector(_lzA, hp);
        } else { a = bestA; limEnds(S, P, L, H, h1, a); }
        slide = bestS;
      }
      // 硬上限：避让选出来的姿态两端这一帧挪得比 HARD_K 倍限速还多（找不到不碰的姿态、只能“跳”过去）——宁可擦一下也不跳：
      // 在“慢下来的那个姿态”和它之间取两端不超过硬上限的那一点（慢下来的姿态本身跟着手走，所以手和器材不会分开）
      _hcF.copy(_lF).addScaledVector(_lzA, -slide); _hcQ.copy(_lq); _hcB.copy(_hcF).addScaledVector(_lzA, -L);
      const hard = lim * HARD_K;
      if (Math.max(_hcF.distanceTo(S.F), _hcB.distanceTo(S.B)) > hard) {
        // 两个姿态都按“相对手”的摆法（杆轴离手的垂直偏移 e、手到前端的距离 h、朝向 q）插值：插出来的杆轴一直从手边过（不会一帧帧漂离手）
        _lzA.set(0, 0, 1).applyQuaternion(_hcQ); _hcE.subVectors(_hcF, H); const hc = _hcE.dot(_lzA); _hcE.addScaledVector(_lzA, -hc);
        limEnds(S, P, L, H, h1, lo); _hcF0.copy(_lF); _hcQ0.copy(_lq);
        _hcE0.subVectors(_hcF0, H); const h0 = _hcE0.dot(_lzA); _hcE0.addScaledVector(_lzA, -h0);
        const pose = (m) => { _lq.slerpQuaternions(_hcQ0, _hcQ, m); _lzA.set(0, 0, 1).applyQuaternion(_lq); _lF.lerpVectors(_hcE0, _hcE, m).add(H).addScaledVector(_lzA, lerp(h0, hc, m)); _lB.copy(_lF).addScaledVector(_lzA, -L); };
        let t0 = 0, t1 = 1;
        for (let i = 0; i < 8; i++) { const m = (t0 + t1) / 2; pose(m); if (Math.max(_lF.distanceTo(S.F), _lB.distanceTo(S.B)) <= hard) t0 = m; else t1 = m; }
        pose(t0);
        // 硬上限那一点还是碰着东西（台框、灯罩）：宁可这一帧两端快一点（最多 1.8 倍限速），也不让杆插进去、越落越远离开手
        if (mask && segSolid(_lB, _lzA, L, r, mask)) {
          const hard2 = lim * 1.8; let tc = -1;
          for (let m = t0 + 0.05; m < 1.05; m += 0.05) { const mm = Math.min(1, m); pose(mm); if (Math.max(_lF.distanceTo(S.F), _lB.distanceTo(S.B)) > hard2) break; if (!segSolid(_lB, _lzA, L, r, mask)) { tc = mm; break; } }
          pose(tc >= 0 ? tc : t0); if (tc >= 0) { t0 = tc; S.fast = (S.fast || 0) + 1; }
        }
        slide = 0; S.hard = (S.hard || 0) + 1; S.why += ' hard' + t0.toFixed(2);
      }
      S.bump = a - lo; S.slide = slide;
      P.p.copy(_lF).addScaledVector(_lzA, -slide); P.q.copy(_lq);
    }
  }
  // 手心离杆轴太远（慢下来的姿态是“上一帧的摆法跟着手腕平移”，手腕转的时候杆轴会离手心远一点）：整支往手心那边平移，
  // 最多平移到两端这一帧还不超过 HARD_K 倍限速、也不碰东西为止
  if (palm && had) {
    _lzA.set(0, 0, 1).applyQuaternion(P.q);
    _lT.subVectors(palm, P.p); _lT.addScaledVector(_lzA, clamp(-_lT.dot(_lzA), 0, L));
    const g = _lT.length(), G = Math.max(PALM_G, gT + 0.004);
    if (g > G) {
      const hard = lim * HARD_K, ok = (m) => {
        _lF.copy(P.p).addScaledVector(_lT, m); _lB.copy(_lF).addScaledVector(_lzA, -L);
        return Math.max(_lF.distanceTo(S.F), _lB.distanceTo(S.B)) <= hard && !(mask && segSolid(_lB, _lzA, L, r, mask));
      };
      let m = 1 - G / g;
      if (!ok(m)) { let lo = 0, hi = m; for (let i = 0; i < 7; i++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; } m = lo; }
      if (m > 0) { P.p.addScaledVector(_lT, m); S.palmShift = Math.max(S.palmShift || 0, g * m); }
    }
  }
  S.gapLag = palm && had ? Math.max(0, palmGap(P, L, palm) - Math.max(PALM_G, gT)) : 0; // 比想要的姿态多离手心多远（落后造成的）
  S.ok = true; S.q.copy(P.q); S.h = limCfg(P, H, S.e); S.F.copy(P.p); S.B.copy(P.p).addScaledVector(_lzA, -L);
  CLR.tight = false;
  return a;
}
const PALM_G = 0.056; // 手心离手里杆 / 架杆杆轴最多这么远（站着拿时本来就是 5.5 cm）
const _pgZ = new V3(), _pgT = new V3();
function palmGap(P, L, palm) { _pgZ.set(0, 0, 1).applyQuaternion(P.q); _pgT.subVectors(palm, P.p); _pgT.addScaledVector(_pgZ, clamp(-_pgT.dot(_pgZ), 0, L)); return _pgT.length(); }
/** 杆（前端杆轴点 P.p、朝向 P.q，杆尾 → 杆头 = +z）离 tb 台真实顶面（tableTop）最近多少：只量手前面那一截。返回 [余量, 离杆头多远, 手到杆头多远] */
const _tcP = new V3(), _tcZ = new V3(), _tcL = new V3(), _tcN = new V3(), _tcQ = new THREE.Quaternion(), _tcR = [0, 0, 0];
function cueTableClear(P, H, len, tb) {
  _tcZ.set(0, 0, 1).applyQuaternion(P.q);
  const hp = _tcP.subVectors(P.p, H).dot(_tcZ);
  _tcL.set(-_tcZ.z, 0, _tcZ.x); const ll = Math.hypot(_tcL.x, _tcL.z); if (ll > 1e-6) _tcL.multiplyScalar(1 / ll);
  let m = 9, at = 0;
  for (let s = 0, end = Math.min(len, hp - 0.03); s <= end; s += s < 0.3 ? 0.01 : 0.02) {
    _tcP.copy(P.p).addScaledVector(_tcZ, -s); if (_tcP.y > LEATHER_TOP + 0.05) continue;
    const rr = shaftR(s);
    for (const [l, dep] of PROF_L) {
      const [u, v] = w2l(tb, _tcP.x + _tcL.x * l * rr, _tcP.z + _tcL.z * l * rr), tp = tableTop(u, v); if (tp < 0) continue;
      const c = _tcP.y - dep * rr - tp; if (c < m) { m = c; at = s; }
    }
  }
  _tcR[0] = m; _tcR[1] = at; _tcR[2] = hp; return _tcR;
}
/** 压进台面了就绕手（H）把杆头往上抬到离台面 2 mm；返回抬了多少弧度 */
function liftOverTable(P, H, len, tb) {
  let tot = 0;
  for (let it = 0; it < 3; it++) {
    const [m, at, hp] = cueTableClear(P, H, len, tb);
    if (m >= 0.0015 || hp - at < 0.05) break;
    const ang = (0.002 - m) / (hp - at) * 1.05; tot += ang;
    _tcN.crossVectors(_tcZ, _Y); if (_tcN.lengthSq() < 1e-8) break; _tcN.normalize();
    _tcP.copy(P.p).addScaledVector(_tcZ, -hp); // 手在杆轴上的那一点
    _tcQ.setFromAxisAngle(_tcN, ang); P.q.premultiply(_tcQ); _tcZ.applyQuaternion(_tcQ); P.p.copy(_tcP).addScaledVector(_tcZ, hp);
  }
  return tot;
}
/** 俯到底时那条精确的杆线 / 架杆位置离这张台多近：留 8 mm 余量 → 0.008；贴着（不穿）→ 0；本身就穿（极少）→ -1（这张台不管） */
function finalR(A, d, len, r = 0.008) { return !segSolid(A, d, len, r, CL_OWN) ? r : !segSolid(A, d, len, 0.004, CL_OWN) ? 0.004 : !segSolid(A, d, len, 0, CL_OWN) ? 0 : -1; }
const REST_CLR = 0.0125; // 架杆杆身最粗约 11 mm：放下 / 收回的半路上按这个半径避开台边（不压进台边顶面）
/** 这一帧要避开的：玩家在哪（看得见、在球房里时） */
function clrSetup(tb, k) {
  CLR.own = tb || null;
  let m = CL_FLOOR | CL_TABLES | CL_TOP | (tb ? CL_OWN : 0);
  if (avatar && avatar.root.visible && inRoom(avatar.root.position.x, avatar.root.position.z, -0.5)) { m |= CL_PLAYER; CLR.px = avatar.root.position.x; CLR.pz = avatar.root.position.z; }
  CLR.mask = m;
  return k;
}
const _op = new V3(), _op2 = new V3(), _opl = [0, 0], _gw = new V3(), _rh = new V3(), _rh2 = new V3(), _Z = new V3(0, 0, 1);
const _hL = new V3(), _hR = new V3(), _dS = new V3(), _dU = new V3(), _qt = new THREE.Quaternion(), _fw = new V3(), _lf = new V3();
const _ruH = new V3(), _ruD = new V3(), _rdir = new V3(), _hub = new V3(), _up = new V3(), _hF = new V3();
const _op3 = new V3(), _hRb = new V3(), _hLb = new V3(), _sfo = { b: 0, d: 0 };
const _pvD = new V3(), _pvA = new V3(), _pvB = new V3(), _pvE = new V3(), _fin = new V3(), _t0 = new V3(), _t1 = new V3();
/**
 * 放平进度 p 时杆的目标方向：竖着（_dU）和最终杆线（_fin）之间沿大圆插值，再避开天花 / 灯罩（手在 _hR）。
 * 长杆在台尾竖着时杆头比灯罩还高：直着朝球台放下去会从灯罩里穿过去（压低也只能“跳”过去）。
 * 这时候先往身体一侧放低（杆头离开灯罩下面、低于灯罩底面），再水平转回到杆线上：_cdW = 中间那一点的方向
 */
const _cdW = new V3(), _cdT = new V3();
function slerpDir(a, b, t, out) {
  const ang = a.angleTo(b); if (ang < 1e-5) return out.copy(b);
  const s = Math.sin(ang); return out.copy(a).multiplyScalar(Math.sin((1 - t) * ang) / s).addScaledVector(b, Math.sin(t * ang) / s);
}
function cueTarget(p, hS, hF, L, tb, out, side) {
  if (side === undefined) side = opp ? opp.cdSide : 0;
  if (side) { if (p < 0.5) slerpDir(_dU, _cdW, p * 2, out); else slerpDir(_cdW, _fin, (p - 0.5) * 2, out); }
  else out.copy(_dU).lerp(_fin, p).normalize();
  capCanopy(out, _hR, fitUnderTop(out, _hR, lerp(hS, hF, p), L, tb), tb, _fw);
  return out;
}
/** 这条路（side = 0 直着放、±1 先往一侧放）上杆头有没有顶进灯罩 / 天花、伸出墙外、扫到玩家 */
const _cdP = new V3(), _cdH0 = new V3(), _ccP = new V3(), _ccT = new V3(), _bxD = new V3(), _bxT = new V3(), _bxP = new V3();
// hEnd = 俯到底时手大概在哪：路线上第 p 处按手在 (起点 → hEnd) 的 p 处来查（俯身时手往前、往下走，杆头跟着走，站着查过的路俯到半路可能就顶进灯罩了）
function cuePathBad(hS, hF, L, tb, side, hEnd) {
  _cdH0.copy(_hR);
  let bad = false;
  cueTarget(0, hS, hF, L, tb, _cdP, side);
  for (let i = 1; i <= 48 && !bad; i++) {
    const p = i / 48;
    if (hEnd) _hR.lerpVectors(_cdH0, hEnd, p);
    // 长杆直着放：杆头要从灯罩正下方的高处被“压”下来才行（杆尾又顶着地板，两头卡住，只能一下甩过去）——这条路算不通，先往一侧放低
    if (!side && L > 2.5 && tb) {
      _cdT.copy(_dU).lerp(_fin, p).normalize(); const h0 = lerp(hS, hF, p), fx = _hR.x + _cdT.x * h0, fy = _hR.y + _cdT.y * h0, fz = _hR.z + _cdT.z * h0;
      if (fy > CANOPY_Y - 0.12 && Math.abs(fz - tb.cz) < 1.62 + 0.3 && Math.abs(tb.cx - fx) < 0.45 + 0.3) { bad = true; break; } // 灯罩外再留 0.3 m：实际杆转得比计划慢一点，杆头会比计划的高着进到灯罩那一头
      // 俯到底时杆头在灯罩正下方（站在台尾、长杆顺着台面伸过去）：直着竖起来杆头要贴着灯罩底面一路滑到灯罩那一头再往上翘，
      // 慢下来的杆（两端限速）会从灯罩那一头的角上“抄近路”擦进去——这种也算不通，先往一侧放低
      if (p === 1 && Math.abs(fz - tb.cz) < 1.62 && Math.abs(tb.cx - fx) < 0.45) { bad = true; break; }
    }
    const d = cueTarget(p, hS, hF, L, tb, _cdT, side), hh = fitUnderTop(d, _hR, lerp(hS, hF, p), L, tb);
    if (d.angleTo(_cdP) > 0.12) { bad = true; break; } // 被灯罩 / 天花压得“跳”了一下：这条路走不通
    _cdP.copy(d);
    const x = _hR.x + d.x * hh, y = _hR.y + d.y * hh, z = _hR.z + d.z * hh;
    if (y > topAt(tb, x, z) + 0.01 || !inRoom(x, z, 0.05)) bad = true;
    else if (avatar && avatar.root.visible && y < 1.9 && Math.hypot(x - avatar.root.position.x, z - avatar.root.position.z) < 0.45) bad = true;
  }
  _hR.copy(_cdH0);
  return bad;
}
/** 选放杆的路线：直着放不行就试往左 / 右偏 35°–90° 先放低（偏得越少越好），都不行就还是直着放（由 capCanopy 兜底） */
function pickCuePath(o, hS, hF, L, tb, hEnd) {
  o.cdTry = 'straight';
  if (!cuePathBad(hS, hF, L, tb, 0, hEnd)) return 0;
  const fa = Math.atan2(_fin.x, _fin.z), hW = lerp(hS, hF, 0.5), el0 = Math.asin(clamp((CANOPY_Y - 0.2 - _hR.y) / Math.max(0.5, hW), -0.2, 0.95));
  // 先往左 / 右偏着放低；长杆站在台尾、杆头在灯罩那一头上方时偏 90° 也会从灯罩边上扫过：再往后偏一些、放得更低一点
  for (const [dA, de] of [[0.6, 0], [0.9, 0], [1.2, 0], [1.5708, 0], [1.5708, -0.15], [1.9, 0], [1.9, -0.15], [2.3, 0], [2.3, -0.2]]) for (const s of [1, -1]) {
    const az = fa + s * dA, el = el0 + de;
    _cdW.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    if (!cuePathBad(hS, hF, L, tb, s, hEnd)) { o.cdTry = dA + '/' + de + '/' + s; return s; }
  }
  o.cdTry = 'none';
  return 0;
}
const _pmA = new V3(), _pmB = new V3();
const _boneR = { p: new V3(), q: new THREE.Quaternion() }, _boneL = { p: new V3(), q: new THREE.Quaternion() }, _disp = { p: new V3(), q: new THREE.Quaternion() };
/** 站着拿着杆 / 架杆的手（握的那一点）离台框外沿不到 5.5 cm：手要往外挪多少（世界向量；不用挪 = null） */
const _ofG = new V3(), _ofF = new V3(), _ofP = new V3(), _ofQ = new THREE.Quaternion(), _ofS = new V3();
/**
 * 拿着杆 / 架杆走路：那只手不跟着走路动画前后甩（真人扛着长杆走路，那只胳膊基本不摆），
 * 手相对身体的位置慢慢跟着动画的平均位置走（低通），把甩出去的那一截推回来。返回世界坐标里手要挪多少
 */
const _swL = new V3(), _swW = new V3(), _swO = new V3();
function swingHold(o, sd, hd) {
  const dt = o.fenceDt || 1 / 60, carry = sd === 'r' ? o.held.cue !== 'none' : !!o.held.rest;
  const P = o.a.root.position, cy = Math.cos(o.yaw), sy = Math.sin(o.yaw);
  wpos(hd, _swW); const dx = _swW.x - P.x, dz = _swW.z - P.z;
  _swL.set(dx * cy - dz * sy, _swW.y - P.y, dx * sy + dz * cy); // 相对身体（转回朝向 0）
  const F = o.swF || (o.swF = {}); let f = F[sd]; if (!f) f = F[sd] = { p: _swL.clone(), w: 0 };
  const walking = carry && (o.a.current === 'walk' || o.turnStep);
  f.w = lerp(f.w, walking ? 1 : 0, damp(walking ? 5 : 3, dt));
  f.p.lerp(_swL, damp(walking ? 1.0 : 5, dt));
  const lx = (f.p.x - _swL.x) * f.w, ly = (f.p.y - _swL.y) * f.w, lz = (f.p.z - _swL.z) * f.w;
  return _swO.set(lx * cy + lz * sy, ly, -lx * sy + lz * cy);
}
function oppFence(sd, hd) {
  const o = opp; if (!o) return null;
  const sw = swingHold(o, sd, hd);
  if (sd === 'r') {
    o.fenceR = 0; if (o.held.cue === 'none') { if (o.fenceSR) o.fenceSR.set(0, 0, 0); return null; }
    o.cueH.updateWorldMatrix(true, true); o.cueH.children[0].matrixWorld.decompose(_ofG, _ofQ, _ofS);
    _ofP.set(0, 0, 1).applyQuaternion(_ofQ); _ofG.addScaledVector(_ofP, -0.62);
  } else { if (!o.held.rest) { if (o.fenceSL) o.fenceSL.set(0, 0, 0); return null; } wpos(hd, _ofG); }
  _ofG.add(sw); // 不甩以后手在哪：台框按这个位置推
  fenceHand(_ofG, null, 0, _ofF, 0.055);
  _ofP.subVectors(_ofF, _ofG); _ofP.y = 0;
  // 往外挪的量每帧最多变 1.8 m/s·dt（推的方向 / 大小万一突变，手也不会一帧跳过去）
  const sm0 = sd === 'r' ? (o.fenceSR || (o.fenceSR = new V3())) : (o.fenceSL || (o.fenceSL = new V3()));
  _ofS.subVectors(_ofP, sm0); const dl = _ofS.length(), mx = 1.8 * (o.fenceDt || 1 / 60);
  if (dl > mx) sm0.addScaledVector(_ofS, mx / dl); else sm0.copy(_ofP);
  _ofP.copy(sm0);
  if (sd === 'r') o.fenceR = _ofP.length(); else o.fenceL = _ofP.length(); // 测试看
  _ofP.add(sw);
  return _ofP.lengthSq() > 1e-10 ? _ofP : null;
}
const WALK_V = 1.35, WALK_MAX = 1.5; // 老陈走路的速度（m/s）；一帧里走路 + 让人加起来最多多快
function oppUpdate(dt) {
  const o = opp; if (!o) return;
  // 一帧最多按 1/30 s 算（卡一下 / 后台标签页 0.1 s 一帧时老陈只是慢一点，手里的东西、人都不会一帧跳出去十几二十厘米）
  dt = Math.min(dt, 1 / 30);
  const a = o.a, P = a.root.position, idt = 1 / Math.max(dt, 1e-4);
  let speed = 0; const L = o.legs[0];
  let ptYaw = null, ptK = 0;
  _op2.copy(P);
  // 还俯着身：先站直再迈步（不弯着腰走路、脚不打滑）；站直后再等杆 / 架杆竖回到手里（最多 1 s），不拖着放平的杆走
  if (o.rig && o.rig.w > 0.02) { o.wasBent = true; o.settleT = 0; }
  else if (o.wasBent) { o.settleT = (o.settleT || 0) + dt; if ((o.cueDir.y > 0.95 && (!o.held.rest || o.restDir.y < -0.95) && !o.limLag) || o.settleT > 2.0) o.wasBent = false; } // 手里的东西（显示的，两端限速后）也竖回来了再走
  const rising = o.rig && (o.rig.w > 0.02 || o.wasBent) && L && L.type !== 'call';
  if (rising) { o.rig.set(false); }
  else if (L && L.type === 'call') { o.legs.shift(); L.fn(); }
  else if (L && L.type === 'equip') {
    // 站在挂钩前拿 / 放器材（手伸过去、东西跟着手走）
    // 玩家站在器材要扫过的地方：先等一等、请他让一让（自由走动时过一会儿轻轻把人往外推），人让开了再动手
    if (!o.act && playerInZone(o, L)) {
      o.eqWait = (o.eqWait || 0) + dt;
      if (!o.eqAsk && o.eqWait > 0.3) { o.eqAsk = true; toast(`${OPP}：劳驾让一让，我${L.act.startsWith('pick') || L.act === 'fitExt' ? '拿' : '放'}一下${PIECE_NAME[L.piece] || '器材'}～`, 2.2); }
      if (o.eqWait > 1.5 && getMode() === 'walk') nudgeOut(_ezB, L.t, dt);
      if (o.eqWait > 0.3) makeWay(o, L.t, L); // 玩家在旁边看球（站位是自动的）：换一个离挂钩远的地方站
    } else if (!o.act && (o.stillT < 0.3 || o.turnStep || a.current === 'walk' || (o.animT || 0) < 0.35 || Math.abs(angDiff(o.yaw, Math.atan2(L.sv, 0))) > 0.08)) {
      o.faceYaw = Math.atan2(L.sv, 0); // 先站稳、转正（走路动画淡出、转身的小碎步走完）再伸手：蹲下去时脚底不滑
    } else if (!o.act && !startAct(o, L)) o.legs.shift();
    else {
      o.eqWait = 0; o.eqAsk = false;
      o.act.T = actStep(o, dt); // 器材两端太快就把这个动作放慢一点（时间线不变，只是走慢）
      if (o.act.T >= o.act.dur) {
        finishAct(o); o.legs.shift();
        if (o.after) { const f = o.after; o.after = null; f(); }
      }
    }
  }
  else if (L && L.type === 'line') {
    const p = L.pts[0], dx = p[0] - P.x, dz = p[1] - P.z, d = Math.hypot(dx, dz), st = Math.min(d, WALK_V * dt);
    if (d > 1e-3) { P.x += dx / d * st; P.z += dz / d * st; speed = st * idt; }
    if (d - st < 0.01) { L.pts.shift(); if (!L.pts.length) o.legs.shift(); }
    o.tbl = null; o.free = true;
  } else if (L && L.type === 'perim') {
    // 从“自由位置”（站位 / 过道）接上走位矩形：按现在的位置重新算 s、out，不会瞬移
    if (o.tbl !== L.t || o.free) { o.tbl = L.t; const [u, v] = w2l(L.t, P.x, P.z); o.s = perimParam(u, v); o.out = perimOut(u, v, o.s); o.free = false; }
    // 拐角处让开的路线是圆弧，比 s 走得多：按实际路程换算，走路速度不变（不会在台角“滑”过去）
    const oe = o.out + (o.det || 0) + (o.cOut || 0), d = sDiff(o.s, L.s);
    perimPos(o.s - 0.02, oe, _opl); const ax0 = _opl[0], ay0 = _opl[1]; perimPos(o.s + 0.02, oe, _opl);
    const stretch = Math.max(1, Math.hypot(_opl[0] - ax0, _opl[1] - ay0) / 0.04);
    const st = Math.min(Math.abs(d), WALK_V * dt / stretch); o.s += Math.sign(d) * st;
    const dOut = L.out - o.out, so = Math.min(Math.abs(dOut), 0.9 * dt); o.out += Math.sign(dOut) * so;
    speed = Math.hypot(st * stretch, so) * idt;
    // 快走到站位了：边走边把身体转向出杆方向（到了不用再原地转一大圈）
    const nx = o.legs[1];
    if (nx && nx.type === 'pt') {
      perimPos(L.s, L.out, _opl); const e = l2w(L.t, _opl[0], _opl[1], 0, _op);
      const rem = Math.abs(sDiff(o.s, L.s)) + Math.hypot(e.x - nx.x, e.z - nx.z);
      ptYaw = nx.yaw; ptK = clamp(1 - rem / 1.1, 0, 1) * 0.85;
    }
    if (Math.abs(sDiff(o.s, L.s)) < 1e-4 && Math.abs(L.out - o.out) < 1e-4) o.legs.shift();
  } else if (L && L.type === 'pt') {
    const dx = L.x - P.x, dz = L.z - P.z, d = Math.hypot(dx, dz), st = Math.min(d, 1.1 * dt);
    if (d > 1e-3) { P.x += dx / d * st; P.z += dz / d * st; speed = st * idt; }
    o.tbl = L.t; o.free = true;
    ptYaw = L.yaw; ptK = clamp(1 - (d - st) / 0.55, 0.85, 1);
    if (d - st < 0.004) o.legs.shift();
    else {
      // 走不过去（玩家站在旁边、个人空间把他推回来）：离站位不到 15 cm、又 0.8 s 没走近，就在这儿停下（手伸过去够得着）
      if (d < (L.dBest ?? 9) - 0.002) { L.dBest = d; L.stuckT = 0; } else L.stuckT = (L.stuckT || 0) + dt;
      if (L.stuckT > 0.8 && d < 0.15) o.legs.shift();
      else if (L.stuckT > 0.4) makeWay(o, L.t, L); // 离得还远：请玩家让开（看球时换个地方站），让开了就接着走过去
    }
  }
  // 绕台走：避开站在台边看球的玩家（玩家站得靠外就从里侧过，反之从外侧过）
  if (o.tbl && !o.free && !(L && L.type === 'line')) {
    let detT = 0;
    if (L && L.type === 'perim' && avatar && active === o.tbl && getMode() === 'snooker') {
      const [pu, pv] = w2l(o.tbl, player.pos.x, player.pos.z), ps = perimParam(pu, pv), po = perimOut(pu, pv, ps);
      const ahead = sDiff(o.s, ps), toGo = sDiff(o.s, L.s);
      if (Math.abs(ahead) < 0.9 && po < 1.8 && Math.abs(sDiff(ps, L.s)) > 0.6 && (Math.sign(ahead) === Math.sign(toGo) || Math.abs(ahead) < 0.4)) {
        // 手里拿着竖起来的长东西：从玩家外侧绕过去、多让一个杆的距离（里侧够宽才从里侧过）
        const want = carryLong(o) ? (po >= 1.0 ? po - 1.0 : po + 0.95) : po >= 0.25 ? Math.max(-0.2, po - 0.66) : po + 0.66;
        detT = want - o.out;
      }
    }
    o.det = lerp(o.det, detT, damp(4, dt));
    // 手里拿着长东西（架杆 / 长杆 / 加长把）时离台边远一点走，竖着的杆不会擦到台边；也不从玩家和台边之间挤过去
    const carry = carryLong(o);
    o.cOut = lerp(o.cOut || 0, carry ? 0.28 : 0, damp(5, dt));
    perimPos(o.s, (carry ? Math.max(0.02, o.out + o.det) : o.out + o.det) + o.cOut, _opl);
    l2w(o.tbl, _opl[0], _opl[1], 0, _op);
    // 跟上目标点，但每秒最多 2.2 m（让开 / 拿着长东西往外多让的那一截慢慢挪过去，不会一下滑开）
    _op.sub(P).multiplyScalar(damp(14, dt)); const ml = _op.length(), mx = 2.2 * dt;
    if (ml > mx) _op.multiplyScalar(mx / ml);
    P.add(_op);
  }
  const mv = speed > 0.03;
  const dx = P.x - _op2.x, dz = P.z - _op2.z;
  let yawT = o.faceYaw;
  if (mv && dx * dx + dz * dz > 1e-9) yawT = Math.atan2(dx, dz);
  if (ptYaw != null) yawT = angLerp(mv ? yawT : ptYaw, ptYaw, ptK);
  // 站着要转大角度：原地踏步转过去（不是脚底打滑地拧过去）；还俯着身 / 正在俯身就不转（先站直）
  if (rising || (o.rig && o.rig.w > 0.02) || o.act) yawT = o.yaw; // 拿 / 放器材的半路上也不转身
  const dY = angDiff(o.yaw, yawT);
  o.turnStep = !mv && Math.abs(dY) > (o.turnStep ? 0.03 : 0.2);
  // 转身最快 2 rad/s（手里竖着的杆 / 架杆跟着手转，走路 + 转身 + 摆臂合起来手不超过约 3 m/s）
  if (o.turnStep) o.yaw += Math.sign(dY) * Math.min(Math.abs(dY), 2.0 * dt);
  else { const mx = (mv ? 1.5 : 2.0) * dt; o.yaw += clamp(dY * damp(mv ? 8 : 5, dt), -mx, mx); } // 边走边转身：不会一下拧过去（边走边转慢一点：走路 + 转身 + 摆臂合起来手不超过约 3 m/s）
  a.root.rotation.set(0, o.yaw, 0);
  // 沿路走 + 绕开玩家 / 拿着长东西往外让的那一截：合起来每秒最多 1.6 m（绕台角时不会“滑”过去；手里的杆远端也不会被带得太快）
  { const mx = P.x - _op2.x, mz = P.z - _op2.z, ml = Math.hypot(mx, mz), lim = WALK_V * dt; if (ml > lim) { P.x = _op2.x + mx / ml * lim; P.z = _op2.z + mz / ml * lim; } }
  _op3.copy(P);
  // 个人空间：走动时离玩家不到 0.62 m 就往旁边让（两人都在走、绕台避让来不及时也不会穿过去），但不让进球台
  if ((mv || o.turnStep) && avatar && getMode() === 'snooker' && !(L && L.type === 'pt' && Math.hypot(L.x - P.x, L.z - P.z) < 0.12)) { // 快到站位的最后十几厘米不让（不然和“走过去”互相顶住，停在半路）
    // 拿着长杆 / 架杆：杆在身侧，绕台走时多让一点；最后直着走到站位 / 挂钩前那一段只让开身体（0.5 m）：
    // 玩家站在旁边不动时不会被个人空间顶在几十厘米外、一直走不到（再近就请玩家让开，见 makeWay）
    const pp = avatar.root.position, ax = P.x - pp.x, az = P.z - pp.z, d = Math.hypot(ax, az), rr = L && L.type === 'pt' ? 0.5 : carryLong(o) ? 0.85 : 0.62;
    if (d < rr && d > 1e-4) {
      const k = Math.min(rr - d, 2.0 * dt); P.x += ax / d * k; P.z += az / d * k; // 慢慢让开（不会一帧跳开半米）
      for (const tb of TABLES) {
        const [u, v] = w2l(tb, P.x, P.z), mu = AO + 0.24 - Math.abs(u), mv2 = BO + 0.24 - Math.abs(v);
        if (mu > 0 && mv2 > 0) { if (mu < mv2) l2w(tb, Math.sign(u) * (AO + 0.24), v, 0, _op); else l2w(tb, u, Math.sign(v) * (BO + 0.24), 0, _op); P.x = _op.x; P.z = _op.z; }
      }
    }
  }
  // 个人空间推开 + 推回台边外：合起来每秒最多挪 2.5 m（不会一帧滑开一大截）
  { const mx = P.x - _op3.x, mz = P.z - _op3.z, ml = Math.hypot(mx, mz), lim = 2.5 * dt; if (ml > lim) { P.x = _op3.x + mx / ml * lim; P.z = _op3.z + mz / ml * lim; } }
  // 这一帧总共（走路 + 让人 + 推回台边外）最多挪 WALK_MAX·dt：人走得再急也是正常步速，手里竖着的杆远端也不会被带得太快
  { const mx = P.x - _op2.x, mz = P.z - _op2.z, ml = Math.hypot(mx, mz), lim = WALK_MAX * dt; if (ml > lim) { P.x = _op2.x + mx / ml * lim; P.z = _op2.z + mz / ml * lim; } }
  // 动作：走路 / 站着 / 俯身架杆
  o.stillT = mv || o.turnStep ? 0 : o.stillT + dt;
  // 停稳（走路动画淡出）之后才俯身：不然一只脚还抬着就弯腰，脚会落下来滑一下
  const bend = !mv && !o.turnStep && !o.legs.length && !o.act && (o.cueing || o.home) && o.stillT > 0.35 && a.current !== 'walk' && gearOK(o, o.cueing ? o.need : null);
  // 走 ↔ 站的动画切换：three.js 的交叉淡化中途反向会把淡出那一个的权重一下拉回 1（整个人连同手里的杆“跳”一下），
  // 所以两次切换至少隔 0.4 s（比淡化的 0.3 s 长）；只挪一两帧的小碎步（几毫米）也不算开始走
  {
    o.animT = (o.animT || 0) + dt;
    const want = mv || o.turnStep; o.walkWant = want ? (o.walkWant || 0) + dt : 0;
    const isWalk = a.current === 'walk';
    if (!isWalk && want && o.animT > 0.4 && (o.walkWant > 0.05 || o.turnStep)) { a.play('walk'); o.animT = 0; }
    else if (isWalk && !want && o.animT > 0.4) { a.play('idle'); o.animT = 0; }
  }
  const aspeed = mv ? clamp(speed, 1.0, 1.6) : o.turnStep ? 0.75 : 0;
  // 在家：对着 2 号台的球堆慢慢试杆（空杆，不出杆）
  if (o.home && !mv) {
    o.homeT += dt; const cyc = o.homeT % 4.2;
    o.gap = cyc < 2.6 ? 0.03 + 0.05 * (1 - Math.cos(cyc / 1.3 * Math.PI * 2)) / 2 : 0.03;
  }
  if (o.rig) {
    let ctx = null;
    // 还俯着身 / 正在站起来时，杆线还是刚才那一杆的（下一杆的白球位置 / 球台已经定了也先不换，免得杆一下跳过去）
    if (!o.ctxB) o.ctxB = o.base.slice();
    if (o.rig.w <= 0.02 || o.cueing || o.home) { o.ctxB[0] = o.base[0]; o.ctxB[1] = o.base[1]; o.ctxB[2] = o.base[2]; o.ctxT = o.stTbl || o.tbl; }
    const tb = o.ctxT || o.stTbl || o.tbl;
    const cueKind = o.held.cue === 'none' ? 'cue' : o.held.cue;
    if (tb && (o.rig.on || o.rig.w > 0 || bend || (o.pcC || 0) > 0)) { // 人站直了、长杆还在收回来的路上：杆线也还要
      o.st.wantTy = o.home ? 0 : o.tipY || 0;
      ctx = solveStance(tb, o.ctxB[0], o.ctxB[1], o.ctxB[2], o.rig.off, o.st);
      applyGear(ctx, cueKind, o.held.rest);
      cueAxisPoint(ctx, ctx.gripS + Math.max(o.gap, -0.12), _gw); _gw.y += 0.065;
      ctx.gripW = _gw;
    }
    // 俯身 / 站起的半路上，杆和架杆都绕“台框外面”的一点转（握的那一点在台边上方时绕手转，手后面那截会往下扫进台边 / 台框）：
    // 手先握在最终那条线上、台框外 5 cm 的地方，放平以后手再顺着杆身滑到最终的握点（只是手在杆上滑，杆不动）；站起来前先滑回去
    o.pvC = o.pvR = 0;
    // 手顺着杆 / 架杆滑到最终握点的进度（eC / eR）在用之前按这一帧的 dt 往前走（条件是上一帧定的）：
    // 不是用完了才走——那样帧长忽长忽短时，上一帧（长帧）走的那一截会算到这一帧（短帧）里，手一帧挪好几厘米
    // 滑的速度：手最快约 1.8 m/s（smoothstep 的最大斜率 1.5 × 每秒进度 × 要滑的距离），离得近的最快 0.33 s 滑完
    const eAdv = (e, up, d) => clamp((e || 0) + (up ? 1 : -1) * dt * Math.min(3, 1.2 / Math.max(0.05, d)), 0, 1);
    if (ctx) {
      const ce = Math.cos(ctx.elev), se = Math.sin(ctx.elev);
      _pvD.set(-ctx.fwd.x * ce, se, -ctx.fwd.z * ce); // 杆头 → 杆尾
      cueAxisPoint(ctx, ctx.gripS, _pvA);
      o.pvC = Math.min(sOutside(tb, _pvA, _pvD, 0.05), Math.max(0, ctx.Lc - (ctx.gripS - R) - 0.06));
      if (o.eCup != null) o.eC = eAdv(o.eC, o.eCup, o.pvC);
      _gw.addScaledVector(_pvD, o.pvC * (1 - sm(o.eC || 0)));
      if (ctx.rest && o.held.rest) {
        _pvB.copy(ctx.restH); _pvB.y += REST_AX; _pvE.subVectors(ctx.restB, _pvB); const hu = _pvE.length(); _pvE.normalize();
        o.pvR = Math.min(sOutside(tb, ctx.restB, _pvE, 0.05), Math.max(0, ctx.Lr - hu - 0.06));
        if (o.eRup != null) o.eR = eAdv(o.eR, o.eRup, o.pvR);
        ctx.bridgeW.addScaledVector(_pvE, o.pvR * (1 - sm(o.eR || 0)));
      } else if (o.eRup != null) o.eR = eAdv(o.eR, o.eRup, 0);
    } else {
      if (o.eCup != null) o.eC = eAdv(o.eC, o.eCup, 0);
      if (o.eRup != null) o.eR = eAdv(o.eR, o.eRup, 0);
    }
    // 拿 / 放器材：这一帧手要伸到哪里（按计划的器材位置，在骨骼更新之前算）
    const A = o.act, R0 = o.reach;
    _fw.set(Math.sin(o.yaw), 0, Math.cos(o.yaw)); _lf.set(Math.cos(o.yaw), 0, -Math.sin(o.yaw));
    if (A) {
      if (A.act === 'fitExt' && A.T >= 1.25) o.extOn = true;    // 拧上了
      if (A.act === 'unfitExt' && A.T >= 0.4) o.extOn = false;  // 卸下来了
      const wR = actReachW(A); actPlan(o, A.T, _plan);
      const side = A.side, tgt = side === 'l' ? R0.lp : R0.rp;
      wristAt(o, A.piece, _plan, tgt);
      // 手从动作开始时自己的位置（相对身体，记一次）沿直线伸过去 / 收回来，IK 权重很快就到 1：
      // 不是把整条手臂从动画姿势球面插值到 IK 姿势（那样手绕一个大弧，最快 3.5 m/s）；弯腰 / 屈膝也按这一帧手真正要到的地方算
      const bnA = a.bones || {};
      if (!o.reachS) { o.reachS = new V3(); const hb = bnA['hand_' + side]; if (hb) { hb.getWorldPosition(_rsW); _rsW.sub(P); o.reachS.set(_rsW.dot(_lf), _rsW.y, _rsW.dot(_fw)); } else o.reachS.set(side === 'l' ? 0.21 : -0.21, 0.85, 0.1); }
      _rsW.set(P.x, o.reachS.y, P.z).addScaledVector(_lf, o.reachS.x).addScaledVector(_fw, o.reachS.z);
      _rsF.copy(tgt); tgt.lerpVectors(_rsW, tgt, sm(wR)); // _rsF = 最终要到的地方（弯腰 / 屈膝按它算、按伸手进度提前到位）
      const wW = sm(wR / 0.25);
      if (side === 'l') { R0.lw = wW; R0.rw = 0; } else { R0.rw = wW; R0.lw = 0; }
      // 拧 / 卸加长把：右手把杆提到腰前，左手在杆尾那里操作（不用蹲到地上）
      const wr = raiseW(A);
      R0.rgrip = wr > 0;
      // 杆提在肚子前（离台框 10 cm 以上）。手沿直线从站着握杆的地方（动作开始时记下，相对身体）移过去：
      // 不是把整条手臂的关节从动画姿势球面插值到 IK 姿势（那样手会绕一个大弧，最快 3.8 m/s）
      const bn0 = a.bones || {};
      if (!o.raiseS) { o.raiseS = new V3(); if (bn0.hand_r) { bn0.hand_r.getWorldPosition(_rsW); _rsW.sub(P); o.raiseS.set(_rsW.dot(_lf), _rsW.y, _rsW.dot(_fw)); } else o.raiseS.set(-0.21, 0.85, 0.1); }
      if (wr > 0) {
        R0.rw = sm(wr / 0.2);
        const e = sm((wr - 0.12) / 0.88), S0 = o.raiseS;
        R0.rp.set(P.x, lerp(S0.y, 1.08, e), P.z).addScaledVector(_fw, lerp(S0.z, 0.22, e)).addScaledVector(_lf, lerp(S0.x, -0.12, e));
      }
      // 弯腰：弯到这一帧手要去的地方够得着为止（按标定表查），平滑一下
      // 弯腰 + 屈膝：弯到这一帧手要去的地方够得着为止（按标定表查；低处的挂钩主要靠蹲，不是把腰弯到底），平滑一下
      const sf = wR > 0.01 && o.rig.stoopFor ? o.rig.stoopFor(side, _rsF, _sfo) : null;
      o.stoop = lerp(o.stoop || 0, sf ? sf.b : 0, damp(6, dt)); o.squat = lerp(o.squat || 0, sf ? sf.d : 0, damp(6, dt)); A.beta = o.stoop; A.squat = o.squat;
      R0.beta = o.stoop * sm(wR * 1.4); R0.squat = o.squat * sm(wR * 1.4);
    } else { R0.lw = R0.rw = 0; R0.beta = 0; R0.squat = 0; R0.rgrip = false; o.stoop = 0; o.squat = 0; }
    // 站着拿东西：手伸进台框就把手往外挪、走路时手不甩（见 rig 的 applyFence）。拿 / 放器材时也一直算（不清零）：
    // 伸手的那只手按伸手权重淡出，另一只手照旧——动作开始 / 结束那一帧手不会因为推 / 不甩的量一下没了而跳几厘米
    o.fenceDt = dt;
    R0.fence = oppFence;
    o.rig.set(bend);
    o.rig.update(dt, { speed: aspeed }, ctx, R0);
    const w = o.rig.w, k = ease5(w), bn = a.bones || {};
    // ---- 右手：自己的杆（可能拧着加长把）或长杆 ----
    // 站着：杆竖在右手里，杆尾离地 BUTT_Y（拧加长把时杆往上滑 lift）；俯身：顺着杆线、握杆点在 gripS；中间按俯身权重转过去，握的位置顺着杆滑
    o.cueH.updateWorldMatrix(true, true);
    o.cueH.children[0].matrixWorld.decompose(_cp2, _cq2, _cs2);
    _dS.set(0, 0, 1).applyQuaternion(_cq2);
    _hR.copy(_cp2).addScaledVector(_dS, -0.62); // 右手（杆轴穿过手心）
    _hRb.copy(_hR);                              // 骨骼上的手（两端限速时器材跟着它走）
    _hR.copy(fenceHand(_hR, tb || o.tbl, k, _hF));
    if (k > 0 && ctx && o.pvC > 0) _hR.addScaledVector(_pvD, k * o.pvC * sm(o.eC || 0)); // 杆绕台框外那一点转（手滑到握点的那一截加回来）
    const rp = o.held.cue === 'long' || (A && A.act === 'pickLong') ? 'longB' : 'cue', Lp = PIECE_LEN[rp];
    // 竖着拿：基本垂直、略往后靠，跟着手的朝向只晃一点（杆的下半截不会往前戳到台边）
    _dU.copy(_dS).sub(_Y).multiplyScalar(0.15).add(_Y).addScaledVector(_fw, -0.08).normalize(); limitTilt(_dU, Lp > 2 ? 0.1 : 0.16);
    // 杆尾高度：平时离地 4 cm（拧着加长把 = 加长把的尾端离地 4 cm）；拧 / 卸加长把时杆在手里滑上去，杆尾在手下 10 cm
    const ext0 = o.extOn ? EXT_LEN : 0, yB = lerp(BUTT_Y + ext0, _hR.y - 0.1, raiseW(A));
    o.lift = yB - BUTT_Y;
    fenceButt(_dU, _hR, Math.max(0.05, (_hR.y - yB) / _dU.y) + ext0, tb || o.tbl);
    const hS = Lp - Math.max(0.05, (_hR.y - yB) / _dU.y); // 手 → 杆头的距离（站着）
    _dS.copy(_dU); let h = hS, kc = k, pcLag = 0;
    const Lcue = Lp + (rp === 'cue' && o.extOn ? EXT_LEN : 0);
    if ((k > 0 || (o.pcC || 0) > 0) && ctx) {
      cueLineMatrix(ctx, o.gap, ctx.ty ?? (o.tipY || 0), _cm); _cm.decompose(_cp, _cq, _cs);
      _fin.set(0, 0, 1).applyQuaternion(_cq);
      // 放平的进度 pc 跟着俯身权重 k 走，但沿着“已经避开天花 / 灯罩”的那条路，每帧最多转 maxA（杆头最快约 3.5 m/s）：
      // 长杆不会跟不上身体、从别的路线（灯罩里）抄近路过去，也不会被压一下“甩”过去
      const hF = ctx.gripS - R + o.pvC, maxA = Math.min(4.5, TURN_V / Math.max(0.3, lerp(hS, hF, k), Lcue - lerp(hS, hF, k))) * dt;
      if (o.cdSide == null) o.cdSide = pickCuePath(o, hS, hF, Lcue, tb, ctx.gripW); // 这一次俯身走哪条路（定了就不变，站起来按原路收回）
      let pc = o.pcC == null ? k : o.pcC;
      if (Math.abs(k - pc) > 1e-4) {
        cueTarget(pc, hS, hF, Lcue, tb, _t0);
        if (_t0.angleTo(cueTarget(k, hS, hF, Lcue, tb, _t1)) <= maxA) pc = k;
        else { let lo = pc, hi = k; for (let i = 0; i < 7; i++) { const mid = (lo + hi) / 2; if (_t0.angleTo(cueTarget(mid, hS, hF, Lcue, tb, _t1)) <= maxA) lo = mid; else hi = mid; } pc = lo; }
        // 杆在手里滑（手 → 杆头从 hS 变到 hF）也别太快
        if (o.pcC != null) { const mx = TURN_V * dt / Math.max(0.05, Math.abs(hF - hS)); pc = clamp(pc, o.pcC - mx, o.pcC + mx); }
      }
      if (k <= 0 && pc < 2e-3) pc = 0; // 站直了：进度归零（不然停在 1e-4 级的小数上，下次俯身不会重新选放杆的路线、一直沿用第一次的）
      o.pcC = pc; kc = Math.min(k, pc); pcLag = Math.abs(k - pc) > 1e-3 ? 0.05 : 0;
      cueTarget(pc, hS, hF, Lcue, tb, _dS); h = lerp(hS, hF, pc);
    } else { o.pcC = null; o.cdSide = null; capCanopy(_dS, _hR, fitUnderTop(_dS, _hR, h, Lcue, tb), tb, _fw); }
    // 杆转得再快杆头也不超过约 3.5 m/s（长杆不会一下扫过去）；杆是车削体（绕杆轴对称），只管杆轴方向，沿大圆转过去
    if (!o.cueInit) { o.cueDir.copy(_dS); o.cueInit = true; }
    _cuePrev.copy(o.cueDir);
    const lag = Math.max(pcLag, turnToward(o.cueDir, _dS, Math.min(4.5, TURN_V / Math.max(0.3, h, Lcue - h)) * dt));
    h = fitUnderTop(o.cueDir, _hR, h, Lcue, tb);
    // 杆头靠近灯罩时压低：杆快竖直时“压到刚好在灯罩线下”会一下转很大的角度（越压杆头越往灯罩那边伸），所以每帧最多再多转一个限速角，
    // 那几帧里杆头只是在灯罩外的余量区里（离真灯罩还有好几厘米），不会穿进灯罩
    { _ccP.copy(o.cueDir); capCanopy(o.cueDir, _hR, h, tb, _dS); const a = o.cueDir.angleTo(_ccP), mx = Math.min(4.5, TURN_V / Math.max(0.3, h, Lcue - h)) * dt; if (a > mx) { _ccT.copy(o.cueDir); slerpDir(_ccP, _ccT, mx / a, o.cueDir); } }
    // 放平 / 竖起的半路上不穿台边、台面、地板、别的台、玩家（快俯到底时并到精确杆线上，那条线本身是好的）
    clrSetup(k > 0 && ctx ? tb : null, k);
    _hS.copy(_hR); _hS.y -= 0.065 * k; // 俯身时手在杆上方一点：杆轴过手下面这一点
    let mC = CLR.mask, rC = 0.008, rF = -1;
    CLR.taper = true; // 下面查杆的地方都按真实的杆身粗细（到 limitEnds 为止）
    if (k > 0 && ctx) { _cD.set(0, 0, 1).applyQuaternion(_cq); _cA.copy(_cp).addScaledVector(_cD, -Lcue); rF = finalR(_cA, _cD, Lcue); if (rF < 0) { mC &= ~CL_OWN; } else rC = rF; }
    if (kc < 0.97) {
      h = clearPiece(_hS, o.cueDir, h, Lcue, rC, mC, o.hC != null ? _cuePrev : null, o.hC);
    }
    o.hC = h;
    const bR = _boneR; bR.p.copy(_hS).addScaledVector(o.cueDir, h);
    bR.q.setFromUnitVectors(_Z, o.cueDir);
    if (k > 0 && ctx) {
      // 快俯到底：并到精确的杆线上（杆头正对白球，出杆时杆头刚好碰到白球）；并的半路上碰到台边就少并一点
      let wx = Math.pow(kc, 6) * clamp(1 - lag / 0.15, 0, 1);
      _mp.copy(bR.p); _mq.copy(bR.q);
      for (let it = 0; it < 4; it++) {
        // 方向往精确杆线转；位置让杆轴还穿过手（手离杆头的距离也慢慢变到最终那样），最后才整个并到精确的杆线上——
        // 不然并的半路上杆被拉离手好几厘米（手还在俯身的半路上，不在最终杆线上）
        bR.q.copy(_mq).slerp(_cq, wx); _cD.set(0, 0, 1).applyQuaternion(bR.q); _bxD.set(0, 0, 1).applyQuaternion(_cq);
        _bxT.copy(_hS).addScaledVector(_cD, lerp(h, _bxP.subVectors(_cp, _hS).dot(_bxD), wx));
        // 位置尽量晚一点并（手还没俯到底时杆轴一直穿过手：手离杆不超过几厘米）；晚并的那条线压到台边 / 库边上就早一点并（精确杆线本身不碰）
        for (const ex of [10, 6, 3]) {
          bR.p.copy(_bxT).lerp(_cp, Math.pow(wx, ex));
          if (ex === 3 || rF < 0 || wx < 1e-3) break;
          _cD.set(0, 0, 1).applyQuaternion(bR.q); _cA.copy(bR.p).addScaledVector(_cD, -Lcue);
          if (!segSolid(_cA, _cD, Lcue, rF, CL_OWN)) break;
        }
        if (kc >= 0.97 || wx < 1e-3) break;
        _cD.set(0, 0, 1).applyQuaternion(bR.q); _cA.copy(bR.p).addScaledVector(_cD, -Lcue);
        if (!segSolid(_cA, _cD, Lcue, rC, mC)) break;
        wx = it < 2 ? wx * 0.5 : 0;
      }
      // 杆头那一截不压进台呢 / 库边 / 台边（站起来时杆还顺着送杆后那条低线、俯身半路上并线时）：按真实杆身半径量，压进去了就绕手把杆头抬起来
      o.liftC = liftOverTable(bR, _hS, Lcue, tb);
      if (o.dbg) o.dbg.c = [CLR.cand, CLR.why0, +k.toFixed(3), +lag.toFixed(3), +wx.toFixed(3), +h.toFixed(3)];
    }
    CLR.taper = false;
    // 俯身 / 站起的半路上：手心离杆轴不比站着时（5.5 cm）远——远了就把杆往手心那边平移一点（朝向不变）；快俯到底时不管（要并到精确杆线上）
    { const fP = 1 - sm((k - 0.6) / 0.3);
      if (k > 0.001 && fP > 0 && !A && bn.hand_r && bn.middle_01_r) {
        bn.hand_r.getWorldPosition(_pmA); bn.middle_01_r.getWorldPosition(_pmB); _pmA.add(_pmB).multiplyScalar(0.5);
        _gz.set(0, 0, 1).applyQuaternion(bR.q); _pmB.subVectors(_pmA, bR.p); _pmB.addScaledVector(_gz, clamp(-_pmB.dot(_gz), 0, Lcue));
        const g = _pmB.length(), G = 0.055;
        if (g > G) {
          const rr = k < 0.97 ? rC : 0.004, mm = k < 0.97 ? mC : mC & ~CL_OWN; CLR.taper = true;
          const c0 = segSolid(_cA.copy(bR.p).addScaledVector(_gz, -Lcue), _gz, Lcue, rr, mm);
          _pmA.copy(bR.p); let f = (1 - G / g) * fP;
          const hitAt = (x) => { bR.p.copy(_pmA).addScaledVector(_pmB, x); return segSolid(_cA.copy(bR.p).addScaledVector(_gz, -Lcue), _gz, Lcue, rr, mm); };
          if (!c0 && hitAt(f)) { let lo = 0, hi = f; for (let i = 0; i < 6; i++) { const m2 = (lo + hi) / 2; if (hitAt(m2)) hi = m2; else lo = m2; } f = lo; } // 挪过去会碰到东西（灯罩、台边…）：只挪到碰之前
          bR.p.copy(_pmA).addScaledVector(_pmB, f);
          CLR.taper = false;
        }
      } }
    o.eCup = o.rig.on && kc > 0.97 && lag < 0.02; // 下一帧开头按这个让手往握点滑 / 滑回去
    o.cueOK = lag < 0.01 && (o.pvC <= 0 || o.eC >= 1);
    // ---- 左手：架杆（竖着拿，架头朝上、杆尾离地几厘米；俯身时放到台上：架头在白球后、左手按着杆尾那头） ----
    if (bn.hand_l) { bn.hand_l.updateWorldMatrix(true, false); _hL.setFromMatrixPosition(bn.hand_l.matrixWorld); } else _hL.copy(P).setY(0.8);
    _hLb.copy(_hL);
    _hL.copy(fenceHand(_hL, tb || o.tbl, k, _hF));
    let restLag = 0;
    const rk = o.held.rest || (A && A.act === 'pickRest' ? A.piece : null), bL = _boneL;
    if (rk) {
      const Lr = REST_LEN[rk];
      _up.copy(_fw).multiplyScalar(-0.08).add(_Y).normalize();           // 竖着：几乎垂直，略往后靠
      fenceButt(_up, _hL, Math.max(0.05, (_hL.y - BUTT_Y) / _up.y), tb || o.tbl);
      _rdir.copy(_up).negate();                                          // 架头 → 杆尾
      let hold = Lr - Math.max(0.05, (_hL.y - BUTT_Y) / _up.y); _rh.copy(_hL);
      const use = k > 0 && ctx && ctx.rest;
      if (use) {
        _ruH.copy(ctx.restH); _ruH.y += REST_AX; _ruD.subVectors(ctx.restB, _ruH); const hu = _ruD.length(); _ruD.normalize();
        _rdir.lerp(_ruD, k).normalize();
        _rh.addScaledVector(_rh2.subVectors(ctx.restB, ctx.bridgeW).addScaledVector(_pvE, o.pvR), k); // 绕台框外那一点转
        hold = lerp(hold, hu + o.pvR, k);
      }
      if (!o.restInit) { o.restDir.copy(_rdir); o.restInit = true; }
      _restPrev.copy(o.restDir).negate(); const holdP = o.holdC;
      _gb2.copy(_rdir).negate(); capCanopy(_gb2, _rh, fitUnderTop(_gb2, _rh, hold, Lr, tb), tb, _fw); _rdir.copy(_gb2).negate(); // 目标方向先避开灯罩 / 天花
      restLag = turnToward(o.restDir, _rdir, Math.min(4.5, TURN_V / Math.max(0.3, hold, Lr - hold)) * dt);
      _hub.copy(o.restDir).negate(); hold = fitUnderTop(_hub, _rh, hold, Lr, tb);
      _gb2.copy(_rdir).negate(); capCanopy(_hub, _rh, hold, tb, _gb2);
      let mR = CLR.mask, rR = 0.008;
      if (k < 0.97) {
        rR = REST_CLR;
        if (use) { rR = finalR(_ruH, _ruD, Lr, REST_CLR); if (rR < 0) { mR &= ~CL_OWN; rR = REST_CLR; } }
        hold = clearPiece(_rh, _hub, hold, Lr, rR, mR, holdP != null ? _restPrev : null, holdP);
      }
      o.holdC = hold; o.rRC = rR;
      o.restDir.copy(_hub).negate();
      _hub.copy(_rh).addScaledVector(o.restDir, -hold);
      if (use) {
        // 左手绕台框外那一点转（pvR > 0）：手顺着架杆滑到最终握点的那一段里才慢慢并到最终那条线上——手够不着转点（架杆几乎贴着台边走、
        // 转点离得远）时架杆一直跟着手，不会先并过去、把手甩在十几厘米外
        let wx = Math.pow(k, 6) * clamp(1 - restLag / 0.15, 0, 1) * (o.pvR > 0.05 ? sm(o.eR || 0) : 1);
        _mp.copy(_hub);
        for (let it = 0; it < 4; it++) {
          _hub.copy(_mp).lerp(_ruH, wx); _rdir.copy(o.restDir).lerp(_ruD, wx).normalize();
          if (k >= 0.97 || wx < 1e-3 || !segSolid(_hub, _rdir, Lr, rR, mR)) break;
          wx = it < 2 ? wx * 0.5 : 0;
        }
        if (o.dbg) o.dbg.r = [CLR.cand, +restLag.toFixed(3), +wx.toFixed(3), +hold.toFixed(3)];
      } else _rdir.copy(o.restDir);
      bL.p.copy(_hub); _gz.copy(_rdir).negate();
      _ga.copy(_Y).multiplyScalar(1 - Math.abs(_gz.y)).addScaledVector(_fw, -Math.max(0, _gz.y)); // 放平时架头朝上，竖起来时朝身后
      basisQ(_gz, _ga, bL.q);
      // 俯身 / 站起的半路上（手臂在动画和 IK 之间插值，手的朝向也在转）：手心离架杆杆轴不比站着（5.5 cm）/ 俯到底（3 cm）时远——
      // 远了就把整支架杆往手心那边平移一点（朝向不变；下面两端限速照样管着）
      // 快俯到底（k > 0.6）起慢慢不管了：那时架杆在往最终位置（台上）并，不能被拉离那条线
      const fP = 1 - sm((k - 0.6) / 0.3);
      if (k > 0.001 && fP > 0 && !A && bn.hand_l && bn.middle_01_l) {
        bn.hand_l.getWorldPosition(_pmA); bn.middle_01_l.getWorldPosition(_pmB); _pmA.add(_pmB).multiplyScalar(0.5);
        _pmB.subVectors(_pmA, bL.p); _pmB.addScaledVector(_gz, clamp(-_pmB.dot(_gz), 0, Lr)); // 手心 − 杆轴上离它最近的点
        const g = _pmB.length(), G = lerp(0.055, 0.03, k);
        if (g > G) {
          const rr = k < 0.97 ? Math.max(0.004, o.rRC ?? REST_CLR) : 0.004, mm = k < 0.97 ? CLR.mask : CLR.mask & ~CL_OWN;
          const c0 = segSolid(_rh2.copy(bL.p).addScaledVector(_gz, -Lr), _gz, Lr, rr, mm);
          _pmA.copy(bL.p); let f = (1 - G / g) * fP;
          const hitAt = (x) => { bL.p.copy(_pmA).addScaledVector(_pmB, x); return segSolid(_rh2.copy(bL.p).addScaledVector(_gz, -Lr), _gz, Lr, rr, mm); };
          if (!c0 && hitAt(f)) { let lo = 0, hi = f; for (let i = 0; i < 6; i++) { const m2 = (lo + hi) / 2; if (hitAt(m2)) hi = m2; else lo = m2; } f = lo; } // 挪过去会碰到东西：只挪到碰之前
          bL.p.copy(_pmA).addScaledVector(_pmB, f);
        }
      }
    } else { o.restInit = false; o.holdC = null; }
    if (rk) o.eRup = o.rig.on && k > 0.97 && restLag < 0.02; else { o.eR = 0; o.eRup = null; }
    o.cueOK = o.cueOK && restLag < 0.01 && (o.pvR <= 0 || o.eR >= 1);
    // ---- 两端限速：手里的杆 / 架杆两端每帧最多挪 END_V·dt（俯身 / 站起、转身、走路时远端不会“甩”）。
    // 跟着手走（手的位置照骨骼），只是朝向、在手里的位置慢一点转过去；慢下来的那一下碰到东西就少慢一点 ----
    const limC = o.limC || (o.limC = limState()), limR = o.limR || (o.limR = limState());
    // 俯身 / 站起的半路上：这一帧想要的姿态两端（和两只手）跑得太快，就把俯身 / 站起放慢（下一帧起生效，平滑地变）
    {
      let need = 0;
      const idt2 = 1 / Math.max(dt, 1e-4);
      if (limC.ok) { _gz.set(0, 0, 1).applyQuaternion(bR.q); need = Math.max(need, bR.p.distanceTo(limC.F) * idt2, _ga.copy(bR.p).addScaledVector(_gz, -Lcue).distanceTo(limC.B) * idt2); }
      if (rk && limR.ok) { _gz.set(0, 0, 1).applyQuaternion(bL.q); need = Math.max(need, bL.p.distanceTo(limR.F) * idt2, _ga.copy(bL.p).addScaledVector(_gz, -REST_LEN[rk]).distanceTo(limR.B) * idt2); }
      o.needV = need; need /= END_V * 0.85;
      if (o.hbP) need = Math.max(need, _hRb.distanceTo(o.hbP[0]) * idt2 / HAND_V, _hLb.distanceTo(o.hbP[1]) * idt2 / HAND_V);
      else o.hbP = [new V3(), new V3()];
      o.hbP[0].copy(_hRb); o.hbP[1].copy(_hLb);
      // 杆放平的进度（pcC，杆头限速）落后于身体俯下去的进度：身体等一等杆（不然人已经俯到底、手还没碰到杆，差好几厘米）
      if (o.pcC != null && ctx) { const lagK = Math.abs(k - o.pcC); if (lagK > 0.01) need = Math.max(need, 1 + lagK * 30); }
      // 长杆的杆头比灯罩那一带允许的高度还高（杆转得慢、压低也是一帧帧压的，跟不上身体往前俯）：身体先慢下来，等杆头压低了再往灯罩那边去
      if (ctx && tb && Lcue > 2.5) { const over = bR.p.y - topAt(tb, bR.p.x, bR.p.z); if (over > 0.02) need = Math.max(need, 1 + over * 25); }
      // 显示出来的（两端限速后、落后一点的）长杆杆头离灯罩那一带的限高不到 6 cm：身体也先慢下来——不然手一抬，落后的杆被手带着往上顶进灯罩
      if (tb && Lcue > 2.5 && limC.ok && (o.rig.w > 0.001 || o.wasBent)) {
        const lim2 = topAt(tb, limC.F.x, limC.F.z), over2 = limC.F.y - (lim2 - 0.06), up = o.lfOver != null && limC.F.y - lim2 > o.lfOver + 1e-4; // 正在往灯罩那边顶
        if (over2 > 0 && up) need = Math.max(need, 1 + over2 * 40);
        o.lfOver = limC.F.y - lim2;
      } else o.lfOver = null;
      // 上一帧显示出来的杆 / 架杆（两端限速后）离手心远了（> 6 cm：器材跟不上身体）：身体也慢下来等一等
      { const gx = Math.max(limC.ok ? limC.gapLag || 0 : 0, rk && limR.ok ? limR.gapLag || 0 : 0); if (gx > 0.005) need = Math.max(need, 1 + (gx - 0.005) * 40); }
      const trans = w > 0.001 && w < 0.999;
      const rt = trans && need > 1 ? Math.max(0.06, o.rig.rate / need) : 1;
      o.rig.rate = rt < o.rig.rate ? rt : Math.min(1, o.rig.rate + dt * 1.2);
    }
    const palmR = bn.hand_r && bn.middle_01_r ? bn.hand_r.getWorldPosition(_pmA).add(bn.middle_01_r.getWorldPosition(_pmB)).multiplyScalar(0.5) : null;
    CLR.taper = true; const aC = limitEnds(limC, bR, Lcue, _hRb, dt, k < 0.97 ? mC : mC & ~CL_OWN, k < 0.97 ? rC : 0.004, tb, A ? null : palmR); CLR.taper = false;
    o.limLag = aC < 0.999; o.limA = o.limA || [1, 1]; o.limA[0] = aC; o.limA[1] = 1;
    if (rk) {
      const palmL = bn.hand_l && bn.middle_01_l && !A ? bn.hand_l.getWorldPosition(_pmA).add(bn.middle_01_l.getWorldPosition(_pmB)).multiplyScalar(0.5) : null;
      const aR = limitEnds(limR, bL, REST_LEN[rk], _hLb, dt, k < 0.97 ? CLR.mask : CLR.mask & ~CL_OWN, k < 0.97 ? Math.max(0.004, o.rRC ?? REST_CLR) : 0.004, tb, palmL);
      o.limLag = o.limLag || aR < 0.999; o.limA[1] = aR;
    } else limR.ok = false;
    if (o.limLag) o.cueOK = false;
    // ---- 摆出来：手里的 / 动作中的 / 挂钩上的 ----
    const b = o.borrow;
    const actP = A ? A.piece : null;
    if (A) {
      // 动作中的那件：在挂钩、标准位置、手里之间插值（刚拿到 / 刚要放时和骨骼上的位置平滑接上）
      const isExt = A.act === 'fitExt' || A.act === 'unfitExt';
      actPlan(o, A.T, _disp);
      if (isExt) {
        if (A.act === 'fitExt' ? A.T >= 0.95 : A.T < 0.7) { // 和杆尾对齐的这两段：跟着这一帧的杆走（不落后一帧）
          const gap = A.act === 'fitExt' ? 0.06 * (1 - seg(A.T, 0.95, 1.25)) : 0.06 * seg(A.T, 0.4, 0.7);
          extFit(bR, gap, _disp);
        }
      } else {
        const pick = A.act.startsWith('pick'), bone = A.side === 'l' ? bL : bR, t2 = pick ? A.T : A.dur - A.T;
        const K = A.pk || PK; if (t2 > K.anchor) { anchorPose(o, A.piece, A.side, _an); lerpPose(A.piece, _an, bone, seg(t2, K.anchor, A.dur), _disp); }
      }
      setPiece(A.piece, b.si, _disp);
      if (A.piece === 'cue') o.lastCue.p.copy(_disp.p), o.lastCue.q.copy(_disp.q);
      const E = o.actE || (o.actE = { ok: false, F: new V3(), B: new V3() });
      _gz.set(0, 0, 1).applyQuaternion(_disp.q); E.F.copy(_disp.p); E.B.copy(_disp.p).addScaledVector(_gz, -PIECE_LEN[A.piece]); E.ok = true;
    } else if (o.actE) o.actE.ok = false;
    if (actP !== 'cue' && (o.held.cue === 'cue' || o.held.cue === 'ext')) { o.cueW.position.copy(bR.p); o.cueW.quaternion.copy(bR.q); o.lastCue.p.copy(bR.p); o.lastCue.q.copy(bR.q); }
    if (actP !== 'longB' && o.held.cue === 'long' && b) { setPiece('longB', b.si, bR); }
    if (actP !== 'ext' && o.extOn && b) { extFit(bR, 0, _disp); setPiece('ext', b.si, _disp); }
    if (rk && actP !== rk && b) setPiece(rk, b.si, bL);
    // 手里的杆 / 架杆这一帧在哪（玩家走路时绕开它们）
    const SG = o.segs || (o.segs = [[new V3(), new V3()], [new V3(), new V3()]]);
    _gz.set(0, 0, 1).applyQuaternion(bR.q); SG[0][0].copy(bR.p); SG[0][1].copy(bR.p).addScaledVector(_gz, -Lcue);
    if (rk) { _gz.set(0, 0, 1).applyQuaternion(bL.q); SG[1][0].copy(bL.p); SG[1][1].copy(bL.p).addScaledVector(_gz, -REST_LEN[rk]); o.nSeg = 2; } else o.nSeg = 1;
    // 可以俯身开始这一杆了吗（AI 用）：站稳、器材换好了
    o.ready = !o.legs.length && !o.act && !o.turnStep && o.stillT > 0.35 && gearOK(o, o.need);
  } else {
    if (bend) a.play('cue'); a.update(dt, { speed: aspeed });
    o.cueH.updateWorldMatrix(true, true); o.cueH.children[0].matrixWorld.decompose(o.cueW.position, o.cueW.quaternion, o.cueW.scale);
    o.cueOK = true; o.ready = !o.legs.length && !o.turnStep;
  }
  if (REC) recFrame(o, dt);
  if (MON) monFrame(o, dt);
  // 碰撞：在家时用原来的静态盒子，出门后换成跟着人走的盒子
  o.mc.enabled = !o.home;
  if (o.gearBox) { if (o.act && o.borrow) equipZone(o, o.act.piece, o.borrow.t, o.borrow.sv, o.gearBox); else { o.gearBox.min.set(1e9, 1e9, 1e9); o.gearBox.max.set(1e9, 1e9, 1e9); } }
  if (o.homeBox) { if (o.home) o.homeBox.copy(o.homeBak); else { o.homeBox.min.set(1e9, 1e9, 1e9); o.homeBox.max.set(1e9, 1e9, 1e9); } }
}

// ---------------- 人机：老陈这一杆 ----------------
const AI = { st: '', t: 0, gen: null, plan: {}, msg: '', thinkMin: 1, from: [0, 0], strokeFrom: 0, strokeDur: 0.12, feather: 1, estS: 0, stats: {} };
const yawOfAim = (aim) => Math.atan2(-Math.sin(aim), Math.cos(aim));
function startAiTurn(t) {
  const mt = matchOf(t), D = DIFF[mt.diff], c = t.balls[0];
  const fromPlayer = G2.striker !== 1;
  G2.phase = 'ai'; G2.t = 0; G2.striker = 1; G2.charging = false; G2.cueBase = null; setPowerBar(0); softCam();
  hidePlaceGfx(); cuePose(false); holdCue(true);
  // 落后太多（台面上剩的分不够追）就认输
  if (mt.scores[1] + remainingPts(t) < mt.scores[0]) {
    toast(`${OPP}：分差追不上了，这局我认输。`, 2.6);
    finishFrame(t, 0, true); G2.phase = 'aim'; G2.striker = 0; refreshHud(t); return;
  }
  AI.st = 'think'; AI.t = 0; AI.plan = {}; AI.gen = aiPlan(t, D, AI.plan); AI.thinkMin = rand(D.think[0], D.think[1]);
  AI.msg = t.inHand ? `${OPP}拿起母球，在想摆哪儿…` : `${OPP}在看球…`;
  AI.estS = t.inHand ? perimParam(-PA, 0) : stanceFor(c.u, c.v, aimNearest(t, c.u, c.v)).s;
  if (opp) { opp.cueing = false; oppGoTo(t, AI.estS, 0); }
  if (fromPlayer) G2.specCamU = null; // 从玩家那一杆切过来：镜头重新找位置；老陈连续打就接着滑
  setWait(t, AI.estS); // 玩家让开：站到离老陈远的长边上，镜头就在玩家这一侧的高处
  refreshHud(t);
}
function onPlanned(t, D) {
  const P = AI.plan;
  P.aimX = P.aim + gauss() * (P.kind === 'pot' ? D.sigma : D.sigma * (D.safeErr || 0.8));
  P.powX = clamp(P.power * (1 + gauss() * D.pow), 0.04, 1);
  AI.msg = P.kind === 'pot' ? `${OPP}瞄准${NAME[valueOf(P.target)]}` : `${OPP}在想怎么防守…`;
  if (!t.inHand && opp) { opp.tipY = P.spin || 0; oppGoStance(t, t.balls[0].u, t.balls[0].v, P.aimX); }
}
function goStance(t) {
  const P = AI.plan, c = t.balls[0], st = stanceFor(c.u, c.v, P.aimX);
  if (Math.abs(sDiff(G2.waitS, st.s)) < 1.2) setWait(t, st.s);
  if (opp) { opp.base[0] = c.u; opp.base[1] = c.v; opp.base[2] = P.aimX; opp.tipY = P.spin || 0; oppGoStance(t, c.u, c.v, P.aimX); }
  AI.st = 'walk'; AI.t = 0;
}
// 老陈出杆的节奏（秒）：俯身 → 试杆 n 次 → 停在白球后 → 慢慢拉杆 → 停顿 → 加速出杆 → 送杆 → 停一下再站起来
const FEATHER_T = 0.95, FEATHER_A = 0.065, ADDR_GAP = 0.028;
function aiUpdate(t, dt) {
  const mt = matchOf(t); if (!mt) return;
  const D = DIFF[mt.diff], c = t.balls[0], o = opp;
  AI.t += dt;
  if (o && !o.cueing && !o.act && !(o.legs[0] && o.legs[0].type === 'equip') && (AI.st === 'think' || AI.st === 'placing')) { const P = o.a.root.position; o.faceYaw = Math.atan2(t.cx - c.v - P.x, t.cz + c.u - P.z); } // 正在挂钩前拿 / 放器材时别扭头（会原地踏步、脚底打滑）
  if (AI.st === 'think') {
    if (AI.gen) {
      const t0 = performance.now();
      while (performance.now() - t0 < 3.5) { if (AI.gen.next().done) { AI.gen = null; onPlanned(t, D); break; } }
    }
    if (!AI.gen && AI.t >= AI.thinkMin && (!t.inHand || !o || !o.legs.length)) {
      if (t.inHand) { AI.st = 'placing'; AI.t = 0; AI.from[0] = c.u; AI.from[1] = c.v; AI.msg = `${OPP}在 D 区摆母球`; }
      else goStance(t);
    }
  } else if (AI.st === 'placing') {
    const P = AI.plan, k = easeInOut(clamp(AI.t / 1.1, 0, 1));
    c.u = lerp(AI.from[0], P.u, k); c.v = lerp(AI.from[1], P.v, k); c.on = true; c.fall = null; c.vu = c.vv = 0; renderBalls(t);
    showPlaceGfx(t, c.u, c.v, true, true, Math.sin(AI.t * 5) * 0.004);
    if (k >= 1) { t.inHand = false; hidePlaceGfx(); sfx('ui'); goStance(t); }
  } else if (AI.st === 'walk') {
    // 走到站位、身体转正之后才俯身
    if (!o || (o.ready && Math.abs(angDiff(o.yaw, o.faceYaw)) < 0.08)) {
      AI.st = 'aim'; AI.t = 0; AI.bent = false; AI.nf = rand(0, 1) < 0.6 ? 2 : 1;
      if (o) { o.cueing = true; o.gap = ADDR_GAP + 0.02; }
    }
  } else if (AI.st === 'aim') {
    const P = AI.plan;
    if (o) { o.base[0] = c.u; o.base[1] = c.v; o.base[2] = P.aimX; o.tipY = P.spin || 0; o.stTbl = t; }
    // 等身体完全俯下去再开始试杆
    if (!AI.bent) { if (o) o.gap = lerp(o.gap, ADDR_GAP, damp(4, dt)); if (!o || !o.rig || (o.rig.w >= 0.999 && o.cueOK)) { AI.bent = true; AI.t = 0; } else { updateHudMsg(t); return; } }
    const back = 0.07 + P.powX * 0.2, nfT = AI.nf * FEATHER_T, bs = 0.45 + P.powX * 0.25;
    const t1 = nfT, t2 = t1 + 0.3, t3 = t2 + bs, t4 = t3 + 0.2;
    let g;
    if (AI.t < t1) g = ADDR_GAP + FEATHER_A * (1 - Math.cos(AI.t / FEATHER_T * Math.PI * 2)) / 2;   // 试杆：平滑地前后抽两下
    else if (AI.t < t2) g = ADDR_GAP;                                                              // 停在白球后
    else if (AI.t < t3) g = ADDR_GAP + (back - ADDR_GAP) * easeInOut((AI.t - t2) / bs);             // 慢慢拉杆
    else g = back;                                                                                   // 拉到位停一下
    if (o) o.gap = g;
    if (AI.t >= t4) { AI.st = 'stroke'; AI.t = 0; AI.strokeFrom = back; AI.strokeDur = 0.2 - P.powX * 0.08; }
  } else if (AI.st === 'stroke') {
    // 出杆：越来越快，杆头正好在白球表面时白球出发
    const P = AI.plan, k = clamp(AI.t / AI.strokeDur, 0, 1);
    if (o) o.gap = lerp(AI.strokeFrom, 0, k * k);
    if (k >= 1) {
      t.aim = P.aimX; G2.shotPower = P.powX;
      // 实际怎么打按站位来（贴库：杆尾抬高、打高一点，想球的时候也是按这个推演的）
      const sf = o && o.rig && o.st && o.st.ty != null ? strikeOf(o.st) : strikeFor(t, c.u, c.v, P.aimX, P.spin || 0);
      launch(t, 0, sf.ty, sf.deg, sf.k);
      AI.shot = { kind: P.kind, target: P.target };
      AI.follow = -(0.05 + P.powX * 0.13);
      // 杆尾抬高的杆（贴库 / 扎杆）：送杆是顺着往下的杆线走的，送多了杆头会戳进台呢——送到杆头离台呢还有 4 mm 为止
      if (o && o.st && o.st.elev > 0.02) {
        const se = Math.sin(o.st.elev), ce = Math.cos(o.st.elev), tipLow = R + (o.st.ty || 0) * R * 0.85 * ce - 0.0055 * ce - 0.004; // 杆头中心离球心的高度差 → 杆头下沿离台呢的余量
        AI.follow = Math.max(AI.follow, -Math.max(0.01, R + tipLow / se));
      }
      G2.phase = 'roll'; G2.t = 0; G2.standDown = 0; AI.st = ''; softCam();
    }
  }
  updateHudMsg(t);
}
/** 统计（测试用）：每个难度出了几杆、进攻几次、进了几次、犯规几次、防守几次 */
function recordAi(t, r, potted) {
  const mt = matchOf(t); if (!mt || !AI.shot) return;
  const s = AI.stats[mt.diff] || (AI.stats[mt.diff] = { shots: 0, potTry: 0, potIn: 0, safe: 0, fouls: 0, scored: 0 });
  s.shots++; if (r.foul) s.fouls++;
  if (AI.shot.kind === 'pot') { s.potTry++; if (potted.includes(AI.shot.target) && !r.foul) s.potIn++; } else s.safe++;
  if (r.keep) s.scored++;
  AI.shot = null;
}

/** 一杆打完（或刚上台）：决定下一步是谁、干什么 */
let TEST_AI_ALL = false;
function beginTurn(t) {
  const mt = matchOf(t), prev = G2.striker;
  G2.t = 0; G2.cueBase = null; G2.standDown = 0; G2.charging = false; setPowerBar(0); softCam();
  if (mt && !t.over && TEST_AI_ALL && mt.turn === 0) mt.turn = 1; // 测试：老陈两边都打
  if (mt && !t.over && mt.turn === 1) { startAiTurn(t); return; }
  G2.striker = 0;
  if (t.inHand && !t.over) startPlace(t);
  else {
    G2.phase = 'aim';
    if (prev === 1) t.aim = aimNearest(t, t.balls[0].u, t.balls[0].v); // 老陈打完：先把瞄准线对着最近的目标球
    cuePose(true);
  }
  if (mt && opp) oppToWait(t, t.inHand ? perimParam(-PA, 0) : stanceParam(t).s);
  refreshHud(t);
}

function snookerUpdate(dt, time) {
  const t = active; if (!t) return;
  G2.t += dt;
  // 物理
  if (G2.phase === 'roll' || G2.phase === 'stroke') {
    physics(t, dt);
    if (t.shot) t.shot.travel = Math.hypot(t.balls[0].u - t.shot.u0, t.balls[0].v - t.shot.v0);
    renderBalls(t);
  }
  // 瞄准输入
  if (G2.phase === 'aim') {
    const rate = (keys.ShiftLeft || keys.ShiftRight || G2.fine) ? 0.1 : 0.85;
    if (keys.KeyA || keys.ArrowLeft) t.aim -= rate * dt;
    if (keys.KeyD || keys.ArrowRight) t.aim += rate * dt;
    if (G2.charging) { G2.power = Math.min(1, G2.power + dt / 1.3); setPowerBar(G2.power); }
    G2.gap = lerp(G2.gap, G2.charging ? 0.03 + G2.power * 0.2 : 0.03 + Math.sin(time * 3.2) * 0.012, damp(G2.charging ? 14 : 6, dt));
  }
  // 出杆：杆头加速撞上白球
  if (G2.phase === 'stroke') {
    const k = clamp(G2.t / G2.strokeDur, 0, 1);
    G2.gap = lerp(G2.strokeFrom, -0.002, k * k);
    if (k >= 1 && !G2.launched) launch(t);
    if (G2.launched) { G2.gap = lerp(G2.gap, -0.07, damp(10, dt)); if (G2.t > G2.strokeDur + 0.25) { G2.phase = 'roll'; G2.t = 0; softCam(); } }
  }
  if (G2.phase === 'roll') {
    G2.gap = lerp(G2.gap, -0.07, damp(6, dt));
    if (G2.striker === 1) { if (opp) { opp.gap = lerp(opp.gap, AI.follow ?? -0.08, damp(16, dt)); if (G2.t > 1.05) opp.cueing = false; } } // 送杆、停一下再站起来
    else if (G2.t > 0.7 && G2.standDown === 0) { G2.standDown = 1; cuePose(false); avatar.play('idle'); holdCue(true); }
    if (!moving(t) && G2.t > 0.4) {
      const potted = t.shot ? t.shot.potted.slice() : [];
      const r = evaluate(t);
      if (G2.striker === 1) recordAi(t, r, potted);
      beginTurn(t);
    }
  }
  // 一局结束：稍等一下弹出结算菜单
  if (G2.resultT > 0) { G2.resultT -= dt; if (G2.resultT <= 0) { if (isMenuOpen()) G2.resultT = 0.5; else if (matchOf(t)) resultMenu(t); } }
  // 角色
  if (G2.phase === 'enter') {
    // 先直线走到走位矩形上，再沿着台边走到出杆位置，擦巧粉，俯身
    if (G2.enterPath.length) {
      const p = G2.enterPath[0]; const to = l2w(t, p[0], p[1], 0, _w3); const cur = avatar.root.position;
      const d = Math.hypot(to.x - cur.x, to.z - cur.z);
      const stepL = Math.min(d, 1.6 * dt);
      if (d > 0.02) { cur.x += (to.x - cur.x) / d * stepL; cur.z += (to.z - cur.z) / d * stepL; G2.yaw = angLerp(G2.yaw, Math.atan2(to.x - cur.x, to.z - cur.z), damp(10, dt)); }
      else G2.enterPath.shift();
      if (avoidOpp(cur) && d < 0.7) G2.enterPath.shift(); // 老陈正站在那儿：不硬挤过去，接着沿台边走
      avatar.root.rotation.set(0, G2.yaw, 0); avatar.play('walk'); playerPose().update(dt, { speed: 1.5 });
      player.pos.copy(cur);
    } else {
      const r = updateAvatar(t, dt);
      if (r.arrived && G2.t > 0.3 && !G2.chalking) {
        G2.chalking = true; G2.chalkT = 0;
        if (chalk) { chalk.visible = true; }
        cuePose(false);
        avatar.once('interact', { speed: 1.25 }).then(() => { G2.chalkDone = true; });
        avatar.play('idle');
      }
      if (G2.chalking) {
        G2.chalkT += dt;
        if (G2.chalkDone || G2.chalkT > 2.2) {
          if (chalk) chalk.visible = false;
          G2.chalking = false; G2.chalkDone = false;
          holdCue(false); G2.phase = 'aim'; G2.striker = 0;
          beginTurn(t); showHud(t); rebuildTouchButtons();
        }
      }
    }
    aimCam(t, dt);
  } else if (G2.phase === 'exit') {
    const k = clamp(G2.t / 0.55, 0, 1);
    avatar.root.position.lerpVectors(G2.exitFrom, G2.exitTo, easeInOut(k));
    G2.yaw = angLerp(G2.yaw, k < 1 ? G2.exitYaw : G2.exitYaw + Math.PI, damp(k < 1 ? 8 : 6, dt));
    avatar.root.rotation.set(0, G2.yaw, 0);
    if (k >= 1) avatar.play('idle');
    playerPose().update(dt, { speed: k < 1 ? 1.1 : 0 });
    player.pos.copy(avatar.root.position); player.yaw = G2.yaw;
    setFov(lerp(camera.fov, 62, damp(8, dt)));
    exitCam(dt); // 镜头从第一人称退出来时走弧线，不从人身体里穿过
    if (G2.t > 1.25) { setFov(62); player.vel.set(0, 0, 0); setMode('walk'); } // cam.yaw 一直没变：走路镜头和退出镜头终点是同一个机位
    return;
  } else if (G2.phase === 'place') {
    updateAvatar(t, dt, placeTgt(t));
    placeUpdate(t, dt);
    aimCam(t, dt);
  } else if (spectating()) {
    updateAvatar(t, dt, waitTgt(t));
    if (G2.phase === 'ai') aiUpdate(t, dt); else updateHudMsg(t);
    aimCam(t, dt);
  } else {
    const r = updateAvatar(t, dt);
    G2.lastStanceDist = r.stanceDist;
    if (G2.phase === 'aim') {
      if (!G2.walking && !playerPose().on) cuePose(true);
      if (!G2.walking || fpView()) holdCue(false);
    }
    aimCam(t, dt);
  }
  // 球杆 & 瞄准线
  if (cueWorld.visible) placeCue(t);
  updateAimGfx(t, G2.phase === 'aim' && (!G2.walking || fpView()) && !t.over);
  if (G2.phase !== 'place' && !(G2.phase === 'ai' && AI.st === 'placing')) hidePlaceGfx();
  if (avatar) avatar.root.visible = !avatarShouldHide();
  setCanopies(!G2.top); // 俯视镜头在灯罩上方：把灯罩藏起来；其他镜头都在灯罩下面
  if (G2.phase !== 'enter' && hudKind() !== G2.hudKind) refreshHud(t);
  updateTipUI(t, dt);
}
function shoot(t) {
  if (G2.phase !== 'aim' || t.over) return;
  if (matchOf(t) && t.match.turn !== 0) return;
  if (G2.walking && !fpView()) return;
  const p = G2.power;
  G2.charging = false; setPowerBar(0);
  if (p < 0.02) return;
  if (G2.walking) { G2.s = stanceParam(t).s; G2.walking = false; } // 第一人称：人藏着，直接站到位
  G2.phase = 'stroke'; G2.t = 0; G2.launched = false; G2.striker = 0;
  G2.strokeFrom = G2.gap; G2.strokeDur = 0.16 - p * 0.08;
  G2.cueBase = [t.balls[0].u, t.balls[0].v, t.aim];
  G2.shotPower = p;
  const c = t.balls[0]; G2.shotStance = l2w(t, c.u, c.v, BED); G2.shotStanceDist = stanceParam(t).dist;
}
/** 出杆：tx / ty / elev 不给 = 用玩家在杆法控件里选的 */
function launch(t, tx = G2.tipX, ty = G2.tipY, elev = G2.elev, spK = 1) {
  G2.launched = true;
  const c = t.balls[0];
  t.shot = { firstHit: null, potted: [], offTable: [], cushions: 0, spin: ty, travel: 0, u0: c.u, v0: c.v };
  const sp = Math.min(cueSpeed(G2.shotPower) * spK, spK > 1 ? SP_MAX : Infinity);
  strikeCue(c, t.aim, sp, tx, ty, elev);
  hit('tip', sp);
  // 打完白球留在台上的旧落袋球（袋网里的）继续留着
}

registerMode('snooker', {
  enter() {
    holdCue(true);
    if (cueWorld && active && cueWorld.parent !== active.grp) active.grp.add(cueWorld);
    document.body.classList.add('snk-mode');
    G2.chalking = false; G2.chalkDone = false; G2.standDown = 0; G2.cueBase = null; G2.camK = 2;
    drawScoreboard(active);
  },
  exit() {
    hideMini(); setFov(62); document.body.classList.remove('snk-mode');
    if (tipUI) { tipUI.shown = false; tipUI.el.classList.add('hidden'); }
    setCanopies(true); if (active) updateAimGfx(active, false);
    hidePlaceGfx();
    // 离开球台：球杆放回架上（不带着杆满船走）
    if (cueHand) cueHand.visible = false; if (cueWorld) cueWorld.visible = false; if (chalk) chalk.visible = false;
    if (G2.freeMouse || input.cursorFree) setCursorFree(false); // 回到走路：鼠标照常锁定
    if (avatar) { avatar.root.visible = true; playerPose().reset(); }
    G2.phase = 'none'; G2.hudKind = '';
  },
  update: snookerUpdate,
  key(code, down) {
    const t = active; if (!t) return;
    if (!down) { if (code === 'Space' && G2.charging) shoot(t); return; }
    if (G2.phase === 'enter' || G2.phase === 'exit') return;
    const mt = matchOf(t);
    if (G2.phase === 'place' && (code === 'Space' || code === 'KeyE' || code === 'Enter' || code === 'NumpadEnter')) { confirmPlace(t); return; }
    if (code === 'Escape' || code === 'KeyE') { if (mt) pauseMenu(t); else exitTable(); return; }
    if (code === 'KeyT') { G2.top = !G2.top; softCam(); return; }
    if (code === 'KeyF') { G2.fine = !G2.fine; toast(G2.fine ? '微调：开' : '微调：关', 1.2); return; }
    if (code === 'KeyQ' && mt) { pauseMenu(t); return; }
    if (G2.phase !== 'aim') return;
    if (code === 'Space' && (!G2.walking || fpView()) && !t.over) { G2.charging = true; G2.power = 0; }
    else if (code === 'KeyW' || code === 'ArrowUp') nudgeTip(0, 1);
    else if (code === 'KeyS' || code === 'ArrowDown') nudgeTip(0, -1);
    else if (code === 'KeyZ') nudgeTip(-1, 0);
    else if (code === 'KeyC') nudgeTip(1, 0);
    else if (code === 'KeyX') setTip(0, 0, 0, true);
    else if (code === 'KeyV') { const sh = keys.ShiftLeft || keys.ShiftRight; setTip(G2.tipX, G2.tipY, sh ? (G2.elev <= 0 ? 70 : G2.elev - 10) : (G2.elev >= 70 ? 0 : G2.elev + 10), true); }
    else if (code === 'Tab' && !IS_TOUCH) {
      if (G2.freeMouse || input.cursorFree) { setCursorFree(false); lockMouse(); } // 再按一次 Tab：收起光标，接着瞄准
      else { setCursorFree(true); toast('鼠标已放开：拖右下角白球上的红点调杆法，点一下画面（或再按 Tab）继续瞄准', 2.4); }
    }
    else if (code === 'KeyR' && !mt) { rack(t); updateScoreboard(t); toast('重新摆好球了，先把母球摆进 D 区'); sfx('ui'); startPlace(t); }
  },
  look(dx, dy) {
    if (!IS_TOUCH && (G2.freeMouse || input.cursorFree) && !document.pointerLockElement) return; // 鼠标放开去点杆法控件了：不转瞄准，点一下画面再继续
    const fine = keys.ShiftLeft || keys.ShiftRight || G2.fine;
    const t = active;
    if (t && G2.phase === 'place') {
      // 摆母球：鼠标锁定 / 手机拖动 = 相对移动；鼠标没锁定时由 placeFromMouse 直接跟随光标
      if (document.pointerLockElement || IS_TOUCH) { const k = fine ? 0.00025 : (IS_TOUCH ? 0.0012 : 0.0009); screenMove(dx * k, -dy * k); }
      return;
    }
    // 鼠标上下 = 第一人称视线抬高 / 压低（往下拉 = 抬高看得更全，和走路时的镜头方向一致）
    const lift = () => { G2.fpLift = clamp(G2.fpLift + dy * (fine ? 0.0006 : 0.0022), 0, 1); };
    if (!t || G2.phase !== 'aim' || G2.charging) { if (t && G2.phase !== 'enter') lift(); return; }
    const k = fine ? 0.00025 : (IS_TOUCH ? 0.0016 : 0.0022);
    t.aim += dx * k;
    lift();
  },
  /** 摆母球时点一下左键 = 放好（没锁鼠标时放在光标处） */
  click(e) {
    const t = active; if (!t || G2.phase !== 'place' || IS_TOUCH || isMenuOpen()) return;
    if (!document.pointerLockElement && e && e.clientX != null) { placeFromMouse(e); placeUpdate(t, 0); }
    confirmPlace(t);
  },
  zoom(s) { G2.fpDist = clamp(G2.fpDist + s * 0.06, 0.45, 1.05); },
  pointerLock: true,
  joystick: false,
  touch: () => {
    const mt = matchOf(active), esc = { code: 'Escape', label: mt ? '菜单' : '离开', icon: mt ? '☰' : '✕' };
    if (G2.phase === 'place') return [{ code: 'KeyE', label: '放好了', icon: '✋', big: true }, { code: 'KeyF', label: '微调', icon: '🎯' }, { code: 'KeyT', label: '俯视', icon: '👁' }, esc];
    if (spectating()) return [{ code: 'KeyT', label: '俯视', icon: '👁' }, esc];
    return (G2.phase === 'aim' || G2.phase === 'roll' || G2.phase === 'stroke') ? [
      { code: 'Space', label: '蓄力', icon: '🎱', big: true },
      { code: 'KeyA', label: '左', icon: '◀' },
      { code: 'KeyD', label: '右', icon: '▶' },
      { code: 'KeyF', label: '微调', icon: '🎯' },
      { code: 'KeyT', label: '俯视', icon: '👁' },
      esc,
    ] : [];
  },
});
// 手机：球台模式按钮多，允许换列
{
  const st = document.createElement('style');
  st.textContent = 'body.snk-mode #tbtns{flex-wrap:wrap-reverse;max-height:calc(100vh - 150px);align-content:flex-end;column-gap:10px}body.snk-mode .tbtn{min-width:58px;height:58px}body.snk-mode .tbtn.big{min-width:78px;height:78px}';
  document.head.appendChild(st);
}

// ---------------- 房间 ----------------
const RM = ROOMS.snooker;
const WIN_Z = [-21.6, -18.0, -14.4, -10.8, -7.2, -3.6, 0, 3.4];
const TABLE_POS = [[-5.5, -16], [5.5, -16], [-5.5, -6], [5.5, -6]];

/** 合批版 addBox：底面在 y */
function bbox(w, h, d, m, x, y, z, rotY = 0) { bake(boxGeo(w, h, d), m, null, x, y + h / 2, z, 0, rotY, 0); }

function buildRoom() {
  // 地毯 + 每张台下的花边地毯
  floorPlane(RM.x1, RM.x2, RM.z1, RM.z2, 0.024, M.carpet, { receive: true });
  const rugTex = canvasTex(512, 384, (g, w, h) => {
    g.fillStyle = '#4a1218'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#c9a050'; g.lineWidth = 10; g.strokeRect(18, 18, w - 36, h - 36);
    g.strokeStyle = '#7a2a2a'; g.lineWidth = 4; g.strokeRect(36, 36, w - 72, h - 72);
    g.fillStyle = 'rgba(201,160,80,0.35)';
    for (let x = 50; x < w - 40; x += 28) { g.beginPath(); g.arc(x, 27, 4, 0, 7); g.fill(); g.beginPath(); g.arc(x, h - 27, 4, 0, 7); g.fill(); }
    for (let i = 0; i < 1600; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.08})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
  });
  const rugM = new THREE.MeshStandardMaterial({ map: rugTex, roughness: 1, normalMap: M.carpet.normalMap, envMap: roomEnv, envMapIntensity: 0.2 });
  const rugG = new THREE.PlaneGeometry(5.6, 7.6); rugG.rotateX(-Math.PI / 2);
  for (const [x, z] of TABLE_POS) bake(rugG, rugM, null, x, 0.03, z);

  // 墙：下半截护墙板 + 腰线 + 踢脚；上半截墨绿
  const xIn = 13.5, zA = -24.375, zB = 5.875, WH = 1.02;
  const wain = (len, x, z, rotY) => {
    bbox(len, WH, 0.03, M.wallpanel, x, 0, z, rotY);
    bbox(len, 0.07, 0.06, M.trim, x, WH - 0.01, z, rotY);
    bbox(len, 0.15, 0.045, M.trim, x, 0, z, rotY);
  };
  const upper = (len, h0, h1, x, z, rotY) => { if (h1 - h0 > 0.01 && len > 0.01) bbox(len, h1 - h0, 0.012, M.green, x, h0, z, rotY); };
  for (const sx of [-1, 1]) {
    const xw = sx * (xIn - 0.015);
    // 护墙板沿整面墙
    wain(RM.z2 - RM.z1, xw, (RM.z1 + RM.z2) / 2, Math.PI / 2);
    // 上半墙：窗间墙全高；窗上方 / 窗下方小段
    let prev = RM.z1;
    for (const wz of WIN_Z) {
      upper(wz - 1.2 - prev, WH + 0.05, CEIL, sx * (xIn - 0.006), (prev + wz - 1.2) / 2, Math.PI / 2);
      upper(2.4, 2.6, CEIL, sx * (xIn - 0.006), wz, Math.PI / 2);
      upper(2.4, WH + 0.05, 1.215, sx * (xIn - 0.006), wz, Math.PI / 2);
      prev = wz + 1.2;
    }
    upper(RM.z2 - prev, WH + 0.05, CEIL, sx * (xIn - 0.006), (prev + RM.z2) / 2, Math.PI / 2);
  }
  for (const [zw, sz] of [[zA, 1], [zB, -1]]) {
    for (const [x1, x2] of [[RM.x1, -2.07], [2.07, RM.x2]]) {
      wain(x2 - x1, (x1 + x2) / 2, zw + sz * 0.015, 0);
      upper(x2 - x1, WH + 0.05, CEIL, (x1 + x2) / 2, zw + sz * 0.006, 0);
    }
    upper(4.14, 2.83, CEIL, 0, zw + sz * 0.006, 0);
  }
  // 天花筒灯（发光小圆片，不是真灯）
  const dl = []; for (const x of [-10.4, 10.4]) for (let z = -22; z <= 5; z += 3) dl.push([x, CEIL - 0.012, z]);
  for (let z = -22; z <= -3; z += 4) dl.push([0, POOL_SOFFIT.y - 0.072, z]);
  for (const x of [-4, 0, 4]) dl.push([x, CEIL - 0.012, 2.2]);
  const dlg = new THREE.CylinderGeometry(0.075, 0.075, 0.012, 16);
  const dlm = new THREE.MeshBasicMaterial({ color: 0xffe9c8, toneMapped: false });
  const rimg = new THREE.TorusGeometry(0.08, 0.008, 4, 16); rimg.rotateX(Math.PI / 2);
  for (const [x, y, z] of dl) { bake(dlg, dlm, null, x, y, z); bake(rimg, M.brass, null, x, y - 0.004, z); }

  // 门口铜条
  for (const z of [-24.3, 5.8]) bbox(4, 0.008, 0.08, M.brass, 0, 0.02, z);
  buildCeiling();
}

/** 天花：暖色灰泥面 + 深色木格梁（低吊顶下面 + 两侧高天花） */
function buildCeiling() {
  const S = POOL_SOFFIT, yS = S.y - 0.064, yC = CEIL - 0.004;
  const cp = (x1, x2, z1, z2, y) => { const g = planeGeo(x2 - x1, z2 - z1); g.rotateX(Math.PI / 2); bake(g, M.ceil, null, (x1 + x2) / 2, y, (z1 + z2) / 2); };
  cp(S.x1, S.x2, Math.max(S.z1, RM.z1), S.z2, yS);
  for (const [x1, x2] of [[RM.x1, S.x1], [S.x2, RM.x2]]) cp(x1, x2, RM.z1, RM.z2, yC);
  cp(S.x1, S.x2, S.z2, RM.z2, yC);
  // 低吊顶侧面包一层木饰面（ship.js 那圈白色侧板外面）
  const fasc = (len, x, z, rotY) => bbox(len, CEIL - S.y + 0.06, 0.02, M.mahoganyDark, x, S.y - 0.064, z, rotY);
  fasc(S.z2 - RM.z1, S.x1 - 0.012, (RM.z1 + S.z2) / 2, Math.PI / 2);
  fasc(S.z2 - RM.z1, S.x2 + 0.012, (RM.z1 + S.z2) / 2, Math.PI / 2);
  fasc(S.x2 - S.x1 + 0.044, 0, S.z2 + 0.012, 0);
  // 木格梁
  const beams = [];
  for (const x of [-4.8, -1.6, 1.6, 4.8]) beams.push([x, yS - 0.07, (Math.max(S.z1, RM.z1) + S.z2) / 2, 0.1, 0.07, S.z2 - Math.max(S.z1, RM.z1)]);
  for (let z = -20.75; z < -2; z += 2.5) beams.push([0, yS - 0.07, z, S.x2 - S.x1, 0.07, 0.1]);
  for (const sx of [-1, 1]) for (let z = -20.5; z < 5; z += 3) beams.push([sx * 10.375, yC - 0.1, z, RM.x2 - S.x2, 0.1, 0.12]);
  const bg = new THREE.BoxGeometry(1, 1, 1); bg.translate(0, 0.5, 0);
  for (const [x, y, z, w, h, d] of beams) bake(bg, M.beam, null, x, y, z, 0, 0, 0, w, h, d);
}

function buildScoreboardWall() {
  // 客房侧墙（z=5.875）门上方：大记分屏（画布贴图会变，单独一个网格）
  const tex = makeScoreboard();
  const z = 5.875 - 0.02;
  bake(boxGeo(3.5, 1.42, 0.08), M.mahoganyDark, null, 0, 3.62, z - 0.02);
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 1.24), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  scr.position.set(0, 3.62, z + 0.025); scr.rotation.y = Math.PI; scene.add(scr);
  // 酒吧侧门上方：店招
  const signT = canvasTex(1024, 220, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `bold 120px ${FONT}`; g.shadowColor = 'rgba(255,200,120,0.6)'; g.shadowBlur = 18;
    const gr = g.createLinearGradient(0, 40, 0, 180); gr.addColorStop(0, '#f6dc96'); gr.addColorStop(1, '#b98a38');
    g.fillStyle = gr; g.fillText('海 风 球 房', w / 2, 98);
    g.shadowBlur = 0; g.font = `34px ${FONT}`; g.fillStyle = '#d9c08a'; g.fillText('SEA BREEZE SNOOKER CLUB', w / 2, 186);
  });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.56), new THREE.MeshBasicMaterial({ map: signT, transparent: true, toneMapped: false }));
  sign.position.set(0, 3.0, -24.375 + 0.03); scene.add(sign);
  bake(boxGeo(2.9, 0.62, 0.04), M.mahoganyDark, null, 0, 3.0, -24.375 + 0.01);
}

// 记分板（墙上传统木质计分牌）
function markerTex() {
  return canvasTex(512, 384, (g, w, h) => {
    g.fillStyle = '#3a1a10'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#efe3c6'; g.fillRect(26, 26, w - 52, h - 52);
    g.fillStyle = '#2a1a10'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `bold 30px ${FONT}`; g.fillText('斯诺克 计分牌', w / 2, 58);
    for (const [row, y] of [['甲', 140], ['乙', 260]]) {
      g.font = `bold 28px ${FONT}`; g.fillText(row, 58, y);
      for (const [lab, yy] of [['百', y - 34], ['十', y], ['个', y + 34]]) {
        g.font = `16px ${FONT}`; g.fillText(lab, 92, yy);
        g.strokeStyle = '#8a6a4a'; g.lineWidth = 2; g.beginPath(); g.moveTo(110, yy); g.lineTo(w - 50, yy); g.stroke();
        for (let i = 0; i < 10; i++) { const x = 120 + i * (w - 180) / 9; g.font = `14px ${FONT}`; g.fillText(String(i), x, yy - 12); }
        const k = Math.floor(Math.random() * 10); const x = 120 + k * (w - 180) / 9;
        g.fillStyle = '#b8913f'; g.beginPath(); g.arc(x, yy, 7, 0, 7); g.fill(); g.fillStyle = '#2a1a10';
      }
    }
  });
}

/** 墙上的球杆架 + 计分牌 + 画（全部烘焙合批；架上的杆是一个 InstancedMesh） */
function buildWallFurniture() {
  const piers = [-19.8, -16.2, -12.6, -9.0, -5.4, -1.8, 1.7];
  const cueInst = new THREE.InstancedMesh(G.cue, M.cue, 2 * 4 * 6);
  let ci = 0; const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const faceM = new THREE.MeshStandardMaterial({ map: markerTex(), roughness: 0.6, envMap: roomEnv, envMapIntensity: 0.4 });
  const ttlM = new THREE.MeshBasicMaterial({ map: textTexSmall('球杆架'), transparent: true });
  const bpG = extrudeUp(roundRectShape(0.78, 0.04, 0.015), 1.55, 0.01, 2, 3);
  const ttlG = new THREE.PlaneGeometry(0.5, 0.09), faceG = new THREE.PlaneGeometry(0.84, 0.62);
  for (const sx of [-1, 1]) {
    const xw = sx * 13.5;
    for (const z of piers) {
      const kind = z === -16.2 || z === -5.4 ? 'marker' : z === 1.7 ? 'picture' : 'rack';
      const g = new THREE.Group(); g.position.set(xw, 0, z); g.rotation.y = -sx * Math.PI / 2;
      if (kind === 'rack') {
        // 木背板 + 上下两道横档 + 6 支杆
        const bp = new THREE.Mesh(bpG, M.mahogany); bp.rotation.x = Math.PI / 2; bp.position.set(0, 0.3 + 1.55 + 0.02, 0.02); g.add(bp);
        for (const [y, d] of [[1.62, 0.09], [0.34, 0.11]]) { const bar = new THREE.Mesh(boxGeo(0.78, 0.05, d), M.mahoganyDark); bar.position.set(0, y, d / 2 + 0.04); g.add(bar); }
        const ttl = new THREE.Mesh(ttlG, ttlM); ttl.position.set(0, 1.79, 0.065); g.add(ttl);
        g.updateMatrixWorld(true);
        for (let k = 0; k < 6; k++) {
          const lx = -0.3 + k * 0.12;
          const p = new V3(lx, 0.36, 0.1).applyMatrix4(g.matrixWorld);
          e.set(-Math.PI / 2 + 0.02, g.rotation.y, 0, 'YXZ'); q.setFromEuler(e);
          // 杆沿 +z 建模，杆尾在 -1.45：转成竖直后杆尾朝下
          m4.compose(p.add(new V3(0, 1.45, 0)), q, new V3(1, 1, 1)); cueInst.setMatrixAt(ci++, m4);
        }
      } else if (kind === 'marker') {
        const bd = new THREE.Mesh(boxGeo(0.92, 0.7, 0.05), M.mahoganyDark); bd.position.set(0, 1.62, 0.025); g.add(bd);
        const face = new THREE.Mesh(faceG, faceM); face.position.set(0, 1.62, 0.052); g.add(face);
        // 下方小置物架 + 巧粉
        const sh = new THREE.Mesh(boxGeo(0.5, 0.03, 0.12), M.mahoganyDark); sh.position.set(0, 1.2, 0.06); g.add(sh);
        for (const x of [-0.12, 0, 0.12]) { const c = new THREE.Mesh(chalkGeo, chalkMat); c.position.set(x, 1.23, 0.07); g.add(c); }
      } else {
        addPicture(g, 0, 1.75, 0.03, 0.8, 0.6, 2);
      }
      bakeObj(g);
    }
  }
  cueInst.count = ci; cueInst.instanceMatrix.needsUpdate = true; cueInst.castShadow = false; cueInst.computeBoundingSphere(); scene.add(cueInst);
  // 端墙：画
  const pics = [[-11, 1.85, -24.375, 0, 1.2, 0.85, 0], [-7.5, 1.85, -24.375, 0, 0.9, 0.7, 1], [7.5, 1.85, -24.375, 0, 0.9, 0.7, 3], [11, 1.85, -24.375, 0, 1.2, 0.85, 4],
    [-6.5, 1.9, 5.875, Math.PI, 1.3, 0.9, 5], [6.5, 1.9, 5.875, Math.PI, 1.3, 0.9, 0]];
  for (const [x, y, z, ry, w, h, k] of pics) { const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; addPicture(g, 0, y, 0.03, w, h, k); bakeObj(g); }
}
const chalkGeo = new THREE.BoxGeometry(0.022, 0.022, 0.022);
const chalkMat = new THREE.MeshStandardMaterial({ color: 0x3a6fb8, roughness: 0.85 });
function textTexSmall(s) { return canvasTex(256, 48, (g, w, h) => { g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `bold 30px ${FONT}`; g.fillStyle = '#e8cf8a'; g.fillText(s, w / 2, h / 2); }); }

// 六幅画画在一张 3×2 的图集上，所有画共用一个材质
let picAtlasM = null;
function drawPainting(g, k, w, h) {
  const sky = (a, b) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, a); gr.addColorStop(1, b); g.fillStyle = gr; g.fillRect(0, 0, w, h); };
  if (k === 0 || k === 5) { // 帆船
    sky('#c9b38a', '#6e7f86'); g.fillStyle = '#2f4a58'; g.fillRect(0, h * 0.62, w, h * 0.38);
    g.strokeStyle = 'rgba(255,255,255,0.25)'; for (let i = 0; i < 20; i++) { g.beginPath(); const y = h * 0.66 + Math.random() * h * 0.3; g.moveTo(Math.random() * w, y); g.lineTo(Math.random() * w, y); g.stroke(); }
    g.fillStyle = '#3a2518'; g.beginPath(); g.moveTo(w * 0.3, h * 0.62); g.lineTo(w * 0.7, h * 0.62); g.lineTo(w * 0.64, h * 0.7); g.lineTo(w * 0.36, h * 0.7); g.fill();
    g.fillStyle = '#efe6d0'; for (const [x, s] of [[0.42, 0.28], [0.52, 0.34], [0.6, 0.24]]) { g.beginPath(); g.moveTo(w * x, h * (0.6 - s)); g.lineTo(w * x, h * 0.6); g.lineTo(w * (x + s * 0.4), h * 0.6); g.fill(); }
  } else if (k === 1 || k === 3) { // 老式球台版画
    sky('#e9dfc6', '#d8c9a6'); g.fillStyle = '#2f5a3a'; g.fillRect(w * 0.15, h * 0.35, w * 0.7, h * 0.35);
    g.strokeStyle = '#4a2a18'; g.lineWidth = 14; g.strokeRect(w * 0.15, h * 0.35, w * 0.7, h * 0.35);
    g.fillStyle = '#4a2a18'; for (const x of [0.2, 0.4, 0.6, 0.8]) g.fillRect(w * x - 6, h * 0.7, 12, h * 0.16);
    g.fillStyle = '#b01818'; for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(w * (0.55 + (i % 3) * 0.03), h * (0.47 + Math.floor(i / 3) * 0.05), 7, 0, 7); g.fill(); }
    g.fillStyle = '#fff'; g.beginPath(); g.arc(w * 0.3, h * 0.52, 7, 0, 7); g.fill();
    g.fillStyle = '#3a2a1a'; g.font = `italic 22px serif`; g.textAlign = 'center'; g.fillText('The Gentlemen’s Game · 1927', w / 2, h * 0.2);
  } else if (k === 2) { // 海上日落
    sky('#f0a05a', '#3a2a4a'); g.fillStyle = '#ffd890'; g.beginPath(); g.arc(w * 0.5, h * 0.6, 50, 0, 7); g.fill();
    g.fillStyle = '#20304a'; g.fillRect(0, h * 0.62, w, h);
    g.fillStyle = 'rgba(255,200,120,0.5)'; for (let i = 0; i < 12; i++) g.fillRect(w * 0.5 - 40 + Math.random() * 80, h * (0.65 + i * 0.025), 30 + Math.random() * 30, 3);
  } else { // 港口灯塔
    sky('#a8c0c8', '#6a8a90'); g.fillStyle = '#4a5a50'; g.beginPath(); g.moveTo(0, h * 0.7); g.lineTo(w * 0.4, h * 0.55); g.lineTo(w * 0.6, h * 0.7); g.fill();
    g.fillStyle = '#efe8dc'; g.fillRect(w * 0.3, h * 0.25, 30, h * 0.33); g.fillStyle = '#b03a2a'; g.fillRect(w * 0.3, h * 0.33, 30, 16); g.fillRect(w * 0.3, h * 0.45, 30, 16);
    g.fillStyle = '#2a4050'; g.fillRect(0, h * 0.7, w, h * 0.3);
  }
  // 画布纹理 + 暗角
  for (let i = 0; i < 1500; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${Math.random() * 0.06})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
  const vg = g.createRadialGradient(w / 2, h / 2, h * 0.3, w / 2, h / 2, w * 0.7); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.45)'); g.fillStyle = vg; g.fillRect(0, 0, w, h);
}
function pictureMat() {
  if (picAtlasM) return picAtlasM;
  const tex = canvasTex(1536, 768, (g) => {
    for (let k = 0; k < 6; k++) { g.save(); g.translate((k % 3) * 512, Math.floor(k / 3) * 384); g.beginPath(); g.rect(0, 0, 512, 384); g.clip(); drawPainting(g, k, 512, 384); g.restore(); }
  });
  return (picAtlasM = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75, envMap: roomEnv, envMapIntensity: 0.35 }));
}
function addPicture(parent, x, y, z, w, h, k) {
  const fs = roundRectShape(w + 0.14, h + 0.14, 0.01); fs.holes.push(roundRectShape(w, h, 0.005));
  const fg = new THREE.ExtrudeGeometry(fs, { depth: 0.035, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2, curveSegments: 2 });
  const f = new THREE.Mesh(fg, M.gilt); f.position.set(x, y, z - 0.01); parent.add(f);
  const pg = new THREE.PlaneGeometry(w, h), uv = pg.attributes.uv, cx = k % 3, cy = Math.floor(k / 3);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (cx + uv.getX(i)) / 3, 1 - (cy + 1 - uv.getY(i)) / 2);
  const p = new THREE.Mesh(pg, pictureMat()); p.position.set(x, y, z + 0.008); parent.add(p);
  // 画灯
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, w * 0.55, 10), M.brass); lamp.rotation.z = Math.PI / 2; lamp.position.set(x, y + h / 2 + 0.16, z + 0.14); parent.add(lamp);
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.5, 0.02), M.glow); glow.position.set(x, y + h / 2 + 0.14, z + 0.14); glow.rotation.x = Math.PI / 2; parent.add(glow);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.16, 6), M.brass); arm.rotation.x = Math.PI / 2; arm.position.set(x, y + h / 2 + 0.16, z + 0.07); parent.add(arm);
}

// ---------------- glTF 家具：同一个模型的多份摆放 → 每个子网格一个 InstancedMesh ----------------
const _Y = new V3(0, 1, 0);
/** 透射（transmission）材质会让渲染器把整个场景的不透明物体再画一遍：换成普通半透明 */
const _noTrans = new Map();
function noTransmission(m) {
  if (!m || !(m.transmission > 0)) return m;
  if (!_noTrans.has(m)) {
    const c = m.clone(); c.transmission = 0; c.transparent = true; c.opacity = 0.22; c.depthWrite = false; c.roughness = Math.min(c.roughness, 0.1);
    c.envMap = roomEnv; c.envMapIntensity = 1.2; _noTrans.set(m, c);
  }
  return _noTrans.get(m);
}
async function instModels(id, list, o = {}) {
  const g = await loadGLTF(modelPath(id));
  if (!g) { if (o.fallback) list.forEach(o.fallback); return null; }
  const root = g.scene; root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root), size = box.getSize(new V3()), c = box.getCenter(new V3());
  const parts = [];
  root.traverse((m) => { if (m.isMesh && !(o.skip && o.skip(m))) parts.push({ geo: m.geometry, mat: noTransmission(m.material), mw: m.matrixWorld.clone() }); });
  if (o.extra) parts.push(...o.extra(root));
  const base = new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z);
  const mats = list.map((p) => {
    let s = p.scale ?? 1;
    if (p.height) s = p.height / Math.max(size.y, 1e-4); else if (p.width) s = p.width / Math.max(size.x, 1e-4);
    const m = new THREE.Matrix4().compose(new V3(p.x, p.y || 0, p.z), new THREE.Quaternion().setFromAxisAngle(_Y, p.rotY || 0), new V3(s, s, s)).multiply(base);
    if (p.collide) {
      const b = box.clone().applyMatrix4(m), k = typeof p.collide === 'number' ? p.collide : 0;
      addCollider(b.min.x + k, b.max.x - k, b.min.y, b.max.y, b.min.z + k, b.max.z - k);
    }
    return m;
  });
  // 同一个模型里材质相同的几个零件先合成一个几何体：一个材质只占一次绘制
  const byMat = new Map();
  for (const part of parts) { if (!byMat.has(part.mat)) byMat.set(part.mat, []); byMat.get(part.mat).push(part); }
  for (const [mat, ps] of byMat) {
    if (ps.length < 2 || mat.vertexColors) continue;
    const g = mergeGeometries(ps.map((q) => cleanGeo(q.geo, q.mw)), false);
    if (!g) continue;
    for (const q of ps) parts.splice(parts.indexOf(q), 1);
    parts.push({ geo: g, mat, mw: new THREE.Matrix4() });
  }
  const m4 = new THREE.Matrix4();
  for (const part of parts) {
    const im = new THREE.InstancedMesh(part.geo, part.mat, list.length);
    mats.forEach((m, i) => im.setMatrixAt(i, m4.multiplyMatrices(m, part.mw)));
    im.castShadow = false; im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im);
  }
  return { box, size };
}

/** 观众椅、休息区沙发、绿植 */
async function buildFurniture() {
  const jobs = [];
  const fbChair = (p) => {
    const g = new THREE.Group(); g.position.set(p.x, 0, p.z); g.rotation.y = p.rotY;
    const lm = M.chairLeather || (M.chairLeather = physFrom('leather', { tile: 0.3, color: 0x4a1a12, roughness: 0.5, clearcoat: 0.3 }));
    const seat = new THREE.Mesh(extrudeUp(roundRectShape(0.7, 0.62, 0.08), 0.14, 0.03), lm); seat.position.y = 0.36; g.add(seat);
    const back = new THREE.Mesh(boxGeo(0.7, 0.5, 0.14), lm); back.position.set(0, 0.68, -0.26); g.add(back);
    bakeObj(g); addCollider(p.x - 0.4, p.x + 0.4, 0, 1, p.z - 0.4, p.z + 0.4);
  };
  const L = (sx) => (sx > 0 ? -Math.PI / 2 : Math.PI / 2);
  // 观众椅：两侧窗下，面朝球台；休息区每边再两张
  const chairs = [];
  for (const sx of [-1, 1]) for (const z of [-18.2, -13.8, -8.2, -3.8]) chairs.push({ x: sx * 11.7, z, rotY: L(sx), height: 1.0, collide: 0.05 });
  for (const sx of [-1, 1]) { chairs.push({ x: sx * 11.6, z: 2.4, rotY: L(sx), height: 1.0, collide: 0.05 }); chairs.push({ x: sx * 6.9, z: 2.4, rotY: -L(sx), height: 1.0, collide: 0.05 }); }
  jobs.push(instModels('ArmChair_01', chairs, { fallback: fbChair }));
  const sides = []; for (const sx of [-1, 1]) for (const z of [-16, -6]) sides.push({ x: sx * 11.8, z, rotY: L(sx), height: 0.55, collide: 0.02 });
  jobs.push(instModels('side_table_01', sides));
  // 休息区（客房侧，天花高的那段）
  jobs.push(instModels('sofa_03', [-1, 1].map((sx) => ({ x: sx * 9.2, z: 4.95, rotY: Math.PI, width: 2.7, collide: 0.05 }))));
  jobs.push(instModels('coffee_table_round_01', [-1, 1].map((sx) => ({ x: sx * 9.2, z: 3.3, height: 0.45, collide: 0.1 }))));
  // 四个角落用 glTF 盆栽（土的网格 5 万多面、反正看不见：换成一张圆片）
  const dirtM = new THREE.MeshStandardMaterial({ color: 0x2a1c12, roughness: 1 });
  jobs.push(instModels('potted_plant_02', [-1, 1].flatMap((sx) => [{ x: sx * 12.9, z: 5.25, height: 1.3, collide: 0.15 }, { x: sx * 12.9, z: -23.7, height: 1.3, collide: 0.15 }]), {
    skip: (m) => /dirt/i.test(m.name),
    extra: (root) => {
      const out = []; root.traverse((m) => {
        if (!m.isMesh || !/dirt/i.test(m.name)) return;
        const b = new THREE.Box3().setFromObject(m), ctr = b.getCenter(new V3());
        const dg = new THREE.CircleGeometry(Math.min(b.max.x - b.min.x, b.max.z - b.min.z) / 2, 20); dg.rotateX(-Math.PI / 2);
        out.push({ geo: dg, mat: dirtM, mw: new THREE.Matrix4().makeTranslation(ctr.x, b.max.y - (b.max.y - b.min.y) * 0.25, ctr.z) });
      });
      return out;
    },
  }));
  // 门口两侧：程序化黄杨球（铜盆 + 修剪成球的绿植）
  buildTopiary([-1, 1].flatMap((sx) => [[sx * 2.8, -23.85], [sx * 2.8, 5.35]]));
  // 挂钟 + 两盏吊灯
  jobs.push(instModels('wall_clock', [{ x: 0, z: -24.33, y: 3.3 - 0.55, height: 0.34 }]));
  jobs.push(instModels('Chandelier_01', [-1, 1].map((sx) => ({ x: sx * 9.2, z: 3.3, y: CEIL - 0.8, height: 0.8 }))));
  // 茶几摆设：左边三支酒瓶，右边一只青瓷花瓶（程序化，代替上万面的模型）
  buildTableDecor();
  // 奖杯柜（酒吧侧墙，程序化）+ 右边的奖杯台
  buildTrophyCabinet(-9.4, -24.05);
  {
    const pts = [[0.0, 0], [0.06, 0], [0.06, 0.02], [0.02, 0.04], [0.015, 0.12], [0.03, 0.14], [0.075, 0.2], [0.085, 0.28], [0.08, 0.3]].map(([r, y]) => new THREE.Vector2(r, y));
    G.trophy = new THREE.LatheGeometry(pts, 20);
    for (const [x, s] of [[9.0, 1.0], [9.45, 0.8], [9.85, 1.15]]) bake(G.trophy, M.gilt, null, x, 1.0, -24.05, 0, 0, 0, s, s, s);
    bbox(1.3, 1.0, 0.4, M.mahoganyDark, 9.45, 0, -24.1); addCollider(9.45 - 0.65, 9.45 + 0.65, 0, 1.0, -24.3, -23.9);
  }
  await Promise.all(jobs);
}
function buildTopiary(list) {
  const potG = new THREE.LatheGeometry([[0.0, 0], [0.17, 0], [0.2, 0.04], [0.23, 0.36], [0.25, 0.38], [0.25, 0.42], [0.22, 0.42]].map(([r, y]) => new THREE.Vector2(r, y)), 16);
  const stemG = new THREE.CylinderGeometry(0.018, 0.024, 0.34, 6, 1, true);
  const ballG = new THREE.IcosahedronGeometry(0.3, 3);
  { // 球面轻微起伏，像修剪过的灌木
    const pa = ballG.attributes.position, v = new V3();
    for (let i = 0; i < pa.count; i++) { v.fromBufferAttribute(pa, i); const n = 1 + 0.05 * Math.sin(v.x * 37) * Math.sin(v.y * 41) * Math.sin(v.z * 29); v.multiplyScalar(n); pa.setXYZ(i, v.x, v.y, v.z); }
    ballG.computeVertexNormals();
    const uv = new Float32Array(pa.count * 2); for (let i = 0; i < pa.count; i++) { v.fromBufferAttribute(pa, i); uv[i * 2] = Math.atan2(v.z, v.x) / (Math.PI * 2) * 3; uv[i * 2 + 1] = v.y * 2; } ballG.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }
  const leafTex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#1f4a1e'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { const l = 30 + Math.random() * 30; g.fillStyle = `hsl(${100 + Math.random() * 25},${45 + Math.random() * 20}%,${l * 0.6}%)`; g.beginPath(); g.ellipse(Math.random() * w, Math.random() * h, 5 + Math.random() * 4, 2.5 + Math.random() * 2, Math.random() * 3.14, 0, 7); g.fill(); }
  });
  leafTex.wrapS = leafTex.wrapT = THREE.RepeatWrapping;
  const leafM = new THREE.MeshStandardMaterial({ map: leafTex, roughness: 0.85, envMap: roomEnv, envMapIntensity: 0.5 });
  const stemM = mat(0x3a2414, { roughness: 0.9 });
  for (const [x, z] of list) {
    bake(potG, M.brass, null, x, 0, z);
    bake(ballG, leafM, null, x, 0.36, z, 0, 0, 0, 0.92, 0.92, 0.92); // 盆口被下面这团灌木盖住
    bake(stemG, stemM, null, x, 0.58, z);
    bake(ballG, leafM, null, x, 0.92, z, 0, x + z, 0, 0.78, 0.82, 0.78);
    addCollider(x - 0.26, x + 0.26, 0, 1.2, z - 0.26, z + 0.26);
  }
}
function buildTableDecor() {
  // 酒瓶（深色玻璃 + 纸标签 + 封蜡），放在左边茶几上
  const bottleG = new THREE.LatheGeometry([[0.0, 0], [0.036, 0], [0.038, 0.01], [0.038, 0.2], [0.03, 0.235], [0.013, 0.27], [0.012, 0.33], [0.014, 0.335], [0.0, 0.336]].map(([r, y]) => new THREE.Vector2(r, y)), 14);
  const labelG = new THREE.CylinderGeometry(0.0395, 0.0395, 0.07, 14, 1, true);
  const glassM = new THREE.MeshPhysicalMaterial({ color: 0x163a1c, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.05, envMap: roomEnv, envMapIntensity: 1.3 });
  const labelM = mat(0xe8dcc0, { roughness: 0.8 });
  const sealM = mat(0x7a1418, { roughness: 0.5 });
  const sealG = new THREE.CylinderGeometry(0.0145, 0.0145, 0.03, 10);
  for (const [dx, dz] of [[-0.12, -0.04], [0.0, 0.07], [0.12, -0.02]]) {
    const x = -9.2 + dx, z = 3.3 + dz;
    bake(bottleG, glassM, null, x, 0.45, z); bake(labelG, labelM, null, x, 0.45 + 0.12, z); bake(sealG, sealM, null, x, 0.45 + 0.322, z);
  }
  // 花瓶（青瓷）
  const vaseG = new THREE.LatheGeometry([[0, 0], [0.05, 0], [0.06, 0.01], [0.1, 0.1], [0.105, 0.16], [0.07, 0.26], [0.045, 0.31], [0.055, 0.35], [0.05, 0.352]].map(([r, y]) => new THREE.Vector2(r, y)), 20);
  const vaseM = new THREE.MeshPhysicalMaterial({ color: 0x8fb5a6, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08, envMap: roomEnv, envMapIntensity: 1.0 });
  bake(vaseG, vaseM, null, 9.2, 0.45, 3.3);
}
function buildTrophyCabinet(x, z) {
  // 下半截四个抽屉，上半截敞开的展示格 + 两层铜边搁板 + 奖杯
  const W = 1.0, H = 1.88, D = 0.4;
  bbox(W, H, D, M.mahoganyDark, x, 0, z);
  for (let i = 0; i < 4; i++) {
    const y = 0.06 + i * 0.2;
    bbox(W - 0.1, 0.17, 0.02, M.mahogany, x, y, z + D / 2 + 0.01);
    bbox(0.12, 0.018, 0.02, M.brass, x, y + 0.075, z + D / 2 + 0.025);
  }
  bbox(W - 0.08, 0.92, 0.01, M.green, x, 0.9, z + D / 2 + 0.002); // 展示格背板（墨绿墙布）
  bbox(W + 0.04, 0.04, D + 0.04, M.mahogany, x, H, z);           // 顶檐
  for (const sx of [-1, 1]) bbox(0.03, 0.96, 0.2, M.mahogany, x + sx * (W / 2 - 0.015), 0.88, z + D / 2 + 0.1);
  bbox(W, 0.04, 0.22, M.mahogany, x, 1.82, z + D / 2 + 0.1);
  for (const y of [0.9, 1.3]) { bbox(W - 0.06, 0.02, 0.18, M.mahogany, x, y, z + D / 2 + 0.09); bbox(W - 0.06, 0.012, 0.012, M.brass, x, y + 0.004, z + D / 2 + 0.18); }
  const tg = new THREE.LatheGeometry([[0.0, 0], [0.04, 0], [0.04, 0.015], [0.012, 0.03], [0.01, 0.08], [0.02, 0.095], [0.05, 0.13], [0.056, 0.19], [0.053, 0.2]].map(([r, y]) => new THREE.Vector2(r, y)), 16);
  for (const [dx, y, s] of [[-0.28, 0.92, 1], [0, 0.92, 1.3], [0.28, 0.92, 0.9], [-0.2, 1.32, 0.8], [0.18, 1.32, 1]]) bake(tg, M.gilt, null, x + dx, y, z + D / 2 + 0.09, 0, 0, 0, s, s, s);
  addCollider(x - W / 2, x + W / 2, 0, H, z - D / 2, z + D / 2 + 0.2);
}

/** 另外三张台上的 NPC（让球房热闹一点） */
let npcs = [], npcTable = null;
async function buildNPCs() {
  try {
    const { createAvatar, calibration } = await import('../avatar.js');
    // 一个站在 2 号台边俯身瞄准，一个坐在观众椅上看
    const a = createAvatar({ shirt: 0xf4f1ea, longSleeve: true, pants: 0x1c1c22, longPants: true, shoes: 0x111111, hairStyle: 'Buzzed', hair: 0x2a1d15 });
    scene.add(a.root);
    const t = TABLES[1];
    // 站在 2 号台开球区后面，对着球堆试杆（骨骼角色：底层 idle + 击球姿势层 cueRig；程序化角色用它自带的 cue 姿势）
    let rig = null;
    if (a.kind === 'skinned') { a.play('idle', { fade: 0 }); a.update(1, { speed: 0 }); rig = cueRig(a); rig.calib(); rig.set(true); } else a.play('cue');
    const hs = homeStance(a, rig);
    // 这位 NPC 和他伸出台外的杆尾挡人（不然玩家能从他身体、球杆里直接穿过去）
    let homeBox;
    {
      const r = a.root.position, edge = t.cz - AO, butt = Math.min(r.z - 0.75, hs.ball.z - hs.gripS - 0.4);
      homeBox = addCollider(Math.min(r.x, hs.ball.x) - 0.36, Math.max(r.x, hs.ball.x) + 0.36, 0, 1.8, butt, edge);
    }
    npcs.push({ a, kind: 'cue', pose: null }); npcTable = t;
    // 他就是人机对战的对手“老陈”：开打时拿着杆走到你的球台
    initOpp(a, rig, null, homeBox);
    const b = createAvatar({ female: true, shirt: 0x7a2a3a, pants: 0x2a2a35, longPants: true, hairStyle: 'Long', hair: 0x3a2418 });
    scene.add(b.root);
    const cal = calibration();
    const seat = new V3(11.62, 0.47, -13.8), yaw = -Math.PI / 2;
    if (cal) {
      const off = cal.sit.pelvis, c2 = Math.cos(yaw), s2 = Math.sin(yaw);
      b.root.position.set(seat.x - (off.x * c2 + off.z * s2), seat.y + 0.1 - off.y, seat.z - (-off.x * s2 + off.z * c2));
    } else b.root.position.set(seat.x, 0, seat.z);
    b.root.rotation.y = yaw; b.play('sitTalk');
    npcs.push({ a: b, kind: 'sit' });
    onUpdate((dt) => {
      const on = areaOn();
      if (on || (opp && opp.legs.length)) oppUpdate(dt); // 老陈：走位 / 架杆 / 拿杆都在这里
      if (!on) return;
      for (const n of npcs) { if (n.kind === 'cue' && opp) continue; if (n.pose) n.pose.update(dt, { speed: 0 }); else n.a.update(dt, { speed: 0 }); }
    });
  } catch (e) { console.warn('球房 NPC 创建失败', e); }
}

// ---------------- 灯光 ----------------
let tableLight = null, fillA = null, fillB = null;
const _lp = new V3();
/** 整个球房组是否在画（镜头不在附近时 main.js 会把它藏起来，这时不必更新 NPC 之类） */
function areaOn() { for (let p = TABLES[0] && TABLES[0].grp; p; p = p.parent) if (!p.visible) return false; return true; }

// ---------------- 门洞可见性 ----------------
// main.js 只在镜头离球房 12 m 以内时画球房；但从酒吧 / 船尾 / 客房走廊 / 船头顺着 x=0 的直线门洞，
// 更远的地方也能看进球房。这里补一条规则：镜头在 1 层、在门洞外 50 m 以内、而且门洞在画面里，就照样画球房。
// 做法是给区域组的 visible 套一层：main.js 写进来的值照旧保存，读出来时再“或”上门洞判断（每帧算一次，开销很小）。
const PORTALS = [
  { z: -24.5, side: -1, box: new THREE.Box3(new V3(-2.3, -0.1, -24.9), new V3(2.3, 2.95, -24.1)) }, // 酒吧 → 球房
  { z: 6, side: 1, box: new THREE.Box3(new V3(-2.3, -0.1, 5.6), new V3(2.3, 2.95, 6.4)) },          // 客房走廊 → 球房
];
const _frus = new THREE.Frustum(), _frusM = new THREE.Matrix4();
let portalOn = false, portalGrp = null;
function portalVisible() {
  if (getMode() === 'loading') return true; // 预热时整组都要画，把材质编译好
  if (!HIGH) return false;                  // 手机：main.js 的门洞剔除已经处理（最多隔两道门，只画门洞里看得到的）
  const p = camera.position;
  if (p.y < -2 || p.y > CEIL + 0.2 || Math.abs(p.x) > 14.2) return false;
  let door = null;
  for (const d of PORTALS) { const s = (p.z - d.z) * d.side; if (s > 0 && s < 50) door = d; }
  if (!door) return false;
  camera.updateMatrixWorld();
  _frusM.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  return _frus.setFromProjectionMatrix(_frusM).intersectsBox(door.box);
}
function hookPortal() {
  let g = TABLES[0] && TABLES[0].grp;
  while (g && g.parent && g.parent !== scene) g = g.parent;
  if (!g || g.parent !== scene || !/^area:/.test(g.name)) return; // main.js 还没把球房收进区域组
  let core = g.visible;
  Object.defineProperty(g, 'visible', { configurable: true, enumerable: true, get: () => core || portalOn, set: (v) => { core = v; } });
  portalGrp = g;
}
// 每帧在 main.js 剔除之前跑（updaters 先于 cullAreas）：镜头这一帧已经摆好了
onUpdate(() => { if (!portalGrp) hookPortal(); portalOn = portalVisible(); });
function buildLights() {
  // 灯挂高了：点光源跟着升到灯罩下面，亮度 / 照射距离加大（台面中间亮度和原来差不多，四角反而更匀）
  tableLight = pLight(0xfff2dc, 10.5, 5.6, TABLE_POS[0][0], CANOPY_Y - 0.06, TABLE_POS[0][1], { decay: 1.8 });
  fillA = pLight(0xffd8a8, 9, 15, 0, 3.0, -11, { decay: 1.5 });
  fillB = pLight(0xffd8a8, 7, 11, 0, 4.1, 2.2, { decay: 1.5 });
  onUpdate((dt) => {
    // 台灯点光源跟着离玩家最近的球台
    if (!areaOn()) return;
    const p = getMode() === 'snooker' && active ? _lp.set(active.cx, 0, active.cz) : player.pos;
    let best = TABLES[0], bd = 1e9;
    for (const t of TABLES) { const d = Math.hypot(t.cx - p.x, t.cz - p.z); if (d < bd) { bd = d; best = t; } }
    if (best) { tableLight.position.x = lerp(tableLight.position.x, best.cx, damp(4, dt)); tableLight.position.z = lerp(tableLight.position.z, best.cz, damp(4, dt)); }
  });
  onNight((n) => { fillA.intensity = n ? 7 : 9; fillB.intensity = n ? 6 : 7; });
}

// ---------------- build ----------------
const buildTimes = {};
export async function build() {
  let t0 = performance.now();
  const lap = (k) => { const n = performance.now(); buildTimes[k] = Math.round(n - t0); t0 = n; };
  const yieldUI = async () => { await new Promise((r) => setTimeout(r, 0)); t0 = performance.now(); }; // 分段建造，别一次占住主线程太久
  try {
    initMaterials(); lap('materials'); await yieldUI();
    initGeometry(); lap('geometry'); await yieldUI();
    TABLE_POS.forEach(([x, z], i) => buildTable(x, z, i)); lap('tables'); await yieldUI();
    // 球杆 / 巧粉 / 瞄准线
    cueWorld = makeCue(); cueWorld.visible = false;
    cueHand = new THREE.Group(); const ch = makeCue(); ch.rotation.x = -Math.PI / 2; ch.position.y = 0.62; cueHand.add(ch); cueHand.visible = false;
    chalk = new THREE.Mesh(chalkGeo, chalkMat); chalk.visible = false;
    if (avatar) { avatar.attach(cueHand, 'handR'); avatar.attach(chalk, 'handL'); }
    makeAimGfx(); TABLES[0].grp.add(aimGfx.g); aimGfx.g.visible = true; aimGfx.curve.count = 1; // 预热时画一次（编译着色器，含扎杆弧线的实例化材质），进游戏后藏起来
    makeTipUI();
    makePlaceGfx(); TABLES[0].grp.add(placeGfx.g); placeGfx.g.visible = true; // 预热时画一次（编译着色器），进游戏后藏起来
    onUpdate(() => { if (placeWarm && getMode() !== 'loading') { placeWarm = false; hidePlaceGfx(); aimGfx.g.visible = false; aimGfx.curve.count = 0; } });
    buildRoom();
    buildScoreboardWall();
    buildWallFurniture(); lap('room');
    buildGear(); lap('gear');
    { const ex = new THREE.Mesh(G.ext, M.cue); ex.position.z = -CUE_LEN; ex.visible = false; ex.castShadow = false; cueWorld.add(ex); cueWorld.userData.ext = ex; } // 玩家的加长把
    buildLights();
    flushBatches(); lap('merge');
    for (const t of TABLES) {
      addInteract({ x: t.cx, y: 0, z: t.cz, r: 2, area: [t.cx - BO - 1.3, t.cx + BO + 1.3, t.cz - AO - 1.3, t.cz + AO + 1.3], when: () => t !== npcTable, label: () => (t.match && !t.match.over ? `接着和${OPP}比赛（${t.idx + 1} 号台）` : `打一局斯诺克（${t.idx + 1} 号台）`), action: () => tableMenu(t) });
    }
  } catch (e) { console.error('球房建造出错', e); }
  try { await buildFurniture(); lap('furniture'); flushBatches(); lap('merge2'); } catch (e) { console.warn('球房家具加载出错', e); }
  try { await buildNPCs(); lap('npcs'); } catch (e) { console.warn(e); }
}

// ---------------- 测试：逐帧记录老陈手里器材两端的速度 / 每帧位移、手掌到器材杆轴的距离、弯腰角度 ----------------
let REC = null;
const _rcB = new V3(), _rcH = new V3(), _rcM = new V3();
function axisDist(P, A, z, len) { _rcM.subVectors(P, A); const s = clamp(-_rcM.dot(z), 0, len); return _rcM.addScaledVector(z, s).length(); }
function recFrame(o, dt) {
  const RC = REC; RC.n++; RC.t += dt;
  const seen = {};
  { const bn = o.a.bones || {}; RC.handV = RC.handV || {}; RC.handP = RC.handP || {};
    for (const sd of ['l', 'r']) { const h = bn['hand_' + sd]; if (!h) continue; h.getWorldPosition(_rcH); const p = RC.handP[sd]; RC.handV[sd] = p ? p.distanceTo(_rcH) / dt : 0; if (p && p.distanceTo(_rcH) > 0.08 && (RC.hj = RC.hj || []).length < 8) RC.hj.push([RC.n, sd, +p.distanceTo(_rcH).toFixed(3), o.a.current, o.legs.map((l) => l.type + (l.act ? ':' + l.act : '')).join(','), o.act && o.act.act + ':' + o.act.T.toFixed(2), +o.reach.lw.toFixed(2), +o.reach.rw.toFixed(2), +(o.reach.beta || 0).toFixed(2), +(o.reach.squat || 0).toFixed(2), +o.stillT.toFixed(2), o.turnStep, +(o.rig ? o.rig.w : 0).toFixed(2)]); RC.handP[sd] = _rcH.clone(); if (o.rig && (o.rig.w > 0.001 || o.wasBent) && !o.act) RC.handBend = Math.max(RC.handBend || 0, RC.handV[sd]); if (RC.handV[sd] > (RC.maxHandV || 0)) { RC.maxHandV = RC.handV[sd]; RC.handAt = [sd, RC.n, o.rig ? +o.rig.w.toFixed(2) : 0, o.act ? o.act.act + ':' + o.act.T.toFixed(2) : '', o.legs[0] ? o.legs[0].type : '-', o.turnStep ? 'turn' : '', +(o.a.root.position.distanceTo(RC.rootP || o.a.root.position) / dt).toFixed(2)]; } } RC.rv = RC.rootP ? o.a.root.position.distanceTo(RC.rootP) / dt : 0; RC.rootP = o.a.root.position.clone(); }
  for (const [name, P, z, len] of test.pieces()) {
    _rcB.copy(P).addScaledVector(z, -len);
    let pv = RC.prev[name];
    if (pv && pv[2] !== len) { delete RC.prev[name]; pv = null; } // 拧上 / 卸下加长把：杆长变了，不算位移
    if (pv) {
      const d1 = pv[0].distanceTo(P), d2 = pv[1].distanceTo(_rcB), d = Math.max(d1, d2), v = d / dt;
      const rv = RC.rv || 0;
      const stt = o.act ? 'act' : (o.rig && (o.rig.w > 0.001 || o.wasBent)) ? 'bend' : rv > 0.05 || o.turnStep ? 'walk' : 'stand';
      const key = name + ':' + stt;
      if (stt === 'walk') { const vr = Math.max(0, v - rv); RC.walkRel = Math.max(RC.walkRel || 0, vr); }
      const m = RC.max[key] || (RC.max[key] = { v: 0, j: 0, at: null });
      if (v > m.v) { m.v = v; m.at = [RC.n, +RC.t.toFixed(2), o.rig ? +o.rig.w.toFixed(2) : 0, o.act ? o.act.act + ':' + o.act.T.toFixed(2) : '', d1 > d2 ? 'front' : 'back', +P.y.toFixed(2), o.legs[0] ? o.legs[0].type : '-', +(RC.handV[name.startsWith('rest') ? 'l' : 'r'] || 0).toFixed(2), +o.yaw.toFixed(2), o.turnStep ? 'turn' : '']; }
      m.j = Math.max(m.j, d); if (d > 0.06) { RC.big = RC.big || {}; RC.big[key] = (RC.big[key] || 0) + 1; }
      if (v > 3.05) { RC.over3 = RC.over3 || {}; RC.over3[key] = (RC.over3[key] || 0) + 1; }
      if (d > 0.07 && (RC.log = RC.log || []).length < 12) RC.log.push([RC.n, key, +d1.toFixed(3), +d2.toFixed(3), o.limA && o.limA.map((x) => +x.toFixed(2)), o.limC && [+(o.limC.bump || 0).toFixed(2), o.limC.why, o.limC.why3, o.limR && +(o.limR.bump || 0).toFixed(2), o.limR && o.limR.why, o.limR && o.limR.why3], o.dbg && JSON.stringify(o.dbg), o.legs.map((l) => l.type).join(','), +(o.pcC ?? -1).toFixed(2), o.cdSide, +o.cueDir.y.toFixed(2), +(o.settleT || 0).toFixed(2), !!o.wasBent, RC.hist && RC.hist.slice()]);
      if (name === 'longB' || name === 'cue') { (RC.hist = RC.hist || []).push([RC.n, +z.y.toFixed(2), +o.cueDir.y.toFixed(2), o.limA && +o.limA[0].toFixed(2), +(o.rig ? o.rig.w : 0).toFixed(3), +(o.rig ? o.rig.rate : 0).toFixed(2), +(o.needV || 0).toFixed(2), +(o.pcC ?? -1).toFixed(3), o.cdSide, o.dbg && o.dbg.c && o.dbg.c[0]]); if (RC.hist.length > 10) RC.hist.shift(); }
      pv[0].copy(P); pv[1].copy(_rcB);
    } else RC.prev[name] = [P.clone(), _rcB.clone(), len];
    seen[name] = [P, z, len];
  }
  for (const k in RC.prev) if (!seen[k]) delete RC.prev[k];
  const bn = o.a.bones || {}, A = o.act;
  const palm = (sd) => { const h = bn['hand_' + sd], m = bn['middle_01_' + sd]; if (!h || !m) return null; h.getWorldPosition(_rcH); m.getWorldPosition(_rcM); return _rcH.add(_rcM).multiplyScalar(0.5).clone(); };
  const gap = (sd, name, tag) => {
    const p = palm(sd), s = seen[name]; if (!p || !s) return;
    const g = axisDist(p, s[0], s[1], s[2]), key = sd + ':' + tag, cur = RC.gap[key];
    if (!cur || g > cur[0]) RC.gap[key] = [+g.toFixed(3), RC.n, o.rig ? +o.rig.w.toFixed(2) : 0, A ? A.act + ':' + A.T.toFixed(2) : '', o.limA && o.limA.map((x) => +x.toFixed(2)), o.legs[0] ? o.legs[0].type : '-', !!o.wasBent, +(o.lift || 0).toFixed(2)];
  };
  const rName = o.held.cue === 'long' ? 'longB' : 'cue';
  if (A) {
    const wR = actReachW(A), grip = wR >= 0.98;
    if (grip) gap(A.side, A.piece, 'act');
    if (A.side === 'l' && o.held.cue !== 'none' && A.piece !== rName) gap('r', rName, raiseW(A) > 0 ? 'raise' : 'stand');
    if (A.side === 'r' && o.held.rest && A.piece !== o.held.rest) gap('l', o.held.rest, 'stand');
  } else {
    const w = o.rig ? o.rig.w : 0, tag = w >= 0.999 ? 'bent' : w > 0.001 ? 'trans' : 'stand';
    if (o.held.cue !== 'none') gap('r', rName, tag);
    if (o.held.rest) gap('l', o.held.rest, tag);
  }
  RC.bowAct = Math.max(RC.bowAct, o.reach.beta || 0); RC.squatMax = Math.max(RC.squatMax || 0, o.reach.squat || 0);
  if (A && o.borrow) {
    // 拿 / 放的时候：头伸进台框多少（负 = 在台框外）、脚底滑了多少（站着不动时应该是 0）
    const t = o.borrow.t;
    if (bn.Head) { bn.Head.getWorldPosition(_rcH); const [, hv] = w2l(t, _rcH.x, _rcH.z), inn = BO - Math.abs(hv); if (inn > (RC.headIn ?? -9)) { RC.headIn = inn; RC.headInAt = [A.act + ':' + A.T.toFixed(2), +_rcH.y.toFixed(2)]; } RC.headMinY = Math.min(RC.headMinY ?? 9, _rcH.y); }
    RC.footP = RC.footP || {};
    for (const sd of ['l', 'r']) { const f = bn['foot_' + sd]; if (!f) continue; f.getWorldPosition(_rcH); const p = RC.footP[sd]; if (p && RC.rv < 1e-4 && !o.turnStep && (o.reach.squat || 0) > 0.01) RC.footSlide = Math.max(RC.footSlide || 0, p.distanceTo(_rcH)); RC.footP[sd] = _rcH.clone(); }
  } else RC.footP = null;
  if (o.rig && o.rig.w > 0.999 && o.st.beta != null) RC.bowCue = Math.max(RC.bowCue, o.st.beta);
  if (o.rig) { const dw = Math.abs(o.rig.w - (RC.w0 ?? o.rig.w)); RC.wRate = Math.max(RC.wRate, dw / dt); RC.w0 = o.rig.w; }
}

let MON = null;
const _mnB = new V3(), _mnP = new V3(), _mnL = new V3();
function monFrame(o, dt) {
  const m = MON; m.n++; m.t += dt;
  const P = o.a.root.position, legs = () => o.legs.map((l) => l.type + (l.act ? ':' + l.act : '')).join(',');
  if (m.rp) { const v = Math.hypot(P.x - m.rp.x, P.z - m.rp.z) / dt; if (v > m.rootMax) { m.rootMax = v; m.rootAt = [m.n, legs(), o.a.current]; } }
  m.rp = { x: P.x, z: P.z };
  const seen = {}, tb = o.stTbl || o.tbl, bentW = o.rig ? o.rig.w : 0;
  const st = o.act ? 'act' : (o.rig && (bentW > 0.001 || o.wasBent)) ? 'bend' : 'walk';
  for (const [name, F, z, len] of test.pieces()) {
    _mnB.copy(F).addScaledVector(z, -len); seen[name] = 1;
    const pv = m.prev[name];
    if (pv && pv.len === len) {
      const d1 = pv.F.distanceTo(F), d2 = pv.B.distanceTo(_mnB), d = Math.max(d1, d2), k = name + ':' + st, j = m.jumps[k] || (m.jumps[k] = { j: 0, v: 0 });
      if (d > j.j) j.j = d; if (d / dt > j.v) j.v = d / dt;
      if (d > 0.05 && m.ev.length < 30) m.ev.push([m.n, k, +d1.toFixed(3), +d2.toFixed(3), +bentW.toFixed(3), legs(), o.act && o.act.act + ':' + o.act.T.toFixed(2), o.limC && o.limC.why, o.limR && o.limR.why, o.a.current, [F.x, F.y, F.z].map((x) => +x.toFixed(2))]);
      pv.F.copy(F); pv.B.copy(_mnB);
    } else m.prev[name] = { F: F.clone(), B: _mnB.clone(), len };
    const rest = name.startsWith('rest');
    _mnL.set(-z.z, 0, z.x); const ll = Math.hypot(_mnL.x, _mnL.z); if (ll > 1e-6) _mnL.multiplyScalar(1 / ll);
    let inC = false, dip = 9, dAt = null;
    for (let s = 0; s <= len; s += 0.01) {
      _mnP.copy(F).addScaledVector(z, -s);
      if (!inC) for (const T of TABLES) { const u = _mnP.z - T.cz, v = T.cx - _mnP.x; if (Math.abs(u) < 1.535 && Math.abs(v) < 0.365 && _mnP.y > CANOPY_Y - 0.01 && _mnP.y < CANOPY_Y + 0.14) { inC = true; if (m.hits.length < 20) m.hits.push([m.n, name, 'canopy' + T.idx, +s.toFixed(2), legs(), +bentW.toFixed(2)]); } }
      if ((rest && s < 0.03) || st !== 'bend' || _mnP.y < BED - 0.005) continue; // 架头本来就搁在台呢上；只查俯身 / 站起时台面以上那一截（竖着走路时 clip() 管）
      const rr = rest ? 0.0085 + 0.0025 * s / len : shaftR(s);
      for (const T of TABLES) {
        for (const [l, dep] of PROF_L) {
          const [u, v] = w2l(T, _mnP.x + _mnL.x * l * rr, _mnP.z + _mnL.z * l * rr), tp = tableTop(u, v); if (tp < 0) continue;
          const c = _mnP.y - dep * rr - tp; if (c < dip) { dip = c; dAt = [T.idx, +s.toFixed(2), +u.toFixed(3), +v.toFixed(3), +(tp - BED).toFixed(4)]; }
        }
      }
    }
    if (inC) m.canopy++;
    const dk = name + ':' + st; if (m.dip[dk] === undefined || dip < m.dip[dk]) m.dip[dk] = dip;
    if (dip < -0.0005 && m.dipAt.length < 20) m.dipAt.push([m.n, dk, +(dip * 1000).toFixed(1), +bentW.toFixed(2), legs(), G2.phase, tb && tb.idx, dAt, o.limC && o.limC.why, o.dbg && JSON.stringify(o.dbg.c)]);
  }
  for (const k in m.prev) if (!seen[k]) delete m.prev[k];
  // 手（掌心）离手里器材杆轴多远
  const bn = o.a.bones || {};
  const palm = (sd) => { const h = bn['hand_' + sd], mm = bn['middle_01_' + sd]; if (!h || !mm) return null; h.getWorldPosition(_rcH); mm.getWorldPosition(_rcM); return _rcH.add(_rcM).multiplyScalar(0.5).clone(); };
  const ps = test.pieces(), find = (n) => ps.find((x) => x[0] === n);
  const g = (sd, n, tag) => { const p = palm(sd), x = find(n); if (!p || !x) return; const d = axisDist(p, x[1], x[2], x[3]), k = sd + ':' + n + ':' + tag; if (!(m.gap[k] >= d)) { m.gap[k] = d; if (d > 0.07 && m.ev.length < 30 && (m.gapEv = (m.gapEv || 0) + 1) % 5 === 1) m.ev.push([m.n, 'gap', k, +d.toFixed(3), +bentW.toFixed(2), legs(), o.act && o.act.act + ':' + o.act.T.toFixed(2), sd === 'l' ? o.limR.why : o.limC.why, o.dbg && JSON.stringify(sd === 'l' ? o.dbg.r : o.dbg.c), o.limA && o.limA.map((x) => +x.toFixed(2)), G2.phase, o.cueing, CLR.mask]); } };
  if (!o.act) { const tag = bentW >= 0.999 ? 'bent' : bentW > 0.001 || o.wasBent ? 'trans' : 'stand'; if (o.held.cue !== 'none') g('r', o.held.cue === 'long' ? 'longB' : 'cue', tag); if (o.held.rest) g('l', o.held.rest, tag); }
}
// ---------------- 测试接口 ----------------
export const test = {
  /** 开始 / 结束逐帧记录（见 recFrame） */
  /**
   * 逐帧监视（在 oppUpdate 之后跑）：每件器材两端每帧挪多少（> 5 cm 记下来）、老陈走多快、
   * 器材有没有进灯罩、杆 / 架杆有没有压进自己这张台的真实顶面（台边 / 库边 / 台呢，按真实半径）、手离器材多远
   */
  monStart() {
    const m = MON = { n: 0, t: 0, jumps: {}, ev: [], hits: [], rootMax: 0, rootAt: null, canopy: 0, dip: {}, dipAt: [], prev: {}, gap: {} };
    return m;
  },
  monStop() { const m = MON; MON = null; if (!m) return null; delete m.prev; delete m.rp; for (const k in m.jumps) { m.jumps[k].j = +m.jumps[k].j.toFixed(3); m.jumps[k].v = +m.jumps[k].v.toFixed(2); } for (const k in m.dip) m.dip[k] = +(m.dip[k] * 1000).toFixed(1); for (const k in m.gap) m.gap[k] = +m.gap[k].toFixed(3); m.rootMax = +m.rootMax.toFixed(2); return m; },
  get mon() { return MON; },
  /** 测试：轮到玩家时也让老陈打（整局都是他一个人打） */
  aiAll(on = true) { TEST_AI_ALL = on; if (on && active && active.match && active.match.turn === 0 && G2.striker === 0) { active.match.turn = 1; hidePlaceGfx(); beginTurn(active); } },
  recStart() { REC = { n: 0, t: 0, prev: {}, max: {}, gap: {}, bowAct: 0, bowCue: 0, wRate: 0 }; },
  recStop() { const r = REC; REC = null; if (!r) return null; for (const k in r.max) { r.max[k].v = +r.max[k].v.toFixed(2); r.max[k].j = +r.max[k].j.toFixed(3); } r.bowAct = +r.bowAct.toFixed(3); r.bowCue = +r.bowCue.toFixed(3); r.wRate = +r.wRate.toFixed(2); r.maxHandV = +(r.maxHandV || 0).toFixed(2); delete r.prev; delete r.handP; delete r.handV; delete r.rootP; delete r.footP; return r; },
  tables: TABLES, G2, POCKETS, tableTop: (u, v) => tableTop(u, v), solidAt: (x, y, z, r, m) => solidAt(x, y, z, r, m), CLR, K: { BED, RAIL_TOP, LEATHER_TOP, CUSH_TOP, AO, BO, HA, HB, CW, R }, get aimGfx() { return aimGfx; }, SEGS, buildTimes,
  enter: (i = 0, kind = 'practice') => enterTable(TABLES[i], kind),
  menu: (i = 0) => tableMenu(TABLES[i]),
  G2, AI, DIFF, get opp() { return opp; }, simStat,
  /** 摆母球：把光标放到 (u, v)（局部坐标）；confirm() = 放好 */
  cursor(u, v) { G2.pu = u; G2.pv = v; },
  confirm() { if (active) confirmPlace(active); },
  match() { const t = active || TABLES[0]; return t.match ? { ...t.match, mode: t.mode, inHand: t.inHand, phase: t.phase, seq: t.seq, ai: AI.st, gphase: G2.phase, striker: G2.striker } : null; },
  setTurn(n) { const t = active; if (t && t.match) t.match.turn = n; },
  plan(diff = 'hard') { const t = active || TABLES[0]; const out = {}; const g = aiPlan(t, DIFF[diff], out); let n = 0; while (!g.next().done) n++; return { ...out, steps: n }; },
  simShot: (aim, power, ty = 0, tx = 0, elev = 0) => { const t = active || TABLES[0]; const sh = simShot(t, t.balls[0].u, t.balls[0].v, aim, power, ty, tx, elev); return { firstHit: sh.firstHit, potted: sh.potted.slice(), cue: [simT.balls[0].u, simT.balls[0].v] }; },
  inD, settle: () => active && settle(active), perimParam: (u, v) => perimParam(u, v),
  /** 当前台面让老陈想 n 次、带误差推演 n 次：统计犯规 / 进球（不改真实台面） */
  trial(diff = 'normal', n = 10) {
    const t = active || TABLES[0], D = DIFF[diff], r = { foul: 0, pot: 0, safe: 0, kinds: {} };
    for (let i = 0; i < n; i++) {
      const P = {}; const g = aiPlan(t, D, P); while (!g.next().done);
      const aimX = P.aim + gauss() * (P.kind === 'pot' ? D.sigma : D.sigma * (D.safeErr || 0.8)), powX = clamp(P.power * (1 + gauss() * D.pow), 0.04, 1);
      const sh = aiSim(t, P.u, P.v, aimX, powX, P.spin || 0), j = simJudge(t.phase, t.seq, sh);
      r.kinds[P.kind] = (r.kinds[P.kind] || 0) + 1; if (j.foul) r.foul++; else if (j.pts) r.pot++; else r.safe++;
    }
    return r;
  },
  /** 切球测试：白球在 (-1,0)、目标球在 (0,0)，撞击偏移 = cut×球径；返回目标球实际走向和理论值（度），dt = 每帧时长 */
  cutTest(cut, power = 0.4, dt = 1 / 60) {
    const S = simT.balls; for (const b of S) { b.on = false; b.fall = null; b.vu = b.vv = 0; b.slide = false; b.w = 0; }
    S[0].on = S[1].on = true; S[0].u = -1; S[0].v = 0; S[1].u = 0; S[1].v = 0;
    const aim = Math.asin(cut * DIA / 1), sp = 0.25 + Math.pow(power, 1.35) * 6.2; S[0].vu = Math.cos(aim) * sp; S[0].vv = Math.sin(aim) * sp;
    simT.shot = { firstHit: null, potted: [], offTable: [], cushions: 0, spin: 0, travel: 0, u0: -1, v0: 0 };
    SIM.on = true; let ang = null;
    for (let k = 0; k < 400 && ang == null; k++) { physics(simT, dt); if (S[1].vu || S[1].vv) ang = Math.atan2(S[1].vv, S[1].vu); }
    SIM.on = false; simT.shot = null;
    // 理论：目标球沿“接触瞬间的连心线”走；白球中心偏离线 b = sin(aim)*1，接触时连心线与 u 轴夹角 = -asin(b / DIA)
    return { got: +(ang * 180 / Math.PI).toFixed(2), want: +(-Math.asin(Math.sin(aim) * 1 / DIA) * 180 / Math.PI).toFixed(2) };
  },
  /**
   * 老陈准度测试（不改真实台面）：随机摆 n 个局面（白球 + 4 颗红球 + 彩球在置球点），
   * plan = 老陈自己想、带手感误差打的进球率；geo = 只看“合理球”（切角 ≤ 60°、两段路都 < 2 m）按几何线路 + 误差打的进球率
   */
  aiBench(diff = 'normal', n = 30, seed = 1, plan = true) {
    const t = active || TABLES[0], D = DIFF[diff], B = t.balls;
    const save = B.map((b) => [b.u, b.v, b.on, b.fall]), rule = [t.phase, t.seq, t.inHand];
    let s = seed * 7919 + 17; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const r = { n: 0, potTry: 0, potIn: 0, potFoul: 0, safe: 0, geoTry: 0, geoIn: 0 };
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      for (const b of B) { b.on = false; b.fall = null; b.vu = b.vv = 0; b.slide = false; b.w = 0; }
      for (let val = 2; val <= 7; val++) { const b = B[COLOUR_ID[val]]; b.u = SPOTS[val][0]; b.v = SPOTS[val][1]; b.on = true; }
      for (const id of [0, 1, 2, 3, 4]) {
        const b = B[id];
        for (let k = 0; k < 50; k++) { const u = (rnd() * 2 - 1) * (HA - 0.12), v = (rnd() * 2 - 1) * (HB - 0.12); if (free(t, u, v, b)) { b.u = u; b.v = v; break; } }
        b.on = true;
      }
      t.phase = 'red'; t.seq = 2; t.inHand = false; r.n++;
      const c = B[0];
      if (plan) {
        const P = {}; const g = aiPlan(t, D, P); while (!g.next().done);
        if (P.kind === 'pot') {
          r.potTry++;
          const sh = aiSim(t, P.u, P.v, P.aim + gauss() * D.sigma, clamp(P.power * (1 + gauss() * D.pow), 0.04, 1), P.spin || 0), j = simJudge('red', 2, sh);
          if (!j.foul && sh.potted.includes(P.target)) r.potIn++; else if (j.foul) r.potFoul++;
        } else r.safe++;
      }
      const cd = potCands(B, c.u, c.v, 'red', 2, 0.0016, []).find((x) => x.cosT >= 0.5 && x.d1 < 2 && x.d2 < 2);
      if (cd) {
        r.geoTry++;
        const sh = simShot(t, c.u, c.v, cd.aim + gauss() * D.sigma, clamp(potPower(cd) * (1 + gauss() * D.pow), 0.04, 1), 0), j = simJudge('red', 2, sh);
        if (!j.foul && sh.potted.includes(cd.id)) r.geoIn++;
      }
    }
    B.forEach((b, i) => { [b.u, b.v, b.on, b.fall] = save[i]; b.vu = b.vv = 0; b.slide = false; b.w = 0; });
    [t.phase, t.seq, t.inHand] = rule; renderBalls(t);
    r.planRate = r.potTry ? +(r.potIn / r.potTry).toFixed(3) : null; r.geoRate = r.geoTry ? +(r.geoIn / r.geoTry).toFixed(3) : null;
    r.ms = Math.round(performance.now() - t0);
    return r;
  },
  /**
   * 杆法实验（影子球台，不改真实台面）：o = { cue:[u,v], obj:[u,v]|null, aim, power, tx, ty, elev }
   * 返回母球 / 目标球停在哪、第一次碰撞前母球偏离出杆直线的最大横向距离（右为正）、第一次碰库后母球的出球方向（度）
   */
  lab(o) {
    const S = simT.balls; for (const b of S) { b.on = false; b.fall = null; b.vu = b.vv = 0; b.slide = false; b.w = 0; }
    const c = S[0]; c.on = true; [c.u, c.v] = o.cue;
    if (o.obj) { S[1].on = true; [S[1].u, S[1].v] = o.obj; }
    const sh = simShotObj; sh.firstHit = null; sh.potted.length = 0; sh.offTable.length = 0; sh.cushions = 0; sh.travel = 0; simT.shot = sh; simT.netCount.fill(0);
    strikeCue(c, o.aim || 0, cueSpeed(o.power ?? 0.5), o.tx || 0, o.ty || 0, o.elev || 0);
    const du = Math.cos(o.aim || 0), dv = Math.sin(o.aim || 0);
    let maxLat = 0, cushOut = null, hitAt = null, cushIn = null, hitK = -1, fwd = 0, bwd = 0;
    SIM.on = true;
    for (let k = 0; k < 1500; k++) {
      const pu = c.vu, pv = c.vv, nC = sh.cushions;
      physics(simT, 1 / 120);
      if (sh.firstHit == null && !sh.cushions) { const lat = -(c.u - o.cue[0]) * dv + (c.v - o.cue[1]) * du; if (Math.abs(lat) > Math.abs(maxLat)) maxLat = lat; }
      if (sh.firstHit != null && !hitAt) { hitAt = [c.u, c.v]; if (o.removeObj) hitK = k; }
      if (hitAt) { const ex = (c.u - hitAt[0]) * du + (c.v - hitAt[1]) * dv; if (ex > fwd) fwd = ex; if (ex < bwd) bwd = ex; }
      if (hitK >= 0 && k === hitK + 6) S[1].on = false; // 只看母球自己怎么走：目标球撞走后拿掉（免得它弹库回来又撞母球）
      if (o.trace && k % o.trace === 0 && k < o.trace * 40) (o.log = o.log || []).push([k, c.u, c.vu, c.ru, c.slide, S[1].u, S[1].vu].map((x) => (typeof x === 'number' ? +x.toFixed(3) : x)));
      if (nC === 0 && sh.cushions > 0) { cushIn = +(Math.atan2(pv, pu) * 180 / Math.PI).toFixed(1); cushOut = +(Math.atan2(c.vv, c.vu) * 180 / Math.PI).toFixed(1); }
      if (!moving(simT)) break;
    }
    SIM.on = false; simT.shot = null;
    const f = (x) => +x.toFixed(3);
    return { cue: [f(c.u), f(c.v)], obj: o.obj ? [f(S[1].u), f(S[1].v)] : null, hit: sh.firstHit, hitAt: hitAt && hitAt.map(f), after: hitAt ? f(Math.abs(bwd) > fwd ? bwd : fwd) : null, maxLat: f(maxLat), cushIn, cushOut, potted: sh.potted.slice() };
  },
  setTip: (x, y, e) => setTip(x, y, e), tip: () => ({ x: G2.tipX, y: G2.tipY, elev: G2.elev, text: spinText(), free: G2.freeMouse, shown: !!(tipUI && tipUI.shown) }),
  cueArrive, potPower, setMu: (m) => { MU_S = m; return MU_S; },
  exit: () => exitTable(),
  aimAt(id) { const t = active || TABLES[0]; const c = t.balls[0], b = t.balls[id]; t.aim = Math.atan2(b.v - c.v, b.u - c.u); return t.aim; },
  /** 直接出杆：power 0..1 */
  shoot(power = 0.5, aim) { const t = active || TABLES[0]; if (aim !== undefined) t.aim = aim; G2.power = power; G2.charging = true; shoot(t); },
  place(id, u, v) { const t = active || TABLES[0]; const b = t.balls[id]; b.u = u; b.v = v; b.on = true; b.fall = null; renderBalls(t); },
  state() { const t = active || TABLES[0]; return { phase: G2.phase, rule: t.phase, seq: t.seq, score: t.score, brk: t.brk, pen: t.pen, reds: redsLeft(t), over: t.over, aim: t.aim, cue: [t.balls[0].u, t.balls[0].v], moving: moving(t), inHand: t.inHand, mode: t.mode, scores: t.match && t.match.scores.slice(), turn: t.match && t.match.turn, ai: AI.st, placeOk: G2.placeOk }; },
  rack: () => { const t = active || TABLES[0]; rack(t); updateScoreboard(t); },
  l2w, w2l, fpPose: () => { fpPose(active || TABLES[0], _fpP, _fpL); return _fpP.toArray(); },
  /** 老陈在 i 号台 (u, v) 朝 aim 打：站位 + 器材 */
  gear(i = 0, u = 0, v = 0, aim = 0) {
    const t = TABLES[i], st = solveGear(t, u, v, aim, opp && opp.rig ? opp.rig.off : DEF_OFF, {});
    const f = (x) => +(+x).toFixed(3);
    return { cue: st.gear.cue, rest: st.gear.rest, tilt: st.tilt, blocked: st.blocked, gripS0: f(st.gripS0), gripS: f(st.gripS), Lc: st.Lc, Lr: st.Lr, root: [f(st.root.x), f(st.root.z)] };
  },
  /** 4 张台、贴着每条边 / 每个角的白球位置 × nAim 个方向：器材分布、被挡次数、杆 / 架杆够不够长 */
  gearSweep(nAim = 16) {
    const off = opp && opp.rig ? opp.rig.off : DEF_OFF, r = { n: 0, cue: {}, rest: {}, tilt: [0, 0, 0], blocked: 0, blockedBy: {}, gripShort: 0, gripShortMax: 0, restIn: 0, buttMax: 0, restOutMax: 0, ms: 0 };
    const pos = [];
    for (const u of [-HA + 0.03, -HA + 0.25, -0.9, 0, 0.9, HA - 0.25, HA - 0.03]) for (const v of [-HB + 0.03, -HB + 0.25, 0, HB - 0.25, HB - 0.03]) pos.push([u, v]);
    const t0 = performance.now();
    for (const t of TABLES) for (const [u, v] of pos) for (let k = 0; k < nAim; k++) {
      const aim = k / nAim * Math.PI * 2;
      if (!canReach(u, v, aim)) { r.unreach = (r.unreach || 0) + 1; continue; } // 人机不打这种杆
      const st = solveGear(t, u, v, aim, off, {});
      r.n++; r.cue[st.gear.cue] = (r.cue[st.gear.cue] || 0) + 1; r.rest[st.gear.rest || '-'] = (r.rest[st.gear.rest || '-'] || 0) + 1; r.tilt[st.tilt]++;
      if (st.blocked) { r.blocked++; r.blockedBy[st.blocked] = (r.blockedBy[st.blocked] || 0) + 1; }
      if (st.gripS < st.gripS0 - 1e-3) { r.gripShort++; r.gripShortMax = Math.max(r.gripShortMax, st.gripS0 - st.gripS); }
      r.buttMax = Math.max(r.buttMax, st.Lc - (st.gripS - R));
      if (st.rest) {
        _gC.copy(st.restH); _gC.y += REST_AX; const d = st.restB.distanceTo(_gC);
        if (d > st.Lr - 0.121) r.restIn++;
        r.restOutMax = Math.max(r.restOutMax, st.Lr - d);
      }
    }
    r.ms = Math.round(performance.now() - t0);
    for (const k of ['gripShortMax', 'buttMax', 'restOutMax']) r[k] = +r[k].toFixed(3);
    return r;
  },
  /** 俯到底的最终姿势（gearSweep 的所有位置）：杆轴 / 架杆轴有没有碰到自己这张台（r = 杆身半径余量） */
  /**
   * 俯到底的最终姿势（gearSweep 的所有位置 × nAim 个方向 × 三种击球点）：杆身 / 架杆杆身离自己这张台的真实顶面（tableTop，
   * 和库边、台边、皮革网格一致）最近多少。杆按出杆那一瞬间（杆头贴着白球，最粗的那一截离台边最近）、真实半径，
   * 横截面取五个点；离台面不到 margin 算碰。tipSkip = 杆头那一截不查（米）。spins = 想要的击球点（贴库时会被抬高）
   */
  finalClip(nAim = 16, margin = 0.003, tipSkip = 0, spins = [0, -0.6, 0.6]) {
    const off = opp && opp.rig ? opp.rig.off : DEF_OFF, out = { n: 0, cue: 0, rest: 0, minCue: 9, minRest: 9, cueAt: [], restAt: [], maxElev: 0, maxTy: -9, lifted: 0 };
    const pos = [];
    for (const u of [-HA + 0.03, -HA + 0.25, -0.9, 0, 0.9, HA - 0.25, HA - 0.03]) for (const v of [-HB + 0.03, -HB + 0.25, 0, HB - 0.25, HB - 0.03]) pos.push([u, v]);
    const P = new V3(), lat = new V3(), st = {};
    const gearR = (kind, x) => {
      if (kind === 'long') { const f = 1 - x / LONG_LEN; return x < 0.0366 ? 0.0049 : f < 0.35 ? 0.0168 - f * 0.005 : 0.015 - (f - 0.35) / 0.65 * 0.0101; }
      if (x > CUE_LEN) return 0.0149;
      const f = 1 - x / CUE_LEN; return x < 0.0218 ? 0.0049 : f < 0.4 ? 0.0148 - f * 0.004 : 0.0132 - (f - 0.4) / 0.6 * 0.0084;
    };
    // 一根轴（A 起、方向 d、长 len、半径函数 rf）离台面最近多少
    const axisClear = (t, A, d, s0, len, rf) => {
      lat.set(-d.z, 0, d.x); const ll = Math.hypot(lat.x, lat.z) || 1; lat.multiplyScalar(1 / ll);
      let m = 9, at = 0;
      for (let s = s0; s <= len; s += s < 0.6 ? 0.004 : 0.02) {
        P.copy(A).addScaledVector(d, s); const rr = rf(s);
        for (const [l, dep] of PROF_L) {
          const x = P.x + lat.x * l * rr, z = P.z + lat.z * l * rr, [u, v] = w2l(t, x, z), tp = tableTop(u, v);
          if (tp < 0) continue;
          const c = P.y - dep * rr - tp; if (c < m) { m = c; at = s; }
        }
      }
      return [m, at];
    };
    const D = new V3(), A = new V3();
    for (const t of TABLES) for (const [u, v] of pos) for (let k = 0; k < nAim; k++) for (const sp of spins) {
      const aim = k / nAim * Math.PI * 2;
      if (!canReach(u, v, aim)) continue;
      st.wantTy = sp; solveGear(t, u, v, aim, off, st); out.n++;
      out.maxElev = Math.max(out.maxElev, st.elev); out.maxTy = Math.max(out.maxTy, st.ty); if (st.ty > sp + 1e-3) out.lifted++;
      // 杆头 → 杆尾：杆头在 cueAxisPoint(R) 上方 Δ
      const ce = Math.cos(st.elev), se = Math.sin(st.elev); D.set(-st.fwd.x * ce, se, -st.fwd.z * ce);
      cueAxisPoint(st, R, A); A.y += st.ty * R * 0.85 * ce;
      const kind = st.gear.cue, [mc, sc] = axisClear(t, A, D, tipSkip, st.Lc, (x) => gearR(kind, x));
      out.minCue = Math.min(out.minCue, mc);
      if (mc < margin) { out.cue++; if (out.cueAt.length < 8) out.cueAt.push([t.idx, +u.toFixed(2), +v.toFixed(2), +aim.toFixed(2), sp, st.rest ? 'rest' : 'hand', +sc.toFixed(3), +(mc * 1000).toFixed(1)]); }
      if (st.rest) {
        A.copy(st.restH); A.y += REST_AX; D.subVectors(st.restB, A).normalize();
        const [mr, sr] = axisClear(t, A, D, 0.03, st.Lr, (x) => 0.0085 + 0.0025 * x / st.Lr);
        out.minRest = Math.min(out.minRest, mr);
        if (mr < margin) { out.rest++; if (out.restAt.length < 8) out.restAt.push([t.idx, +u.toFixed(2), +v.toFixed(2), +aim.toFixed(2), +sr.toFixed(3), +(mr * 1000).toFixed(1)]); }
      }
    }
    out.minCue = +(out.minCue * 1000).toFixed(1); out.minRest = +(out.minRest * 1000).toFixed(1); out.maxElev = +(out.maxElev * 180 / Math.PI).toFixed(1); out.maxTy = +out.maxTy.toFixed(2);
    return out;
  },
  /** 老陈手里现在摆出来的杆 / 架杆离他那张台真实顶面最近多少（毫米；杆身按最粗 16.8 mm、架杆 11 mm 算，偏保守） */
  liveClear() {
    const o = opp; if (!o) return null; const t = o.stTbl || o.tbl; if (!t) return null;
    const out = {}, P = new V3(), lat = new V3();
    for (const [name, F, z, len] of test.pieces()) {
      const r = name.startsWith('rest') ? 0.011 : 0.0168; let m = 9;
      lat.set(-z.z, 0, z.x); const ll = Math.hypot(lat.x, lat.z); if (ll > 1e-6) lat.multiplyScalar(1 / ll);
      for (let s = name.startsWith('rest') ? 0.03 : 0; s <= len; s += 0.01) {
        P.copy(F).addScaledVector(z, -s);
        const rr = name.startsWith('rest') ? r : Math.min(r, shaftR(s));
        for (const [l, dep] of PROF_L) { const [u, v] = w2l(t, P.x + lat.x * l * rr, P.z + lat.z * l * rr), tp = tableTop(u, v); if (tp > 0) m = Math.min(m, P.y - dep * rr - tp); }
      }
      out[name] = +(m * 1000).toFixed(1);
    }
    return out;
  },
  /** 老陈在 i 号台 (u, v) 朝 aim、想打 spin 时的完整站位（局部坐标）：仰角、击球点、桥手 / 架杆 */
  stance(i = 0, u = 0, v = 0, aim = 0, spin = 0) {
    const t = TABLES[i], st = { wantTy: spin }; solveGear(t, u, v, aim, opp && opp.rig ? opp.rig.off : DEF_OFF, st);
    const L = (p) => p && [...w2l(t, p.x, p.z).map((x) => +x.toFixed(3)), +(p.y - BED).toFixed(4)];
    return { reachL: st.reachL && +st.reachL.toFixed(3), reachL2: st.reachL2 && +st.reachL2.toFixed(3), reachFix: st.reachFix, arm: opp && opp.rig ? +(opp.rig.off.arm || 0).toFixed(3) : 0, gear: st.gear, rest: st.rest, elevDeg: +(st.elev * 180 / Math.PI).toFixed(2), ty: +st.ty.toFixed(3), cueD: +(st.cueD * 1000).toFixed(1), sb: +st.sb.toFixed(3), Lr: st.Lr, restH: L(st.restH), restB: L(st.restB), bridgeW: L(st.bridgeW), palm: L(st.palm), headY: +st.headY.toFixed(3), root: L(st.root), tilt: st.tilt, blocked: st.blocked };
  },
  /** 校验 tableTop：从上往下打射线到真实的库边 / 台边 / 皮革网格上，比一比（tableTop 应该 ≥ 网格、高出不多） */
  topCheck(n = 4000, seed = 5) {
    const t = TABLES[0], rc = new THREE.Raycaster(), mats = [M.cushion, M.mahogany, M.leather, M.cloth];
    const meshes = (batchMeshes[''] || []).filter((m) => mats.includes(m.material));
    let s = seed * 7919 + 1; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const out = { n: 0, under: 0, worstUnder: 0, over: 0, meanOver: 0, at: [] };
    const o = new V3(), dn = new V3(0, -1, 0);
    for (let i = 0; i < n; i++) {
      // 多在台边一圈采样（库边 / 台边 / 袋角）
      const side = rnd() < 0.5, a = (rnd() * 2 - 1);
      let u, v;
      if (side) { u = a * (AO + 0.01); v = (rnd() < 0.5 ? -1 : 1) * (HB - 0.02 + rnd() * (BO - HB + 0.04)); } else { v = a * (BO + 0.01); u = (rnd() < 0.5 ? -1 : 1) * (HA - 0.02 + rnd() * (AO - HA + 0.04)); }
      l2w(t, u, v, 1.2, o); rc.set(o, dn); rc.far = 1.2 - 0.7;
      const h = rc.intersectObjects(meshes, false)[0];
      const mesh = h ? h.point.y : -1, top = tableTop(u, v);
      if (mesh < BED - 0.001 && top < 0) continue;
      if (mesh < 0) { out.noHit = (out.noHit || 0) + 1; if (top > BED + 0.001) out.noHitTop = (out.noHitTop || 0) + 1; continue; } // 袋口（射线穿过袋孔）
      out.n++;
      if (top < 0) { out.outside = (out.outside || 0) + 1; if ((out.outAt = out.outAt || []).length < 6) out.outAt.push([+u.toFixed(3), +v.toFixed(3), +(mesh - BED).toFixed(4)]); continue; }
      if (top - mesh > 0.002 && (out.overAt = out.overAt || []).length < 10) out.overAt.push([+u.toFixed(3), +v.toFixed(3), +(mesh - BED).toFixed(4), +(top - BED).toFixed(4)]);
      const d = top - mesh;
      if (d < -0.0005) { out.under++; out.worstUnder = Math.min(out.worstUnder, d); if (out.at.length < 8) out.at.push([+u.toFixed(3), +v.toFixed(3), +(mesh - BED).toFixed(4), +(top - BED).toFixed(4)]); }
      else { out.meanOver += d; if (d > 0.002) out.over++; }
    }
    out.meanOver = +(out.meanOver / Math.max(1, out.n - out.under) * 1000).toFixed(2); out.worstUnder = +(out.worstUnder * 1000).toFixed(1);
    return out;
  },
  /** 袋口一圈（皮革包边内外沿）细网格（step 米）：真实网格比 tableTop 高出 0.5 mm 以上的点数 / 最多高多少（毫米） */
  topGrid(ti = 0, step = 0.001, pk = [0, 1, 2, 3, 4, 5]) {
    const t = TABLES[ti], rc = new THREE.Raycaster(), mats = [M.cushion, M.mahogany, M.leather, M.cloth];
    const meshes = (batchMeshes[''] || []).filter((m) => mats.includes(m.material));
    const o = new V3(), dn = new V3(0, -1, 0), out = { n: 0, under: 0, worst: 0, at: [] };
    for (const i of pk) {
      const p = POCKETS[i], R0 = p.hr + 0.075;
      for (let du = -R0; du <= R0; du += step) for (let dv = -R0; dv <= R0; dv += step) {
        const u = p.hole[0] + du, v = p.hole[1] + dv, d = Math.hypot(du, dv); if (d > R0 || d < p.hr - 0.02) continue;
        const top = tableTop(u, v); l2w(t, u, v, 1.2, o); rc.set(o, dn); rc.far = 0.5;
        const h = rc.intersectObjects(meshes, false)[0]; if (!h) continue;
        out.n++; const df = h.point.y - Math.max(top, BED - 0.5);
        if (top < 0 ? h.point.y > BED - 0.01 : df > 0.0005) { out.under++; if (df > out.worst) out.worst = df; if (out.at.length < 8) out.at.push([i, +u.toFixed(4), +v.toFixed(4), +(h.point.y - BED).toFixed(4), +(top - BED).toFixed(4)]); }
      }
    }
    out.worst = +(out.worst * 1000).toFixed(2);
    return out;
  },
  /**
   * 校验 tableTop（整张台、按真实三角形）：把 ti 号台的库边 / 台边 / 皮革三角形光栅化成 step 米的高度场（每格取最高），
   * 和 tableTop 比：网格比模型高出 0.5 mm 以上的格子数 / 最多高多少（毫米）；袋孔里低于台呢的不算（杆不会到那里）
   */
  topRaster(ti = 0, step = 0.001, all = false) {
    const t = TABLES[ti], mats = [M.cushion, M.mahogany, M.leather];
    let meshes = (batchMeshes[''] || []).filter((m) => mats.includes(m.material));
    if (all) { meshes = []; scene.traverse((m) => { if (m.isMesh && !m.isInstancedMesh && !m.isSkinnedMesh && m.geometry && m.geometry.attributes.position && !m.userData.ball) meshes.push(m); }); }
    const U0 = -(AO + 0.03), V0 = -(BO + RAIL_BULGE + 0.06), NU = Math.ceil(-2 * U0 / step), NV = Math.ceil(-2 * V0 / step);
    const H = new Float32Array(NU * NV).fill(-1), W = all ? new Int32Array(NU * NV) : null; let mi = -1;
    const a = new V3(), b = new V3(), c = new V3();
    for (const m of meshes) {
      mi++;
      const pa = m.geometry.attributes.position, ix = m.geometry.index, n = ix ? ix.count : pa.count;
      m.updateMatrixWorld();
      for (let i = 0; i < n; i += 3) {
        const i0 = ix ? ix.getX(i) : i, i1 = ix ? ix.getX(i + 1) : i + 1, i2 = ix ? ix.getX(i + 2) : i + 2;
        a.fromBufferAttribute(pa, i0).applyMatrix4(m.matrixWorld); b.fromBufferAttribute(pa, i1).applyMatrix4(m.matrixWorld); c.fromBufferAttribute(pa, i2).applyMatrix4(m.matrixWorld);
        if (Math.max(a.y, b.y, c.y) < BED + 0.0005) continue;
        const [au, av] = w2l(t, a.x, a.z), [bu, bv] = w2l(t, b.x, b.z), [cu, cv] = w2l(t, c.x, c.z);
        if (Math.max(au, bu, cu) < U0 || Math.min(au, bu, cu) > -U0 || Math.max(av, bv, cv) < V0 || Math.min(av, bv, cv) > -V0) continue;
        const det = (bv - cv) * (au - cu) + (cu - bu) * (av - cv); if (Math.abs(det) < 1e-12) continue;
        const i0u = Math.max(0, Math.floor((Math.min(au, bu, cu) - U0) / step)), i1u = Math.min(NU - 1, Math.ceil((Math.max(au, bu, cu) - U0) / step));
        const i0v = Math.max(0, Math.floor((Math.min(av, bv, cv) - V0) / step)), i1v = Math.min(NV - 1, Math.ceil((Math.max(av, bv, cv) - V0) / step));
        for (let iu = i0u; iu <= i1u; iu++) for (let iv = i0v; iv <= i1v; iv++) {
          const u = U0 + (iu + 0.5) * step, v = V0 + (iv + 0.5) * step;
          const l1 = ((bv - cv) * (u - cu) + (cu - bu) * (v - cv)) / det, l2 = ((cv - av) * (u - cu) + (au - cu) * (v - cv)) / det, l3 = 1 - l1 - l2;
          if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
          const y = l1 * a.y + l2 * b.y + l3 * c.y, k = iu * NV + iv; if (y > H[k] && y < BED + 0.09) { H[k] = y; if (all) W[k] = mi; }
        }
      }
    }
    const out = { cells: 0, under: 0, worst: 0, area: 0, at: [], over: 0, meanOver: 0 };
    for (let iu = 0; iu < NU; iu++) for (let iv = 0; iv < NV; iv++) {
      const h = H[iu * NV + iv]; if (h < BED + 0.0005) continue;
      const u = U0 + (iu + 0.5) * step, v = V0 + (iv + 0.5) * step, top = tableTop(u, v); out.cells++;
      const d = h - (top < 0 ? -1 : top);
      if (d > 0.0005) { out.under++; if (d > out.worst) out.worst = d; if (out.at.length < 10) out.at.push([+u.toFixed(4), +v.toFixed(4), +((h - BED) * 1000).toFixed(1), top < 0 ? -1 : +((top - BED) * 1000).toFixed(1), all ? (meshes[W[iu * NV + iv]].name || meshes[W[iu * NV + iv]].material.name || W[iu * NV + iv]) : '']); }
      else { out.meanOver -= d; out.over++; }
    }
    out.worst = +(out.worst * 1000).toFixed(2); out.area = +(out.under * step * step * 1e6).toFixed(1); out.meanOver = +(out.meanOver / Math.max(1, out.over) * 1000).toFixed(2);
    return out;
  },
  /** 袋角皮革的真实外沿（三角形光栅化，step 米）：比 RAIL_TOP 高的格子离袋口中心最远超出 hr + w 多少（米，按每个袋） */
  leatherEdge(ti = 0, step = 0.0005) {
    const t = TABLES[ti], meshes = (batchMeshes[''] || []).filter((m) => m.material === M.leather), a = new V3(), b = new V3(), c = new V3();
    const out = POCKETS.map(() => ({ over: -1, at: null, inner: 9 }));
    for (const m of meshes) {
      const pa = m.geometry.attributes.position, ix = m.geometry.index, n = ix ? ix.count : pa.count;
      for (let i = 0; i < n; i += 3) {
        a.fromBufferAttribute(pa, ix ? ix.getX(i) : i).applyMatrix4(m.matrixWorld); b.fromBufferAttribute(pa, ix ? ix.getX(i + 1) : i + 1).applyMatrix4(m.matrixWorld); c.fromBufferAttribute(pa, ix ? ix.getX(i + 2) : i + 2).applyMatrix4(m.matrixWorld);
        const [au, av] = w2l(t, a.x, a.z), [bu, bv] = w2l(t, b.x, b.z), [cu, cv] = w2l(t, c.x, c.z);
        if (Math.abs(au) > AO + 0.05 || Math.abs(av) > BO + 0.1) continue;
        const det = (bv - cv) * (au - cu) + (cu - bu) * (av - cv); if (Math.abs(det) < 1e-12) continue;
        for (let u = Math.floor(Math.min(au, bu, cu) / step) * step; u <= Math.max(au, bu, cu); u += step) for (let v = Math.floor(Math.min(av, bv, cv) / step) * step; v <= Math.max(av, bv, cv); v += step) {
          const l1 = ((bv - cv) * (u - cu) + (cu - bu) * (v - cv)) / det, l2 = ((cv - av) * (u - cu) + (au - cu) * (v - cv)) / det, l3 = 1 - l1 - l2;
          if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
          const y = l1 * a.y + l2 * b.y + l3 * c.y; if (y < RAIL_TOP + 0.0005) continue;
          for (let pi = 0; pi < 6; pi++) {
            const p = POCKETS[pi], dx = u - p.hole[0], dy = v - p.hole[1], d = Math.hypot(dx, dy); if (d > p.hr + 0.08) continue;
            const span = p.corner ? POCKETS[3].span : POCKETS[5].span, W = p.corner ? 0.04 : 0.034;
            let da = Math.atan2(dy, dx) - POCKET_A[pi]; while (da > Math.PI) da -= Math.PI * 2; while (da < -Math.PI) da += Math.PI * 2;
            const k = clamp(da / span + 0.5, 0, 1), w = W * (0.35 + 0.65 * Math.pow(Math.sin(Math.PI * k), 0.45)), o = out[pi];
            const ex = d - (p.hr + w); if (ex > o.over) { o.over = ex; o.at = [+u.toFixed(4), +v.toFixed(4), +((y - BED) * 1000).toFixed(1), +da.toFixed(3), +(span / 2 + 0.1).toFixed(3)]; }
            o.inner = Math.min(o.inner, d - p.hr);
            if (Math.abs(da) > span / 2 + 0.1 && tableTop(u, v) < y - 0.0005) { o.angOut = (o.angOut || 0) + 1; if (!o.angAt) o.angAt = [+u.toFixed(4), +v.toFixed(4), +((y - BED) * 1000).toFixed(1), +((tableTop(u, v) - BED) * 1000).toFixed(1), +da.toFixed(3)]; }
          }
        }
      }
    }
    return out.map((o) => ({ over: +(o.over * 1000).toFixed(2), inner: +(o.inner * 1000).toFixed(1), at: o.at, angOut: o.angOut || 0, angAt: o.angAt }));
  },
  /** 老陈手里的器材 / 正在做的动作 */
  oppGear() {
    const o = opp; if (!o) return null;
    return { held: { ...o.held }, borrow: o.borrow && { t: o.borrow.t.idx, sv: o.borrow.sv }, act: o.act && { act: o.act.act, T: +o.act.T.toFixed(2), beta: +o.act.beta.toFixed(2) }, legs: o.legs.map((l) => l.type + (l.act ? ':' + l.act : '')), lift: +o.lift.toFixed(3), extOn: o.extOn, need: o.need, ready: o.ready, w: o.rig ? +o.rig.w.toFixed(2) : null };
  },
  /** 老陈手里 / 动作中的器材（按真实摆出来的网格）：[名字, 前端杆轴点, 朝前的单位向量, 长度] */
  pieces() {
    const o = opp; if (!o) return [];
    const b = o.borrow, m = new THREE.Matrix4(), p = new V3(), q = new THREE.Quaternion(), s = new V3(), pieces = [];
    const add = (name, P, len) => pieces.push([name, P.p.clone(), new V3(0, 0, 1).applyQuaternion(P.q), len]);
    if (o.held.cue === 'cue' || o.held.cue === 'ext' || (o.act && o.act.piece === 'cue')) add('cue', { p: o.cueW.position, q: o.cueW.quaternion }, CUE_LEN + (o.extOn ? EXT_LEN : 0));
    if (b) for (const k of ['longB', 'restS', 'restL', 'ext']) {
      if (!((k === 'longB' && (o.held.cue === 'long' || (o.act && o.act.piece === k))) || (k === o.held.rest) || (o.act && o.act.piece === k))) continue;
      if (k === 'ext' && o.extOn && !(o.act && o.act.piece === k)) continue; // 拧在杆尾上的算在杆里
      GEARI[k].getMatrixAt(b.si, m); m.decompose(p, q, s);
      if (k === 'restS' || k === 'restL') p.addScaledVector(new V3(0, 1, 0).applyQuaternion(q), REST_AX); // 架杆：杆轴在架头原点上方
      add(k, { p: p.clone(), q: q.clone() }, PIECE_LEN[k]);
    }
    return pieces;
  },
  /** 所有器材的缩放（应全是 1）+ 老陈手里 / 动作中的器材有没有穿进东西（墙、别的台、椅子、灯罩、地板、玩家） */
  clip() {
    const o = opp; if (!o) return null;
    const out = { scale: [], hits: [] }, m = new THREE.Matrix4(), p = new V3(), q = new THREE.Quaternion(), s = new V3();
    for (const k in GEARI) for (let i = 0; i < GEARI[k].count; i++) { GEARI[k].getMatrixAt(i, m); m.decompose(p, q, s); if (Math.abs(s.x - 1) + Math.abs(s.y - 1) + Math.abs(s.z - 1) > 1e-4) out.scale.push(k + i); }
    if (Math.abs(o.cueW.scale.z - 1) > 1e-4) out.scale.push('cueW');
    if (cueWorld && Math.abs(cueWorld.scale.z - 1) > 1e-4) out.scale.push('cueWorld');
    const bent = o.rig && o.rig.w > 0.01, tb = o.stTbl || o.tbl;
    const pieces = test.pieces();
    const cols = world.colliders.filter((c) => c.min.x < 1e8 && c !== o.mc.box && c !== o.homeBox && c !== o.gearBox);
    for (const [name, P0, z, len] of pieces) {
      for (let d = 0.02; d <= len; d += 0.05) {
        p.copy(P0).addScaledVector(z, -d);
        let why = '';
        if (p.y < -0.005) why = 'floor';
        else if (!inRoom(p.x, p.z, 0)) why = 'wall';
        else if (p.y > POOL_SOFFIT.y - 0.14 && Math.abs(p.x) < POOL_SOFFIT.x2) why = 'ceiling';
        else {
          for (const c of cols) {
            if (p.x < c.min.x || p.x > c.max.x || p.z < c.min.z || p.z > c.max.z || p.y < c.min.y || p.y > c.max.y) continue;
            const own = TABLES.find((T) => Math.abs(c.min.x - (T.cx - BO)) < 0.02 && Math.abs(c.max.z - (T.cz + AO)) < 0.02);
            if (own && bent && own === tb) continue; // 俯身时杆本来就架在这张台上
            if (own) {
              // 球台的真实外形：台边顶面以上是空的；台边以下的裙板比外框往里收 1.4 cm
              const [lu, lv] = w2l(own, p.x, p.z), ins = (p.y < 0.83 ? 0.014 : 0) + 0.004; // 4 mm 以内算擦边
              if (p.y > RAIL_TOP + 0.003 || Math.abs(lu) > AO - ins || Math.abs(lv) > BO - ins) continue;
              { const cu = Math.abs(lu) - TT_CU, cv = Math.abs(lv) - TT_CV; if (p.y >= 0.83 && cu > 0 && cv > 0 && Math.hypot(cu, cv) > TT_RO + 0.008 - ins) continue; } // 台框四个角是圆角（网格最外到圆角半径 + 8 mm）
            }
            why = own ? 'table' + own.idx : 'collider'; break;
          }
          if (!why) for (const T of TABLES) { const [u, v] = w2l(T, p.x, p.z); if (Math.abs(u) < 1.535 && Math.abs(v) < 0.365 && p.y > CANOPY_Y - 0.01 && p.y < CANOPY_Y + 0.14) why = 'canopy' + T.idx; }
          if (!why && avatar && getMode() === 'snooker' && avatar.root.visible) { const ap = avatar.root.position; if (Math.hypot(p.x - ap.x, p.z - ap.z) < 0.22 && p.y < 1.75) why = 'player'; }
        }
        if (why) { out.hits.push(`${name}@${d.toFixed(2)}:${why}`); out.at = out.at || [p.x, p.y, p.z].map((x) => +x.toFixed(3)); break; }
      }
    }
    return out;
  },
  /** 老陈的一杆：直接让他按这个白球位置 / 方向走过去（换器材）、俯身（测试器材流程用；不出杆） */
  oppStance(i, u, v, aim) { const t = TABLES[i]; if (!opp) return; opp.base[0] = u; opp.base[1] = v; opp.base[2] = aim; opp.cueing = false; oppGoStance(t, u, v, aim, () => { opp.cueing = true; }); },
  oppWait(i = 0) { if (opp) oppToWait(TABLES[i], 0); },
  oppHome() { if (opp) oppGoHome(); },
};
window.__snooker = test;

// ============================================================
//  player.js —— 主角：行走 / 跳 / 游泳 / 镜头 / 互动提示 / 动作衔接
//
//  区域模块用到的接口（都在 actions 里）：
//    await actions.sitAt({ seat: V3(坐垫中心，y=坐垫表面高度), yaw: 面朝方向, approach?: V3(先走到这里), pose?: 'sit'|'sitHigh' })
//    await actions.standUp({ to?: V3(站起来后站的位置) })          → 回到 walk 模式
//    await actions.lieOn({ pos: V3(床面中心，y=床面高度), yaw: 脚朝向 })
//    await actions.getUp({ to: V3 })
//    await actions.walkTo(V3, { yaw?, speed? })                    自动走过去（带走路动画）
//    await actions.playOnce('drink'|'eat'|'wave'|..., 秒)           播放一次动作
//    actions.setPose('armsOut' 等)                                   切换循环动作
//    actions.setCam(fn(dt) | null)                                   忙碌时自定义镜头；null = 默认跟随
//    actions.busy(onKey?)                                            锁住操作（进入 busy 模式）
//    actions.teleport(V3, yaw)
//  player.pos / player.yaw / player.inWater / avatar.root
// ============================================================
import {
  THREE, V3, scene, camera, world, clamp, lerp, damp, registerMode, setMode, getMode, groundAt, raycaster,
  smoothCam, snapCam, camLook, onUpdate, easeInOut, IS_TOUCH,
} from './core.js';
import { keys, readMove, input } from './input.js';
import { setPrompt, check, toast, setLocation, setBuffs, promptState } from './ui.js';
import { sfx, setAmbience } from './audio.js';
import { createAvatar, calibration } from './avatar.js';
/** 骨骼角色的姿势校准（坐/躺/游泳时骨盆、头相对根节点的位置）；程序化角色返回 null */
function cal(kind) { const c = calibration(); return c && avatar && avatar.kind === 'skinned' ? c[kind] : null; }
function rotXZ(v, yaw) { const c = Math.cos(yaw), s = Math.sin(yaw); return new V3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c); }
import { POOL, ROOMS } from './layout.js';

export const SPAWN = new V3(-2, 5, -27.5);
export const player = { pos: SPAWN.clone(), vel: new V3(), yaw: 0, onGround: true, inWater: false, wasWater: false, swimTime: 0, airTime: 0 };
export const buffs = { speed: 0, jump: 0 };
export const cam = { yaw: Math.PI, pitch: 0.3, dist: 5.2, cur: 5.2 };

let shirtMat = null;
export let avatar = null;
export function initPlayer(opts = {}) {
  avatar = createAvatar({ shirtMat: opts.shirtMat, shirtTex: opts.shirtTex, shirt: 0x1aa0a6, pants: 0xe9dcc0, hair: 0x1f1510, hairStyle: 'SimpleParted', glasses: true, skin: 0xf2c9a0, shoes: 0xff6b4a, ...opts });
  scene.add(avatar.root);
  avatar.root.position.copy(player.pos);
  return avatar;
}
export function setAvatar(a) { if (avatar) scene.remove(avatar.root); avatar = a; scene.add(a.root); a.root.position.copy(player.pos); }

// ---------- 碰撞 ----------
export function collide(p, radius, footY, headY) {
  for (const b of world.colliders) {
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
export const inPoolRect = (p) => p.x > POOL.x1 && p.x < POOL.x2 && p.z > POOL.z1 && p.z < POOL.z2;
export const inPool = (p) => inPoolRect(p) && p.y > 3 && p.y < POOL.water - 0.45;

// ---------- 镜头遮挡射线（加速版，结果和 raycaster.intersectObjects(camBlockers) 一样） ----------
// 挡镜头的墙 / 楼板 / 船壳有两万多个三角形，原来每帧 3 条射线要把大网格的三角形全测一遍（手机上要好几毫秒）。
// 这里把每个网格的三角形转成世界坐标、每 32 个一组算包围盒，射线只测碰得到的组；网格动了 / 改了顶点就重建。
const CAM_CH = 32;
const camCache = new WeakMap();
const _ta = new V3(), _tb = new V3(), _tc = new V3(), _tp = new V3(), _tv = new V3(), _tn = new THREE.Matrix3();
function sameMat(a, e) { for (let i = 0; i < 16; i++) if (a[i] !== e[i]) return false; return true; }
function camData(m) {
  const g = m.geometry, pa = g && g.attributes.position;
  if (!pa) return null;
  let d = camCache.get(m);
  const iv = g.index ? g.index.version : -1;
  if (d && d.geo === g && d.pa === pa && d.pv === pa.version && d.iv === iv && sameMat(d.mw, m.matrixWorld.elements)) return d;
  const idx = g.index, n = idx ? idx.count : pa.count, nt = Math.floor(n / 3);
  const tris = new Float32Array(nt * 9), nc = Math.ceil(nt / CAM_CH), boxes = new Float32Array(nc * 6);
  const mw = m.matrixWorld, flip = mw.determinant() < 0;
  for (let t = 0; t < nt; t++) {
    const a = idx ? idx.getX(t * 3) : t * 3, b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    _ta.fromBufferAttribute(pa, a).applyMatrix4(mw); _tb.fromBufferAttribute(pa, flip ? c : b).applyMatrix4(mw); _tc.fromBufferAttribute(pa, flip ? b : c).applyMatrix4(mw);
    _ta.toArray(tris, t * 9); _tb.toArray(tris, t * 9 + 3); _tc.toArray(tris, t * 9 + 6);
  }
  for (let k = 0; k < nc; k++) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let t = k * CAM_CH; t < Math.min(nt, (k + 1) * CAM_CH); t++) for (let v = 0; v < 3; v++) {
      const o = t * 9 + v * 3, x = tris[o], y = tris[o + 1], z = tris[o + 2];
      if (x < x0) x0 = x; if (y < y0) y0 = y; if (z < z0) z0 = z; if (x > x1) x1 = x; if (y > y1) y1 = y; if (z > z1) z1 = z;
    }
    boxes[k * 6] = x0; boxes[k * 6 + 1] = y0; boxes[k * 6 + 2] = z0; boxes[k * 6 + 3] = x1; boxes[k * 6 + 4] = y1; boxes[k * 6 + 5] = z1;
  }
  d = { geo: g, pa, pv: pa.version, iv, mw: Float64Array.from(mw.elements), tris, boxes, nt, nc };
  camCache.set(m, d);
  return d;
}
/** 线段 [0, far] 和轴对齐盒子相交（slab 法） */
function segBox(o, inv, far, b, k) {
  let t0 = 0, t1 = far;
  for (let a = 0; a < 3; a++) {
    const lo = (b[k + a] - o[a]) * inv[a], hi = (b[k + 3 + a] - o[a]) * inv[a];
    const n = lo < hi ? lo : hi, f = lo < hi ? hi : lo;
    if (n > t0) t0 = n; if (f < t1) t1 = f;
    if (t0 > t1) return false;
  }
  return true;
}
const _ro = [0, 0, 0], _rinv = [0, 0, 0];
/** 从 origin 沿 dir（单位向量）到 far，最近的挡镜头距离；没有返回 Infinity */
function camRayDist(origin, dir, far) {
  raycaster.set(origin, dir); raycaster.far = far;
  const ray = raycaster.ray;
  _ro[0] = origin.x; _ro[1] = origin.y; _ro[2] = origin.z;
  _rinv[0] = 1 / dir.x; _rinv[1] = 1 / dir.y; _rinv[2] = 1 / dir.z;
  let best = Infinity;
  for (const m of world.camBlockers) {
    if (!m.layers.test(raycaster.layers)) continue;
    if (!m.isMesh || m.isInstancedMesh || m.isSkinnedMesh || Array.isArray(m.material) || (m.geometry.morphAttributes && m.geometry.morphAttributes.position)) {
      const h = raycaster.intersectObject(m, false); if (h.length && h[0].distance < best) best = h[0].distance; continue;
    }
    const d = camData(m); if (!d) continue;
    const side = m.material.side, cull = side === THREE.FrontSide, back = side === THREE.BackSide;
    const { tris, boxes } = d;
    for (let k = 0; k < d.nc; k++) {
      if (!segBox(_ro, _rinv, Math.min(far, best), boxes, k * 6)) continue;
      for (let t = k * CAM_CH, te = Math.min(d.nt, (k + 1) * CAM_CH); t < te; t++) {
        _ta.fromArray(tris, t * 9); _tb.fromArray(tris, t * 9 + 3); _tc.fromArray(tris, t * 9 + 6);
        const p = back ? ray.intersectTriangle(_tc, _tb, _ta, true, _tp) : ray.intersectTriangle(_ta, _tb, _tc, cull, _tp);
        if (!p) continue;
        const dist = origin.distanceTo(p);
        if (dist <= far && dist < best) best = dist;
      }
    }
  }
  return best;
}

// ---------- 镜头 ----------
const _t = new V3(), _d = new V3(), _ro3 = new V3(), _cp = new V3(), _cl = new V3();
const CAM_OY = [0, 0.3, -0.3];
export function followCam(dt, opts = {}) {
  const h = opts.height ?? (player.inWater ? 1.05 : 1.55);
  const src = opts.target || player.pos;
  _t.set(src.x, src.y + h, src.z);
  const cp = Math.cos(cam.pitch);
  _d.set(Math.sin(cam.yaw) * cp, Math.sin(cam.pitch), Math.cos(cam.yaw) * cp);
  let d = cam.dist;
  for (let i = 0; i < 3; i++) {
    const hit = camRayDist(_ro3.set(_t.x, _t.y + CAM_OY[i], _t.z), _d, cam.dist + 0.3);
    if (hit < Infinity) d = Math.min(d, Math.max(0.4, hit - 0.3));
  }
  cam.cur = d < cam.cur ? lerp(cam.cur, d, damp(25, dt)) : lerp(cam.cur, d, damp(4, dt));
  _cp.copy(_t).addScaledVector(_d, cam.cur);
  if (opts.smooth) smoothCam(_cp, _cl.copy(_t), dt, opts.smooth); else snapCam(_cp, _cl.copy(_t));
  if (avatar) avatar.root.visible = cam.cur > 0.7;
}
function camLookHandler(dx, dy) {
  // 灵敏度（11-26 用户要求再高一点：0.0028→0.0034）
  cam.yaw -= dx * 0.0034; cam.pitch = clamp(cam.pitch + dy * 0.0029, -0.4, 1.3);
}

// ---------- 区域名 ----------
export function areaName(p) {
  const { x, y, z } = p;
  if (y > 8.5) {
    if (Math.hypot(x - ROOMS.slideTower.x, z - ROOMS.slideTower.z) < 5) return ['滑梯塔', '3 层'];
    if (x > ROOMS.court.x1 - 0.5 && z > ROOMS.court.z1 - 0.5 && z < ROOMS.court.z2 + 0.5) return ['篮球场', '3 层'];
    return ['运动甲板', '3 层'];
  }
  if (y > 2.5) {
    if (inPoolRect(p)) return ['泳池', '2 层'];
    if (z > 10) return ['自助餐厅', '2 层'];
    if (z < ROOMS.surf.z2 + 0.5 && x > ROOMS.surf.x1 - 0.5) return ['冲浪池', '2 层'];
    return ['泳池甲板', '2 层'];
  }
  if (z < -44) return ['船尾平台', '1 层'];
  if (z < -24.5) return ['海风酒吧', '1 层'];
  if (z < 6) return ['海风球房', '1 层'];
  if (z < 40) return [Math.abs(x) < 2.1 ? '客房走廊' : '客房', '1 层'];
  return ['船头甲板', '1 层'];
}
export const isIndoor = (p) => (p.y < 2.5 && p.z > -44 && p.z < 40) || (p.y >= 2.5 && p.y < 8.5 && p.z > 10);

// ---------- 行走模式 ----------
export let currentInteract = null;
let stepTimer = 0;
// 走/跑/冲刺切换加回差和最短停留时间：速度在门槛附近抖动（帧率波动、摇杆半推）时不来回切动作
let gait = 'idle', gaitHold = 0;
const GAIT_UP = { idle: 0.35, walk: 2.7, run: 5.9 }, GAIT_DOWN = { walk: 0.2, run: 2.1, sprint: 5.2 };
const GAIT_ORDER = ['idle', 'walk', 'run', 'sprint'];
function gaitFor(hs, dt) {
  gaitHold -= dt;
  let i = GAIT_ORDER.indexOf(gait);
  if (i < 3 && hs > GAIT_UP[GAIT_ORDER[i]]) i++;
  else if (i > 0 && hs < GAIT_DOWN[GAIT_ORDER[i]]) i--;
  const next = GAIT_ORDER[i];
  // 停下来（idle）立刻响应；其它切换至少隔 0.35 秒
  if (next !== gait && (gaitHold <= 0 || next === 'idle' || gait === 'idle')) { gait = next; gaitHold = 0.35; }
  return gait;
}
const _wf = new V3(), _wr = new V3(), _wdir = new V3();
function updateWalk(dt) {
  const mv = readMove();
  const f = _wf.set(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
  const r = _wr.set(Math.cos(cam.yaw), 0, -Math.sin(cam.yaw));
  const dir = _wdir.set(0, 0, 0).addScaledVector(f, mv.y).addScaledVector(r, mv.x);
  const mag = Math.min(1, dir.length()); if (mag > 0) dir.normalize();
  const water = inPool(player.pos);
  player.inWater = water;
  if (water && !player.wasWater) { sfx('splash'); splash(new V3(player.pos.x, POOL.water, player.pos.z), 40, 3.5); }
  player.wasWater = water;
  // 默认慢跑 4.4m/s；Shift / 跑步键 冲刺 6.8；摇杆推一半 = 走路
  const running = keys.ShiftLeft || keys.ShiftRight || input.run;
  let speed = water ? 2.2 : (running ? 6.8 : 4.4);
  // 摇杆：推一点 = 走路 1.7m/s，推到 0.6–0.85 之间从走平滑过渡到跑（原来在 0.6 处直接跳，拇指停在附近时走/跑来回切，人物抽搐）
  if (!water && mag < 0.85) {
    const walkV = 1.7 * Math.min(1, mag / 0.2), t = clamp((mag - 0.6) / 0.25, 0, 1);
    speed = lerp(walkV, speed * mag, t * t * (3 - 2 * t)) / Math.max(mag, 1e-3);
  }
  if (buffs.speed > 0) speed *= 1.5;
  const k = player.onGround || water ? 10 : 2.5;
  player.vel.x = lerp(player.vel.x, dir.x * speed * mag, damp(k, dt));
  player.vel.z = lerp(player.vel.z, dir.z * speed * mag, damp(k, dt));
  player.vel.y -= (water ? 6 : 22) * dt;
  if (water) player.vel.y = Math.max(player.vel.y, -2);
  player.pos.x += player.vel.x * dt; player.pos.z += player.vel.z * dt;
  collide(player.pos, 0.33, player.pos.y, player.pos.y + 1.75);
  const g = groundAt(player.pos.x, player.pos.y, player.pos.z);
  const wasGround = player.onGround;
  player.pos.y += player.vel.y * dt;
  if (player.pos.y <= g) {
    if (!wasGround && player.airTime > 0.35 && !water) sfx('land');
    player.pos.y = g; player.vel.y = 0; player.onGround = true; player.airTime = 0;
  } else if (wasGround && player.vel.y <= 0 && player.pos.y - g < 0.45) { player.pos.y = g; player.vel.y = 0; }
  else { player.onGround = false; player.airTime += dt; }

  if (player.pos.y < -2) {
    player.pos.copy(SPAWN); player.vel.set(0, 0, 0);
    sfx('bigsplash'); toast('扑通！掉进海里了……救生员把你捞了回来');
  }
  const hs = Math.hypot(player.vel.x, player.vel.z);
  if (hs > 0.25) player.yaw = angleLerp(player.yaw, Math.atan2(player.vel.x, player.vel.z), damp(10, dt));
  avatar.root.position.copy(player.pos); avatar.root.rotation.set(0, player.yaw, 0);

  // 动作选择（自动平滑过渡）
  if (water) {
    player.swimTime += dt; if (player.swimTime > 3) check('swim');
    const cs = cal('swim'), ct = cal('tread');
    if (hs > 0.4) { avatar.play('swim'); avatar.root.position.y = cs ? POOL.water - 0.14 - cs.pelvis.y : POOL.water - 0.22; }
    else { avatar.play('tread'); avatar.root.position.y = ct ? POOL.water + 0.3 - ct.head.y : Math.max(player.pos.y, POOL.water - 1.42); }
  } else if (!player.onGround && player.airTime > 0.12) avatar.play(avatar.kind === 'skinned' ? 'fall' : (player.vel.y > 0 ? 'jump' : 'fall'));
  else avatar.play(gaitFor(hs, dt));
  avatar.update(dt, { speed: hs });
  if (player.onGround && hs > 0.3 && !water) { stepTimer -= dt * hs; if (stepTimer < 0) { stepTimer = 1.5; sfx('step'); } }

  // 互动检测
  currentInteract = null;
  if (water) {
    const d = Math.min(player.pos.x - POOL.x1, POOL.x2 - player.pos.x, player.pos.z - POOL.z1, POOL.z2 - player.pos.z);
    setPrompt(IS_TOUCH ? '' : '空格', d < 1.6 ? '上岸' : '游到池边可以上岸');
    return;
  }
  let best = null, bd = 1e9;
  for (const it of world.interactables) {
    if (Math.abs(player.pos.y - it.p.y) > 1.6) continue;
    if (it.when && !it.when()) continue;
    let d;
    if (it.area) { const [x1, x2, z1, z2] = it.area; if (player.pos.x < x1 || player.pos.x > x2 || player.pos.z < z1 || player.pos.z > z2) continue; d = it.r; }
    else { d = Math.hypot(player.pos.x - it.p.x, player.pos.z - it.p.z); if (d > it.r) continue; }
    if (d < bd) { bd = d; best = it; }
  }
  currentInteract = best;
  if (best) setPrompt(IS_TOUCH ? '' : 'E', typeof best.label === 'function' ? best.label() : best.label); else setPrompt('', '');
}

async function climbOut() {
  const p = player.pos;
  const opts = [[p.x - POOL.x1, new V3(POOL.x1 - 0.7, 5, p.z), -Math.PI / 2], [POOL.x2 - p.x, new V3(POOL.x2 + 0.7, 5, p.z), Math.PI / 2],
    [p.z - POOL.z1, new V3(p.x, 5, POOL.z1 - 0.7), Math.PI], [POOL.z2 - p.z, new V3(p.x, 5, POOL.z2 + 0.7), 0]];
  opts.sort((a, b) => a[0] - b[0]);
  if (opts[0][0] > 1.6) return;
  const [, to, yaw] = opts[0];
  setMode('busy');
  player.yaw = yaw;
  avatar.play('climb');
  const from = avatar.root.position.clone();
  await tween(0.75, (k) => {
    const e = easeInOut(k);
    avatar.root.position.set(lerp(from.x, to.x, e), lerp(from.y, to.y, Math.min(1, e * 1.5)) + Math.sin(e * Math.PI) * 0.25, lerp(from.z, to.z, e));
    avatar.root.rotation.set(0, angleLerp(avatar.root.rotation.y, yaw, 0.3), 0);
  });
  sfx('splash');
  player.pos.copy(to); player.vel.set(0, 0, 0); player.inWater = false; player.wasWater = false;
  setMode('walk');
}

// ---------- 补间 ----------
const tweens = [];
export function tween(dur, fn) { return new Promise((res) => tweens.push({ t: 0, dur, fn, res })); }
onUpdate((dt) => {
  for (let i = tweens.length - 1; i >= 0; i--) {
    const tw = tweens[i]; tw.t += dt; const k = Math.min(1, tw.t / tw.dur);
    tw.fn(k);
    if (k >= 1) { tweens.splice(i, 1); tw.res(); }
  }
});

// ---------- 忙碌模式（动作衔接中 / 坐着 / 躺着） ----------
let busyKey = null, busyCam = null, busyTouch = null;
registerMode('busy', {
  enter() { setPrompt('', ''); },
  update(dt) {
    avatar.update(dt, { speed: 0 });
    if (busyCam) busyCam(dt); else followCam(dt, { target: avatar.root.position, height: seatedHeight(), smooth: 8 });
  },
  key(code, down) { if (busyKey) busyKey(code, down); },
  look: camLookHandler, zoom: (s) => { cam.dist = clamp(cam.dist + s * 0.6, 1.8, 12); },
  pointerLock: true,
  touch: () => busyTouch || [],
});
function seatedHeight() { const c = avatar.current; return c === 'sit' || c === 'sitHigh' || c === 'sitTalk' || c === 'eat' || c === 'drink' ? 1.05 : c === 'lie' ? 0.5 : 1.4; }

export const actions = {
  busy(onKey = null, touch = null) { busyKey = onKey; busyTouch = touch; if (getMode() !== 'busy') setMode('busy'); },
  setCam(fn) { busyCam = fn; },
  setPose(name) { avatar.play(name); },
  async playOnce(name, sec = 1.2) { const prev = avatar.current; avatar.play(name); await wait(sec); avatar.play(prev === name ? 'idle' : prev); },
  teleport(p, yaw) { player.pos.copy(p); player.vel.set(0, 0, 0); if (yaw !== undefined) player.yaw = yaw; avatar.root.position.copy(p); avatar.root.rotation.set(0, player.yaw, 0); },
  async walkTo(to, o = {}) {
    const from = avatar.root.position.clone();
    const dist = Math.hypot(to.x - from.x, to.z - from.z);
    if (dist > 0.05) {
      const yaw = Math.atan2(to.x - from.x, to.z - from.z);
      avatar.play('walk');
      const sp = o.speed ?? 2.4;
      await tween(Math.max(0.25, dist / sp), (k) => {
        avatar.root.position.set(lerp(from.x, to.x, k), lerp(from.y, to.y, k), lerp(from.z, to.z, k));
        avatar.root.rotation.y = angleLerp(avatar.root.rotation.y, yaw, 0.25);
        avatar.update(0, { speed: sp });
      });
    }
    if (o.yaw !== undefined) { avatar.play('idle'); const y0 = avatar.root.rotation.y; await tween(0.3, (k) => { avatar.root.rotation.y = angleLerp(y0, o.yaw, easeInOut(k)); }); }
    player.pos.copy(avatar.root.position); player.yaw = avatar.root.rotation.y;
  },
  /** 走到椅子前 → 转身 → 坐下（身体平滑落座） */
  async sitAt({ seat, yaw, approach, pose = 'sit' }) {
    this.busy();
    const c = cal('sit');
    if (c) {
      // 骨骼角色：先走到“坐下前站立点”（坐姿骨盆落在座位上时根节点的位置），转身，播放真实的坐下动作
      const off = rotXZ(c.pelvis, yaw);
      const rootT = new V3(seat.x - off.x, seat.y + 0.1 - c.pelvis.y, seat.z - off.z);
      let fy = groundAt(rootT.x, Math.min(seat.y - 0.25, player.pos.y + 0.5), rootT.z, 0);
      if (fy < -50) fy = player.pos.y;
      if (approach) await this.walkTo(approach);
      await this.walkTo(new V3(rootT.x, fy, rootT.z), { yaw });
      const y0 = avatar.root.position.y;
      const done = avatar.once('sitDown');
      avatar.play(pose === 'sitHigh' ? 'sit' : pose);
      sfx('sheet');
      await tween(0.9, (k) => { avatar.root.position.y = lerp(y0, rootT.y, easeInOut(k)); });
      await done;
      player.pos.copy(avatar.root.position); player.yaw = yaw;
      sitState.seat = seat.clone(); sitState.yaw = yaw; sitState.front = new V3(rootT.x, fy, rootT.z); sitState.floorY = fy;
      return;
    }
    const front = approach || seat.clone().add(new V3(Math.sin(yaw) * 0.45, 0, Math.cos(yaw) * 0.45)).setY(groundAt(seat.x + Math.sin(yaw) * 0.45, seat.y, seat.z + Math.cos(yaw) * 0.45, 0.2));
    if (front.y < -50) front.y = player.pos.y;
    await this.walkTo(front, { yaw });
    avatar.play(pose);
    // 坐姿里臀部离根节点约 SIT_HIP 米；根节点从站立点平滑移到“坐垫高度 - SIT_HIP”
    const from = avatar.root.position.clone();
    const to = new V3(seat.x, seat.y - SIT_HIP, seat.z);
    sfx('sheet');
    await tween(0.6, (k) => { const e = easeInOut(k); avatar.root.position.set(lerp(from.x, to.x, e), lerp(from.y, to.y, e), lerp(from.z, to.z, e)); });
    player.pos.copy(avatar.root.position); player.yaw = yaw;
    sitState.seat = seat.clone(); sitState.yaw = yaw; sitState.front = front.clone();
  },
  async standUp(o = {}) {
    if (cal('sit') && sitState.front) {
      const y0 = avatar.root.position.y, fy = sitState.floorY ?? sitState.front.y;
      const done = avatar.once('standUp');
      avatar.play('idle');
      await tween(0.7, (k) => { avatar.root.position.y = lerp(y0, fy, easeInOut(k)); });
      await done;
      player.pos.copy(avatar.root.position); player.yaw = avatar.root.rotation.y;
      if (o.to) await this.walkTo(o.to);
      player.pos.copy(avatar.root.position); player.vel.set(0, 0, 0);
      busyCam = null; busyKey = null; busyTouch = null; sitState.front = null;
      cam.yaw = player.yaw + Math.PI;
      setMode('walk');
      return;
    }
    const to = o.to || sitState.front || player.pos.clone();
    avatar.play('idle');
    const from = avatar.root.position.clone();
    await tween(0.55, (k) => { const e = easeInOut(k); avatar.root.position.set(lerp(from.x, to.x, e), lerp(from.y, to.y, e), lerp(from.z, to.z, e)); });
    player.pos.copy(to); player.vel.set(0, 0, 0); player.yaw = avatar.root.rotation.y;
    busyCam = null; busyKey = null; busyTouch = null;
    cam.yaw = player.yaw + Math.PI;
    setMode('walk');
  },
  /** 爬上床躺下：pos=床面中心，yaw=脚朝的方向 */
  async lieOn({ pos, yaw, approach }) {
    this.busy();
    const c = cal('lie');
    if (c) {
      // 躺姿里“骨盆→头”的方向要朝向床头（与脚的方向 yaw 相反）
      const bodyAng = Math.atan2(c.head.x - c.pelvis.x, c.head.z - c.pelvis.z);
      const r = yaw + Math.PI - bodyAng;
      const off = rotXZ(c.pelvis, r);
      const rootT = new V3(pos.x - off.x, pos.y + 0.12 - c.pelvis.y, pos.z - off.z);
      const side = approach || pos.clone().add(new V3(Math.cos(yaw) * 1.15, 0, -Math.sin(yaw) * 1.15)).setY(player.pos.y);
      await this.walkTo(side, { yaw: r });
      lieState.side = side.clone();
      const from = avatar.root.position.clone();
      const done = avatar.once('getUp', { reverse: true, fade: 0.25 });
      avatar.play('lie'); sfx('sheet');
      await tween(1.1, (k) => { const e = easeInOut(k); avatar.root.position.set(lerp(from.x, rootT.x, e), lerp(from.y, rootT.y, Math.min(1, e * 1.4)), lerp(from.z, rootT.z, e)); });
      await done;
      player.pos.copy(avatar.root.position); player.yaw = r;
      return;
    }
    const side = approach || pos.clone().add(new V3(Math.cos(yaw) * 1.1, 0, -Math.sin(yaw) * 1.1)).setY(player.pos.y);
    await this.walkTo(side, { yaw: yaw + Math.PI / 2 });
    avatar.play('sit');
    const from = avatar.root.position.clone();
    await tween(0.5, (k) => { const e = easeInOut(k); avatar.root.position.set(lerp(from.x, pos.x, e * 0.6), lerp(from.y, pos.y - SIT_HIP, e), lerp(from.z, pos.z, e * 0.6)); });
    avatar.play('lie'); sfx('sheet');
    const f2 = avatar.root.position.clone(), y0 = avatar.root.rotation.y;
    await tween(0.7, (k) => { const e = easeInOut(k); avatar.root.position.set(lerp(f2.x, pos.x, e), lerp(f2.y, pos.y, e), lerp(f2.z, pos.z, e)); avatar.root.rotation.y = angleLerp(y0, yaw, e); });
    player.pos.copy(avatar.root.position); player.yaw = yaw;
    sitState.front = side.clone();
  },
  async getUp(o = {}) {
    if (cal('lie')) {
      const done = avatar.once('getUp');
      avatar.play('idle');
      await done;
      const to = o.to || lieState.side || player.pos.clone();
      // 先从床面“跨下来”：短距离水平移动 + 快速落到地面，再走到目标点（避免沿斜坡飘下去）
      const r0 = avatar.root.position.clone();
      let fy = groundAt(to.x, to.y + 0.3, to.z, 0.2); if (fy < -50) fy = to.y;
      if (r0.y - fy > 0.15) {
        const dir = new V3(to.x - r0.x, 0, to.z - r0.z); const dl = dir.length();
        const step = dl > 0.01 ? dir.multiplyScalar(Math.min(0.55, dl) / dl) : dir;
        avatar.play('walk');
        await tween(0.42, (k) => {
          const e = easeInOut(k);
          avatar.root.position.set(r0.x + step.x * e, lerp(r0.y, fy, k * k) + Math.sin(k * Math.PI) * 0.06, r0.z + step.z * e);
          avatar.update(0, { speed: 1.4 });
        });
        sfx('land');
      }
      await this.walkTo(new V3(to.x, fy, to.z), { speed: 1.6 });
      player.pos.copy(avatar.root.position); player.vel.set(0, 0, 0); player.yaw = avatar.root.rotation.y;
      busyCam = null; busyKey = null; busyTouch = null;
      cam.yaw = player.yaw + Math.PI;
      setMode('walk');
      return;
    }
    avatar.play('sit');
    await wait(0.45);
    await this.standUp(o);
  },
};
const lieState = { side: null };
const sitState = { seat: null, yaw: 0, front: null };
export let SIT_HIP = 0.43; // 程序化角色；换成骨骼角色时由 avatar 校准
export function setSitHip(v) { SIT_HIP = v; }
export function wait(sec) { return tween(sec, () => {}); }

// ---------- 注册行走模式 ----------
registerMode('walk', {
  enter() { avatar.root.visible = true; },
  update(dt) {
    const n = Math.ceil(dt / 0.025);
    for (let i = 0; i < n; i++) updateWalk(dt / n);
    followCam(dt);
  },
  key(code, down) {
    if (!down) return;
    if (code === 'KeyE' && currentInteract) currentInteract.action();
    if (code === 'Space') {
      if (player.inWater) climbOut();
      else if (player.onGround) { player.vel.y = buffs.jump > 0 ? 10.5 : 7.6; player.onGround = false; player.airTime = 0.13; sfx('jump'); }
    }
  },
  look: camLookHandler,
  zoom: (s) => { cam.dist = clamp(cam.dist + s * 0.6, 1.8, 12); },
  pointerLock: true,
  touch: () => [
    { code: 'KeyE', dynamic: true },
    { code: 'Space', label: player.inWater ? '上岸' : '跳', big: true },
    { code: 'ShiftLeft', label: '跑', toggle: true },
  ],
});

// ---------- 每帧：位置标签 / buff / 环境音 ----------
let locTimer = 0;
onUpdate((dt) => {
  if (buffs.speed > 0) buffs.speed -= dt;
  if (buffs.jump > 0) buffs.jump -= dt;
  locTimer -= dt;
  if (locTimer <= 0 && getMode() !== 'loading') {
    locTimer = 0.3;
    const p = getMode() === 'walk' ? player.pos : avatar.root.position;
    const [a, b] = areaName(p); setLocation(a, b);
    const bl = [];
    if (buffs.speed > 0) bl.push(`☕ 跑得更快 ${Math.ceil(buffs.speed)}s`);
    if (buffs.jump > 0) bl.push(`🌊 跳得更高 ${Math.ceil(buffs.jump)}s`);
    setBuffs(bl);
    setAmbience(isIndoor(p) ? (a === '海风酒吧' ? 'bar' : 'indoor') : 'ocean');
  }
});

// ---------- 水花粒子（全局可用） ----------
const PMAX = 500;
const pMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.06, 6, 4), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 }), PMAX);
pMesh.frustumCulled = false; scene.add(pMesh);
const parts = [];
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new V3(), _c = new THREE.Color();
for (let i = 0; i < PMAX; i++) { _m.makeScale(0, 0, 0); pMesh.setMatrixAt(i, _m); pMesh.setColorAt(i, _c.set(0xffffff)); }
/** splash(位置, 数量, 速度, 颜色数组?, 向上比例?) —— 水花/彩纸 */
export function splash(pos, n, spd, colors = [0xffffff, 0xd8f4ff], up = 1) {
  for (let i = 0; i < n; i++) {
    if (parts.length >= PMAX) parts.shift();
    const a = Math.random() * Math.PI * 2, r = Math.random() * spd;
    parts.push({ p: pos.clone(), v: new V3(Math.cos(a) * r, (0.5 + Math.random() * 0.5) * spd * up, Math.sin(a) * r), life: 0.6 + Math.random() * 0.6, max: 1.2, s: 0.6 + Math.random(), col: colors[Math.floor(Math.random() * colors.length)] });
  }
}
let lastParts = 0;
onUpdate((dt) => {
  // 没有水花时什么都不用做（原来每帧都把 500 个实例矩阵重新上传一遍）
  if (!parts.length && !lastParts) { pMesh.visible = false; return; }
  pMesh.visible = true;
  for (let i = parts.length - 1; i >= 0; i--) { const p = parts[i]; p.v.y -= 9.8 * dt; p.p.addScaledVector(p.v, dt); p.life -= dt; if (p.life <= 0) parts.splice(i, 1); }
  const upto = Math.max(parts.length, lastParts); lastParts = parts.length;
  pMesh.count = Math.max(1, upto);
  for (let i = 0; i < upto; i++) {
    const p = parts[i];
    if (p) { const k = p.s * clamp(p.life / p.max, 0, 1); _m.compose(p.p, _q, _s.set(k, k, k)); pMesh.setColorAt(i, _c.set(p.col)); } else _m.makeScale(0, 0, 0);
    pMesh.setMatrixAt(i, _m);
  }
  pMesh.instanceMatrix.needsUpdate = true; if (pMesh.instanceColor) pMesh.instanceColor.needsUpdate = true;
});

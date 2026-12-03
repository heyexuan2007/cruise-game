// ============================================================
//  avatar.js —— 角色外观与动画
//   createAvatar(opts) → avatar
//     avatar.root            放到世界里的 Object3D（原点在脚底，面朝 +z）
//     avatar.play(name, {fade=0.25, speed=1})   切换循环动作，自动平滑过渡
//     avatar.once(name, {fade, speed}) → Promise   播放一次（结束后回到上一个循环动作）
//     avatar.update(dt, {speed})                   每帧调用；speed 为水平速度，用来调整走跑节奏
//     avatar.attach(obj, 'handR'|'handL'|'head')   把物体挂到手上/头上
//   动作名：idle walk run jump fall sit sitTalk lie swim tread drink eat wave armsOut
//           surf crouch slide climb sitDown standUp lieDown getUp cue shoot dive
//   有 glTF 骨骼角色时用 AnimationMixer + crossFade；没有就用程序化姿势（同样会平滑过渡）。
// ============================================================
import { THREE, V3, scene, mat, pick, clamp, lerp, damp, loadGLTF, SkeletonUtils, manifests, ASSET } from './core.js';

const SKIN = [0xf2c9a0, 0xe0ac7e, 0xc68a5e, 0x8d5a3b];
const SHIRTS = [0xff6b6b, 0xffd166, 0x06d6a0, 0x118ab2, 0xef476f, 0x8e7dff, 0xf4a261, 0x2ec4b6, 0xffffff, 0x2a2a2a];
export { SKIN, SHIRTS };

// ---------------- 程序化角色（退路） ----------------
const P = {}; // 姿势库：每个姿势给出各关节旋转（弧度）和身体偏移
//  关节：body{x,y,z,px,py,pz} armL armR legL legR {x,z} kneeL kneeR elbowL elbowR head{x,y}
function pose(name, ph, s) {
  const sn = Math.sin(ph), cs = Math.cos(ph);
  switch (name) {
    case 'walk': { const a = 0.55 * s; return { legL: { x: sn * a }, legR: { x: -sn * a }, kneeL: { x: Math.max(0, -cs) * 0.6 * s }, kneeR: { x: Math.max(0, cs) * 0.6 * s }, armL: { x: -sn * a * 0.8, z: 0.06 }, armR: { x: sn * a * 0.8, z: -0.06 }, elbowL: { x: -0.25 }, elbowR: { x: -0.25 }, body: { py: Math.abs(sn) * 0.04 * s } }; }
    case 'run': { const a = 0.95; return { legL: { x: sn * a }, legR: { x: -sn * a }, kneeL: { x: (0.5 - cs * 0.6) }, kneeR: { x: (0.5 + cs * 0.6) }, armL: { x: -sn * a * 0.9, z: 0.1 }, armR: { x: sn * a * 0.9, z: -0.1 }, elbowL: { x: -1.3 }, elbowR: { x: -1.3 }, body: { x: 0.18, py: Math.abs(sn) * 0.08 } }; }
    case 'jump': return { legL: { x: -0.7 }, legR: { x: 0.25 }, kneeL: { x: 1.0 }, kneeR: { x: 0.4 }, armL: { x: -2.4, z: 0.3 }, armR: { x: -2.4, z: -0.3 }, elbowL: { x: -0.3 }, elbowR: { x: -0.3 } };
    case 'fall': return { legL: { x: -0.3 }, legR: { x: 0.2 }, kneeL: { x: 0.5 }, kneeR: { x: 0.3 }, armL: { x: -0.6, z: 0.9 }, armR: { x: -0.6, z: -0.9 } };
    case 'sit': case 'sitTalk': return { legL: { x: -1.55 }, legR: { x: -1.55 }, kneeL: { x: 1.5 }, kneeR: { x: 1.5 }, armL: { x: -0.45, z: 0.08 }, armR: { x: name === 'sitTalk' ? -0.9 + sn * 0.25 : -0.45, z: -0.08 }, elbowL: { x: -0.7 }, elbowR: { x: -0.9 }, body: { py: -0.47, x: -0.05 } };
    case 'sitHigh': return { legL: { x: -1.35 }, legR: { x: -1.2 }, kneeL: { x: 1.2 }, kneeR: { x: 1.4 }, armL: { x: -0.9, z: 0.05 }, armR: { x: -0.9, z: -0.05 }, elbowL: { x: -0.9 }, elbowR: { x: -0.9 }, body: { py: -0.47 } };
    case 'lie': return { body: { x: -Math.PI / 2, py: 0.12, pz: 0.88 }, armL: { x: 0, z: 0.25 }, armR: { x: 0, z: -0.25 }, head: { x: 0.25 } };
    case 'lieSide': return { body: { x: -Math.PI / 2, z: 0, py: 0.15, pz: 0.88 }, legL: { x: -0.5 }, legR: { x: -0.3 }, kneeL: { x: 0.9 }, kneeR: { x: 0.7 }, armL: { x: -1.2 }, armR: { x: -1.4 } };
    case 'swim': return { body: { x: 1.35, pz: -0.9 }, armL: { x: -((ph) % (Math.PI * 2)) }, armR: { x: -((ph + Math.PI) % (Math.PI * 2)) }, legL: { x: Math.sin(ph * 2.2) * 0.3 }, legR: { x: -Math.sin(ph * 2.2) * 0.3 } };
    case 'tread': return { armL: { x: -0.4, z: 0.9 + sn * 0.3 }, armR: { x: -0.4, z: -0.9 - sn * 0.3 }, legL: { x: sn * 0.4 }, legR: { x: -sn * 0.4 }, kneeL: { x: 0.6 }, kneeR: { x: 0.6 }, body: { py: Math.sin(ph * 0.5) * 0.04 } };
    case 'drink': return { armR: { x: -1.2, z: -0.3 }, elbowR: { x: -1.9 }, head: { x: -0.35 } };
    case 'eat': return { armR: { x: -0.9 + sn * 0.35, z: -0.15 }, elbowR: { x: -1.4 - sn * 0.3 }, armL: { x: -0.7 }, elbowL: { x: -0.8 }, head: { x: 0.2 } };
    case 'wave': return { armR: { x: -2.6, z: -0.4 + sn * 0.35 }, elbowR: { x: -0.4 } };
    case 'armsOut': return { armL: { x: 0, z: 1.45 }, armR: { x: 0, z: -1.45 }, head: { x: -0.18 } };
    case 'surf': case 'crouch': return { legL: { x: -0.55, z: 0.28 }, legR: { x: -0.55, z: -0.28 }, kneeL: { x: 1.0 }, kneeR: { x: 1.0 }, armL: { x: 0, z: 1.2 }, armR: { x: 0, z: -1.2 }, body: { py: -0.18, x: 0.12 } };
    case 'slide': return { body: { x: -1.2 }, armL: { x: -2.9 }, armR: { x: -2.9 }, legL: { x: -0.2 }, legR: { x: -0.2 } };
    case 'climb': return { legL: { x: -1.2 + sn * 0.3 }, legR: { x: -0.2 }, kneeL: { x: 1.4 }, kneeR: { x: 0.3 }, armL: { x: -2.2 }, armR: { x: -1.6 }, body: { x: 0.35 } };
    case 'cue': return { body: { x: 0.85 }, legL: { x: -0.25 }, legR: { x: 0.35 }, armL: { x: -1.3, z: 0.2 }, elbowL: { x: -0.2 }, armR: { x: -0.4 + sn * 0.15, z: -0.1 }, elbowR: { x: -1.8 }, head: { x: -0.6 } };
    case 'shoot': return { armL: { x: -2.7, z: 0.15 }, armR: { x: -2.7, z: -0.15 }, elbowL: { x: -0.5 }, elbowR: { x: -0.5 }, kneeL: { x: 0.25 }, kneeR: { x: 0.25 } };
    case 'dive': return { body: { x: 1.2 }, armL: { x: -3.0 }, armR: { x: -3.0 } };
    case 'idle': default: return { armL: { x: sn * 0.03, z: 0.08 }, armR: { x: -sn * 0.03, z: -0.08 }, elbowL: { x: -0.12 }, elbowR: { x: -0.12 }, body: { py: Math.sin(ph * 0.5) * 0.006 } };
  }
}
const JOINTS = ['armL', 'armR', 'legL', 'legR', 'kneeL', 'kneeR', 'elbowL', 'elbowR', 'head'];
const LOOP_SPEED = { walk: 2.3, run: 2.0, idle: 1.6, swim: 4.5, tread: 3, sitTalk: 3, eat: 7, wave: 8, cue: 2, climb: 6 };

function proceduralAvatar(o) {
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const skin = mat(o.skin ?? pick(SKIN), { roughness: 0.55 });
  const shirt = o.shirtMat ?? mat(o.shirt ?? pick(SHIRTS), { roughness: 0.8 });
  const pants = mat(o.pants ?? 0x2b3a55, { roughness: 0.85 });
  const hair = mat(o.hair ?? 0x2a1d15, { roughness: 0.9 });
  const shoe = mat(o.shoes ?? 0xf5f5f5, { roughness: 0.5 });
  const R = (r, h, seg = 12) => new THREE.CapsuleGeometry(r, h, 4, seg);
  const part = (geo, m, x, y, z, parent = body) => { const mesh = new THREE.Mesh(geo, m); mesh.position.set(x, y, z); mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh); return mesh; };
  // 躯干：胸 + 腰，圆润一点
  const chest = part(R(0.2, 0.22, 16), shirt, 0, 1.33, 0); chest.scale.set(1.22, 1, 0.72);
  const waist = part(R(0.17, 0.12, 16), shirt, 0, 1.08, 0); waist.scale.set(1.15, 1, 0.75);
  const hips = part(R(0.17, 0.06, 16), pants, 0, 0.93, 0); hips.scale.set(1.25, 1, 0.8);
  part(new THREE.CylinderGeometry(0.055, 0.065, 0.12, 10), skin, 0, 1.6, 0);
  const head = new THREE.Group(); head.position.set(0, 1.66, 0); body.add(head);
  const skull = part(new THREE.SphereGeometry(0.115, 20, 16), skin, 0, 0.13, 0.005, head); skull.scale.set(0.92, 1.12, 1.0);
  part(new THREE.SphereGeometry(0.122, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), hair, 0, 0.16, -0.012, head).scale.set(0.95, 1.1, 1.05);
  part(new THREE.SphereGeometry(0.025, 8, 6), skin, 0, 0.115, 0.115, head); // 鼻子
  const eyeM = mat(0x161616, { roughness: 0.3 });
  for (const ex of [-0.04, 0.04]) part(new THREE.SphereGeometry(0.014, 8, 6), eyeM, ex, 0.15, 0.1, head);
  for (const ex of [-0.112, 0.112]) part(new THREE.SphereGeometry(0.026, 8, 6), skin, ex, 0.13, 0, head).scale.set(0.5, 1, 1);
  if (o.glasses) { const gm = mat(0x111111, { roughness: 0.2, metalness: 0.5 }); for (const ex of [-0.045, 0.045]) part(new THREE.CylinderGeometry(0.03, 0.03, 0.012, 14), gm, ex, 0.15, 0.112, head).rotation.x = Math.PI / 2; part(new THREE.BoxGeometry(0.2, 0.01, 0.01), gm, 0, 0.16, 0.112, head); }
  if (o.chefHat) { part(new THREE.CylinderGeometry(0.1, 0.09, 0.18, 14), mat(0xffffff), 0, 0.33, 0, head); part(new THREE.SphereGeometry(0.13, 14, 10), mat(0xffffff), 0, 0.45, 0, head); }
  if (o.cap) { const c = part(new THREE.SphereGeometry(0.125, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), mat(o.cap), 0, 0.17, 0, head); part(new THREE.BoxGeometry(0.16, 0.012, 0.11), mat(o.cap), 0, 0.17, 0.12, head); }
  if (o.longHair) part(new THREE.CapsuleGeometry(0.1, 0.18, 4, 12), hair, 0, 0.02, -0.06, head).scale.set(1.1, 1, 0.6);
  const joint = (parent, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };
  const armL = joint(body, 0.24, 1.47, 0), armR = joint(body, -0.24, 1.47, 0);
  const elbowL = joint(armL, 0, -0.28, 0), elbowR = joint(armR, 0, -0.28, 0);
  for (const [a, e] of [[armL, elbowL], [armR, elbowR]]) {
    part(R(0.055, 0.13), o.longSleeve ? shirt : shirt, 0, -0.08, 0, a);
    part(R(0.046, 0.16), skin, 0, -0.2, 0, a);
    part(R(0.042, 0.17), skin, 0, -0.13, 0, e);
    part(new THREE.SphereGeometry(0.05, 10, 8), skin, 0, -0.27, 0.01, e).scale.set(0.8, 1.1, 0.6);
  }
  const legL = joint(body, 0.1, 0.9, 0), legR = joint(body, -0.1, 0.9, 0);
  const kneeL = joint(legL, 0, -0.42, 0), kneeR = joint(legR, 0, -0.42, 0);
  for (const [l, k] of [[legL, kneeL], [legR, kneeR]]) {
    part(R(0.085, 0.24), pants, 0, -0.2, 0, l);
    part(R(0.062, 0.26), o.longPants ? pants : skin, 0, -0.2, 0, k);
    part(new THREE.BoxGeometry(0.1, 0.07, 0.22), shoe, 0, -0.44, 0.04, k);
  }
  const handR = joint(elbowR, 0, -0.3, 0.02), handL = joint(elbowL, 0, -0.3, 0.02);
  const J = { armL, armR, legL, legR, kneeL, kneeR, elbowL, elbowR, head };

  let cur = 'idle', ph = Math.random() * 6, onceState = null, speedMul = 1;
  const api = {
    root, kind: 'procedural', joints: J, body,
    get current() { return onceState ? onceState.name : cur; },
    play(name, opt = {}) { cur = ({ sprint: 'run', sitDown: 'sit', standUp: 'idle', getUp: 'idle', land: 'idle', talk: 'idle', idleArms: 'idle', rail: 'idle', phone: 'idle', walkFormal: 'walk', carry: 'walk', interact: 'idle', pickUp: 'idle' })[name] || name; speedMul = opt.speed ?? 1; },
    once(name, opt = {}) { return new Promise((res) => { onceState = { name, t: 0, dur: opt.dur ?? 1.0, res }; }); },
    attach(obj, where) { const p = ({ handR, handL, head })[where]; p.add(obj); showBones(p); return obj; },
    update(dt, o2 = {}) {
      const name = onceState ? onceState.name : cur;
      const sp = name === 'walk' || name === 'run' ? clamp((o2.speed ?? 3) / (name === 'run' ? 7 : 3.5), 0.4, 1.6) : 1;
      ph += dt * (LOOP_SPEED[name] || 2) * speedMul * (name === 'walk' || name === 'run' ? (o2.speed ?? 3) / (name === 'run' ? 3.2 : 1.6) : 1);
      const target = pose(name, ph, sp);
      const k = damp(o2.snap ? 60 : 11, dt);
      for (const j of JOINTS) {
        const t = target[j] || {};
        J[j].rotation.x = lerp(J[j].rotation.x, t.x || 0, k);
        J[j].rotation.y = lerp(J[j].rotation.y, t.y || 0, k);
        J[j].rotation.z = lerp(J[j].rotation.z, t.z || 0, k);
      }
      const b = target.body || {};
      body.rotation.x = lerp(body.rotation.x, b.x || 0, k); body.rotation.z = lerp(body.rotation.z, b.z || 0, k);
      body.position.y = lerp(body.position.y, b.py || 0, k); body.position.z = lerp(body.position.z, b.pz || 0, k);
      body.position.x = lerp(body.position.x, b.px || 0, k);
      if (onceState) { onceState.t += dt; if (onceState.t >= onceState.dur) { const r = onceState.res; onceState = null; r(); } }
    },
  };
  return api;
}

// ---------------- glTF 骨骼角色（Quaternius 通用人体 + 通用动作库，CC0） ----------------
// 人体模型只有内衣，所以衣服用“骨骼权重遮罩”在着色器里画出来：
//   上衣 = 脊柱/锁骨/上臂（长袖再加前臂），裤子 = 骨盆/大腿（长裤再加小腿），鞋 = 脚。
const CLIP = {
  idle: 'Idle_Loop', idleArms: 'Idle_FoldArms_Loop', talk: 'Idle_Talking_Loop', phone: 'Idle_TalkingPhone_Loop', rail: 'Idle_Rail_Loop',
  walk: 'Walk_Loop', walkFormal: 'Walk_Formal_Loop', carry: 'Walk_Carry_Loop', run: 'Jog_Fwd_Loop', sprint: 'Sprint_Loop',
  jump: 'Jump_Start', fall: 'Jump_Loop', land: 'Jump_Land',
  sit: 'Sitting_Idle_Loop', sitHigh: 'Sitting_Idle_Loop', sitTalk: 'Sitting_Talking_Loop', sitDown: 'Sitting_Enter', standUp: 'Sitting_Exit',
  swim: 'Swim_Fwd_Loop', tread: 'Swim_Idle_Loop',
  lie: 'LayToIdle', getUp: 'LayToIdle',
  drink: 'Consume', eat: 'Consume', interact: 'Interact', pickUp: 'PickUp_Table',
  wave: 'Idle_Loop', armsOut: 'A_TPose', surf: 'Crouch_Idle_Loop', crouch: 'Crouch_Idle_Loop',
  slide: 'Slide_Loop', slideStart: 'Slide_Start', slideExit: 'Slide_Exit', climb: 'ClimbUp_1m_RM',
  cue: 'Idle_Loop', shoot: 'Idle_Loop', throw: 'OverhandThrow', dive: 'Jump_Loop', dance: 'Dance_Loop', push: 'Push_Loop',
  yes: 'Yes', no: 'Idle_No_Loop', drive: 'Driving_Loop', roll: 'Roll', kneel: 'Fixing_Kneeling',
};
const ONCE = new Set(['jump', 'land', 'sitDown', 'standUp', 'getUp', 'pickUp', 'slideStart', 'slideExit', 'climb', 'throw', 'interact', 'roll']);
// 在骨骼动画之上叠加的程序化修正（骨骼局部欧拉角，按动作名）——用于库里没有的动作
const OVERRIDES = {
  wave: (t) => ({ upperarm_r: [0, 0, -2.3], lowerarm_r: [0, 0, -0.6 + Math.sin(t * 8) * 0.45], hand_r: [0, 0, 0] }),
  cue: (t) => ({ spine_01: [0.35, 0, 0], spine_02: [0.35, 0, 0], spine_03: [0.2, 0, 0], neck_01: [-0.35, 0, 0], Head: [-0.35, 0, 0], upperarm_r: [0, -0.6 + Math.sin(t * 2) * 0.12, -0.2], lowerarm_r: [0, -1.4, 0], upperarm_l: [0, 0.9, 0.2], lowerarm_l: [0, 0.2, 0] }),
  shoot: () => ({ upperarm_r: [0, 0, -2.6], upperarm_l: [0, 0, 2.6], lowerarm_r: [0, 0, -0.5], lowerarm_l: [0, 0, 0.5] }),
  surf: (t) => ({ upperarm_r: [0, 0, -1.2 + Math.sin(t * 1.3) * 0.1], upperarm_l: [0, 0, 1.2 + Math.sin(t * 1.7) * 0.1] }),
};
let BASE = null; // { bodies:{male,female}, hair:{}, clips:{male:{},female:{}}, cal:{} }

function relPath(p) { return ASSET + String(p).replace(/\\/g, '/').replace(/^assets\//, ''); }
function charFiles() {
  const m = manifests.characters; if (!m) return [];
  return m.files || m.characters || m.items || [];
}
export async function loadCharacterBase() {
  if (BASE !== null) return BASE;
  const files = charFiles();
  const find = (re) => files.find((f) => re.test(f.path || f.file || ''));
  const animE = find(/UAL.*\.glb$/i), maleE = find(/Superhero_Male\.glb$/i), femE = find(/Superhero_Female\.glb$/i);
  if (!animE || !maleE) { BASE = false; return false; }
  const [anim, male, female] = await Promise.all([loadGLTF(relPath(animE.path)), loadGLTF(relPath(maleE.path)), femE ? loadGLTF(relPath(femE.path)) : null]);
  if (!anim || !male) { BASE = false; return false; }
  const hairNames = ['SimpleParted', 'Buzzed', 'Long', 'Buns', 'Beard'];
  const hair = {};
  await Promise.all(hairNames.map(async (h) => { const e = find(new RegExp(`Hair_${h}\\.glb$`, 'i')); if (e) hair[h] = await loadGLTF(relPath(e.path)); }));
  const mkClips = (ratio) => {
    const out = {};
    for (const c of anim.animations) {
      const cl = c.clone();
      cl.tracks = cl.tracks.filter((tr) => tr.name !== 'root.position');
      for (const tr of cl.tracks) if (tr.name === 'pelvis.position') for (let i = 0; i < tr.values.length; i++) tr.values[i] *= ratio;
      out[c.name] = cl;
    }
    return out;
  };
  BASE = {
    bodies: { male, female: female || male }, hair,
    clips: { male: mkClips((maleE.pelvis_rest_height_root_space_m || 0.9491) / 0.9167), female: mkClips(((femE && femE.pelvis_rest_height_root_space_m) || 0.9318) / 0.9167) },
  };
  for (const g of [male, female]) if (g) prepareBody(g);
  BASE.cal = calibrate();
  return BASE;
}
export function hasSkinned() { return !!BASE; }

function prepareBody(g) {
  g.scene.traverse((o) => {
    if (!o.isSkinnedMesh || o.geometry.userData.clothReady) return;
    const geo = o.geometry; const names = o.skeleton.bones.map((b) => b.name);
    const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight; const n = si.count;
    const A = new Float32Array(n * 4), B = new Float32Array(n);
    const G = (nm) => names.indexOf(nm);
    const shirt = new Set(['spine_01', 'spine_02', 'spine_03', 'clavicle_l', 'clavicle_r', 'upperarm_l', 'upperarm_r', 'upperarm_twist_01_l', 'upperarm_twist_01_r'].map(G));
    const pants = new Set(['pelvis', 'thigh_l', 'thigh_r', 'thigh_twist_01_l', 'thigh_twist_01_r'].map(G));
    const feet = new Set(['foot_l', 'foot_r', 'ball_l', 'ball_r'].map(G));
    const fore = new Set(['lowerarm_l', 'lowerarm_r', 'lowerarm_twist_01_l', 'lowerarm_twist_01_r'].map(G));
    const calf = new Set(['calf_l', 'calf_r', 'calf_twist_01_l', 'calf_twist_01_r'].map(G));
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) {
      const b = si.getComponent(i, k), w = sw.getComponent(i, k);
      if (shirt.has(b)) A[i * 4] += w; if (pants.has(b)) A[i * 4 + 1] += w; if (feet.has(b)) A[i * 4 + 2] += w; if (fore.has(b)) A[i * 4 + 3] += w; if (calf.has(b)) B[i] += w;
    }
    geo.setAttribute('aCloth', new THREE.BufferAttribute(A, 4));
    geo.setAttribute('aCalf', new THREE.BufferAttribute(B, 1));
    geo.userData.clothReady = true;
  });
}

let patternTex = null;
function clothMaterial(src, o) {
  const m = src.clone();
  const u = {
    uShirt: { value: new THREE.Color(o.shirt ?? 0x3aa0ff) }, uPants: { value: new THREE.Color(o.pants ?? 0x2b3a55) },
    uShoes: { value: new THREE.Color(o.shoes ?? 0xf2f2f2) }, uSkin: { value: new THREE.Color(o.skinTint ?? 0xffffff) },
    uFlags: { value: new THREE.Vector4(o.noShirt ? 0 : 1, o.longSleeve ? 1 : 0, o.longPants ? 1 : 0, o.barefoot ? 0 : 1) },
    uPattern: { value: o.shirtTex || null }, uPatternOn: { value: o.shirtTex ? 1 : 0 }, uSwim: { value: new THREE.Color(o.swimwear ?? 0x1b1b1b) },
  };
  m.userData.cloth = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = 'attribute vec4 aCloth; attribute float aCalf; varying vec4 vCloth; varying float vCalf;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vCloth = aCloth; vCalf = aCalf;');
    sh.fragmentShader = 'uniform vec3 uShirt, uPants, uShoes, uSkin, uSwim; uniform vec4 uFlags; uniform sampler2D uPattern; uniform float uPatternOn; varying vec4 vCloth; varying float vCalf;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        float shirtW = (vCloth.x + vCloth.w * uFlags.y) * uFlags.x;
        float pantsW = vCloth.y + vCalf * uFlags.z;
        float sm = smoothstep(0.4, 0.6, shirtW) * step(pantsW, shirtW + 0.08);
        float pm = smoothstep(0.4, 0.6, pantsW) * (1.0 - sm);
        float fm = smoothstep(0.35, 0.6, vCloth.z) * uFlags.w;
        float clothM = max(max(sm, pm), fm);
        diffuseColor.rgb *= mix(uSkin, vec3(1.0), clothM);
        vec3 shirtC = uShirt;
        #ifdef USE_MAP
          if (uPatternOn > 0.5) shirtC = texture2D(uPattern, vMapUv * vec2(7.0, 7.0)).rgb;
        #endif
        float weave = 0.94 + 0.06 * sin(gl_FragCoord.x * 1.7) * sin(gl_FragCoord.y * 1.9);
        diffuseColor.rgb = mix(diffuseColor.rgb, shirtC * weave, sm);
        diffuseColor.rgb = mix(diffuseColor.rgb, uPants * weave, pm);
        diffuseColor.rgb = mix(diffuseColor.rgb, uShoes, fm);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, 0.88, clothM);');
  };
  m.customProgramCacheKey = () => 'cloth';
  return m;
}

function attachHair(body, hairG, color) {
  if (!hairG) return;
  const bm = {}; body.traverse((o) => { if (o.isBone) bm[o.name] = o; });
  const arm = body.getObjectByName('Armature') || body;
  const hs = SkeletonUtils.clone(hairG.scene);
  const list = []; hs.traverse((o) => { if (o.isSkinnedMesh) list.push(o); });
  for (const o of list) {
    const bones = o.skeleton.bones.map((b) => bm[b.name]);
    if (bones.some((b) => !b)) continue;
    o.bind(new THREE.Skeleton(bones, o.skeleton.boneInverses), o.bindMatrix);
    o.material = o.material.clone(); o.material.color.set(color);
    o.castShadow = true; o.frustumCulled = false;
    arm.add(o);
  }
}

function boneMap(root) { const m = {}; root.traverse((o) => { if (o.isBone) m[o.name] = o; }); return m; }

// 测量某个动作第 t 秒时骨盆 / 头相对根节点的位置（用于坐、躺、游泳时把身体对准座位/床/水面）
function calibrate() {
  const body = SkeletonUtils.clone(BASE.bodies.male.scene);
  const mixer = new THREE.AnimationMixer(body);
  const bm = boneMap(body);
  const out = {};
  for (const [k, clip, t] of [['idle', 'Idle_Loop', 0], ['sit', 'Sitting_Idle_Loop', 0], ['lie', 'LayToIdle', 0], ['swim', 'Swim_Fwd_Loop', 0.3], ['tread', 'Swim_Idle_Loop', 0], ['slide', 'Slide_Loop', 0], ['surf', 'Crouch_Idle_Loop', 0]]) {
    const c = BASE.clips.male[clip]; if (!c) continue;
    mixer.stopAllAction();
    const a = mixer.clipAction(c); a.reset().play(); mixer.setTime(t);
    body.updateMatrixWorld(true);
    const p = new V3(); bm.pelvis.getWorldPosition(p);
    const h = new V3(); (bm.Head || bm.neck_01).getWorldPosition(h);
    out[k] = { pelvis: p.clone(), head: h.clone() };
  }
  // 手部补偿：Idle 姿势下让挂在手上的物体保持“竖直、朝前”
  mixer.stopAllAction(); const ai = mixer.clipAction(BASE.clips.male.Idle_Loop); ai.reset().play(); mixer.setTime(0); body.updateMatrixWorld(true);
  const comp = {};
  for (const [k, b] of [['handR', 'hand_r'], ['handL', 'hand_l'], ['head', 'Head']]) {
    const bone = bm[b]; if (!bone) continue;
    const q = new THREE.Quaternion(); bone.getWorldQuaternion(q);
    const s = new V3(); bone.getWorldScale(s);
    comp[k] = { q: q.invert(), s: 1 / s.x };
  }
  out.comp = comp;
  return out;
}

const _e = new THREE.Euler(), _q2 = new THREE.Quaternion();
function gltfAvatar(o) {
  const female = o.female ?? (o.longHair || o.buns);
  const src = female ? BASE.bodies.female : BASE.bodies.male;
  const clips = BASE.clips[female ? 'female' : 'male'];
  const body = SkeletonUtils.clone(src.scene);
  const root = new THREE.Group(); root.add(body); root.userData.avatarRoot = true;
  body.traverse((c) => {
    if (c.isMesh) {
      c.castShadow = true; c.receiveShadow = true; c.frustumCulled = false;
      if (c.isSkinnedMesh && c.geometry.attributes.aCloth) c.material = clothMaterial(c.material, { ...o, skinTint: o.skinTint ?? (o.skin && typeof o.skin === 'number' && o.skin !== 0xf2c9a0 ? skinTintOf(o.skin) : 0xffffff) });
    }
  });
  const hairStyle = o.hairStyle || (o.chefHat || o.cap ? 'Buzzed' : female ? (o.buns ? 'Buns' : 'Long') : pick(['SimpleParted', 'SimpleParted', 'Buzzed']));
  attachHair(body, BASE.hair[hairStyle], o.hair ?? 0x2a1d15);
  if (o.beard) attachHair(body, BASE.hair.Beard, o.hair ?? 0x2a1d15);
  const bm = boneMap(body);
  // 帽子 / 眼镜之类挂在头骨上
  const headSock = new THREE.Group(); if (bm.Head) { bm.Head.add(headSock); const c = BASE.cal.comp.head; headSock.quaternion.copy(c.q); headSock.scale.setScalar(c.s); }
  const sock = (name, key) => { const g = new THREE.Group(); if (bm[name]) { bm[name].add(g); const c = BASE.cal.comp[key]; if (c) { g.quaternion.copy(c.q); g.scale.setScalar(c.s); } } return g; };
  const handR = sock('hand_r', 'handR'), handL = sock('hand_l', 'handL');
  if (o.chefHat) { const hm = mat(0xffffff, { roughness: 0.8 }); const a = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.09, 0.2, 16), hm); a.position.y = 0.2; const b = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 10), hm); b.position.y = 0.32; headSock.add(a, b); }
  if (o.cap) { const cm = mat(o.cap, { roughness: 0.7 }); const a = new THREE.Mesh(new THREE.SphereGeometry(0.115, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), cm); a.position.y = 0.1; const b = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.012, 0.1), cm); b.position.set(0, 0.1, 0.12); headSock.add(a, b); }
  if (o.glasses) { const gm = mat(0x111111, { roughness: 0.15, metalness: 0.6 }); for (const ex of [-0.035, 0.035]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.008, 16), gm); l.rotation.x = Math.PI / 2; l.position.set(ex, 0.075, 0.1); headSock.add(l); } }

  const mixer = new THREE.AnimationMixer(body);
  const actionsCache = {};
  const act = (name) => {
    const cn = CLIP[name] || name; const c = clips[cn]; if (!c) return null;
    if (!actionsCache[cn]) actionsCache[cn] = mixer.clipAction(c);
    return actionsCache[cn];
  };
  let curName = null, curAct = null, overrideName = null, ovW = 0, onceState = null;
  const ovCur = {};
  function fadeTo(name, fade, loop = true, speed = 1) {
    const a = act(name); if (!a) return null;
    if (name === 'lie') { // 躺下 = LayToIdle 冻结在第 0 帧
      if (a !== curAct) { a.reset(); a.enabled = true; a.setEffectiveWeight(1); a.play(); if (curAct) curAct.crossFadeTo(a, fade, false); }
      a.paused = false; a.time = 0; a.timeScale = 0; a.setLoop(THREE.LoopRepeat, Infinity); curAct = a; return a;
    }
    if (a === curAct && loop) { a.timeScale = speed; return a; }
    a.reset(); a.enabled = true; a.setEffectiveWeight(1); a.timeScale = speed;
    a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1); a.clampWhenFinished = !loop;
    if (name === 'lie') { a.timeScale = 0; a.time = 0; }
    a.play();
    if (curAct && curAct !== a) curAct.crossFadeTo(a, fade, false);
    curAct = a;
    return a;
  }
  const api = {
    root, kind: 'skinned', bones: bm, body,
    get current() { return onceState ? onceState.name : curName; },
    play(name, opt = {}) {
      if (name === curName && !onceState) { if (curAct && opt.speed) curAct.timeScale = opt.speed; return; }
      curName = name; overrideName = OVERRIDES[name] ? name : null;
      if (!onceState) fadeTo(name, opt.fade ?? 0.3, true, opt.speed ?? 1);
    },
    once(name, opt = {}) {
      return new Promise((res) => {
        const a = fadeTo(name, opt.fade ?? 0.2, false, opt.speed ?? 1);
        if (!a) { res(); return; }
        if (opt.reverse) { a.timeScale = -(opt.speed ?? 1); a.time = a.getClip().duration; }
        const dur = (opt.dur ?? a.getClip().duration / (opt.speed ?? 1)) - (opt.cut ?? 0.15);
        onceState = { name, t: 0, dur: Math.max(0.1, dur), res };
      });
    },
    attach(obj, where) { const p = ({ handR, handL, head: headSock })[where]; p.add(obj); showBones(p); return obj; },
    update(dt, o2 = {}) {
      if (curAct && !onceState && (curName === 'walk' || curName === 'run' || curName === 'sprint')) {
        const sp = o2.speed ?? 0;
        curAct.timeScale = curName === 'walk' ? clamp(sp / 1.45, 0.6, 1.8) : curName === 'run' ? clamp(sp / 4.0, 0.7, 1.5) : clamp(sp / 6.2, 0.8, 1.4);
      }
      mixer.update(dt);
      if (onceState) {
        onceState.t += dt;
        if (onceState.t >= onceState.dur) { const r = onceState.res; onceState = null; if (curName) fadeTo(curName, 0.25, true); r(); }
      }
      // 程序化修正（平滑混入/淡出）
      const target = overrideName && !onceState ? 1 : 0;
      ovW = lerp(ovW, target, damp(8, dt));
      if (ovW > 0.01) {
        const fn = OVERRIDES[overrideName || api._lastOv]; if (overrideName) api._lastOv = overrideName;
        if (fn) {
          const ofs = fn(performance.now() / 1000);
          for (const bn in ofs) {
            const b = bm[bn]; if (!b) continue;
            const [x, y, z] = ofs[bn];
            _e.set(x * ovW, y * ovW, z * ovW); _q2.setFromEuler(_e); b.quaternion.multiply(_q2);
          }
        }
      }
    },
  };
  api.play(o.initial || 'idle');
  return api;
}
function skinTintOf(c) {
  const col = new THREE.Color(c); const ref = new THREE.Color(0xf2c9a0);
  return new THREE.Color(clamp(col.r / ref.r, 0.2, 1.2), clamp(col.g / ref.g, 0.2, 1.2), clamp(col.b / ref.b, 0.2, 1.2)).getHex();
}
export function calibration() { return BASE ? BASE.cal : null; }

export function createAvatar(o = {}) {
  if (BASE && !o.procedural) { try { return gltfAvatar(o); } catch (e) { console.warn('骨骼角色创建失败，退回程序化角色', e); } }
  return proceduralAvatar(o);
}
export { proceduralAvatar };

/** main.js 在手机上把“下面只有骨头”的骨骼分支设成 visible=false（渲染器就不用每帧遍历上千根骨头；骨骼矩阵照常更新）。
 *  往手上 / 头上挂东西时，把这一路的骨头重新设成可见，挂的东西才画得出来 */
export function showBones(o) { for (let p = o; p; p = p.parent) if (p.isBone && !p.visible) p.visible = true; }

// ============================================================
//  audio.js —— WebAudio 合成音效（无外部文件）
//  sfx(name)：splash bigsplash swish rim board bounce cheer ui gulp burp pop chime snore wind
//             clack pot cushion jump step whistle pour ice clink cutlery door sheet
//  setRush(vol, freq)：持续的水流/风声（滑梯、冲浪）
//  setAmbience('ocean'|'indoor'|'bar'...)：环境底噪
// ============================================================
let AC = null, master, oceanGain, rushGain, rushFilter, NB, roomGain, roomFilter;
const rand = (a, b) => a + Math.random() * (b - a);

function noiseBuffer(sec, brown = false) {
  const b = AC.createBuffer(1, AC.sampleRate * sec, AC.sampleRate); const d = b.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; }
  return b;
}
export function audioReady() { return !!AC; }
export function initAudio() {
  if (AC) { if (AC.state === 'suspended') AC.resume(); return; }
  try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
  master = AC.createGain(); master.gain.value = 0.7; master.connect(AC.destination);
  NB = noiseBuffer(2);
  // 海浪
  const src = AC.createBufferSource(); src.buffer = noiseBuffer(6, true); src.loop = true;
  const lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520;
  oceanGain = AC.createGain(); oceanGain.gain.value = 0.25;
  const lfo = AC.createOscillator(); lfo.frequency.value = 0.11; const lfoG = AC.createGain(); lfoG.gain.value = 0.08;
  lfo.connect(lfoG); lfoG.connect(oceanGain.gain); lfo.start();
  src.connect(lp); lp.connect(oceanGain); oceanGain.connect(master); src.start();
  // 水流 / 风
  const r = AC.createBufferSource(); r.buffer = NB; r.loop = true;
  rushFilter = AC.createBiquadFilter(); rushFilter.type = 'bandpass'; rushFilter.frequency.value = 600; rushFilter.Q.value = 0.7;
  rushGain = AC.createGain(); rushGain.gain.value = 0;
  r.connect(rushFilter); rushFilter.connect(rushGain); rushGain.connect(master); r.start();
  // 室内嗡嗡底噪（空调/人声远景）
  const rm = AC.createBufferSource(); rm.buffer = noiseBuffer(4, true); rm.loop = true;
  roomFilter = AC.createBiquadFilter(); roomFilter.type = 'bandpass'; roomFilter.frequency.value = 300; roomFilter.Q.value = 0.5;
  roomGain = AC.createGain(); roomGain.gain.value = 0;
  rm.connect(roomFilter); roomFilter.connect(roomGain); roomGain.connect(master); rm.start();
}
function env(node, t0, a, peak, d) { node.gain.setValueAtTime(0.0001, t0); node.gain.exponentialRampToValueAtTime(peak, t0 + a); node.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d); }
export function tone(type, f0, f1, dur, vol, delay = 0) {
  if (!AC) return; const t = AC.currentTime + delay;
  const o = AC.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
  const g = AC.createGain(); env(g, t, 0.005, vol, dur); o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
}
export function noise(fType, f0, f1, dur, vol, q = 0.8, delay = 0) {
  if (!AC) return; const t = AC.currentTime + delay;
  const s = AC.createBufferSource(); s.buffer = NB; s.playbackRate.value = rand(0.85, 1.15);
  const f = AC.createBiquadFilter(); f.type = fType; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = AC.createGain(); env(g, t, 0.01, vol, dur); s.connect(f); f.connect(g); g.connect(master); s.start(t); s.stop(t + dur + 0.05);
}
export function sfx(name) {
  if (!AC) return;
  const v = rand(0.92, 1.08);
  switch (name) {
    case 'splash': noise('bandpass', 1400 * v, 260, 0.8, 0.7, 0.6); noise('lowpass', 500, 120, 0.5, 0.5); break;
    case 'bigsplash': noise('bandpass', 1800 * v, 200, 1.3, 0.9, 0.5); noise('lowpass', 400, 80, 0.9, 0.7); break;
    case 'swish': noise('highpass', 3000, 1800, 0.28, 0.35, 0.5); tone('sine', 900, 1400, 0.25, 0.12, 0.05); break;
    case 'rim': tone('triangle', 520 * v, 500, 0.35, 0.35); tone('triangle', 790 * v, 760, 0.3, 0.2); break;
    case 'board': tone('sine', 170 * v, 90, 0.18, 0.5); noise('lowpass', 900, 200, 0.12, 0.3); break;
    case 'bounce': tone('sine', 150 * v, 65, 0.14, 0.55); break;
    case 'cheer': for (let i = 0; i < 4; i++) noise('bandpass', rand(900, 1800), rand(700, 1500), 1.2, 0.18, 1.5, i * 0.06); break;
    case 'ui': tone('sine', 620 * v, 960, 0.09, 0.18); break;
    case 'gulp': tone('sine', 320, 170, 0.12, 0.35); tone('sine', 300, 160, 0.12, 0.35, 0.22); break;
    case 'burp': tone('sawtooth', 95, 62, 0.55, 0.22); noise('lowpass', 300, 120, 0.5, 0.25); break;
    case 'clack': tone('sine', 2400 * v, 1800, 0.05, 0.35); noise('highpass', 4000, 3000, 0.04, 0.2); break;
    case 'pot': tone('sine', 320 * v, 140, 0.25, 0.35); noise('lowpass', 700, 150, 0.2, 0.3, 0.7, 0.05); break;
    case 'cushion': tone('sine', 220 * v, 120, 0.08, 0.2); break;
    case 'jump': tone('sine', 280, 420, 0.1, 0.08); break;
    case 'land': noise('lowpass', 400, 120, 0.12, 0.18); break;
    case 'step': noise('lowpass', 500 * v, 300, 0.05, 0.05); break;
    case 'whistle': tone('sine', 1800, 2300, 0.2, 0.1); tone('sine', 2300, 1700, 0.25, 0.1, 0.2); break;
    case 'pop': tone('sine', 500 * v, 1400, 0.06, 0.25); break;
    case 'chime': [523, 659, 784, 1046].forEach((f, i) => tone('triangle', f, f, 0.35, 0.16, i * 0.09)); break;
    case 'snore': tone('sawtooth', 70, 55, 0.9, 0.1); break;
    case 'wind': noise('bandpass', 400, 900, 2.5, 0.35, 0.4); break;
    case 'pour': noise('bandpass', 2200 * v, 1400, 0.9, 0.2, 2); break;
    case 'ice': for (let i = 0; i < 3; i++) tone('triangle', rand(2500, 3800), rand(2000, 3000), 0.06, 0.1, i * 0.07); break;
    case 'clink': tone('sine', 3100 * v, 3000, 0.4, 0.12); tone('sine', 4650 * v, 4600, 0.3, 0.06); break;
    case 'cutlery': for (let i = 0; i < 2; i++) tone('triangle', rand(2800, 3600), rand(2600, 3200), 0.05, 0.08, i * 0.12); break;
    case 'door': noise('lowpass', 300, 120, 0.3, 0.25); tone('sine', 90, 70, 0.2, 0.15, 0.2); break;
    case 'sheet': noise('highpass', 1500, 800, 0.6, 0.12, 0.5); break;
  }
}
// ============================================================
//  台球击球声：hit(kind, speed, delay)
//   kind: 'ball'（球碰球，speed = 法向相对速度 m/s）| 'tip'（皮头击球，speed = 杆速 m/s）
//         'cushion'（碰库，speed = 法向速度）| 'jaw'（袋角皮革 / 木头，speed = 法向速度）| 'pot'（落袋进网）
//   声音在初始化时一次渲染成几段 AudioBuffer（每种 3 个变体），每次击球只建 3 个节点：
//   buffer source（随机微变调）→ 低通（越轻越闷）→ 增益（越重越响）→ master
// ============================================================
let HB = null;                       // { ball: [buf×3], tip: [...], cushion, jaw, pot }
const _voices = [];                  // 正在响的声音的结束时间（限制同时发声数）
const _starts = [];                  // 最近几次击球的开始时间（同一刻叠太多就压低音量）
const MAX_VOICES = 12;
/** 几个衰减正弦 + 一小段带通噪声 → Float32Array（离线合成，只在初始化时跑） */
function synth(sr, dur, parts, noiseP, seed) {
  const n = Math.round(sr * dur), d = new Float32Array(n);
  let s = seed * 9301 + 49297; const rnd = () => ((s = (s * 233280 + 49297) % 233280) / 233280) * 2 - 1;
  for (const [f, a, tau, t0 = 0, ph = 0] of parts) {
    const w = 2 * Math.PI * f / sr, i0 = Math.round(t0 * sr), atk = 0.00035 * sr;
    for (let i = i0; i < n; i++) { const k = i - i0, e = Math.exp(-k / (tau * sr)) * (1 - Math.exp(-k / atk)); if (e < 1e-5 && k > atk * 4) break; d[i] += a * e * Math.sin(w * k + ph); }
  }
  if (noiseP) {
    // 噪声：一阶高通 hp、一阶低通 lp（Hz），指数衰减 tau，起始 t0
    for (const [amp, hp, lp, tau, t0 = 0, rise = 0.0002] of noiseP) {
      const ah = Math.exp(-2 * Math.PI * hp / sr), al = 1 - Math.exp(-2 * Math.PI * lp / sr);
      let px = 0, yh = 0, yl = 0; const i0 = Math.round(t0 * sr);
      for (let i = i0; i < n; i++) {
        const k = i - i0, e = Math.exp(-k / (tau * sr)) * (1 - Math.exp(-k / (rise * sr))); if (e < 1e-5 && k > rise * sr * 4) break;
        const x = rnd(); yh = ah * (yh + x - px); px = x; yl += al * (yh - yl); d[i] += amp * e * yl;
      }
    }
  }
  let pk = 0; for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(d[i]));
  const k = pk > 0 ? 1 / pk : 1; for (let i = 0; i < n; i++) d[i] *= k;
  // 尾巴 3 ms 淡出，避免截断爆音
  const fade = Math.round(0.003 * sr); for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
  return d;
}
function toBuf(ctx, data) { const b = ctx.createBuffer(1, data.length, ctx.sampleRate); b.getChannelData(0).set(data); return b; }
/** 给某个 AudioContext（实时或离线）建一套击球声 */
function makeHitBank(ctx) {
  const sr = ctx.sampleRate, bank = { ball: [], tip: [], cushion: [], jaw: [], pot: [] };
  for (let v = 0; v < 3; v++) {
    const j = (x) => x * (1 + (v - 1) * 0.035);
    // 酚醛树脂球互撞：极短的宽带“嗒”（0.3 ms 起音）+ 2–8 kHz 的几个快衰减模态，4.4 kHz 那个稍长一点 = 轻微的“叮”
    bank.ball.push(toBuf(ctx, synth(sr, 0.075, [
      [j(2650), 0.45, 0.0055], [j(3550), 0.7, 0.0075], [j(4400), 1.0, 0.0105, 0, 0.7], [j(5900), 0.6, 0.0055, 0, 1.3], [j(7600), 0.38, 0.0038], [j(9800), 0.2, 0.0025],
    ], [[1.5, 1800, 9500, 0.0009]], 11 + v)));
    // 皮头击球：比球碰球低、软一点的“咚”（皮头 + 杆身的木头共鸣）
    bank.tip.push(toBuf(ctx, synth(sr, 0.08, [
      [j(430), 0.55, 0.011], [j(1150), 0.8, 0.0075, 0, 0.4], [j(1850), 1.0, 0.0055], [j(2700), 0.5, 0.0035], [j(3900), 0.18, 0.0022],
    ], [[1.1, 500, 4200, 0.0016]], 23 + v)));
    // 碰库：橡胶库边 + 木框的闷响，带一点中频敲击
    bank.cushion.push(toBuf(ctx, synth(sr, 0.16, [
      [j(115), 1.0, 0.024], [j(190), 0.75, 0.017, 0, 0.5], [j(320), 0.4, 0.011], [j(880), 0.28, 0.006], [j(1500), 0.12, 0.0035],
    ], [[0.9, 120, 1600, 0.006]], 37 + v)));
    // 袋角：皮革包着的木头，比库边硬、更“咔”
    bank.jaw.push(toBuf(ctx, synth(sr, 0.12, [
      [j(170), 0.7, 0.016], [j(640), 0.8, 0.009], [j(1350), 1.0, 0.006, 0, 0.6], [j(2250), 0.55, 0.004], [j(3400), 0.25, 0.0026],
    ], [[1.0, 400, 5000, 0.0018]], 41 + v)));
    // 落袋：先擦过皮革袋口，再掉进袋网（闷的“噗”+ 网兜沙沙声 + 碰到网里别的球的小“嗒”）
    bank.pot.push(toBuf(ctx, synth(sr, 0.42, [
      [j(620), 0.25, 0.006], [j(1400), 0.18, 0.004],
      [j(105), 1.0, 0.045, 0.05], [j(170), 0.7, 0.03, 0.05, 0.4], [j(300), 0.3, 0.018, 0.05],
      [j(3300), 0.22, 0.004, 0.095 + v * 0.012], [j(4500), 0.14, 0.003, 0.095 + v * 0.012], [j(3700), 0.1, 0.003, 0.16 + v * 0.02],
    ], [[0.35, 300, 2500, 0.004], [0.5, 150, 900, 0.09, 0.05, 0.012]], 53 + v)));
  }
  return bank;
}
/** 每种声音：响度 / 亮度怎么随速度变（s = 0..1 归一化的力度） */
const HIT_SPEC = {
  ball: { vmax: 5, peak: 0.3, floor: 0.1, gExp: 0.62, lp0: 3200, lp1: 15000, rate: 0.05 },
  tip: { vmax: 6.4, peak: 0.3, floor: 0.12, gExp: 0.7, lp0: 2200, lp1: 9000, rate: 0.04 },
  cushion: { vmax: 4, peak: 0.42, floor: 0.08, gExp: 0.7, lp0: 900, lp1: 4000, rate: 0.06 },
  jaw: { vmax: 4, peak: 0.34, floor: 0.08, gExp: 0.65, lp0: 1800, lp1: 9000, rate: 0.06 },
  pot: { vmax: 3, peak: 0.36, floor: 0.45, gExp: 0.5, lp0: 2500, lp1: 6000, rate: 0.05 },
};
/**
 * 在 ctx 上排一次击球声：返回这次声音大约多长（秒）。
 * starts = 这个 ctx 最近几次击球的开始时间：几乎同一刻（6 ms 内）开始的击球越多，后来的越轻——
 * 开球时一堆球同时碰撞，波峰叠在一起也不会削波（6 次同时重击叠加后峰值 < 0.95）
 */
function playHit(ctx, dest, bank, kind, speed, when, starts) {
  const S = HIT_SPEC[kind], list = bank[kind]; if (!S || !list) return 0;
  const s = Math.min(1, Math.max(0, speed) / S.vmax);
  let near = 0;
  for (let i = starts.length - 1; i >= 0; i--) { const d = when - starts[i]; if (d > 0.1) starts.splice(i, 1); else if (Math.abs(d) < 0.006) near++; }
  starts.push(when);
  const buf = list[(Math.random() * list.length) | 0];
  const src = ctx.createBufferSource(); src.buffer = buf;
  // 随机微变调（±2.5%）；越重的击球音高略高一点
  src.playbackRate.value = (1 + (Math.random() * 2 - 1) * S.rate * 0.5) * (0.97 + 0.06 * s);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.55;
  lp.frequency.value = S.lp0 * Math.pow(S.lp1 / S.lp0, Math.sqrt(s)); // 轻击更闷，重击全频
  const g = ctx.createGain(); g.gain.value = S.peak * (S.floor + (1 - S.floor) * Math.pow(s, S.gExp)) / (1 + 0.35 * near);
  src.connect(lp); lp.connect(g); g.connect(dest); src.start(when);
  return buf.duration / src.playbackRate.value;
}
/** 台球击球声（见上）。delay = 推迟多少秒（同一帧里的几次碰撞按物理子步错开，不叠在同一刻） */
export function hit(kind, speed = 1, delay = 0) {
  if (!AC) return;
  if (!HB) HB = makeHitBank(AC);
  const now = AC.currentTime, when = now + Math.max(0, delay);
  // 同时发声上限：开球时几十次碰撞挤在一起，超过上限的轻碰撞直接丢掉（重的照放、挤掉最早的那个也无所谓，它已快响完）
  for (let i = _voices.length - 1; i >= 0; i--) if (_voices[i] < now) _voices.splice(i, 1);
  if (_voices.length >= MAX_VOICES && speed < HIT_SPEC[kind].vmax * 0.3) return;
  const d = playHit(AC, master, HB, kind, speed, when, _starts);
  if (d) { _voices.push(when + d); if (_voices.length > MAX_VOICES * 2) _voices.shift(); }
}
/**
 * 测试用：用 OfflineAudioContext 渲染击球声（同样的 master 0.7 增益链），返回单声道采样和采样率。
 * hits = [[kind, speed, t], ...]
 */
export async function renderHits(hits, dur = 0.5, sr = 48000) {
  const ctx = new OfflineAudioContext(1, Math.round(sr * dur), sr);
  const m = ctx.createGain(); m.gain.value = 0.7; m.connect(ctx.destination);
  const bank = makeHitBank(ctx), starts = [];
  for (const [k, sp, t = 0] of hits) playHit(ctx, m, bank, k, sp, t, starts);
  const buf = await ctx.startRendering();
  return { data: buf.getChannelData(0), sr };
}
export function setRush(vol, freq) {
  if (!AC) return;
  rushGain.gain.setTargetAtTime(vol, AC.currentTime, 0.08);
  rushFilter.frequency.setTargetAtTime(freq, AC.currentTime, 0.08);
}
/** kind: 'ocean'（露天）| 'indoor' | 'bar'（更暖更吵）| 'quiet' */
export function setAmbience(kind) {
  if (!AC) return;
  const t = AC.currentTime;
  oceanGain.gain.setTargetAtTime(kind === 'ocean' ? 0.25 : 0.05, t, 0.5);
  roomGain.gain.setTargetAtTime(kind === 'bar' ? 0.12 : kind === 'indoor' ? 0.05 : 0, t, 0.5);
  roomFilter.frequency.setTargetAtTime(kind === 'bar' ? 420 : 260, t, 0.5);
}

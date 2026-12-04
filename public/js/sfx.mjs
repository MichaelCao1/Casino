// 轻量零依赖 WebAudio 合成音效（无音频文件依赖，Node 环境下安全静默）。
const STORAGE_KEY = 'arena.sfx.muted';

let audioCtx = null;
let mutedCache = null;

function readMuted() {
  if (mutedCache !== null) return mutedCache;
  try {
    mutedCache = typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    mutedCache = false;
  }
  return mutedCache;
}

export function isMuted() {
  return readMuted();
}

export function setMuted(val) {
  mutedCache = Boolean(val);
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, mutedCache ? '1' : '0');
  } catch { /* ignore */ }
  return mutedCache;
}

export function toggleMute() {
  return setMuted(!isMuted());
}

function getCtx() {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}

function tone(ctx, { freq = 440, endFreq = null, dur = 0.08, type = 'triangle', gain = 0.12, delay = 0 } = {}) {
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (endFreq != null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.01);
}

function noise(ctx, { dur = 0.09, gain = 0.1, filterFreq = 900, delay = 0 } = {}) {
  const sampleRate = ctx.sampleRate || 44100;
  const len = Math.max(1, Math.floor(sampleRate * dur));
  const buf = ctx.createBuffer(1, len, sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const flt = ctx.createBiquadFilter();
  flt.type = 'bandpass';
  flt.frequency.value = filterFreq;
  const g = ctx.createGain();
  const t0 = ctx.currentTime + delay;
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(flt);
  flt.connect(g);
  g.connect(ctx.destination);
  src.start(t0);
}

export function playSfx(kind) {
  if (readMuted()) return;
  try {
    const ctx = getCtx();
    if (!ctx) return;
    switch (kind) {
      case 'place':
        tone(ctx, { freq: 310, endFreq: 140, dur: 0.055, type: 'triangle', gain: 0.14 });
        break;
      case 'capture':
        tone(ctx, { freq: 420, endFreq: 180, dur: 0.075, type: 'sawtooth', gain: 0.11 });
        break;
      case 'tile':
        tone(ctx, { freq: 720, endFreq: 480, dur: 0.045, type: 'triangle', gain: 0.1 });
        noise(ctx, { dur: 0.03, gain: 0.08, filterFreq: 2200 });
        break;
      case 'claim':
        tone(ctx, { freq: 523, dur: 0.07, type: 'sine', gain: 0.11 });
        tone(ctx, { freq: 659, dur: 0.09, type: 'sine', gain: 0.11, delay: 0.06 });
        break;
      case 'card':
        noise(ctx, { dur: 0.04, gain: 0.09, filterFreq: 1800 });
        break;
      case 'chip':
        tone(ctx, { freq: 1480, endFreq: 1220, dur: 0.04, type: 'sine', gain: 0.07 });
        tone(ctx, { freq: 1820, endFreq: 1500, dur: 0.045, type: 'sine', gain: 0.06, delay: 0.03 });
        break;
      case 'fire':
        tone(ctx, { freq: 240, endFreq: 72, dur: 0.1, type: 'sawtooth', gain: 0.12 });
        noise(ctx, { dur: 0.07, gain: 0.12, filterFreq: 750 });
        break;
      case 'bounce':
        tone(ctx, { freq: 880, endFreq: 1320, dur: 0.06, type: 'sine', gain: 0.08 });
        break;
      case 'boom':
        tone(ctx, { freq: 120, endFreq: 36, dur: 0.24, type: 'sawtooth', gain: 0.16 });
        noise(ctx, { dur: 0.22, gain: 0.18, filterFreq: 320 });
        break;
      case 'clear':
        tone(ctx, { freq: 523, dur: 0.07, type: 'triangle', gain: 0.11 });
        tone(ctx, { freq: 659, dur: 0.07, type: 'triangle', gain: 0.11, delay: 0.05 });
        tone(ctx, { freq: 784, dur: 0.11, type: 'triangle', gain: 0.12, delay: 0.1 });
        break;
      case 'win':
        tone(ctx, { freq: 523, dur: 0.1, type: 'triangle', gain: 0.12 });
        tone(ctx, { freq: 659, dur: 0.1, type: 'triangle', gain: 0.12, delay: 0.09 });
        tone(ctx, { freq: 784, dur: 0.16, type: 'triangle', gain: 0.14, delay: 0.18 });
        break;
      case 'lose':
        tone(ctx, { freq: 330, endFreq: 240, dur: 0.14, type: 'triangle', gain: 0.1 });
        tone(ctx, { freq: 240, endFreq: 175, dur: 0.18, type: 'triangle', gain: 0.1, delay: 0.12 });
        break;
      default:
        tone(ctx, { freq: 480, dur: 0.04, type: 'sine', gain: 0.07 });
    }
  } catch { /* ignore audio errors */ }
}

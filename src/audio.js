import { clamp, lerp, smooth, rng } from './util.js';

// Everything is synthesised: engine loops are rendered at load from simulated exhaust pulses.
const LOOPS = [1800, 3400, 5200, 7000, 8300];
export class Audio {
  constructor() { this.on = true; this.ready = false; }
  unlock() {
    if (this.ctx) { if (this.ctx.state !== 'running') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* optional API */ }
    const c = (this.ctx = new AC({ latencyHint: 'interactive' })); this.master = c.createGain(); this.master.gain.value = 0; const lim = c.createDynamicsCompressor(); lim.threshold.value = -12; lim.ratio.value = 8; lim.attack.value = 0.003; lim.release.value = 0.12; this.master.connect(lim).connect(c.destination); c.resume(); setTimeout(() => this.build(), 0);
  }
  build() {
    const c = this.ctx; this.loops = { on: LOOPS.map((r, i) => this.renderEngine(r, true, i)), off: LOOPS.map((r, i) => this.renderEngine(r, false, i + 9)) };
    this.engine = this.voice(1); this.rival = [this.voice(0), this.voice(0)]; const nb = (this.noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate)), d = nb.getChannelData(0), r = rng(2); let b = 0; for (let i = 0; i < d.length; i++) { const w = r() * 2 - 1; b = b * 0.6 + w * 0.4; d[i] = b; }
    this.wind = this.noise('bandpass', 420, 0.6); this.road = this.noise('lowpass', 160, 0.4); this.gravel = this.noise('bandpass', 950, 0.5); this.squeal = this.noise('bandpass', 1050, 9); this.squeal2 = this.noise('bandpass', 1480, 14); this.scrape = this.noise('bandpass', 2600, 1.2);
    this.whine = c.createOscillator(); this.whine.type = 'triangle'; this.whineG = c.createGain(); this.whineG.gain.value = 0; this.whine.connect(this.whineG).connect(this.master); this.whine.start();
    this.kerbO = c.createOscillator(); this.kerbO.type = 'square'; const kf = c.createBiquadFilter(); kf.type = 'lowpass'; kf.frequency.value = 190; this.kerbG = c.createGain(); this.kerbG.gain.value = 0; this.kerbO.connect(kf).connect(this.kerbG).connect(this.master); this.kerbO.start(); this.ready = true; this.setOn(this.on);
  }
  setOn(v) { this.on = v; if (this.ctx && this.ready) this.master.gain.setTargetAtTime(v && !this.muted ? 0.85 : 0, this.ctx.currentTime, 0.06); }
  mute(m) { this.muted = m; this.setOn(this.on); }
  noise(type, f, q) { const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true; const bf = c.createBiquadFilter(); bf.type = type; bf.frequency.value = f; bf.Q.value = q; const g = c.createGain(); g.gain.value = 0; s.connect(bf).connect(g).connect(this.master); s.start(0, Math.random()); return { f: bf.frequency, g: g.gain }; }
  // One loop = 8 engine cycles of a V8 (8 firings per 720 degrees) through exhaust resonances
  renderEngine(rpm, load, seed) {
    const sr = this.ctx.sampleRate, cyc = 8, len = Math.round((sr * 120 * cyc) / rpm), x = new Float32Array(len), r = rng(seed + 31), order = [1, 0.86, 1.06, 0.9, 0.97, 1.09, 0.84, 1.02], jit = [0, 0.014, -0.01, 0.018, -0.006, 0.008, -0.016, 0.005], per = len / (cyc * 8);
    for (let k = 0; k < cyc * 8; k++) { const cy = k & 7, amp = order[cy] * (0.93 + r() * 0.14) * (load ? 1 : 0.55 + r() * 0.35), t0 = (k + jit[cy] * 2) * per, w = per * (load ? 0.34 : 0.5); for (let i = 0; i < per * 1.9; i++) { const u = i / w, p = u < 1 ? Math.sin(Math.PI * Math.pow(u, 0.55)) : -0.42 * Math.exp(-(u - 1) * 2.4) * Math.sin((u - 1) * 3.4), n = (r() - 0.5) * (load ? 0.34 : 0.2) * Math.exp(-u * 1.7); x[(((Math.round(t0) + i) % len) + len) % len] += amp * (p + n); } }
    const out = new Float32Array(len), bq = (f, q, g) => { const w = (2 * Math.PI * f) / sr, a = Math.sin(w) / (2 * q), a0 = 1 + a, b0 = a / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - a) / a0; let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let pass = 0; pass < 2; pass++) for (let i = 0; i < len; i++) { const y = b0 * x[i] - b0 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = y; if (pass) out[i] += y * g; } };
    bq(95, 0.8, 1.0); bq(210, 1.6, 1.15); bq(430, 2, load ? 0.95 : 0.55); bq(880, 2.2, load ? 0.8 : 0.32); bq(1750, 1.8, load ? 0.6 : 0.16); bq(3300, 1.5, load ? 0.34 : 0.07); for (let i = 0; i < len; i++) out[i] += x[i] * 0.16;
    let m = 0; for (let i = 0; i < len; i++) m += out[i] * out[i]; m = Math.sqrt(m / len); const drive = load ? 1.5 : 1.0; for (let i = 0; i < len; i++) out[i] = Math.tanh((out[i] / m) * 0.45 * drive) * 0.62; const b = this.ctx.createBuffer(1, len, sr); b.copyToChannel(out, 0); return b;
  }
  voice() {
    const c = this.ctx, g = c.createGain(); g.gain.value = 0; const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6000; const pan = c.createStereoPanner ? c.createStereoPanner() : c.createGain(); lp.connect(g).connect(pan).connect(this.master);
    const mk = (bufs) => bufs.map((b) => { const s = c.createBufferSource(); s.buffer = b; s.loop = true; const q = c.createGain(); q.gain.value = 0; s.connect(q).connect(lp); s.start(); return { s, q }; }); return { g, lp, pan, on: mk(this.loops.on), off: mk(this.loops.off) };
  }
  setVoice(v, rpm, load, vol, pan = 0, dop = 1, tone = 1) {
    const t = this.ctx.currentTime, k = 0.025; v.g.gain.setTargetAtTime(vol, t, k); v.lp.frequency.setTargetAtTime(lerp(1500, 11000, load) * tone, t, k); if (v.pan.pan) v.pan.pan.setTargetAtTime(clamp(pan, -0.8, 0.8), t, 0.05);
    let i = 0; while (i < LOOPS.length - 2 && rpm > LOOPS[i + 1]) i++; const f = clamp((rpm - LOOPS[i]) / (LOOPS[i + 1] - LOOPS[i]), 0, 1);
    for (const [set, w] of [[v.on, Math.sqrt(load)], [v.off, Math.sqrt(1 - load) * 0.75]]) set.forEach((o, j) => { const a = j === i ? Math.cos(f * 1.5708) : j === i + 1 ? Math.sin(f * 1.5708) : 0; o.q.gain.setTargetAtTime(a * w, t, k); if (a > 0) o.s.playbackRate.setTargetAtTime((rpm / LOOPS[j]) * dop, t, 0.018); });
  }
  update(c, s) { // c: player's car, s: scene info from the game loop
    if (!this.ready || !this.on) return; const t = this.ctx.currentTime, v = c.speed, set = (p, x, k = 0.05) => p.setTargetAtTime(x, t, k), load = clamp((c.rev ?? 0) + (c.shiftT > 0 ? 0 : c.throttle) * (c.reverse ? 0 : 1) + (c.reverse ? c.brake : 0), 0, 1);
    this.load = lerp(this.load ?? 0, load, 0.25); this.setVoice(this.engine, c.rpm, this.load, s.inside ? 0.5 : 0.42 + this.load * 0.12, 0, 1, s.inside ? 0.6 : 1);
    set(this.whine.frequency, 180 + v * 21); set(this.whineG.gain, clamp(v / 60, 0, 1) * (s.inside ? 0.035 : 0.012)); set(this.wind.f, 300 + v * 11); set(this.wind.g, (v / 80) ** 2 * 0.5); set(this.road.g, clamp(v / 50, 0, 1) * 0.5);
    set(this.gravel.g, c.offroad * clamp(v / 22, 0, 1) * 0.75); const kerb = c.surf.filter((q) => q === 1).length; set(this.kerbO.frequency, clamp(v / 1.5, 6, 60)); set(this.kerbG.gain, kerb ? Math.min(0.5, 0.2 + kerb * 0.1) * clamp(v / 15, 0, 1) : 0, 0.02);
    const sl = Math.max(smooth(0.1, 0.24, Math.abs(c.slipR)), smooth(0.12, 0.24, Math.abs(c.slipF)) * 0.8, c.spin * 0.7, c.brake > 0.95 && v > 12 ? 0.12 : 0) * clamp(v / 9, 0, 1) * (1 - c.offroad), wb = Math.sin(t * 31) * 25; set(this.squeal.f, 900 + sl * 200 + v * 2 + wb); set(this.squeal2.f, 1350 + sl * 260 + v * 3 - wb); set(this.squeal.g, sl * 1.15, 0.04); set(this.squeal2.g, sl * 0.8, 0.04); set(this.scrape.g, c.scrape * 0.5, 0.02);
    if (c.impact > 0.12 && t - (this.hitT || 0) > 0.22) { this.hitT = t; this.thump(c.impact); } if (c.shifted) { if (c.shifted > 0 && c.throttle > 0.7) this.pop(0.35); else if (c.rpm > 5200) { this.pop(0.22); setTimeout(() => this.pop(0.16), 70); } c.shifted = 0; }
    s.rivals.forEach((r, i) => { const q = this.rival[i]; if (!q) return; r ? this.setVoice(q, r.rpm, r.throttle > 0.3 ? 0.9 : 0.1, 0.5 / (1 + (r.d / 7) ** 1.7), r.pan, r.dop, 0.75) : q.g.gain.setTargetAtTime(0, t, 0.1); });
  }
  burst(f, q, g, dur, type = 'bandpass') { const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noiseBuf; const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; const a = c.createGain(), t = c.currentTime; a.gain.setValueAtTime(g, t); a.gain.exponentialRampToValueAtTime(0.0008, t + dur); s.connect(b).connect(a).connect(this.master); s.start(t, Math.random()); s.stop(t + dur); }
  pop(g) { if (this.ready) this.burst(700 + Math.random() * 500, 0.7, g * 1.8, 0.09); }
  thump(i) { this.burst(130, 0.6, 1.6 * i + 0.3, 0.32, 'lowpass'); this.burst(1900, 0.8, 0.9 * i, 0.16); }
  beep(f, d = 0.16, g = 0.22) { if (!this.ready) return; const c = this.ctx, o = c.createOscillator(), a = c.createGain(), t = c.currentTime; o.frequency.value = f; o.type = 'triangle'; a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(g, t + 0.008); a.gain.setValueAtTime(g, t + d * 0.7); a.gain.linearRampToValueAtTime(0, t + d); o.connect(a).connect(this.master); o.start(); o.stop(t + d); }
}

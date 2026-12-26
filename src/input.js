import { clamp, damp } from './util.js';

// Touch (slide / buttons / tilt), keyboard and gamepad merged into steer, throttle, brake
export class Input {
  constructor(settings) {
    this.s = settings; this.steer = this.throttle = this.brake = 0; this.keys = new Set(); this.touch = { gas: 0, brake: 0, left: 0, right: 0, slide: 0 }; this.tilt = 0; this.tiltZero = null; this.ptr = new Map(); this.on = {}; this.used = 'touch';
    const map = { ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r', ArrowUp: 'g', KeyW: 'g', ArrowDown: 'b', KeyS: 'b', Space: 'b' };
    addEventListener('keydown', (e) => { if (e.target.closest?.('input')) return; if (e.target.closest?.('button,input') && e.code === 'Space') return; const k = map[e.code]; if (k) { this.keys.add(k); this.used = 'keys'; e.preventDefault(); } if (!e.repeat) { if (e.code === 'KeyC') this.on.camera?.(); if (e.code === 'Escape' || e.code === 'KeyP') this.on.pause?.(); if (e.code === 'KeyR') this.on.reset?.(); if (e.code === 'KeyE') this.on.shift?.(1); if (e.code === 'KeyQ') this.on.shift?.(-1); } });
    addEventListener('keyup', (e) => { const k = map[e.code]; if (k) this.keys.delete(k); }); addEventListener('blur', () => this.clear());
    this.onTilt = (e) => { if (e.beta == null) return; const a = (screen.orientation?.angle ?? window.orientation ?? 0) % 360; let v = a === 90 ? e.beta : a === 270 || a === -90 ? -e.beta : a === 180 ? -e.gamma : e.gamma; if (this.tiltZero === null) this.tiltZero = clamp(v, -12, 12); this.tilt = clamp((v - this.tiltZero) / 24, -1, 1); if (!this.gotTilt) { this.gotTilt = true; this.on.tilt?.(); } };
  }
  // Tilt counts as active only once readings arrive; until then steering falls back to slide
  get mode() { return this.s.steering === 'tilt' && !this.gotTilt ? 'slide' : this.s.steering; }
  // Must be called directly from a tap. iOS shows its popup once, then repeats the stored answer silently.
  async enableTilt() {
    this.tiltZero = null; if (this.gotTilt) return true; const D = window.DeviceOrientationEvent; if (!D) return false;
    if (D.requestPermission) { try { if ((await D.requestPermission()) !== 'granted') return false; } catch { return false; } }
    removeEventListener('deviceorientation', this.onTilt); addEventListener('deviceorientation', this.onTilt);
    for (let n = 0; n < 30 && !this.gotTilt; n++) await new Promise((r) => setTimeout(r, 50)); // Android can block sensors without saying so
    return !!this.gotTilt;
  }
  bind(root) {
    const zone = root.querySelector('#steer'), knob = root.querySelector('#knob'), btn = (id, k, analog) => {
      const el = root.querySelector(id), ids = new Set(); const upd = (e) => { if (analog) { const r = el.getBoundingClientRect(); this.touch[k] = clamp(0.55 + 1.3 * (1 - (e.clientY - r.top) / r.height), 0.55, 1); } else this.touch[k] = 1; };
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); ids.add(e.pointerId); try { el.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ } upd(e); el.classList.add('on'); this.used = 'touch'; }); el.addEventListener('pointermove', (e) => { if (ids.has(e.pointerId)) upd(e); });
      const up = (e) => { ids.delete(e.pointerId); if (!ids.size) { this.touch[k] = 0; el.classList.remove('on'); } }; el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', (e) => { if (e.target === el) up(e); }); // ignore the handoff from a child
    };
    btn('#gas', 'gas', true); btn('#brk', 'brake', true); btn('#left', 'left'); btn('#right', 'right');
    let id = null, x0 = 0; const R = () => clamp(innerWidth * 0.13, 58, 105); const show = (v) => { this.touch.slide = v; knob.style.transform = `translateX(${v * R()}px)`; };
    zone.addEventListener('pointerdown', (e) => { if (id !== null) return; e.preventDefault(); id = e.pointerId; try { zone.setPointerCapture(id); } catch { /* synthetic pointer */ } x0 = e.clientX; zone.classList.add('on'); const r = zone.getBoundingClientRect(), pad = zone.querySelector('#pad'); pad.style.left = clamp(e.clientX - r.left, 80, r.width - 60) + 'px'; pad.style.top = clamp(e.clientY - r.top, 50, r.height - 44) + 'px'; show(0); this.used = 'touch'; });
    zone.addEventListener('pointermove', (e) => { if (e.pointerId !== id) return; let d = (e.clientX - x0) / R(); if (Math.abs(d) > 1) { x0 += (Math.abs(d) - 1) * Math.sign(d) * R(); d = Math.sign(d); } show(d); });
    const up = (e) => { if (e.pointerId !== id) return; id = null; zone.classList.remove('on'); show(0); }; zone.addEventListener('pointerup', up); zone.addEventListener('pointercancel', up); zone.addEventListener('lostpointercapture', (e) => { if (e.target === zone) up(e); });
  }
  clear() { this.keys.clear(); for (const k in this.touch) this.touch[k] = 0; }
  update(dt, speed) {
    const K = this.keys, T = this.touch, mode = this.mode, sens = this.s.sensitivity; let dig = (K.has('r') ? 1 : 0) - (K.has('l') ? 1 : 0), an = null, g = Math.max(T.gas, K.has('g') ? 1 : 0), b = Math.max(T.brake, K.has('b') ? 1 : 0);
    if (mode === 'buttons') dig = dig || T.right - T.left; else if (mode === 'tilt') { const v = this.tilt; an = Math.sign(v) * Math.max(0, Math.abs(v) - 0.03) * 1.15; } else an = T.slide;
    const pad = navigator.getGamepads ? [...navigator.getGamepads()].find((p) => p && p.connected) : null; if (pad) { const x = pad.axes[0] || 0; if (Math.abs(x) > 0.08) an = (Math.abs(x) - 0.08) / 0.92 * Math.sign(x); g = Math.max(g, pad.buttons[7]?.value || 0, pad.buttons[0]?.value || 0); b = Math.max(b, pad.buttons[6]?.value || 0, pad.buttons[1]?.value || 0); }
    if (this.s.autoGas && b < 0.05) g = 1;
    if (dig) { const rate = (2.7 - Math.min(1.2, speed / 60)) * (Math.sign(dig) !== Math.sign(this.steer) ? 2 : 1); this.steer = clamp(this.steer + dig * rate * dt, -1, 1); }
    else if (an !== null && Math.abs(an) > 0.001) { const e = Math.sign(an) * Math.pow(Math.min(1, Math.abs(an) * sens), 1.35); this.steer = damp(this.steer, e, 18, dt); } else this.steer = damp(this.steer, 0, 9, dt);
    this.throttle = damp(this.throttle, g, g > this.throttle ? 14 : 22, dt); this.brake = damp(this.brake, b, b > this.brake ? 13 : 24, dt); if (this.brake < 0.01) this.brake = 0; if (this.throttle < 0.01) this.throttle = 0;
  }
}

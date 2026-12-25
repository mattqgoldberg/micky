import { clamp, damp, smooth } from './util.js';
import { SPEC } from './physics.js';

// Racing-line follower that drives through exactly the same physics as the player.
export class Driver {
  constructor(car, skill, seed) { this.c = car; this.skill = skill; this.off = 0; this.want = 0; this.seed = seed; this.stuck = 0; this.clock = seed * 7.3; this.launch = 0.05 + (seed * 0.37) % 0.25; this.reverse = 0; }
  update(dt, cars, racing) {
    const c = this.c, t = c.t, { i, lat } = c.loc, v = Math.max(0, c.vx); this.clock += dt;
    if (!racing) { c.throttle = 0; c.brake = 1; c.steer = 0; return; }
    if (this.launch > 0) { this.launch -= dt; c.throttle = 0; c.brake = 0; return; }
    // traffic: look for slower cars ahead in our corridor and pick a side
    let limit = 1e9, near = null, gap = 1e9;
    for (const o of cars) {
      if (o === c) continue; let ds = (o.loc.i - i + o.loc.f - c.loc.f) * t.ds; const LL = t.L; if (ds > LL / 2) ds -= LL; if (ds < -LL / 2) ds += LL;
      const dl = o.loc.lat - lat;
      if (ds > 0.5 && ds < 9 + v * 0.75 && Math.abs(dl) < 2.7 && ds < gap && o.vx < v + 3) { gap = ds; near = o; }
      if (Math.abs(ds) < 5.2 && Math.abs(dl) < 3.4) { const push = (3.3 - Math.abs(dl)) * (dl > 0 ? -1 : 1); this.want = damp(this.want, clamp(this.want + push, -4, 4), 3, dt); }
    }
    const line = t.line[t.wrap(i + 6)], hw = t.hw[i] - 1.35;
    if (near) {
      const ol = near.loc.lat, roomR = hw - ol, roomL = ol + hw, ahead = t.k[t.wrap(i + 25)]; let side = roomR > roomL ? 1 : -1; if (Math.abs(roomR - roomL) < 2.5 && Math.abs(ahead) > 0.004) side = ahead > 0 ? 1 : -1;
      this.want = damp(this.want, clamp(ol + side * 2.75, -hw, hw) - line, 2.6, dt);
      const clear = Math.abs(near.loc.lat - lat) > 2.25; if (!clear) limit = Math.max(4, near.vx + (gap - 5.6) * 0.9);
    } else this.want = damp(this.want, 0, 0.7, dt);
    this.off = damp(this.off, this.want, 3.2, dt);
    // steering: pursue a point on the (shifted) line
    const wob = Math.sin(this.clock * 0.7 + this.seed) * 0.22 * (1.05 - this.skill) * 6;
    const la = 5.5 + v * 0.36, n = la / t.ds, ii = i + c.loc.f + n, i0 = t.wrap(Math.floor(ii)), fr = ii - Math.floor(ii), i1 = (i0 + 1) % t.N, L0 = t.line[i0] + (t.line[i1] - t.line[i0]) * fr;
    const ol = clamp(L0 + this.off + wob, -t.hw[i0] + 1.1, t.hw[i0] - 1.1), X = t.x[i0] + (t.x[i1] - t.x[i0]) * fr + t.nx[i0] * ol, Z = t.z[i0] + (t.z[i1] - t.z[i0]) * fr + t.nz[i0] * ol;
    const dx = X - c.x, dz = Z - c.z, fx = Math.sin(c.yaw), fz = Math.cos(c.yaw), F = dx * fx + dz * fz, R = -dx * fz + dz * fx, eta = Math.atan2(R, F);
    const dl = Math.atan((2 * (SPEC.a + SPEC.b) * Math.sin(eta)) / Math.hypot(dx, dz)) * (1 + v * 0.0062) - c.w * 0.012; c.steer = clamp(dl / c.steerLimit(), -1, 1);
    // speed
    const p = t.speed; let vt = Math.min(p[t.wrap(i + Math.round(v * 0.07))], p[t.wrap(i + Math.round(v * 0.16))]) * (this.skill + 0.012 * Math.sin(this.clock * 0.23 + this.seed * 2));
    vt *= 1 - 0.05 * smooth(1.2, 3.5, Math.abs(this.off)) * smooth(0.004, 0.012, Math.abs(t.k[i])); if (c.offroad > 0.3) vt = Math.min(vt, 24); vt = Math.min(vt, limit);
    const e = vt - v; c.throttle = clamp(0.55 + e * 0.55, 0, 1) * (Math.abs(c.slipR) > 0.16 ? 0.4 : 1); c.brake = e < -0.6 ? clamp(-e * 0.28, 0, 1) : 0; if (c.brake > 0) c.throttle = 0;
    // recover from being beached
    if (v < 1.5) this.stuck += dt; else if (v > 5) this.stuck = 0;
  }
}

import { clamp, damp, lerp, smooth } from './util.js';
import { SURF } from './track.js';

const G = 9.81;
export const SPEC = {
  m: 1320, Iz: 2050, a: 1.46, b: 1.34, h: 0.42, r: 0.384, halfL: 2.18, halfW: 1.06,
  mu: 1.62, Cx: 0.62, Cz: 1.72, gears: [3.25, 2.34, 1.83, 1.5, 1.27, 1.1], final: 3.7, idle: 1300, red: 8100, shift: 7750,
};
const L = SPEC.a + SPEC.b;
// Torque curve (Nm) of a naturally aspirated GT V8
const TQ = [[0, 260], [1500, 380], [3000, 500], [4500, 590], [5800, 625], [7000, 600], [7800, 545], [8300, 420], [8800, 0]];
export const torque = (rpm) => { for (let i = 1; i < TQ.length; i++) if (rpm < TQ[i][0]) { const [a, x] = TQ[i - 1], [b, y] = TQ[i]; return lerp(x, y, (rpm - a) / (b - a)); } return 0; };
const GRIP = [1, 0.96, 0.5, 0.46], DRAG = [0, 0.004, 0.09, 0.3];

export class CarBody {
  constructor(track) {
    this.t = track; this.x = this.z = this.y = 0; this.yaw = 0; this.vx = this.vy = this.w = 0;
    this.steer = 0; this.throttle = 0; this.brake = 0; this.delta = 0; this.gear = 1; this.rpm = SPEC.idle; this.shiftT = 0; this.manual = false; this.reverse = false;
    this.loc = { i: 0, f: 0, lat: 0 }; this.surf = [0, 0, 0, 0]; this.ax = this.ay = 0; this.slipF = this.slipR = 0; this.spin = 0; this.wheelRot = 0;
    this.pitch = this.roll = 0; this.pV = this.rV = 0; this.gp = this.gr = 0; this.impact = 0; this.scrape = 0; this.bump = 0; this.assist = 1; this.power = 1; this.offroad = 0; this.draft = 0;
  }
  place(i, lat) {
    const t = this.t; i = t.wrap(i); this.x = t.x[i] + t.nx[i] * lat; this.z = t.z[i] + t.nz[i] * lat; this.yaw = Math.atan2(t.tx[i], t.tz[i]);
    this.vx = this.vy = this.w = 0; this.delta = 0; this.gear = 1; this.rpm = SPEC.idle; this.reverse = false; t.locate(this.x, this.z, i, this.loc); this.y = t.surfaceHeight(this.loc.i, this.loc.f, this.loc.lat); this.pose(1);
  }
  get speed() { return Math.hypot(this.vx, this.vy); }
  steerLimit() { const v = Math.max(3, Math.abs(this.vx)); return Math.min(0.56, Math.atan((L * (SPEC.mu * G + 0.0012 * SPEC.mu * v * v)) / (v * v)) + 0.115); }

  step(dt) {
    const t = this.t, S = SPEC; t.locate(this.x, this.z, this.loc.i, this.loc);
    const { i, f } = this.loc, lat = this.loc.lat, fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), rx = -fz, rz = fx;
    // per-wheel surface: FL FR RL RR
    const along = fx * t.nx[i] + fz * t.nz[i], across = rx * t.nx[i] + rz * t.nz[i];
    let mu = 0, muF = 0, muR = 0, drag = 0; this.offroad = 0;
    for (let q = 0; q < 4; q++) {
      const l = lat + along * (q < 2 ? S.a : -S.b) + across * (q & 1 ? 0.92 : -0.92), s = t.surfaceType(i, l); this.surf[q] = s;
      if (q < 2) muF += GRIP[s] / 2; else muR += GRIP[s] / 2; drag += DRAG[s] / 4; if (s >= SURF.GRASS) this.offroad += 0.25;
    }
    mu = S.mu; muF *= mu; muR *= mu * 1.05;
    const vx = this.vx, vy = this.vy, av = Math.abs(vx), sp = Math.hypot(vx, vy);
    // controls -> road wheel angle, with a touch of automatic counter-steer
    const beta = av > 6 ? Math.atan2(vy, av) : 0;
    const lim = this.steerLimit(); let target = clamp(this.steer, -1, 1) * lim;
    if (av > 8 && vx > 0) target += clamp(beta, -0.5, 0.5) * (Math.abs(beta) > 0.05 ? 0.75 * this.assist : 0.2 * this.assist);
    this.delta += clamp(target - this.delta, -5.5 * dt, 5.5 * dt); const d = this.delta;
    // loads
    const q = 0.6 * sp * sp, down = q * S.Cz * this.power ** 0, vert = clamp(1 + (vx * vx * t.vk[i]) / G, 0.55, 1.5);
    const W = S.m * G * vert, tr = (this.ax * S.m * S.h) / L;
    const Nf = Math.max(400, (W * S.b) / L - tr + down * 0.44), Nr = Math.max(400, (W * S.a) / L + tr + down * 0.56);
    const Df = muF * Nf * (1.06 - Nf * 0.0000055), Dr = muR * Nr * (1.06 - Nr * 0.0000055);
    // drivetrain
    let thr = this.throttle, brk = this.brake;
    if (this.reverse) { if (vx > 0.5) this.reverse = false; [thr, brk] = [brk, thr]; }
    const ratio = S.gears[this.gear - 1] * S.final, wr = (av / S.r) * ratio * 9.549;
    const tgtRpm = this.gear === 1 && wr < 3600 ? Math.max(wr, lerp(S.idle, 4300, thr)) : wr;
    this.rpm = damp(this.rpm, clamp(tgtRpm * (1 + this.spin * 0.25), S.idle, 8500), this.shiftT > 0 ? 18 : 40, dt);
    if (this.shiftT > 0) this.shiftT -= dt;
    let Fx = 0;
    if (this.reverse) { Fx = vx > -9 ? -thr * 5200 : 0; } else if (this.shiftT <= 0) Fx = thr * torque(Math.max(this.rpm, 1500)) * ratio * 0.9 * this.power / S.r;
    if (thr < 0.05 && !this.reverse) Fx -= Math.min(1, av / 5) * (500 + this.rpm * 0.16);
    // tyre slip angles (y to the right, yaw rate w positive turning right)
    const den = Math.max(av, 2.5), sg = vx >= 0 ? 1 : -1;
    const af = Math.atan2(vy + this.w * S.a, den) - d * sg, ar = Math.atan2(vy - this.w * S.b, den);
    const pf = Math.sin(1.42 * Math.atan(13 * af)), pr = Math.sin(1.38 * Math.atan(15.5 * ar));
    // longitudinal limits: traction control / ABS keep the tyres inside the friction circle
    const latR = Math.abs(pr), room = Math.sqrt(Math.max(0.06, 1 - latR * latR * (this.assist > 0.5 ? 0.97 : 0.8)));
    this.spin = 0; let FxR = Fx, FxF = 0; const cap = Dr * (this.assist > 0.5 ? Math.max(room, 0.3) * 0.97 : Math.max(room, 0.45) * 1.02);
    if (FxR > cap) { this.spin = clamp((FxR - cap) / cap, 0, 1); FxR = cap; }
    if (brk > 0) { const B = brk * 27500, bf = Math.min(B * 0.6, Df * 0.97), br = Math.min(B * 0.4, Dr * 0.9 * Math.max(0.35, room)); const k = Math.min(1, av / 1.2) * sg; FxF -= bf * k; FxR = FxR * (1 - brk) - br * k; }
    const cf = Math.sqrt(Math.max(0.12, 1 - (FxF / Df) ** 2)), cr = Math.sqrt(Math.max(0.12, 1 - Math.min(0.94, Math.abs(FxR / Dr)) ** 2));
    const Fyf = -Df * pf * cf, Fyr = -Dr * pr * Math.max(cr, 0.55);
    // resistances & gravity on slopes
    const gFwd = -G * t.grade[i] * (fx * t.tx[i] + fz * t.tz[i]) + G * t.bank[i] * along, gRight = G * t.bank[i] * across - G * t.grade[i] * (rx * t.tx[i] + rz * t.tz[i]);
    const aero = q * S.Cx * 2 * (1 - 0.32 * this.draft) * sg, roll = (0.013 + drag * smooth(0, 7, av)) * S.m * G * clamp(vx / 1.5, -1, 1);
    const ax = (FxR + FxF * Math.cos(d) - Fyf * Math.sin(d) - aero - roll) / S.m + gFwd, ay = (Fyf * Math.cos(d) + FxF * Math.sin(d) + Fyr - drag * 2600 * clamp(vy, -1.5, 1.5)) / S.m + gRight;
    let dw = (S.a * (Fyf * Math.cos(d) + FxF * Math.sin(d)) - S.b * Fyr) / S.Iz;
    dw -= this.w * (0.35 + this.assist * (0.55 + 5 * smooth(0.1, 0.32, Math.abs(ar)) * (Math.sign(this.w) === -Math.sign(ar) || Math.abs(ar) > 0.3 ? 1 : 0.3)));
    this.vx += (ax + this.w * vy) * dt; this.vy += (ay - this.w * vx) * dt; this.w += dw * dt;
    if (av < 5) { // kinematic blend near standstill
      const k = 1 - av / 5, kw = (this.vx * Math.tan(d)) / L; this.w = lerp(this.w, kw, Math.min(1, k * 20 * dt)); this.vy = lerp(this.vy, kw * S.b, Math.min(1, k * 20 * dt));
      if (thr < 0.02 && (brk > 0.1 || av < 0.25)) { this.vx = Math.abs(this.vx) < 0.15 ? 0 : this.vx; }
    }
    this.w = clamp(this.w, -3.2, 3.2); this.yaw -= this.w * dt;
    this.x += (fx * this.vx + rx * this.vy) * dt; this.z += (fz * this.vx + rz * this.vy) * dt;
    this.ax = damp(this.ax, ax, 14, dt); this.ay = damp(this.ay, ay, 14, dt); this.slipF = af; this.slipR = ar; this.wheelRot += (this.vx / S.r) * dt * (1 + this.spin * 0.7);
    // gearbox
    if (!this.manual && !this.reverse && this.shiftT <= 0) {
      if (wr > S.shift && this.gear < 6) this.shiftGear(1);
      else if (this.gear > 1 && wr * (S.gears[this.gear - 2] / S.gears[this.gear - 1]) < (thr > 0.6 ? 6300 : 5700)) this.shiftGear(-1);
    } else if (this.manual && this.gear > 1 && wr < 1500) this.gear--;
    this.walls(); this.impact *= Math.exp(-6 * dt); this.scrape *= Math.exp(-10 * dt);
    t.locate(this.x, this.z, this.loc.i, this.loc); this.pose(dt);
    void f;
  }
  // Looks only, for a car whose motion comes from another phone: surfaces, tyre slip, wheel spin, body pose
  ghost(dt, snap) {
    const t = this.t, S = SPEC; t.locate(this.x, this.z, this.loc.i, this.loc); const { i, lat } = this.loc, fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), along = fx * t.nx[i] + fz * t.nz[i], across = -fz * t.nx[i] + fx * t.nz[i]; this.offroad = 0;
    for (let q = 0; q < 4; q++) { const s = (this.surf[q] = t.surfaceType(i, lat + along * (q < 2 ? S.a : -S.b) + across * (q & 1 ? 0.92 : -0.92))); if (s >= SURF.GRASS) this.offroad += 0.25; }
    const den = Math.max(Math.abs(this.vx), 2.5); this.slipF = Math.atan2(this.vy + this.w * S.a, den) - this.delta * (this.vx >= 0 ? 1 : -1); this.slipR = Math.atan2(this.vy - this.w * S.b, den); this.spin = 0;
    this.wheelRot += (this.vx / S.r) * dt; this.impact *= Math.exp(-6 * dt); this.scrape *= Math.exp(-10 * dt); this.pose(snap ? 1 : dt);
  }
  shiftGear(n) {
    const g = clamp(this.gear + n, 1, 6); if (g === this.gear) return false;
    if (n < 0 && (Math.abs(this.vx) / SPEC.r) * SPEC.gears[g - 1] * SPEC.final * 9.549 > 8500) return false;
    this.gear = g; this.shiftT = n > 0 ? 0.075 : 0.05; this.shifted = n; return true;
  }
  walls() {
    const t = this.t, S = SPEC, i = this.loc.i; if (Math.abs(this.loc.lat) < Math.min(t.wallL[i], t.wallR[i]) - 2.6) return;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), rx = -fz, rz = fx, tmp = (this._w ||= {});
    for (let c = 0; c < 4; c++) {
      const cl = c < 2 ? S.halfL : -S.halfL, cw = c & 1 ? S.halfW : -S.halfW, ox = fx * cl + rx * cw, oz = fz * cl + rz * cw;
      t.locate(this.x + ox, this.z + oz, i, tmp); const right = tmp.lat > 0, wall = t.at(right ? t.wallR : t.wallL, tmp.i, tmp.f) - 0.12, pen = Math.abs(tmp.lat) - wall; if (pen <= 0) continue;
      const s = right ? -1 : 1, nx = t.nx[tmp.i] * s, nz = t.nz[tmp.i] * s; this.x += nx * pen; this.z += nz * pen; this.hit(ox, oz, nx, nz, 0.22, 0.16, 0, 0, 0);
    }
  }
  // impulse at world offset (ox,oz) along inward normal; other body's velocity optional
  hit(ox, oz, nx, nz, e, fr) {
    const S = SPEC, fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), rx = -fz, rz = fx;
    let wx = fx * this.vx + rx * this.vy, wz = fz * this.vx + rz * this.vy; const psi = -this.w; // three.js yaw rate
    const px = wx + psi * oz, pz = wz - psi * ox, vn = px * nx + pz * nz; if (vn >= 0) return 0;
    const rn = oz * nx - ox * nz, j = (-(1 + e) * vn) / (1 / S.m + (rn * rn) / S.Iz); const txx = -nz, tzz = nx, vt = px * txx + pz * tzz, rt = oz * txx - ox * tzz;
    const jt = clamp(-vt / (1 / S.m + (rt * rt) / S.Iz), -fr * j, fr * j); const ix = nx * j + txx * jt, iz = nz * j + tzz * jt;
    wx += ix / S.m; wz += iz / S.m; this.w -= ((oz * ix - ox * iz) / S.Iz) * 0.6; this.vx = wx * fx + wz * fz; this.vy = wx * rx + wz * rz;
    this.impact = Math.max(this.impact, Math.min(1, -vn / 14)); this.scrape = Math.max(this.scrape, Math.min(1, Math.abs(vt) / 30)); return j;
  }
  pose(dt) {
    const t = this.t, S = SPEC, { i, f, lat } = this.loc, fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), rx = -fz, rz = fx, tmp = (this._p ||= {}), hs = (this.hs ||= [0, 0, 0, 0]);
    let rough = 0;
    for (let q = 0; q < 4; q++) {
      const cl = q < 2 ? S.a : -S.b, cw = q & 1 ? 0.92 : -0.92, X = this.x + fx * cl + rx * cw, Z = this.z + fz * cl + rz * cw; t.locate(X, Z, i, tmp);
      hs[q] = t.surfaceHeight(tmp.i, tmp.f, tmp.lat); const s = this.surf[q], sp = Math.min(1, this.speed / 25);
      const s0 = tmp.i * t.ds + tmp.f * t.ds; if (s === SURF.KERB) { hs[q] += 0.018 * Math.sin(s0 * 5.2) * sp; rough += 0.35; } else if (s >= SURF.GRASS) { hs[q] += (0.03 * Math.sin(X * 2.1 + Z * 1.3) + 0.022 * Math.sin(Z * 3.7 - X * 1.7)) * sp; rough += 0.25; }
    }
    this.bump = rough * Math.min(1, this.speed / 30);
    const y = (hs[0] + hs[1] + hs[2] + hs[3]) / 4, gp = Math.atan(((hs[0] + hs[1] - hs[2] - hs[3]) / 2) / L), gr = Math.atan((hs[0] + hs[2] - hs[1] - hs[3]) / 2 / 1.84);
    if (dt >= 1) { this.y = y; this.gp = gp; this.gr = gr; this.pitch = this.roll = this.pV = this.rV = 0; return; }
    this.y = damp(this.y, y, 45, dt); this.gp = damp(this.gp, gp, 40, dt); this.gr = damp(this.gr, gr, 40, dt);
    // sprung body: pitch under accel/brake, roll in corners (slightly underdamped)
    const pt = clamp(this.ax * 0.0021, -0.035, 0.03), rt = clamp(this.ay * 0.0026, -0.045, 0.045);
    this.pV += ((pt - this.pitch) * 190 - this.pV * 17) * dt; this.pitch += this.pV * dt; this.rV += ((rt - this.roll) * 170 - this.rV * 15) * dt; this.roll += this.rV * dt; void lat;
  }
}

// Oriented-box collision between two cars (2D SAT) with impulse response
export function collide(A, B) {
  const dx = B.x - A.x, dz = B.z - A.z; if (dx * dx + dz * dz > 23) return 0;
  const S = SPEC, ax = [[Math.sin(A.yaw), Math.cos(A.yaw)], [-Math.cos(A.yaw), Math.sin(A.yaw)], [Math.sin(B.yaw), Math.cos(B.yaw)], [-Math.cos(B.yaw), Math.sin(B.yaw)]];
  let best = 1e9, nx = 0, nz = 0;
  for (const [x, z] of ax) {
    const ra = S.halfL * Math.abs(ax[0][0] * x + ax[0][1] * z) + S.halfW * Math.abs(ax[1][0] * x + ax[1][1] * z), rb = S.halfL * Math.abs(ax[2][0] * x + ax[2][1] * z) + S.halfW * Math.abs(ax[3][0] * x + ax[3][1] * z);
    const c = dx * x + dz * z, o = ra + rb - Math.abs(c); if (o <= 0) return 0; if (o < best) { best = o; const s = c < 0 ? 1 : -1; nx = x * s; nz = z * s; }
  } // n points from B toward A
  A.x += (nx * best) / 2; A.z += (nz * best) / 2; B.x -= (nx * best) / 2; B.z -= (nz * best) / 2;
  let cx = 0, cz = 0, k = 0; // contact point: corners of one car inside the other
  for (const [P, Q, f, r] of [[A, B, ax[0], ax[1]], [B, A, ax[2], ax[3]]]) { const g = P === A ? ax[2] : ax[0], h = P === A ? ax[3] : ax[1];
    for (let c = 0; c < 4; c++) { const l = c < 2 ? S.halfL : -S.halfL, w = c & 1 ? S.halfW : -S.halfW, X = P.x + f[0] * l + r[0] * w, Z = P.z + f[1] * l + r[1] * w, qx = X - Q.x, qz = Z - Q.z; if (Math.abs(qx * g[0] + qz * g[1]) < S.halfL + 0.15 && Math.abs(qx * h[0] + qz * h[1]) < S.halfW + 0.15) { cx += X; cz += Z; k++; } } }
  if (k) { cx /= k; cz /= k; } else { cx = (A.x + B.x) / 2; cz = (A.z + B.z) / 2; }
  const wv = (C, X, Z) => { const f = [Math.sin(C.yaw), Math.cos(C.yaw)], psi = -C.w, ox = X - C.x, oz = Z - C.z; return [f[0] * C.vx - f[1] * C.vy + psi * oz, f[1] * C.vx + f[0] * C.vy - psi * ox, ox, oz]; };
  const va = wv(A, cx, cz), vb = wv(B, cx, cz), vn = (va[0] - vb[0]) * nx + (va[1] - vb[1]) * nz; if (vn >= 0) return 0;
  const ra = va[3] * nx - va[2] * nz, rb = vb[3] * nx - vb[2] * nz, j = (-1.25 * vn) / (2 / S.m + (ra * ra + rb * rb) / S.Iz);
  const app = (C, s, v, r) => { const f = [Math.sin(C.yaw), Math.cos(C.yaw)], ix = (nx * j * s) / S.m, iz = (nz * j * s) / S.m; C.vx += ix * f[0] + iz * f[1]; C.vy += -ix * f[1] + iz * f[0]; C.w -= ((r * j * s) / S.Iz) * 0.45; };
  app(A, 1, va, ra); app(B, -1, vb, rb); const im = Math.min(1, -vn / 12); A.impact = Math.max(A.impact, im); B.impact = Math.max(B.impact, im); return im;
}

import { buildSamples } from './trackdata.js';
import { clamp, lerp, smooth, fbm } from './util.js';

export const SURF = { ROAD: 0, KERB: 1, GRASS: 2, GRAVEL: 3 };
export const KERB_W = 1.25;

export class Track {
  constructor() {
    Object.assign(this, buildSamples());
    const N = this.N;
    this.nx = new Float32Array(N); this.nz = new Float32Array(N); // unit vector to the right of travel
    for (let i = 0; i < N; i++) { this.nx[i] = -this.tz[i]; this.nz[i] = this.tx[i]; }
    // vertical curvature: positive in dips, negative on crests
    this.vk = new Float32Array(N);
    for (let i = 0; i < N; i++) this.vk[i] = (this.grade[(i + 4) % N] - this.grade[(i - 4 + N) % N]) / (8 * this.ds);
    this.startIndex = this.indexNear(40, 262);
    this.buildWalls(); this.buildKerbs(); this.buildLine(); this.buildSpeed(); this.buildField();
  }
  wrap(i) { const N = this.N; return ((i % N) + N) % N; }
  indexNear(x, z) { let b = 0, bd = 1e18; for (let i = 0; i < this.N; i++) { const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2; if (d < bd) { bd = d; b = i; } } return b; }
  smoothArr(a, r, it) {
    const N = this.N;
    for (let q = 0; q < it; q++) { const s = a.slice(); let sum = 0; for (let k = -r; k <= r; k++) sum += s[this.wrap(k)]; for (let i = 0; i < N; i++) { a[i] = sum / (2 * r + 1); sum += s[(i + r + 1) % N] - s[this.wrap(i - r)]; } }
  }
  buildWalls() {
    const { N, k, hw, ds } = this;
    this.wallR = new Float32Array(N); this.wallL = new Float32Array(N); this.gravR = new Float32Array(N); this.gravL = new Float32Array(N);
    // run-off demand: heavier on the outside, starting before the corner and carrying past the exit
    const oL = new Float32Array(N), oR = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const s = smooth(1 / 190, 1 / 60, Math.abs(k[i]));
      for (let q = -14; q <= 22; q++) { const j = this.wrap(i + q); if (k[i] > 0) oL[j] = Math.max(oL[j], s); else oR[j] = Math.max(oR[j], s); }
    }
    this.smoothArr(oL, 12, 3); this.smoothArr(oR, 12, 3);
    for (let i = 0; i < N; i++) {
      this.wallL[i] = hw[i] + 4.6 + 14.5 * oL[i]; this.wallR[i] = hw[i] + 4.6 + 14.5 * oR[i];
      this.gravL[i] = smooth(0.35, 0.6, oL[i]); this.gravR[i] = smooth(0.35, 0.6, oR[i]);
      const R = 1 / Math.max(1e-4, Math.abs(k[i])); // never let the inside barrier fold over itself
      if (k[i] > 0) this.wallR[i] = Math.min(this.wallR[i], R * 0.62); else this.wallL[i] = Math.min(this.wallL[i], R * 0.62);
    }
    this.smoothArr(this.wallL, 6, 2); this.smoothArr(this.wallR, 6, 2);
    void ds;
  }
  buildKerbs() {
    const { N, k } = this; this.kerbL = new Float32Array(N); this.kerbR = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (Math.abs(k[i]) < 1 / 165) continue;
      const right = k[i] > 0; (right ? this.kerbR : this.kerbL)[i] = 1;
      if (Math.abs(k[this.wrap(i + 14)]) < 1 / 165) for (let q = 0; q < 26; q++) (right ? this.kerbL : this.kerbR)[this.wrap(i + q)] = 1;
      if (Math.abs(k[this.wrap(i - 5)]) < 1 / 165) for (let q = 4; q < 16; q++) (right ? this.kerbL : this.kerbR)[this.wrap(i - q)] = 1;
    }
    this.smoothArr(this.kerbL, 2, 1); this.smoothArr(this.kerbR, 2, 1);
  }
  buildLine() {
    // minimum-curvature racing line via Gauss-Seidel on lateral offsets
    const { N, x, z, nx, nz, hw } = this, step = 5, M = Math.floor(N / step), o = new Float64Array(M);
    const id = (j) => Math.min(N - 1, Math.round((((j % M) + M) % M) * (N / M)));
    const X = new Float64Array(M), Z = new Float64Array(M);
    for (let j = 0; j < M; j++) { X[j] = x[id(j)]; Z[j] = z[id(j)]; }
    const m = (j) => ((j % M) + M) % M;
    for (let it = 0; it < 2600; it++) for (let j = 0; j < M; j++) {
      const a = m(j - 2), b = m(j - 1), c = m(j + 1), d = m(j + 2), i = id(j);
      const gx = X[a] - 4 * X[b] + 6 * X[j] - 4 * X[c] + X[d] + 0.06 * (2 * X[j] - X[b] - X[c]);
      const gz = Z[a] - 4 * Z[b] + 6 * Z[j] - 4 * Z[c] + Z[d] + 0.06 * (2 * Z[j] - Z[b] - Z[c]);
      o[j] = clamp(o[j] - (1.45 * (gx * nx[i] + gz * nz[i])) / 6.12, -(hw[i] - 1.35), hw[i] - 1.35);
      X[j] = x[i] + nx[i] * o[j]; Z[j] = z[i] + nz[i] * o[j];
    }
    this.line = new Float32Array(N);
    for (let i = 0; i < N; i++) { const f = (i / N) * M, j = Math.floor(f); this.line[i] = lerp(o[m(j)], o[m(j + 1)], f - j); }
    this.smoothArr(this.line, 3, 2);
  }
  buildSpeed() {
    const { N, ds } = this, lx = new Float32Array(N), lz = new Float32Array(N);
    for (let i = 0; i < N; i++) { lx[i] = this.x[i] + this.nx[i] * this.line[i]; lz[i] = this.z[i] + this.nz[i] * this.line[i]; }
    const lk = (this.lineK = new Float32Array(N));
    for (let i = 0; i < N; i++) {
      const a = this.wrap(i - 4), b = this.wrap(i + 4), d1x = lx[i] - lx[a], d1z = lz[i] - lz[a], d2x = lx[b] - lx[i], d2z = lz[b] - lz[i];
      const l1 = Math.hypot(d1x, d1z), l2 = Math.hypot(d2x, d2z); lk[i] = (2 * (d1x * d2z - d1z * d2x)) / (l1 * l2 * (l1 + l2));
    }
    this.smoothArr(lk, 3, 2);
    this.speed = this.speedProfile(1.38, 1.18); void ds;
  }
  speedProfile(mu, brakeG) {
    const { N, ds, lineK } = this, v = new Float32Array(N), g = 9.81, c = 0.00118;
    const latCap = (u) => mu * (g + c * u * u);
    for (let i = 0; i < N; i++) { const kk = Math.abs(lineK[i]) - mu * c; v[i] = kk > 1e-5 ? Math.min(86, Math.sqrt((mu * (g + Math.sign(lineK[i]) * this.bank[i] * g * 0.7)) / kk)) : 86; }
    for (let q = 0; q < 2; q++) {
      for (let i = N - 1; i >= 0; i--) { const n = v[(i + 1) % N], lat = n * n * Math.abs(lineK[i]), u = Math.sqrt(Math.max(0.05, 1 - (lat / latCap(n)) ** 2)); const a = u * brakeG * (g + c * n * n) + 0.00055 * n * n + this.grade[i] * g; v[i] = Math.min(v[i], Math.sqrt(n * n + 2 * a * ds)); }
      for (let i = 0; i < N; i++) { const p = v[this.wrap(i - 1)]; const a = Math.min(300 / Math.max(p, 8), 9.5) - 0.00055 * p * p - this.grade[i] * g; v[i] = Math.min(v[i], Math.sqrt(Math.max(1, p * p + 2 * a * ds))); }
    }
    return v;
  }
  // Coarse height field blending the circuit's elevation into surrounding hills
  buildField() {
    this.F = { x0: -1000, z0: -800, c: 25, w: 81, h: 65 }; const F = this.F; F.d = new Float32Array(F.w * F.h);
    for (let j = 0; j < F.h; j++) for (let i = 0; i < F.w; i++) {
      const px = F.x0 + i * F.c, pz = F.z0 + j * F.c; let s = 0, w = 0;
      for (let q = 0; q < this.N; q += 6) { const d2 = (this.x[q] - px) ** 2 + (this.z[q] - pz) ** 2 + 60; const k = 1 / (d2 * d2); s += this.y[q] * k; w += k; }
      F.d[j * F.w + i] = s / w;
    }
    this.cell = 40; this.hash = new Map();
    for (let i = 0; i < this.N; i++) { const key = Math.floor(this.x[i] / 40) * 4096 + Math.floor(this.z[i] / 40); let a = this.hash.get(key); if (!a) this.hash.set(key, (a = [])); a.push(i); }
  }
  fieldAt(x, z) {
    const F = this.F, u = clamp((x - F.x0) / F.c, 0, F.w - 1.001), v = clamp((z - F.z0) / F.c, 0, F.h - 1.001), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, o = j * F.w + i;
    return lerp(lerp(F.d[o], F.d[o + 1], a), lerp(F.d[o + F.w], F.d[o + F.w + 1], a), b);
  }
  // nearest sample for arbitrary points; returns -1 when further than ~120 m
  nearest(x, z, out) {
    const cx = Math.floor(x / 40), cz = Math.floor(z / 40); let b = -1, bd = 1e18;
    for (let r = 0; r <= 3; r++) {
      for (let i = cx - r; i <= cx + r; i++) for (let j = cz - r; j <= cz + r; j++) {
        if (r && Math.max(Math.abs(i - cx), Math.abs(j - cz)) !== r) continue;
        const a = this.hash.get(i * 4096 + j); if (!a) continue;
        for (const q of a) { const d = (this.x[q] - x) ** 2 + (this.z[q] - z) ** 2; if (d < bd) { bd = d; b = q; } }
      }
      if (b >= 0 && Math.sqrt(bd) < r * 40) break;
    }
    if (b < 0) { out.i = -1; out.d = 999; return out; }
    out.i = b; out.lat = (x - this.x[b]) * this.nx[b] + (z - this.z[b]) * this.nz[b]; out.d = Math.sqrt(bd); return out;
  }
  natural(x, z) {
    const r = Math.max(0, Math.hypot(x * 0.8, z) - 430);
    return this.fieldAt(x, z) + fbm(x * 0.006, z * 0.006, 4) * 9 + Math.min(1, r / 700) ** 1.5 * (70 + 60 * fbm(x * 0.0016 + 3, z * 0.0016, 3)) - 1.5;
  }
  groundHeight(x, z, tmp = (this._t ||= {})) {
    this.nearest(x, z, tmp); const n = this.natural(x, z);
    if (tmp.i < 0) return n;
    const wall = tmp.lat > 0 ? this.wallR[tmp.i] : this.wallL[tmp.i], d = Math.max(Math.abs(tmp.lat), tmp.d);
    return lerp(this.surfaceHeight(tmp.i, 0, tmp.lat), n, smooth(wall + 9, wall + 60, d));
  }
  locate(x, z, hint, out) {
    let i = this.wrap(hint | 0); const X = this.x, Z = this.z;
    let d = (X[i] - x) ** 2 + (Z[i] - z) ** 2;
    for (let g = 0; g < 400; g++) {
      const a = this.wrap(i + 1), b = this.wrap(i - 1), da = (X[a] - x) ** 2 + (Z[a] - z) ** 2, db = (X[b] - x) ** 2 + (Z[b] - z) ** 2;
      if (da < d && da <= db) { i = a; d = da; } else if (db < d) { i = b; d = db; } else break;
    }
    const dx = x - X[i], dz = z - Z[i]; out.i = i; out.f = clamp((dx * this.tx[i] + dz * this.tz[i]) / this.ds, -0.75, 0.75); out.lat = dx * this.nx[i] + dz * this.nz[i]; return out;
  }
  at(arr, i, f) { const j = this.wrap(f < 0 ? i - 1 : i + 1); return arr[i] + (arr[j] - arr[i]) * Math.abs(f); }
  surfaceHeight(i, f, lat) {
    const hw = this.at(this.hw, i, f), a = Math.abs(lat), l = clamp(lat, -hw - 4, hw + 4);
    let h = this.at(this.y, i, f) - l * this.at(this.bank, i, f);
    const e = a - hw; if (e > 0) h += -0.05 * smooth(KERB_W, KERB_W + 1.6, e) + this.kerbHeight(i, lat > 0, e);
    return h;
  }
  kerbHeight(i, right, e) { const k = (right ? this.kerbR : this.kerbL)[i]; return k > 0.02 && e < KERB_W + 0.15 ? 0.055 * k * smooth(0, 0.35, e) * (1 - smooth(KERB_W - 0.1, KERB_W + 0.15, e)) : 0; }
  surfaceType(i, lat) {
    const e = Math.abs(lat) - this.hw[i]; if (e < 0) return SURF.ROAD; const r = lat > 0;
    if (e < KERB_W && (r ? this.kerbR : this.kerbL)[i] > 0.3) return SURF.KERB;
    if (e > 3.2 && (r ? this.gravR : this.gravL)[i] > 0.5) return SURF.GRAVEL;
    return e < 0.35 ? SURF.ROAD : SURF.GRASS;
  }
}

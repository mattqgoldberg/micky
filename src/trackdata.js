// Circuit definition + pure-math sampling (no rendering), shared by game and tools.
// Control points: [x, z, elevation, halfWidth]. World is Y-up, metres. Track runs in listed order.
export const CTRL = [
  [-300, 262, 0, 7.0], [-150, 262, 0, 7.2], [0, 262, 0, 7.2], [150, 262, 0.5, 7.2], [280, 261, 2, 7.2],
  [366, 256, 3.6, 7.2], [408, 238, 4.8, 7.0], [424, 200, 6, 6.8], [414, 156, 7.5, 6.6], [398, 92, 9.5, 6.4], [398, 20, 12, 6.2], [418, -58, 14.5, 6.2],
  [450, -130, 17.5, 6.4], [478, -198, 20, 6.8], [478, -226, 20.8, 7.0], [459, -243, 21.2, 7.0], [435, -236, 21.2, 7.0], [424, -212, 20.8, 6.8], [404, -170, 19.4, 6.4],
  [352, -136, 17, 6.2], [288, -126, 14, 6.2], [222, -140, 11.5, 6.2], [160, -186, 9.5, 6.2], [96, -232, 8.5, 6.2], [22, -234, 9, 6.2],
  [-34, -190, 10.5, 6.2], [-60, -116, 12.5, 6.2], [-108, -56, 14.5, 6.2], [-186, -46, 16, 6.2], [-250, -92, 17.5, 6.4],
  [-318, -152, 18.5, 6.4], [-404, -168, 17.5, 6.6], [-474, -124, 15, 6.6], [-500, -40, 11.5, 6.6], [-486, 40, 8, 6.8],
  [-500, 118, 4, 6.8], [-498, 190, 1.8, 6.8], [-466, 240, 0.6, 7.0], [-400, 260, 0, 7.0],
];
export const STEP = 2; // metres between samples (approx.)

export function buildSamples() {
  const n = CTRL.length;
  const P = (i) => CTRL[(i + n) % n];
  const dense = [];
  // centripetal Catmull-Rom
  for (let i = 0; i < n; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    const d = (a, b) => Math.pow(Math.hypot(a[0] - b[0], a[1] - b[1]), 0.5);
    const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
    for (let k = 0; k < 60; k++) {
      const t = t1 + ((t2 - t1) * k) / 60;
      const out = [];
      for (let c = 0; c < 4; c++) {
        const A1 = ((t1 - t) * p0[c] + (t - t0) * p1[c]) / (t1 - t0);
        const A2 = ((t2 - t) * p1[c] + (t - t1) * p2[c]) / (t2 - t1);
        const A3 = ((t3 - t) * p2[c] + (t - t2) * p3[c]) / (t3 - t2);
        const B1 = ((t2 - t) * A1 + (t - t0) * A2) / (t2 - t0);
        const B2 = ((t3 - t) * A2 + (t - t1) * A3) / (t3 - t1);
        out.push(((t2 - t) * B1 + (t - t1) * B2) / (t2 - t1));
      }
      dense.push(out);
    }
  }
  const cum = [0];
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1], b = dense[i % dense.length];
    cum.push(cum[i - 1] + Math.hypot(a[0] - b[0], a[1] - b[1]));
  }
  const L = cum[dense.length], N = Math.round(L / STEP), ds = L / N;
  const x = new Float32Array(N), z = new Float32Array(N), y = new Float32Array(N), hw = new Float32Array(N);
  let j = 0;
  for (let i = 0; i < N; i++) {
    const s = i * ds;
    while (cum[j + 1] < s) j++;
    const f = (s - cum[j]) / (cum[j + 1] - cum[j]);
    const a = dense[j], b = dense[(j + 1) % dense.length];
    x[i] = a[0] + (b[0] - a[0]) * f; z[i] = a[1] + (b[1] - a[1]) * f;
    y[i] = a[2] + (b[2] - a[2]) * f; hw[i] = a[3] + (b[3] - a[3]) * f;
  }
  const smooth = (arr, r, it) => {
    for (let q = 0; q < it; q++) {
      const src = arr.slice(); let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[(k + N) % N];
      for (let i = 0; i < N; i++) { arr[i] = sum / (2 * r + 1); sum += src[(i + r + 1) % N] - src[(i - r + N) % N]; }
    }
  };
  smooth(x, 3, 3); smooth(z, 3, 3); smooth(y, 14, 3); smooth(hw, 10, 2);
  // tangent, left-hand normal, signed curvature (positive = turning right, seen from above)
  const tx = new Float32Array(N), tz = new Float32Array(N), k = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = (i + 1) % N, b = (i - 1 + N) % N;
    const dx = x[a] - x[b], dz = z[a] - z[b], l = Math.hypot(dx, dz);
    tx[i] = dx / l; tz[i] = dz / l;
  }
  for (let i = 0; i < N; i++) {
    const a = (i + 2) % N, b = (i - 2 + N) % N;
    k[i] = (tx[b] * tz[a] - tz[b] * tx[a]) / (4 * ds);
  }
  smooth(k, 4, 2);
  // banking (radians, positive tilts toward the inside of a right-hander) and grade
  const bank = new Float32Array(N), grade = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    bank[i] = Math.max(-0.085, Math.min(0.085, k[i] * 4.2));
    grade[i] = (y[(i + 3) % N] - y[(i - 3 + N) % N]) / (6 * ds);
  }
  smooth(bank, 12, 2);
  return { N, ds, L, x, z, y, hw, tx, tz, k, bank, grade };
}

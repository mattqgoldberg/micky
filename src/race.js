import { CarBody, collide } from './physics.js';
import { Driver } from './ai.js';
import { damp } from './util.js';

// Rules of the race: grid, laps, timing, positions. No rendering in here.
// With friends, `grid` lists who starts where, and an entry with `net` (a Ghost) is driven on another phone.
export const DIFF = { easy: [0.76, 0.85], medium: [0.87, 0.94], hard: [0.96, 1.01] };
export class Race {
  constructor(track, { mode = 'race', laps = 3, difficulty = 'medium', rivals = 7, playerGrid = 5, autopilot = false, grid = null } = {}) {
    this.t = track; this.mode = mode; this.laps = laps; this.time = 0; this.state = 'grid'; this.entries = []; const n = grid ? grid.length : mode === 'race' ? rivals + 1 : 1, ranks = grid ? grid.filter((g) => !g.id).length + 1 : n, [lo, hi] = DIFF[difficulty] || DIFF.easy; this.grid = grid; playerGrid = grid ? grid.findIndex((g) => g.me) : Math.min(playerGrid, n - 1);
    let r = 0; for (let g = 0; g < n; g++) {
      const player = g === playerGrid, who = grid?.[g].id ? grid[g] : null, human = player || !!who, car = new CarBody(track); car.place(track.startIndex - Math.round((mode === 'race' ? 6 + g * 8 : 90) / track.ds), mode === 'race' ? (g & 1 ? 2.7 : -2.7) : 0);
      const sk = lo + ((hi - lo) * (ranks - 1 - r)) / Math.max(1, ranks - 1); if (!human) r++;
      const e = { car, player, who, slot: g, net: null, safe: 0, id: human ? 0 : r, driver: new Driver(car, who ? 0.8 : player ? 0.95 : sk, g + 1), auto: !player || autopilot, lap: 0, prog: 0, last: car.loc.i, lapStart: 0, times: [], best: Infinity, finished: false, finishTime: 0, pos: g + 1 };
      e.prog = this.dist(car) - (this.dist(car) > track.L / 2 ? track.L : 0); this.entries.push(e); if (player) this.player = e;
    }
    this.cars = this.entries.map((e) => e.car); this.events = []; this.rankT = 0;
  }
  dist(c) { const t = this.t; return t.wrap(c.loc.i - t.startIndex) * t.ds + c.loc.f * t.ds; }
  go() { this.state = 'racing'; this.time = 0; }
  step(dt) {
    const racing = this.state !== 'grid', t = this.t; if (racing) this.time += dt;
    for (const e of this.entries) {
      const c = e.car; if (e.safe > 0) e.safe -= dt;
      if (e.net) { e.net.drive(e, this.time, dt); continue; }
      if (e.auto) { e.driver.update(dt, this.cars, racing); if (e.driver.stuck > 3.5 && racing) { this.reset(e); } }
      else if (!racing) { c.brake = 1; c.rev = c.throttle; c.throttle = 0; }
      // slipstream
      let dr = 0; for (const o of this.cars) if (o !== c) { const dx = o.x - c.x, dz = o.z - c.z, f = dx * Math.sin(c.yaw) + dz * Math.cos(c.yaw); if (f > 4 && f < 32) { const l = Math.abs(-dx * Math.cos(c.yaw) + dz * Math.sin(c.yaw)); if (l < 2.2) dr = Math.max(dr, (1 - (f - 4) / 28) * (1 - l / 2.6)); } } c.draft = damp(c.draft, dr, 4, dt);
      if (racing || e.auto) c.step(dt); else { c.rpm = damp(c.rpm, 1300 + c.rev * 5600, 9, dt); }
    }
    for (let a = 0; a < this.cars.length; a++) for (let b = a + 1; b < this.cars.length; b++) this.touch(this.entries[a], this.entries[b]);
    if (racing) for (const e of this.entries) if (!e.net) this.progress(e);
    if ((this.rankT -= dt) < 0) { this.rankT = 0.15; this.rank(); }
  }
  // Each phone works out contact for its own cars only; the other phone does the same for its side
  touch(a, b) {
    if (!a.net && !b.net) return collide(a.car, b.car); if ((a.net && b.net) || a.safe > 0 || b.safe > 0) return 0; const g = a.net ? a : b; if (!g.net.solid) return 0;
    const { x, z, vx, vy, w } = g.car, hit = collide(a.car, b.car); Object.assign(g.car, { x, z, vx, vy, w }); return hit;
  }
  progress(e) {
    const t = this.t, L = t.L, s = this.dist(e.car); let d = s - (((e.prog % L) + L) % L); if (d > L / 2) d -= L; if (d < -L / 2) d += L; const before = e.prog; e.prog += d; e.vprog = d;
    const lap = Math.floor(e.prog / L) + 1; if (before < 0 && e.prog >= 0) { if (e.lap === 0) { e.lap = 1; e.lapStart = this.mode === 'race' ? 0 : this.time; if (e.player) this.events.push({ type: 'start' }); } }
    else if (lap > e.lap && e.lap > 0 && !e.finished) {
      const tm = this.time - e.lapStart; e.times.push(tm); const pb = tm < e.best; if (pb) e.best = tm; e.lapStart = this.time; e.lap = lap;
      if (this.mode === 'race' && lap > this.laps) { e.finished = true; e.finishTime = this.time; e.pos = this.entries.filter((q) => q.finished).length; if (e.player) this.state = 'done'; }
      if (e.player) this.events.push({ type: e.finished ? 'finish' : 'lap', time: tm, best: pb, lap }); this.onLap?.(e);
    }
  }
  rank() { const o = [...this.entries].sort((a, b) => (a.finished && b.finished ? a.finishTime - b.finishTime : a.finished ? -1 : b.finished ? 1 : b.prog - a.prog)); o.forEach((e, i) => { e.pos = i + 1; }); this.order = o; }
  reset(e) { const c = e.car, i = c.loc.i, line = this.t.line[i]; c.place(i, line * 0.6); if (this.grid) e.safe = 2; e.driver.stuck = 0; e.driver.off = e.driver.want = 0; }
}

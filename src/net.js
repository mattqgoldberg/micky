import { clamp, damp } from './util.js';

// Multiplayer, without any rendering code: the room connection, the position packets and
// "ghosts", the cars that another phone is driving.
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ', HEAD = 8, CAR = 36; // packet sizes must match server/worker.js
export const cleanCode = (s) => [...String(s).toUpperCase()].filter((c) => LETTERS.includes(c)).join('').slice(0, 5);
export const newCode = () => [...crypto.getRandomValues(new Uint32Array(5))].map((n) => LETTERS[n % LETTERS.length]).join('');
const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a)), i16 = (v) => clamp(Math.round(v), -32767, 32767), u8 = (v) => clamp(Math.round(v), 0, 255);

export function pack(no, time, entries) {
  const d = new DataView(new ArrayBuffer(HEAD + CAR * entries.length)); d.setUint8(0, 1); d.setUint8(1, no & 255); d.setUint8(2, entries.length); d.setFloat32(4, time, true);
  entries.forEach((e, k) => {
    const o = HEAD + k * CAR, c = e.car; d.setUint8(o, e.slot); d.setUint8(o + 1, (c.reverse ? 1 : 0) | (e.safe > 0 ? 2 : 0)); d.setUint8(o + 2, c.gear); d.setUint8(o + 3, e.lap); d.setUint8(o + 4, u8(c.throttle * 255)); d.setUint8(o + 5, u8(c.brake * 255)); d.setInt8(o + 6, clamp(Math.round(c.delta * 180), -127, 127)); d.setInt8(o + 7, clamp(Math.round(c.ax * 2), -127, 127));
    d.setFloat32(o + 8, c.x, true); d.setFloat32(o + 12, c.z, true); d.setFloat32(o + 16, e.prog, true); d.setFloat32(o + 20, e.lapStart, true);
    d.setInt16(o + 24, i16(wrapA(c.yaw) * 10000), true); d.setInt16(o + 26, i16(c.vx * 200), true); d.setInt16(o + 28, i16(c.vy * 200), true); d.setInt16(o + 30, i16(c.w * 5000), true); d.setUint16(o + 32, clamp(Math.round(c.rpm), 0, 65535), true);
  });
  return d.buffer;
}
export function unpack(buf) {
  const d = new DataView(buf), n = (buf.byteLength - HEAD) / CAR; if (!Number.isInteger(n) || n < 1 || d.getUint8(0) !== 1) return null; const time = d.getFloat32(4, true), cars = [];
  for (let k = 0; k < n; k++) {
    const o = HEAD + k * CAR, fl = d.getUint8(o + 1), s = { time, slot: d.getUint8(o), reverse: !!(fl & 1), safe: !!(fl & 2), gear: clamp(d.getUint8(o + 2), 1, 6), lap: d.getUint8(o + 3), throttle: d.getUint8(o + 4) / 255, brake: d.getUint8(o + 5) / 255, delta: d.getInt8(o + 6) / 180, ax: d.getInt8(o + 7) / 2, x: d.getFloat32(o + 8, true), z: d.getFloat32(o + 12, true), prog: d.getFloat32(o + 16, true), lapStart: d.getFloat32(o + 20, true), yaw: d.getInt16(o + 24, true) / 10000, vx: d.getInt16(o + 26, true) / 200, vy: d.getInt16(o + 28, true) / 200, w: d.getInt16(o + 30, true) / 5000, rpm: d.getUint16(o + 32, true) };
    if ([time, s.x, s.z, s.prog, s.lapStart].every(Number.isFinite)) cars.push(s);
  }
  return { no: d.getUint8(1), cars };
}

// A car driven on another phone. Packets arrive late, so each one is carried forward to the present
// with the car's own speed and turn rate, and corrections are blended in instead of jumping.
const COAST = 0.3, HOLD = 1.2;
export class Ghost {
  constructor() { this.s = null; this.ex = this.ez = this.ea = 0; this.snap = false; this.p = {}; this.age = 0; }
  push(car, s, now) {
    if (this.s && s.time <= this.s.time) return; const { x, z, yaw } = car; this.s = s; const p = this.at(car.t, now); this.ex = x - p.x; this.ez = z - p.z; this.ea = wrapA(yaw - p.yaw);
    if (this.ex ** 2 + this.ez ** 2 > 100) { this.ex = this.ez = this.ea = 0; this.snap = true; }
  }
  at(t, now) {
    const s = this.s, p = this.p, age = (this.age = clamp(now - s.time, 0, HOLD)), a = Math.min(age, COAST); let v = s.vx + s.ax * a; if (v * s.vx < 0) v = 0; const vm = (s.vx + v) / 2, ym = s.yaw - (s.w * a) / 2;
    p.x = s.x + (Math.sin(ym) * vm - Math.cos(ym) * s.vy) * a; p.z = s.z + (Math.cos(ym) * vm + Math.sin(ym) * s.vy) * a; p.yaw = s.yaw - s.w * a; p.v = v; p.prog = s.prog + vm * a;
    p.hint = t.wrap(t.startIndex + Math.floor((((p.prog % t.L) + t.L) % t.L) / t.ds));
    const rest = age - a; if (rest > 0 && v > 3) { // packets have stopped: follow the road rather than leave it
      const l = t.locate(p.x, p.z, p.hint, (this.l ||= {})), n = l.i + l.f + (v * rest) / t.ds, i = t.wrap(Math.floor(n)), j = t.wrap(i + 1), f = n - Math.floor(n), lat = clamp(l.lat, -t.hw[i], t.hw[i]), base = Math.atan2(t.tx[l.i], t.tz[l.i]);
      p.x = t.x[i] + (t.x[j] - t.x[i]) * f + t.nx[i] * lat; p.z = t.z[i] + (t.z[j] - t.z[i]) * f + t.nz[i] * lat; p.yaw = Math.atan2(t.tx[i], t.tz[i]) + wrapA(p.yaw - base) * Math.exp(-3 * rest); p.prog += v * rest; p.hint = i;
    }
    return p;
  }
  drive(e, now, dt) {
    const c = e.car, s = this.s; if (!s) { c.ghost(dt, false); return; } const p = this.at(c.t, now), k = Math.exp(-7 * dt); this.ex *= k; this.ez *= k; this.ea *= k;
    c.x = p.x + this.ex; c.z = p.z + this.ez; c.yaw = p.yaw + this.ea; c.vx = p.v; c.vy = s.vy; c.w = s.w; c.ax = s.ax; c.ay = damp(c.ay, s.w * p.v, 14, dt); c.throttle = s.throttle; c.brake = s.brake; c.reverse = s.reverse; c.gear = s.gear; c.delta = damp(c.delta, s.delta, 25, dt); c.rpm = damp(c.rpm, s.rpm, 20, dt);
    if (this.snap) c.loc.i = p.hint; c.ghost(dt, this.snap); this.snap = false; e.prog = p.prog; e.lap = s.lap; e.lapStart = s.lapStart; e.safe = s.safe ? 0.2 : 0;
  }
  // Jump straight to the newest known state, just before this phone takes the car over
  settle(e, now) { this.ex = this.ez = this.ea = 0; this.snap = true; this.drive(e, now, 1 / 120); }
  get solid() { return !!this.s && this.age < 0.7; } // do not bump into a car whose position is a guess
}

// The connection to a room. Reconnects by itself; the server sends the whole room after every change.
const WHY = { missing: 'There is no room with that code.', full: 'That room is full.', bad: 'Could not join that room.' };
export class Room {
  constructor(base, { onRoom, onCars, onLink, open = (u) => new WebSocket(u) }) { Object.assign(this, { base, onRoom, onCars, onLink, open }); this.code = ''; this.key = ''; this.who = {}; this.off = 0; this.samples = []; this.ws = null; this.tries = 0; this.up = false; this.closed = true; }
  // make: 'new' for a new code, true to come back to a room we were already in, false to join someone's
  join(code, key, who, make) { this.code = code; this.key = key; this.who = who; this.closed = false; this.tries = 0; return new Promise((ok, no) => { this.first = { ok, no }; this.connect(make); }); }
  connect(make) {
    clearTimeout(this.timer); let ws; try { ws = this.open(`${this.base}/${this.code}`); } catch { return this.lost(); } this.ws = ws; ws.binaryType = 'arraybuffer'; this.timer = setTimeout(() => ws.readyState !== 1 && this.kill(ws), 8000);
    ws.onopen = () => { if (ws !== this.ws) return; this.heard = Date.now(); this.send({ t: 'hi', key: this.key, make, ...this.who }); this.sync(); };
    ws.onmessage = ({ data }) => {
      if (ws !== this.ws) return; this.heard = Date.now(); if (data === 'pong') return; if (typeof data !== 'string') { const p = unpack(data); if (p) this.onCars(p); return; } const q = JSON.parse(data);
      if (q.t === 'clock') { const c = Date.now(), rtt = c - q.c; this.samples.push({ rtt, off: q.s - (q.c + c) / 2 }); if (this.samples.length > 12) this.samples.shift(); this.off = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a)).off; this.rtt = rtt; }
      else if (q.t === 'no') { this.refused = q.why; }
      else if (q.t === 'room') { if (!this.samples.length) this.off = q.now - Date.now(); this.tries = 0; clearInterval(this.beat); this.beats = 0; this.beat = setInterval(() => this.pulse(), 1000); const was = this.up; this.up = true; this.first?.ok(q); this.first = null; if (!was) this.onLink(true); this.onRoom(q); }
    };
    ws.onclose = (e) => { if (ws === this.ws) this.lost(e.code); }; ws.onerror = () => {};
  }
  kill(ws) { if (ws !== this.ws) return; this.ws = null; try { ws.close(); } catch { /* already gone */ } this.lost(); }
  lost(code) {
    clearInterval(this.beat); clearTimeout(this.timer); this.ws = null; this.up = false; const why = this.refused; this.refused = null; if (this.closed) return;
    if (this.first) { const f = this.first; this.first = null; this.closed = true; return f.no(Object.assign(new Error(WHY[why] || 'Can’t reach the race server. Check your connection and try again.'), { why })); }
    if (code === 4000 || why) { this.closed = true; return this.onLink(false, WHY[why] || 'You joined this room somewhere else.'); }
    this.onLink(false); this.timer = setTimeout(() => this.connect(true), Math.min(8000, 400 * 2 ** this.tries++));
  }
  // A lost signal does not close the socket, so notice the silence. Checked every second in a race, every four in the lobby.
  pulse() { const n = this.beats++; if (Date.now() - this.heard > (this.racing ? 4000 : 12000)) return this.kill(this.ws); if (this.ws?.readyState !== 1) return; if (n % 4 === 0) this.racing ? this.send({ t: 'clock', c: Date.now() }) : this.ws.send('ping'); else if (this.racing) this.ws.send('ping'); }
  sync() { this.samples = []; for (let i = 0; i < 6; i++) setTimeout(() => this.send({ t: 'clock', c: Date.now() }), i * 120); }
  // After the phone slept the socket may be dead without saying so
  wake() { if (this.closed) return; const ws = this.ws; if (!ws || ws.readyState > 1) { this.tries = 0; clearTimeout(this.timer); return this.connect(true); } if (ws.readyState !== 1) return; const t = Date.now(); this.sync(); setTimeout(() => { if (ws === this.ws && this.heard < t) this.kill(ws); }, 2500); }
  send(q) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(q)); }
  cars(buf) { if (this.up && this.ws?.readyState === 1 && this.ws.bufferedAmount < 3000) this.ws.send(buf); }
  now() { return Date.now() + this.off; }
  leave() { this.send({ t: 'leave' }); this.closed = true; clearInterval(this.beat); clearTimeout(this.timer); const ws = this.ws; this.ws = null; this.up = false; try { ws?.close(1000); } catch { /* already gone */ } }
}

// Keeps one Race in step with the room: who drives which car, the shared clock, results, and our own packets.
export class Shared {
  // early: positions already received for this race, when joining it part-way
  constructor(room, race, info, me, early = new Map()) {
    Object.assign(this, { room, race, me, no: info.no, start: info.start, next: 0, hands: false }); room.racing = true;
    for (const [i, s] of early) if (race.entries[i] && this.time > 0) (race.entries[i].net = new Ghost()).s = s; early.clear();
    race.onLap = (e) => this.report(e); this.own(info.own); this.results(info.res);
  }
  // hands: false means this phone is asleep or hidden and drives nothing. onPlayer(true) runs when our own car comes back to us.
  own(list, hands = true) {
    const { race } = this, t = race.t; if (race.state !== 'grid' && Math.abs(this.time - race.time) > 0.4) race.time = this.time;
    race.entries.forEach((e, i) => {
      const mine = hands && list[i] === this.me, c = e.car;
      if (mine && e.net) { e.net.settle(e, race.time); e.net = null; if (race.state !== 'grid') e.driver.launch = 0; e.driver.stuck = 0; e.driver.off = e.driver.want = clamp(c.loc.lat - t.line[c.loc.i], -4, 4); e.auto = !e.player || e.finished; if (e.player) this.onPlayer?.(true); }
      else if (!mine && !e.net) { e.net = new Ghost(); e.net.s = unpack(pack(this.no, race.time, [e])).cars[0]; if (e.player) this.onPlayer?.(false); }
    });
  }
  results(res) {
    const { race } = this; res.forEach((q, i) => {
      const e = race.entries[i]; if (q) { e.best = Math.min(e.best, q.best); if (q.fin && !e.finished) { e.finished = true; e.finishTime = q.fin; if (e.player) { race.state = 'done'; this.onFinish?.(); } } }
      if (!e.net && e.finished && !q?.fin) this.report(e); // our message was lost with the connection
    });
  }
  report(e) { this.room.send({ t: 'lap', no: this.no, slot: e.slot, n: Math.max(1, e.lap - 1), best: e.best, fin: e.finished ? e.finishTime : 0 }); }
  cars({ no, cars }) { if (no === (this.no & 255)) for (const s of cars) { const e = this.race.entries[s.slot]; e?.net?.push(e.car, s, this.race.time); } }
  // Seconds since the green light, by the server's clock
  get time() { return (this.room.now() - this.start) / 1000; }
  tick(dt) {
    const { race } = this; if (race.state === 'grid') return; const err = this.time - race.time; race.time += Math.abs(err) > 0.4 ? err : err * Math.min(1, dt * 3);
    const now = Date.now(); if (now < this.next - 4) return; this.next = Math.max(now, this.next) + 50; const mine = race.entries.filter((e) => !e.net); if (mine.length) this.room.cars(pack(this.no, race.time, mine));
  }
}

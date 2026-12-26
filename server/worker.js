// Race relay. One Room object per room code: it keeps the player list, starts races and passes car
// positions between phones. It never simulates cars; every car is owned by exactly one phone.
import { DurableObject } from 'cloudflare:workers';

const CODE = /^[BCDFGHJKLMNPQRSTVWXZ]{5}$/;
const SITES = /^(https:\/\/mattqgoldberg\.github\.io|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;
const MAX = 8, HEAD = 8, CAR = 36; // packet sizes must match src/net.js
const RIVALS = ['none', 'easy', 'medium', 'hard'], LAPS = [2, 3, 5];
const SILENT = 3000, GONE = 60e3, EMPTY = 15 * 60e3, STRAGGLER = 45e3;
const LIGHTS = 1200 + 900 + 3400; // ms from "go" to the fifth red light finishing, before the random hold

export default {
  async fetch(req, env) {
    const code = new URL(req.url).pathname.slice(1);
    if (!code) return new Response('Micky GT race relay');
    if (!CODE.test(code)) return new Response('Not found', { status: 404 });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('WebSocket only', { status: 426 });
    if (!SITES.test(req.headers.get('Origin') || '')) return new Response('Forbidden', { status: 403 });
    return env.ROOM.get(env.ROOM.idFromName(code)).fetch(req);
  },
};

const text = (v, n) => (typeof v === 'string' ? [...v.replace(/[\p{C}\p{Z}]+/gu, ' ').trim()].slice(0, n).join('').trim() : '');
const num = (v, a, b) => (Number.isFinite(v) && v >= a && v <= b ? v : null);

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.last = new Map(); // slot -> its newest packet, for phones that come back mid-race
    this.seen = new Map(); // player id -> when their phone last sent positions
    this.rate = new Map(); // connection number -> messages this second
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.m = (await ctx.storage.get('room')) ?? null;
      if (this.m) { const live = new Set(this.sockets().map(([, id]) => id)); for (const p of this.m.players) if (p.on && !live.has(p.id)) { p.on = false; p.gone = Date.now(); } }
    });
  }

  sockets() { return this.ctx.getWebSockets().map((ws) => [ws, ws.deserializeAttachment()?.id]).filter(([, id]) => id); }
  player(id) { return this.m?.players.find((p) => p.id === id); }
  send(ws, d) { try { ws.send(typeof d === 'string' || d instanceof ArrayBuffer || ArrayBuffer.isView(d) ? d : JSON.stringify(d)); } catch { /* closing */ } }

  async fetch() {
    if (this.ctx.getWebSockets().length >= MAX * 2) return new Response('Room is full', { status: 503 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server); server.serializeAttachment({ n: crypto.randomUUID() });
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, data) {
    // n numbers the connection and id is the player on it, once they have said hello
    const { id, n } = ws.deserializeAttachment() || {}; if (!n) return; const now = Date.now(), r = this.rate.get(n) || { t: now, c: 0 };
    if (now - r.t > 1000) { r.t = now; r.c = 0; } this.rate.set(n, r);
    if (++r.c > 120) { if (r.c === 121) ws.close(4003, 'Too many messages'); return; }
    if (typeof data !== 'string') return this.positions(ws, id, data, now);
    if (data.length > 600) return ws.close(4002, 'Too long');
    let q; try { q = JSON.parse(data); } catch { return; }
    if (!q || typeof q !== 'object') return;
    if (q.t === 'clock') return this.send(ws, { t: 'clock', c: q.c, s: now });
    if (q.t === 'hi') return id ? undefined : this.join(ws, q, now);
    const p = this.player(id), m = this.m; if (!p) return;
    if (q.t === 'me') { p.name = text(q.name, 12) || p.name; p.paint = num(q.paint, 0, 7) ?? p.paint; }
    else if (q.t === 'set') { if (LAPS.includes(q.laps)) m.set.laps = q.laps; if (RIVALS.includes(q.rivals)) m.set.rivals = q.rivals; }
    else if (q.t === 'go') { if (!this.start(now)) return; }
    else if (q.t === 'lap') { if (!this.lap(p, q, now)) return; }
    else if (q.t === 'away') p.away = 1;
    else if (q.t === 'back') { p.away = 0; this.seen.set(id, now); this.catchUp(ws); }
    else if (q.t === 'lobby') p.in = false;
    else if (q.t === 'leave') { m.players = m.players.filter((x) => x !== p); this.changed(now); return ws.close(1000, 'Left'); }
    else return;
    this.changed(now);
  }

  webSocketClose(ws, code) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* already closed */ } this.dropped(ws); }
  webSocketError(ws) { this.dropped(ws); }
  dropped(ws) {
    const { id, n } = ws.deserializeAttachment() || {}, p = this.player(id), now = Date.now(); this.rate.delete(n); if (!p) return;
    if (this.ctx.getWebSockets().some((o) => { const a = o.deserializeAttachment(); return a?.id === id && a.n !== n; })) return; // already reconnected on a newer socket
    p.on = false; p.gone = now; this.changed(now, n); this.ctx.storage.setAlarm(now + GONE + 500);
  }

  async alarm() {
    if (!this.m) return; const now = Date.now(); this.purge(now);
    if (!this.sockets().length) {
      if (now - this.m.used >= EMPTY) { this.m = null; this.last.clear(); return this.ctx.storage.deleteAll(); }
      return this.ctx.storage.setAlarm(this.m.used + EMPTY + 500);
    }
    if (this.m.players.some((p) => !p.on)) this.ctx.storage.setAlarm(now + GONE);
    this.changed(now);
  }

  /* ---------- people ---------- */
  refuse(ws, why) { this.send(ws, { t: 'no', why }); ws.close(4001, why); }
  join(ws, q, now) {
    const key = typeof q.key === 'string' ? q.key.slice(0, 40) : ''; if (key.length < 16) return this.refuse(ws, 'bad');
    if (!this.m) { if (!q.make) return this.refuse(ws, 'missing'); this.m = { next: 1, no: 0, used: now, set: { laps: 3, rivals: 'easy' }, players: [], race: null }; }
    else if (q.make === 'new') return this.refuse(ws, 'taken');
    this.purge(now); const m = this.m; let p = m.players.find((x) => x.key === key);
    if (p) { for (const [o, id] of this.sockets()) if (id === p.id) { o.serializeAttachment(null); o.close(4000, 'Opened somewhere else'); } }
    else {
      if (m.players.length >= MAX) { const off = m.players.find((x) => !x.on); if (!off) return this.refuse(ws, 'full'); m.players = m.players.filter((x) => x !== off); }
      p = { id: m.next++, key, in: false, done: false }; m.players.push(p);
    }
    p.name = text(q.name, 12) || 'Driver'; p.paint = num(q.paint, 0, 7) ?? 0; p.on = true; p.away = 0;
    ws.serializeAttachment({ ...ws.deserializeAttachment(), id: p.id }); this.seen.set(p.id, now); if (p.in) this.catchUp(ws); this.changed(now);
  }
  // Forget people who left a while ago, unless their car is still in a race they could rejoin
  purge(now) { const live = this.racing(); this.m.players = this.m.players.filter((p) => p.on || now - p.gone < GONE || (live && p.in)); }

  /* ---------- race ---------- */
  driving(p) { return p.on && !p.away && p.in; }
  racing() { return !!this.m.race && this.m.players.some((p) => this.driving(p)); }
  canStart(now) { const r = this.m.race; return !this.m.players.some((p) => this.driving(p) && !p.done) || (!!r?.first && now > r.first + STRAGGLER); }
  start(now) {
    const m = this.m; if (!this.canStart(now)) return false;
    const people = m.players.filter((p) => p.on); for (let i = people.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [people[i], people[j]] = [people[j], people[i]]; }
    const bots = m.set.rivals === 'none' ? 0 : MAX - people.length, hold = 700 + Math.random() * 1100;
    for (const p of m.players) { p.in = p.on; p.done = false; this.seen.delete(p.id); }
    m.race = { no: ++m.no, start: Math.round(now + LIGHTS + hold), hold: Math.round(hold), laps: m.set.laps, rivals: m.set.rivals, grid: [...Array(bots).fill({ id: 0 }), ...people.map(({ id, name, paint }) => ({ id, name, paint }))], res: Array(bots + people.length).fill(null), own: [], first: 0 };
    this.last.clear(); return true;
  }
  // Each car belongs to its driver's phone. Computer cars, and cars whose driver is away, go to one stand-in phone.
  assign() {
    const m = this.m, r = m.race; if (!r) return; const here = m.players.filter((p) => this.driving(p)).map((p) => p.id);
    r.sub = here.includes(r.sub) ? r.sub : here[0] || 0; r.own = r.grid.map((g) => (here.includes(g.id) ? g.id : r.sub));
  }
  lap(p, q, now) {
    const r = this.m.race, s = q.slot; if (!r || q.no !== r.no || !Number.isInteger(s) || r.own[s] !== p.id || r.res[s]?.fin) return false;
    const n = num(q.n, 1, 99), best = num(q.best, 1, 3600), fin = num(q.fin, 0, 36000); if (n === null || best === null || fin === null) return false;
    r.res[s] = { n, best, fin }; if (fin) { const w = this.player(r.grid[s].id); if (w) { w.done = true; r.first ||= now; } } return true;
  }
  positions(ws, id, data, now) {
    const p = this.player(id), r = this.m?.race; if (!p || !r || !p.in || p.away === 1) return;
    const len = data.byteLength, n = (len - HEAD) / CAR; if (!Number.isInteger(n) || n < 1 || n > MAX) return;
    let b = new Uint8Array(data); if (b[0] !== 1 || b[1] !== (r.no & 255)) return; this.seen.set(id, now);
    if (p.away === 2) { p.away = 0; this.catchUp(ws); return this.changed(now); } // was silent, is back
    const mine = []; for (let k = 0; k < n; k++) { const o = HEAD + k * CAR, s = b[o]; if (r.own[s] === id) mine.push(o); } if (!mine.length) return;
    const head = b.subarray(0, HEAD), pack = (list) => { const out = new Uint8Array(HEAD + CAR * list.length); out.set(head); list.forEach((o, k) => out.set(b.subarray(o, o + CAR), HEAD + k * CAR)); return out; };
    for (const o of mine) this.last.set(b[o], pack([o])); if (mine.length < n) b = pack(mine);
    let lost = false; for (const [w, i] of this.sockets()) {
      if (i === id) continue; const q = this.player(i); if (!q || !this.driving(q)) continue; this.send(w, b);
      if (now > r.start + 4000 && now - Math.max(this.seen.get(i) || 0, r.start) > SILENT) { q.away = 2; lost = true; } // phone locked or signal lost
    }
    if (lost) this.changed(now);
  }
  catchUp(ws) { for (const d of this.last.values()) this.send(ws, d); }

  /* ---------- everyone gets the whole room after any change ---------- */
  changed(now, skip) {
    const m = this.m; m.used = now; if (m.race && !this.racing() && !m.players.some((p) => p.in)) m.race = null; this.assign();
    this.ctx.storage.put('room', m, { allowUnconfirmed: true });
    const players = m.players.map(({ id, name, paint, on, away, in: racing, done }) => ({ id, name, paint, on, away: !!away, in: racing, done }));
    for (const [ws, id] of this.sockets()) if (ws.deserializeAttachment().n !== skip) this.send(ws, { t: 'room', you: id, now, set: m.set, players, race: m.race });
  }
}

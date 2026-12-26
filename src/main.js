import * as T from 'three';
import { Track } from './track.js';
import { World, loadAssets, U } from './world.js';
import { CarFactory, PAINTS, drawDash } from './cars.js';
import { Race } from './race.js';
import { Room, Shared, cleanCode, newCode } from './net.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { Skids, Puffs } from './fx.js';
import { SPEC } from './physics.js';
import { clamp, damp, lerp, smooth, fmtTime } from './util.js';

const $ = (q) => document.querySelector(q), body = document.body, DT = 1 / 120;
const NAMES = ['You', 'Okafor', 'Lindqvist', 'Moreau', 'Tanaka', 'Reyes', 'Novak', 'Brandt'];
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('mickygt.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('mickygt.' + k, JSON.stringify(v)); } catch { /* private mode */ } } };
const S = Object.assign({ steering: 'slide', sensitivity: 1, autoGas: false, manual: false, line: true, assist: 1, sound: true, quality: 'high', difficulty: 'easy', laps: 3, paint: 0, cam: 0, name: '' }, store.get('settings', {}));
const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname), RELAY = LOCAL ? new URLSearchParams(location.search).get('relay') || 'ws://localhost:8787' : 'wss://micky-relay.micky-relay.workers.dev';
const save = () => store.set('settings', S);

const renderer = new T.WebGLRenderer({ canvas: $('#c'), antialias: true, powerPreference: 'high-performance', stencil: false });
renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.86; renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap;
// Low-poly shadow proxies live on layer 1, which only the shadow pass sees
{ const sm = renderer.shadowMap, render = sm.render; sm.render = (l, s, c) => { c.layers.enable(1); render.call(sm, l, s, c); c.layers.disable(1); }; }
const scene = new T.Scene(), cam = new T.PerspectiveCamera(60, 1, 0.25, 5200), track = new Track(), input = new Input(S), audio = new Audio();
let world, cars, race, models = [], skids, puffs, state = 'loading', mode = 'race', acc = 0, last = 0, clock = 0, camYaw = 0, camDist = 0, shake = 0, seq = null, idle = 0, hudT = 0, refLap = null, curLap = null, wake = null, toastT = 0, slow = 0, mp = null; // mp: the room we are in, and mp.link while racing in it
const V = new T.Vector3(), V2 = new T.Vector3(), Q = new T.Quaternion(), look = new T.Vector3(), camPos = new T.Vector3(); audio.on = S.sound;

/* ---------- resolution scaling ---------- */
const maxPR = () => Math.min(devicePixelRatio || 1, S.quality === 'low' ? 1.25 : 2); let pr = maxPR(); const perf = { t: 0, n: 0, cap: 9, fails: 0, before: 0, hold: 3, done: false };
function resize() { const w = innerWidth, h = innerHeight; renderer.setPixelRatio(pr); renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }
function adapt(ms, dt) {
  if (state !== 'race' || perf.done || ms > 250) return; if ((perf.hold -= dt) > 0) return; perf.t += ms; if (++perf.n < 50) return; const a = perf.t / perf.n; perf.t = perf.n = 0; perf.avg = a;
  if (perf.before) { if (a > perf.before * 0.95) { if (++perf.fails >= 2) { pr = maxPR() * 0.85; perf.done = true; resize(); return; } } else perf.fails = 0; perf.before = 0; } // display is frame-capped: fewer pixels will not help
  if (a > 19.5 && pr > 0.8) { perf.before = a; perf.cap = pr * 0.96; pr = Math.max(0.8, pr * (a > 28 ? 0.78 : 0.88)); perf.hold = 1.2; resize(); } else if (a < 15 && pr < Math.min(maxPR(), perf.cap) - 0.05) { pr = Math.min(maxPR(), perf.cap, pr * 1.06); perf.hold = 4; resize(); }
}
addEventListener('resize', resize); addEventListener('orientationchange', () => { setTimeout(resize, 250); input.tiltZero = null; });

/* ---------- UI plumbing ---------- */
const setScreen = (s, view = s) => { state = s; body.dataset.screen = view; };
function applyClasses() { body.classList.toggle('manual', S.manual); body.classList.toggle('tt', mode === 'trial'); body.classList.toggle('net', !!mp?.link); for (const m of ['slide', 'buttons', 'tilt']) body.classList.toggle('s-' + m, input.mode === m); $('#hint').textContent = 'Hold and slide to steer'; U.line.value = S.line ? 1 : 0; }
const parse = (v) => (v === 'true' ? true : v === 'false' ? false : v !== '' && !isNaN(v) ? +v : v);
document.querySelectorAll('.seg[data-key]').forEach((seg) => {
  const k = seg.dataset.key, sync = () => seg.querySelectorAll('button').forEach((b) => { b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(parse(b.value) === S[k])); }); sync();
  seg.addEventListener('click', async (e) => { const b = e.target.closest('button'); if (!b) return; audio.unlock(); const v = parse(b.value); if (k === 'steering' && v === 'tilt' && !(await input.enableTilt())) { tiltHelp('Got it'); return; } S[k] = v; sync(); save(); applyClasses(); if (k === 'sound') audio.setOn(v); if (k === 'quality') { pr = maxPR(); Object.assign(perf, { cap: 9, fails: 0, before: 0, done: false }); resize(); if (world?.tufts) world.tufts.forEach((q) => { q[0].visible = false; }); if (world) world.lowTufts = v === 'low'; } });
});
// Shown when the phone refuses motion access. Built here so it never depends on a cached page.
function tiltHelp(label) {
  const ua = navigator.userAgent, ios = /iP(hone|ad|od)/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1), app = navigator.standalone ? 'Micky GT' : /CriOS/.test(ua) ? 'Chrome' : 'Safari', el = (t, x, c = '') => { const e = document.createElement(t); e.textContent = x; e.className = c; return e; };
  const steps = ios ? [`Open the app switcher and swipe ${app} off the screen.`, 'Open the game again and choose Tilt.', 'When the pop-up appears, tap Allow.'] : ['Tap the icon beside the web address, then Permissions.', 'Allow motion sensors, or reset permissions.', 'Reload the page and choose Tilt.'];
  const box = el('section', '', 'screen'), pan = el('div', '', 'panel mid'), ol = el('ol', ''), ok = el('button', label, 'big'), acts = el('div', '', 'acts'); box.id = 'tilthelp'; box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-label', 'Tilt is blocked'); box.style.cssText = 'display:flex;visibility:visible;z-index:12;background:rgba(11,13,16,.6)'; pan.style.width = 'min(440px,100%)'; ol.style.cssText = 'margin:10px 0 0;padding-left:22px;font-size:19px;line-height:1.35';
  steps.forEach((t) => ol.append(el('li', t))); acts.append(ok); pan.append(el('h2', 'Tilt is blocked'), el('p', ios ? `Motion access was turned down, and ${app} won’t ask again until you close it fully.` : 'This browser is not sharing motion readings with the game.'), ol, acts); box.append(pan); $('#tilthelp')?.remove(); body.append(box);
  return new Promise((r) => { ok.onclick = () => { box.remove(); r(); }; });
}
// Settle motion access before the countdown, not behind it. The request goes first: fullscreen can use up the tap.
let starting = false;
async function begin(m, full) { if (starting) return; starting = true; try { const tilt = S.steering === 'tilt' ? input.enableTilt() : true; if (full) goFull(); else audio.unlock(); if (!(await tilt)) await tiltHelp('Race with slide steering'); start(m); } finally { starting = false; } }
PAINTS.forEach((p, i) => { const b = document.createElement('button'); b.style.setProperty('--a', '#' + p.a.toString(16).padStart(6, '0')); b.style.setProperty('--p', '#' + p.b.toString(16).padStart(6, '0')); b.setAttribute('role', 'radio'); b.setAttribute('aria-label', p.name); b.dataset.i = i; for (const box of ['#paints', '#paints2']) { const q = b.cloneNode(); q.onclick = () => { S.paint = i; save(); syncPaint(); audio.unlock(); }; $(box).append(q); } });
function syncPaint() { document.querySelectorAll('.swatches button').forEach((b) => b.setAttribute('aria-checked', String(+b.dataset.i === S.paint))); $('#pname').textContent = PAINTS[S.paint].name; if (race) models.forEach((m, i) => m.setPaint(paintFor(race.entries[i]))); }
const paintFor = (e) => { if (!race.grid) return e.player ? PAINTS[S.paint] : PAINTS.filter((_, i) => i !== S.paint)[(e.id - 1) % (PAINTS.length - 1)]; if (e.who) return PAINTS[e.who.paint]; const used = new Set(race.grid.map((g) => g.paint)), free = PAINTS.filter((_, i) => !used.has(i)); return free[(e.id - 1) % free.length]; };
const nameOf = (e) => (e.who && !e.player ? e.who.name : NAMES[e.id]);
for (let i = 0; i < 15; i++) $('#rev').append(document.createElement('i')); const revs = [...$('#rev').children], lamps = [...$('#lights').children];
function toast(t, sub = '', ms = 1800, warn = false) { const e = $('#toast'); e.textContent = t; if (sub) { const s = document.createElement('small'); s.textContent = sub; e.append(s); } e.className = 'on' + (warn ? ' warn' : ''); toastT = performance.now() + ms; }
const openSettings = (v) => body.classList.toggle('set', v); document.querySelectorAll('[data-open]').forEach((b) => { b.onclick = () => openSettings(true); }); $('#done').onclick = () => openSettings(false);
async function awake() { try { if (document.fullscreenElement) await screen.orientation?.lock?.('landscape'); } catch { /* not supported here */ } try { if (!wake || wake.released) wake = await navigator.wakeLock?.request('screen'); } catch { /* optional */ } }
async function goFull() { audio.unlock(); if (matchMedia('(pointer:coarse)').matches && !document.fullscreenElement && document.documentElement.requestFullscreen) { try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch { /* not supported here */ } } await awake(); }
$('#go').onclick = () => begin('race', true); $('#tt').onclick = () => begin('trial', true); $('#again').onclick = () => begin(mode); $('#r-again').onclick = () => (mp ? toRoom() : begin(mode)); $('#quit').onclick = () => (mp ? toRoom() : menu()); $('#r-menu').onclick = () => (mp ? leaveRoom() : menu()); $('#pause').onclick = () => pause(true); $('#resume').onclick = () => pause(false);
$('#cam').onclick = () => nextCam(); const resetCar = () => { if (state === 'race' && race.state !== 'grid') { race.reset(race.player); camYaw = race.player.car.yaw; idle = 0; } }; $('#resetb').onclick = resetCar; $('#preset').onclick = () => { pause(false); resetCar(); };
for (const [id, n] of [['#up', 1], ['#dn', -1]]) $(id).addEventListener('pointerdown', (e) => { e.preventDefault(); input.on.shift(n); });
const nextCam = () => { S.cam = (S.cam + 1) % 4; save(); toast(['Chase', 'Far chase', 'Bonnet', 'Cockpit'][S.cam], '', 900); }; input.on = { camera: () => state === 'race' && nextCam(), pause: () => (state === 'race' ? pause(true) : state === 'paused' && !body.classList.contains('set') ? pause(false) : openSettings(false)), tilt: applyClasses, reset: resetCar, shift: (n) => { if (S.manual && state === 'race') race.player.car.shiftGear(n); } };
// A shared race cannot stop, so with friends the menu opens over it and the computer holds the wheel
function pause(p) { const net = !!mp?.link; if (p && state === 'race') { setScreen('paused'); $('#ptitle').textContent = net ? 'Race menu' : 'Paused'; $('#quit').textContent = net ? 'Leave this race' : 'Quit to menu'; input.clear(); if (net) race.player.auto = true; else audio.mute(true); } else if (!p && state === 'paused') { setScreen('race'); audio.unlock(); audio.mute(false); if (net) race.player.auto = race.player.finished; else last = 0; } }
document.addEventListener('visibilitychange', () => { const link = mp?.link; if (document.hidden) { audio.mute(true); if (!mp) return pause(true); mp.room.send({ t: 'away' }); input.clear(); link?.own([], false); } else { last = 0; if (mp) { mp.room.wake(); mp.room.send({ t: 'back' }); if (link) awake(); } if (state !== 'paused' || link) audio.mute(state === 'menu' || state === 'results'); } }); for (const e of ['gesturestart', 'dblclick', 'contextmenu']) document.addEventListener(e, (v) => v.preventDefault(), { passive: false });
$('#c').addEventListener('webglcontextlost', (e) => { e.preventDefault(); location.reload(); });

/* ---------- sessions ---------- */
function build(opts) {
  models.forEach((m) => m.dispose()); models = []; race = new Race(track, opts); skids.clear(); acc = 0;
  race.entries.forEach((e) => { const m = cars.create({ paint: paintFor(e), number: e.who ? e.who.id % 100 : e.player ? 1 : 10 + e.id * 7, hero: e.player }); scene.add(m.root); models.push(m); snapshot(e.car); snapshot(e.car); e.car.assist = 1; }); const c = race.player.car; c.manual = S.manual; c.assist = S.assist; camYaw = c.yaw; camDist = 6; U.speed.value = 0; tagFriends();
}
// r: the shared race from the room, when racing friends
function start(m, r) {
  mode = m; refLap = null; curLap = new Float32Array(track.N); build(r ? { mode: m, laps: r.laps, difficulty: r.rivals, grid: r.grid.map((g) => ({ ...g, me: g.id === mp.me })) } : { mode: m, laps: S.laps, difficulty: S.difficulty }); applyClasses(); openSettings(false); setScreen('race'); audio.mute(false); last = 0; idle = 0; $('#delta').textContent = ''; $('#hint').style.opacity = input.mode === 'slide' && (S.steering === 'tilt' || store.get('hinted', 0) < 2) ? 1 : 0; store.set('hinted', store.get('hinted', 0) + 1); input.clear();
  if (m === 'race') { seq = { t: -0.9, n: 0, hold: r ? r.hold / 1000 : 0.7 + Math.random() * 1.1 }; $('#lights').classList.add('on'); lamps.forEach((l) => l.classList.remove('lit')); world.setLamps(0); toast(`Grid position ${race.player.pos}`, `${race.laps} laps`, 1700); } else { seq = null; race.go(); world.setLamps(0); toast('Time trial', 'Your lap starts at the line', 2200); }
}
function menu(view = 'menu') { mode = 'race'; build({ mode: 'race', laps: S.laps, difficulty: S.difficulty, playerGrid: 1 }); applyClasses(); setScreen('menu', view); openSettings(false); audio.mute(true); seq = null; world.setLamps(0); const b = store.get('best', null); $('#pb').textContent = b ? `. Your best lap: ${fmtTime(b)}` : ''; if (view !== 'menu') return; if (document.fullscreenElement && screen.orientation?.unlock) { try { screen.orientation.unlock(); } catch { /* fine */ } } wake?.release?.().catch(() => {}); wake = null; }
function finish() {
  const p = race.player, pos = p.pos, ord = (n) => n + (['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th'); p.auto = true; toast(pos === 1 ? 'You won' : `Finished ${ord(pos)}`, '', 2600); const token = race;
  setTimeout(() => { if (race !== token || (state !== 'race' && !(mp && state === 'paused'))) return; $('#r-again').textContent = mp ? 'Back to room' : 'Race again'; $('#r-menu').textContent = mp ? 'Leave room' : 'Menu'; results(ord); setScreen('results'); audio.mute(true); }, 3600);
}
function results(ord = results.ord) {
  results.ord = ord; results.t = 0; race.rank(); const lead = race.order[0], p = race.player; { const pos = p.pos; $('#rtitle').textContent = pos === 1 ? 'You won the race' : `You finished ${ord(pos)}`; $('#rsub').textContent = `Best lap ${fmtTime(p.best)}`; const ol = $('#table'); ol.textContent = ''; race.order.forEach((e, i) => { const li = document.createElement('li'); if (e.player) li.className = 'me'; const c = paintFor(e), cell = (t, x) => { const q = document.createElement(t); q.textContent = x; li.append(q); return q; }; cell('b', i + 1); cell('i', '').style.background = '#' + c.a.toString(16).padStart(6, '0'); cell('span', nameOf(e)); const est = e.finished ? e.finishTime - lead.finishTime : race.time - lead.finishTime + (race.laps * track.L - e.prog) / 48; cell('b', i === 0 ? fmtTime(e.finishTime) : mp && !e.finished ? `Lap ${clamp(e.lap, 1, race.laps)}` : `+${est.toFixed(est < 100 ? 2 : 0)}`); cell('span', isFinite(e.best) ? fmtTime(e.best) : ''); ol.append(li); }); }
}

/* ---------- racing friends ---------- */
const kept = { get() { try { return JSON.parse(sessionStorage.getItem('mickygt.room')); } catch { return null; } }, set(v) { try { v ? sessionStorage.setItem('mickygt.room', JSON.stringify(v)) : sessionStorage.removeItem('mickygt.room'); } catch { /* private mode */ } } };
const say = (t, bad = false) => { for (const q of ['#fmsg', '#roommsg']) { $(q).textContent = t; $(q).classList.toggle('bad', bad); } };
function friends(code = '') { $('#name').value = S.name; $('#code').value = code; body.classList.toggle('invited', code.length === 5); $('#join').textContent = code.length === 5 ? `Join room ${code}` : 'Join'; say(''); setScreen('menu', 'friends'); }
async function enter(code, make, again) {
  if (starting) return; const name = $('#name').value.trim(); if (!name) { say('Enter a name so friends can spot you.', true); $('#name').focus(); return; } if (code.length !== 5) { say('Room codes have 5 letters.', true); $('#code').focus(); return; }
  starting = true; document.activeElement?.blur?.(); S.name = name; save(); say('Connecting');
  try {
    if (!again) { const tilt = S.steering === 'tilt' ? input.enableTilt() : true; goFull(); if (!(await tilt)) await tiltHelp('Use slide steering'); } // the race may start on someone else's tap, so settle this now
    const old = kept.get(), key = old?.code === code ? old.key : crypto.randomUUID(), room = new Room(RELAY, { onRoom, onCars, onLink });
    for (let n = 0; ; n++) { mp = { room, code, me: 0, link: null, was: 0, early: new Map() }; try { await room.join(code, key, { name, paint: S.paint }, make); break; } catch (e) { mp = null; if (e.why === 'taken' && n < 5) code = newCode(); else throw e; } }
    kept.set({ code, key }); history.replaceState(null, '', '#' + code);
  } catch (e) { kept.set(null); say(e.message, true); if (body.dataset.screen !== 'friends') { friends(); say(e.message, true); } } finally { starting = false; }
}
// Positions can arrive before the race they belong to is built, after a reload
function onCars(p) { if (mp?.link) mp.link.cars(p); else if (mp) for (const s of p.cars) mp.early.set(s.slot, s); }
function onRoom(q) {
  if (!mp) return; const first = !mp.meta, r = q.race, on = !!r && !!q.players.find((p) => p.id === q.you)?.in; mp.meta = q; mp.me = q.you;
  if (on && r.no !== mp.link?.no && r.no !== mp.was) { // someone pressed Start, or we came back to a race already running
    mp.link = null; mp.room.racing = true; start('race', r); mp.link = new Shared(mp.room, race, r, mp.me, mp.early); Object.assign(mp.link, { onFinish: finish, onPlayer: (mine) => { const p = race.player; if (mine) { p.auto = p.finished || state === 'paused'; camYaw = p.car.yaw; camera.y = undefined; idle = 0; input.clear(); } } }); applyClasses(); awake(); if (document.hidden) mp.link.own([], false);
  } else if (mp.link && (!on || r.no !== mp.link.no)) return toRoom();
  if (mp.link) { mp.link.own(r.own, !document.hidden); mp.link.results(r.res); } else if (first) { say(''); setScreen('menu', 'room'); }
  showRoom();
}
function onLink(up, why) { body.classList.toggle('offline', !up); if (why) { leaveRoom(); friends(); say(why, true); } }
function toRoom() { if (!mp) return menu(); if (mp.link) { mp.was = mp.link.no; mp.link = null; mp.room.racing = false; mp.room.send({ t: 'lobby' }); } $('#lights').classList.remove('on'); say(''); menu('room'); showRoom(); }
function leaveRoom() { mp?.room.leave(); mp = null; kept.set(null); body.classList.remove('offline'); history.replaceState(null, '', location.pathname + location.search); menu(); }
function showRoom() {
  if (!mp?.meta) return; const { players, set, race: r, you } = mp.meta, ol = $('#people'); $('#rcode').textContent = mp.code; ol.textContent = '';
  for (const p of players) { const li = document.createElement('li'), c = document.createElement('i'), n = document.createElement('b'), s = document.createElement('span'); c.style.background = '#' + PAINTS[p.paint].a.toString(16).padStart(6, '0'); n.textContent = p.name; s.textContent = !p.on ? 'Lost connection' : p.away ? 'Away' : p.in ? (p.done ? 'Finished' : 'Racing') : p.id === you ? 'You' : 'Ready'; li.classList.toggle('dim', !p.on || p.away); li.append(c, n, s); ol.append(li); }
  document.querySelectorAll('[data-room] button').forEach((b) => { b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(parse(b.value) === set[b.parentNode.dataset.room])); });
  const busy = players.filter((p) => p.on && !p.away && p.in && !p.done), wait = busy.length && !(r?.first && mp.room.now() > r.first + 45e3), b = $('#rgo'); b.disabled = !!wait; b.textContent = wait ? 'Race in progress' : 'Start race';
  if (!$('#roommsg').classList.contains('bad') && !say.hold) $('#roommsg').textContent = wait ? `Waiting for ${busy.map((p) => p.name).join(', ')} to finish.` : players.length < 2 ? 'Send the link to friends. They appear here when they join.' : 'Anyone can start the race.';
}
setInterval(() => { if (body.dataset.screen === 'room') showRoom(); }, 1000);
async function invite() {
  const url = location.origin + location.pathname + '#' + mp.code, tell = (t) => { say(t); say.hold = true; clearTimeout(invite.t); invite.t = setTimeout(() => { say.hold = false; showRoom(); }, 3000); };
  if (navigator.share && matchMedia('(pointer:coarse)').matches) { try { await navigator.share({ title: 'Micky GT', text: `Race me in Micky GT. Room ${mp.code}`, url }); } catch { /* closed the share sheet */ } return; }
  try { await navigator.clipboard.writeText(url); tell('Link copied. Paste it to your friends.'); } catch { tell(`Tell your friends the code: ${mp.code}`); }
}
$('#mp').onclick = () => (mp ? toRoom() : friends()); $('#f-back').onclick = () => { history.replaceState(null, '', location.pathname + location.search); setScreen('menu'); }; $('#create').onclick = () => enter(newCode(), 'new'); $('#join').onclick = () => enter(cleanCode($('#code').value), false); $('#code').oninput = (e) => { e.target.value = cleanCode(e.target.value); }; $('#name').onkeydown = $('#code').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#code').value.length === 5 ? $('#join').click() : e.target.blur(); } };
$('#invite').onclick = invite; $('#rgo').onclick = () => { goFull(); mp?.room.send({ t: 'go' }); }; $('#r-leave').onclick = () => leaveRoom(); document.querySelectorAll('[data-room]').forEach((s) => s.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) mp?.room.send({ t: 'set', [s.dataset.room]: parse(b.value) }); }));
// Opened from an invite link, or reloaded while in a room
function arrive() { const code = cleanCode(location.hash), old = kept.get(); if (code.length !== 5) return; friends(code); if (old?.code === code && S.name) { addEventListener('pointerup', () => { audio.unlock(); awake(); }, { once: true }); enter(code, true, true); } }
addEventListener('hashchange', () => { const code = cleanCode(location.hash); if (code.length === 5 && code !== mp?.code && state === 'menu') { if (mp) { mp.room.leave(); mp = null; kept.set(null); } friends(code); } });
// Name tags above friends' cars
let tagged = [];
function tagFriends() { $('#tags').textContent = ''; tagged = race.entries.filter((e) => e.who && !e.player).map((e) => { const el = document.createElement('span'); el.textContent = e.who.name; el.style.setProperty('--a', '#' + paintFor(e).a.toString(16).padStart(6, '0')); $('#tags').append(el); return { e, el }; }); }
function tags() { if (!tagged.length) return; cam.updateMatrixWorld(); for (const { e, el } of tagged) { const c = e.car; V.set(c.rx, c.ry + 1.75, c.rz); const d = V.distanceTo(cam.position); V.project(cam); const a = V.z < 1 && Math.abs(V.x) < 1.1 && d > 3 ? clamp((170 - d) / 50, 0, 1) : 0; el.style.opacity = a; if (a) el.style.transform = `translate(${((V.x + 1) / 2) * innerWidth}px,${((1 - V.y) / 2) * innerHeight}px) translate(-50%,-100%) scale(${clamp(1.15 - d / 220, 0.7, 1)})`; } }

/* ---------- simulation ---------- */
const snapshot = (c) => { c.px = c.nx_ ?? c.x; c.py = c.ny_ ?? c.y; c.pz = c.nz_ ?? c.z; c.pyaw = c.nyaw ?? c.yaw; c.nx_ = c.x; c.ny_ = c.y; c.nz_ = c.z; c.nyaw = c.yaw; };
const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
function interp(c, a) { const far = (c.x - c.px) ** 2 + (c.z - c.pz) ** 2 > 25; if (far) a = 1; c.rx = lerp(c.px, c.x, a); c.ry = lerp(c.py, c.y, a); c.rz = lerp(c.pz, c.z, a); c.ryaw = c.pyaw + wrapA(c.yaw - c.pyaw) * a; }
function lights(dt) {
  if (!seq) return; if (mp?.link) { seq.t = mp.link.time + 3.4 + seq.hold; if (mp.link.time > 1) seq.n = 5; } else seq.t += dt; const n = clamp(Math.floor(seq.t / 0.85) + 1, 0, 5); if (seq.t > 0 && n > seq.n && seq.n < 5) { seq.n = n; audio.beep(440, 0.18); world.setLamps(n); lamps.forEach((l, i) => l.classList.toggle('lit', i < n)); }
  if (seq.t > 4 * 0.85 + seq.hold) { const late = mp?.link?.time > 1; seq = null; race.go(); if (!late) audio.beep(880, 0.5, 0.26); world.setLamps(0); lamps.forEach((l) => l.classList.remove('lit')); $('#lights').classList.remove('on'); toast(late ? 'Back in the race' : 'Go', '', 900); $('#hint').style.opacity = 0; }
}
function sim(dt) {
  const p = race.player, c = p.car; input.update(dt, c.speed); if (!p.auto && !p.net) { c.steer = input.steer; c.throttle = input.throttle; c.brake = input.brake; c.manual = S.manual; c.assist = S.assist; if (c.brake > 0.5 && c.vx < 0.4 && race.state !== 'grid' && !c.reverse) { c.holdB = (c.holdB || 0) + dt; if (c.holdB > 0.25 && c.brake > 0.5) c.reverse = true; } else c.holdB = 0; if (c.reverse && c.throttle > 0.2 && c.vx > -0.6) c.reverse = false; }
  acc = Math.min(acc + dt, 0.1); while (acc >= DT) { race.entries.forEach((e) => snapshot(e.car)); race.step(DT); race.entries.forEach((e) => { const k = e.car; k.nx_ = k.x; k.ny_ = k.y; k.nz_ = k.z; k.nyaw = k.yaw; }); effects(DT); acc -= DT; if (curLap && p.lap > 0) curLap[track.wrap(c.loc.i - track.startIndex)] = race.time - p.lapStart; }
  mp?.link?.tick(dt); race.entries.forEach((e) => { const k = e.car; interp(k, acc / DT); });
  for (const ev of race.events.splice(0)) {
    if (ev.type === 'lap' || ev.type === 'finish') { if (ev.best) { refLap = curLap; curLap = new Float32Array(track.N); } else curLap.fill(0); const rec = store.get('best', null); const nr = !rec || ev.time < rec; if (nr) store.set('best', ev.time); if (ev.type === 'finish') finish(); else { const fin = mode === 'race' && ev.lap === race.laps; toast(fin ? 'Final lap' : fmtTime(ev.time), fin ? fmtTime(ev.time) : nr ? 'New personal best' : ev.best ? 'Best of this session' : '', 2400); } }
  }
}
let fxT = 0;
function effects(dt) {
  fxT += dt; const tick = fxT > 1 / 40; if (tick) fxT = 0; const px = cam.position.x, pz = cam.position.z;
  race.entries.forEach((e, n) => { const c = e.car; if ((c.x - px) ** 2 + (c.z - pz) ** 2 > 150 * 150) return; const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw), rx = -fz, rz = fx, v = c.speed;
    for (let q = 0; q < 4; q++) { const rear = q > 1, l = rear ? -SPEC.b : SPEC.a, w = q & 1 ? 0.96 : -0.96, x = c.x + fx * l + rx * w, z = c.z + fz * l + rz * w, s = c.surf[q]; let a = 0; if (s < 2 && v > 4) a = clamp(rear ? smooth(0.1, 0.25, Math.abs(c.slipR)) + c.spin * 0.8 : smooth(0.13, 0.26, Math.abs(c.slipF)) + (c.brake > 0.96 && v > 14 ? 0.12 : 0), 0, 1); else if (s >= 2 && v > 4) a = 0.35; if (tick) skids.mark(n * 4 + q, x, z, rx, rz, a * 0.62, c.loc.i);
      if (tick && rear) { if (s < 2 && a > 0.35 && Math.random() < a) puffs.emit(x, c.y + 0.2, z, fx * v * 0.25 + (Math.random() - 0.5) * 2, 0.5 + Math.random(), fz * v * 0.25 + (Math.random() - 0.5) * 2, 0.7, 2.6, 0.9 + Math.random() * 0.6, 0.72, 0.73, 0.75, 0.34 * a); else if (s >= 2 && v > 7 && Math.random() < 0.75) { const g = s === 3; puffs.emit(x, c.y + 0.15, z, fx * v * 0.35 + (Math.random() - 0.5) * 3, 0.8 + Math.random() * 1.4, fz * v * 0.35 + (Math.random() - 0.5) * 3, 0.6, g ? 3.4 : 2, 0.7 + Math.random() * 0.7, g ? 0.42 : 0.2, g ? 0.35 : 0.19, g ? 0.26 : 0.1, g ? 0.5 : 0.28); } } }
    if (c.scrape > 0.25 && tick) for (let k = 0; k < 3; k++) puffs.emit(c.x + rx * (c.loc.lat > 0 ? 1 : -1) + fx * (Math.random() * 3 - 1.5), c.y + 0.4, c.z + rz * (c.loc.lat > 0 ? 1 : -1) + fz * (Math.random() * 3 - 1.5), fx * v * 0.7, 1.5 + Math.random() * 2, fz * v * 0.7, 0.13, -0.1, 0.3, 1, 0.62, 0.2, 1); });
}

/* ---------- cameras ---------- */
function setFov(f) { const a = cam.aspect; if (a < 1) f = clamp((2 * Math.atan(Math.tan((f * 0.5 * Math.PI) / 180) * lerp(1.0, 1.75, clamp((1 - a) / 0.55, 0, 1))) * 180) / Math.PI, 40, 92); if (Math.abs(cam.fov - f) > 0.02) { cam.fov = f; cam.updateProjectionMatrix(); } }
function camera(dt) {
  const c = race.player.car, v = c.speed, m = models[race.entries.indexOf(race.player)]; let near = 0.25;
  if (window.__game.view) { const w = window.__game.view; cam.position.set(...w[0]); cam.lookAt(...w[1]); setFov(w[2] || 45); return; }
  if (state === 'menu') {
    const a = clock * 0.11 + 0.62, pt = cam.aspect < 1, R = pt ? 7.6 : 6.3; setFov(pt ? 36 : 34); V.set(c.rx + Math.sin(c.ryaw + a) * R, c.ry + 1.35 + Math.sin(clock * 0.17) * 0.35, c.rz + Math.cos(c.ryaw + a) * R); cam.position.copy(V); V2.set(c.rx, c.ry + 0.55, c.rz); if (pt) V2.y -= 1.25; else { V2.sub(V); const l = V2.length(); V2.normalize(); look.crossVectors(V2, cam.up).normalize(); V2.multiplyScalar(l).add(V).addScaledVector(look, -1.55); } cam.lookAt(V2);
  } else {
    shake = damp(shake, c.bump * 0.5 + c.impact * 2.2, 12, dt); const sx = (Math.sin(clock * 71) + Math.sin(clock * 47.3)) * 0.5 * shake, sy = (Math.sin(clock * 63.1) + Math.sin(clock * 38.7)) * 0.5 * shake, mode = S.cam; const spd = clamp(v / 78, 0, 1);
    if (mode < 2) {
      const slip = v > 5 && c.vx > 0 ? Math.atan2(c.vy, c.vx) : 0, tgt = c.ryaw - clamp(slip, -0.6, 0.6) * 0.55; camYaw += wrapA(tgt - camYaw) * (1 - Math.exp(-(v > 3 ? 8.5 : 5) * dt)); const far = mode === 1, base = far ? 7.6 : 5.7; camDist = damp(camDist, base + clamp(-c.ax * -0.055, -0.5, 0.55) + spd * 0.5, 5, dt); const h = far ? 2.7 : 1.82, fx = Math.sin(camYaw), fz = Math.cos(camYaw);
      camPos.set(c.rx - fx * camDist, c.ry + h, c.rz - fz * camDist); const o = track.locate(camPos.x, camPos.z, c.loc.i, (camera.o ||= {})), wl = o.lat > 0 ? track.wallR[o.i] - 0.5 : track.wallL[o.i] - 0.5; if (Math.abs(o.lat) > wl) { const k = (Math.abs(o.lat) - wl) * Math.sign(o.lat); camPos.x -= track.nx[o.i] * k; camPos.z -= track.nz[o.i] * k; } const g = track.surfaceHeight(o.i, o.f, o.lat) + 0.7; camera.y = camera.y === undefined || Math.abs(camera.y - camPos.y) > 6 ? camPos.y : damp(camera.y, camPos.y, 14, dt); camPos.y = Math.max(camera.y, g);
      cam.position.copy(camPos); look.set(c.rx + fx * 4.5, c.ry + (far ? 0.35 : 0.62) + c.gp * 3, c.rz + fz * 4.5); cam.lookAt(look); cam.rotateZ(clamp(c.ay * 0.0011, -0.022, 0.022)); cam.rotateX(sy * 0.006); cam.rotateY(sx * 0.005); setFov(lerp(far ? 50 : 54, far ? 60 : 69, spd ** 1.3));
    } else {
      const bod = m.levels[0].body; m.root.updateMatrixWorld(true); const ck = mode === 3; V.set(0, ck ? 0.955 : 1.06, ck ? 0.3 : 1.42); V.x += sx * 0.006; V.y += sy * 0.008; bod.localToWorld(V); cam.position.copy(V); V2.set(clamp(-c.delta * 1.6, -0.7, 0.7) * (ck ? 1 : 0.35), ck ? 0.885 : 0.86, 4); bod.localToWorld(V2); look.set(0, 1, 0).transformDirection(m.root.matrixWorld); cam.up.copy(look); cam.lookAt(V2); cam.up.set(0, 1, 0); near = ck ? 0.04 : 0.1; setFov(lerp(ck ? 58 : 56, ck ? 66 : 70, spd));
    }
  }
  if (cam.near !== near) { cam.near = near; cam.updateProjectionMatrix(); } const inside = state !== 'menu' && S.cam === 3; cars.shared.glass.opacity = inside ? 0.1 : 0.72; m.levels[0].body.traverse((o) => { if (o.material === cars.shared.glass) o.castShadow = !inside; }); void Q;
}

/* ---------- HUD ---------- */
const map = $('#map'), mg = map.getContext('2d'), spot = (() => { let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (let i = 0; i < track.N; i++) { a = Math.min(a, track.x[i]); b = Math.max(b, track.x[i]); c = Math.min(c, track.z[i]); d = Math.max(d, track.z[i]); } const k = Math.min(216 / (b - a), 136 / (d - c)); return (x, z) => [120 + (x - (a + b) / 2) * k, 80 + (z - (c + d) / 2) * k]; })(), base = document.createElement('canvas'); base.width = 240; base.height = 160;
{ const g = base.getContext('2d'); g.lineJoin = 'round'; for (const [w, s] of [[10, 'rgba(11,13,16,.7)'], [4.5, '#f3f4f0']]) { g.beginPath(); for (let i = 0; i < track.N; i += 3) { const p = spot(track.x[i], track.z[i]); i ? g.lineTo(...p) : g.moveTo(...p); } g.closePath(); g.lineWidth = w; g.strokeStyle = s; g.stroke(); } const i = track.startIndex, a = spot(track.x[i], track.z[i] - 34), b = spot(track.x[i], track.z[i] + 34); g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.lineWidth = 4; g.strokeStyle = '#e11d48'; g.stroke(); }
const E = { pos: $('#pos b'), posn: $('#pos span'), lap: $('#lap b'), time: $('#time'), delta: $('#delta'), gear: $('#gear'), kmh: $('#kmh b'), toast: $('#toast'), reset: $('#resetb') }, txt = (e, t) => { if (e._t !== t) { e._t = t; e.textContent = t; } };
function hud(dt) {
  const now = performance.now(); if (toastT && now > toastT) { E.toast.className = ''; toastT = 0; } const p = race.player, c = p.car, f = clamp((c.rpm - 3000) / 4900, 0, 1), n = Math.round(f * 15); revs.forEach((r, i) => { const k = i < n ? (i > 11 ? '#e11d48' : i > 7 ? '#ffd21f' : '#f3f4f0') : ''; if (r._k !== k) { r._k = k; r.style.background = k; } });
  if ((hudT -= dt) > 0) return; hudT = 0.06; const kmh = Math.round(c.speed * 3.6); txt(E.kmh, String(kmh)); txt(E.gear, c.reverse ? 'R' : race.state === 'grid' ? 'N' : String(c.gear)); E.gear.classList.toggle('red', c.rpm > 7500); txt(E.pos, String(p.pos)); txt(E.posn, '/' + race.entries.length); txt(E.lap, mode === 'race' ? `${clamp(p.lap, 1, race.laps)}/${race.laps}` : String(Math.max(1, p.lap))); if (!p.finished) txt(E.time, fmtTime(p.lap > 0 ? race.time - p.lapStart : 0));
  if (refLap && p.lap > 0 && !p.finished) { const r = refLap[track.wrap(c.loc.i - track.startIndex)]; if (r > 0) { const d = race.time - p.lapStart - r; txt(E.delta, (d < 0 ? '−' : '+') + Math.abs(d).toFixed(2)); E.delta.className = d < 0 ? 'up' : 'down'; } }
  mg.clearRect(0, 0, 240, 160); mg.drawImage(base, 0, 0); for (const e of [...race.entries].sort((a, b) => a.player - b.player)) { const [x, y] = spot(e.car.x, e.car.z); mg.beginPath(); mg.arc(x, y, e.player ? 8 : 5.5, 0, 7); mg.fillStyle = e.player ? '#e11d48' : '#' + paintFor(e).a.toString(16).padStart(6, '0'); mg.fill(); mg.lineWidth = e.player ? 3 : e.who ? 2.5 : 1.5; mg.strokeStyle = e.player || e.who ? '#fff' : '#0b0d10'; mg.stroke(); }
  if (race.state !== 'grid' && !p.auto && state === 'race') { const fw = Math.sin(c.yaw) * track.tx[c.loc.i] + Math.cos(c.yaw) * track.tz[c.loc.i]; if (fw < -0.3 && c.vx > 3) { slow += 0.06; if (slow > 0.8) toast('Wrong way', '', 500, true); } else slow = 0; idle = c.speed < 1.6 && race.time > 4 ? idle + 0.06 : 0; E.reset.classList.toggle('on', idle > 2.5); } else E.reset.classList.remove('on'); if (S.cam === 3) drawDash(cars, c, kmh);
}
function sound() {
  const p = race.player.car, rs = race.cars.filter((c) => c !== p).map((c) => { const dx = c.rx - cam.position.x, dz = c.rz - cam.position.z, d = Math.hypot(dx, dz) || 1; return { c, d, dx, dz }; }).sort((a, b) => a.d - b.d).slice(0, 2).map(({ c, d, dx, dz }) => { V.set(1, 0, 0).applyQuaternion(cam.quaternion); const vr = ((Math.sin(c.yaw) * c.vx - Math.sin(p.yaw) * p.vx) * dx + (Math.cos(c.yaw) * c.vx - Math.cos(p.yaw) * p.vx) * dz) / d; return { rpm: c.rpm, throttle: c.throttle, d, pan: (dx * V.x + dz * V.z) / d, dop: clamp(343 / (343 + vr), 0.75, 1.3) }; }); audio.update(p, { inside: S.cam > 1, rivals: rs });
}

/* ---------- frame ---------- */
function frame(now) {
  requestAnimationFrame(frame); if (state === 'loading') return; const ms = last ? now - last : 16.7, dt = Math.min(ms / 1000, 0.05); last = now; const live = state === 'race' || (state === 'paused' && !!mp?.link), run = live || state === 'menu'; if (state === 'paused' && !live && !frame.force) return; clock += dt;
  if (run) { if (live) { adapt(ms, dt); lights(dt); sim(dt); } else race.entries.forEach((e) => { interp(e.car, 1); }); } else if (state === 'results') { sim(dt); if (mp && (results.t += dt) > 0.5) results(); }
  const p = race.player.car; race.entries.forEach((e, i) => { const c = e.car; models[i].update(c, dt, Math.hypot(c.rx - cam.position.x, c.rz - cam.position.z)); }); camera(dt); puffs.update(dt); if (state !== 'menu') { hud(dt); sound(); } tags();
  U.speed.value = p.vx; U.ps.value = (p.loc.i + p.loc.f) * track.ds; U.line.value = damp(U.line.value, S.line && state === 'race' && race.state !== 'done' ? 1 : 0, 4, dt); V.set(p.rx, p.ry, p.rz); V2.set(Math.sin(p.ryaw), 0, Math.cos(p.ryaw)); if (state === 'menu') V2.set(0, 0, 0); world.updateSun(V, V2); world.update(cam.position); renderer.render(scene, cam); skids.flush();
}
async function boot() {
  const bar = (f) => { $('#bar').style.transform = `scaleX(${f})`; }; try { $('#len').textContent = (track.L / 1000).toFixed(2); resize(); await Promise.all([document.fonts?.load('italic 800 40px "Barlow Condensed"'), document.fonts?.load('italic 700 40px "Barlow Condensed"')].filter(Boolean)).catch(() => {});
    cars = new CarFactory(); const [A] = await Promise.all([loadAssets(renderer, (f) => bar(f * 0.7)), cars.load()]); bar(0.75); $('#loadmsg').textContent = 'Building the track'; await new Promise((r) => setTimeout(r, 30)); world = new World(scene, renderer, track, A, S.quality); world.build(); bar(0.9); skids = new Skids(scene, track); puffs = new Puffs(scene); applyClasses(); syncPaint(); input.bind(document);
    const ios = /iP(hone|ad|od)/.test(navigator.userAgent) && !navigator.standalone; $('#tip').textContent = matchMedia('(pointer:coarse)').matches ? (ios ? 'For full screen: Share, then Add to Home Screen' : 'Best played sideways') : 'Arrow keys or WASD to drive, C for camera, P to pause';
    menu(); setScreen('loading'); race.entries.forEach((e) => interp(e.car, 1)); state = 'menu'; frame.force = true; await renderer.compileAsync(scene, cam).catch(() => {}); bar(1); await new Promise((r) => setTimeout(r, 60)); setScreen('menu'); frame.force = false; requestAnimationFrame(frame); arrive();
  } catch (e) { console.error(e); $('#loadmsg').textContent = 'The game could not load. Check your connection and refresh.'; }
}
window.__game = { get race() { return race; }, get world() { return world; }, get state() { return state; }, get pr() { return pr; }, get mp() { return mp; }, S, cam, renderer, scene, track, input, audio, perf, start, menu, setScreen };
boot();

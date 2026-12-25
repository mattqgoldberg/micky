import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { contactTex, numberTex, rearTex, canvasTex, FONT } from './tex.js';
import { SPEC } from './physics.js';
import { clamp, damp } from './util.js';

export const PAINTS = [
  { name: 'Crimson', a: 0xc4102f, b: 0x0c0d0f }, { name: 'Glacier', a: 0xdfe5ea, b: 0x14161a }, { name: 'Cobalt', a: 0x0b3fae, b: 0x0c0d0f }, { name: 'Citrus', a: 0xe8a200, b: 0x101114 },
  { name: 'Racing green', a: 0x0c4a30, b: 0xb98c2c }, { name: 'Midnight', a: 0x15181f, b: 0xc4102f }, { name: 'Papaya', a: 0xe85a0c, b: 0x101114 }, { name: 'Arctic blue', a: 0x5fb4dc, b: 0x12161c },
];
const WHEELS = [[0.965, 1.485], [-0.965, 1.485], [0.975, -1.314], [-0.975, -1.314]];

export class CarFactory {
  async load() {
    const l = new GLTFLoader(); l.setMeshoptDecoder(MeshoptDecoder); const g = await Promise.all([0, 1, 2].map((i) => l.loadAsync(`assets/car${i}.glb`)));
    this.lods = g.map((x) => { x.scene.updateMatrixWorld(true); const p = {}; for (const n of ['body', 'wheel', 'caliper', 'steer']) { p[n] = []; x.scene.getObjectByName(n)?.traverse((o) => { if (o.isMesh) { const geo = this.bake(o); p[n].push([o.name.split('_')[1], geo]); } }); } return p; });
    const S = (o) => new T.MeshStandardMaterial(o); this.shared = {
      dark: S({ vertexColors: true, roughness: 0.55, metalness: 0.1 }), rim: S({ vertexColors: true, roughness: 0.3, metalness: 0.65, color: 0xffffff }), tyre: S({ vertexColors: true, roughness: 0.85 }), metal: S({ color: 0x9aa0a6, roughness: 0.32, metalness: 0.95 }), caliper: S({ color: 0xc8102e, roughness: 0.35, metalness: 0.3 }),
      mirror: S({ color: 0xffffff, roughness: 0.03, metalness: 1 }), glass: S({ color: 0x0a0d10, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.72, side: T.DoubleSide, forceSinglePass: true, depthWrite: false }), signal: S({ color: 0x401200, emissive: 0x401000, roughness: 0.3 }), head: S({ color: 0xffffff, emissive: 0xf3f8ff, emissiveIntensity: 2.6, roughness: 0.2 }),
      carbon: S({ color: 0x101113, roughness: 0.38, metalness: 0.25 }), dash: S({ color: 0x050607, emissive: 0xffffff, emissiveIntensity: 0.9, emissiveMap: this.dashTex(), roughness: 0.4 }),
    };
    this.rearTex = rearTex(); this.contact = new T.MeshBasicMaterial({ map: contactTex(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, opacity: 0.85, color: 0x000000 }); this.contactGeo = new T.PlaneGeometry(3.1, 5.7); this.contactGeo.rotateX(-Math.PI / 2); this.contactGeo.translate(0, 0, 0.18);
    this.aero = this.buildAero(); this.decals = this.buildDecals(); this.proxy = this.buildProxy(); this.proxyMat = new T.MeshBasicMaterial({ side: T.DoubleSide });
  }
  // resolve quantized attributes + node transform into plain float geometry
  bake(o) { const g = new T.BufferGeometry(), v = new T.Vector3(), P = o.geometry.attributes.position, N = o.geometry.attributes.normal, C = o.geometry.attributes.color, UV = o.geometry.attributes.uv, p = new Float32Array(P.count * 3), n = new Float32Array(P.count * 3), nm = new T.Matrix3().getNormalMatrix(o.matrixWorld); for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld).toArray(p, i * 3); v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize().toArray(n, i * 3); } g.setAttribute('position', new T.BufferAttribute(p, 3)); g.setAttribute('normal', new T.BufferAttribute(n, 3)); if (C) g.setAttribute('color', C); if (UV) g.setAttribute('uv', UV); g.setIndex(o.geometry.index); g.computeBoundingSphere(); return g; }
  dashTex() { return (this._dash = canvasTex(256, 128, (g) => { g.fillStyle = '#04070a'; g.fillRect(0, 0, 256, 128); }), this._dash.flipY = false, this._dash.generateMipmaps = false, this._dash.minFilter = T.LinearFilter, this._dash); }
  buildAero() {
    const parts = [], box = (w, h, d, x, y, z, rx = 0) => { const g = new T.BoxGeometry(w, h, d); if (rx) g.rotateX(rx); g.translate(x, y, z); parts.push(g); };
    // rear wing: extruded aerofoil, end plates, swan-neck mounts
    const s = new T.Shape(); s.moveTo(-0.21, 0.02); s.quadraticCurveTo(-0.17, 0.055, -0.05, 0.045); s.quadraticCurveTo(0.1, 0.03, 0.21, 0.075); s.lineTo(0.21, 0.062); s.quadraticCurveTo(0.08, -0.005, -0.06, -0.01); s.quadraticCurveTo(-0.18, -0.015, -0.21, 0.02);
    const w = new T.ExtrudeGeometry(s, { depth: 1.86, bevelEnabled: false, curveSegments: 8 }); w.translate(0, 0, -0.93); w.rotateY(Math.PI / 2); w.translate(0, 1.29, -1.86); parts.push(w.toNonIndexed ? w : w);
    const f = []; for (const x of [-0.94, 0.94]) box(0.018, 0.27, 0.52, x, 1.27, -1.85); for (const x of [-0.42, 0.42]) { box(0.022, 0.36, 0.1, x, 1.13, -1.68, -0.35); }
    const sp = new T.Shape(); sp.moveTo(-1.02, 1.86); sp.bezierCurveTo(-1.03, 2.22, -0.72, 2.4, -0.4, 2.47); sp.lineTo(0.4, 2.47); sp.bezierCurveTo(0.72, 2.4, 1.03, 2.22, 1.02, 1.86); sp.closePath(); const sg = new T.ExtrudeGeometry(sp, { depth: 0.022, bevelEnabled: false, curveSegments: 10 }); sg.rotateX(Math.PI / 2); sg.translate(0, 0.128, 0); parts.push(sg); for (const x of [-1.03, 1.03]) box(0.03, 0.045, 2.1, x, 0.13, 0.08); for (const x of [-0.45, -0.15, 0.15, 0.45]) box(0.018, 0.15, 0.4, x, 0.19, -1.75, -0.12); box(1.46, 0.02, 0.46, 0, 0.135, -1.74, 0.12); void f;
    return mergeGeometries(parts.map((g) => { const q = g.index ? g.toNonIndexed() : g; q.deleteAttribute('uv'); return q; }));
  }
  buildProxy() { const strip = (g, m) => { const q = (g.index ? g.toNonIndexed() : g.clone()); for (const k of ['color', 'uv', 'normal']) q.deleteAttribute(k); if (m) q.applyMatrix4(m); return q; }, L = this.lods[2], out = L.body.filter(([k]) => /paint|dark|glass/.test(k)).map(([, g]) => strip(g)); out.push(strip(this.aero)); WHEELS.forEach(([x, z], i) => L.wheel.forEach(([, g]) => out.push(strip(g, new T.Matrix4().makeRotationY(i & 1 ? Math.PI : 0).setPosition(x, SPEC.r, z))))); return mergeGeometries(out); }
  buildDecals() {
    const src = this.lods[0].body.filter(([k]) => k.startsWith('paint')).map(([, g]) => { const q = g.clone(); q.deleteAttribute('color'); return q; }), mesh = new T.Mesh(mergeGeometries(src)); mesh.updateMatrixWorld();
    const mk = (p, r, s) => { const g = new DecalGeometry(mesh, new T.Vector3(...p), new T.Euler(...r), new T.Vector3(...s)); return g; };
    return { num: mergeGeometries([mk([1.05, 0.55, 0.1], [0, Math.PI / 2, 0], [0.62, 0.62, 0.5]), mk([-1.05, 0.55, 0.1], [0, -Math.PI / 2, 0], [0.62, 0.62, 0.5])]), rear: mk([0, 0.6, -1.9], [0, Math.PI, 0], [1.96, 0.49, 0.7]) };
  }
  create({ paint = PAINTS[0], number = 1, hero = false }) { return new CarModel(this, paint, number, hero); }
}

export class CarModel {
  constructor(F, paint, number, hero) {
    this.F = F; this.hero = hero; this.root = new T.Group(); this.levels = []; this.wheels = []; const phys = { metalness: 0.55, roughness: 0.36, clearcoat: 1, clearcoatRoughness: 0.035, envMapIntensity: 1.15 };
    const P = hero ? (c, o) => new T.MeshPhysicalMaterial({ color: c, ...phys, ...o }) : (c, o) => new T.MeshStandardMaterial({ color: c, metalness: 0.45, roughness: 0.2, ...o });
    this.mat = { ...F.shared, paint1: P(paint.a, {}), paint2: P(paint.b, { roughness: 0.42 }), brake: new T.MeshStandardMaterial({ color: 0x3a0004, emissive: 0xff1410, emissiveIntensity: 0.6, roughness: 0.3 }) };
    this.numMat = new T.MeshStandardMaterial({ map: numberTex(number), transparent: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -2, roughness: 0.4 });
    this.rearMat = new T.MeshStandardMaterial({ map: F.rearTex[0], emissiveMap: F.rearTex[1], emissive: 0xffffff, emissiveIntensity: 0.8, transparent: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -2, roughness: 0.35 });
    for (let L = hero ? 0 : 1; L < 3; L++) {
      const lod = F.lods[L], g = new T.Group(), body = new T.Group(); g.add(body); const mesh = (k, geo, cast) => { const m = new T.Mesh(geo, this.mat[k]); m.receiveShadow = true; void cast; return m; };
      for (const [k, geo] of lod.body) { const m = mesh(k, geo, /paint|dark|glass/.test(k)); if (k === 'glass') m.renderOrder = 5; body.add(m); } body.add(mesh('carbon', F.aero, true)); if (L < 2) { const n = new T.Mesh(F.decals.num, this.numMat); body.add(n); } body.add(new T.Mesh(F.decals.rear, this.rearMat));
      const ws = WHEELS.map(([x, z], i) => { const st = new T.Group(), sp = new T.Group(); st.position.set(x, SPEC.r, z); st.add(sp); for (const [k, geo] of lod.wheel) sp.add(mesh(k, geo, k !== 'metal')); if (lod.caliper.length) { const c = new T.Group(); for (const [k, geo] of lod.caliper) c.add(mesh(k, geo, false)); if (i & 1) c.rotation.y = Math.PI; st.add(c); } if (i & 1) sp.userData.flip = true; g.add(st); return [st, sp]; });
      if (lod.steer.length) { this.steer = new T.Group(); this.steer.position.set(0.0015, 0.642, 0.929); this.steer.rotation.x = 0; this.steerSpin = new T.Group(); this.steer.add(this.steerSpin); for (const [k, geo] of lod.steer) this.steerSpin.add(mesh(k, geo, false)); body.add(this.steer); }
      this.root.add(g); this.levels[L] = { g, body, ws };
    }
    const px = (this.proxy = new T.Mesh(F.proxy, F.proxyMat)); px.castShadow = true; px.layers.set(1); this.root.add(px); this.shadow = new T.Mesh(F.contactGeo, F.contact); this.shadow.renderOrder = 1; this.root.add(this.shadow); this.susp = [0, 0, 0, 0]; this.steerVis = 0; this.setLOD(hero ? 0 : 1);
  }
  setPaint(p) { this.mat.paint1.color.set(p.a); this.mat.paint2.color.set(p.b); }
  setLOD(n) { if (n === this.lod) return; this.lod = n; this.levels.forEach((l, i) => { l.g.visible = i === n; }); }
  update(c, dt, camDist) {
    const L = this.hero ? (camDist > 90 ? 1 : 0) : camDist > 42 ? 2 : 1; this.setLOD(L); this.root.visible = this.hero || camDist > 2.9; const { body, ws } = this.levels[L], r = this.root;
    r.position.set(c.rx ?? c.x, c.ry ?? c.y, c.rz ?? c.z); r.rotation.set(0, c.ryaw ?? c.yaw, 0, 'YXZ'); r.rotation.x = -c.gp; r.rotation.z = c.gr; // ground attitude
    body.rotation.x = -c.pitch; body.rotation.z = -c.roll; body.position.y = -Math.abs(c.roll) * 0.25 + (c.speed > 1 ? Math.sin(c.wheelRot * 0.37) * 0.0012 * Math.min(1, c.speed / 40) : 0);
    this.steerVis = damp(this.steerVis, c.delta, 25, dt); ws.forEach(([st, sp], i) => { if (i < 2) st.rotation.y = -this.steerVis; const rot = c.wheelRot; if (sp.userData.flip) { sp.rotation.set(-rot, Math.PI, 0, 'YXZ'); } else sp.rotation.set(rot, 0, 0); });
    this.mat.brake.emissiveIntensity = damp(this.mat.brake.emissiveIntensity, c.brake > 0.05 && !c.reverse ? 6 : 0.55, 22, dt); this.rearMat.emissiveIntensity = 0.35 + this.mat.brake.emissiveIntensity * 0.55;
    if (this.steerSpin && L === 0) { this.steerSpin.quaternion.setFromAxisAngle(COL, clamp(this.steerVis * -5.5, -2.2, 2.2)); }
  }
  dispose() { this.root.removeFromParent(); this.numMat.map.dispose(); this.numMat.dispose(); this.mat.paint1.dispose(); this.mat.paint2.dispose(); this.mat.brake.dispose(); this.rearMat.dispose(); }
}
const COL = new T.Vector3(0, 0.42, -0.907).normalize(); // steering column axis (points at the driver)
export function drawDash(F, c, kmh) { const t = F._dash, g = t.image.getContext('2d'); g.fillStyle = '#04070a'; g.fillRect(0, 0, 256, 128); const f = clamp((c.rpm - 1000) / 7200, 0, 1); for (let i = 0; i < 16; i++) { g.fillStyle = i / 16 < f ? (i > 12 ? '#ff2438' : i > 8 ? '#ffc21a' : '#28e07a') : '#121a22'; g.fillRect(8 + i * 15.2, 8, 12, 16); } g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.font = `700 84px ${FONT}`; g.fillText(c.reverse ? 'R' : c.gear, 128, 80); g.font = `600 44px ${FONT}`; g.fillText(kmh, 52, 78); g.fillStyle = '#7dd3fc'; g.fillText((c.rpm / 1000).toFixed(1), 206, 78); t.needsUpdate = true; }

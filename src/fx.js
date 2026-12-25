import * as T from 'three';
import { softTex } from './tex.js';
import { clamp } from './util.js';

// Tyre marks: one ring-buffered strip mesh shared by all cars
export class Skids {
  constructor(scene, track, max = 1400) {
    this.t = track; this.max = max; this.n = 0; this.pos = new Float32Array(max * 12); this.al = new Float32Array(max * 4); const g = (this.g = new T.BufferGeometry()); g.setAttribute('position', (this.pa = new T.BufferAttribute(this.pos, 3).setUsage(T.DynamicDrawUsage))); g.setAttribute('a', (this.aa = new T.BufferAttribute(this.al, 1).setUsage(T.DynamicDrawUsage)));
    const ix = new Uint32Array(max * 6); for (let i = 0; i < max; i++) ix.set([0, 2, 1, 1, 2, 3].map((q) => q + i * 4), i * 6); g.setIndex(new T.BufferAttribute(ix, 1)); g.boundingSphere = new T.Sphere(new T.Vector3(), 1e6);
    this.m = new T.Mesh(g, new T.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, vertexShader: 'attribute float a;varying float v;void main(){v=a;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying float v;void main(){gl_FragColor=vec4(.02,.02,.022,v);}' })); this.m.frustumCulled = false; this.m.renderOrder = 1; scene.add(this.m); this.last = new Map(); this.o = {};
  }
  mark(key, x, z, dx, dz, a, hint) { // (dx,dz) is the axle direction
    const p = this.last.get(key); if (a < 0.03) { if (p) this.last.delete(key); return; } if (p && (p.x - x) ** 2 + (p.z - z) ** 2 < 0.2) return;
    const t = this.t, o = t.locate(x, z, hint, this.o), y = t.surfaceHeight(o.i, o.f, o.lat) + 0.014, w = 0.13, c = { x, z, a, v: [x - dx * w, y, z - dz * w, x + dx * w, y, z + dz * w] };
    if (p && (p.x - x) ** 2 + (p.z - z) ** 2 < 9) { const i = this.n++ % this.max; this.pos.set(p.v, i * 12); this.pos.set(c.v, i * 12 + 6); this.al.set([p.a, p.a, a, a], i * 4); this.pa.addUpdateRange(i * 12, 12); this.aa.addUpdateRange(i * 4, 4); this.pa.needsUpdate = this.aa.needsUpdate = true; } this.last.set(key, c);
  }
  flush() { this.pa.clearUpdateRanges(); this.aa.clearUpdateRanges(); }
  clear() { this.al.fill(0); this.aa.clearUpdateRanges(); this.aa.needsUpdate = true; this.last.clear(); }
}

// Camera-facing puffs for tyre smoke, dust and sparks
export class Puffs {
  constructor(scene, max = 150) {
    this.max = max; this.p = Array.from({ length: max }, () => ({ l: 0 })); this.n = 0; const b = new T.PlaneGeometry(1, 1), g = new T.InstancedBufferGeometry(); g.index = b.index; g.setAttribute('position', b.attributes.position); g.setAttribute('uv', b.attributes.uv);
    this.A = new Float32Array(max * 4); this.C = new Float32Array(max * 4); g.setAttribute('iA', (this.aa = new T.InstancedBufferAttribute(this.A, 4).setUsage(T.DynamicDrawUsage))); g.setAttribute('iC', (this.ca = new T.InstancedBufferAttribute(this.C, 4).setUsage(T.DynamicDrawUsage))); this.g = g;
    this.m = new T.Mesh(g, new T.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { m: { value: softTex() } }, vertexShader: 'attribute vec4 iA,iC;varying vec2 u;varying vec4 c;void main(){u=uv;c=iC;vec4 v=viewMatrix*vec4(iA.xyz,1.);v.xy+=position.xy*iA.w;gl_Position=projectionMatrix*v;}', fragmentShader: 'uniform sampler2D m;varying vec2 u;varying vec4 c;void main(){float a=texture2D(m,u).a*c.a;if(a<.004)discard;gl_FragColor=vec4(c.rgb,a);\n#include <colorspace_fragment>\n}' })); this.m.frustumCulled = false; this.m.renderOrder = 20; scene.add(this.m);
  }
  emit(x, y, z, vx, vy, vz, size, grow, life, r, g, b, a) { Object.assign(this.p[this.n++ % this.max], { x, y, z, vx, vy, vz, s: size, gr: grow, l: life, L: life, r, g, b, a }); }
  update(dt) { let k = 0; for (const p of this.p) { if (p.l <= 0) continue; p.l -= dt; const d = Math.exp(-1.6 * dt); p.vx *= d; p.vz *= d; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.s += p.gr * dt; const f = clamp(p.l / p.L, 0, 1); this.A.set([p.x, p.y, p.z, p.s], k * 4); this.C.set([p.r, p.g, p.b, p.a * f * Math.min(1, (1 - f) * 8)], k * 4); k++; } this.g.instanceCount = k; this.aa.needsUpdate = this.ca.needsUpdate = true; this.m.visible = k > 0; }
}

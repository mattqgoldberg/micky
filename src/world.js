import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { clamp, lerp, smooth, rng, noise, fbm } from './util.js';
import { KERB_W } from './track.js';
import { sponsorTex, crowdTex, fenceTex, facadeTex, boardTex, canvasTex, FONT } from './tex.js';

export const SUN = new T.Vector3(0.553, 0.743, 0.377).normalize();
const HORIZON = 0xb4c2d6;
export const U = { line: { value: 1 }, speed: { value: 0 }, ps: { value: 0 }, len: { value: 1 }, sun: { value: SUN }, time: { value: 0 } };

export async function loadAssets(renderer, onProgress) {
  const tl = new T.TextureLoader(), A = {}; let n = 0; const total = 9, tick = () => onProgress(++n / total); const an = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const tx = async (k, f, o = {}) => { const t = await tl.loadAsync('assets/' + f); if (o.srgb !== false) t.colorSpace = T.SRGBColorSpace; if (o.rep !== false) t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = o.an ?? an; A[k] = t; tick(); };
  await Promise.all([
    tx('asphalt', 'asphalt_d.webp'), tx('asphaltN', 'asphalt_n.webp', { srgb: false }), tx('grass', 'grass_d.webp'), tx('gravel', 'gravel_d.webp', { an: 2 }), tx('concrete', 'concrete_d.webp', { an: 4 }),
    tx('fol', 'foliage_c.webp', { rep: false, an: 2 }), tx('folN', 'foliage_n.webp', { rep: false, srgb: false, an: 1 }), tx('sky', 'sky.webp', { an: 1 }),
    new HDRLoader().loadAsync('assets/sky.hdr').then((t) => { t.mapping = T.EquirectangularReflectionMapping; A.hdr = t; tick(); }),
  ]);
  A.sky.wrapT = T.ClampToEdgeWrapping; return A;
}

export class World {
  constructor(scene, renderer, track, A, quality) { Object.assign(this, { scene, renderer, t: track, A, quality }); this.chunks = []; U.len.value = track.L; }
  build() {
    const { scene } = this; this.fog = scene.fog = new T.FogExp2(HORIZON, 0.00092);
    this.sky(); this.light(); this.materials(); this.road(); this.verges(); this.kerbs(); this.terrain(); this.barriers(); this.buildings(); this.trees(); this.grassTufts(); this.furniture();
  }
  sky() {
    const mk = (hdr) => new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false, toneMapped: false, fog: false, uniforms: { m: { value: hdr ? this.A.hdr : this.A.sky }, h: { value: new T.Color(HORIZON) } },
      vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*vec4(mat3(modelViewMatrix)*position,1.);gl_Position.z=gl_Position.w*.99999;}',
      fragmentShader: hdr
        ? `varying vec3 d;uniform sampler2D m;void main(){vec3 n=normalize(d);vec2 u=vec2(atan(n.z,n.x)*.15915494+.5,asin(clamp(n.y,-1.,1.))*.31830989+.5);vec3 c=texture2D(m,vec2(u.x,max(u.y,.51))).rgb;
           float tl=.035+.02*sin(u.x*90.)+.012*sin(u.x*271.);vec3 g=mix(vec3(.10,.115,.06),vec3(.16,.16,.155),smoothstep(-.1,-.5,n.y));c=mix(c,vec3(.035,.05,.022),smoothstep(tl+.012,tl,n.y));c=mix(c,g,smoothstep(0.,-.05,n.y));gl_FragColor=vec4(c,1.);}`
        : `varying vec3 d;uniform sampler2D m;uniform vec3 h;void main(){vec3 n=normalize(d);float v=.5-asin(clamp(n.y,-1.,1.))*.31830989;vec2 u=vec2(atan(n.z,n.x)*.15915494+.5,1.-v/.53125);vec3 c=textureLod(m,u,0.).rgb;
           c=mix(c,h,smoothstep(.13,-.005,n.y)*.8);gl_FragColor=vec4(c,1.);
           #include <colorspace_fragment>
           }`,
    });
    const g = new T.SphereGeometry(1, 48, 24), dome = new T.Mesh(g, mk(false)); dome.frustumCulled = false; dome.renderOrder = 10; dome.matrixAutoUpdate = false; this.scene.add(dome);
    const es = new T.Scene(); es.add(new T.Mesh(g, mk(true))); es.children[0].frustumCulled = false; const pm = new T.PMREMGenerator(this.renderer); this.scene.environment = pm.fromScene(es, 0, 0.1, 10).texture; this.scene.environmentIntensity = 0.78; pm.dispose();
  }
  light() {
    const s = (this.sun = new T.DirectionalLight(0xfff0dc, 4.1)); s.position.copy(SUN).multiplyScalar(160); s.castShadow = true; const sz = this.quality === 'low' ? 1024 : 2048; s.shadow.mapSize.set(sz, sz);
    const c = s.shadow.camera; this.shR = 52; c.left = -52; c.right = 52; c.top = 52; c.bottom = -52; c.near = 20; c.far = 330; s.shadow.bias = -0.0004; s.shadow.normalBias = 0.05; s.shadow.intensity = 0.94; this.scene.add(s, s.target);
    // light-space basis for texel snapping
    const f = SUN.clone().negate(), r = new T.Vector3().crossVectors(new T.Vector3(0, 1, 0), SUN).normalize(), u = new T.Vector3().crossVectors(SUN, r); this.lb = { f, r, u };
  }
  updateSun(focus, fwd) {
    const p = (this._f ||= new T.Vector3()).copy(focus).addScaledVector(fwd, 30), tx = (this.shR * 2) / this.sun.shadow.mapSize.x, { r, u } = this.lb; const a = p.dot(r), b = p.dot(u);
    p.addScaledVector(r, Math.round(a / tx) * tx - a).addScaledVector(u, Math.round(b / tx) * tx - b); this.sun.target.position.copy(p); this.sun.position.copy(p).addScaledVector(SUN, 170);
  }
  materials() {
    const A = this.A, M = (this.M = {});
    M.road = new T.MeshStandardMaterial({ map: A.asphalt, normalMap: A.asphaltN, normalScale: new T.Vector2(0.75, 0.75), roughness: 0.88, metalness: 0 });
    M.road.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uLine: U.line, uSpeed: U.speed, uPs: U.ps, uLen: U.len });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aR;attribute float aT;varying vec4 vR;varying float vT;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvR=aR;vT=aT;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vR;varying float vT;uniform float uLine,uSpeed,uPs,uLen;float gRub;float gPaint;')
        .replace('#include <map_fragment>', `
          vec3 tA=texture2D(map,vMapUv).rgb;vec3 tB=texture2D(map,vMapUv.yx*.073+.31).rgb;float mac=texture2D(map,vMapUv*.017).g;
          vec3 col=tA*mix(.8,1.22,smoothstep(.2,.42,tB.g))*mix(.86,1.14,smoothstep(.22,.38,mac));
          float lat=vR.x,hw=vR.y,dl=lat-vR.z;float fade=.55+.45*texture2D(map,vec2(vMapUv.y*.011,.4)).g*2.;
          gRub=clamp((exp(-pow((abs(dl)-.82)/.5,2.))*.75+exp(-dl*dl/7.)*.55)*fade,0.,1.);col*=mix(1.,.56,gRub);
          float w=max(fwidth(lat),.004),e=abs(lat);gPaint=smoothstep(hw-.36-w,hw-.36+w,e)*(1.-smoothstep(hw-.17-w,hw-.17+w,e));gPaint*=.82+.18*smoothstep(.2,.35,tA.g);
          col=mix(col,vec3(.78,.78,.76),gPaint*.93);col*=mix(1.,.72,smoothstep(hw-.15,hw+.1,e));
          diffuseColor.rgb*=col;`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(roughness,.62,gRub*.7);roughnessFactor=mix(roughnessFactor,.55,gPaint);')
        .replace('#include <emissivemap_fragment>', `
          float ah=vR.w-uPs;ah=ah<-20.?ah+uLen:ah;if(uLine>.01&&ah>4.&&ah<170.){float lw=max(fwidth(dl),.01);float band=1.-smoothstep(.24-lw,.24+lw,abs(dl));float ds=fract(vR.w/4.);band*=smoothstep(.02,.08,ds)*smoothstep(.72,.66,ds);
          float over=uSpeed-vT;vec3 lc=mix(vec3(.05,.85,.35),vec3(1.,.72,.05),smoothstep(-1.,2.5,over));lc=mix(lc,vec3(1.,.06,.05),smoothstep(2.5,7.,over));float k=band*uLine*smoothstep(4.,14.,ah)*smoothstep(170.,90.,ah)*.75;diffuseColor.rgb*=1.-k*.8;totalEmissiveRadiance+=lc*k*.85;}`);
    };
    M.ground = new T.MeshStandardMaterial({ map: A.grass, roughness: 1, metalness: 0 });
    M.ground.onBeforeCompile = (s) => {
      s.uniforms.uG = { value: A.gravel };
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aG;varying vec2 vG;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG=aG;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vG;uniform sampler2D uG;').replace('#include <map_fragment>', `
          vec3 g1=texture2D(map,vMapUv).rgb;vec3 g2=texture2D(map,mat2(.8,.6,-.6,.8)*vMapUv*.19).rgb;float g3=texture2D(map,mat2(.6,-.8,.8,.6)*vMapUv*.021).g;
          vec3 gc=g1*(.45+g2*1.75);gc*=mix(vec3(1.16,1.02,.72),vec3(.80,1.,.78),smoothstep(.16,.3,g3));gc*=mix(1.,.42,vG.y);
          vec3 gr=texture2D(uG,vMapUv*1.7).rgb*(.72+.55*texture2D(uG,vMapUv*.13).g)*vec3(.92,.88,.82);float gm=smoothstep(.42,.58,vG.x+(g1.g-.2)*.5*step(.01,vG.x)*step(vG.x,.99));
          diffuseColor.rgb*=mix(gc,gr,gm);`);
    };
    M.kerb = new T.MeshStandardMaterial({ roughness: 0.55, metalness: 0 });
    M.kerb.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aK;varying vec2 vK;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvK=aK;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vK;uniform sampler2D uA;').replace('#include <map_fragment>', `float q=vK.x/1.5;float w=max(fwidth(q),.002);float f=abs(fract(q*.5)*2.-1.);float st=smoothstep(.5-w,.5+w,f);vec3 kc=mix(vec3(.50,.022,.028),vec3(.74,.73,.70),st);
        float n=texture2D(uA,vK*.21).g*2.2+texture2D(uA,vK*.03).g*1.4;kc*=mix(.62,1.,clamp(n-.2,0.,1.));kc=mix(kc,vec3(.05),smoothstep(.55,0.,vK.y)*.35);diffuseColor.rgb*=kc;`); s.uniforms.uA = { value: A.asphalt };
    };
    const metal = (c, r, m = 0.7) => new T.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
    M.armco = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.55, side: T.DoubleSide }); M.post = metal(0x6d7378, 0.6); M.steel = metal(0xc6ccd2, 0.4, 0.55); M.dark = metal(0x24282d, 0.6, 0.3); M.white = metal(0xe4e6e8, 0.55, 0);
    M.concrete = new T.MeshStandardMaterial({ map: A.concrete, roughness: 0.92 }); M.tec = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
    M.fence = new T.MeshStandardMaterial({ map: fenceTex(), transparent: true, side: T.DoubleSide, forceSinglePass: true, depthWrite: false, roughness: 0.6, metalness: 0.3 });
    M.spon = new T.MeshStandardMaterial({ map: (this.spon = sponsorTex()), roughness: 0.5 }); const ct = crowdTex(); M.crowd = new T.MeshStandardMaterial({ map: ct, emissiveMap: ct, emissive: 0xffffff, emissiveIntensity: 0.3, alphaTest: 0.5, side: T.DoubleSide, roughness: 1 });
    M.facade = new T.MeshStandardMaterial({ map: facadeTex(), roughness: 0.7 }); M.glass = new T.MeshStandardMaterial({ color: 0x33475a, roughness: 0.06, metalness: 0.92 });
  }
  add(geo, mat, { cast = false, receive = true } = {}) { const m = new T.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = receive; m.matrixAutoUpdate = false; m.updateMatrix(); this.scene.add(m); return m; }

  // Sweeps a cross-section along the track. cols(i) -> array of [lateral, height]; extras fill custom attributes.
  sweep({ C, col, mat, attrs = {}, uv, step = 1, chunk = 60, range = null, flip = false, opts, keep }) {
    const { t } = this, { N, L } = t, rows = Math.floor(N / step), R = rows + 1, P = new Float32Array(R * C * 3), Nn = new Float32Array(R * C * 3), Uv = new Float32Array(R * C * 2), ex = Object.entries(attrs).map(([k, [n, fn]]) => ({ k, n, fn, a: new Float32Array(R * C * n) })), o = [0, 0];
    const idx = (r) => t.wrap(r * step);
    for (let r = 0; r < R; r++) { const i = idx(r), s = r === rows ? L : i * t.ds; for (let c = 0; c < C; c++) { col(i, c, o); const p = r * C + c; P[p * 3] = t.x[i] + t.nx[i] * o[0]; P[p * 3 + 1] = o[1]; P[p * 3 + 2] = t.z[i] + t.nz[i] * o[0]; const w = uv ? uv(i, c, s, o, P, p) : [0, 0]; Uv[p * 2] = w[0]; Uv[p * 2 + 1] = w[1]; for (const e of ex) { const v = e.fn(i, c, s, o); if (e.n === 1) e.a[p] = v; else for (let q = 0; q < e.n; q++) e.a[p * e.n + q] = v[q]; } } }
    const a = new T.Vector3(), b = new T.Vector3(), sg = flip ? -1 : 1;
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) { const r0 = r === 0 ? rows - 1 : r - 1, r1 = r === rows ? 1 : r + 1, c0 = Math.max(0, c - 1), c1 = Math.min(C - 1, c + 1), g = (rr, cc, v) => v.fromArray(P, (rr * C + cc) * 3); g(r1, c, a).sub(g(r0, c, b)); const ax = a.x, ay = a.y, az = a.z; g(r, c1, a).sub(g(r, c0, b)); const nx = (a.y * az - a.z * ay) * sg, ny = (a.z * ax - a.x * az) * sg, nz = (a.x * ay - a.y * ax) * sg, l = Math.hypot(nx, ny, nz) || 1; const p = (r * C + c) * 3; Nn[p] = nx / l; Nn[p + 1] = ny / l; Nn[p + 2] = nz / l; }
    const pa = new T.BufferAttribute(P, 3), na = new T.BufferAttribute(Nn, 3), ua = new T.BufferAttribute(Uv, 2), xa = ex.map((e) => [e.k, new T.BufferAttribute(e.a, e.n)]), out = [];
    for (let r0 = 0; r0 < rows; r0 += chunk) {
      const ix = []; const bb = new T.Box3(); for (let r = r0; r < Math.min(rows, r0 + chunk); r++) { if (range && !range(idx(r)) ) continue; for (let c = 0; c < C - 1; c++) { if (keep && !keep(idx(r), c)) continue; const q = r * C + c, w = q + C; flip ? ix.push(q, w, q + 1, q + 1, w, w + 1) : ix.push(q, q + 1, w, q + 1, w + 1, w); } for (const rr of [r, r + 1]) for (const c of [0, C - 1]) bb.expandByPoint(a.fromArray(P, (rr * C + c) * 3)); }
      if (!ix.length) continue; const g = new T.BufferGeometry(); g.setAttribute('position', pa); g.setAttribute('normal', na); g.setAttribute('uv', ua); for (const [k, v] of xa) g.setAttribute(k, v); g.setIndex(ix); bb.expandByScalar(4); g.boundingSphere = bb.getBoundingSphere(new T.Sphere()); g.boundingBox = bb; out.push(this.add(g, mat, opts));
    }
    return out;
  }
  road() {
    const { t } = this, C = 9, tile = 3.6, kv = Math.round(t.L / tile) / t.L, sIdx = t.startIndex * t.ds, fr = (c) => -1 + (2 * c) / (C - 1);
    this.sweep({ C, mat: this.M.road, chunk: 74, col: (i, c, o) => { o[0] = fr(c) * (t.hw[i] + 0.02); o[1] = t.surfaceHeight(i, 0, o[0]); }, uv: (i, c, s, o) => [o[0] / tile, s * kv],
      attrs: { aR: [4, (i, c, s, o) => [o[0], t.hw[i], t.line[i], s]], aT: [1, (i) => t.speed[i]] } });
    void sIdx;
  }
  verges() {
    const { t } = this;
    for (const sd of [-1, 1]) {
      const wall = sd > 0 ? t.wallR : t.wallL, grav = sd > 0 ? t.gravR : t.gravL, C = 11;
      const e = (i, c) => { const w = wall[i] - t.hw[i]; switch (c) { case 0: return -0.12; case 1: return 0.02; case 2: return 1.3; case 3: return 2.7; case 4: return Math.min(3.5, w * 0.7); case 5: return lerp(3.5, w, 0.33); case 6: return lerp(3.5, w, 0.66); case 7: return w - 0.1; case 8: return w + 1; case 9: return w + 4; default: return w + 8.5; } };
      this.sweep({ C, mat: this.M.ground, chunk: 60, flip: sd < 0, col: (i, c, o) => {
        const E = e(i, c), l = sd * (t.hw[i] + E); o[0] = l; const k = c < 3 ? 0 : t.kerbHeight(i, sd > 0, E); o[1] = t.surfaceHeight(i, 0, l) - k - (c === 0 ? 0.03 : 0);
        if (c >= 9) { const x = t.x[i] + t.nx[i] * l, z = t.z[i] + t.nz[i] * l; o[1] = c === 9 ? lerp(o[1], t.groundHeight(x, z), 0.5) : t.groundHeight(x, z) - 1.3; }
      }, uv: (i, c, s, o, P, p) => [P[p * 3] / 4.6, P[p * 3 + 2] / 4.6], attrs: { aG: [2, (i, c) => [grav[i] > 0.02 && c >= 4 && c <= 8 ? grav[i] * 1.25 : 0, c >= 8 ? 0.25 : c < 2 ? 0.35 : 0]] } });
    }
  }
  kerbs() {
    const { t } = this, xs = [-0.05, 0.12, 0.35, 0.75, KERB_W - 0.1, KERB_W + 0.12], C = xs.length;
    for (const sd of [-1, 1]) { const K = sd > 0 ? t.kerbR : t.kerbL; this.sweep({ C, mat: this.M.kerb, chunk: 90, flip: sd < 0, range: (i) => K[i] > 0.02 || K[t.wrap(i + 1)] > 0.02, col: (i, c, o) => { o[0] = sd * (t.hw[i] + xs[c]); o[1] = t.surfaceHeight(i, 0, o[0]) + (c === C - 1 ? -0.05 : 0.012 * K[i] - (1 - K[i]) * 0.03); }, attrs: { aK: [2, (i, c, s) => [s, xs[c]]] } }); }
  }
  terrain() {
    const { t } = this, tmp = {}, r = rng(4), cell = 8, x0 = -760, z0 = -560, W = 190, H = 140, TX = 10, TZ = 7; void r;
    const hs = new Float32Array((W + 1) * (H + 1)), sh = new Float32Array(hs.length);
    for (let j = 0; j <= H; j++) for (let i = 0; i <= W; i++) {
      const x = x0 + i * cell, z = z0 + j * cell; let h = t.groundHeight(x, z, tmp); if (tmp.i >= 0) { const w = (tmp.lat > 0 ? t.wallR : t.wallL)[tmp.i]; h -= 1.5 * (1 - smooth(w + 3.5, w + 8, tmp.d)); if (tmp.d < w + 2) h -= 1; } hs[j * (W + 1) + i] = h; sh[j * (W + 1) + i] = this.forest(x, z, tmp) * 0.75;
    }
    this.hs = { hs, W, H, x0, z0, cell };
    const nm = (i, j) => { const a = hs[j * (W + 1) + Math.max(0, i - 1)], b = hs[j * (W + 1) + Math.min(W, i + 1)], c = hs[Math.max(0, j - 1) * (W + 1) + i], d = hs[Math.min(H, j + 1) * (W + 1) + i], x = a - b, z = c - d, y = cell * 2, l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; };
    const cw = W / TX, ch = H / TZ;
    for (let b = 0; b < TZ; b++) for (let a = 0; a < TX; a++) {
      const P = [], Nn = [], Uv = [], G = [], ix = []; for (let j = 0; j <= ch; j++) for (let i = 0; i <= cw; i++) { const I = a * cw + i, J = b * ch + j, x = x0 + I * cell, z = z0 + J * cell; P.push(x, hs[J * (W + 1) + I], z); Nn.push(...nm(I, J)); Uv.push(x / 4.6, z / 4.6); G.push(0, sh[J * (W + 1) + I]); if (i < cw && j < ch) { const q = j * (cw + 1) + i, w = q + cw + 1; ix.push(q, w, q + 1, q + 1, w, w + 1); } }
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(Nn, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(Uv, 2)); g.setAttribute('aG', new T.Float32BufferAttribute(G, 2)); g.setIndex(ix); this.add(g, this.M.ground);
    }
    // distant wooded hills
    const S = 64, FC = 92, P = [], Co = [], ix = [], c = new T.Color(); for (let j = 0; j < S; j++) for (let i = 0; i <= FC; i++) {
      const q = Math.pow(j / (S - 1), 1.5), a = (i / FC) * Math.PI * 2, rx = lerp(752, 3400, q), rz = lerp(552, 3400, q), sq = 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))), k = lerp(sq, 1, Math.min(1, q * 3)), x = Math.cos(a) * rx * k, z = Math.sin(a) * rz * k; let y = t.natural(x, z); const d = Math.hypot(x, z); y += smooth(900, 2600, d) * (90 + 260 * Math.max(0, fbm(x * 0.0009 + 5, z * 0.0009, 5) + 0.18)); if (j === 0) y -= 3; P.push(x, y, z);
      const f = smooth(-0.15, 0.2, noise(x * 0.006, z * 0.006)) * 0.8 + 0.2 * noise(x * 0.05, z * 0.05); c.setRGB(lerp(0.15, 0.036, f), lerp(0.19, 0.062, f), lerp(0.065, 0.026, f)); Co.push(c.r, c.g, c.b); if (i < FC && j < S - 1) { const o = j * (FC + 1) + i, w = o + FC + 1; ix.push(o, o + 1, w, o + 1, w + 1, w); }
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('color', new T.Float32BufferAttribute(Co, 3)); g.setIndex(ix); g.computeVertexNormals(); this.add(g, new T.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: T.DoubleSide }), { receive: false });
  }
  meshHeight(x, z) { const { hs, W, H, x0, z0, cell } = this.hs, u = clamp((x - x0) / cell, 0, W - 0.001), v = clamp((z - z0) / cell, 0, H - 0.001), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, o = j * (W + 1) + i; return a + b < 1 ? hs[o] + (hs[o + 1] - hs[o]) * a + (hs[o + W + 1] - hs[o]) * b : hs[o + W + 2] + (hs[o + W + 1] - hs[o + W + 2]) * (1 - a) + (hs[o + 1] - hs[o + W + 2]) * (1 - b); }
  // woodland density 0..1; clear of the circuit, stands and paddock
  forest(x, z, tmp) {
    const d = tmp.i >= 0 ? tmp.d : 200; let w = 0; if (tmp.i >= 0) w = (tmp.lat > 0 ? this.t.wallR : this.t.wallL)[tmp.i];
    let f = smooth(-0.12, 0.16, fbm(x * 0.0085 + 31, z * 0.0085 - 12, 3) + 0.05 + 0.25 * smooth(60, 220, d)) * smooth(w + 7, w + 20, d);
    for (const [cx, cz, rx, rz] of ZONES) f *= smooth(1, 1.35, Math.max(Math.abs(x - cx) / rx, Math.abs(z - cz) / rz)); return f;
  }
  barriers() {
    const { t } = this, M = this.M, st = (i) => { let d = (i - t.startIndex) * t.ds; if (d > t.L / 2) d -= t.L; if (d < -t.L / 2) d += t.L; return d; }; const pit = (i) => st(i) > -300 && st(i) < 225;
    const prof = []; for (const c of [0.3, 0.62, 0.94]) prof.push([0.03, c - 0.13, 0.75], [-0.05, c - 0.07, 1], [0.02, c, 0.62], [-0.05, c + 0.07, 1.05], [0.03, c + 0.13, 0.85]); const PN = prof.length;
    const posts = [], fposts = [], V = new T.Vector3();
    for (const sd of [-1, 1]) {
      const wall = sd > 0 ? t.wallR : t.wallL, gv = sd > 0 ? t.gravR : t.gravL, off = (i) => wall[i] + 0.95 * smooth(0.4, 0.7, gv[i]);
      const base = (i, l) => t.surfaceHeight(i, 0, sd * l);
      this.sweep({ C: PN, step: 2, chunk: 45, mat: M.armco, flip: sd < 0, range: (i) => !pit(i), keep: (i, c) => true, col: (i, c, o) => { const l = off(i); o[0] = sd * (l + prof[c][0]); o[1] = base(i, l) + prof[c][1]; }, attrs: { color: [3, (i, c) => { const v = (c % 5 === 4 || c % 5 === 0 ? 0.62 : 1) * prof[c][2] * (0.72 + 0.1 * noise(i * 0.3, c)); return [v * 0.56, v * 0.58, v * 0.6]; }] }, opts: { cast: true } });
      // energy-absorbing blocks on the outside of corners
      this.sweep({ C: 6, step: 1, chunk: 90, mat: M.tec, flip: sd < 0, range: (i) => gv[i] > 0.55 && !pit(i), col: (i, c, o) => { const q = [[0, 0], [0, 0.48], [0.05, 0.55], [0, 0.62], [0, 1.12], [0.85, 1.12]][c]; o[0] = sd * (wall[i] + q[0]); o[1] = base(i, wall[i]) + q[1]; }, attrs: { color: [3, (i, c) => { const b = Math.floor(i / 3) % 6, k = (i % 3 === 0 ? 0.6 : 1) * (c === 2 ? 0.4 : c === 0 ? 0.55 : 1); const q = b === 0 ? [0.55, 0.03, 0.05] : b === 3 ? [0.72, 0.72, 0.7] : [0.16, 0.2, 0.27]; return q.map((v) => v * k); }] }, opts: { cast: true } });
      // pit straight: concrete wall, sponsor strip and catch fence
      this.sweep({ C: 4, step: 2, chunk: 60, mat: M.concrete, flip: sd < 0, range: pit, col: (i, c, o) => { const q = [[0, -0.1], [0.04, 1.1], [0.3, 1.1], [0.34, -0.3]][c]; o[0] = sd * (wall[i] + q[0]); o[1] = base(i, wall[i]) + q[1]; }, uv: (i, c, s) => [s / 4, [0, 0.3, 0.4, 0.7][c]], opts: { cast: true } });
      this.sweep({ C: 2, step: 2, chunk: 60, mat: M.fence, flip: sd < 0, range: (i) => (pit(i) && (sd > 0 || st(i) < -140 || st(i) > 150)) || (gv[i] > 0.6), col: (i, c, o) => { const l = off(i) + 0.2; o[0] = sd * (l + (c ? 0.1 : 0)); o[1] = base(i, wall[i]) + (c ? 4 : 1.05); }, uv: (i, c, s) => [s / 0.9, c * 3.3], opts: { receive: false } });
      for (let i = 0; i < t.N; i += 2) { const l = off(i) + 0.14; const f = (pit(i) && (sd > 0 || st(i) < -140 || st(i) > 150)) || gv[i] > 0.6; if (!pit(i)) posts.push([t.x[i] + t.nx[i] * sd * l, base(i, l) + 0.5, t.z[i] + t.nz[i] * sd * l, 1]); if (f && i % 4 === 0) { const q = l + 0.18; fposts.push([t.x[i] + t.nx[i] * sd * q, base(i, l) + 2, t.z[i] + t.nz[i] * sd * q, 1]); } }
    }
    const inst = (list, geo, mat, cast) => { const m = new T.InstancedMesh(geo, mat, list.length), X = new T.Matrix4(); list.forEach((p, i) => m.setMatrixAt(i, X.makeTranslation(p[0], p[1], p[2]))); m.castShadow = cast; m.frustumCulled = false; this.scene.add(m); return m; };
    inst(posts, new T.BoxGeometry(0.1, 1.3, 0.1), M.post, false); inst(fposts, new T.CylinderGeometry(0.045, 0.045, 4.2, 5), M.post, true); void V;
    // sponsor strips along the pit straight + boards behind corners, all sharing one atlas
    const q = []; const quad = (i0, i1, sd, l, y0, y1, b, flip) => { const g = new T.BufferGeometry(), pt = (i, y) => { i = t.wrap(i); const L = typeof l === 'function' ? l(i) : l; return [t.x[i] + t.nx[i] * sd * L, t.surfaceHeight(i, 0, sd * L) + y, t.z[i] + t.nz[i] * sd * L]; }; g.setAttribute('position', new T.Float32BufferAttribute([...pt(i0, y0), ...pt(i1, y0), ...pt(i1, y1), ...pt(i0, y1)], 3)); const v1 = 1 - b / 8, v0 = v1 - 1 / 8, u0 = sd > 0 ? 1 : 0; g.setAttribute('uv', new T.Float32BufferAttribute([u0, v0, 1 - u0, v0, 1 - u0, v1, u0, v1], 2)); g.setIndex(sd > 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]); if (flip) g.index.array.reverse(); g.computeVertexNormals(); q.push(g); };
    let b = 0; for (let k = -146; k < 108; k += 4) for (const sd of [-1, 1]) quad(t.startIndex + k, t.startIndex + k + 4, sd, (i) => (sd > 0 ? t.wallR : t.wallL)[i] - 0.03, 0.12, 0.98, (b = (b + (sd > 0 ? 1 : 3)) % 8));
    for (let i = 0; i < t.N; i += 9) { if (pit(i) || pit(i + 6)) continue; for (const sd of [-1, 1]) { const g = (sd > 0 ? t.gravR : t.gravL); if (g[i] > 0.75 && g[t.wrap(i + 5)] > 0.75) quad(i, i + 5, sd, (j) => (sd > 0 ? t.wallR : t.wallL)[j] + 2.2, 1.0, 2.25, (b = (b + 3) % 8)); } }
    this.add(mergeGeometries(q), M.spon, { cast: false });
  }
  frame(i, lat, y = 0, turn = 0) { const { t } = this; i = t.wrap(i); const x = t.x[i] + t.nx[i] * lat, z = t.z[i] + t.nz[i] * lat; return new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.atan2(t.tx[i], t.tz[i]) + turn), new T.Vector3(1, 1, 1)); }
  // local space for stands: x along the track, z away from it, origin at front row
  stand(i, lat, W, rows, roof = true) {
    const { t } = this, sd = Math.sign(lat), m = this.frame(i, lat, t.surfaceHeight(t.wrap(i), 0, lat * 0.6), sd > 0 ? Math.PI / 2 : -Math.PI / 2), parts = { concrete: [], crowd: [], steel: [], dark: [], white: [] }, D = 0.85, RH = 0.52, y0 = 1.6;
    // after the turn, local +z faces the track, so rows step toward -z
    const box = (k, w, h, d, x, y, z, rx = 0) => { const g = new T.BoxGeometry(w, h, d); if (rx) g.rotateX(rx); g.translate(x, y, z); const uv = g.attributes.uv; for (let q = 0; q < uv.count; q++) uv.setXY(q, uv.getX(q) * Math.max(1, w / 6), uv.getY(q)); parts[k].push(g); };
    for (let r = 0; r < rows; r++) { const h = y0 + r * RH; box('concrete', W, h + 5, D, 0, h - (h + 5) / 2, -r * D - D / 2); const g = new T.PlaneGeometry(W, 1.02); g.translate(0, h + 0.5, -r * D - D * 0.55); const u = g.attributes.uv, o = r * 0.37; for (let q = 0; q < 4; q++) { u.setX(q, u.getX(q) * (W / 17) + o); } parts.crowd.push(g); }
    const top = y0 + rows * RH, dp = rows * D; box('white', W, 0.9, 0.12, 0, y0 - 0.1, 0.1); if (roof) { box('white', W + 3, 0.28, dp + 3.5, 0, top + 4.4, -dp / 2 + 0.6, 0.09); box('dark', W + 2.6, 0.12, dp + 3, 0, top + 4.17, -dp / 2 + 0.6, 0.09); box('steel', W, top + 6.5, 0.3, 0, (top - 1.5) / 2, -dp - 0.3); for (let x = -W / 2 + 1; x <= W / 2; x += (W - 2) / Math.round(W / 11)) { box('steel', 0.28, 5.4, 0.28, x, top + 1.7, -dp * 0.72); box('steel', 0.22, 0.4, dp + 2, x, top + 3.95, -dp / 2 + 0.5, 0.09); } }
    for (const k in parts) if (parts[k].length) { const g = mergeGeometries(parts[k]); g.applyMatrix4(m); this.add(g, this.M[k], { cast: k !== 'crowd' }); }
  }
  buildings() {
    const { t } = this, S = t.startIndex, M = this.M; for (const k of [-88, -34, 26, 74]) this.stand(S + k, t.wallR[t.wrap(S + k)] + 7.5, 88, 13); // main straight
    const at = (s) => t.wrap(Math.round(s / t.ds)); this.stand(at(716), t.wallR[at(716)] + 9, 56, 11); this.stand(at(1212), t.wallR[at(1212)] + 9, 44, 10); this.stand(at(1130), t.wallR[at(1130)] + 8, 40, 8, false); this.stand(at(2748), t.wallR[at(2748)] + 9, 52, 11);
    // pit building on the infield side (local +z faces the track)
    const lat = -(t.wallL[S] + 13), m = this.frame(S + 2, lat, t.y[S], -Math.PI / 2), W = 232, P = { facade: [], glass: [], white: [], dark: [], steel: [] };
    const box = (k, w, h, d, x, y, z) => { const g = new T.BoxGeometry(w, h, d); g.translate(x, y, z); P[k].push(g); return g; };
    const f = new T.PlaneGeometry(W, 5); f.translate(0, 2.5, 0.02); const u = f.attributes.uv; for (let q = 0; q < 4; q++) u.setX(q, u.getX(q) * 6); P.facade.push(f); box('dark', W, 5, 14, 0, 2.5, -7); box('white', W + 2, 0.5, 17, 0, 5.2, -6.6); box('glass', W - 3, 3.3, 11, 0, 7.1, -7.5); box('white', W + 1, 0.4, 15.5, 0, 8.95, -7); for (let x = -W / 2 + 3; x < W / 2; x += 9.4) box('white', 0.28, 3.4, 0.3, x, 7.1, -1.95); for (let x = -W / 2 + 0.5; x < W / 2; x += 3) box('steel', 0.05, 1, 0.05, x, 5.95, 1.7); box('steel', W + 1, 0.07, 0.07, 0, 6.45, 1.7); box('steel', W + 1, 0.04, 0.04, 0, 6, 1.7);
    box('white', 14, 9, 13, W / 2 - 16, 13.4, -7.5); box('glass', 14.4, 3, 13.4, W / 2 - 16, 15, -7.5); box('dark', 14.8, 0.5, 13.8, W / 2 - 16, 18, -7.5);
    for (const k in P) { const g = mergeGeometries(P[k]); g.applyMatrix4(m); this.add(g, M[k], { cast: k !== 'facade' }); }
    // pit lane apron
    const ap = new T.PlaneGeometry(W + 60, 12.6); ap.rotateX(-Math.PI / 2); ap.translate(0, 0.05, 6.4); const au = ap.attributes.uv; for (let q = 0; q < 4; q++) au.setXY(q, au.getX(q) * 80, au.getY(q) * 3.5); ap.applyMatrix4(m); this.add(ap, new T.MeshStandardMaterial({ map: this.A.asphalt, roughness: 0.9, color: 0xdddddd }));
    this.gantry(S, true); this.gantry(at(930), false); this.gantry(at(2140), false);
  }
  gantry(i, start) {
    const { t } = this, M = this.M; i = t.wrap(i); const wl = t.wallL[i] + 1.2, wr = t.wallR[i] + 1.2, W = wl + wr, cx = (wr - wl) / 2, y = t.y[i], m = this.frame(i, cx, y, Math.PI), P = { steel: [], dark: [], spon: [] }; // local -z = direction of travel, +x = right of travel
    const box = (k, w, h, d, x, Y, z) => { const g = new T.BoxGeometry(w, h, d); g.translate(x, Y, z); P[k].push(g); return g; }; const H = start ? 7.2 : 6.2;
    for (const s of [-1, 1]) { for (const dz of [-0.6, 0.6]) for (const dx of [-0.35, 0.35]) box('steel', 0.14, H + 1.5, 0.14, (s * W) / 2 + dx, H / 2 - 0.6, dz); for (let h = 0.5; h < H; h += 1) { box('steel', 0.7, 0.07, 0.07, (s * W) / 2, h, 0.6); box('steel', 0.07, 0.07, 1.2, (s * W) / 2 + 0.35, h + 0.5, 0); box('steel', 0.07, 0.07, 1.2, (s * W) / 2 - 0.35, h, 0); } }
    for (const dz of [-0.6, 0.6]) for (const dy of [0, 1.7]) box('steel', W + 0.8, 0.15, 0.15, 0, H + dy, dz); box('dark', W + 0.4, 1.62, 1.05, 0, H + 0.85, 0);
    const brand = start ? 0 : i % 7 + 1; for (const s of [1, -1]) { const w = 12.8, g = new T.PlaneGeometry(w, 1.6); if (s < 0) g.rotateY(Math.PI); g.translate(0, H + 0.85, s * 0.56); const u = g.attributes.uv; for (let q = 0; q < 4; q++) u.setY(q, 1 - (brand + 1) / 8 + u.getY(q) / 8); P.spon.push(g); }
    for (const k in P) { const g = mergeGeometries(P[k]); g.applyMatrix4(m); this.add(g, M[k], { cast: k !== 'spon' }); }
    if (start) { this.lamps = []; const bar = new T.BoxGeometry(5.2, 1.15, 0.3); bar.translate(0, H - 0.75, 0.55); bar.applyMatrix4(m); this.add(bar, M.dark); for (let q = 0; q < 5; q++) { const mat = new T.MeshBasicMaterial({ color: 0x1a0406 }); this.lamps.push(mat); for (const dy of [0.22, -0.26]) { const g = new T.CircleGeometry(0.19, 20); g.translate((q - 2) * 0.95, H - 0.75 + dy, 0.72); g.applyMatrix4(m); this.add(g, mat, { receive: false }); } } }
  }
  setLamps(n) { this.lamps.forEach((m, i) => m.color.set(i < n ? 0xff1a1a : 0x1a0406)); }
  billboardMaterial(kind) {
    const A = this.A, tree = kind === 'tree', m = new T.MeshStandardMaterial({ map: A.fol, alphaTest: tree ? 0.42 : 0.4, side: T.DoubleSide, roughness: 1, metalness: 0, envMapIntensity: tree ? 0.85 : 1 }); m.alphaToCoverage = true;
    const vs = (s, depth) => { s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute vec3 iP;attribute vec3 iS;attribute vec4 iR;varying vec3 bR,bT;varying float vShade;${depth ? 'varying vec2 vUvD;' : ''}`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>\nvec2 fu=vec2(iS.x<0.?1.-uv.x:uv.x,uv.y)*iR.zw+iR.xy;\n${depth ? 'vUvD=fu;' : 'vMapUv=fu;'}`)
      .replace('#include <begin_vertex>', tree ? `
        vec3 eye=-(transpose(mat3(viewMatrix))*viewMatrix[3].xyz);vec3 toC=projectionMatrix[2][3]==0.?vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]):eye-iP;toC.y=0.;toC=normalize(toC);vec3 rt=vec3(toC.z,0.,-toC.x);bR=iS.x<0.?-rt:rt;bT=toC;vShade=iS.z;
        vec3 transformed=iP+rt*position.x*abs(iS.x)+vec3(0.,position.y*iS.y,0.);` : `
        vec3 eye=-(transpose(mat3(viewMatrix))*viewMatrix[3].xyz);float dd=distance(eye,iP);float k=iS.y*smoothstep(95.,55.,dd);float ca=cos(iS.z*6.283),sa=sin(iS.z*6.283);bR=vec3(1.);bT=vec3(0.);vShade=iS.z;
        vec3 transformed=iP+vec3(ca*position.x-sa*position.z,0.,sa*position.x+ca*position.z)*abs(iS.x)*step(.01,k)+vec3(0.,position.y*k,0.);`); };
    m.onBeforeCompile = (s) => {
      s.uniforms.uN = { value: A.folN }; s.uniforms.uSun = U.sun; vs(s, false); s.vertexShader = s.vertexShader.replace('#include <beginnormal_vertex>', 'vec3 objectNormal=vec3(0.,1.,0.);');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 bR,bT;varying float vShade;uniform sampler2D uN;uniform vec3 uSun;')
        .replace('#include <map_fragment>', `vec4 tx=texture2D(map,vMapUv);vec2 dx=dFdx(vMapUv)*2048.,dy=dFdy(vMapUv)*2048.;float mip=max(0.,.5*log2(max(dot(dx,dx),dot(dy,dy))));tx.a*=1.+mip*.3;diffuseColor*=tx;diffuseColor.rgb*=${tree ? 'mix(vec3(.82,.86,.8),vec3(1.16,1.08,.92),vShade)' : 'mix(vec3(.95,1.05,.7),vec3(1.4,1.25,.85),fract(vShade*7.3))'};`)
        .replace('#include <normal_fragment_maps>', tree ? `vec3 bn=texture2D(uN,vMapUv).xyz*2.-1.;vec3 wn=normalize(bR*bn.x+vec3(0.,1.,0.)*(bn.y+.18)+bT*bn.z);normal=normalize((viewMatrix*vec4(wn,0.)).xyz);` : `normal=normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz);vec3 wn=vec3(0.,1.,0.);`)
        .replace('#include <emissivemap_fragment>', tree ? `totalEmissiveRadiance+=diffuseColor.rgb*vec3(.95,1.,.55)*(max(0.,dot(-wn,uSun))*.42+.06);` : '');
    };
    m.customProgramCacheKey = () => 'bb' + kind; const d = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, side: T.DoubleSide });
    d.onBeforeCompile = (s) => { s.uniforms.uM = { value: A.fol }; vs(s, true); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vUvD;uniform sampler2D uM;').replace('#include <map_fragment>', 'if(texture2D(uM,vUvD).a<.4)discard;'); }; d.customProgramCacheKey = () => 'bbd' + kind; return [m, d];
  }
  instanced(base, list, mats, cast) {
    const g = new T.InstancedBufferGeometry(); g.index = base.index; for (const k of ['position', 'normal', 'uv']) g.setAttribute(k, base.attributes[k]); const p = new Float32Array(list.length * 3), s = new Float32Array(list.length * 3), r = new Float32Array(list.length * 4);
    list.forEach((o, i) => { p.set(o.p, i * 3); s.set(o.s, i * 3); r.set(o.r, i * 4); }); g.setAttribute('iP', new T.InstancedBufferAttribute(p, 3)); g.setAttribute('iS', new T.InstancedBufferAttribute(s, 3)); g.setAttribute('iR', new T.InstancedBufferAttribute(r, 4)); g.instanceCount = list.length;
    const m = new T.Mesh(g, mats[0]); m.customDepthMaterial = mats[1]; m.castShadow = cast; m.receiveShadow = !cast; m.frustumCulled = false; m.matrixAutoUpdate = false; this.scene.add(m); return m;
  }
  trees() {
    const { t } = this, r = rng(77), tmp = {}, list = []; // atlas cells: [u, v, du, dv, width/height (m, at scale 1)]
    const K = { firA: [0, 0.5, 0.25, 0.5, 9.57, 19.13], firB: [0.25, 0.5, 0.25, 0.5, 7.09, 14.18], oak: [0.5, 0.5, 0.5, 0.5, 4.6, 4.6], isl: [0, 0, 0.5, 0.5, 5.08, 5.08], sap: [0.5, 0, 0.25, 0.5, 5.18, 10.36], shrub: [0.75, 0.25, 0.25, 0.25, 2.73, 2.73] }, pad = 0.0015;
    const put = (k, x, z, s) => { const c = K[k]; list.push({ p: [x, this.meshHeight(x, z) - 0.12 * s, z], s: [c[4] * s * (r() < 0.5 ? -1 : 1), c[5] * s * (0.92 + r() * 0.16), r()], r: [c[0] + pad, c[1] + pad, c[2] - 2 * pad, c[3] - 2 * pad] }); };
    const dens = this.quality === 'low' ? 0.55 : 1, step = 9.5;
    for (let x = -755; x < 755; x += step) for (let z = -555; z < 555; z += step) {
      const X = x + (r() - 0.5) * step * 0.95, Z = z + (r() - 0.5) * step * 0.95; t.nearest(X, Z, tmp); const d = tmp.i >= 0 ? tmp.d : 200, f = this.forest(X, Z, tmp); const thin = lerp(1, 0.16, smooth(70, 200, d)) * dens; if (r() > f * thin * 0.95) continue;
      const con = smooth(-0.1, 0.25, noise(X * 0.007 + 9, Z * 0.007) + (t.fieldAt(X, Z) - 9) * 0.03), a = r();
      if (a < con) { const b = r(); put(b < 0.42 ? 'firA' : b < 0.7 ? 'firB' : 'sap', X, Z, b < 0.7 ? 0.8 + r() * 0.45 : 0.8 + r() * 0.6); } else put(r() < 0.55 ? 'isl' : 'oak', X, Z, 1.75 + r() * 1.1);
      if (d < 75 && r() < 0.5) put('sap', X + (r() - 0.5) * 7, Z + (r() - 0.5) * 7, 0.25 + r() * 0.35);
    }
    const g = new T.PlaneGeometry(1, 1); g.translate(0, 0.5, 0); this.treeMesh = this.instanced(g, list, this.billboardMaterial('tree'), true); this.treeCount = list.length;
  }
  grassTufts() {
    if (this.quality === 'low') return; const { t } = this, r = rng(9), base = new T.PlaneGeometry(1, 1); base.translate(0, 0.5, 0); const b2 = base.clone(); b2.rotateY(Math.PI / 2); const g = mergeGeometries([base, b2]), mats = this.billboardMaterial('grass'), span = 24, H = this;
    this.tufts = []; for (let i0 = 0; i0 < t.N; i0 += span) { const list = []; for (let i = i0; i < Math.min(t.N, i0 + span); i++) for (const sd of [-1, 1]) { const w = (sd > 0 ? t.wallR : t.wallL)[i], gv = (sd > 0 ? t.gravR : t.gravL)[i]; for (let q = 0; q < 7; q++) { const far = q > 2; let l = far ? w + 0.35 + r() * r() * 7 : t.hw[i] + 1.6 + r() * (w - t.hw[i] - 1.8); if (!far && gv > 0.4 && l > t.hw[i] + 3) continue; const f = r() - 0.5, x = t.x[i] + t.nx[i] * l * sd + t.tx[i] * f * 2, z = t.z[i] + t.nz[i] * l * sd + t.tz[i] * f * 2; if (far) { let zn = false; for (const [cx, cz, rx, rz] of ZONES) if (Math.abs(x - cx) < rx && Math.abs(z - cz) < rz) zn = true; if (zn && l > w + 1) continue; } const y = l < w + 1 ? t.surfaceHeight(i, f, l * sd) : Math.max(H.meshHeight(x, z), t.surfaceHeight(i, 0, sd * (w + 1)) - (l - w) * 0.16) - 0.03, s = far ? 0.8 + r() * 0.9 : 0.35 + r() * 0.35; list.push({ p: [x, y, z], s: [s * 1.5 * (r() < 0.5 ? -1 : 1), s * (far ? 0.75 : 0.42), r()], r: [0.752, 0.002, 0.246, 0.122] }); } }
      const m = this.instanced(g, list, mats, false); m.receiveShadow = true; const c = t.wrap(i0 + span / 2); this.tufts.push([m, t.x[c], t.z[c]]); }
  }
  furniture() {
    const { t } = this, bt = boardTex(), q = [], at = (s) => t.wrap(Math.round(s / t.ds)); const legs = [];
    for (const [s, sd] of [[640, 1], [1150, 1], [1650, 1], [2690, 1], [2235, 1]]) [150, 100, 50].forEach((d, k) => { const i = at(s - d + 8), l = (sd > 0 ? t.wallR : t.wallL)[i] + 0.7, y = t.surfaceHeight(i, 0, sd * l), m = this.frame(i, sd * l, y, Math.PI - 0.25 * sd), g = new T.PlaneGeometry(1.25, 1.25); g.translate(0, 2.15, 0.04); const u = g.attributes.uv; for (let n = 0; n < 4; n++) u.setX(n, (k + u.getX(n)) / 3); g.applyMatrix4(m); q.push(g); const b = new T.BoxGeometry(1.3, 1.3, 0.05); b.translate(0, 2.15, 0); const p = new T.BoxGeometry(0.08, 1.8, 0.08); p.translate(0, 0.8, 0); for (const n of [b, p]) { n.applyMatrix4(m); legs.push(n); } });
    this.add(mergeGeometries(q), new T.MeshStandardMaterial({ map: bt, roughness: 0.6 })); this.add(mergeGeometries(legs), this.M.dark, { cast: true });
    // painted chequer + grid boxes, laid just above the asphalt
    const S = t.startIndex, dec = (i, lat, w, l, mat) => { const g = new T.PlaneGeometry(w, l, Math.max(1, Math.round(w / 1.5)), Math.max(1, Math.round(l / 2))); g.rotateX(-Math.PI / 2); g.applyMatrix4(this.frame(i, lat, 0)); const p = g.attributes.position, o = {}; for (let n = 0; n < p.count; n++) { t.locate(p.getX(n), p.getZ(n), i, o); p.setY(n, t.surfaceHeight(o.i, o.f, o.lat) + 0.012); } return g; };
    const po = { transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, depthWrite: false };
    this.add(dec(S, 0, t.hw[S] * 2 - 0.5, 1.6), new T.MeshStandardMaterial({ ...po, map: canvasTex(512, 64, (g) => { for (let a = 0; a < 32; a++) for (let b = 0; b < 4; b++) { g.fillStyle = (a + b) & 1 ? '#e8e8e6' : '#121212'; g.fillRect(a * 16, b * 16, 16, 16); } }) }));
    const gm = new T.MeshStandardMaterial({ ...po, color: 0xdededb }), gs = []; for (let k = 0; k < 10; k++) { const i = t.wrap(S - Math.round((6 + k * 8 - 2.6) / t.ds)), l = k & 1 ? 2.7 : -2.7; gs.push(dec(i, l, 2.5, 0.14)); for (const e of [-1.2, 1.2]) gs.push(dec(t.wrap(i), l + e, 0.12, 1.1)); } this.add(mergeGeometries(gs), gm);
    void FONT;
  }
  update(cam) { if (this.tufts) for (const [m, x, z] of this.tufts) m.visible = !this.lowTufts && (cam.x - x) ** 2 + (cam.z - z) ** 2 < 118 * 118; }
}
// keep-clear rectangles: [cx, cz, halfW, halfD]
export const ZONES = [[40, 290, 290, 32], [40, 228, 190, 34]];

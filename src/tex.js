import * as T from 'three';
import { rng } from './util.js';

export const canvasTex = (w, h, draw, { srgb = true, repeat = false, aniso = 4 } = {}) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); draw(g, w, h);
  const t = new T.CanvasTexture(c); if (srgb) t.colorSpace = T.SRGBColorSpace; if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = aniso; return t;
};
export const FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

// Fictional sponsors, one per 1024x128 row
export const BRANDS = [
  ['MICKY GT', '#e11d48', '#ffffff'], ['OCTANE 98', '#0b1f3a', '#ffd23f'], ['SLIPSTREAM', '#f4f4f2', '#0f172a'], ['TORQUE TOOLS', '#f59e0b', '#111111'],
  ['HAIRPIN HOTEL', '#0f766e', '#ecfeff'], ['COLD LAP COLA', '#b91c1c', '#fff7ed'], ['PADDOCK RADIO', '#1d4ed8', '#ffffff'], ['LATE BRAKER', '#111111', '#f43f5e'],
];
export const sponsorTex = () => canvasTex(1024, 1024, (g) => {
  BRANDS.forEach(([n, bg, fg], i) => {
    const y = i * 128; g.fillStyle = bg; g.fillRect(0, y, 1024, 128); g.fillStyle = fg; g.font = `italic 800 104px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(n, 512, y + 68); g.globalAlpha = 0.9; for (const s of [-1, 1]) for (let q = 0; q < 3; q++) { g.beginPath(); const x = 512 + s * (400 + q * 34); g.moveTo(x - 10, y + 100); g.lineTo(x + 6, y + 100); g.lineTo(x + 30, y + 28); g.lineTo(x + 14, y + 28); g.fill(); } g.globalAlpha = 1;
    g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(0, y + 122, 1024, 6);
  });
}, { aniso: 8 });

export const crowdTex = () => canvasTex(2048, 128, (g, W, H) => {
  const r = rng(11), skin = ['#e9b48c', '#c98d62', '#8f5a3a', '#f0c7a4', '#5e3a26'], cl = ['#e11d48', '#f8fafc', '#1e40af', '#111827', '#f59e0b', '#9ca3af', '#0f766e', '#7f1d1d', '#e5e7eb', '#334155', '#fde047'], hair = ['#1c1410', '#3b2417', '#7a5230', '#c9a26a', '#4b5563'];
  g.clearRect(0, 0, W, H);
  for (let x = 10; x < W - 16; x += 25 + r() * 7) {
    if (r() < 0.1) continue; const h = 50 + r() * 26, y = H - h, c = cl[(r() * cl.length) | 0], w = 11 + r() * 3;
    g.fillStyle = c; g.beginPath(); g.roundRect(x - w, y + 4, w * 2, h, 8); g.fill(); g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(x + w * 0.35, y + 8, w * 0.65, h);
    if (r() < 0.22) { g.strokeStyle = skin[(r() * 5) | 0]; g.lineWidth = 5; g.beginPath(); g.moveTo(x - w + 2, y + 14); g.lineTo(x - w - 3, y - 14); g.moveTo(x + w - 2, y + 14); g.lineTo(x + w + 3, y - 16); g.stroke(); }
    const s = skin[(r() * 5) | 0]; g.fillStyle = s; g.beginPath(); g.ellipse(x, y - 5, 6.6, 8.4, 0, 0, 7); g.fill(); g.fillStyle = r() < 0.3 ? cl[(r() * cl.length) | 0] : hair[(r() * 5) | 0]; g.beginPath(); g.ellipse(x, y - 9, 7.2, 6, 0, Math.PI, 0); g.fill();
  }
  const gr = g.createLinearGradient(0, 40, 0, H); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,.65)'); g.globalCompositeOperation = 'source-atop'; g.fillStyle = gr; g.fillRect(0, 0, W, H);
}, { repeat: true });

export const fenceTex = () => canvasTex(128, 128, (g) => {
  g.clearRect(0, 0, 128, 128); g.strokeStyle = '#a9b0b6'; g.lineWidth = 3.2; for (let i = -128; i <= 256; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 128, 128); g.moveTo(i + 128, 0); g.lineTo(i, 128); g.stroke(); }
}, { repeat: true });

export const facadeTex = () => canvasTex(1024, 256, (g) => {
  const r = rng(5); g.fillStyle = '#d9dcdf'; g.fillRect(0, 0, 1024, 256);
  for (let i = 0; i < 8; i++) {
    const x = i * 128; const gr = g.createLinearGradient(0, 60, 0, 256); gr.addColorStop(0, '#0a0c0f'); gr.addColorStop(1, '#23272c'); g.fillStyle = gr; g.fillRect(x + 9, 52, 110, 204);
    g.fillStyle = BRANDS[i][1]; g.fillRect(x + 9, 12, 110, 32); g.fillStyle = BRANDS[i][2]; g.font = `italic 700 22px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(BRANDS[i][0], x + 64, 29);
    g.fillStyle = 'rgba(255,250,235,.8)'; g.fillRect(x + 22, 64, 84, 3); g.fillStyle = '#7f1d1d'; if (r() < 0.6) g.fillRect(x + 18, 176, 26, 80); g.fillStyle = '#475569'; g.fillRect(x + 78 + r() * 10, 196, 24, 60); g.fillStyle = '#9aa2aa'; g.fillRect(x, 0, 6, 256);
  }
}, { repeat: true });

export const softTex = () => canvasTex(128, 128, (g) => {
  const r = rng(3); for (let i = 0; i < 46; i++) { const a = r() * 6.28, d = r() * 34, x = 64 + Math.cos(a) * d, y = 64 + Math.sin(a) * d, s = 12 + r() * 20; const gr = g.createRadialGradient(x, y, 0, x, y, s); gr.addColorStop(0, 'rgba(255,255,255,.16)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); }
});
export const contactTex = () => canvasTex(128, 256, (g, w, h) => {
  g.filter = 'blur(12px)'; g.fillStyle = 'rgba(0,0,0,.95)'; g.beginPath(); g.roundRect(26, 32, w - 52, h - 64, 18); g.fill();
  g.filter = 'none'; const d = g.getImageData(0, 0, w, h); // some browsers ignore ctx.filter: fall back to an analytic falloff
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const dx = Math.max(0, Math.abs(x - w / 2) - 22) / 40, dy = Math.max(0, Math.abs(y - h / 2) - 84) / 42, a = Math.max(0, 1 - Math.hypot(dx, dy)); d.data[(y * w + x) * 4 + 3] = 240 * a * a * (3 - 2 * a); }
  g.putImageData(d, 0, 0);
});
export const boardTex = () => canvasTex(384, 128, (g) => { ['150', '100', '50'].forEach((s, i) => { g.fillStyle = '#fff'; g.fillRect(i * 128, 0, 128, 128); g.strokeStyle = '#111'; g.lineWidth = 8; g.strokeRect(i * 128 + 4, 4, 120, 120); g.fillStyle = '#111'; g.font = `700 78px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s, i * 128 + 64, 70); }); });
export const numberTex = (n, bg = '#ffffff', fg = '#111111') => canvasTex(256, 256, (g) => { g.clearRect(0, 0, 256, 256); g.fillStyle = bg; g.beginPath(); g.roundRect(14, 34, 228, 188, 26); g.fill(); g.fillStyle = fg; g.font = `italic 800 190px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(n), 120, 138); }, { aniso: 8 });
// rear fascia: light bar, vents, wordmark. Returns [colour, emissive]
export const rearTex = () => {
  const lights = (g, a, b) => { g.lineCap = 'round'; for (const s of [-1, 1]) { g.strokeStyle = a; g.lineWidth = 15; g.beginPath(); g.moveTo(512 + s * 452, 62); g.lineTo(512 + s * 250, 78); g.lineTo(512 + s * 216, 112); g.stroke(); g.lineWidth = 9; g.beginPath(); g.moveTo(512 + s * 440, 92); g.lineTo(512 + s * 262, 104); g.stroke(); } g.strokeStyle = b; g.lineWidth = 6; g.beginPath(); g.moveTo(262, 78); g.lineTo(762, 78); g.stroke(); };
  const col = canvasTex(1024, 256, (g) => { g.clearRect(0, 0, 1024, 256); g.fillStyle = '#08090b'; g.beginPath(); g.moveTo(28, 38); g.lineTo(240, 52); g.lineTo(784, 52); g.lineTo(996, 38); g.lineTo(978, 122); g.lineTo(800, 134); g.lineTo(770, 214); g.lineTo(254, 214); g.lineTo(224, 134); g.lineTo(46, 122); g.closePath(); g.fill(); g.strokeStyle = '#1d2126'; g.lineWidth = 3; for (let y = 146; y < 210; y += 11) { g.beginPath(); g.moveTo(262, y); g.lineTo(762, y); g.stroke(); } g.fillStyle = '#08090b'; g.fillRect(374, 134, 276, 62); lights(g, '#5a0508', '#5a0508'); g.fillStyle = '#f3f4f0'; g.font = `italic 800 56px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('MICKY', 510, 166); }, { aniso: 8 });
  const em = canvasTex(1024, 256, (g) => { g.fillStyle = '#000'; g.fillRect(0, 0, 1024, 256); lights(g, '#ff1a14', '#c00a08'); }); return [col, em];
};

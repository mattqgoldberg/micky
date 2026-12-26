// Bundles the game and stamps file hashes into index.html, so phones never run a stale cached copy
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'esm', target: 'es2020', outfile: 'docs/game.js', logLevel: 'info' });
let html = readFileSync('docs/index.html', 'utf8');
for (const f of ['game.js', 'style.css']) html = html.replace(new RegExp(`"${f.replace('.', '\\.')}(\\?v=\\w+)?"`), `"${f}?v=${createHash('sha1').update(readFileSync('docs/' + f)).digest('hex').slice(0, 8)}"`);
writeFileSync('docs/index.html', html);

// Saca de cada sprite frontal el tono que más se ve, para el fondo de su cromo (shell/progress/species-hues.js).
//   node scripts/gen-species-hues.mjs [--check]
// Un tono (0-359) por especie, en el orden de su número; -1 si el sprite es casi gris.
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { SPRITE_SETS } from '../runner/front-sprites.js';

const SET = SPRITE_SETS['expansion-8fb02c6'];
const ROOT = new URL('../', import.meta.url);
const OUT = new URL('shell/progress/species-hues.js', ROOT);

/** Cuántos píxeles opacos hay de cada color en un PNG con paleta y sin entrelazar. */
function colors(buf) {
  let palette; let alpha = Buffer.alloc(0); let width; let height; let depth; const idat = [];
  for (let i = 8; i < buf.length;) {
    const size = buf.readUInt32BE(i); const type = buf.toString('latin1', i + 4, i + 8); const data = buf.subarray(i + 8, i + 8 + size);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8];
      if (data[9] !== 3 || data[12] !== 0) throw new Error('no es un PNG con paleta y sin entrelazar');
    } else if (type === 'PLTE') palette = data; else if (type === 'tRNS') alpha = data; else if (type === 'IDAT') idat.push(data);
    i += size + 12;
  }
  const raw = inflateSync(Buffer.concat(idat)); const stride = Math.ceil((width * depth) / 8);
  const count = new Map(); let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]; const row = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x += 1) { // con paleta, el píxel anterior es el byte anterior
      const a = x ? row[x - 1] : 0; const b = prev[x]; const c = x ? prev[x - 1] : 0; const p = a + b - c;
      const near = [a, b, c].reduce((best, v) => (Math.abs(p - v) < Math.abs(p - best) ? v : best), a);
      row[x] = (row[x] + [0, a, b, (a + b) >> 1, near][filter]) & 255;
    }
    for (let x = 0; x < width; x += 1) {
      const index = (row[(x * depth) >> 3] >> (8 - depth - ((x * depth) % 8))) & ((1 << depth) - 1);
      if ((alpha[index] ?? 255) >= 128) count.set(index, (count.get(index) ?? 0) + 1);
    }
    prev = row;
  }
  return [...count].map(([i, n]) => ({ n, rgb: [...palette.subarray(i * 3, i * 3 + 3)] }));
}

function hueOf(list) {
  const bins = new Array(24).fill(0); // de 15 en 15 grados
  let total = 0;
  for (const { n, rgb } of list) {
    const [r, g, b] = rgb.map((v) => v / 255); const max = Math.max(r, g, b); const d = max - Math.min(r, g, b);
    if (max < 0.25) continue; // el contorno
    total += n;
    const sat = max ? d / max : 0;
    if (sat < 0.18) continue;
    const h = 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
    bins[Math.floor(h / 15) % 24] += n * sat;
  }
  const best = bins.indexOf(Math.max(...bins));
  return bins[best] < total * 0.06 ? -1 : best * 15 + 7;
}

const hues = Array.from({ length: SET.max }, (_, i) => {
  const path = `runner/sprites/front/${SET.dir}/${i + 1}.png`;
  try { return hueOf(colors(readFileSync(fileURLToPath(new URL(path, ROOT))))); } catch (err) {
    if (err.code === 'ENOENT') return -1; // Unown: sus sprites van por letra
    throw err;
  }
});
const lines = Array.from({ length: Math.ceil(hues.length / 25) }, (_, i) => `  ${hues.slice(i * 25, i * 25 + 25).join(', ')},`);
const text = `// Generado por scripts/gen-species-hues.mjs: no lo cambies a mano.\n// Tono (0-359) del sprite de cada especie, desde la 1; -1, casi gris.\nexport const HUES = [\n${lines.join('\n')}\n];\n`;
if (process.argv.includes('--check')) {
  if (readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') !== text) { console.error('species-hues.js no es el que sale de los sprites: node scripts/gen-species-hues.mjs'); process.exit(1); }
  console.log(`species-hues: ${hues.length} especies, al día.`);
} else { writeFileSync(OUT, text); console.log(`species-hues.js: ${hues.length} especies, ${hues.filter((h) => h < 0).length} grises.`); }

// Abre la web en este PC con «Mundo de Campeones» a la vista, aunque en catalog/extras.json siga apagado.
//   npm run probar:mundo [-- puerto] [--sellos N]
// --sellos N: con los N primeros sellos en dorado (15, 16… 20), solo en este servidor. Sin puerto usa el 8790,
// para no pisar lo que hayas ganado probando en el 8787.
// Necesita el pack descomprimido en games/mundodecampeones/ (no va al repositorio). Se para con Ctrl+C.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { takeStamps, withStamps } from './sellos-de-prueba.mjs';

const manifest = new URL('../games/mundodecampeones/game.manifest.json', import.meta.url);
if (!existsSync(fileURLToPath(manifest))) {
  console.error('Falta el pack: descomprime mundodecampeones-content.zip en games/mundodecampeones/.');
  process.exit(1);
}
const { count, rest } = takeStamps(process.argv.slice(2));
process.argv.splice(2, process.argv.length, rest[0] || (count === null ? '8787' : '8790'));
if (count !== null) {
  const run = Date.now();
  globalThis.servirHtml = (html) => withStamps(html, count, run);
  console.log(`Con ${count} sellos dorados simulados.`);
}
await import('./serve.mjs');
const base = `http://localhost:${process.argv[2]}`;
console.log(`El menú, con las dos pestañas: ${base}/shell/?mundo=1`);
console.log(`La página del juego:           ${base}/mundo/?mundo=1`);

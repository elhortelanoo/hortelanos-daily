// Abre la web en este PC con «Mundo de Campeones» a la vista, aunque en catalog/extras.json siga apagado.
//   npm run probar:mundo [-- puerto]
// Necesita el pack descomprimido en games/mundodecampeones/ (no va al repositorio). Se para con Ctrl+C.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const manifest = new URL('../games/mundodecampeones/game.manifest.json', import.meta.url);
if (!existsSync(fileURLToPath(manifest))) {
  console.error('Falta el pack: descomprime mundodecampeones-content.zip en games/mundodecampeones/.');
  process.exit(1);
}
process.argv[2] ||= '8787';
await import('./serve.mjs');
const base = `http://localhost:${process.argv[2]}`;
console.log(`El menú, con las dos pestañas: ${base}/shell/?mundo=1`);
console.log(`La página del juego:           ${base}/mundo/?mundo=1`);

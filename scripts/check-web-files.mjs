// Comprueba que lo imprescindible para servir la web desde GitHub Pages esta en la raiz:
// index.html, sw.js y .nojekyll, y que cada juego del catalogo tiene su manifiesto y su ROM.
// Es rapido (sin npm ci ni compilar) y es el job `web-files` de verify.yml.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const errors = [];
for (const f of ['index.html', 'sw.js', '.nojekyll', 'manifest.webmanifest', 'catalog/catalog.json']) {
  if (!existsSync(join(ROOT, f))) errors.push(`Falta ${f} en la raiz.`);
}
if (existsSync(join(ROOT, 'sw.js')) && !/self\.addEventListener\(\s*['"]fetch['"]/.test(readFileSync(join(ROOT, 'sw.js'), 'utf8'))) {
  errors.push('sw.js no registra ningun listener de fetch.');
}
if (existsSync(join(ROOT, 'catalog/catalog.json'))) {
  const catalog = JSON.parse(readFileSync(join(ROOT, 'catalog/catalog.json'), 'utf8'));
  for (const g of catalog.games) {
    const mp = join(ROOT, g.packPath, 'game.manifest.json');
    if (!existsSync(mp)) { errors.push(`${g.id}: falta ${g.packPath}/game.manifest.json.`); continue; }
    const m = JSON.parse(readFileSync(mp, 'utf8'));
    if (m.contentVersion !== g.contentVersion) errors.push(`${g.id}: contentVersion del manifiesto (${m.contentVersion}) no es el del catalogo (${g.contentVersion}).`);
    if (!existsSync(join(ROOT, g.packPath, m.rom?.path ?? '__sin_rom__'))) errors.push(`${g.id}: falta la ROM ${m.rom?.path}.`);
  }
  for (const f of ['runner/vendor/mgba_libretro.js', 'runner/vendor/mgba_libretro.wasm']) {
    if (!existsSync(join(ROOT, f))) errors.push(`Falta ${f} (el service worker lo guarda para jugar sin conexion).`);
  }
}
// Idiomas: el módulo, el selector y los dos diccionarios completos (se importan de golpe al arrancar).
const spaces = ['comun', 'shell', 'runner', 'ranking', 'logros', 'tarjeta', 'rival', 'estadisticas', 'marcador', 'mundo'];
for (const f of ['shared/i18n.js', 'shared/lang-switch.js', 'shared/lang-switch.css', 'shared/versus.css',
  'shared/ranking.css', 'runner/day-ranking.js',
  ...['es', 'en'].flatMap((l) => spaces.map((s) => `shared/i18n/${l}/${s}.js`))]) {
  if (!existsSync(join(ROOT, f))) errors.push(`Falta ${f}.`);
}
// Fondo de la pantalla de juego: cada archivo que el service worker guarda al instalarse tiene que estar.
const camp = /const CAMP_FILES = (\[[\s\S]*?\n\]);/.exec(readFileSync(join(ROOT, 'sw.js'), 'utf8'));
if (!camp) errors.push('sw.js no declara CAMP_FILES.');
else for (const f of new Function(`return ${camp[1]}`)()) if (!existsSync(join(ROOT, f))) errors.push(`Falta ${f} (fondo de la pantalla de juego).`);
// Vista previa del enlace: las dos páginas (la raíz redirige a shell/) con sus etiquetas, y la imagen
// a la que apuntan, en su sitio y con las medidas que dicen.
const SITE = 'https://elhortelanoo.github.io/hortelanos-daily/';
for (const page of ['index.html', 'shell/index.html']) {
  if (!existsSync(join(ROOT, page))) continue;
  const html = readFileSync(join(ROOT, page), 'utf8');
  const meta = (key) => new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)">`).exec(html)?.[1];
  for (const key of ['description', 'og:title', 'og:description', 'og:type', 'og:url', 'og:locale', 'og:image', 'twitter:card']) {
    if (!meta(key)) errors.push(`${page}: falta la etiqueta ${key}.`);
  }
  const image = meta('og:image') ?? '';
  const file = join(ROOT, image.slice(SITE.length));
  if (!image.startsWith(SITE) || !existsSync(file)) { errors.push(`${page}: og:image no apunta a un archivo de la web (${image}).`); continue; }
  const size = jpegSize(readFileSync(file));
  if (size !== `${meta('og:image:width')}x${meta('og:image:height')}`) errors.push(`${page}: og:image mide ${size} y las etiquetas dicen otra cosa.`);
}

/** «ancho x alto» de un JPEG, leído de su cabecera SOF. */
function jpegSize(buf) {
  for (let i = 2; i < buf.length && buf[i] === 0xff; i += 2 + buf.readUInt16BE(i + 2)) {
    if (buf[i + 1] >= 0xc0 && buf[i + 1] <= 0xc2) return `${buf.readUInt16BE(i + 7)}x${buf.readUInt16BE(i + 5)}`;
  }
  return 'desconocido';
}

if (errors.length) { for (const e of errors) console.error(`  FALLO ${e}`); process.exit(1); }
console.log('web-files: index.html, sw.js, .nojekyll, vista previa del enlace, manifiestos, ROMs y nucleo del emulador, bien.');

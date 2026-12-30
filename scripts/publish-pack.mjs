// Publicar un pack de contenido nuevo (lo usa .github/workflows/publish-pack.yml).
//
//   node scripts/publish-pack.mjs <juego> [--dry-run] [--summary <archivo.md>]
//
// Lee la ultima release no borrador del repo del juego (catalog/catalog.json), baja el zip y
// SHA256SUMS, comprueba el hash, descomprime en un directorio temporal, hace las comprobaciones
// y, solo si todas pasan, sustituye games/<id>/ y sube contentVersion en el catalogo.
// NUNCA publica: el workflow deja el resultado en una rama y abre un pull request hacia `web`.
// Con --dry-run descarga y comprueba, pero no toca games/ ni el catalogo.
//
// Las comprobaciones (checkPack) son una funcion pura, probada en scripts/test-publish-pack.mjs.
// Hay dos juegos de comprobaciones: el de los packs v1 (tablas por SHA del lanzador, congeladas en
// runner/legacy/) y el de los packs v2 (manifestVersion 2: el pack trae todo lo suyo; ver
// docs/PACK-V2.md). En los dos, el zip se lee con scripts/zip-lite.mjs (no hace falta `unzip`).
// Con un pack v2 se conservan en games/<id>/names/<hash>.json las tablas de nombres de las
// versiones anteriores, para que el historial de otros PC siga mostrando lo que se jugo.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { isNamesTable } from '../runner/names-cache.js';
import { catalogText, toCatalogV2 } from './gen-catalog-v2.mjs';
import { validate } from './json-schema-lite.mjs';
import { unzipTo } from './zip-lite.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

// ---------- utilidades puras ----------

/** "1.2.3" -> [1,2,3]; null si no es una version x.y.z. */
export function parseVersion(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** <0, 0, >0 como un comparador. Lanza si alguna version no es valida. */
export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) throw new Error(`Version no valida: ${!pa ? a : b}`);
  for (let i = 0; i < 3; i += 1) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** Hash que da un SHA256SUMS ("<hash>  <archivo>" o "<hash> *<archivo>") para un archivo; null si no esta. */
export function hashFromSums(text, fileName) {
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line);
    if (m && m[2].replace(/^.*[\\/]/, '') === fileName) return m[1].toLowerCase();
  }
  return null;
}

/** La release a publicar: la ultima ni borrador ni pre-release cuya etiqueta empieza por el prefijo, por version mas alta. */
export function pickRelease(releases, tagPrefix) {
  const candidates = [];
  for (const r of releases) {
    if (r.draft || r.prerelease || typeof r.tag_name !== 'string' || !r.tag_name.startsWith(tagPrefix)) continue;
    const version = r.tag_name.slice(tagPrefix.length);
    if (!parseVersion(version)) continue;
    candidates.push({ release: r, version });
  }
  candidates.sort((a, b) => compareVersions(b.version, a.version));
  return candidates[0] ?? null;
}

/** Cambia contentVersion de UN juego en el texto del catalogo sin reformatearlo. */
export function bumpCatalogText(text, gameId, newVersion) {
  const idAt = text.indexOf(`"id": "${gameId}"`);
  if (idAt < 0) throw new Error(`El catalogo no tiene el juego ${gameId}`);
  const re = /("contentVersion":\s*")([^"]*)(")/g;
  re.lastIndex = idAt;
  const m = re.exec(text);
  if (!m) throw new Error(`El catalogo no tiene contentVersion para ${gameId}`);
  return text.slice(0, m.index) + m[1] + newVersion + m[3] + text.slice(m.index + m[0].length);
}

/**
 * Sube contentVersion en catalog/catalog.json y, en el mismo cambio, regenera la vista previa v2
 * (catalog/catalog-v2.preview.json), que si no se quedaría con la versión anterior.
 */
export function writeCatalogVersion({ root, gameId, version }) {
  const catalogPath = join(root, 'catalog', 'catalog.json');
  const next = bumpCatalogText(readFileSync(catalogPath, 'utf8'), gameId, version);
  const preview = catalogText(toCatalogV2(JSON.parse(next)));
  writeFileSync(catalogPath, next);
  writeFileSync(join(root, 'catalog', 'catalog-v2.preview.json'), preview);
}

// ---------- comprobaciones ----------

/**
 * Comprueba un pack ya descomprimido. No toca el disco salvo para leer `files`.
 * @param {object} p
 * @param {object} p.catalogGame   entrada del juego en catalog/catalog.json
 * @param {object} p.launcher      catalog.launcher ({version, minProtocolAdapters})
 * @param {string} p.currentVersion contentVersion publicado hoy (games/<id>/game.manifest.json)
 * @param {string} p.tagVersion    version de la etiqueta de la release
 * @param {object} p.manifest      game.manifest.json del pack nuevo
 * @param {object|null} p.symbols  archive/symbols.json del pack nuevo
 * @param {string|null} p.romSha   SHA-256 de la ROM descomprimida (calculado, no declarado)
 * @param {object} p.tables        { battle, rival, names } -> objetos por SHA-256 de ROM
 * @returns {{errors: string[], warnings: string[], notes: string[]}}
 */
export function checkPack({ catalogGame, launcher, currentVersion, tagVersion, manifest, symbols, romSha, tables, v2 = null }) {
  const errors = [];
  const warnings = [];
  const notes = [];
  const id = catalogGame.id;

  if (manifest?.id !== id) errors.push(`El pack dice ser "${manifest?.id}" y se esperaba "${id}".`);

  // Version: tiene que subir, o los jugadores conservarian la ROM vieja (el service worker y
  // el launcher deciden si bajar la ROM comparando contentVersion).
  const nv = manifest?.contentVersion;
  if (!parseVersion(nv)) {
    errors.push(`contentVersion del pack no es una version x.y.z: ${JSON.stringify(nv)}.`);
  } else {
    if (nv !== tagVersion) errors.push(`contentVersion del pack (${nv}) no coincide con la etiqueta de la release (${tagVersion}).`);
    const floor = [currentVersion, catalogGame.contentVersion].filter((v) => parseVersion(v));
    for (const old of floor) {
      if (compareVersions(nv, old) <= 0) {
        errors.push(`contentVersion no sube: el pack trae ${nv} y ya esta publicado ${old}. Sin subirla, los jugadores conservarian la ROM vieja.`);
        break;
      }
    }
  }

  // Orden seguro: el pack no puede exigir un lanzador mas nuevo que la web, ni otro protocolo.
  const minLauncher = manifest?.compat?.minLauncherVersion;
  if (!parseVersion(minLauncher)) {
    errors.push(`compat.minLauncherVersion falta o no es x.y.z: ${JSON.stringify(minLauncher)}.`);
  } else if (compareVersions(minLauncher, launcher.version) > 0) {
    errors.push(`El pack exige el lanzador ${minLauncher} y la web es la ${launcher.version}. Primero hay que publicar el lanzador nuevo (docs/CONTENT_RELEASES.md, "Orden si cambia el protocolo ROM").`);
  }
  if (manifest?.protocolId !== catalogGame.protocolId) {
    errors.push(`protocolId del pack (${manifest?.protocolId}) no es el del catalogo (${catalogGame.protocolId}). Un protocolo nuevo va primero en el lanzador.`);
  }
  for (const a of manifest?.compat?.runnerAdapters ?? []) {
    if (!(launcher.minProtocolAdapters ?? []).includes(a)) {
      errors.push(`El pack pide el adapter "${a}", que la web no tiene (catalog.launcher.minProtocolAdapters).`);
    }
  }

  // ROM: el SHA declarado en symbols.json tiene que ser el de la ROM de verdad.
  if (!romSha) {
    errors.push('No se pudo leer la ROM del pack (manifest.rom.path).');
  } else if (!symbols?.romSha256) {
    errors.push('archive/symbols.json no declara romSha256.');
  } else if (symbols.romSha256 !== romSha) {
    errors.push(`romSha256 de archive/symbols.json (${symbols.romSha256}) no es el de la ROM (${romSha}).`);
  }

  // Pack v2: no consulta las tablas por SHA (congeladas); lo suyo va en el propio pack.
  if (isManifestV2(manifest)) {
    checkPackV2({ manifest, symbols, v2, errors, warnings, notes });
    return { errors, warnings, notes };
  }

  // Tablas por ROM. El SHA es el de la ROM calculada, no el declarado.
  const expansion = String(catalogGame.protocolId).startsWith('dailymax');
  const sha = romSha;
  const has = (t) => Boolean(sha) && Object.hasOwn(t ?? {}, sha);
  if (sha) {
    const inBattle = has(tables.battle) || Number.isInteger(symbols?.gBattleResults);
    if (!inBattle) {
      errors.push(`Falta la ROM ${sha} en BATTLE_RESULTS_BY_ROM (runner/legacy/battle-results.js, congelada: un pack nuevo debe declarar gBattleResults en archive/symbols.json). Sin ella, el historial guarda los dias sin turnos. Anadela, o que el pack declare gBattleResults en archive/symbols.json (docs/CONTENT_RELEASES.md, "Turnos y PS finales").`);
    }
    if (expansion) {
      const inRival = has(tables.rival) || Array.isArray(symbols?.rivalVariants);
      if (!inRival) {
        errors.push(`Falta la ROM ${sha} en RIVAL_VARIANTS_BY_ROM (runner/legacy/rival-variants.js, congelada: un pack nuevo declara rivalVariants), o rivalVariants en archive/symbols.json.`);
      }
      // Mismo criterio que el lanzador (namesTableFor): vale la tabla propia o un alias SAME_TEXT_AS.
      const named = typeof tables.hasNames === 'function'
        ? tables.hasNames(sha)
        : (tables.names ?? []).some((t) => t.romSha256 === sha);
      if (!named) {
        errors.push(`Falta la tabla de nombres de la ROM ${sha} en runner/legacy/names-es-data.js (docs/names-es.md, "Repetir con un pack nuevo").`);
      }
    } else {
      notes.push('Juego de la familia pokefirered (Red/Gold): sus nombres vienen de la tabla comun de Rojo Fuego ES-ES y no tiene variantes de rival, asi que RIVAL_VARIANTS_BY_ROM y la tabla de nombres por ROM no aplican. Con un pack nuevo hay que pasar scripts/verify-names-es.py.');
    }
  }
  return { errors, warnings, notes };
}

// ---------- pack v2 ----------

/** Primer lanzador con el lector v2 (bloque 6.2). Un pack v2 no puede declarar uno anterior. */
export const FIRST_V2_LAUNCHER = '3.2.0';

export const isManifestV2 = (manifest) => Number.isInteger(manifest?.manifestVersion) && manifest.manifestVersion >= 2;

/** Ruta relativa dentro del pack: sin barra inicial, sin `\`, sin `..`. */
export const isPackRelPath = (p) => typeof p === 'string' && p !== '' && !p.startsWith('/') && !p.includes('\\') && !/^[A-Za-z]:/.test(p)
  && p.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

const FAMILIES = new Set(['pokefirered', 'hol-expansion']);

/**
 * Comprobaciones de un pack v2 (docs/PACK-V2.md, «Validacion de un pack v2»). Las de version,
 * lanzador, protocolo, adapters y SHA de la ROM ya las hizo checkPack.
 * @param {object} p.v2 { schema, files: Set<string> (rutas dentro del zip), names: object|null, spriteSets: string[], locales: { [idioma]: { rom, romSha, symbols } } }
 */
function checkPackV2({ manifest, symbols, v2, errors, warnings, notes }) {
  if (!v2) { errors.push('Faltan los datos de comprobacion de un pack v2 (esquema, archivos, nombres).'); return; }
  const fail = (msg) => errors.push(msg);

  if (manifest.manifestVersion !== 2) fail(`manifestVersion ${manifest.manifestVersion}: el lanzador solo conoce la 2.`);
  const schemaErrors = validate(v2.schema, manifest);
  for (const e of schemaErrors.slice(0, 12)) fail(`El manifiesto no cumple docs/pack-v2.schema.json: ${e}`);
  if (schemaErrors.length > 12) fail(`...y ${schemaErrors.length - 12} errores mas del esquema.`);

  const minLauncher = manifest.compat?.minLauncherVersion;
  if (parseVersion(minLauncher) && compareVersions(minLauncher, FIRST_V2_LAUNCHER) < 0) {
    fail(`Un pack v2 exige como minimo el lanzador ${FIRST_V2_LAUNCHER} (el primero con lector v2) y declara ${minLauncher}: un lanzador mas viejo lo leeria con las tablas por SHA y perderia sprites, turnos y variantes.`);
  }

  const family = manifest.engine?.family;
  if (!FAMILIES.has(family)) fail(`engine.family tiene que ser pokefirered o hol-expansion: ${JSON.stringify(family)}.`);
  const expansion = family === 'hol-expansion';

  const need = ['gBattleResults', 'gPlayerParty', 'gPlayerPartyCount', ...(expansion ? ['gDailyMaxArchive'] : [])];
  for (const key of need) {
    if (!Number.isInteger(symbols?.[key])) fail(`archive/symbols.json no declara ${key} (numero entero).`);
  }

  // Todo lo que el manifiesto nombra tiene que estar en el zip, dentro de la carpeta del pack.
  const refs = [
    ['rom.path', manifest.rom?.path], ['archive.symbols', manifest.archive?.symbols], ['archive.names', manifest.archive?.names],
    ...Object.entries(manifest.locales ?? {}).flatMap(([code, l]) => [[`locales.${code}.rom`, l?.rom], [`locales.${code}.symbols`, l?.symbols]]),
    ['ui.bossImage', manifest.ui?.bossImage], ['ui.hofRoom', manifest.ui?.hofRoom],
    ...(manifest.rival?.variants ?? []).map((v) => [`rival.variants[${v?.id}].stamp.image`, v?.stamp?.image]),
  ];
  for (const [what, rel] of refs) {
    if (rel === undefined) continue;
    if (!isPackRelPath(rel)) fail(`${what}: ruta no valida dentro del pack: ${JSON.stringify(rel)}.`);
    else if (!v2.files.has(rel)) fail(`${what} apunta a ${rel}, que no esta en el zip.`);
  }

  // Las ROM de otros idiomas: con sus dos archivos, sus símbolos y la misma firma de configuración.
  for (const [code, paths] of Object.entries(manifest.locales ?? {})) {
    const own = v2.locales?.[code];
    if (!own?.rom) { fail(`locales.${code}: no se pudo leer la ROM (${paths?.rom}).`); continue; }
    if (own.symbols?.romSha256 !== own.romSha) fail(`locales.${code}: romSha256 de ${paths.symbols} (${own.symbols?.romSha256}) no es el de su ROM (${own.romSha}).`);
    for (const key of need) if (!Number.isInteger(own.symbols?.[key])) fail(`locales.${code}: ${paths.symbols} no declara ${key} (numero entero).`);
    if (!manifest.rom?.configMagic || !own.rom.includes(manifest.rom.configMagic)) fail(`locales.${code}: la ROM no lleva la firma ${manifest.rom?.configMagic}.`);
  }

  if (!isNamesTable(v2.names)) fail('archive/names-es.json no es una tabla de nombres (species, moves e items como objetos id -> nombre).');

  const spriteSet = manifest.archive?.spriteSet;
  if (!v2.spriteSets.includes(spriteSet)) {
    fail(`archive.spriteSet ${JSON.stringify(spriteSet)} no lo conoce el lanzador (${v2.spriteSets.join(', ')}): hay que publicar antes un lanzador que lo traiga.`);
  }

  const max = manifest.archive?.speciesMax;
  if (Number.isInteger(max)) {
    for (const v of manifest.rival?.variants ?? []) {
      const ids = [...(v?.species ?? []), ...(Number.isInteger(v?.stamp?.species) ? [v.stamp.species] : [])];
      const bad = ids.find((id) => !Number.isInteger(id) || id < 1 || id > max);
      if (bad !== undefined) fail(`La variante ${v?.id} usa la especie ${bad}, fuera de archive.speciesMax (${max}).`);
    }
  }
  notes.push('Pack v2 (manifestVersion 2): trae sus propios simbolos, nombres y variantes; no se consultan las tablas por SHA del lanzador (congeladas en runner/legacy/).');
  if (manifest.ui?.hofRoom === undefined) warnings.push('El pack no declara ui.hofRoom: el Hall of Fame saldra con fondo liso.');
}

// ---------- disco y red ----------

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function walkNoLinks(dir, found = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) found.push(p);
    else if (st.isDirectory()) walkNoLinks(p, found);
  }
  return found;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** Baja, verifica el hash y descomprime. Devuelve lo necesario para las comprobaciones. */
function fetchPack(catalogGame, work) {
  const { repo, asset, tagPrefix } = catalogGame.content;
  const releases = JSON.parse(run('gh', ['api', `repos/${repo}/releases?per_page=50`]));
  const picked = pickRelease(releases, tagPrefix);
  if (!picked) throw new Error(`${repo} no tiene ninguna release publicada (no borrador) con etiqueta ${tagPrefix}X.Y.Z.`);
  const { release, version } = picked;
  const sumsName = release.assets.map((a) => a.name).find((n) => n === 'SHA256SUMS' || n === `SHA256SUMS-${catalogGame.id}.txt`);
  if (!release.assets.some((a) => a.name === asset)) throw new Error(`La release ${release.tag_name} de ${repo} no trae ${asset}.`);
  if (!sumsName) throw new Error(`La release ${release.tag_name} de ${repo} no trae SHA256SUMS ni SHA256SUMS-${catalogGame.id}.txt.`);

  const dl = join(work, 'download');
  mkdirSync(dl, { recursive: true });
  run('gh', ['release', 'download', release.tag_name, '-R', repo, '-p', asset, '-p', sumsName, '-D', dl, '--clobber']);

  const zipBytes = readFileSync(join(dl, asset));
  const expected = hashFromSums(readFileSync(join(dl, sumsName), 'utf8'), asset);
  if (!expected) throw new Error(`${sumsName} no tiene linea para ${asset}.`);
  const actual = sha256(zipBytes);
  if (actual !== expected) throw new Error(`El SHA-256 de ${asset} no coincide: la release dice ${expected} y lo descargado es ${actual}. No se publica.`);

  const dir = unpackZip(zipBytes, join(work, 'pack'));
  return { dir, tag: release.tag_name, version, zipSha: actual, prerelease: Boolean(release.prerelease), notes: String(release.body ?? '') };
}

/** Descomprime con scripts/zip-lite.mjs (rutas, enlaces, cifrado y tamaño comprobados) y revisa que no queden enlaces. */
export function unpackZip(zipBytes, dir) {
  mkdirSync(dir, { recursive: true });
  unzipTo(zipBytes, dir);
  const links = walkNoLinks(dir);
  if (links.length) throw new Error(`El zip contiene enlaces simbolicos (${links.join(', ')}). No se publica.`);
  return dir;
}

/** Rutas (con /) de todos los archivos bajo `dir`. */
export function listFiles(dir, prefix = '') {
  const out = [];
  for (const name of readdirSync(join(dir, prefix))) {
    const rel = prefix ? `${prefix}/${name}` : name;
    if (lstatSync(join(dir, rel)).isDirectory()) out.push(...listFiles(dir, rel));
    else out.push(rel);
  }
  return out;
}

export function loadPack(dir) {
  const manifest = readJson(join(dir, 'game.manifest.json'));
  const symbolsPath = join(dir, 'archive', 'symbols.json');
  const symbols = existsSync(symbolsPath) ? readJson(symbolsPath) : null;
  const readRom = (path) => {
    const raw = readFileSync(path);
    const isGz = raw[0] === 0x1f && raw[1] === 0x8b;
    return isGz ? gunzipSync(raw) : raw;
  };
  let romSha = null;
  const romPath = manifest.rom?.path ? join(dir, manifest.rom.path) : null;
  if (romPath && existsSync(romPath)) romSha = sha256(readRom(romPath));
  const files = new Set(listFiles(dir));
  const locales = {};
  for (const [code, paths] of Object.entries(manifest.locales ?? {})) {
    const own = { rom: null, romSha: null, symbols: null };
    const has = (rel) => isPackRelPath(rel) && files.has(rel);
    try { if (has(paths?.rom)) { own.rom = readRom(join(dir, paths.rom)); own.romSha = sha256(own.rom); } } catch { own.rom = null; }
    try { if (has(paths?.symbols)) own.symbols = readJson(join(dir, paths.symbols)); } catch { own.symbols = null; }
    locales[code] = own;
  }
  let names = null;
  const namesRel = manifest.archive?.names;
  if (isPackRelPath(namesRel) && files.has(namesRel)) {
    try { names = JSON.parse(readFileSync(join(dir, namesRel), 'utf8')); } catch { names = null; }
  }
  return { manifest, symbols, romSha, files, names, locales };
}

/** Datos que checkPack necesita de un pack v2 y que no salen del zip: el esquema y lo que conoce el lanzador. */
export async function loadV2Context(pack) {
  const [{ SPRITE_SETS }] = await Promise.all([import('../runner/front-sprites.js')]);
  return { schema: readJson(join(ROOT, 'docs', 'pack-v2.schema.json')), files: pack.files, names: pack.names, locales: pack.locales, spriteSets: Object.keys(SPRITE_SETS) };
}

// ---------- tablas de nombres de versiones anteriores ----------

/** SHA-256 (64 hex) de los bytes de archive/names-es.json de un pack v2 ya en disco, o null. */
export function namesHashOf(packDir) {
  try {
    const manifest = readJson(join(packDir, 'game.manifest.json'));
    const rel = manifest.archive?.names;
    if (!isManifestV2(manifest) || !isPackRelPath(rel)) return null;
    return sha256(readFileSync(join(packDir, rel)));
  } catch { return null; }
}

/**
 * Lo que hay que conservar de la carpeta publicada hoy (`oldDir`) antes de sustituirla: su tabla de
 * nombres (si era un pack v2) y las que ya estaban en `names/`. Mapa hash -> texto. Una tabla
 * cuyo nombre de archivo no es el SHA-256 de su contenido, o que no es una tabla de nombres, no se conserva.
 */
export function collectOldNames(oldDir) {
  const kept = new Map();
  const add = (bytes) => {
    try {
      if (!isNamesTable(JSON.parse(bytes.toString('utf8')))) return;
    } catch { return; }
    kept.set(sha256(bytes), bytes);
  };
  try {
    const manifest = readJson(join(oldDir, 'game.manifest.json'));
    if (isManifestV2(manifest) && isPackRelPath(manifest.archive?.names)) add(readFileSync(join(oldDir, manifest.archive.names)));
  } catch { /* sin pack publicado o sin tabla */ }
  const dir = join(oldDir, 'names');
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(f)) continue;
      const bytes = readFileSync(join(dir, f));
      if (sha256(bytes) === f.slice(0, -5)) add(bytes);
    }
  }
  return kept;
}

/** Escribe en `<packDir>/names/<hash>.json` las tablas conservadas, salvo la del propio pack (ya esta en archive/). Devuelve los hashes. */
export function writeOldNames(packDir, kept) {
  const own = namesHashOf(packDir);
  const written = [];
  for (const [hash, bytes] of kept) {
    if (hash === own) continue;
    mkdirSync(join(packDir, 'names'), { recursive: true });
    writeFileSync(join(packDir, 'names', `${hash}.json`), bytes);
    written.push(hash);
  }
  return written.sort();
}

/**
 * Sustituye `dest` por el pack nuevo de `fetchedDir` (sin dejar archivos viejos) y deja en
 * `dest/names/` las tablas de nombres de las versiones anteriores. Solo con un pack v2 nuevo.
 */
export function applyPack({ dest, fetchedDir }) {
  const newIsV2 = namesHashOf(fetchedDir) !== null;
  const kept = newIsV2 && existsSync(dest) ? collectOldNames(dest) : new Map();
  rmSync(dest, { recursive: true, force: true });
  cpSync(fetchedDir, dest, { recursive: true });
  return { keptNames: kept.size ? writeOldNames(dest, kept) : [] };
}

async function loadTables() {
  const [{ BATTLE_RESULTS_BY_ROM }, { RIVAL_VARIANTS_BY_ROM }, { EXPANSION_NAMES_ES }, { namesTableFor }] = await Promise.all([
    import('../runner/legacy/battle-results.js'),
    import('../runner/legacy/rival-variants.js'),
    import('../runner/legacy/names-es-data.js'),
    import('../runner/names-es.js'),
  ]);
  const hasNames = (romSha256) => Boolean(namesTableFor({ reader: 'steven-archive', romSha256 }));
  return { battle: BATTLE_RESULTS_BY_ROM, rival: RIVAL_VARIANTS_BY_ROM, names: EXPANSION_NAMES_ES, hasNames };
}

export function summaryMarkdown({ game, oldVersion, tag, repo, zipSha, romSha, result, dryRun, prerelease, notes }) {
  const lines = [];
  lines.push(`## ${dryRun ? 'Prueba en seco: ' : ''}${game}: ${oldVersion} -> ${tag.replace(/^.*?(\d+\.\d+\.\d+)$/, '$1')}`);
  lines.push('');
  lines.push(`- Release: https://github.com/${repo}/releases/tag/${tag}`);
  lines.push(`- SHA-256 del zip (comprobado contra SHA256SUMS): \`${zipSha}\``);
  lines.push(`- SHA-256 de la ROM: \`${romSha ?? 'no calculado'}\``);
  if (prerelease) lines.push('- AVISO: la release esta marcada como pre-release. Revisalo antes de fusionar.');
  for (const w of result.warnings) lines.push(`- AVISO: ${w}`);
  for (const n of result.notes) lines.push(`- Nota: ${n}`);
  lines.push('');
  if (result.errors.length) {
    lines.push('### Comprobaciones que fallan');
    for (const e of result.errors) lines.push(`- ${e}`);
  } else {
    lines.push('Comprobaciones del pack: todas bien (version sube, lanzador y protocolo compatibles, SHA de la ROM, tablas por ROM).');
  }
  if (notes.trim()) {
    lines.push('', '### Notas de la release', '', notes.trim().slice(0, 1500));
  }
  lines.push('', 'Este pull request no publica nada por si solo: se publica al fusionarlo en `web`.');
  return lines.join('\n') + '\n';
}

async function main() {
  const args = process.argv.slice(2);
  const game = args.find((a) => !a.startsWith('--'));
  const dryRun = args.includes('--dry-run');
  const sIdx = args.indexOf('--summary');
  const summaryPath = sIdx >= 0 ? args[sIdx + 1] : null;
  if (!game) throw new Error('Uso: node scripts/publish-pack.mjs <juego> [--dry-run] [--summary <archivo.md>]');

  const catalog = readJson(join(ROOT, 'catalog', 'catalog.json'));
  const catalogGame = catalog.games.find((g) => g.id === game);
  if (!catalogGame) throw new Error(`"${game}" no esta en catalog/catalog.json. Juegos: ${catalog.games.map((g) => g.id).join(', ')}.`);
  if (!catalogGame.content?.repo) throw new Error(`${game} no tiene content.repo en el catalogo.`);

  const currentVersion = readJson(join(ROOT, catalogGame.packPath, 'game.manifest.json')).contentVersion;
  const work = mkdtempSync(join(tmpdir(), 'publish-pack-'));
  try {
    const fetched = fetchPack(catalogGame, work);
    const pack = loadPack(fetched.dir);
    const { manifest, symbols, romSha } = pack;
    const tables = await loadTables();
    const v2 = isManifestV2(manifest) ? await loadV2Context(pack) : null;
    const result = checkPack({ catalogGame, launcher: catalog.launcher, currentVersion, tagVersion: fetched.version, manifest, symbols, romSha, tables, v2 });
    const md = summaryMarkdown({ game, oldVersion: currentVersion, tag: fetched.tag, repo: catalogGame.content.repo, zipSha: fetched.zipSha, romSha, result, dryRun, prerelease: fetched.prerelease, notes: fetched.notes });
    if (summaryPath) writeFileSync(summaryPath, md);
    process.stdout.write(md);
    if (result.errors.length) {
      console.error(`\nSE DETIENE: ${result.errors.length} comprobacion(es) fallan. No se ha cambiado nada.`);
      process.exitCode = 1;
      return;
    }
    if (dryRun) { console.log('Prueba en seco: no se ha tocado games/ ni el catalogo.'); return; }

    // Aplicar: sustituir el pack entero (sin dejar archivos viejos) y subir contentVersion en el catalogo.
    const dest = join(ROOT, catalogGame.packPath);
    const { keptNames } = applyPack({ dest, fetchedDir: fetched.dir });
    writeCatalogVersion({ root: ROOT, gameId: game, version: fetched.version });
    console.log(`Aplicado: ${catalogGame.packPath} ahora es ${fetched.version}.`);
    if (keptNames.length) console.log(`Tablas de nombres de versiones anteriores conservadas en ${catalogGame.packPath}/names/: ${keptNames.join(', ')}.`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`ERROR: ${e.message}`); process.exit(1); });
}

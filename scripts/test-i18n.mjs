// Idiomas: los dos diccionarios cuadran, las claves usadas existen, el inglés no lleva restos de
// español, no queda texto español suelto en el código y en los diccionarios no hay nada reservado.
//
//   node scripts/test-i18n.mjs [--solo <trozo de ruta o espacio>,…] [--todo]
//
// --solo   enseña solo los fallos de esos archivos o espacios (para trabajar varios a la vez).
// --todo   no hace caso de scripts/i18n-pendientes.txt: enseña lo que falta por pasar a t().
// Una línea de código con el comentario «i18n-ok» no cuenta como texto suelto (di al lado por qué).
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(fileURLToPath(new URL(path, ROOT)), 'utf8');
const list = (dir) => readdirSync(fileURLToPath(new URL(dir, ROOT)), { withFileTypes: true });
const args = process.argv.slice(2);
const only = args.includes('--solo') ? args[args.indexOf('--solo') + 1].split(',') : null;

// Claves que se montan en ejecución (p. ej. `rival.boss.${id}`): aquí su principio.
const DYNAMIC_PREFIXES = ['shell.boss.', 'rival.boss.', 'rival.variant.', 'rival.title.', 'logros.variant.', 'runner.boss.', 'runner.stevenArchive.'];

// La configuración regional va por locale()/formatDate de shared/i18n.js: un 'es-ES' cuenta como español.
// Datos, no textos de la interfaz (o los traduce runner/names-es.js).
const DATA_FILES = [
  /^runner\/(legacy|vendor|archive)\//, /-data\.js$/, /^shared\/i18n\//,
  /^runner\/pixel-font\.js$/, // los glifos de la fuente
  /^runner\/steven-archive\.js$/, // naturalezas y estadísticas como vienen de la ROM: summaryInLang
];
// Palabras que pueden llevar tilde en inglés, y nombres propios.
const ALLOWED_WORDS = /Pokémon|Pokédex|Pokéathlon|Pokéball|Poké|Flabébé/gi;

const failures = [];
const fail = (where, message) => failures.push({ where, message: `${where}: ${message}` });

const { DICTS, LANG_KEY } = await import('../shared/i18n.js');
const SPACES = Object.keys(DICTS.es);
const KEY_RE = new RegExp(`^(${SPACES.join('|')})\\.[\\w.-]+$`);

// --- El módulo -------------------------------------------------------------------------------
{
  const es = await import('../shared/i18n.js');
  assert.equal(es.lang(), 'es', 'sin localStorage, español');
  assert.equal(es.t('comun.langLabel'), DICTS.es.comun.langLabel);
  assert.equal(es.t('comun.noExiste'), 'comun.noExiste');
  assert.equal(es.tData('comun.langLabel', 'del manifiesto'), 'del manifiesto');
  assert.equal(es.locale(), 'es-ES');
  for (const [stored, expected] of [['en', 'en'], ['fr', 'es']]) {
    globalThis.localStorage = { getItem: (key) => (key === LANG_KEY ? stored : null) };
    const other = await import(`../shared/i18n.js?${stored}`);
    assert.equal(other.lang(), expected, `idioma guardado «${stored}»`);
    if (expected === 'en') {
      assert.equal(other.t('comun.langLabel'), DICTS.en.comun.langLabel);
      assert.equal(other.tData('comun.langLabel', 'dato'), DICTS.en.comun.langLabel);
      assert.equal(other.tData('comun.noExiste', 'dato'), 'dato');
      assert.equal(other.locale(), 'en-GB');
    }
    delete globalThis.localStorage;
  }
}

// --- 1. es y en cuadran ----------------------------------------------------------------------
const params = (text) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort().join();
for (const space of SPACES) {
  const es = DICTS.es[space];
  const en = DICTS.en[space];
  for (const key of new Set([...Object.keys(es), ...Object.keys(en)])) {
    const name = `${space}.${key}`;
    if (!(key in es) || !(key in en)) fail(space, `${name} falta en ${key in es ? 'en' : 'es'}`);
    else if (typeof es[key] !== typeof en[key]) fail(space, `${name}: en un idioma es función y en el otro no`);
    else if (typeof es[key] === 'string' && params(es[key]) !== params(en[key])) fail(space, `${name}: {parámetros} distintos`);
  }
}

// --- Lector de cadenas de un .js -------------------------------------------------------------
/** Cadenas y trozos fijos de plantillas: [{ text, line, template, console }]. Salta comentarios y regex. */
function strings(source) {
  const out = [];
  let i = 0;
  let line = 1;
  let code = ''; // lo último de código visto, para distinguir regex de división
  const stack = []; // llaves abiertas dentro de ${…}
  const push = (text, at, template) => out.push({ text, line: at, template, console: /console\.\w+\(\s*$/.test(code) });
  const skip = (n) => { for (let k = 0; k < n; k += 1) if (source[i++] === '\n') line += 1; };
  const template = () => {
    let text = '';
    const at = line;
    while (i < source.length && source[i] !== '`') {
      if (source[i] === '\\') { text += source[i + 1]; skip(2); continue; }
      if (source[i] === '$' && source[i + 1] === '{') { push(text, at, true); skip(2); stack.push(0); code += '('; return; }
      text += source[i]; skip(1);
    }
    skip(1); push(text, at, false); code += 'x';
  };
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '/' && next === '/') { while (i < source.length && source[i] !== '\n') i += 1; continue; }
    if (c === '/' && next === '*') { const end = source.indexOf('*/', i + 2); skip((end < 0 ? source.length : end + 2) - i); continue; }
    if (c === '"' || c === "'") {
      let text = '';
      skip(1);
      while (i < source.length && source[i] !== c && source[i] !== '\n') {
        if (source[i] === '\\') { text += source[i + 1]; skip(2); continue; }
        text += source[i]; skip(1);
      }
      skip(1); push(text, line, false); code += 'x';
      continue;
    }
    if (c === '`') { skip(1); template(); continue; }
    if (c === '/' && /(^|[(,=:[!&|?{};+\-*<>~^%]|\breturn|\btypeof|=>)\s*$/.test(code)) {
      let inClass = false;
      skip(1);
      while (i < source.length && source[i] !== '\n' && (inClass || source[i] !== '/')) {
        if (source[i] === '\\') skip(1);
        else if (source[i] === '[') inClass = true;
        else if (source[i] === ']') inClass = false;
        skip(1);
      }
      skip(1); code += 'x';
      continue;
    }
    if (stack.length) {
      if (c === '{') stack[stack.length - 1] += 1;
      else if (c === '}') {
        if (!stack[stack.length - 1]) { stack.pop(); skip(1); template(); continue; }
        stack[stack.length - 1] -= 1;
      }
    }
    if (!/\s/.test(c)) code = (code + c).slice(-60);
    else if (code && !code.endsWith(' ')) code += ' ';
    skip(1);
  }
  return out;
}

// --- ¿Parece español? ------------------------------------------------------------------------
const SPANISH_WORDS = ('el la los las un una del que por para con sin tu tus hoy ayer ya más jugar juego partida combate '
  + 'equipo equipos ganado ganar ganas victoria victorias derrota derrotas racha cerrar guardar guardada guardado copiar '
  + 'copiado compartir descargar importar exportar cancelar volver salir fecha ver cargar cargando nivel objeto ninguno '
  + 'ninguna abrir pulsa toca puedes este esta hay todo todos nada otro otra aviso reintentar logros novedades controles '
  + 'elegir licencias protocolo mover teclado inicio seleccionar confirmar volumen pantalla completa modo vista foto '
  + 'editar entrenadores ranking de en al es').split(' ').filter((w) => w !== 'ranking');
const WORD_RE = new RegExp(`(?<![\\p{L}\\d_./-])(${SPANISH_WORDS.join('|')})(?![\\p{L}\\d_./-])`, 'iu');

function looksSpanish(text) {
  const clean = text.replace(ALLOWED_WORDS, '');
  return /[áéíóúñ¿¡]|^es-ES$/i.test(clean) || WORD_RE.test(clean);
}
// Identificadores, selectores, rutas…: sin espacios y en minúsculas.
const isCode = (text) => text !== 'es-ES' && !/\s/.test(text.trim()) && !/[A-ZÁÉÍÓÚÑ¿¡]/.test(text);

// --- Archivos --------------------------------------------------------------------------------
const walk = (dir) => list(dir).flatMap((e) => (e.isDirectory() ? walk(`${dir}${e.name}/`) : [`${dir}${e.name}`]));
const uiFiles = ['shell/', 'shared/', 'runner/', 'mundo/'].flatMap(walk)
  .filter((p) => p.endsWith('.js') && !DATA_FILES.some((re) => re.test(p)));
const htmlFiles = ['shell/index.html', 'runner/index.html', 'mundo/index.html'];

const PENDING_FILE = 'scripts/i18n-pendientes.txt';
const pending = new Set(args.includes('--todo') || !existsSync(new URL(PENDING_FILE, ROOT)) ? [] : read(PENDING_FILE)
  .split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')));
for (const path of pending) if (!existsSync(new URL(path, ROOT))) fail(path, `está en ${PENDING_FILE} y no existe`);

const used = new Set();
const use = (where, key) => {
  used.add(key);
  const [space, ...rest] = key.split('.');
  if (!DICTS.es[space] || !(rest.join('.') in DICTS.es[space])) fail(where, `la clave ${key} no existe`);
};
const loose = (where, line, text) => {
  if (!pending.has(where) && looksSpanish(text)) fail(where, `línea ${line}: texto español suelto «${text.trim().slice(0, 70)}»`);
};

function scanJs(where, source, offset = 0) {
  const lines = source.split('\n');
  for (const s of strings(source)) {
    if (KEY_RE.test(s.text) && !/\.(js|json|css|png|html)$/.test(s.text)) {
      if (s.template) { if (!DYNAMIC_PREFIXES.includes(s.text)) fail(where, `prefijo dinámico sin declarar: ${s.text}`); }
      else use(where, s.text);
    } else if (s.template && new RegExp(`^(${SPACES.join('|')})\\.([\\w.-]*)$`).test(s.text)) {
      if (!DYNAMIC_PREFIXES.includes(s.text)) fail(where, `prefijo dinámico sin declarar: ${s.text}`);
    } else if (!s.console && !isCode(s.text) && !(lines[s.line - 1] ?? '').includes('i18n-ok')) {
      loose(where, s.line + offset, s.text);
    }
  }
}
for (const path of uiFiles) scanJs(path, read(path));

// --- HTML: claves, que el español escrito sea el del diccionario y que no quede nada suelto ---
const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const flat = (s) => unescape(s).replace(/\s+/g, ' ').trim();
const attribute = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const TAG_RE = /<[a-zA-Z][^>"]*(?:"[^"]*"[^>"]*)*>/g;
const spanish = (key) => { const [space, ...rest] = key.split('.'); return DICTS.es[space]?.[rest.join('.')]; };

for (const path of htmlFiles) {
  let html = read(path).replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
  const lineAt = (index) => html.slice(0, index).split('\n').length;
  html = html.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/g, (all, open, body, close, at) => {
    scanJs(path, body, lineAt(at) - 1);
    return open + body.replace(/[^\n]/g, ' ') + close;
  });
  const translated = new Set(); // posiciones del texto que ya lleva data-i18n
  for (const m of html.matchAll(TAG_RE)) {
    const tag = m[0];
    const after = m.index + tag.length;
    const key = attribute(tag, 'data-i18n');
    if (key !== undefined) {
      use(path, key);
      const name = /^<([\w-]+)/.exec(tag)[1];
      const end = html.indexOf('<', after);
      if (!html.startsWith(`</${name}>`, end)) fail(path, `${key}: un elemento con data-i18n no puede tener hijos`);
      else if (typeof spanish(key) === 'string' && flat(html.slice(after, end)) !== flat(spanish(key))) {
        fail(path, `${key}: el texto del HTML no es el del diccionario en español`);
      }
      translated.add(after);
    }
    // data-i18n-lead: el texto que va delante de un hijo (lo pone shell/app.js).
    const lead = attribute(tag, 'data-i18n-lead');
    if (lead !== undefined) {
      use(path, lead);
      if (flat(html.slice(after, html.indexOf('<', after))) !== flat(spanish(lead) ?? '')) fail(path, `${lead}: el texto del HTML no es el del diccionario en español`);
      translated.add(after);
    }
    // data-i18n-in="clase:clave": el texto del hijo con esa clase (lo pone shell/app.js).
    const [inClass, inKey] = (attribute(tag, 'data-i18n-in') ?? '').split(':');
    if (inKey) {
      use(path, inKey);
      const child = new RegExp(`<[\\w-]+ class="${inClass}">`).exec(html.slice(after));
      const from = child ? after + child.index + child[0].length : -1;
      if (from < 0 || flat(html.slice(from, html.indexOf('<', from))) !== flat(spanish(inKey) ?? '')) fail(path, `${inKey}: el texto del HTML no es el del diccionario en español`);
      else translated.add(from);
    }
    const covered = new Map((attribute(tag, 'data-i18n-attr') ?? '').split(';').filter(Boolean)
      .map((pair) => pair.split(':').map((s) => s.trim())));
    for (const [name, attrKey] of covered) {
      use(path, attrKey);
      if (typeof spanish(attrKey) === 'string' && flat(attribute(tag, name) ?? '') !== flat(spanish(attrKey))) {
        fail(path, `${attrKey}: el atributo ${name} del HTML no es el del diccionario en español`);
      }
    }
    if (/^<meta\b/.test(tag)) continue; // las og: y la descripción se quedan en español
    for (const name of ['aria-label', 'title', 'placeholder', 'alt']) {
      const value = attribute(tag, name);
      if (value && !covered.has(name)) loose(path, lineAt(m.index), flat(value));
    }
  }
  const body = html.replace(TAG_RE, (tag) => '>'.padStart(tag.length, ' '));
  for (const m of body.matchAll(/[^<>]+/g)) {
    const start = m.index;
    if (translated.has(start) || !flat(m[0]) || /^\/[\w-]+$/.test(flat(m[0]))) continue;
    loose(path, lineAt(start + m[0].search(/\S/)), flat(m[0]).replace(/<\/[\w-]+$/, ''));
  }
}

// --- 2. Sin claves que sobren ----------------------------------------------------------------
for (const space of SPACES) {
  for (const key of Object.keys(DICTS.es[space])) {
    const name = `${space}.${key}`;
    if (!used.has(name) && !DYNAMIC_PREFIXES.some((p) => name.startsWith(p))) fail(space, `la clave ${name} no se usa`);
  }
}

// --- 3. El inglés, sin restos de español -----------------------------------------------------
for (const space of SPACES) {
  for (const [key, value] of Object.entries(DICTS.en[space])) {
    const samples = typeof value !== 'function' ? [value]
      : [0, 1, 2].map((n) => String(value(new Proxy({}, { get: () => n, has: () => true }))));
    if (samples.some((s) => looksSpanish(s.replace(/El Hortelano|Mundo de Campeones/g, '')))) fail(space, `${space}.${key} (en) parece español`);
    if (samples.some((s) => !s.trim())) fail(space, `${space}.${key} (en) está vacío`);
  }
}

// --- 5. Nada reservado en los diccionarios ---------------------------------------------------
// El mismo método que scripts/test-rival-teams.mjs, sin escribir los valores.
const json = (path) => JSON.parse(read(path));
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const texts = [...walk('shared/i18n/'), 'shared/i18n.js', 'shared/lang-switch.js'].map((p) => [p, read(p)]);
let reserved = 0;
for (const game of json('catalog/catalog.json').games) {
  const variants = json(`${game.packPath}/game.manifest.json`).rival?.variants ?? [];
  const names = json(`${game.packPath}/archive/names-es.json`);
  const shown = new Set(variants.filter((v) => !v.hideOnCard).flatMap((v) => v.species));
  for (const v of variants.filter((x) => x.hideOnCard)) {
    reserved += 1;
    const exclusive = v.species.filter((s) => !shown.has(s));
    const patterns = [
      new RegExp(`(['"\`])${escaped(v.id)}\\1`),
      ...[v.label, v.achievement?.title, v.achievement?.desc].filter(Boolean).map((t) => new RegExp(escaped(t), 'i')),
      ...exclusive.map((s) => new RegExp(`(?<![\\w#.])${s}(?![\\w.])`)),
      ...exclusive.map((s) => names.species[s]).filter(Boolean).map((n) => new RegExp(`(?<![\\p{L}])${escaped(n)}(?![\\p{L}])`, 'iu')),
    ];
    for (const [path, text] of texts) if (patterns.some((p) => p.test(text))) fail(path, 'contiene algo que no debe enseñarse');
  }
}
assert.ok(reserved > 0, 'no se ha comprobado nada reservado');

const shownFailures = failures.filter((f) => !only || only.some((o) => f.where.includes(o)));
if (shownFailures.length) {
  for (const f of shownFailures) console.error(`  FALLO ${f.message}`);
  console.error(`i18n: ${shownFailures.length} fallos.`);
  process.exit(1);
}
const count = SPACES.reduce((n, s) => n + Object.keys(DICTS.es[s]).length, 0);
console.log(`i18n: ${count} claves en los dos idiomas; ${pending.size} archivos pendientes de traducir.`);

// El modo «lloron» (id interno) se llama Modo Chill / Chill mode: el nombre antiguo no se enseña en ningún sitio.
for (const [lang, spaces] of Object.entries(DICTS)) for (const [space, dict] of Object.entries(spaces)) for (const [key, text] of Object.entries(dict)) {
  assert.doesNotMatch(String(text), /llor[oó]n|crybab/i, `${lang} ${space}.${key}`);
}

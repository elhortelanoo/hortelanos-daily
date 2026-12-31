// Idioma de la interfaz (español o inglés). Ver scripts/test-i18n.mjs.
//
// - El idioma se lee de localStorage UNA vez, al cargar este módulo. Sin localStorage (node) o con un
//   valor raro, español: los textos de siempre.
// - Diccionarios: shared/i18n/<idioma>/<espacio>.js, con `export default { clave: 'texto {n}' }`. Un valor
//   puede ser una función `(params) => texto` (plurales). La clave completa es `espacio.clave`.
// - En el HTML: data-i18n="clave" y data-i18n-attr="aria-label:clave;title:clave". El español se queda
//   escrito en el HTML (es lo que se ve si falla el JS).
// - Lo que se guarda o se envía nunca cambia con el idioma, y nunca se guarda un texto traducido.

import esComun from './i18n/es/comun.js';
import esShell from './i18n/es/shell.js';
import esRunner from './i18n/es/runner.js';
import esRanking from './i18n/es/ranking.js';
import esLogros from './i18n/es/logros.js';
import esTarjeta from './i18n/es/tarjeta.js';
import esRival from './i18n/es/rival.js';
import esEstadisticas from './i18n/es/estadisticas.js';
import esMarcador from './i18n/es/marcador.js';
import esMundo from './i18n/es/mundo.js';
import enComun from './i18n/en/comun.js';
import enShell from './i18n/en/shell.js';
import enRunner from './i18n/en/runner.js';
import enRanking from './i18n/en/ranking.js';
import enLogros from './i18n/en/logros.js';
import enTarjeta from './i18n/en/tarjeta.js';
import enRival from './i18n/en/rival.js';
import enEstadisticas from './i18n/en/estadisticas.js';
import enMarcador from './i18n/en/marcador.js';
import enMundo from './i18n/en/mundo.js';

export const LANG_KEY = 'hortelano:lang';
export const LANGS = ['es', 'en'];

export const DICTS = {
  es: {
    comun: esComun, shell: esShell, runner: esRunner, ranking: esRanking,
    logros: esLogros, tarjeta: esTarjeta, rival: esRival, estadisticas: esEstadisticas, marcador: esMarcador, mundo: esMundo,
  },
  en: {
    comun: enComun, shell: enShell, runner: enRunner, ranking: enRanking,
    logros: enLogros, tarjeta: enTarjeta, rival: enRival, estadisticas: enEstadisticas, marcador: enMarcador, mundo: enMundo,
  },
};

function storedLang() {
  try {
    const value = globalThis.localStorage?.getItem(LANG_KEY);
    return LANGS.includes(value) ? value : 'es';
  } catch { return 'es'; }
}

const current = storedLang();

/** Idioma de esta página: 'es' o 'en'. */
export const lang = () => current;

/** Guarda el idioma y recarga la página. Durante una partida no se llama: recargar es abandonar. */
export function setLang(l) {
  if (!LANGS.includes(l)) return false;
  try { globalThis.localStorage.setItem(LANG_KEY, l); } catch { return false; }
  globalThis.location?.reload();
  return true;
}

function entry(language, key) {
  const dot = key.indexOf('.');
  const space = DICTS[language][key.slice(0, dot)];
  const name = key.slice(dot + 1);
  return dot > 0 && space && Object.hasOwn(space, name) ? space[name] : undefined;
}

const fill = (value, params) => (typeof value === 'function'
  ? value(params ?? {})
  : value.replace(/\{(\w+)\}/g, (all, name) => (params && name in params ? String(params[name]) : all)));

/** Texto de `clave` en el idioma actual. Si no está, el español; si tampoco, la clave. */
export function t(key, params) {
  const value = entry(current, key) ?? entry('es', key);
  return value === undefined ? key : fill(value, params);
}

/**
 * Textos que vienen de datos (catálogo, manifiesto): en español, el dato tal cual; en inglés, la
 * entrada del diccionario si la hay y, si no, también el dato.
 */
export function tData(key, data, params) {
  if (current === 'es') return data;
  const value = entry(current, key);
  return value === undefined ? data : fill(value, params);
}

/** Aplica data-i18n y data-i18n-attr dentro de `root` (él incluido) y pone <html lang>. */
export function applyI18n(root = globalThis.document) {
  if (!root?.querySelectorAll) return;
  const html = (root.ownerDocument ?? root).documentElement;
  if (html) html.lang = current;
  const all = (selector) => [...(root.matches?.(selector) ? [root] : []), ...root.querySelectorAll(selector)];
  const known = (key) => (entry(current, key) ?? entry('es', key)) !== undefined;
  // Sin entrada no se toca nada: se queda el texto del HTML.
  for (const node of all('[data-i18n]')) {
    const key = node.getAttribute('data-i18n');
    if (known(key)) node.textContent = t(key);
  }
  for (const node of all('[data-i18n-attr]')) {
    for (const pair of node.getAttribute('data-i18n-attr').split(';')) {
      const [attr, key] = pair.split(':').map((s) => s.trim());
      if (attr && key && known(key)) node.setAttribute(attr, t(key));
    }
  }
}

// --- Fechas y números -------------------------------------------------------------------------

/** 'es-ES' o 'en-GB'. */
export const locale = () => (current === 'en' ? 'en-GB' : 'es-ES'); // i18n-ok

/** `date`: un Date o milisegundos. Las opciones son las de Intl.DateTimeFormat. */
export const formatDate = (date, options) => new Intl.DateTimeFormat(locale(), options).format(date);

export const formatNumber = (n, options) => new Intl.NumberFormat(locale(), options).format(n);

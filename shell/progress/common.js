// Lo que comparten las cuatro secciones de «Tu progreso»: el estado de la ventana, sus elementos y las
// piezas que se repiten (sprites, sellos, fechas, páginas). Aquí no se lee ni se guarda el progreso.

import { renderSeal, SEAL_SIZE } from '../../runner/rival-stamp.js';
import { spindaPixels } from '../../runner/sprite-variant.js';
import { bossName } from '../../runner/rival-variant.js';
import { formatDate, lang, locale, t } from '../../shared/i18n.js';

const $ = (id) => document.getElementById(id);
const runnerBase = new URL('../../runner/', import.meta.url);
export const spriteUrl = (path) => new URL(path, runnerBase).href;

export const ui = {
  openers: document.querySelectorAll('[data-hof-view]'), // los cuatro botones de «Tu progreso»
  modal: $('hof-modal'),
  close: $('hof-close'),
  tabs: $('hof-tabs'),
  side: $('hof-side'),
  views: $('hof-views'),
  title: $('hof-title'),
  note: $('hof-note'),
  warning: $('hof-warning'),
  list: $('hof-list'),
  body: $('hof-body'),
};

/**
 * `tab`: el daily elegido; `filter` (Hall of Fame) y `cabinet` (Logros) pueden ser null, que es «todos»;
 * `all`: si la Pokédex y las Estadísticas enseñan las de todos los jugadores; `seq`: número de pintado, para
 * que una respuesta que llega tarde no pise otra cosa.
 */
export const state = {
  games: [], data: {}, view: 'hof', tab: null, filter: null, cabinet: null, all: { dex: false, stats: false },
  opening: 0, seq: 0, loading: false, loadError: null, loadRetry: null,
};

/** Lo que pone la entrada (hall-of-fame-ui.js). */
export const app = { render: () => {} };

/** El móvil y las ventanas estrechas: menos cromos y fotos por página, y la ficha abajo. */
export const narrow = window.matchMedia('(max-width: 760px)');
/** Pantallas medianas: la vitrina tiene menos columnas. */
export const medium = window.matchMedia('(max-width: 1200px)');
export const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

const dateFmt = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' };
export const shortFmt = { day: 'numeric', month: 'short', year: 'numeric' };
export const plainDate = (date, fmt = shortFmt) => formatDate(new Date(`${date}T12:00:00`), fmt);
export const prettyDate = (date, fmt = dateFmt) => plainDate(date, fmt).toUpperCase();
// Fecha dentro de una frase: en español en minúsculas; en inglés el mes lleva mayúscula.
export const sentenceDate = (date, fmt = shortFmt) => (lang() === 'es' ? plainDate(date, fmt).toLowerCase() : plainDate(date, fmt));
export const sinceText = (since) => (since ? t('estadisticas.since', { date: sentenceDate(since) }) : t('estadisticas.sinceSaved'));

export const num = (n) => new Intl.NumberFormat(locale(), { useGrouping: 'always' }).format(n);

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/** Botón. `key` lo identifica entre un pintado y el siguiente: así no se pierde el foco. */
export function button(className, text, onClick, key = null) {
  const b = el('button', className, text);
  b.type = 'button';
  if (key) b.dataset.k = key;
  b.addEventListener('click', onClick);
  return b;
}

export function picture(path, size, className = '') {
  const img = el('img', className);
  img.loading = 'lazy'; // antes que src: no se pide hasta que se ve
  img.alt = '';
  img.width = size;
  img.height = size;
  img.src = spriteUrl(path);
  return img;
}

/** Imagen del sprite (Spinda con sus manchas se dibuja en un canvas). */
export function spriteNode(mon, scale = 1) {
  const size = 64 * scale;
  if (mon.spinda && mon.reader) {
    const px = spindaPixels(mon.reader, mon.spinda.personality, mon.spinda.shiny);
    if (px) {
      const c = el('canvas', 'hof-sprite');
      c.width = 64; c.height = 64;
      c.style.width = `${size}px`; c.style.height = `${size}px`;
      const ctx = c.getContext('2d');
      const img = ctx.createImageData(64, 64);
      img.data.set(px);
      ctx.putImageData(img, 0, 0);
      c.setAttribute('role', 'img');
      c.setAttribute('aria-label', mon.species);
      return c;
    }
  }
  if (!mon.sprite) return el('span', 'hof-sprite hof-sprite-missing', '?');
  const img = picture(mon.sprite, size, 'hof-sprite');
  img.alt = mon.species;
  return img;
}

/** Miniatura del sello de la variante del rival (la misma placa que la tarjeta, sin girar). */
export function sealThumb(view, scale = 2) {
  const wrap = el('span', 'hof-seal');
  wrap.title = view.label;
  wrap.setAttribute('role', 'img');
  wrap.setAttribute('aria-label', view.label);
  void renderSeal(document, view, spriteUrl).then((canvas) => {
    if (!canvas) { wrap.remove(); return; } // sin todas las imágenes, sin sello
    canvas.className = 'hof-seal-canvas';
    canvas.style.width = `${SEAL_SIZE * scale}px`;
    canvas.style.height = `${SEAL_SIZE * scale}px`;
    wrap.append(canvas);
  }).catch(() => wrap.remove());
  return wrap;
}

export function boss(game) {
  return (bossName(game.boss || game.manifest?.client?.bossLabel) || '').toUpperCase();
}

/** «Cintia», no «CINTIA»: el nombre del rival dentro de una frase. */
export function rivalName(game) {
  const name = boss(game) || game.name;
  return name.charAt(0) + name.slice(1).toLowerCase();
}

export const gameOf = (id) => state.games.find((g) => g.id === id) ?? null;

export function statBox(value, label) {
  const box = el('div', 'hof-stat');
  box.append(el('span', 'hof-stat-value', String(value)), el('span', 'hof-stat-label', label));
  return box;
}

/** Cambia de página o de foto al deslizar el dedo a un lado. */
export function onSwipe(node, go) {
  let from = null;
  node.addEventListener('touchstart', (e) => { from = e.touches.length === 1 ? e.touches[0] : null; }, { passive: true });
  node.addEventListener('touchend', (e) => {
    const to = e.changedTouches[0];
    if (!from || !to) return;
    const dx = to.clientX - from.clientX;
    const dy = to.clientY - from.clientY;
    from = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > 1.5 * Math.abs(dy)) go(dx < 0 ? 1 : -1);
  }, { passive: true });
}

/** « ← Página 2 de 9 → ». `go(±1)`. */
export function pagerNode(page, pages, text, go, key) {
  const box = el('div', 'hof-pager');
  const arrow = (step, sign, label) => {
    const b = button('hof-arrow', sign, () => go(step), `${key}:${step}`);
    b.setAttribute('aria-label', t(label));
    b.disabled = page + step < 0 || page + step >= pages;
    return b;
  };
  const where = el('span', 'hof-page', text);
  where.setAttribute('aria-live', 'polite');
  box.append(arrow(-1, '←', 'estadisticas.prev'), where, arrow(1, '→', 'estadisticas.next'));
  return box;
}

const feet = new Map(); // sprite → parte vacía bajo sus pies (0-1)
function emptyBelow(source) {
  const c = source.tagName === 'CANVAS' ? source : el('canvas');
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (c !== source) { c.width = source.naturalWidth; c.height = source.naturalHeight; ctx.drawImage(source, 0, 0); }
  const { data } = ctx.getImageData(0, 0, c.width, c.height);
  for (let i = data.length - 1; i > 0; i -= 4) if (data[i] > 127) return 1 - (Math.floor(i / 4 / c.width) + 1) / c.height;
  return 0;
}

/** Baja el sprite lo que tenga vacío por debajo, para que pise el suelo (lo usa la hoja de estilos: --feet). */
export function grounded(node) {
  const key = node.src ?? null;
  const set = () => {
    try {
      if (!key || !feet.has(key)) feet.set(key, emptyBelow(node));
      node.style.setProperty('--feet', String(feet.get(key)));
    } catch { /* se queda como está */ }
  };
  if (node.tagName === 'CANVAS') set();
  else if (node.tagName === 'IMG') { if (feet.has(key)) set(); else node.addEventListener('load', set, { once: true }); }
  return node;
}

/** Buscar por nombre o número (en el móvil no hay sitio). */
export function searchNode(className, value, onInput) {
  const label = el('label', className);
  const input = el('input');
  input.type = 'search';
  input.value = value;
  input.placeholder = t('estadisticas.searchHint');
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.addEventListener('input', () => onInput(input.value.trim()));
  // Escape borra lo escrito antes de cerrar la ventana.
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape' && input.value) { e.preventDefault(); e.stopPropagation(); input.value = ''; onInput(''); } });
  label.append(el('span', '', t('estadisticas.search')), input);
  return label;
}

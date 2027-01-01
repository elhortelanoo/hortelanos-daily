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
  opening: 0, seq: 0, loading: false, loadError: null,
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

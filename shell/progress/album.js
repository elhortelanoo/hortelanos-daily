// «Tu álbum»: un cromo por especie del daily. Con borde dorado y estrella, las que han ganado contigo; apagadas,
// las que te salieron sin ganar; las que faltan, su hueco con la silueta y el número.

import { streaksFor } from '../../runner/daily-dex.js';
import { today, currentStreaks } from '../../runner/daily.js';
import { t } from '../../shared/i18n.js';
import { ui, state, el, button, picture, narrow, calm, gameOf, rivalName, num, onSwipe, pagerNode, searchNode, sentenceDate, sinceText } from './common.js';
import { albumOf, filterSlots, freshStickers, goalsOf, pageOf, searchSlots, withStickers, FILTERS } from './album-model.js';
import { idsOf, myDex, namer, number, spriteOf, tint } from './species.js';
import { everyoneLine } from './todos.js';

// Qué cromos de cada daily ya se han visto: estado de la pantalla, no progreso. No se exporta ni se importa.
const STICKERS_KEY = 'hortelano:album:vistos';
const readStickers = () => { try { return localStorage.getItem(STICKERS_KEY); } catch { return null; } };
function saveStickers(text) {
  try { localStorage.setItem(STICKERS_KEY, text); } catch { /* no es progreso */ }
}

const FILTER_TEXT = { mine: 'estadisticas.albumMine', won: 'estadisticas.albumWon', seen: 'estadisticas.albumSeen', missing: 'estadisticas.albumMissing', all: 'estadisticas.albumAll' };

const albums = new Map(); // daily → lo calculado en esta apertura
let view = null; // { game, filter, page, query, picked }

export function reset() { albums.clear(); view = null; }

/** Lo que está boca abajo: sin destapar no se sabe cuál es. */
const hidden = (a) => (a.covered ? a.fresh : new Set());

/** Al salir, los que solo llevaban la etiqueta (eran demasiados para taparlos) ya se han visto, en los dailies mirados. */
export function leave() {
  for (const [id, a] of albums) {
    if (!a.shownOnce || a.covered || !a.fresh.size || !a.whole) continue;
    saveStickers(withStickers(readStickers(), id, [...a.fresh]));
    a.fresh.clear();
  }
}

function load(game) {
  if (albums.has(game.id)) return albums.get(game.id);
  const { shown, dex } = myDex(game);
  const album = albumOf(idsOf(game), dex.entries);
  const nameOf = namer(game);
  for (const s of album.slots) if (s.name) s.name = nameOf(s.id);
  const { fresh, covered, save } = freshStickers(readStickers(), game.id, dex.entries.map((e) => e.id));
  const data = state.data[game.id];
  const whole = !data.blocked && !data.diskError; // con datos a medias no se da nada por visto
  if (save !== null && whole) saveStickers(save);
  const loaded = { ...album, dex, shown, fresh, covered, whole, shownOnce: false };
  albums.set(game.id, loaded);
  return loaded;
}

export function tabInfo(id) {
  const a = load(gameOf(id));
  return { count: a.total ? `${a.seen}/${a.total}` : null, dot: a.fresh.size ? t('estadisticas.albumHasNew') : null };
}

const pageSize = () => (narrow.matches ? 12 : 32);

function current(a) {
  const list = view.query ? searchSlots(a.slots, view.query, hidden(a)) : filterSlots(a.slots, view.filter, a.fresh);
  return { list, ...pageOf(list, view.page, pageSize()) };
}

function stickerArt(slot, size) {
  const path = slot.sprite ?? spriteOf(slot.id);
  return path ? picture(path, size) : el('span', 'alb-noart', '?');
}

function stickerNode(a, slot) {
  const isNew = a.fresh.has(slot.id);
  const covered = isNew && a.covered;
  const b = button(`alb-sticker is-${slot.state}${covered ? ' is-covered' : ''}`, null, () => pick(slot), `dex:${slot.id}`);
  b.dataset.id = String(slot.id);
  b.setAttribute('aria-pressed', String(!covered && view.picked === slot.id));
  const label = t('estadisticas.dexNumber', { id: number(slot.id) });
  if (covered) {
    b.append(el('span', 'alb-back', t('logros.new')));
    b.setAttribute('aria-label', t('estadisticas.albumUncover'));
    return b;
  }
  if (slot.state !== 'missing') tint(b, slot.id);
  b.append(el('span', 'alb-num', number(slot.id)), stickerArt(slot, 64), el('span', 'alb-name', slot.name ?? ''));
  if (isNew) b.append(el('span', 'alb-new', t('logros.new')));
  b.setAttribute('aria-label', slot.state === 'missing' ? t('estadisticas.albumMissingOne', { number: label })
    : `${isNew ? `${t('logros.new')} ` : ''}${slot.name}. ${slot.wins ? t('estadisticas.wonWith', { name: slot.name, n: slot.wins }) : t('estadisticas.neverWon', { name: slot.name })}`);
  return b;
}

/** Elegir un cromo; si estaba boca abajo, se le da la vuelta y ya no es nuevo. */
function pick(slot) {
  const a = load(view.game);
  const opened = a.covered && a.fresh.delete(slot.id);
  if (opened) saveStickers(withStickers(readStickers(), view.game.id, [slot.id]));
  view.picked = slot.id;
  // Solo cambian la ficha y los cromos tocados: el resto de la página ni parpadea ni se mueve.
  ui.list.querySelector('.alb-card-box')?.replaceWith(cardNode(a));
  for (const node of ui.list.querySelectorAll('.alb-sticker')) {
    if (opened && Number(node.dataset.id) === slot.id) {
      const turned = stickerNode(a, slot);
      turned.classList.add('is-turned');
      node.replaceWith(turned);
      turned.focus({ preventScroll: true });
    } else if (!node.classList.contains('is-covered')) node.setAttribute('aria-pressed', String(Number(node.dataset.id) === slot.id));
  }
  if (opened && !a.fresh.size) ui.tabs.querySelector('[aria-selected="true"] .hof-tab-dot')?.remove();
}

/** El cromo elegido, en grande. Se inclina hacia el ratón. */
function cardNode(a) {
  const box = el('div', 'alb-card-box');
  box.setAttribute('aria-live', 'polite');
  const slot = a.slots.find((s) => s.id === view.picked);
  if (!slot) { box.append(el('p', 'alb-empty', t('estadisticas.noTeams', { name: rivalName(view.game) }))); return box; }
  const card = el('div', `alb-card is-${slot.state}`);
  if (slot.state !== 'missing') tint(card, slot.id);
  card.append(el('span', 'alb-num', t('estadisticas.dexNumber', { id: number(slot.id) })));
  if (slot.state === 'won') card.append(el('span', 'alb-star', '★'));
  card.append(stickerArt(slot, narrow.matches ? 112 : 192), el('strong', 'alb-name', slot.name ?? '???'));
  if (!calm.matches) {
    card.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const r = card.getBoundingClientRect();
      card.style.transform = `perspective(700px) rotateY(${((e.clientX - r.left) / r.width - 0.5) * 24}deg) rotateX(${(0.5 - (e.clientY - r.top) / r.height) * 24}deg)`;
    });
    card.addEventListener('pointerleave', () => { card.style.transform = ''; });
  }
  const facts = el('div', 'alb-facts');
  if (slot.state === 'missing') facts.append(el('p', 'alb-line', t('estadisticas.albumNotYet')));
  else {
    const fact = (n, text, className = '') => { const f = el('p', `alb-fact ${className}`); f.append(el('strong', '', num(n)), el('span', '', text)); return f; };
    facts.append(fact(slot.days, t('estadisticas.albumTimes', { n: slot.days })), fact(slot.wins, t('estadisticas.albumWins', { n: slot.wins }), 'is-wins'));
    if (slot.lastWin) facts.append(el('p', 'alb-line', t('estadisticas.albumLastWin', { date: sentenceDate(slot.lastWin) })));
  }
  const all = everyoneLine(view.game.id, slot.id); // solo si ya se ha abierto «La de todos»
  if (all) facts.append(el('p', 'alb-line alb-all', all));
  box.append(card, facts);
  return box;
}

function progressNode(a) {
  const box = el('div', 'alb-progress');
  box.append(el('p', 'alb-count', a.total ? t('estadisticas.albumCount', { seen: num(a.seen), total: num(a.total), won: num(a.won) }) : t('estadisticas.albumCountOnly', { seen: num(a.dex.seen), won: num(a.dex.wonWith) })));
  const { goals, next } = goalsOf(a.total, a.seen);
  if (!goals.length) return box;
  const bar = el('div', 'alb-bar');
  const part = (n, className) => { const s = el('span', className); s.style.width = `${(n / a.total) * 100}%`; return s; };
  bar.append(part(a.seen, 'alb-bar-seen'), part(a.won, 'alb-bar-won'));
  for (const g of goals) {
    const dot = el('span', `alb-goal alb-goal-${g.percent}${g.done ? ' is-done' : ''}`);
    dot.style.left = `${(g.at / a.total) * 100}%`;
    dot.title = t('estadisticas.albumGoal', { percent: g.percent, n: num(g.at) });
    bar.append(dot);
  }
  box.append(bar, el('p', 'alb-next', next ? t('estadisticas.albumNext', { at: num(next.at), n: next.left, left: num(next.left) }) : t('estadisticas.albumFull')));
  return box;
}

function gridNode(a) {
  const box = el('div', 'alb-pages');
  const { page, pages, items } = current(a);
  view.page = page;
  const grid = el('div', 'alb-grid');
  grid.append(...items.map((slot) => stickerNode(a, slot)));
  if (!items.length) grid.append(el('p', 'alb-empty', t(view.query ? 'estadisticas.searchNone' : { mine: 'estadisticas.albumNone', won: 'estadisticas.albumNoneWon', seen: 'estadisticas.albumNoneSeen', missing: 'estadisticas.albumNoneMissing', all: 'estadisticas.albumNone' }[view.filter])));
  onSwipe(grid, turn);
  box.append(grid);
  if (pages > 1) box.append(pagerNode(page, pages, t('estadisticas.page', { page: page + 1, pages }), turn, 'dexpage'));
  return box;
}

function repaintGrid(a, focus = null) {
  ui.list.querySelector('.alb-pages').replaceWith(gridNode(a));
  for (const b of ui.list.querySelectorAll('.alb-filter')) b.setAttribute('aria-pressed', String(!view.query && b.dataset.filter === view.filter));
  if (focus) {
    const next = [...ui.list.querySelectorAll('.hof-arrow')].filter((b) => !b.disabled);
    (next.find((b) => b.dataset.k === focus) ?? next[0])?.focus({ preventScroll: true });
  }
}

function turn(step) {
  const a = load(view.game);
  const { page, pages } = current(a);
  if (page + step < 0 || page + step >= pages) return;
  view.page = page + step;
  const inPager = document.activeElement?.classList.contains('hof-arrow');
  repaintGrid(a, inPager ? `dexpage:${step}` : null);
}

export function key(event) {
  if (!view || (event.key !== 'PageDown' && event.key !== 'PageUp')) return;
  event.preventDefault();
  turn(event.key === 'PageDown' ? 1 : -1);
}

function toolsNode(a) {
  const filters = el('div', 'alb-filters strip');
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', t('estadisticas.albumFilters'));
  for (const f of FILTERS) {
    const b = button('alb-filter', t(FILTER_TEXT[f]), () => {
      Object.assign(view, { filter: f, page: 0, query: '' });
      const input = ui.list.querySelector('.alb-search input');
      if (input) input.value = '';
      repaintGrid(a);
    }, `filter:${f}`);
    b.dataset.filter = f;
    b.setAttribute('aria-pressed', String(!view.query && view.filter === f));
    filters.append(b);
  }
  return filters;
}

export function paint() {
  const game = gameOf(state.tab);
  const a = load(game);
  a.shownOnce = true;
  if (view?.game.id !== game.id) view = { game, filter: 'mine', page: 0, query: '', picked: null };
  if (view.picked === null || !a.slots.some((s) => s.id === view.picked)) view.picked = a.slots.find((s) => s.state !== 'missing' && !hidden(a).has(s.id))?.id ?? null;

  const { shown, dex } = a;
  const best = streaksFor(shown.history, today());
  // La racha actual sale de los contadores, igual que en la pantalla principal del daily; la mejor
  // racha, del historial (cuenta desde su primer día).
  const now = shown.stats ? currentStreaks(shown.stats, today()) : { dayStreak: 0, winStreak: 0 };
  const openNote = shown.provisional ? ` ${t('estadisticas.dexOpen', { date: sentenceDate(shown.provisional) })}` : '';
  ui.note.textContent = `${t('estadisticas.dexNote', { since: sinceText(dex.since ?? best.since) })}${openNote}`;

  const left = el('div', 'alb-left');
  const heading = el('p', 'alb-title', t('estadisticas.dexHeading'));
  heading.setAttribute('aria-hidden', 'true'); // ya es el título de la ventana
  const streaks = el('p', 'alb-streaks', t('estadisticas.albumStreaks', { day: num(now.dayStreak), bestDay: num(best.bestDay), win: num(now.winStreak), bestWin: num(best.bestWin), n: dex.daysWithTeam, teams: num(dex.daysWithTeam) }));
  left.append(heading, cardNode(a), streaks);
  const right = el('div', 'alb-right');
  const top = el('div', 'alb-top');
  top.append(progressNode(a));
  if (!narrow.matches) top.append(searchNode('alb-search', view.query, (q) => { Object.assign(view, { query: q, page: 0 }); repaintGrid(a); }));
  right.append(top, toolsNode(a), gridNode(a));
  const book = el('div', 'alb-book');
  book.append(left, right);
  ui.list.replaceChildren(book);
}

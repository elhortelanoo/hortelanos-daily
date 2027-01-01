// Sección «Logros»: la vitrina. Cada logro es un objeto sobre su peana (bronce, plata, oro o maestro); sin
// conseguir, su silueta con lo que lleva. Las cuentas, en runner/achievement-view.js y vitrina-model.js.

import { achievementsFor, ALL_ACHIEVEMENTS } from '../../runner/achievements.js';
import { daysOf } from '../../runner/history.js';
import { stampsView, newAchievements, noticeText, sinceLabel, stampTitle, stampDetail, TIER_NAMES, NEXT_HIDDEN_TEXT } from '../../runner/achievement-view.js';
import { rivalStampView, renderSeal, SEAL_SIZE } from '../../runner/rival-stamp.js';
import { t } from '../../shared/i18n.js';
import { ui, state, app, el, button, picture, narrow, medium, gameOf, rivalName, spriteUrl, sentenceDate, sinceText } from './common.js';
import { almostThere, cabinetsFor, freshIn, withSeen } from './vitrina-model.js';

// Qué logros ya se habían visto (solo estado de interfaz, no es progreso): para tapar los nuevos.
const SEEN_KEY = 'hortelano:achievements:seen';
const readSeen = () => { try { return localStorage.getItem(SEEN_KEY); } catch { return null; } };
function saveSeen(text) {
  try { localStorage.setItem(SEEN_KEY, text); } catch { /* no es progreso: si no se guarda, no pasa nada */ }
}

let model = null; // { cabinets, fresh, doneKeys, achNotice, since }: se calcula una vez por apertura
const picked = new Map(); // vitrina → objeto elegido

export function reset() { model = null; picked.clear(); }

/** Al salir, lo que solo llevaba la etiqueta (eran demasiados para taparlos) ya se ha visto. */
export function leave() {
  if (!model || model.fresh.covered || !model.fresh.ids.size) return;
  saveSeen(withSeen(readSeen(), model.doneKeys));
  model.fresh.ids.clear();
}

function load() {
  if (model) return model;
  const games = state.games.map((g) => ({ ...g, boss: rivalName(g) }));
  const histories = Object.fromEntries(state.games.map((g) => [g.id, state.data[g.id]?.history]));
  const stamps = stampsView(games, histories, { table: ALL_ACHIEVEMENTS });
  const cabinets = cabinetsFor(stamps, achievementsFor(games, histories), (id) => rivalName(gameOf(id)));
  const days = Object.values(histories).filter(Boolean).flatMap((h) => Object.keys(daysOf(h))).sort();
  const raw = readSeen();
  const fresh = freshIn(cabinets, raw, stamps.doneKeys, days.length > 0);
  // La primera vez solo se guarda con todos los dailies leídos: con alguno bloqueado o sin poder leer del
  // disco, lo calculado está incompleto y no debe contar como «visto».
  if (fresh.save !== null && state.games.every((g) => !state.data[g.id]?.blocked && !state.data[g.id]?.diskError)) saveSeen(fresh.save);
  model = { cabinets, fresh, doneKeys: stamps.doneKeys, achNotice: noticeText(newAchievements(raw, stamps.doneKeys, days.length > 0)), since: days[0] ?? null };
  return model;
}

export function tabInfo(id) {
  const c = load().cabinets.find((x) => x.id === id);
  return c && { count: `${c.done}/${c.total}`, dot: c.cells.some((cell) => model.fresh.ids.has(cell.id)) ? t('logros.hasNew') : null };
}

/** El objeto: del juego, el entrenador o el sello de la variante. */
function objectNode(cell, scale = 1) {
  const box = el('span', 'vit-object');
  const { icon } = cell;
  if (icon.kind === 'seal') {
    const view = icon.day ? rivalStampView(icon.day, gameOf(cell.gameId)?.manifest) : null;
    if (view) {
      void renderSeal(document, view, spriteUrl).then((canvas) => {
        if (!canvas) return; // sin todas las imágenes, sin sello
        canvas.className = 'vit-seal';
        canvas.style.width = `${SEAL_SIZE * 1.5 * scale}px`;
        canvas.style.height = `${SEAL_SIZE * 1.5 * scale}px`;
        box.append(canvas);
      }).catch(() => {});
    }
  } else if (icon.path) box.append(picture(icon.path, (icon.kind === 'item' ? 72 : 96) * scale, `vit-${icon.kind}`));
  return box;
}

const share = (bar) => `${Math.min(100, Math.round((bar.value / bar.target) * 100))}%`;
function barNode(bar, className = 'vit-bar') {
  const box = el('span', className);
  const fill = el('span');
  fill.style.width = share(bar);
  box.append(fill);
  return box;
}

function stand(cell) {
  const base = el('span', `vit-base${cell.tier ? ` vit-${cell.tier}` : ''}`);
  if (!cell.done && cell.bar?.target > 0) base.append(barNode(cell.bar));
  return base;
}

/** Destapa un objeto nuevo y lo da por visto. */
function uncover(cell) {
  saveSeen(withSeen(readSeen(), cell.keys.filter((k) => model.doneKeys.includes(k))));
  model.fresh.ids.delete(cell.id);
}

function choose(cabinet, cell, { jump = false } = {}) {
  const opened = model.fresh.covered && model.fresh.ids.has(cell.id);
  if (opened) uncover(cell);
  picked.set(cabinet, cell.id);
  state.cabinet = cabinet;
  app.render();
  const node = [...ui.list.querySelectorAll('.vit-cell')].find((n) => n.dataset.k === `ach:${cell.id}`);
  if (opened) node?.classList.add('is-uncovered');
  if (jump) { node?.scrollIntoView({ block: 'nearest' }); node?.focus({ preventScroll: true }); }
}

function cellNode(cabinet, cell, selected) {
  const isNew = model.fresh.ids.has(cell.id);
  const covered = isNew && model.fresh.covered;
  const b = button(`vit-cell${cell.done ? ' is-done' : ''}${covered ? ' is-covered' : ''}`, null, () => choose(cabinet, cell), `ach:${cell.id}`);
  b.dataset.family = cell.family;
  if (!covered) b.title = stampTitle(cell);
  b.setAttribute('aria-pressed', String(selected));
  if (isNew) b.append(el('span', 'vit-new', t('logros.new')));
  b.append(objectNode(cell), stand(cell), el('span', 'vit-label', cell.label));
  if (covered) b.setAttribute('aria-label', t('logros.uncover', { name: cell.name }));
  return b;
}

function cabinetNode(cabinet, current) {
  const box = el('div', `vit-cabinet${cabinet.id ? '' : ' vit-cabinet-general'}`);
  const grid = el('div', 'vit-shelves');
  const cols = narrow.matches ? 3 : (cabinet.id ? 5 : 7) - (medium.matches ? (cabinet.id ? 1 : 2) : 0);
  grid.style.setProperty('--cols', String(cols));
  for (const cell of cabinet.cells) grid.append(cellNode(cabinet.id, cell, cell === current));
  // La última balda, hasta el final.
  for (let i = cabinet.cells.length; i % cols; i += 1) grid.append(el('span', 'vit-cell vit-cell-empty'));
  box.append(grid);
  return box;
}

function detailNode(cell) {
  const d = stampDetail(cell);
  const box = el('section', 'vit-detail');
  box.setAttribute('aria-live', 'polite');
  const show = el('div', `vit-show${cell.done ? ' is-done' : ''}`);
  show.append(objectNode(cell, narrow.matches ? 1 : 1.75), el('span', `vit-base${cell.tier ? ` vit-${cell.tier}` : ''}`));
  const text = el('div', 'vit-text');
  text.append(el('h3', 'vit-name', d.name), el('p', 'vit-desc', d.desc));
  const when = d.date ? sentenceDate(d.date) : null;
  if (d.done) {
    const tier = cell.tiers.length ? TIER_NAMES[cell.tier] : t('logros.unlocked');
    text.append(el('p', `vit-status vit-text-${cell.tier}`, when ? `${tier} · ${when}` : tier));
  } else text.append(el('p', 'vit-status', t('logros.locked')));
  if (cell.nextHidden) text.append(el('p', 'vit-next', NEXT_HIDDEN_TEXT));
  else if (cell.bar?.target > 0 && cell.bar.value < cell.bar.target) {
    const row = el('p', 'vit-left');
    row.append(el('span', '', t('logros.ofTotal', cell.bar)), el('strong', '', t('logros.left', { n: cell.bar.target - cell.bar.value })));
    text.append(row, barNode(cell.bar, 'vit-bar vit-bar-big'));
  }
  if (cell.parts) text.append(levels(cell.parts.map((g) => ({ text: rivalName(gameOf(g.id)), done: g.done, date: g.date, tier: 'gold' }))));
  else if (d.levels.length) text.append(levels(d.levels.map((l, i) => ({ ...l, text: l.text.replace(t('logros.levelDone'), ''), date: cell.tiers[i].date }))));
  if (cell.since) text.append(el('p', 'vit-since', sinceLabel(cell.since)));
  box.append(show, text);
  return box;
}

function levels(list) {
  const ul = el('ul', 'vit-levels');
  for (const l of list) {
    const li = el('li', l.done ? 'is-done' : '');
    li.append(el('span', `vit-dot vit-${l.tier}`), el('span', '', l.text));
    if (l.done) li.append(el('span', 'vit-when', l.date ? sentenceDate(l.date) : t('logros.unlocked')));
    ul.append(li);
  }
  return ul;
}

function totalNode(cabinets) {
  const cells = cabinets.flatMap((c) => c.cells);
  const done = cells.filter((c) => c.done).length;
  const box = el('div', 'vit-total');
  const row = el('p', 'vit-total-row');
  row.append(el('strong', '', t('logros.objects', { done, total: cells.length })));
  for (const tier of ['master', 'gold', 'silver', 'bronze']) {
    const n = cells.filter((c) => c.tier === tier).length;
    if (!n) continue;
    const s = el('span', `vit-count vit-text-${tier}`, String(n));
    s.title = TIER_NAMES[tier];
    s.setAttribute('aria-label', `${TIER_NAMES[tier]}: ${n}`);
    s.setAttribute('role', 'img');
    row.append(s);
  }
  box.append(row, barNode({ value: done, target: cells.length || 1 }, 'vit-bar vit-bar-total'));
  return box;
}

function soonNode(cabinets) {
  const list = almostThere(cabinets);
  if (!list.length) return null;
  const box = el('section', 'vit-soon');
  box.append(el('h3', '', t('logros.soon')));
  for (const { cabinet, cell } of list) {
    const b = button('vit-soon-row', null, () => choose(cabinet, cell, { jump: true }), `soon:${cell.id}`);
    const mid = el('span', 'vit-soon-mid');
    mid.append(el('span', '', cell.name), barNode(cell.bar));
    b.append(objectNode(cell, 0.5), mid, el('span', 'vit-soon-n', t('logros.ofTotal', cell.bar)));
    box.append(b);
  }
  return box;
}

export function paint() {
  const { cabinets, achNotice, since } = load();
  ui.note.textContent = t('logros.note', { since: sinceText(since) });
  const cabinet = cabinets.find((c) => c.id === state.cabinet) ?? cabinets[0];
  const current = cabinet.cells.find((c) => c.id === picked.get(cabinet.id))
    ?? cabinet.cells.find((c) => c.done && !model.fresh.ids.has(c.id)) ?? cabinet.cells.find((c) => !c.done) ?? null;
  const left = el('div', 'vit-main');
  if (achNotice) left.append(el('p', 'vit-notice', achNotice));
  left.append(cabinetNode(cabinet, current));
  const side = el('div', 'vit-side');
  side.append(...[totalNode(cabinets), current && detailNode(current), soonNode(cabinets)].filter(Boolean));
  const box = el('div', 'vit');
  box.append(left, side);
  ui.list.replaceChildren(box);
}

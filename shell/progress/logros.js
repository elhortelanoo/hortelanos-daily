// Sección «Logros»: la rejilla de sellos y las tarjetas de arriba (runner/achievement-view.js).
import { achievementsFor, ALL_ACHIEVEMENTS } from '../../runner/achievements.js';
import { daysOf } from '../../runner/history.js';
import { stampsView, newAchievements, noticeText, sinceLabel, stampTitle, stampDetail, TIER_NAMES, HIDDEN_LABEL, NEXT_HIDDEN_TEXT } from '../../runner/achievement-view.js';
import { rivalStampView, renderSeal, SEAL_SIZE } from '../../runner/rival-stamp.js';
import { t } from '../../shared/i18n.js';
import { ui, state, el, boss, spriteUrl, prettyDate, shortFmt, sentenceDate, sinceText } from './common.js';

// Qué logros ya se habían visto (solo estado de interfaz, no es progreso): para avisar de los nuevos.
const SEEN_KEY = 'hortelano:achievements:seen';
let achNotice;

/** Aviso de logros nuevos: se calcula una vez por apertura de la ventana y se repinta igual. */
function achievementsNotice(doneKeys, hasHistory, complete) {
  if (achNotice !== undefined) return achNotice;
  let raw = null;
  try { raw = localStorage.getItem(SEEN_KEY); } catch { /* sin almacenamiento: como la primera vez */ }
  const res = newAchievements(raw, doneKeys, hasHistory);
  achNotice = noticeText(res);
  // Solo se guarda con todos los dailies leídos: con alguno bloqueado o sin poder leer del disco,
  // lo calculado está incompleto y no debe contar como «visto».
  if (res.nextSeen !== null && complete) {
    try { localStorage.setItem(SEEN_KEY, res.nextSeen); } catch { /* no es progreso: si no se guarda, no pasa nada */ }
  }
  return achNotice;
}

/** Icono de 48×48 de una celda: objeto (×2), entrenador (64×64 recortado) o sello (45×45 a ×1). */
function stampIcon(cell, game) {
  const box = el('div', 'ach-icon');
  const icon = cell.icon;
  if (icon.kind === 'seal') {
    const view = icon.day ? rivalStampView(icon.day, game?.manifest) : null;
    if (view) {
      void renderSeal(document, view, spriteUrl).then((canvas) => {
        if (!canvas) return; // sin todas las imágenes, sin sello
        canvas.className = 'ach-img ach-img-seal';
        canvas.style.width = `${SEAL_SIZE}px`;
        canvas.style.height = `${SEAL_SIZE}px`;
        box.append(canvas);
      }).catch(() => {});
    }
  } else if (icon.path) {
    const img = el('img', `ach-img ach-img-${icon.kind}`);
    img.src = spriteUrl(icon.path);
    img.alt = '';
    img.loading = 'lazy';
    if (icon.kind === 'item') { img.width = 48; img.height = 48; } else { img.width = 64; img.height = 64; }
    box.append(img);
  }
  return box;
}

// ——— Táctil: un toque en un sello abre un panel con su descripción y sus niveles ———
// (el tooltip `title` del ratón no existe con el dedo). Solo se crea con pointer: coarse; en escritorio
// la rejilla no cambia. Se cierra con la ✕, tocando fuera, con «atrás» del sistema (Escape) o al cambiar de vista.
const touchQuery = window.matchMedia('(pointer: coarse)');
let sheet = null; // { root, title, desc, status, levels, close }
let sheetOpener = null;

function ensureSheet() {
  if (sheet) return sheet;
  const host = ui.modal.querySelector('.hof-window');
  const root = el('div', 'ach-sheet');
  root.hidden = true;
  const card = el('div', 'ach-sheet-card');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-labelledby', 'ach-sheet-title');
  const head = el('div', 'ach-sheet-head');
  const title = el('h3', 'ach-sheet-title');
  title.id = 'ach-sheet-title';
  const close = el('button', 'hof-button ach-sheet-close', '✕');
  close.type = 'button';
  close.setAttribute('aria-label', t('logros.close'));
  head.append(title, close);
  const desc = el('p', 'ach-sheet-desc');
  const status = el('p', 'ach-sheet-status');
  const levels = el('ul', 'ach-sheet-levels');
  card.append(head, desc, status, levels);
  root.append(card);
  host.append(root);
  close.addEventListener('click', () => closeSheet());
  root.addEventListener('click', (e) => { if (e.target === root) closeSheet(); }); // tocar fuera del panel
  sheet = { root, title, desc, status, levels, close };
  return sheet;
}

function openSheet(cell, opener) {
  const d = stampDetail(cell);
  const sh = ensureSheet();
  sh.title.textContent = d.name;
  sh.desc.textContent = d.desc;
  sh.desc.hidden = !d.desc;
  sh.status.textContent = d.done
    ? (d.date ? t('logros.unlockedOn', { date: prettyDate(d.date, shortFmt) }) : t('logros.unlocked'))
    : d.progress ?? t('logros.locked');
  sh.levels.replaceChildren(...d.levels.map((l) => el('li', `ach-sheet-level ach-tier-${l.tier}${l.done ? ' ach-sheet-level-done' : ''}`, l.text)));
  sh.levels.hidden = d.levels.length === 0;
  sheetOpener = opener;
  sh.root.hidden = false;
  sh.close.focus({ preventScroll: true });
}

function closeSheet() {
  if (!sheet || sheet.root.hidden) return false;
  sheet.root.hidden = true;
  const back = sheetOpener;
  sheetOpener = null;
  if (back?.isConnected) back.focus({ preventScroll: true });
  return true;
}

function makeTappable(c, cell) {
  c.classList.add('ach-tappable');
  c.tabIndex = 0;
  c.setAttribute('role', 'button');
  c.setAttribute('aria-haspopup', 'dialog');
  c.setAttribute('aria-label', cell.name);
  c.addEventListener('click', () => openSheet(cell, c));
  c.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSheet(cell, c); }
  });
}

function stampCell(cell, game) {
  const c = el('section', `ach-cell${cell.done ? ' ach-done' : ''}${cell.tier ? ` ach-tier-${cell.tier}` : ''}`);
  c.title = stampTitle(cell); // tooltip del ratón (igual que siempre)
  if (touchQuery.matches) makeTappable(c, cell); // táctil: no hay tooltip, así que un toque abre el panel
  c.dataset.family = cell.family;
  c.append(stampIcon(cell, game), el('span', 'ach-name', cell.name));
  if (cell.done) {
    if (cell.date) c.append(el('span', 'ach-date', prettyDate(cell.date, shortFmt)));
  } else if (cell.nextHidden) {
    c.append(el('span', 'ach-next', NEXT_HIDDEN_TEXT));
  } else if (cell.bar && cell.bar.target > 0) {
    const bar = el('span', 'ach-bar');
    const fill = el('span', 'ach-bar-fill');
    fill.style.width = `${Math.min(100, Math.round((cell.bar.value / cell.bar.target) * 100))}%`;
    bar.append(fill, el('span', 'ach-bar-text', `${cell.bar.value}/${cell.bar.target}`));
    c.append(bar);
  }
  if (cell.tiers.length) {
    const pips = el('span', 'ach-pips');
    for (const t of cell.tiers) {
      const p = el('span', `ach-pip ach-pip-${t.tier}${t.done ? ' ach-pip-done' : ''}`, t.n == null ? HIDDEN_LABEL : '');
      p.title = `${TIER_NAMES[t.tier]}: ${t.n == null ? HIDDEN_LABEL : t.n}`;
      pips.append(p);
    }
    c.append(pips);
  }
  if (cell.since) c.append(el('span', 'ach-since', sinceLabel(cell.since)));
  return c;
}

/** Rejilla de sellos bajo las tarjetas: una sección global y una por daily. */
function renderStamps(stamps) {
  for (const sec of stamps.sections) {
    if (!sec.cells.length) continue;
    const game = state.games.find((g) => g.id === sec.id);
    ui.list.append(el('h3', 'ach-section-title', sec.title.toUpperCase()));
    const grid = el('div', 'ach-grid');
    for (const cell of sec.cells) grid.append(stampCell(cell, game));
    ui.list.append(grid);
  }
}

function renderAchievements() {
  const histories = Object.fromEntries(state.games.map((g) => [g.id, state.data[g.id]?.history]));
  const ach = achievementsFor(state.games.map((g) => ({ ...g, boss: boss(g) })), histories);
  const sinces = state.games.map((g) => state.data[g.id]?.history).filter(Boolean)
    .flatMap((h) => Object.keys(daysOf(h))).sort();
  ui.note.textContent = t('logros.note', { since: sinceText(sinces[0] ?? null) });
    ui.list.replaceChildren();
  const stamps = stampsView(state.games.map((g) => ({ ...g, boss: boss(g) })), histories, { table: ALL_ACHIEVEMENTS });
  const hasHistory = Object.values(histories).some((h) => Object.keys(daysOf(h)).length > 0);
  const newText = achievementsNotice(stamps.doneKeys, hasHistory, state.games.every((g) => !state.data[g.id]?.blocked && !state.data[g.id]?.diskError));
  if (newText) ui.list.append(el('p', 'hof-ach-new', newText));
  const card = (title, desc, done, extra) => {
    const c = el('section', `hof-ach${done ? ' hof-ach-done' : ''}`);
    const head = el('div', 'hof-ach-head');
    head.append(el('span', 'hof-ach-mark', done ? '★' : '☆'), el('span', 'hof-ach-title', title));
    c.append(head, el('p', 'hof-ach-desc', desc));
    if (extra) c.append(extra);
    return c;
  };
  const chips = (items) => {
    const row = el('div', 'hof-ach-chips');
    for (const it of items) {
      const chip = el('span', `hof-ach-chip${it.done ? ' hof-ach-chip-done' : ''}`, it.done ? `✓ ${it.label} · ${prettyDate(it.date, shortFmt)}` : `· ${it.label}`);
      row.append(chip);
    }
    return row;
  };
  const c = ach.complete;
  ui.list.append(card(
    t('logros.completeTitle', { beaten: c.beaten, total: c.total }),
    c.done ? t('logros.completeDone', { date: sentenceDate(c.date) }) : t('logros.completeTodo'),
    c.done,
    chips(c.games.map((g) => ({ label: g.name.toUpperCase(), done: g.done, date: g.date }))),
  ));
  const firsts = ach.firstTry;
  ui.list.append(card(
    t('logros.firstTryTitle', { done: firsts.filter((f) => f.done).length, total: firsts.length }),
    t('logros.firstTryDesc'),
    firsts.length > 0 && firsts.every((f) => f.done),
    chips(firsts.map((f) => ({ label: (f.boss || f.name).toUpperCase(), done: f.done, date: f.date }))),
  ));
  // Logros ocultos: solo existen en la lista una vez conseguidos (ni marcador ni pistas antes).
  for (const sec of ach.secret) {
    const icon = sec.stamp?.parts?.[0] ? el('img', 'hof-ach-icon') : null;
    if (icon) { icon.src = spriteUrl(sec.stamp.parts[0].path); icon.width = 64; icon.height = 64; icon.alt = ''; }
    ui.list.append(card(sec.title, `${sec.desc} (${prettyDate(sec.date, shortFmt)})`, true, icon));
  }
  renderStamps(stamps);
}

/** Al abrir la ventana: el aviso de logros nuevos se calcula una vez por apertura. */
export function reset() { achNotice = undefined; }
export const leave = () => { closeSheet(); };
export const cancel = () => closeSheet();
export const paint = renderAchievements;

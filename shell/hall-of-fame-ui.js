// Pantalla «Hall of Fame» del menú (paso 10a): una pestaña por daily del catálogo, con las
// victorias del historial (la más reciente primero), su equipo en sprites frontales y la
// primera victoria contra cada jefe marcada. Cada ficha se abre en grande y desde ahí se
// genera la tarjeta para compartir (runner/share-card.js). Solo victorias.

import { isDesktop, whenDesktopReady, loadPlayerStats, savePlayerStats, errorText, createNamesDiskStore } from './desktop.js';
import { loadInstagram } from '../shared/player-profile.js';
import { hallOfFame, readWarnings } from '../runner/hall-of-fame.js';
import { cardModel, renderShareCard, downloadCard, darkenColor, CARD_W, CARD_H } from '../runner/share-card.js';
import { hofRoomFor, ROOM_SCALE } from '../runner/hof-backgrounds.js';
import { trainerPicFor } from '../runner/trainer-pics.js';
import { renderSeal, SEAL_SIZE } from '../runner/rival-stamp.js';
import { dexFor, streaksFor, withPendingDay } from '../runner/daily-dex.js';
import { achievementsFor } from '../runner/achievements.js';
import { daysOf } from '../runner/history.js';
import { stampsView, newAchievements, noticeText, sinceLabel, stampTitle, stampDetail, TIER_NAMES, HIDDEN_LABEL, NEXT_HIDDEN_TEXT } from '../runner/achievement-view.js';
import { rivalStampView } from '../runner/rival-stamp.js';
import { today, currentStreaks } from '../runner/daily.js';
import { spindaPixels } from '../runner/sprite-variant.js';
import { createProgressStore, gamesFromCatalog } from './progress-store.js';
import { isPackV2 } from '../runner/pack-v2.js';
import { loadPackV2 } from '../runner/pack-loader.js';
import { prefetchNames, useNamesDisk } from '../runner/names-cache.js';

const $ = (id) => document.getElementById(id);
const runnerBase = new URL('../runner/', import.meta.url);
const spriteUrl = (path) => new URL(path, runnerBase).href;

const ui = {
  open: $('hof-open'),
  modal: $('hof-modal'),
  close: $('hof-close'),
  tabs: $('hof-tabs'),
  views: $('hof-views'),
  title: $('hof-title'),
  note: $('hof-note'),
  warning: $('hof-warning'),
  list: $('hof-list'),
  detail: $('hof-detail'),
};

let getCatalog = () => [];
let state = { games: [], data: {}, tab: null, entry: null, view: 'hof', achNotice: undefined, loading: false, loadError: null };
// Cada apertura tiene su número: una carga que termina después de otra apertura no pinta nada.
let openSeq = 0;

// Qué logros ya se habían visto (solo estado de interfaz, no es progreso): para avisar de los nuevos.
const SEEN_KEY = 'hortelano:achievements:seen';

const dateFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const shortFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
const prettyDate = (date, fmt = dateFmt) => fmt.format(new Date(`${date}T12:00:00`)).toUpperCase();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

async function store() {
  await whenDesktopReady(800);
  return createProgressStore({ disk: isDesktop() ? { load: loadPlayerStats, save: savePlayerStats } : null });
}

/** Imagen del sprite (Spinda con sus manchas se dibuja en un canvas). */
function spriteNode(mon, scale = 1) {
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
  const img = el('img', 'hof-sprite');
  img.src = spriteUrl(mon.sprite);
  img.width = size; img.height = size;
  img.alt = mon.species;
  img.loading = 'lazy';
  return img;
}

/** Miniatura del sello de la variante del rival (la misma placa que la tarjeta, sin girar). */
function sealThumb(view) {
  const wrap = el('span', 'hof-seal');
  wrap.title = view.label;
  wrap.setAttribute('role', 'img');
  wrap.setAttribute('aria-label', view.label);
  void renderSeal(document, view, spriteUrl).then((canvas) => {
    if (!canvas) { wrap.remove(); return; } // sin todas las imágenes, sin sello
    canvas.className = 'hof-seal-canvas';
    canvas.style.width = `${SEAL_SIZE * 2}px`;
    canvas.style.height = `${SEAL_SIZE * 2}px`;
    wrap.append(canvas);
  }).catch(() => wrap.remove());
  return wrap;
}

function boss(game) {
  return (game.boss || game.manifest?.client?.bossLabel || '').toUpperCase();
}

function renderTabs() {
  ui.tabs.replaceChildren();
  for (const g of state.games) {
    const b = el('button', 'hof-tab', g.name);
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(g.id === state.tab));
    b.addEventListener('click', () => { state.tab = g.id; state.entry = null; render(); });
    ui.tabs.append(b);
  }
}

function renderNote(hof) {
  const parts = [];
  parts.push(hof.since
    ? `Solo cuentan las victorias desde el ${prettyDate(hof.since, shortFmt).toLowerCase()}, cuando el launcher empezó a guardar el equipo de cada día.`
    : 'Solo cuentan las victorias desde que el launcher guarda el equipo de cada día.');
  if (hof.withoutTeam > 0) {
    parts.push(`Tus contadores suman ${hof.countedWins} ${hof.countedWins === 1 ? 'victoria' : 'victorias'}: ${hof.withoutTeam === 1 ? 'la que no sale aquí no tiene' : `las ${hof.withoutTeam} que no salen aquí no tienen`} equipo registrado.`);
  }
  ui.note.textContent = parts.join(' ');
}

function renderList(game, hof) {
  ui.list.replaceChildren();
  ui.list.hidden = false;
  ui.detail.hidden = true;
  if (!hof.entries.length) {
    ui.list.append(el('p', 'hof-empty', `Aún no hay victorias contra ${boss(game) || game.name} con equipo guardado.`));
    return;
  }
  for (const entry of hof.entries) {
    const row = el('button', 'hof-entry');
    row.type = 'button';
    const head = el('div', 'hof-entry-head');
    head.append(el('span', 'hof-entry-date', prettyDate(entry.date)));
    if (entry.firstWin) head.append(el('span', 'hof-badge', `1.ª VICTORIA CONTRA ${boss(game)}`));
    if (entry.rival) head.append(sealThumb(entry.rival));
    row.append(head);
    const team = el('div', 'hof-entry-team');
    if (entry.team) for (const mon of entry.team) team.append(spriteNode(mon, 1));
    else team.append(el('span', 'hof-empty', 'Sin equipo registrado'));
    row.append(team);
    row.addEventListener('click', () => { state.entry = entry; render(); });
    ui.list.append(row);
  }
}

function renderDetail(game, entry) {
  ui.list.hidden = true;
  ui.detail.hidden = false;
  ui.detail.replaceChildren();
  const bar = el('div', 'hof-detail-bar');
  const back = el('button', 'hof-button', '◀ VOLVER');
  back.type = 'button';
  back.addEventListener('click', () => { state.entry = null; render(); });
  bar.append(back);
  const title = el('div', 'hof-detail-title');
  const pic = trainerPicFor(game.id);
  if (pic) {
    const img = el('img', 'hof-trainer');
    img.src = spriteUrl(pic);
    img.alt = boss(game);
    img.width = 64;
    img.height = 64;
    title.append(img);
  }
  title.append(el('span', 'hof-entry-date', prettyDate(entry.date)));
  if (entry.firstWin) title.append(el('span', 'hof-badge', `1.ª VICTORIA CONTRA ${boss(game)}`));
  bar.append(title);
  ui.detail.append(bar);

  const grid = el('div', 'hof-team');
  for (const mon of entry.team || []) {
    const card = el('section', 'hof-mon');
    card.append(spriteNode(mon, 2));
    const info = el('div', 'hof-mon-info');
    const name = el('h3', 'hof-mon-name', mon.species);
    info.append(name);
    info.append(el('p', 'hof-mon-level', Number.isInteger(mon.level) ? `Nv. ${mon.level}` : 'Nv. ?'));
    info.append(el('p', 'hof-mon-item', mon.item === false ? 'Sin objeto' : (mon.item || 'Objeto desconocido')));
    const moves = el('ul', 'hof-mon-moves');
    const list = mon.moves || [];
    for (let i = 0; i < 4; i += 1) moves.append(el('li', null, list[i] || '—'));
    info.append(moves);
    card.append(info);
    grid.append(card);
  }
  ui.detail.append(grid);

  const share = el('div', 'hof-share');
  const make = el('button', 'hof-button hof-button-primary', 'TARJETA PARA COMPARTIR');
  make.type = 'button';
  const status = el('p', 'hof-share-status');
  status.setAttribute('role', 'status');
  const preview = el('div', 'hof-share-preview');
  make.addEventListener('click', () => void showCard(game, entry, preview, status, make));
  share.append(make, status, preview);
  ui.detail.append(share);
}

async function showCard(game, entry, preview, status, button) {
  const model = cardModel(entry, { game: { id: game.id, name: game.name, boss: boss(game) }, instagram: loadInstagram() });
  if (!model) { status.textContent = 'Esta victoria no tiene equipo guardado.'; return; }
  button.disabled = true;
  status.textContent = 'Dibujando…';
  try {
    const canvas = await renderShareCard(model, { doc: document, resolveUrl: spriteUrl });
    canvas.className = 'hof-card-canvas';
    canvas.style.width = `${CARD_W}px`;
    canvas.style.height = `${CARD_H}px`;
    const save = el('button', 'hof-button hof-button-primary', 'GUARDAR PNG');
    save.type = 'button';
    save.addEventListener('click', async () => {
      try {
        await downloadCard(canvas, model.filename);
        status.textContent = `Guardada: ${model.filename}${isDesktop() ? ' (en Descargas)' : ''}.`;
      } catch (err) {
        status.textContent = `No se pudo guardar: ${errorText(err)}`;
      }
    });
    preview.replaceChildren(canvas, save);
    status.textContent = '';
  } catch (err) {
    status.textContent = `No se pudo dibujar la tarjeta: ${errorText(err)}`;
  } finally {
    button.disabled = false;
  }
}

// Sala del Hall of Fame del juego, oscurecida igual que en la tarjeta (colores de 5 bits).
const roomUrls = new Map();
function roomUrl(room) {
  if (!roomUrls.has(room.key)) {
    roomUrls.set(room.key, new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, c.width, c.height);
        for (let i = 0; i < data.data.length; i += 4) {
          const [r, g, b] = darkenColor([data.data[i], data.data[i + 1], data.data[i + 2]]);
          data.data[i] = r; data.data[i + 1] = g; data.data[i + 2] = b;
        }
        ctx.putImageData(data, 0, 0);
        resolve(c.toDataURL('image/png'));
      };
      img.onerror = () => { roomUrls.delete(room.key); resolve(null); }; // se reintenta la próxima vez
      img.src = spriteUrl(room.path);
    }));
  }
  return roomUrls.get(room.key);
}

async function renderBackground(game) {
  const body = ui.list.closest('.hof-body');
  if (!body) return;
  const room = game ? hofRoomFor(game.id) : null;
  const url = room ? await roomUrl(room) : null;
  if ((state.view === 'ach' ? null : state.tab) !== (game?.id ?? null)) return; // cambió mientras cargaba
  body.classList.toggle('hof-body-room', Boolean(url));
  body.style.backgroundImage = url ? `url("${url}")` : '';
  body.style.backgroundSize = room ? `${room.width * ROOM_SCALE * 2}px ${room.height * ROOM_SCALE * 2}px` : '';
}

const VIEW_TITLES = { hof: 'HALL OF FAME', dex: 'POKÉDEX', ach: 'LOGROS' };

function renderViews() {
  for (const b of ui.views.querySelectorAll('.hof-view')) {
    b.setAttribute('aria-selected', String(b.dataset.view === state.view));
  }
  ui.title.textContent = VIEW_TITLES[state.view];
  ui.tabs.hidden = state.view === 'ach';
}

const sinceText = (since) => (since ? `desde el ${prettyDate(since, shortFmt).toLowerCase()}` : 'desde que el launcher guarda el historial');

function statBox(value, label) {
  const box = el('div', 'hof-stat');
  box.append(el('span', 'hof-stat-value', String(value)), el('span', 'hof-stat-label', label));
  return box;
}

function renderDex(game) {
  const data = state.data[game.id];
  // Un combate empezado y sin cerrar (abandonado, aún sin volver a entrar en el daily) cuenta aquí
  // como día jugado con su equipo, sin resultado. Solo para mostrar: no se escribe nada.
  const shown = withPendingDay(data.history, data.stats);
  const dex = dexFor(shown.history, game.manifest);
  const best = streaksFor(shown.history, today());
  // La racha actual sale de los contadores, igual que en la pantalla principal del daily; la mejor
  // racha, del historial (cuenta desde su primer día).
  const now = shown.stats ? currentStreaks(shown.stats, today()) : { dayStreak: 0, winStreak: 0 };
  const openNote = shown.provisional ? ` El combate del ${prettyDate(shown.provisional, shortFmt).toLowerCase()} sigue sin cerrar: cuenta como día jugado, sin resultado, hasta que vuelvas a entrar en el daily.` : '';
  ui.note.textContent = `Tu Pokédex y tus mejores rachas cuentan ${sinceText(dex.since ?? best.since)}, cuando el launcher empezó a guardar el historial de cada día. Lo que jugaste antes no sale aquí. La racha actual sale de tus contadores, como en la pantalla del daily.${openNote}`;
  ui.detail.hidden = true;
  ui.list.hidden = false;
  ui.list.replaceChildren();
  const since = best.since ? ` (DESDE EL ${prettyDate(best.since, shortFmt)})` : '';
  const stats = el('div', 'hof-stats');
  stats.append(
    statBox(now.dayStreak, 'RACHA DE DÍAS'),
    statBox(best.bestDay, `MEJOR RACHA DE DÍAS${since}`),
    statBox(now.winStreak, 'VICTORIAS SEGUIDAS'),
    statBox(best.bestWin, `MEJOR RACHA DE VICTORIAS${since}`),
  );
  ui.list.append(stats);
  if (!dex.entries.length) {
    ui.list.append(el('p', 'hof-empty', `Aún no hay equipos guardados de ${game.name}.`));
    return;
  }
  ui.list.append(el('p', 'hof-dex-summary', `${dex.seen} ${dex.seen === 1 ? 'ESPECIE' : 'ESPECIES'} EN TUS EQUIPOS · ${dex.wonWith} CON VICTORIA · ${dex.daysWithTeam} ${dex.daysWithTeam === 1 ? 'DÍA' : 'DÍAS'} CON EQUIPO`));
  const grid = el('div', 'hof-dex');
  for (const e of dex.entries) {
    const card = el('div', `hof-dex-card${e.wins ? '' : ' hof-dex-card-nowin'}`);
    card.title = e.wins ? `Ganaste con ${e.name} ${e.wins} ${e.wins === 1 ? 'vez' : 'veces'}` : `Aún no has ganado con ${e.name}`;
    if (e.sprite) {
      const img = el('img', 'hof-dex-sprite');
      img.src = spriteUrl(e.sprite);
      img.alt = '';
      img.width = 64;
      img.height = 64;
      card.append(img);
    }
    card.append(el('span', 'hof-dex-num', `Nº ${String(e.id).padStart(3, '0')}`));
    card.append(el('span', 'hof-dex-name', e.name || `#${e.id}`));
    const counts = el('span', 'hof-dex-counts');
    counts.append(el('span', '', `×${e.days}`), el('span', e.wins ? 'hof-dex-wins' : 'hof-dex-nowins', `★${e.wins}`));
    card.append(counts);
    grid.append(card);
  }
  ui.list.append(grid);
}

/** Aviso de logros nuevos: se calcula una vez por apertura de la ventana y se repinta igual. */
function achievementsNotice(doneKeys, hasHistory, complete) {
  if (state.achNotice !== undefined) return state.achNotice;
  let raw = null;
  try { raw = localStorage.getItem(SEEN_KEY); } catch { /* sin almacenamiento: como la primera vez */ }
  const res = newAchievements(raw, doneKeys, hasHistory);
  state.achNotice = noticeText(res);
  // Solo se guarda con todos los dailies leídos: con alguno bloqueado o sin poder leer del disco,
  // lo calculado está incompleto y no debe contar como «visto».
  if (res.nextSeen !== null && complete) {
    try { localStorage.setItem(SEEN_KEY, res.nextSeen); } catch { /* no es progreso: si no se guarda, no pasa nada */ }
  }
  return state.achNotice;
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
  close.setAttribute('aria-label', 'Cerrar');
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
  sh.status.textContent = d.done ? `Conseguido${d.date ? ` el ${prettyDate(d.date, shortFmt)}` : ''}` : d.progress ?? 'Sin conseguir';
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
  ui.note.textContent = `Los logros se calculan con tu historial: cuentan ${sinceText(sinces[0] ?? null)}, cuando el launcher empezó a guardarlo.`;
  ui.detail.hidden = true;
  ui.list.hidden = false;
  ui.list.replaceChildren();
  const stamps = stampsView(state.games.map((g) => ({ ...g, boss: boss(g) })), histories);
  const hasHistory = Object.values(histories).some((h) => Object.keys(daysOf(h)).length > 0);
  const notice = achievementsNotice(stamps.doneKeys, hasHistory, state.games.every((g) => !state.data[g.id]?.blocked && !state.data[g.id]?.diskError));
  if (notice) ui.list.append(el('p', 'hof-ach-new', notice));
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
    `COMPLETAR TODOS LOS DAILIES (${c.beaten}/${c.total})`,
    c.done ? `Has ganado a todos los dailies del catálogo. Lo completaste el ${prettyDate(c.date, shortFmt).toLowerCase()}.` : 'Gana al menos una vez a cada daily del catálogo.',
    c.done,
    chips(c.games.map((g) => ({ label: g.name.toUpperCase(), done: g.done, date: g.date }))),
  ));
  const firsts = ach.firstTry;
  ui.list.append(card(
    `GANAR AL PRIMER INTENTO (${firsts.filter((f) => f.done).length}/${firsts.length})`,
    'Gana a un jefe en tu primer combate contra él. Solo cuenta si ese primer combate quedó guardado en el historial.',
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

function renderWarnings(game) {
  if (!ui.warning) return;
  // En Logros cuentan todos los dailies; en las otras vistas, el de la pestaña.
  const shown = state.view === 'ach' || !game ? state.games : [game];
  // En la web (no en la app de escritorio) el aviso de ROM desconocida dice «Recarga la página».
  const list = readWarnings(shown.map((g) => ({ name: g.name, ...state.data[g.id] })), { web: !isDesktop() });
  ui.warning.textContent = list.join(' ');
  ui.warning.hidden = list.length === 0;
}

// Mientras no está el historial solo cambian la vista y la pestaña elegidas; se pintan al terminar.
function renderPending() {
  ui.note.textContent = '';
  if (ui.warning) ui.warning.hidden = true;
  ui.detail.hidden = true;
  ui.list.hidden = false;
  ui.list.replaceChildren(el('p', 'hof-empty', state.loadError ?? 'Cargando…'));
  const body = ui.list.closest('.hof-body');
  body?.classList.remove('hof-body-room');
  if (body) body.style.backgroundImage = '';
}

function render() {
  closeSheet();
  renderViews();
  if (state.loading || state.loadError) {
    renderTabs();
    renderPending();
    return;
  }
  renderWarnings(state.games.find((g) => g.id === state.tab));
  renderTabs();
  const game = state.games.find((g) => g.id === state.tab);
  renderBackground(state.view === 'ach' ? null : game);
  if (state.view === 'ach') { renderAchievements(); return; }
  if (state.view === 'dex' && game) { renderDex(game); return; }
  if (!game) { ui.list.replaceChildren(el('p', 'hof-empty', 'No hay dailies en el catálogo.')); return; }
  const data = state.data[game.id];
  const hof = hallOfFame(data.history, game.manifest, data.stats);
  renderNote(hof);
  const entry = state.entry && hof.entries.find((e) => e.date === state.entry.date);
  if (entry) renderDetail(game, entry);
  else renderList(game, hof);
}

// Esta página no es la del juego: su registro de packs v2 (imagen del jefe, sala, nombres, sellos)
// está vacío hasta que se cargan. Solo los packs v2 con manifiesto en el catálogo; con packs v1 no
// hace nada y todo sale de las tablas legadas. Nunca lanza.
async function loadV2Packs(catalog) {
  try {
    if (catalog.some((g) => g.manifest && isPackV2(g.manifest))) useNamesDisk(await createNamesDiskStore().catch(() => null));
    await Promise.all(catalog.filter((g) => g.manifest && isPackV2(g.manifest) && g.packPath)
      .map((g) => loadPackV2({ manifest: g.manifest, packBase: new URL(`../${g.packPath}/`, import.meta.url).href })));
  } catch (err) { console.warn('Packs v2 del Hall of Fame', err); }
}

// Nombres de las versiones con las que se jugaron días de packs v2 y que esta página aún no tiene.
async function prefetchV2Names(catalog, data) {
  try {
    for (const g of catalog) {
      if (!g.manifest || !isPackV2(g.manifest) || !g.packPath) continue;
      const hashes = Object.values(data[g.manifest.id]?.history?.days ?? {}).map((d) => d.pack?.namesHash).filter(Boolean);
      if (hashes.length) await prefetchNames(hashes, { baseUrl: new URL(`../${g.packPath}/`, import.meta.url).href });
    }
  } catch { /* se verán con las tablas legadas o con «#id» */ }
}

async function open() {
  const seq = ++openSeq;
  const catalog = getCatalog();
  const keys = gamesFromCatalog(catalog);
  state.games = catalog.filter((g) => g.manifest && keys.some((k) => k.id === g.manifest.id))
    .map((g) => ({ id: g.manifest.id, name: g.name || g.manifest.name, boss: g.boss, manifest: g.manifest }));
  if (!state.games.some((g) => g.id === state.tab)) state.tab = state.games[0]?.id ?? null;
  state.entry = null;
  state.achNotice = undefined; // el aviso de logros nuevos se calcula una vez por apertura
  state.loading = true;
  state.loadError = null;
  render();
  if (!ui.modal.open) ui.modal.showModal();
  await loadV2Packs(catalog);
  try {
    const progress = await store();
    const all = await progress.readAll(keys);
    const data = Object.fromEntries(state.games.map((g) => [g.id, {
      stats: all[g.id]?.stats ?? null,
      history: all[g.id]?.history ?? { days: {} },
      diskError: all[g.id]?.diskError ?? null,
      blocked: all[g.id]?.blocked ?? null,
    }]));
    await prefetchV2Names(catalog, data);
    if (seq !== openSeq) return;
    state.data = data;
  } catch (err) {
    if (seq !== openSeq) return;
    state.loadError = `No se pudo leer el historial: ${errorText(err)}`;
  }
  state.loading = false;
  // Cerrado durante la carga: no se pinta (Logros daría por vistos los avisos nuevos).
  if (ui.modal.open) render();
}

/** ¿Está abierta la pantalla? (el menú no debe reaccionar a las teclas mientras tanto) */
export function hallOfFameOpen() {
  return Boolean(ui.modal?.open);
}

export function initHallOfFame({ catalog }) {
  for (const b of ui.views?.querySelectorAll('.hof-view') ?? []) {
    b.addEventListener('click', () => { state.view = b.dataset.view; state.entry = null; render(); });
  }
  if (!ui.open || !ui.modal) return;
  getCatalog = catalog;
  ui.open.addEventListener('click', () => void open());
  ui.close.addEventListener('click', () => ui.modal.close());
  // «Atrás»/Escape con el panel abierto cierra solo el panel, no toda la ventana.
  ui.modal.addEventListener('cancel', (e) => { if (closeSheet()) e.preventDefault(); });
  ui.modal.addEventListener('close', () => { closeSheet(); });
  ui.modal.addEventListener('click', (e) => { if (e.target === ui.modal) closeSheet(); }); // el hueco del marco también es «fuera»
}

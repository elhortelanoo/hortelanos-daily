// «Tu progreso», a pantalla completa: Hall of Fame, Pokédex, Logros y Estadísticas. Aquí están el marco (las
// pestañas, el daily elegido, los avisos), la lectura del progreso guardado y los estados de carga. Cada sección
// vive en shell/progress/ y no se descarga hasta que se abre: exporta `paint()` y, si le hace falta, `reset()`
// (al abrir la ventana), `leave()` (al salir de ella), `cancel()` (Escape: true si ya ha cerrado algo suyo),
// `key(event)` y `tabInfo(id)`. Solo lee el progreso: aquí no se escribe nada.

import { isDesktop, whenDesktopReady, loadPlayerStats, savePlayerStats, errorText, createNamesDiskStore } from './desktop.js';
import { readWarnings } from '../runner/hall-of-fame.js';
import { createProgressStore, gamesFromCatalog } from './progress-store.js';
import { isPackV2 } from '../runner/pack-v2.js';
import { loadPackV2 } from '../runner/pack-loader.js';
import { prefetchNames, useNamesDisk } from '../runner/names-cache.js';
import { t } from '../shared/i18n.js';
import { ui, state, app, el, button, narrow, medium, rivalName } from './progress/common.js';

let getCatalog = async () => []; // espera a que el menú haya leído el catálogo

const LOADERS = {
  hof: () => import('./progress/fama.js'),
  dex: () => import('./progress/dex.js'),
  ach: () => import('./progress/logros.js'),
  stats: () => import('./progress/stats.js'),
};
const sections = {}; // las ya descargadas
let styles = null;
let painted = null; // la sección que se está viendo

const TITLES = {
  hof: () => 'Hall of Fame',
  dex: () => t(state.all.dex ? 'estadisticas.dexAllHeading' : 'estadisticas.dexHeading'),
  ach: () => t('logros.vitrina'),
  stats: () => t('shell.estadisticas'),
};
// El interruptor de arriba a la derecha: lo tuyo o lo de todos.
const SIDES = { dex: ['estadisticas.dexYou', 'estadisticas.dexEveryone'], stats: ['estadisticas.statsYou', 'estadisticas.statsEveryone'] };

/** La hoja de estilos de las secciones. Sin ella se ve feo, pero se ve. */
function loadStyles() {
  styles ??= new Promise((resolve) => {
    const link = el('link');
    link.rel = 'stylesheet';
    link.href = new URL('./progress/progress.css', import.meta.url).href;
    link.addEventListener('load', () => resolve());
    link.addEventListener('error', () => { styles = null; link.remove(); resolve(); });
    document.head.append(link);
  });
  return styles;
}

async function loadSection(view) {
  const [module] = await Promise.all([LOADERS[view](), loadStyles()]);
  sections[view] = module;
}

async function store() {
  await whenDesktopReady(800);
  return createProgressStore({ disk: isDesktop() ? { load: loadPlayerStats, save: savePlayerStats } : null });
}

// ——— El marco ———

/** El daily elegido en la sección que se ve: null en «Todas» y «Generales». */
function chosen() {
  if (state.view === 'hof') return state.filter;
  if (state.view === 'ach') return state.cabinet;
  return state.tab;
}

function choose(id) {
  if (state.view === 'hof') state.filter = id;
  if (state.view === 'ach') state.cabinet = id;
  if (id) state.tab = id; // las otras secciones se abren por el último daily elegido
  app.render();
}

function renderTabs() {
  ui.tabs.replaceChildren();
  ui.tabs.hidden = state.view === 'stats'; // se elige con las barras
  if (ui.tabs.hidden) return;
  const all = { hof: 'estadisticas.allPhotos', ach: 'logros.cabinetGeneral' }[state.view];
  const list = [...(all ? [[null, t(all)]] : []), ...state.games.map((g) => [g.id, rivalName(g)])];
  const ready = !state.loading && !state.loadError;
  for (const [id, label] of list) {
    const b = button('hof-tab', label, () => choose(id), `tab:${id ?? ''}`);
    b.dataset.game = id ?? '';
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(id === chosen()));
    const info = ready ? sections[state.view]?.tabInfo?.(id) : null;
    if (info?.count) b.append(' ', el('span', 'hof-tab-count', info.count));
    if (info?.dot) { const dot = el('span', 'hof-tab-dot'); dot.setAttribute('role', 'img'); dot.setAttribute('aria-label', info.dot); b.append(dot); }
    ui.tabs.append(b);
  }
}

function pickSide(all) {
  state.all[state.view] = all;
  app.render();
  ui.body.scrollTop = 0; // lo otro empieza arriba
  ui.side.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
}

function renderSide() {
  ui.side.replaceChildren();
  const keys = SIDES[state.view];
  ui.side.hidden = !keys;
  if (!keys) return;
  ui.side.setAttribute('aria-label', TITLES[state.view]());
  keys.forEach((key, i) => {
    const on = state.all[state.view] === Boolean(i);
    const b = button('hof-side-tab', t(key), () => pickSide(Boolean(i)), `side:${i}`);
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    b.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation(); // que no cambie también de foto o de página
      pickSide(e.key === 'Home' ? false : e.key === 'End' ? true : !i);
    });
    ui.side.append(b);
  });
}

function renderFrame() {
  ui.modal.dataset.view = state.view;
  ui.modal.dataset.all = String(Boolean(state.all[state.view]));
  for (const b of ui.views.querySelectorAll('.hof-view')) b.setAttribute('aria-selected', String(b.dataset.view === state.view));
  ui.title.textContent = TITLES[state.view]();
  renderSide();
}

function renderWarnings() {
  // En Logros y Estadísticas, y en «Todas», cuentan todos los dailies; si no, el elegido.
  const one = state.view === 'ach' || state.view === 'stats' ? null : chosen();
  const shown = one ? state.games.filter((g) => g.id === one) : state.games;
  // En la web (no en la app de escritorio) el aviso de ROM desconocida dice «Recarga la página».
  const list = readWarnings(shown.map((g) => ({ name: g.name, ...state.data[g.id] })), { web: !isDesktop() });
  ui.warning.textContent = list.join(' ');
  ui.warning.hidden = list.length === 0;
}

function message(text, retry = null) {
  const box = el('div', 'hof-message');
  box.append(el('p', 'hof-empty', text));
  if (retry) box.append(button('hof-button', t('estadisticas.dexRetry'), retry, 'retry'));
  ui.list.replaceChildren(box);
}

/** Sale de la sección que se ve (si es otra, o si se cierra la ventana). */
function leave(next = null) {
  if (painted && painted !== next) { painted.leave?.(); painted = null; }
}

function paintBody() {
  const { view, seq } = state;
  ui.note.textContent = '';
  // Mientras no está el historial solo cambian la sección y el daily elegidos; se pintan al terminar.
  if (state.loading || state.loadError) {
    ui.warning.hidden = true;
    message(state.loadError ?? t('estadisticas.loading'), state.loadRetry);
    return;
  }
  renderWarnings();
  if (!state.games.length) { message(t('estadisticas.noDailies')); return; }
  const section = sections[view];
  if (section) { painted = section; section.paint(); return; }
  message(t('estadisticas.loading'));
  loadSection(view).then(() => { if (seq === state.seq && ui.modal.open) app.render(); }, () => {
    if (seq === state.seq) message(t('estadisticas.sectionError'), () => app.render());
  });
}

function render() {
  state.seq += 1;
  const active = ui.modal.contains(document.activeElement) ? document.activeElement : null;
  const key = active?.closest('[data-k]')?.dataset.k;
  const top = ui.body.scrollTop;
  const changed = ui.modal.dataset.view !== state.view;
  leave(sections[state.view]);
  renderFrame();
  paintBody();
  renderTabs();
  ui.body.scrollTop = changed ? 0 : top;
  // El pintado cambia los botones por otros: el foco vuelve al mismo.
  if (key && !active.isConnected) {
    const again = [...ui.modal.querySelectorAll('[data-k]')].find((n) => n.dataset.k === key && !n.disabled);
    (again ?? ui.views.querySelector('[aria-selected="true"]'))?.focus({ preventScroll: true });
  }
}
app.render = render;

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

async function open(view, { retry = false } = {}) {
  state.view = view;
  const seq = ++state.opening;
  // Al abrir, siempre todas las fotos, la vitrina general y lo tuyo.
  state.filter = null;
  state.cabinet = null;
  state.all = { dex: false, stats: false };
  for (const s of Object.values(sections)) s.reset?.();
  state.loading = true;
  state.loadError = null;
  state.loadRetry = null;
  render();
  if (!ui.modal.open) ui.modal.showModal();
  ui.body.scrollTop = 0;
  void loadSection(view).catch(() => {}); // a la vez que el historial; si falla, se dice al pintar
  let catalog;
  try {
    catalog = await getCatalog({ retry });
  } catch (err) {
    console.warn('Catálogo de «Tu progreso»', err);
  }
  if (seq !== state.opening || !ui.modal.open) return; // cerrada mientras se esperaba: nada por detrás
  if (!catalog) {
    state.loading = false;
    state.loadError = t('estadisticas.catalogError');
    state.loadRetry = () => void open(state.view, { retry: true });
    render();
    return;
  }
  const keys = gamesFromCatalog(catalog);
  state.games = catalog.filter((g) => g.manifest && keys.some((k) => k.id === g.manifest.id))
    .map((g) => ({ id: g.manifest.id, name: g.name || g.manifest.name, boss: g.boss, manifest: g.manifest }));
  if (!state.games.some((g) => g.id === state.tab)) state.tab = state.games[0]?.id ?? null;
  render(); // ya con las pestañas de los dailies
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
    if (seq !== state.opening) return;
    state.data = data;
  } catch (err) {
    if (seq !== state.opening) return;
    state.loadError = t('estadisticas.loadError', { error: errorText(err) });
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
    b.addEventListener('click', () => { state.view = b.dataset.view; render(); });
  }
  if (!ui.openers.length || !ui.modal) return;
  getCatalog = catalog;
  for (const b of ui.openers) b.addEventListener('click', () => void open(b.dataset.hofView));
  ui.close.addEventListener('click', () => ui.modal.close());
  // «Atrás»/Escape con un panel abierto cierra solo el panel, no toda la ventana.
  ui.modal.addEventListener('cancel', (e) => { if (e.target === ui.modal && painted?.cancel?.()) e.preventDefault(); });
  ui.modal.addEventListener('close', (e) => { if (e.target === ui.modal) leave(); });
  ui.modal.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.target.closest('input, dialog:not(#hof-modal)')) return;
    painted?.key?.(e);
  });
  for (const query of [narrow, medium]) query.addEventListener('change', () => { if (ui.modal.open) render(); });
}

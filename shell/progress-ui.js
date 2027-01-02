// Panel «Pasar tu progreso» del menú: exportar, importar (con resumen y confirmación) y deshacer
// la última importación. La lógica está en runner/progress-transfer.js y el guardado en
// ./progress-store.js.

import { isDesktop, whenDesktopReady, loadPlayerStats, savePlayerStats, errorText } from './desktop.js';
import { loadInstagram } from '../shared/player-profile.js';
import { today } from '../runner/daily.js';
import {
  MAX_PROGRESS_BYTES,
  buildProgressFile,
  parseProgressFile,
  planImport,
  progressFileName,
} from '../runner/progress-transfer.js';
import { albumCount } from '../shared/mundo-album.js';
import { loadStamps } from '../shared/mundo-sellos.js';
import { loadMedals, loadSeen } from '../shared/mundo-medallas.js';
import { createProgressStore, gamesFromCatalog } from './progress-store.js';
import { deviceText } from './device-text.js';
import { locale, t } from '../shared/i18n.js';

const $ = (id) => document.getElementById(id);

const ui = {
  exportBtn: $('progress-export'),
  importBtn: $('progress-import'),
  undoBtn: $('progress-undo'),
  status: $('progress-status'),
  fileInput: $('progress-file'),
  modal: $('progress-modal'),
  modalTitle: $('progress-modal-title'),
  modalFrom: $('progress-modal-from'),
  instagram: $('progress-instagram'),
  summary: $('progress-summary'),
  warnings: $('progress-warnings'),
  modalNote: $('progress-modal-note'),
  modalStatus: $('progress-modal-status'),
  confirm: $('progress-confirm'),
  cancel: $('progress-cancel'),
  close: $('progress-modal-close'),
};

let getCatalog = () => [];
let getLauncherVersion = () => null;
let onChange = () => {}; // tras importar o deshacer
let pending = null; // { plan, games } mientras el resumen está abierto
let modalMode = 'import'; // 'import' | 'undo'

async function progressStore() {
  await whenDesktopReady(800);
  const disk = isDesktop() ? { load: loadPlayerStats, save: savePlayerStats } : null;
  return createProgressStore({ disk });
}

// En táctil el menú habla de «dispositivo», no de «PC» (solo texto visible).
const touchQuery = window.matchMedia('(pointer: coarse)');
const dev = (text) => deviceText(text, touchQuery.matches);

function currentGames() {
  return gamesFromCatalog(getCatalog());
}

// Los sellos de «Mundo de Campeones» viajan en el mismo archivo; el menú se entera para repintarlos.
const stampsChanged = () => window.dispatchEvent(new Event('hortelano:mundo:sellos'));

function gameName(games, id) {
  if (id === 'mundo') return t('mundo.nombre');
  return games.find((g) => g.id === id)?.name || id;
}

function setStatus(text, tone = '') {
  ui.status.textContent = text;
  ui.status.dataset.tone = tone;
}

function busy(on) {
  for (const btn of [ui.exportBtn, ui.importBtn, ui.undoBtn, ui.confirm]) if (btn) btn.disabled = on;
}

const dateFmt = new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit' });
const fullFmt = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' });

function prettyDate(date) {
  return dateFmt.format(new Date(`${date}T12:00:00`));
}

function prettyTime(at) {
  return at == null ? t('shell.horaDesconocida') : timeFmt.format(new Date(at));
}

function resultText(entry) {
  if (!entry) return '';
  if ('date' in entry && !('result' in entry)) return t('shell.combateMedias');
  if (entry.end === 'abandoned') return t('shell.derrotaAbandono');
  return entry.result === 'won' ? t('shell.victoria') : t('shell.derrota');
}

function statsText(s) {
  if (!s) return t('shell.sinEstadisticas');
  return t('shell.vd', { wins: s.wins, losses: s.losses });
}

// --- Exportar

async function exportProgress() {
  busy(true);
  setStatus(t('shell.preparando'));
  try {
    const games = currentGames();
    const progress = await progressStore();
    const local = await progress.readAll(games);
    const notes = [];
    for (const g of games) {
      if (local[g.id].blocked) notes.push(t('shell.notaNueva', { name: g.name }));
      if (local[g.id].diskError) notes.push(t('shell.notaDisco', { name: g.name }));
    }
    const file = buildProgressFile({
      games: games.map((g) => ({ id: g.id, stats: local[g.id].stats, history: local[g.id].history })),
      instagram: loadInstagram(),
      launcher: getLauncherVersion(),
      stamps: loadStamps(),
      medals: loadMedals(),
      seen: loadSeen(),
    });
    const count = Object.keys(file.games).length;
    if (!count && !file.mundo) {
      setStatus(t('shell.nadaExportar'), 'warn');
      return;
    }
    const blob = new Blob([JSON.stringify(file)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = progressFileName(today());
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    const size = blob.size < 1024 ? `${blob.size} B` : `${Math.ceil(blob.size / 1024)} KB`;
    setStatus(
      t('shell.exportado', { file: a.download, games: count ? t('shell.juegos', { n: count }) : t('mundo.album'), size })
        + (notes.length ? t('shell.ojo', { notes: notes.join('; ') }) : ''),
      notes.length ? 'warn' : 'ok',
    );
  } catch (err) {
    setStatus(t('shell.noExportado', { error: errorText(err) }), 'error');
  } finally {
    busy(false);
  }
}

// --- Importar

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = dev(text);
  return node;
}

function conflictLine(c) {
  const mine = t('shell.estePc', { result: resultText(c.local), time: prettyTime(c.local.at) });
  const theirs = t('shell.archivo', { result: resultText(c.file), time: prettyTime(c.file.at) });
  const who = c.winner === 'local' ? t('shell.quedaLocal') : t('shell.quedaArchivo');
  const why = (c.winner === 'local' ? c.file.at : c.local.at) == null ? t('shell.sinHora') : t('shell.antes');
  const team = c.teamFromOther ? t('shell.conEquipo') : '';
  return t('shell.conflicto', { date: prettyDate(c.date), who, why, team, mine, theirs });
}

function renderPlan(plan, games) {
  ui.summary.replaceChildren();
  ui.warnings.replaceChildren();
  ui.modalFrom.textContent = [
    plan.exportedAt ? t('shell.exportadoEl', { date: fullFmt.format(new Date(plan.exportedAt)) }) : t('shell.sinFecha'),
    plan.instagram.file ? t('shell.deArroba', { handle: plan.instagram.file }) : null,
  ].filter(Boolean).join(' ');

  for (const g of plan.games) {
    const card = el('section', 'progress-game');
    card.append(el('h3', 'progress-game-name', gameName(games, g.id)));
    if (!g.ok) {
      card.append(el('p', 'progress-game-line progress-game-skip', t('shell.noSeImporta', { reason: g.reason })));
      ui.summary.append(card);
      continue;
    }
    const h = g.history;
    const lines = [];
    if (!g.changed) lines.push(t('shell.nadaCambia'));
    else {
      if (h.added.length) lines.push(t('shell.diasNuevos', { n: h.added.length, range: `${prettyDate(h.added[0])}${h.added.length > 1 ? ` … ${prettyDate(h.added[h.added.length - 1])}` : ''}` }));
      if (h.conflicts.length) lines.push(t('shell.diasDosCopias', { n: h.conflicts.length }));
      const abandoned = h.abandoned.filter((a) => h.after.days[a.date]);
      if (abandoned.length) lines.push(t('shell.aMedias', { n: abandoned.length }));
      const stats = g.stats.chosen === 'file'
        ? t('shell.statsArchivo', { after: statsText(g.stats.after), before: statsText(g.stats.before) })
        : t('shell.statsLocales', { after: statsText(g.stats.after) });
      lines.push(stats);
    }
    for (const line of lines) card.append(el('p', 'progress-game-line', line));
    if (h.conflicts.length) {
      const list = el('ul', 'progress-conflicts');
      for (const c of h.conflicts) list.append(el('li', null, conflictLine(c)));
      card.append(list);
    }
    for (const w of g.warnings) ui.warnings.append(el('li', null, `${gameName(games, g.id)}: ${w}`));
    ui.summary.append(card);
  }
  if (plan.mundo) {
    const card = el('section', 'progress-game');
    card.append(el('h3', 'progress-game-name', gameName(games, 'mundo')));
    const { mundo } = plan;
    // Solo los anunciados, que no se ven: para quien mira, no cambia nada.
    if (!mundo.stampsChanged && !mundo.medals.changed) card.append(el('p', 'progress-game-line', t('shell.nadaCambia')));
    else if (mundo.stampsChanged) card.append(el('p', 'progress-game-line', t('mundo.sellosNuevos', { n: mundo.added })));
    if (mundo.medals.changed) card.append(el('p', 'progress-game-line', t('mundo.medallasNuevas', { n: mundo.medals.added })));
    ui.summary.append(card);
  }
  ui.instagram.textContent = dev(plan.instagram.notice || '');
  ui.instagram.hidden = !plan.instagram.notice;
  for (const w of plan.warnings) ui.warnings.append(el('li', null, w));
  if (plan.games.some((g) => g.ok && g.changed)) {
    ui.warnings.append(el('li', null, t('shell.contadores')));
  }
  ui.warnings.hidden = !ui.warnings.children.length;
}

function openModal(mode) {
  modalMode = mode;
  ui.modalStatus.textContent = '';
  const importing = mode === 'import';
  if (!importing) ui.instagram.hidden = true;
  ui.modalTitle.textContent = importing ? t('shell.importarTitulo') : t('shell.deshacerImportacion');
  ui.modalNote.textContent = dev(importing
    ? t('shell.notaImportar')
    : t('shell.notaDeshacer'));
  ui.confirm.textContent = importing ? t('shell.importar') : t('shell.deshacer');
  if (!ui.modal.open) ui.modal.showModal();
}

function closeModal() {
  pending = null;
  if (ui.modal.open) ui.modal.close();
}

async function readFileText(file) {
  if (file.size > MAX_PROGRESS_BYTES) throw new Error(t('shell.demasiadoGrande'));
  return file.text();
}

async function prepareImport(file) {
  busy(true);
  setStatus(t('shell.leyendo'));
  try {
    const parsed = parseProgressFile(await readFileText(file));
    const games = currentGames();
    const progress = await progressStore();
    const local = await progress.readAll(games);
    const unreadable = games.filter((g) => local[g.id].diskError).map((g) => g.name);
    if (unreadable.length) {
      // Escribir sin haber leído el disco podría pisar días que solo están allí.
      setStatus(dev(t('shell.discoIlegible', { names: unreadable.join(', ') })), 'error');
      return;
    }
    const plan = planImport({ file: parsed, local, catalog: games, today: today(), localInstagram: loadInstagram(), localStamps: loadStamps(), localMedals: loadMedals(), localSeen: loadSeen() });
    pending = { plan, games, file: parsed };
    renderPlan(plan, games);
    openModal('import');
    ui.confirm.disabled = !plan.hasChanges;
    if (!plan.hasChanges) ui.modalStatus.textContent = t('shell.nadaNuevo');
    setStatus('');
  } catch (err) {
    setStatus(t('shell.noSePuedeImportar', { error: errorText(err) }), 'error');
  } finally {
    busy(false);
    if (pending && !pending.plan.hasChanges) ui.confirm.disabled = true;
  }
}

// Lo que se va a escribir: si cambia entre el resumen y la confirmación, se vuelve a enseñar.
function planKey(plan) {
  return JSON.stringify([plan.games.map((g) => [g.id, g.ok, g.changed, g.history?.after ?? null, g.stats.after]), plan.mundo?.after ?? null, plan.mundo?.medals.after ?? null, plan.mundo?.seen.after ?? null]);
}

async function confirmImport() {
  if (!pending) return;
  busy(true);
  ui.modalStatus.textContent = t('shell.importando');
  try {
    const progress = await progressStore();
    // Se vuelve a leer y a planificar justo antes de escribir, por si algo cambió mientras el
    // resumen estaba abierto (p. ej. una partida en otra ventana).
    const local = await progress.readAll(pending.games);
    if (pending.games.some((g) => local[g.id].diskError)) throw new Error(t('shell.discoIlegibleNada'));
    const fresh = planImport({
      file: pending.file,
      local,
      catalog: pending.games,
      today: today(),
      localInstagram: loadInstagram(),
      localStamps: loadStamps(),
      localMedals: loadMedals(),
      localSeen: loadSeen(),
    });
    if (planKey(fresh) !== planKey(pending.plan)) {
      pending = { ...pending, plan: fresh };
      renderPlan(fresh, pending.games);
      ui.modalStatus.textContent = dev(t('shell.algoCambio'));
      return;
    }
    const { applied, diskErrors } = await progress.applyImport(fresh, pending.games);
    if (fresh.mundo?.changed) { applied.push('mundo'); stampsChanged(); }
    const names = applied.map((id) => gameName(pending.games, id)).join(', ');
    closeModal();
    onChange();
    setStatus(
      t('shell.importado', { names: names || t('shell.nada') }) + (diskErrors.length ? t('shell.discoNoEscrito') : ''),
      diskErrors.length ? 'warn' : 'ok',
    );
    await refreshUndo();
  } catch (err) {
    ui.modalStatus.textContent = t('shell.noImportado', { error: errorText(err) });
  } finally {
    busy(false);
  }
}

// --- Deshacer

async function refreshUndo() {
  try {
    const progress = await progressStore();
    const backup = await progress.loadBackup();
    ui.undoBtn.hidden = !backup;
    if (backup) ui.undoBtn.title = t('shell.importacionDel', { date: fullFmt.format(new Date(backup.createdAt)) });
  } catch {
    ui.undoBtn.hidden = true;
  }
}

async function prepareUndo() {
  busy(true);
  try {
    const games = currentGames();
    const progress = await progressStore();
    const check = await progress.checkUndo(games);
    ui.summary.replaceChildren();
    ui.warnings.replaceChildren();
    if (!check.backup) {
      setStatus(t('shell.sinDeshacer'), 'warn');
      await refreshUndo();
      return;
    }
    ui.modalFrom.textContent = t('shell.importacionDelPunto', { date: fullFmt.format(new Date(check.backup.createdAt)) });
    for (const id of Object.keys(check.backup.games)) {
      const card = el('section', 'progress-game');
      card.append(el('h3', 'progress-game-name', gameName(games, id)));
      const before = check.backup.games[id].before;
      card.append(el('p', 'progress-game-line', t('shell.vuelveA', { n: Object.keys(before.history?.days ?? {}).length, stats: statsText(before.stats) })));
      ui.summary.append(card);
    }
    if (check.backup.mundo) {
      const card = el('section', 'progress-game');
      card.append(el('h3', 'progress-game-name', gameName(games, 'mundo')));
      card.append(el('p', 'progress-game-line', `${t('mundo.album')}: ${albumCount(check.backup.mundo.before)}`));
      const { medals } = check.backup.mundo;
      if (medals && JSON.stringify(medals.before) !== JSON.stringify(medals.written)) {
        card.append(el('p', 'progress-game-line', t('mundo.medallasVuelven', { n: Object.keys(medals.before.medallas).length })));
      }
      ui.summary.append(card);
    }
    if (!check.ok) {
      const names = check.changed.map((id) => gameName(games, id)).join(', ');
      ui.warnings.append(el('li', null, t('shell.yaNoDeshacerPor', { names })));
    }
    ui.warnings.hidden = !ui.warnings.children.length;
    openModal('undo');
    ui.confirm.disabled = !check.ok;
  } catch (err) {
    setStatus(t('shell.noComprobado', { error: errorText(err) }), 'error');
  } finally {
    busy(false);
    if (modalMode === 'undo' && ui.warnings.children.length) ui.confirm.disabled = true;
  }
}

async function confirmUndo() {
  busy(true);
  ui.modalStatus.textContent = t('shell.deshaciendo');
  try {
    const progress = await progressStore();
    const res = await progress.undoImport(currentGames());
    if (res.incomplete) {
      ui.modalStatus.textContent = t('shell.deshacerIncompleto');
      return;
    }
    if (!res.ok) {
      ui.modalStatus.textContent = t('shell.yaNoDeshacer');
      return;
    }
    closeModal();
    stampsChanged();
    onChange();
    setStatus(t('shell.deshecha'), 'ok');
    await refreshUndo();
  } catch (err) {
    ui.modalStatus.textContent = t('shell.noDeshecho', { error: errorText(err) });
  } finally {
    busy(false);
  }
}

/** ¿Está abierto el diálogo? (el menú no debe reaccionar a las teclas mientras tanto) */
export function progressModalOpen() {
  return Boolean(ui.modal?.open);
}

export function initProgressPanel({ catalog, launcherVersion, onChange: changed = () => {} }) {
  onChange = changed;
  if (!ui.exportBtn || !ui.modal) return;
  getCatalog = catalog;
  getLauncherVersion = launcherVersion;
  ui.exportBtn.addEventListener('click', () => void exportProgress());
  ui.importBtn.addEventListener('click', () => {
    ui.fileInput.value = '';
    ui.fileInput.click();
  });
  ui.fileInput.addEventListener('change', () => {
    const file = ui.fileInput.files?.[0];
    if (file) void prepareImport(file);
  });
  ui.undoBtn.addEventListener('click', () => void prepareUndo());
  ui.confirm.addEventListener('click', () => void (modalMode === 'import' ? confirmImport() : confirmUndo()));
  ui.cancel.addEventListener('click', () => closeModal());
  ui.close.addEventListener('click', () => closeModal());
  ui.modal.addEventListener('close', () => { pending = null; });
  void refreshUndo();
}

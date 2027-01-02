// Exportar e importar el progreso local (paso 9 de docs/PLAN-HISTORIAL.md). Lógica pura:
// sin localStorage ni disco (eso está en shell/progress-store.js), para poder probarla
// con los cuatro dailies.
//
// Archivo:
//   { format: "hortelanos-daily-progress", v: 1, exportedAt, launcher, instagram,
//     games: { <id de juego>: { stats, history } },
//     mundo?: { v, sellos, medallas?, vistos? } }
// - mundo: los sellos de «Mundo de Campeones» (shared/mundo-sellos.js). Solo va si hay alguno, y un
//   archivo sin él no borra los que ya haya.
// - stats: el objeto de runner/daily.js (contadores, último día, pendiente).
// - history: el historial v2 de runner/history.js.
// - instagram: el @ guardado en este PC, o null.
// Solo datos locales. No lleva el identificador de dispositivo (con él se puede actuar en el
// ranking como ese jugador) ni nada que venga del servidor del ranking.
//
// Reglas de la fusión (decisiones de Javier):
// - El archivo se normaliza antes de fusionar. Se rechaza entero si es de una versión más
//   nueva; un juego se rechaza si su historial es de otro juego o de una versión más nueva.
// - stats: pickRicherStats (no se recalculan los contadores).
// - historial: unión de fechas. Si una fecha está en las dos copias gana el intento que
//   empezó antes; un combate a medias cuenta como intento, con su hora de inicio.

import {
  HistoryError,
  dailyOnly,
  daysOf,
  parseDayKey,
  emptyHistory,
  firstAttempt,
  isValidDate,
  mergeHistory,
  normalizeDay,
  normalizeHistory,
} from './history.js';
import { pickRicherStats } from './daily.js';
import { normalizeInstagram } from '../shared/player-profile.js';
import { t } from '../shared/i18n.js';
import { mergeStamps, normalizeStamps, stampCount } from '../shared/mundo-sellos.js';
import { mergeMedals, mergeSeen, normalizeMedals, normalizeSeen } from '../shared/mundo-medallas.js';

export const PROGRESS_FORMAT = 'hortelanos-daily-progress';
export const PROGRESS_VERSION = 1;
/** Más que esto no es un progreso (unos 300 KB por juego y año): se rechaza sin leerlo. */
export const MAX_PROGRESS_BYTES = 20 * 1024 * 1024;

export class ProgressError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ProgressError';
    this.code = code;
  }
}

const COUNTERS = ['wins', 'losses', 'winStreak', 'dayStreak'];

/** stats de runner/daily.js con solo sus campos y valores válidos, o null si no es un objeto. */
export function normalizeStats(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const key of COUNTERS) {
    const n = Number(raw[key]);
    out[key] = Number.isSafeInteger(n) && n >= 0 ? n : 0;
  }
  out.lastPlayed = isValidDate(raw.lastPlayed) ? raw.lastPlayed : null;
  out.lastResult = raw.lastResult === 'won' || raw.lastResult === 'lost' ? raw.lastResult : null;
  out.pending = isValidDate(raw.pending) ? raw.pending : null;
  return out;
}

function statsEqual(a, b) {
  return JSON.stringify(normalizeStats(a ?? {})) === JSON.stringify(normalizeStats(b ?? {}));
}

function hasStats(stats) {
  const s = normalizeStats(stats);
  return Boolean(s && (s.wins || s.losses || s.lastPlayed || s.pending));
}

function hasHistory(history) {
  return Boolean(history && (Object.keys(history.days).length || history.pending));
}

/**
 * Archivo de exportación. `games`: [{ id, stats, history }] con lo que hay en este PC
 * (history ya normalizado, o null si no se puede exportar). Los juegos sin nada se omiten.
 */
export function buildProgressFile({ games, instagram = null, launcher = null, now = new Date(), stamps = null, medals = null, seen = null }) {
  const out = {
    format: PROGRESS_FORMAT,
    v: PROGRESS_VERSION,
    exportedAt: now.toISOString(),
    launcher: typeof launcher === 'string' && launcher ? launcher : null,
    instagram: normalizeInstagram(instagram) || null,
    games: {},
  };
  for (const game of games) {
    const stats = hasStats(game.stats) ? normalizeStats(game.stats) : null;
    const history = hasHistory(game.history) ? game.history : null;
    if (stats || history) out.games[game.id] = { stats, history };
  }
  // Sin sellos, medallas ni anuncios, el archivo es el de siempre.
  const { medallas } = normalizeMedals(medals);
  const { vistos } = normalizeSeen(seen);
  const hasMedals = Object.keys(medallas).length > 0;
  if ((stamps && stampCount(stamps)) || hasMedals || vistos.length) {
    out.mundo = { ...normalizeStamps(stamps), ...(hasMedals ? { medallas } : {}), ...(vistos.length ? { vistos } : {}) };
  }
  return out;
}

/** Nombre del archivo exportado: hortelanos-daily-progreso-AAAA-MM-DD.json */
export function progressFileName(date) {
  return `hortelanos-daily-progreso-${date}.json`;
}

/**
 * Lee y valida un archivo importado (texto u objeto). Lanza ProgressError si no se puede
 * importar. No mira los juegos por dentro: eso lo hace planImport.
 */
export function parseProgressFile(input) {
  let raw = input;
  if (typeof input === 'string') {
    if (input.length > MAX_PROGRESS_BYTES) {
      throw new ProgressError('too-large', t('shell.demasiadoGrande'));
    }
    try {
      raw = JSON.parse(input);
    } catch {
      throw new ProgressError('not-json', t('shell.noJson'));
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.format !== PROGRESS_FORMAT) {
    throw new ProgressError('not-progress', t('shell.noProgreso'));
  }
  if (!Number.isInteger(raw.v) || raw.v < 1) {
    throw new ProgressError('bad-version', t('shell.sinVersion'));
  }
  if (raw.v > PROGRESS_VERSION) {
    throw new ProgressError(
      'newer-version',
      t('shell.versionNueva'),
    );
  }
  if (!raw.games || typeof raw.games !== 'object' || Array.isArray(raw.games)) {
    throw new ProgressError('no-games', t('shell.sinJuegos'));
  }
  const exportedAt = typeof raw.exportedAt === 'string' && !Number.isNaN(Date.parse(raw.exportedAt))
    ? raw.exportedAt : null;
  return {
    v: raw.v,
    exportedAt,
    launcher: typeof raw.launcher === 'string' ? raw.launcher : null,
    instagram: normalizeInstagram(raw.instagram) || null,
    games: raw.games,
    ...(raw.mundo ? { mundo: raw.mundo } : {}),
  };
}

// Un combate a medias como intento: derrota por abandono con su hora de inicio y su equipo,
// lo mismo que guardará el launcher cuando cierre esa partida (settleAbandonedGame).
function abandonedDay(pending) {
  return normalizeDay({
    result: 'lost',
    end: 'abandoned',
    at: pending.at,
    content: pending.content,
    rom: pending.rom,
    team: pending.team,
    teamSource: pending.teamSource,
    rival: pending.rival,
    pack: pending.pack,
  });
}

function withDay(history, date, day) {
  return { ...history, days: { ...history.days, [date]: day } };
}

function sameDay(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Historial resultante de importar `incoming` (ya normalizado) sobre `local`.
 * - Los pendientes de días anteriores a hoy se convierten en derrota por abandono (los dos
 *   lados): así cuentan como intento y no los borra un día posterior de la otra copia.
 * - El pendiente local de hoy se queda como pendiente (puede haber un combate en marcha en
 *   otra ventana) salvo que el archivo tenga hoy un intento que empezó antes.
 * - Los días del archivo posteriores a hoy en este PC se ignoran (reloj distinto).
 */
/**
 * Importar: lo daily (stats, rachas, avisos) sigue la lógica de siempre; las entradas de otros
 * modos (lloron) se unen aparte, por (fecha, modo), con mergeHistory, sin informe ni avisos.
 * Un archivo sin modos se comporta exactamente igual que antes.
 */
export function mergeImportedHistory(local, incoming, today) {
  const { history, report } = mergeImportedDaily(dailyOnly(local), dailyOnly(incoming), today);
  const others = (h) => ({ ...h, pending: null, days: Object.fromEntries(Object.entries(h.days).filter(([key]) => {
    const parsed = parseDayKey(key);
    return parsed && parsed.mode !== 'daily' && parsed.date <= today;
  })) });
  const hasOthers = (h) => Boolean(h.pendings) || Object.keys(h.days).some((key) => parseDayKey(key)?.mode !== 'daily');
  if (!hasOthers(local) && !hasOthers(incoming)) return { history, report };
  const extra = mergeHistory(others(local), others(incoming));
  const days = { ...history.days, ...extra.days };
  const sorted = Object.fromEntries(Object.keys(days).sort().map((k) => [k, days[k]]));
  // Los pendientes de otros modos son los de este PC (mergeHistory conserva los del primero).
  const out = { ...history, days: sorted };
  if (extra.pendings) out.pendings = extra.pendings;
  return { history: out, report };
}

function mergeImportedDaily(local, incoming, today) {
  const report = { added: [], conflicts: [], abandoned: [], ignoredFuture: [] };
  let ours = { ...local, pending: null };
  let localToday = null;
  if (local.pending) {
    if (local.pending.date < today) {
      ours = withDay(ours, local.pending.date, abandonedDay(local.pending));
      report.abandoned.push({ date: local.pending.date, side: 'local' });
    } else {
      localToday = local.pending;
    }
  }

  let theirs = { ...incoming, pending: null, days: {} };
  for (const [date, day] of Object.entries(incoming.days)) {
    if (date > today) report.ignoredFuture.push(date);
    else theirs.days[date] = day;
  }
  const p = incoming.pending;
  if (p) {
    if (p.date > today) report.ignoredFuture.push(p.date);
    else if (!theirs.days[p.date]) {
      theirs = withDay(theirs, p.date, abandonedDay(p));
      report.abandoned.push({ date: p.date, side: 'file' });
    }
  }

  let merged = mergeHistory(ours, theirs);
  for (const date of Object.keys(theirs.days)) {
    if (!ours.days[date]) {
      if (localToday && date === localToday.date) continue; // se decide abajo
      report.added.push(date);
      continue;
    }
    const local = ours.days[date];
    const file = theirs.days[date];
    const winner = firstAttempt(local, file) === local ? 'local' : 'file';
    const kept = merged.days[date];
    // mergeHistory completa el equipo del ganador con el del otro intento si le faltaba.
    const own = winner === 'local' ? local : file;
    const teamFromOther = !own.team && Boolean(kept.team);
    report.conflicts.push({ date, winner, teamFromOther, local, file, kept });
  }

  if (localToday) {
    const fileDay = merged.days[localToday.date];
    if (fileDay && fileDay.at !== null && (localToday.at === null || fileDay.at < localToday.at)) {
      // El archivo empezó antes: su intento es el del día y el pendiente local sobra.
      report.conflicts.push({ date: localToday.date, winner: 'file', teamFromOther: false, local: localToday, file: fileDay, kept: fileDay, localPending: true });
    } else {
      if (fileDay) {
        const days = { ...merged.days };
        delete days[localToday.date];
        merged = { ...merged, days };
        report.conflicts.push({ date: localToday.date, winner: 'local', teamFromOther: false, local: localToday, file: fileDay, kept: localToday, localPending: true });
      }
      merged = { ...merged, pending: localToday };
    }
  }

  report.added.sort();
  report.conflicts.sort((a, b) => a.date.localeCompare(b.date));
  report.ignoredFuture.sort();
  return { history: merged, report };
}

function rawDayCount(raw) {
  const days = raw?.days;
  return days && typeof days === 'object' && !Array.isArray(days) ? Object.keys(days).length : 0;
}

/**
 * Plan de importación de un juego, sin aplicar nada.
 * local: { stats, history, blocked } con lo que hay en este PC (stats y history
 * normalizados; `blocked` es el HistoryError si el historial local no se puede tocar).
 * incoming: { stats, history } tal como viene en el archivo.
 */
export function planGameImport({ gameId, local, incoming, today }) {
  const plan = {
    id: gameId,
    ok: true,
    reason: null,
    warnings: [],
    stats: { chosen: 'local', before: local.stats ?? null, after: local.stats ?? null, file: null },
    history: null,
    changed: false,
  };
  const skip = (reason) => ({ ...plan, ok: false, reason, history: null, changed: false });

  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    return skip(t('shell.datosNoValidos'));
  }
  if (local.blocked) {
    return skip(t('shell.historialBloqueado', { message: local.blocked.message }));
  }

  // Historial: se normaliza antes de fusionar (rechaza otro juego o versión más nueva).
  const localHistory = local.history ?? emptyHistory(gameId);
  let incomingHistory = null;
  if (incoming.history != null) {
    try {
      incomingHistory = normalizeHistory(incoming.history, gameId);
    } catch (err) {
      if (!(err instanceof HistoryError)) throw err;
      return skip(err.code === 'wrong-game'
        ? t('shell.otroJuego', { message: err.message })
        : t('shell.historialNuevo', { message: err.message }));
    }
    const raw = incoming.history;
    const rawDays = rawDayCount(raw);
    if (rawDays && !(Number.isInteger(raw.v) && raw.v >= 1)) {
      plan.warnings.push(t('shell.sinVersionHistorial'));
    } else {
      const dropped = rawDays - Object.keys(incomingHistory.days).length;
      if (dropped > 0) plan.warnings.push(t('shell.diasIlegibles', { n: dropped }));
    }
  }

  if (incomingHistory) {
    const { history, report } = mergeImportedHistory(localHistory, incomingHistory, today);
    plan.history = { before: localHistory, after: history, ...report };
    if (report.ignoredFuture.length) {
      plan.warnings.push(t('shell.diasFuturos', { n: report.ignoredFuture.length }));
    }
  } else {
    plan.history = { before: localHistory, after: localHistory, added: [], conflicts: [], abandoned: [], ignoredFuture: [] };
  }

  // stats: la copia con más progreso (pickRicherStats); los contadores no se recalculan.
  if (incoming.stats != null) {
    const fileStats = normalizeStats(incoming.stats);
    if (!fileStats) {
      plan.warnings.push(t('shell.statsNoValidas'));
    } else {
      plan.stats.file = fileStats;
      let after = normalizeStats(pickRicherStats(local.stats, fileStats));
      // Las del archivo pueden tener más combates pero ser más antiguas que las de este PC.
      // Los contadores no se recalculan, pero lo que dice «dónde va este PC» (último día
      // jugado, su resultado y el combate de hoy a medias) se conserva: si no, el launcher
      // dejaría volver a jugar un día ya jugado aquí, o perdería un combate en marcha.
      const mine = normalizeStats(local.stats);
      if (mine && mine.lastPlayed && (!after.lastPlayed || mine.lastPlayed > after.lastPlayed)) {
        after = { ...after, lastPlayed: mine.lastPlayed, lastResult: mine.lastResult };
        plan.warnings.push(t('shell.statsConservaUltimo', { date: mine.lastPlayed }));
      }
      if (mine && mine.pending && (!after.pending || mine.pending > after.pending) && !(after.lastPlayed && after.lastPlayed >= mine.pending)) {
        after = { ...after, pending: mine.pending };
      }
      plan.stats.after = after;
      if (statsEqual(after, local.stats)) plan.stats.chosen = statsEqual(after, fileStats) ? 'same' : 'local';
      else plan.stats.chosen = 'file';
    }
  }

  const todayDay = plan.history.after.days[today];
  const statsToday = plan.stats.after?.lastPlayed === today;
  if (todayDay && !statsToday && !plan.history.before.days[today]) {
    plan.warnings.push(t('shell.hoyYaJugado'));
  }

  const historyChanged = !sameDay(plan.history.after, plan.history.before);
  // Unas stats vacías sobre nada no son un cambio (normalizeStats(null) frente a ceros).
  const statsChanged = !statsEqual(plan.stats.after, plan.stats.before)
    && (hasStats(plan.stats.after) || hasStats(plan.stats.before));
  plan.changed = historyChanged || statsChanged;
  return plan;
}

/**
 * Plan de importación completo. `local`: { [id]: { stats, history, blocked } } de los juegos
 * de este launcher (`catalog`: [{ id, name }]). Los juegos del archivo que este launcher no
 * conoce se avisan y se ignoran.
 */
export function planImport({ file, local, catalog, today, localInstagram = null, localStamps = null, localMedals = null, localSeen = null }) {
  const known = new Map(catalog.map((g) => [g.id, g]));
  const games = [];
  const warnings = [];
  for (const [id, incoming] of Object.entries(file.games)) {
    if (!known.has(id)) {
      warnings.push(t('shell.juegoDesconocido', { id }));
      continue;
    }
    games.push(planGameImport({ gameId: id, local: local[id] ?? { stats: null, history: null, blocked: null }, incoming, today }));
  }
  const mine = normalizeInstagram(localInstagram) || null;
  // El @ del archivo nunca se activa al importar: el servidor ata el @ al código
  // de dispositivo del PC donde se dio de alta, y ese código no viaja en el
  // archivo (sería como regalar una contraseña). El resumen lo explica aparte.
  let instagramNotice = null;
  if (file.instagram && file.instagram !== mine) {
    instagramNotice = (mine
      ? t('shell.arrobaOtro', { handle: file.instagram, mine })
      : t('shell.arrobaNo', { handle: file.instagram }))
      + t('shell.arrobaPorque')
      + t('shell.arrobaNoPierde', { handle: file.instagram });
  }
  // Los sellos se suman a los de este PC: un dorado nunca baja.
  let mundo = null;
  if (file.mundo) {
    const before = normalizeStamps(localStamps);
    const after = mergeStamps(before, file.mundo);
    const added = Object.keys(after.sellos).filter((n) => after.sellos[n].sello !== before.sellos[n]?.sello).length;
    // Medallas y anunciados se suman igual: un archivo que no los trae no borra nada.
    const medalsBefore = normalizeMedals(localMedals);
    const medalsAfter = mergeMedals(medalsBefore, { v: 1, medallas: file.mundo.medallas });
    const medals = {
      before: medalsBefore,
      after: medalsAfter,
      added: Object.keys(medalsAfter.medallas).length - Object.keys(medalsBefore.medallas).length,
    };
    const seenBefore = normalizeSeen(localSeen);
    const seen = { before: seenBefore, after: mergeSeen(seenBefore, { v: 1, vistos: file.mundo.vistos }) };
    medals.changed = JSON.stringify(medals.after) !== JSON.stringify(medals.before);
    seen.changed = JSON.stringify(seen.after) !== JSON.stringify(seen.before);
    const stamps = JSON.stringify(after) !== JSON.stringify(before);
    mundo = {
      before, after, added, medals, seen, stampsChanged: stamps, changed: stamps || medals.changed || seen.changed,
    };
  }
  return {
    ...(mundo ? { mundo } : {}),
    exportedAt: file.exportedAt,
    instagram: { file: file.instagram, local: mine, notice: instagramNotice },
    games,
    warnings,
    hasChanges: games.some((g) => g.ok && g.changed) || Boolean(mundo?.changed),
  };
}

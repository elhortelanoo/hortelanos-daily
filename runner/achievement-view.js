// Rejilla de sellos de la vista «Logros» (Hall of Fame): un sello por familia de logro (y por daily en
// los logros de cada daily), con sus niveles agrupados. Todo puro y de solo lectura: sale de
// `evaluateAll` y de la tabla `ACHIEVEMENTS`; no guarda nada ni toca el DOM.
//
// - Quedan fuera de la rejilla `firstTry`, `complete` y `secret`: tienen su tarjeta propia arriba.
// - Un logro oculto entero (`def.hidden`, p. ej. las fechas) no sale hasta que se consigue.
// - Un nivel oculto (`tier.hidden`) sin conseguir sale como «???»: sin número ni en los textos.
// - Nunca se enseña una racha actual: `progress` de las rachas ya es la mejor.
// - El sello de «Todos los caminos» es siempre el de una variante VISIBLE (nunca la `hideOnCard`).

import { ACHIEVEMENTS, buildContext, evaluateAll } from './achievements.js';
import { visibleVariantIds } from './rival-variant.js';
import { trainerPicFor } from './trainer-pics.js';

/** Familia → icono (ruta relativa a runner/). `winsIn` y `variants` se resuelven por daily. */
export const ACHIEVEMENT_ICONS = {
  firstWin: 'sprites/items/miracle_seed.png',
  wins: 'sprites/items/berry_pouch.png',
  winStreak: 'sprites/items/fire_stone.png',
  playDays: 'sprites/items/leftovers.png',
  playStreak: 'sprites/items/fresh_water.png',
  anyWinStreak: 'sprites/items/sitrus_berry.png',
  fullHouse: 'sprites/items/master_ball.png',
  weekTour: 'sprites/items/town_map.png',
  perfectWeek: 'sprites/items/big_pearl.png',
  dex: 'sprites/items/poke_ball.png',
  loyal: 'sprites/items/soothe_bell.png',
  allVariants: 'sprites/items/star_piece.png',
  allFirstTry: 'sprites/items/quick_claw.png',
  noLoss: 'sprites/items/full_restore.png',
  lastStand: 'sprites/items/focus_band.png',
  early: 'sprites/items/poke_flute.png',
  nightOwl: 'sprites/items/moon_stone.png',
  dateXmas: 'sprites/items/rare_candy.png',
  dateTuesday13: 'sprites/items/cleanse_tag.png',
  meta: 'sprites/items/nugget.png',
};

/** Textos de lo que aún no se ve (el número de un nivel oculto nunca sale). Viven aquí, no en la pantalla. */
export const HIDDEN_LABEL = '???';
export const NEXT_HIDDEN_TEXT = `Siguiente: ${HIDDEN_LABEL}`;

export const TIER_NAMES = { bronze: 'Bronce', silver: 'Plata', gold: 'Oro', master: 'Maestro' };

/** «Bronce: 10 (conseguido)». Un nivel oculto nunca enseña su número: sale HIDDEN_LABEL. */
function levelText(t) {
  return `${TIER_NAMES[t.tier]}: ${t.n == null ? HIDDEN_LABEL : t.n}${t.done ? ' (conseguido)' : ''}`;
}

/** Texto del tooltip del ratón (atributo title) de una celda: descripción y niveles, uno por línea. */
export function stampTitle(cell) {
  return [cell.desc, ...cell.tiers.map(levelText)].join('\n');
}

/**
 * Lo que enseña el panel que se abre al tocar un sello (solo táctil, donde no hay tooltip):
 * nombre, descripción, estado (conseguido y fecha, o lo que falta) y los niveles.
 * Es el mismo contenido que el tooltip, sin añadir nada que la rejilla no sepa: un nivel oculto
 * sigue oculto (`n: null`, texto «???»).
 */
export function stampDetail(cell) {
  const levels = cell.tiers.map((t) => ({
    tier: t.tier,
    name: TIER_NAMES[t.tier],
    n: t.n == null ? null : t.n,
    done: Boolean(t.done),
    text: levelText(t),
  }));
  let progress = null;
  if (!cell.done) {
    if (cell.nextHidden) progress = NEXT_HIDDEN_TEXT;
    else if (cell.bar && cell.bar.target > 0) progress = `Progreso: ${cell.bar.value}/${cell.bar.target}`;
  }
  return { name: cell.name, desc: cell.desc ?? '', done: Boolean(cell.done), date: cell.done ? cell.date ?? null : null, progress, levels };
}

/** Familias con tarjeta propia arriba: no entran en la rejilla. */
const EXCLUDED = new Set(['firstTry', 'complete', 'secret']);

const sortedUnique = (list) => [...new Set(list)].sort();

/** Sello de «Todos los caminos»: la variante visible ganada más recientemente, o la primera visible. */
function variantSealDay(g) {
  let latest = null;
  let fallback = null;
  for (const date of g.dates) {
    const d = g.days[date];
    const visible = visibleVariantIds(d.rom, g.id);
    if (visible.length === 0) continue;
    fallback = { rom: d.rom, rival: { v: visible[0] } }; // el día más reciente con ROM conocida
    if (d.result === 'won' && visible.includes(d.rival?.v)) latest = { rom: d.rom, rival: { v: d.rival.v } };
  }
  return latest ?? fallback;
}

function iconFor(def, g) {
  if (def.family === 'winsIn') return { kind: 'trainer', path: trainerPicFor(g.id) };
  if (def.family === 'variants') return { kind: 'seal', day: variantSealDay(g) };
  return { kind: 'item', path: ACHIEVEMENT_ICONS[def.family] ?? null };
}

/** Celda de una familia (y un daily, si aplica), o null si no debe salir. */
function buildCell(def, subject, entries) {
  const tiers = (def.tiers ?? []).map((t) => {
    const e = entries.find((x) => x.n === t.n);
    const hidden = Boolean(t.hidden);
    const done = Boolean(e?.done);
    return { tier: t.tier, n: hidden && !done ? null : t.n, hidden, done, date: done ? e.date : null, def: t };
  });
  const doneTiers = tiers.filter((t) => t.done);
  const done = tiers.length > 0 ? doneTiers.length > 0 : Boolean(entries[0]?.done);
  if (def.hidden && !done) return null;

  const top = doneTiers.at(-1) ?? null;
  const pending = tiers.find((t) => !t.done) ?? null;
  const progress = entries.find((e) => Number.isFinite(e.progress))?.progress ?? 0;
  // Texto: el del siguiente nivel pendiente; si es oculto (su número no se enseña), el del más alto
  // conseguido; con todo conseguido, el del último nivel.
  const textTier = (pending && !pending.hidden ? pending : (top ?? pending ?? tiers.at(-1)))?.def;
  const name = def.name(subject, textTier);
  const desc = def.desc(subject, textTier);

  let bar = null;
  if (tiers.length > 0) {
    if (pending && !pending.hidden) bar = { value: progress, target: pending.n };
  } else if (def.total) {
    bar = { value: progress, target: entries.find((e) => Number.isFinite(e.total))?.total ?? 0 };
  }
  const cell = {
    family: def.family,
    name,
    desc,
    icon: iconFor(def, subject),
    done,
    date: top ? top.date : (tiers.length === 0 && done ? entries[0].date : null),
    tier: top ? top.tier : (tiers.length === 0 && done ? 'gold' : null),
    tiers: tiers.map(({ def: _d, ...t }) => t),
    bar,
    nextHidden: Boolean(pending?.hidden),
    keys: entries.map((e) => e.key),
  };
  if (def.scope === 'game') cell.gameId = subject.id;
  const since = entries.find((e) => e.since)?.since ?? def.since;
  if (since) cell.since = since;
  return cell;
}

/**
 * Datos de la rejilla de sellos.
 * @param {Array<{ id: string, name?: string, boss?: string, manifest?: object }>} games
 * @param {Record<string, object>} histories historial normalizado por daily
 * @param {{ today?: string }} [opts]
 * @returns {{ sections: Array<{ id: string, title: string, cells: object[] }>, doneKeys: string[] }}
 */
export function stampsView(games, histories, { today } = {}) {
  const ctx = buildContext(games, histories, today ? { today } : undefined);
  const all = evaluateAll(ctx);
  const global = { id: 'global', title: 'GENERALES', cells: [] };
  const perGame = new Map(ctx.games.map((g) => [g.id, { id: g.id, title: g.name, cells: [] }]));
  for (const def of ACHIEVEMENTS) {
    if (EXCLUDED.has(def.family)) continue;
    const subjects = def.scope === 'game' ? ctx.games : [null];
    for (const subject of subjects) {
      if (def.applies && !def.applies(ctx, subject)) continue;
      const entries = all.filter((e) => e.family === def.family && (def.scope !== 'game' || e.gameId === subject.id));
      const cell = buildCell(def, subject, entries);
      if (!cell) continue;
      (def.scope === 'game' ? perGame.get(subject.id) : global).cells.push(cell);
    }
  }
  return {
    sections: [global, ...perGame.values()],
    doneKeys: sortedUnique(all.filter((e) => e.done).map((e) => e.key)),
  };
}

/** «Cuentan desde el 13/12» a partir de 'YYYY-MM-DD'. */
export function sinceLabel(since) {
  const [, m, d] = String(since).split('-').map(Number);
  return `Cuentan desde el ${d}/${m}`;
}

/**
 * Logros nuevos desde la última vez que se abrió la vista.
 * @param {string|null} seenRaw lo guardado en localStorage (JSON de claves) o null
 * @param {string[]} doneKeys claves conseguidas ahora
 * @param {boolean} hasHistory ¿hay algún día guardado? Sin historial no se avisa de nada ni se guarda
 * @returns {{ count: number, first: boolean, nextSeen: string|null }} nextSeen: lo que hay que
 *   guardar (lo visto antes más lo conseguido ahora: una clave vista no vuelve a contar como nueva
 *   aunque una apertura con datos incompletos no la calcule), o null si no hay que guardar nada.
 */
export function newAchievements(seenRaw, doneKeys, hasHistory) {
  let seen = null;
  if (typeof seenRaw === 'string') {
    try {
      const parsed = JSON.parse(seenRaw);
      if (Array.isArray(parsed)) seen = new Set(parsed.filter((k) => typeof k === 'string'));
    } catch { /* ilegible: como la primera vez */ }
  }
  const keys = sortedUnique(doneKeys);
  const count = hasHistory ? keys.filter((k) => !seen?.has(k)).length : 0;
  const nextSeen = hasHistory ? JSON.stringify(sortedUnique([...(seen ?? []), ...keys])) : null;
  return { count, first: seen === null, nextSeen };
}

/** Texto del aviso de logros nuevos, o null si no hay nada que avisar. */
export function noticeText({ count, first }) {
  if (!(count > 0)) return null;
  if (first) return `Logros calculados desde tu historial: ${count} ${count === 1 ? 'nuevo' : 'nuevos'}.`;
  return `${count} ${count === 1 ? 'logro nuevo' : 'logros nuevos'} desde la última vez.`;
}

// La vitrina de «Logros», sin DOM: los sellos de achievement-view.js más los que antes tenían tarjeta aparte
// («Completar todos los dailies», «Ganar al primer intento» y los ocultos ya conseguidos), repartidos en
// una vitrina general y una por daily. Un logro oculto sin conseguir no existe aquí: ni hueco ni recuento.

import { newAchievements } from '../../runner/achievement-view.js';
import { t } from '../../shared/i18n.js';

const COMPLETE_ICON = { kind: 'item', path: 'sprites/items/poke_ball.png' };
const FIRST_ICON = { kind: 'item', path: 'sprites/items/quick_claw.png' };

/** Un logro sin niveles: de oro, como los demás de una sola vez. */
const single = (key, family, data) => ({ family, tiers: [], bar: null, nextHidden: false, keys: [key], tier: data.done ? 'gold' : null, ...data });

/** «Veterano» en la vitrina de Cintia, en lugar de «Veterano de Cintia». */
export function shortName(name, boss) {
  if (!boss) return name;
  const b = boss.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // «de» y «of»: los nombres de los logros en los dos idiomas.
  const out = name.replace(new RegExp(`: ${b} · `, 'i'), ': ').replace(new RegExp(`(: | de | of )${b}$`, 'i'), '').replace(new RegExp(`^${b} `, 'i'), ''); // i18n-ok: patrón
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/**
 * @param {{ sections: Array<{ id: string, cells: object[] }> }} stamps  stampsView()
 * @param {ReturnType<typeof import('../../runner/achievements.js').achievementsFor>} ach
 * @param {(id: string) => string} bossOf  nombre del rival dentro de una frase
 * @returns {Array<{ id: string|null, cells: object[], done: number, total: number }>} la general va primero (`id` null)
 */
export function cabinetsFor(stamps, ach, bossOf) {
  const byId = new Map(stamps.sections.map((s) => [s.id, [...s.cells]]));
  const c = ach.complete;
  byId.get('global').unshift(single(c.key, 'complete', {
    name: t('logros.complete.name'), desc: t('logros.completeTodo'), icon: COMPLETE_ICON, done: c.done, date: c.date,
    bar: { value: c.beaten, target: c.total }, parts: c.games,
  }));
  for (const f of ach.firstTry) {
    byId.get(f.id)?.unshift(single(f.key, 'firstTry', {
      name: t('logros.firstTry.name', { boss: bossOf(f.id) }), desc: t('logros.firstTryDesc'), icon: FIRST_ICON, done: f.done, date: f.date, gameId: f.id,
    }));
  }
  for (const sec of ach.secret) { // solo llegan los ya conseguidos
    (byId.get(sec.gameId) ?? byId.get('global')).push(single(sec.key, 'secret', {
      name: sec.title, desc: sec.desc, icon: { kind: 'image', path: sec.stamp?.parts?.[0]?.path ?? null }, done: true, date: sec.date, gameId: sec.gameId,
    }));
  }
  return [...byId].map(([id, cells]) => ({
    id: id === 'global' ? null : id,
    cells: cells.map((cell) => ({ ...cell, id: `${cell.family}:${cell.keys[0]}`, label: shortName(cell.name, id === 'global' ? null : bossOf(id)) })),
    done: cells.filter((cell) => cell.done).length,
    total: cells.length,
  }));
}

/**
 * «Te falta poco»: los que tienen algo empezado y más cerca están de su siguiente nivel, por porcentaje.
 * Un nivel oculto no lleva barra, así que no entra.
 */
export function almostThere(cabinets, max = 3) {
  return cabinets.flatMap((c) => c.cells.map((cell) => ({ cabinet: c.id, cell })))
    .filter(({ cell }) => !cell.nextHidden && cell.bar && cell.bar.value > 0 && cell.bar.value < cell.bar.target)
    .map((x, i) => ({ ...x, i, share: x.cell.bar.value / x.cell.bar.target }))
    .sort((a, b) => b.share - a.share || (a.cell.bar.target - a.cell.bar.value) - (b.cell.bar.target - b.cell.bar.value) || a.i - b.i)
    .slice(0, max)
    .map(({ i: _i, ...x }) => x);
}

const parse = (raw) => {
  try { const list = JSON.parse(raw); return Array.isArray(list) ? list.filter((k) => typeof k === 'string') : null; } catch { return null; }
};

/** Con más logros nuevos que estos no se tapa ninguno: solo llevan la etiqueta. */
export const MAX_COVERED = 6;

/**
 * Los objetos con algo conseguido desde la última visita.
 * @returns {{ ids: Set<string>, covered: boolean, save: string|null }} `covered`: si salen tapados; `save`: lo
 *   que hay que guardar ya (la primera vez se da todo por visto), o null.
 */
export function freshIn(cabinets, seenRaw, doneKeys, hasHistory) {
  const seen = parse(seenRaw);
  if (seen === null) return { ids: new Set(), covered: false, save: newAchievements(seenRaw, doneKeys, hasHistory).nextSeen };
  const known = new Set(seen);
  const fresh = new Set(doneKeys.filter((k) => !known.has(k)));
  const ids = new Set(cabinets.flatMap((c) => c.cells).filter((cell) => cell.keys.some((k) => fresh.has(k))).map((cell) => cell.id));
  return { ids, covered: ids.size <= MAX_COVERED, save: null };
}

/** Lo guardado como visto más estas claves (ordenado y sin repetir). Nunca quita nada. */
export const withSeen = (seenRaw, keys) => JSON.stringify([...new Set([...(parse(seenRaw) ?? []), ...keys])].sort());

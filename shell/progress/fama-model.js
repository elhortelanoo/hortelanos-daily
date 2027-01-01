// La galería del Hall of Fame, sin DOM: una foto por victoria, de todos los dailies juntos.
import { hallOfFame, winFinal } from '../../runner/hall-of-fame.js';

/** Cuántos acabaron en pie, o null si no se guardaron los PS de todo el equipo (la misma regla que la tarjeta). */
export function standing(final, team) {
  const hp = final?.hp;
  if (!team?.length || !Array.isArray(hp) || hp.length !== team.length || !hp.every((m) => Number.isInteger(m?.hp))) return null;
  return hp.filter((m) => m.hp > 0).length;
}

/** ¿Acabó en pie este Pokémon? null si no se sabe. */
export const stood = (final, i) => (Number.isInteger(final?.hp?.[i]?.hp) ? final.hp[i].hp > 0 : null);

/**
 * @param {Array<{ id: string, manifest: object, history: object, stats: object|null }>} games
 * @returns {{ photos: object[], halls: Map<string, object> }} `photos`: la entrada de hallOfFame() con su daily, sus turnos
 *   y cuántos acabaron en pie, la más reciente primero. `halls`: lo de cada daily, para las notas.
 */
export function galleryOf(games) {
  const halls = new Map(games.map((g) => [g.id, hallOfFame(g.history, g.manifest, g.stats)]));
  const photos = games.flatMap((g) => halls.get(g.id).entries.map((entry) => {
    const final = winFinal(g.history, entry.date, entry.mode);
    return { key: `${g.id}:${entry.date}`, gameId: g.id, entry, final, turns: final?.turns ?? null, standing: standing(final, entry.team) };
  }));
  // Las del mismo día, por la hora del combate; sin ella, en el orden del menú.
  photos.sort((a, b) => b.entry.date.localeCompare(a.entry.date) || (Number(b.entry.at) || 0) - (Number(a.entry.at) || 0));
  return { photos, halls };
}

/** Las cifras de la nota del pie: las de un daily o la suma de todos. */
export function hallTotals(halls, id = null) {
  const list = id ? [halls.get(id)] : [...halls.values()];
  const sum = (key) => list.reduce((n, h) => n + h[key], 0);
  return { since: list.map((h) => h.since).filter(Boolean).sort()[0] ?? null, countedWins: sum('countedWins'), withoutTeam: sum('withoutTeam') };
}

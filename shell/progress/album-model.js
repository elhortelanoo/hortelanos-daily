// El álbum de cromos de la Pokédex, sin DOM: qué hueco es cada especie del daily, las metas, los filtros y los
// cromos nuevos. Lo que ha salido y lo ganado viene de dexFor (runner/daily-dex.js); aquí solo se ordena.

/** Las especies que existen en un daily (números comunes, ordenados), de su tabla de nombres. `keyOf` traduce cada id. */
export function albumIds(table, keyOf = (id) => id) {
  const ids = Object.keys(table?.species ?? {}).map(Number).filter((id) => Number.isInteger(id) && id > 0 && table.species[id]);
  return [...new Set(ids.map(keyOf).filter((id) => Number.isInteger(id)))].sort((a, b) => a - b);
}

/**
 * @param {number[]} ids  especies del daily
 * @param {Array<{ id: number, name: string, sprite: string|null, days: number, wins: number, lastWin: string|null }>} entries  dexFor().entries
 * @returns {{ total: number, seen: number, won: number, slots: object[] }} cada hueco: { id, state: 'won'|'seen'|'missing', … }.
 *   Algo que te salió y ya no está en la tabla sigue en tu álbum (`extra`), pero no cuenta para el total ni las metas.
 */
export function albumOf(ids, entries) {
  const mine = new Map(entries.map((e) => [e.id, e]));
  const known = new Set(ids);
  const slot = (id) => {
    const e = mine.get(id);
    return e ? { ...e, state: e.wins > 0 ? 'won' : 'seen' } : { id, state: 'missing', name: null, sprite: null, days: 0, wins: 0, lastWin: null };
  };
  const slots = [...ids.map(slot), ...entries.filter((e) => !known.has(e.id)).map((e) => ({ ...slot(e.id), extra: true }))];
  const counted = slots.filter((s) => !s.extra && s.state !== 'missing');
  return { total: ids.length, seen: counted.length, won: counted.filter((s) => s.state === 'won').length, slots };
}

const STEPS = [25, 50, 75, 100];

/** Las metas del álbum, al 25, 50, 75 y 100 %, redondeadas hacia arriba, y la siguiente (null con el álbum lleno). */
export function goalsOf(total, seen) {
  const goals = total > 0 ? STEPS.map((percent) => ({ percent, at: Math.ceil((total * percent) / 100) })).map((g) => ({ ...g, done: seen >= g.at })) : [];
  const next = goals.find((g) => !g.done);
  return { goals, next: next ? { ...next, left: next.at - seen } : null };
}

export const FILTERS = ['mine', 'won', 'seen', 'missing', 'all'];

/** Los huecos de un filtro. En «Los tuyos», los nuevos van primero. */
export function filterSlots(slots, filter, fresh = new Set()) {
  if (filter === 'all') return slots;
  if (filter !== 'mine') return slots.filter((s) => s.state === filter);
  const mine = slots.filter((s) => s.state !== 'missing');
  return [...mine.filter((s) => fresh.has(s.id)), ...mine.filter((s) => !fresh.has(s.id))];
}

const plain = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** ¿Encaja este Pokémon con lo escrito? Por número o por trozo del nombre, sin tildes. */
export function matches(query, { id, name }) {
  const q = plain(query).trim();
  if (!q) return true;
  if (/^\d+$/.test(q)) return Number(q) === id || String(id).padStart(3, '0').startsWith(q);
  return Boolean(name) && plain(name).includes(q);
}

/** Buscar en todo el álbum: el nombre solo encuentra lo que ya has destapado, para no adelantar nada. */
export const searchSlots = (slots, query, fresh = new Set()) => slots.filter((s) => matches(query, fresh.has(s.id) ? { id: s.id } : s));

export function pageOf(list, page, size) {
  const pages = Math.max(1, Math.ceil(list.length / size));
  const at = Math.min(Math.max(0, page), pages - 1);
  return { page: at, pages, items: list.slice(at * size, at * size + size) };
}

// ——— Cromos nuevos: qué especies de cada daily ya se han visto ({ daily: [números] }) ———

const parse = (raw) => {
  try { const v = JSON.parse(raw); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
};

/** Con más cromos nuevos que estos en un daily no se tapa ninguno: solo llevan la etiqueta. */
export const MAX_COVERED = 12;

/**
 * Los cromos nuevos de un daily. La primera vez con cromos no hay ninguno: todo se da por visto. Un álbum vacío
 * no es una visita (el progreso puede llegar después, importado), y una lista vacía guardada es como ninguna.
 * @returns {{ fresh: Set<number>, covered: boolean, save: string|null }} `covered`: si salen boca abajo; `save`: lo
 *   que hay que guardar ya, o null.
 */
export function freshStickers(raw, gameId, ids) {
  const stored = parse(raw)[gameId];
  if (!Array.isArray(stored) || !stored.length) return { fresh: new Set(), covered: false, save: ids.length ? withStickers(raw, gameId, ids) : null };
  const seen = new Set(stored);
  const fresh = new Set(ids.filter((id) => !seen.has(id)));
  return { fresh, covered: fresh.size > 0 && fresh.size <= MAX_COVERED, save: null };
}

/** Lo guardado más estas especies de un daily. Nunca quita nada. */
export function withStickers(raw, gameId, ids) {
  const all = parse(raw);
  const seen = Array.isArray(all[gameId]) ? all[gameId] : [];
  return JSON.stringify({ ...all, [gameId]: [...new Set([...seen, ...ids])].sort((a, b) => a - b) });
}

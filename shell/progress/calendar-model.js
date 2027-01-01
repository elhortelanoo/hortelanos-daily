// El calendario de victorias, sin DOM. Solo sabe de victorias: un día sin ninguna no lleva nada, así que no se
// distingue si se perdió o no se jugó, y de aquí no se pueden contar derrotas.
import { dailyOnly } from '../../runner/history.js';

/**
 * @param {Array<{ id: string, history: object }>} games
 * @returns {Map<string, string[]>} 'YYYY-MM-DD' → dailies ganados ese día, en el orden del catálogo
 */
export function winDays(games) {
  const out = new Map();
  for (const g of games) {
    for (const [date, day] of Object.entries(dailyOnly(g.history)?.days ?? {})) {
      if (day?.result !== 'won' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      out.set(date, [...(out.get(date) ?? []), g.id]);
    }
  }
  return out;
}

const pad = (n) => String(n).padStart(2, '0');

/** El mes de al lado: ('2026-12', 1) → '2027-01'. */
export function shiftMonth(month, step) {
  const [y, m] = month.split('-').map(Number);
  const at = y * 12 + (m - 1) + step;
  return `${Math.floor(at / 12)}-${pad((at % 12) + 1)}`;
}

/** Los meses que se pueden ver, del de la primera victoria al de hoy, y el último con alguna (`latest`). */
export function monthRange(days, today) {
  const now = today.slice(0, 7);
  const months = [...days.keys()].map((d) => d.slice(0, 7)).filter((m) => m <= now).sort();
  return { first: months[0] ?? now, last: now, latest: months.at(-1) ?? now };
}

/**
 * Un mes, con la semana empezando en lunes.
 * @param {string|null} gameId  solo ese daily, o null para todos
 * @returns {{ offset: number, wins: number, days: Array<{ date: string, day: number, games: string[] }> }} `offset`: huecos antes del 1
 */
export function monthOf(days, month, gameId = null) {
  const [y, m] = month.split('-').map(Number);
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const list = Array.from({ length }, (_, i) => {
    const date = `${month}-${pad(i + 1)}`;
    return { date, day: i + 1, games: (days.get(date) ?? []).filter((id) => !gameId || id === gameId) };
  });
  return { offset: (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7, wins: list.reduce((n, d) => n + d.games.length, 0), days: list };
}

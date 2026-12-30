/** Scoreboard counters (battle_counters): one row per (daily, day, mode) plus one with day 'all'. */

/**
 * Adds the fight held in ONE row (of `attempts` or `horte_days`) to a counter row. `where` must
 * pick that row by its key AND the random token this request wrote on it, so a repeated or losing
 * request adds nothing. `keyParam` is the day of the counter row (the fight's day or 'all').
 * A row without result only adds to `started`; a win cuts the rival's streak, a defeat grows it.
 * `newcomer` (SQL, 0 or 1): whether it was that player's first fight of the day, in any daily.
 */
export function addFightSql({ table, mode, started, keyParam, where, newcomer = '0' }) {
  const beaten = `IFNULL(result IN ('lost', 'left'), 0)`;
  const next = 'CASE WHEN excluded.wins > 0 THEN 0 ELSE streak + excluded.losses + excluded.lefts END';
  return `INSERT INTO battle_counters
      (game_id, play_date, mode, started, wins, losses, lefts, streak, best_streak, best_turns, perfect, newcomers)
    SELECT game_id, ${keyParam}, ${mode}, ${started},
      IFNULL(result = 'won', 0), IFNULL(result = 'lost', 0), IFNULL(result = 'left', 0),
      ${beaten}, ${beaten},
      CASE WHEN result = 'won' THEN turns END,
      IFNULL(result = 'won' AND alive_count = 6, 0), ${newcomer}
    FROM ${table} WHERE ${where}
    ON CONFLICT (game_id, play_date, mode) DO UPDATE SET
      started = started + excluded.started,
      wins = wins + excluded.wins,
      losses = losses + excluded.losses,
      lefts = lefts + excluded.lefts,
      streak = ${next},
      best_streak = MAX(best_streak, ${next}),
      best_turns = CASE WHEN excluded.best_turns IS NULL THEN best_turns
        WHEN best_turns IS NULL THEN excluded.best_turns
        ELSE MIN(best_turns, excluded.best_turns) END,
      perfect = perfect + excluded.perfect,
      newcomers = newcomers + excluded.newcomers`;
}

/** Open fights younger than this are not counted yet; older ones are a rival win. */
export const UNFINISHED_AFTER_MS = 2 * 3_600_000;
/** Open fights younger than this are "fighting now". */
export const FIGHTING_MS = 20 * 60_000;

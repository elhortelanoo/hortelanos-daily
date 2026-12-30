/** Shared by the tests of fights, scoreboard and Horte. */
import { expectedSeed } from '../src/seed.js';

export const DAY = '2027-02-10';
export const NOON = `${DAY}T12:00:00Z`;

export const pc = (name) => `pc-${name}`.padEnd(14, '0');
export const tryId = (name) => `try-${name}`.padEnd(12, '0');

/** Body of /attempt for device `who`; `extra` overrides anything. */
export const fight = (who, extra = {}) => {
  const game = extra.game_id || 'dailygold';
  const date = extra.play_date || DAY;
  return {
    game_id: game,
    play_date: date,
    seed: expectedSeed(game, date),
    mode: 'daily',
    device_id: pc(who),
    attempt_id: tryId(who),
    ...extra,
  };
};

/** Body of /win for the same device and fight (`attempt_id: undefined` = old launcher). */
export const win = (who, instagram, extra = {}) => {
  const { mode, ...body } = fight(who, extra);
  return { ...body, instagram };
};

/** Everything stored, to check that a request wrote nothing. */
export const snapshot = (query) => [
  'daily_wins', 'attempts', 'battle_counters', 'attempt_quota', 'horte_days', 'device_identities', 'released_handles',
  'event_clears', 'day_teams',
].map((t) => query(`SELECT * FROM ${t}`));

export const counters = (query, game = 'dailygold', date = DAY, mode = 'daily') => query(
  `SELECT started, wins, losses, lefts, streak, best_streak, best_turns, perfect FROM battle_counters
   WHERE game_id = '${game}' AND play_date = '${date}' AND mode = '${mode}'`,
)[0] || null;

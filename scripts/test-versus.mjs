// «Tú contra Horte»: quién gana, qué filas salen y cuándo no se enseña (shared/versus.js).
import assert from 'node:assert/strict';
import { mineFromDay, versusOf } from '../shared/versus.js';

const mine = (result, turns = null, alive = null, rivals = null, extra = {}) => ({ result, turns, alive, rivals, ...extra });
const horte = (result, turns = null, alive = null, rivals = null, extra = {}) => ({
  game_id: 'dailygold', play_date: '2026-03-10', attempted: true, published: true, result, turns, alive_count: alive, rivals_down: rivals, better: 27, ...extra,
});
const vs = (m, h, o = {}) => versusOf({ mine: m, horte: h, today: '2026-03-10', ...o });
const winner = (m, h) => vs(m, h).winner;

// Gana quien venció.
assert.equal(winner(mine('won'), horte('lost')), 'me');
assert.equal(winner(mine('lost'), horte('won')), 'horte');
assert.equal(winner(mine('won'), horte('left')), 'me', 'abandonar es perder');
// Ganan los dos: menos turnos.
assert.equal(winner(mine('won', 12), horte('won', 15)), 'me');
assert.equal(winner(mine('won', 15), horte('won', 12)), 'horte');
assert.equal(winner(mine('won', 12), horte('won', 12)), 'tie');
assert.equal(winner(mine('won'), horte('won', 12)), null);
assert.equal(winner(mine('won', 12, 6, 6), horte('won', null, 1, 6)), null);
// Pierden los dos: más rivales tumbados y, si empatan, más turnos.
assert.equal(winner(mine('lost', 3, 0, 4), horte('lost', 30, 0, 2)), 'me');
assert.equal(winner(mine('lost', 30, 0, 2), horte('lost', 3, 0, 4)), 'horte');
assert.equal(winner(mine('lost', 20, 0, 3), horte('lost', 18, 0, 3)), 'me');
assert.equal(winner(mine('lost', 18, 0, 3), horte('lost', 20, 0, 3)), 'horte');
assert.equal(winner(mine('lost', 18, 0, 3), horte('lost', 18, 0, 3)), 'tie');
assert.equal(winner(mine('lost', 18, 0, 3), horte('lost', null, 0, 3)), null);
assert.equal(winner(mine('lost', 18, 0, null), horte('lost', 9, 0, 3)), null, 'falta el dato que decide');
assert.equal(winner(mine('lost', null, null, 5), horte('lost', 9, 0, 3)), 'me', 'los turnos no hacen falta');
assert.equal(winner(mine('won'), horte(null)), null);

// Filas y textos.
const full = vs(mine('won', 14, 3, 6), horte('lost', 20, 0, 4));
assert.deepEqual(full.rows.map((r) => [r.key, r.label, r.mine, r.horte]), [
  ['result', 'Resultado', 'Victoria', 'Derrota'],
  ['rivals', 'rivales tumbados', '6', '4'],
  ['turns', 'turnos aguantados', '14', '20'],
  ['alive', 'Pokémon en pie', '3', '0'],
]);
assert.equal(full.verdict, '¡Tú has podido y Horte no!');
assert.equal(vs(mine('won', 12), horte('won', 15)).verdict, '¡Has ganado en menos turnos que Horte!');
assert.equal(vs(mine('lost', 9, 0, 5), horte('lost', 6, 0, 4)).verdict, '¡Has aguantado más que Horte!');
assert.equal(vs(mine('lost', 9, 0, 2), horte('won', 6, 1, 6)).verdict, 'Esta vez gana Horte');
assert.equal(vs(mine('won', 12), horte('won', 12)).verdict, 'Empate');

// El mejor número de cada fila.
const best = (m, h) => Object.fromEntries(vs(m, h).rows.map((r) => [r.key, r.best]));
assert.deepEqual(best(mine('lost', 9, 0, 5), horte('lost', 6, 0, 4)), { result: null, rivals: 'me', turns: 'me', alive: null });
assert.deepEqual(best(mine('won', 9, 2, 6), horte('won', 6, 1, 6)), { result: null, rivals: null, turns: 'horte', alive: 'me' }, 'ganando los dos, menos turnos es mejor');
assert.equal(vs(mine('won', 9), horte('won', 6)).rows.find((r) => r.key === 'turns').label, 'turnos para ganar');
assert.equal(best(mine('won', 14, 3, 6), horte('lost', 20, 0, 4)).turns, null, 'si no acabaron igual, los turnos no se comparan');
assert.equal(best(mine('won', 14), horte('won')).turns, null, 'falta uno');
assert.equal(full.better, '27 lo han hecho mejor que Horte hoy');
assert.deepEqual(vs(mine('won', 14), horte('won')).rows.map((r) => [r.key, r.mine, r.horte]),
  [['result', 'Victoria', 'Victoria'], ['turns', '14', '—']], 'sin dato en los dos no hay fila');
assert.equal(vs(mine('won', 14), horte('won')).verdict, null);
assert.equal(vs(mine('won'), horte('lost', 1, 0, 0, { better: 1 })).better, '1 lo ha hecho mejor que Horte hoy');
assert.equal(vs(mine('won'), horte('lost', 1, 0, 0, { better: 0 })).better, 'Nadie lo ha hecho mejor que Horte hoy');
assert.equal(vs(mine('won'), horte('lost', 1, 0, 0, { better: null })).better, null);
assert.equal(vs(mine('won'), horte('lost', 1, 0, 0, { better: 0 }), { today: '2026-03-11' }).better, 'Nadie lo ha hecho mejor que Horte');
assert.equal(vs(mine('won'), horte('lost'), { today: '2026-03-11' }).better, '27 lo han hecho mejor que Horte');

// Sin publicar: solo la frase.
assert.deepEqual(vs(mine('won', 3), { attempted: true, published: false }), { published: false, text: 'Horte ya ha jugado. Su resultado sale a medianoche.' });

// Cuándo no se enseña.
assert.equal(vs(mine('won'), { attempted: false, published: false }), null);
assert.equal(vs(null, horte('won')), null, 'no has terminado');
assert.equal(vs(mine(null), horte('won')), null);
assert.equal(vs(mine('won', 1, 1, 1, { mode: 'lloron' }), horte('won')), null);
assert.equal(vs(mine('won'), horte('won'), { handle: 'elhortelanoo' }), null);
assert.equal(vs(mine('won'), horte('won'), { handle: '@ElHortelanoo' }), null);
assert.ok(vs(mine('won'), horte('won'), { handle: 'otra_persona' }));
assert.equal(vs(mine('won'), null), null);
assert.equal(versusOf(), null);

// Del historial local.
assert.equal(mineFromDay(undefined), null);
assert.deepEqual(mineFromDay({ result: 'lost', mode: 'daily', fight: { turns: 9, alive: 0, rivals: 3 } }), { result: 'lost', mode: 'daily', turns: 9, alive: 0, rivals: 3 });
assert.deepEqual(mineFromDay({ result: 'won', final: { turns: 11, hp: [{ hp: 3, max: 9 }, { hp: 0, max: 9 }] } }),
  { result: 'won', mode: 'daily', turns: 11, alive: 1, rivals: null }, 'victoria antigua: solo final');
assert.equal(mineFromDay({ result: 'won', final: { turns: 11, hp: [{ hp: 3, max: 9 }, null] } }).alive, null);
assert.equal(mineFromDay({ result: 'won', mode: 'lloron' }).mode, 'lloron');

console.log('versus: ok');

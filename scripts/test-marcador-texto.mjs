// Lo que se enseña del marcador y las frases del final del combate (shared/marcador-texto.js).
import assert from 'node:assert/strict';
import { MIN_FIGHTS, afterFight, allTimeRows, endPhrase, extremesOf, factsOf, gamePhrase, parseMarcador, sidesOf, stripText } from '../shared/marcador-texto.js';
import esMarcador from '../shared/i18n/es/marcador.js';
import enMarcador from '../shared/i18n/en/marcador.js';

const c = (rivals, players, extra = {}) => ({ fights: rivals + players, rivals, players, ...extra });
assert.equal(MIN_FIGHTS, 20);

// Tira: plurales, singulares, cero y miles.
assert.equal(stripText(c(312, 28)), 'Hoy: Rivales 312 – 28 Jugadores');
assert.equal(stripText(c(1, 1)), 'Hoy: Rival 1 – 1 Jugador');
assert.equal(stripText(c(0, 0)), 'Hoy: Rivales 0 – 0 Jugadores');
assert.equal(stripText(c(12345, 23456)), 'Hoy: Rivales 12.345 – 23.456 Jugadores');
assert.deepEqual(sidesOf(c(1, 2)), { rivals: 'Rival 1', players: '2 Jugadores' });
assert.equal(enMarcador.rivales({ n: 1, v: '1' }), 'Rival 1');
assert.equal(enMarcador.jugadores({ n: 0, v: '0' }), '0 Players');
assert.equal(esMarcador.jugadores({ n: 1, v: '1' }), '1 Jugador');

// Fichas de hoy. «1 de cada N»: nada por debajo de 20 combates.
const facts = (total, g) => Object.fromEntries(factsOf(total, g).map((f) => [f.key, `${f.value} ${f.label}`]));
assert.deepEqual(facts(c(312, 28, { people: 127 }), { a: c(1, 1, { perfect: 3 }), b: c(1, 1, { perfect: 1 }), d: c(1, 1, { perfect: null }) }),
  { fights: '340 combates hoy', odds: '1 de 12 gana su combate', people: '127 han jugado hoy', perfect: '4 ganaron con el equipo entero' });
const odds = (total) => facts(total).odds ?? null;
assert.equal(odds(c(18, 1)), null);
assert.equal(odds(c(19, 1)), '1 de 20 gana su combate');
assert.equal(odds(c(70, 30)), '1 de 3 gana su combate');
assert.equal(odds(c(20, 0)), 'Nadie ha ganado aún');
assert.equal(odds(c(0, 20)), 'Todos ganan de momento');
assert.equal(odds(c(4, 16)), null, 'redondea a 1 sin haber ganado todos');
assert.deepEqual(facts(c(0, 0)), {});
assert.deepEqual(factsOf(undefined), []);
assert.deepEqual(facts(c(0, 1, { people: 1 }), { a: c(0, 1, { perfect: 1 }) }), { fights: '1 combate hoy', people: '1 ha jugado hoy', perfect: '1 ganó con el equipo entero' });
assert.equal(facts(c(3, 1, { people: null })).people, undefined, 'un servidor que no lo diga');

// Una sola frase por daily.
assert.equal(gamePhrase(c(0, 0)), 'Sin combates');
assert.equal(gamePhrase(c(97, 2, { streak: 41, best_turns: 11 })), 'Lleva 41 seguidos sin perder');
assert.equal(gamePhrase(c(71, 9, { streak: 4, best_turns: 11 })), 'Más rápido: 11 turnos');
assert.equal(gamePhrase(c(71, 9, { streak: 4, best_turns: 1 })), 'Más rápido: 1 turno');
assert.equal(gamePhrase(c(66, 12, { streak: 30, best_turns: 11 }), { easiest: true }), 'El más asequible de hoy');
assert.equal(gamePhrase(c(3, 0, { streak: 3, best_turns: null })), 'Lleva 3 seguidos sin perder');
assert.equal(gamePhrase(c(1, 0, { streak: 1, best_turns: null })), '');

// Desde que empezó la cuenta.
const all = (o = {}) => ({ total: c(4120, 502), games: { a: c(9, 1, { best_streak: 88, best_turns: 9 }), b: c(9, 1, { best_streak: 14, best_turns: 7 }) }, hardest: { id: 'b', fights: 122, players: 2 }, ...o });
const names = (id) => ({ a: 'Cintia', b: 'Steven' })[id];
const table = (o) => Object.fromEntries(allTimeRows(all(o), ['a', 'b'], names).map((r) => [r.key, r.value]));
assert.deepEqual(table(), { total: '4120 – 502', streak: 'Cintia, 88', hardest: 'Steven, 1 de 61', turns: '7 turnos' });
assert.equal(table({ hardest: { id: 'b', fights: 61, players: 0 } }).hardest, 'Steven, 0 de 61');
assert.equal(table({ hardest: null }).hardest, undefined);
assert.equal(table({ hardest: { id: 'z', fights: 61, players: 1 } }).hardest, undefined, 'un daily que no está en el menú');
assert.equal(table({ games: { a: c(9, 1, { best_streak: 14 }), b: c(9, 1, { best_streak: 14 }) } }).streak, 'Cintia, Steven, 14', 'empate');
assert.deepEqual(allTimeRows(null, [], names), []);

// «Después de pelear» en el menú.
const after = (won, counts) => afterFight({ won, boss: 'Cintia', counts })?.title ?? null;
assert.deepEqual(afterFight({ won: true, boss: 'Cintia', counts: c(97, 2) }), { title: '¡Solo 2 han podido hoy con Cintia!', text: 'Hoy se han ganado 2 de 99 combates.' });
assert.equal(after(true, c(97, 1)), '¡Solo 1 ha podido hoy con Cintia!');
assert.equal(after(true, c(97, 0)), null, 'esta victoria puede no estar en el marcador');
assert.equal(after(true, c(97, 11)), null);
assert.equal(after(true, c(5, 1)), null, 'menos de 20 combates');
assert.equal(after(false, c(97, 2, { streak: 42 })), 'Cintia lleva 42 seguidos. Mañana, revancha.');
assert.equal(after(false, c(97, 2, { streak: 2 })), null);
assert.equal(afterFight(), null);

// El hueso y el más asequible.
const games = { a: c(29, 1), b: c(15, 15), c: c(20, 10), d: c(19, 0) };
assert.deepEqual(extremesOf(games), { hardest: 'a', easiest: 'b' });
assert.deepEqual(extremesOf({ a: c(29, 1), d: c(19, 0) }), { hardest: null, easiest: null }, 'un solo candidato');
assert.deepEqual(extremesOf({ a: c(18, 2), b: c(36, 4) }), { hardest: null, easiest: null }, 'empatan');
assert.deepEqual(extremesOf({ a: c(27, 3), b: c(27, 3), c: c(10, 10) }), { hardest: null, easiest: 'c' });
assert.deepEqual(extremesOf({ a: c(29, 1), b: c(10, 10), c: c(20, 20) }), { hardest: 'a', easiest: null });
assert.deepEqual(extremesOf(games, ['b', 'c']), { hardest: 'c', easiest: 'b' }, 'solo los del catálogo');
assert.deepEqual(extremesOf(undefined), { hardest: null, easiest: null });

// Final del combate.
const day = (o) => ({ streak: 0, best_streak: 0, wins: 50, fights: 100, cut_streak: 0, ...o });
const boss = 'Cintia';
assert.equal(endPhrase({ won: true, boss, day: day({ cut_streak: 41 }) }), 'Le has cortado una racha de 41 combates');
assert.equal(endPhrase({ won: true, boss, day: day({ cut_streak: 5, wins: 1 }) }), 'Le has cortado una racha de 5 combates', 'la racha manda');
assert.equal(endPhrase({ won: true, boss, day: day({ cut_streak: 4 }) }), null);
assert.equal(endPhrase({ won: true, boss, day: day({ wins: 2, fights: 20 }) }), '¡Solo 2 han podido hoy con Cintia!');
assert.equal(endPhrase({ won: true, boss, day: day({ wins: 10, fights: 20 }) }), '¡Solo 10 han podido hoy con Cintia!');
assert.equal(endPhrase({ won: true, boss, day: day({ wins: 11 }) }), null);
assert.equal(endPhrase({ won: true, boss, day: day({ wins: 1, fights: 30 }) }), '¡Eres la primera persona que puede hoy con Cintia!');
assert.equal(endPhrase({ won: true, boss, day: day({ wins: 1, fights: 19 }) }), null);
assert.equal(endPhrase({ won: true, boss, day: day({ wins: 0 }) }), null);
assert.equal(endPhrase({ won: false, boss, day: day({ streak: 42 }) }), 'Cintia lleva 42 seguidos. Mañana, revancha.');
assert.equal(endPhrase({ won: false, boss, day: day({ streak: 2 }) }), null);
assert.equal(endPhrase({ won: false, boss, day: day({ streak: 1 }) }), null);
for (const bad of [null, undefined, {}, { streak: -4, cut_streak: -9, wins: -1, fights: -20 }, { streak: '42', cut_streak: '41' }]) {
  assert.equal(endPhrase({ won: true, boss, day: bad }), null);
  assert.equal(endPhrase({ won: false, boss, day: bad }), null);
}
assert.equal(endPhrase(), null);

// Respuesta del servidor: forma rara → nada.
const total = c(312, 28, { fighting: 3 });
const ok = { date: '2026-01-01', today: total, games: { dailygold: c(5, 1, { streak: 4, best_streak: 9, best_turns: null, perfect: 0 }) },
  all_time: { ...c(900, 100), games: { dailygold: c(9, 1) }, hardest_day: { game_id: 'dailygold', fights: 61, players: 1 } }, chill: { today: c(1, 0), games: {}, all_time: { ...c(2, 0), games: {} } } };
const parsed = parseMarcador(ok);
assert.equal(parsed.today.fighting, 3);
assert.equal(parsed.games.dailygold.best_turns, null);
assert.equal(parsed.games.dailygold.best_streak, 9);
assert.equal(parsed.allTime.total.players, 100);
assert.deepEqual(parsed.allTime.hardest, { id: 'dailygold', fights: 61, players: 1 });
assert.equal(parsed.chill.allTime.hardest, null);
assert.equal(parsed.chill.today.fights, 1);
assert.equal(parsed.chill.allTime.total.rivals, 2);
for (const bad of [null, [], 'x', {}, { games: {} }, { today: total }, { today: { fights: 1 }, games: {} },
  { today: { fights: -1, rivals: 0, players: 0 }, games: {} }, { today: { fights: 1.5, rivals: 1, players: 0 }, games: {} },
  { today: { fights: '1', rivals: 1, players: 0 }, games: {} }]) assert.equal(parseMarcador(bad), null, JSON.stringify(bad));
const partial = parseMarcador({ today: total, games: { dailyred: 'x' }, all_time: 7, chill: null });
assert.deepEqual([partial.games, partial.allTime, partial.chill], [{}, null, null]);

console.log('marcador-texto: ok');

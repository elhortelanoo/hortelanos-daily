// Lo que se enseña del marcador y las frases del final del combate (shared/marcador-texto.js).
import assert from 'node:assert/strict';
import { MIN_FIGHTS, endPhrase, extremesOf, oddsText, parseMarcador, sidesOf, stripText } from '../shared/marcador-texto.js';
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

// «1 de cada N»: nada por debajo de 20 combates.
assert.equal(oddsText(c(18, 1)), null);
assert.equal(oddsText(c(19, 1)), 'Gana 1 de cada 20');
assert.equal(oddsText(c(90, 10)), 'Gana 1 de cada 10');
assert.equal(oddsText(c(70, 30)), 'Gana 1 de cada 3');
assert.equal(oddsText(c(20, 0)), 'Aún no ha ganado nadie');
assert.equal(oddsText(c(0, 20)), 'De momento ganan todos');
assert.equal(oddsText(c(4, 16)), null, 'redondea a 1 sin haber ganado todos');
assert.equal(oddsText(c(0, 0)), null);
assert.equal(oddsText(undefined), null);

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
  all_time: { ...c(900, 100), games: { dailygold: c(9, 1) } }, chill: { today: c(1, 0), games: {}, all_time: { ...c(2, 0), games: {} } } };
const parsed = parseMarcador(ok);
assert.equal(parsed.today.fighting, 3);
assert.equal(parsed.games.dailygold.best_turns, null);
assert.equal(parsed.games.dailygold.best_streak, 9);
assert.equal(parsed.allTime.total.players, 100);
assert.equal(parsed.chill.today.fights, 1);
assert.equal(parsed.chill.allTime.total.rivals, 2);
for (const bad of [null, [], 'x', {}, { games: {} }, { today: total }, { today: { fights: 1 }, games: {} },
  { today: { fights: -1, rivals: 0, players: 0 }, games: {} }, { today: { fights: 1.5, rivals: 1, players: 0 }, games: {} },
  { today: { fights: '1', rivals: 1, players: 0 }, games: {} }]) assert.equal(parseMarcador(bad), null, JSON.stringify(bad));
const partial = parseMarcador({ today: total, games: { dailyred: 'x' }, all_time: 7, chill: null });
assert.deepEqual([partial.games, partial.allTime, partial.chill], [{}, null, null]);

console.log('marcador-texto: ok');

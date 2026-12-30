// Pokédex de todos: la lógica pura de la pestaña «Todos» (shell/dex-todos.js).
import assert from 'node:assert/strict';
import { MIN_FIGHTS, odds, dexAllModel } from '../shell/dex-todos.js';

assert.equal(MIN_FIGHTS, 20);
assert.deepEqual(odds(19, 19), { kind: 'few' });
assert.deepEqual(odds(0, 0), { kind: 'few' });
assert.deepEqual(odds(20, 0), { kind: 'none' });
assert.deepEqual(odds(20, 20), { kind: 'all' });
assert.deepEqual(odds(20, 15), { kind: 'most' }); // 1,33 redondea a 1
assert.deepEqual(odds(20, 13), { kind: 'n', n: 2 });
assert.deepEqual(odds(8640, 720), { kind: 'n', n: 12 });
assert.deepEqual(odds(20, 1), { kind: 'n', n: 20 });

const model = dexAllModel({
  since: '2026-12-30', fights: 120, wins: 10, pokemon: 3,
  species: [{ species: 25, fights: 30, wins: 3 }, { species: 445, fights: 90, wins: 0 }, { species: 6, fights: 5, wins: 5 }, { species: 0, fights: 3, wins: 1 }],
}, [{ id: 445, days: 4 }, { id: 999, days: 1 }]);
assert.deepEqual(model.species.map((s) => s.id), [445, 25, 6], 'de más a menos combates');
assert.deepEqual(model.species.map((s) => s.mine), [4, 0, 0]);
assert.deepEqual(model.species.map((s) => s.odds.kind), ['none', 'n', 'few']);
assert.deepEqual([model.fights, model.pokemon, model.odds], [120, 3, { kind: 'n', n: 12 }]);
assert.equal(model.empty, false);
assert.equal(dexAllModel({ fights: 0, wins: 0, pokemon: 0, species: [] }).empty, true);
assert.equal(dexAllModel(null), null);
assert.equal(dexAllModel({ error: 'not_found' }), null);
console.log('Pokédex de todos: lógica ok');

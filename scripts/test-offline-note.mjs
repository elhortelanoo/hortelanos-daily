import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { OFFLINE_NOTE, netNoteKey, showOfflineNote } from '../runner/offline-note.js';
import en from '../shared/i18n/en/runner.js';
import es from '../shared/i18n/es/runner.js';

let ok = 0;
const test = (name, fn) => { fn(); ok += 1; console.log(`  ok  ${name}`); };
const base = { touch: true, online: false, practice: false, playAvailable: true };

test('texto pedido', () => {
  assert.equal(OFFLINE_NOTE, 'Sin conexión: si no vuelve durante el combate, hoy no contará en el ranking');
});
test('sin conexión, en táctil y en el combate del día: se muestra', () => {
  assert.equal(showOfflineNote(base), true);
});
test('con conexión: no se muestra (desaparece si vuelve antes de empezar)', () => {
  assert.equal(showOfflineNote({ ...base, online: true }), false);
});
test('práctica: no se muestra', () => {
  assert.equal(showOfflineNote({ ...base, practice: true }), false);
});
test('ya jugado hoy (no hay botón Jugar): no se muestra', () => {
  assert.equal(showOfflineNote({ ...base, playAvailable: false }), false);
});
test('escritorio (no táctil): no se muestra', () => {
  assert.equal(showOfflineNote({ ...base, touch: false }), false);
});
test('estado de red desconocido: no se muestra', () => {
  assert.equal(showOfflineNote({ ...base, online: undefined }), false);
});

const game = { playing: true, online: false, practice: false, daily: true, remote: 'unsent', handle: 'me.player' };
test('sin intento en el servidor: avisa de que no contará si la red no vuelve a tiempo', () => {
  assert.equal(netNoteKey(game), 'runner.netUnsent');
  assert.equal(netNoteKey({ ...game, remote: null }), 'runner.netUnsent');
  assert.equal(netNoteKey({ ...game, handle: null }), 'runner.netUnsentNoHandle');
});
test('con el intento ya en el servidor: se enviará al volver la red', () => {
  assert.equal(netNoteKey({ ...game, remote: 'confirmed' }), 'runner.netSent');
  assert.equal(netNoteKey({ ...game, remote: 'confirmed', handle: null }), 'runner.netSentNoHandle');
});
test('servidor sin /attempt: con @ la victoria sale igual; sin @ no hay nada que avisar', () => {
  assert.equal(netNoteKey({ ...game, remote: 'legacy' }), 'runner.netSent');
  assert.equal(netNoteKey({ ...game, remote: 'legacy', handle: null }), null);
});
test('con red, fuera de la partida, en práctica o en Modo Chill: nada', () => {
  for (const change of [{ online: true }, { playing: false }, { practice: true }, { daily: false }]) {
    assert.equal(netNoteKey({ ...game, ...change }), null);
  }
});
test('los textos, en español e inglés: solo «no contará» si el servidor no tiene el intento, y sin @ no se habla del ranking', () => {
  for (const [dict, goesOn, ranking, lost] of [
    [es, /el combate sigue/, /ranking/i, /no contará|no se sumará/],
    [en, /the battle goes on/, /leaderboard/i, /won't/],
  ]) {
    for (const key of ['netSent', 'netSentNoHandle', 'netUnsent', 'netUnsentNoHandle']) assert.match(dict[key], goesOn, key);
    assert.doesNotMatch(dict.netSent, lost);
    assert.doesNotMatch(dict.netSentNoHandle, lost);
    assert.match(dict.netUnsent, lost);
    assert.match(dict.netUnsentNoHandle, lost);
    assert.doesNotMatch(dict.netSentNoHandle, ranking);
    assert.doesNotMatch(dict.netUnsentNoHandle, ranking);
  }
  assert.equal(es.netSent, 'Sin conexión: el combate sigue. Si ganas, se enviará al volver la red');
});
test('el aviso va dentro de la consola, apilado con el de x2 y con su botón de cerrar', () => {
  const html = readFileSync(new URL('../runner/index.html', import.meta.url), 'utf8');
  const stack = html.slice(html.indexOf('class="float-notes"'), html.indexOf('id="rank-note"'));
  assert.ok(html.indexOf('id="console"') < html.indexOf('class="float-notes"'));
  for (const id of ['net-note', 'net-note-close', 'speed-note']) assert.ok(stack.includes(`id="${id}"`), id);
});
console.log(`offline-note: ${ok} ok, 0 fallos`);

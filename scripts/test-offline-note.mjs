import assert from 'node:assert/strict';
import { OFFLINE_NOTE, showOfflineNote } from '../runner/offline-note.js';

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
console.log(`offline-note: ${ok} ok, 0 fallos`);

#!/usr/bin/env node
// Instalación automática de packs (shell/pack-install.js). Run: node scripts/test-pack-install.mjs
import assert from 'node:assert/strict';
import { failureNotice, installEach } from '../shell/pack-install.js';

const pending = ['dailysteven', 'dailycintia', 'dailyred'].map((gameId) => ({ gameId }));
const notice = "Actualiza Hortelano's Daily para recibir esta versión";
const tried = [];
const result = await installEach(pending, async (item) => {
  tried.push(item.gameId);
  if (item.gameId === 'dailysteven') throw new Error(notice);
});
assert.deepEqual(tried, ['dailysteven', 'dailycintia', 'dailyred']);
console.log('  ok  un pack rechazado no detiene a los demás juegos');
assert.deepEqual(result.installed, ['dailycintia', 'dailyred']);
assert.deepEqual(result.failed.map((f) => f.gameId), ['dailysteven']);
console.log('  ok  se sabe cuáles se han instalado y cuáles no');
const names = { dailysteven: 'Daily Steven' };
assert.equal(failureNotice(result.failed, (id) => names[id], (e) => e.message), `Daily Steven: ${notice}`);
assert.equal(failureNotice([], () => '', String), '');
console.log('  ok  el aviso nombra el juego y da el motivo');
console.log('\n3 pruebas ok');

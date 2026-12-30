// SOLO PARA `npm run probar:marcador`. Lo añade ese servidor a la pantalla de juego; dev/ no está en
// desktop-www ni en los recursos de Tauri (scripts/test-dev-hooks.mjs).
// No inventa resultados: en un combate de verdad deja a 1 PS a los rivales o a tu equipo (en la RAM del
// emulador, como scripts/verify-battle-end.mjs), y el juego decide, cuenta turnos y todo lo demás.
import { unwrapSaveState } from '../runner/archive-party.js';
import { readParty } from '../runner/battle-end.js';

const EWRAM = 0x02000000;
const MON = 100;
const PARTY = 600;

let rig = null; // 'win' | 'lose'
let emu = null;
let found = null; // { bases, offset, slots }
let locating = false;

const app = document.querySelector('.app');
const panel = document.createElement('div');
panel.id = 'atajo-prueba';
panel.hidden = true;
panel.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:2147483647;display:flex;gap:6px;align-items:center;'
  + 'background:#000c;color:#fff;border:1px dashed #fc0;border-radius:8px;padding:6px 8px;font:12px system-ui';
const label = document.createElement('span');
label.textContent = 'Atajo de prueba';
panel.append(label);
const buttons = [['win', 'Ganar rápido'], ['lose', 'Perder rápido']].map(([id, text]) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.atajo = id;
  button.textContent = text;
  button.title = id === 'win' ? 'Rivales a 1 PS: ataca y caen' : 'Tu equipo a 1 PS';
  button.addEventListener('mousedown', (e) => e.preventDefault()); // el teclado sigue en el juego
  button.addEventListener('click', () => { rig = rig === id ? null : id; paint(); button.blur(); });
  panel.append(button);
  return button;
});
document.body.append(panel);

function paint() {
  for (const b of buttons) {
    const on = b.dataset.atajo === rig;
    b.style.cssText = `font:12px system-ui;cursor:pointer;border-radius:5px;padding:4px 8px;border:1px solid #fc0;${on ? 'background:#fc0;color:#000' : 'background:#222;color:#fff'}`;
  }
  label.textContent = rig ? (rig === 'win' ? 'Rivales a 1 PS en combate' : 'Tu equipo a 1 PS en combate') : 'Atajo de prueba';
}
paint();

/** Dónde está la RAM del juego dentro de la memoria del emulador (hace falta tener ya equipo). */
async function locate() {
  const manifest = window.hortelano.manifest;
  const response = await fetch(new URL(`../games/${manifest.id}/archive/symbols.json`, import.meta.url));
  const symbols = await response.json();
  const { state } = await emu.saveState();
  const party = unwrapSaveState(new Uint8Array(await state.arrayBuffer())).read(symbols.gPlayerParty, PARTY).slice();
  if (readParty(party).length < 6) return null;
  const offset = symbols.gPlayerParty - EWRAM;
  const heap = emu.getEmscriptenModule().HEAPU8;
  const bases = [];
  for (let i = heap.indexOf(party[0]); i !== -1; i = heap.indexOf(party[0], i + 1)) {
    let same = i >= offset;
    for (let mon = 0; same && mon < 6; mon += 1) {
      for (let j = 0; j < 32; j += 1) if (heap[i + mon * MON + j] !== party[mon * MON + j]) { same = false; break; }
    }
    if (same) bases.push(i - offset);
  }
  return bases.length ? { bases, offset, slots: manifest.battle.opponentParties } : null;
}

// Solo a quien tiene los PS enteros: nunca se revive ni se sube a nadie.
function weaken(heap, at) {
  const hp = heap[at + 0x56] | (heap[at + 0x57] << 8);
  const max = heap[at + 0x58] | (heap[at + 0x59] << 8);
  if (max > 1 && max < 1000 && hp === max) { heap[at + 0x56] = 1; heap[at + 0x57] = 0; }
}

setInterval(() => {
  const playing = app.dataset.state === 'playing' && Boolean(window.hortelano?.emulator);
  panel.hidden = !playing;
  if (!playing) { rig = null; emu = null; found = null; paint(); return; }
  if (window.hortelano.emulator !== emu) { emu = window.hortelano.emulator; found = null; }
  if (!rig || !found) return;
  const heap = emu.getEmscriptenModule().HEAPU8;
  for (const base of found.bases) {
    const own = base + found.offset;
    if (rig === 'lose') for (let i = 0; i < 6; i += 1) weaken(heap, own + i * MON);
    else for (const slot of found.slots) for (let i = 0; i < 6; i += 1) weaken(heap, own + slot * PARTY + i * MON);
  }
}, 50);

setInterval(async () => {
  if (!rig || found || locating || !emu) return;
  locating = true;
  try { found = await locate(); } catch (err) { console.warn('atajo de prueba', err); }
  locating = false;
}, 1000);

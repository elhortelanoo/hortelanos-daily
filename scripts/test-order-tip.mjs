// Aviso «¿Quién sale primero?» (runner/order-tip.js): cuándo sale, y que ninguna pulsación hecha con él
// abierto, ni la que lo cierra, llega al juego.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ORDER_TIP_KEY, createOrderTip, createTipMemory } from '../runner/order-tip.js';

const DAY = '2026-12-29';
const NEXT = '2026-12-30';
const fakeStorage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

function world(storage = fakeStorage()) {
  const win = new EventTarget();
  const game = []; // lo que recibe el juego
  const frames = [];
  let pads = [];
  const nav = { getGamepads: () => pads };
  const control = () => Object.assign(new EventTarget(), { focus() { win.focused = this; }, blur() { if (win.focused === this) win.focused = null; }, closest: () => true });
  const box = { hidden: true };
  const ok = control();
  const never = Object.assign(control(), { checked: false });
  const tip = createOrderTip({ box, ok, never, memory: createTipMemory(() => storage), win, nav, raf: (fn) => frames.push(fn) });
  // El emulador escucha después que el aviso (en document, sin captura).
  for (const type of ['keydown', 'keypress', 'keyup']) win.addEventListener(type, (e) => game.push(`${type} ${e.code}`));
  const key = (type, code, extra = {}) => {
    const e = Object.assign(new Event(type, { cancelable: true }), { code, key: code === 'Space' ? ' ' : code, repeat: false, ...extra });
    win.dispatchEvent(e);
    return e;
  };
  const touch = (button) => { if (!tip.takes(button)) game.push(`touch ${button}`); };
  const setPad = (down = [], axes = [0, 0]) => {
    pads = [null, { id: 'p', index: 1, connected: true, mapping: 'standard', timestamp: 1, axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), touched: false, value: down.includes(i) ? 1 : 0 })) }];
  };
  const frame = () => { for (const fn of frames.splice(0)) fn(); };
  /** Lo que lee el juego del mando. */
  const padSeen = () => { const p = nav.getGamepads()[1]; return [...p.buttons.flatMap((b, i) => (b.pressed || b.value ? [i] : [])), ...p.axes.filter(Boolean).map((v) => `eje ${v}`)]; };
  const open = (day = DAY) => { tip.prepare(day); tip.show(); };
  return { win, nav, game, box, ok, never, tip, key, touch, setPad, frame, padSeen, open, storage };
}

// --- Cerrar con el teclado: ni la pulsación, ni su repetición, ni soltarla -------------------
for (const code of ['Enter', 'NumpadEnter', 'KeyX', 'Escape']) {
  const w = world();
  w.open();
  assert.equal(w.box.hidden, false);
  w.key('keydown', code, { repeat: true });
  assert.equal(w.box.hidden, false, 'una tecla que ya venía pulsada no lo cierra');
  assert.equal(w.key('keydown', code).defaultPrevented, true);
  assert.equal(w.box.hidden, true, `${code} cierra`);
  w.key('keypress', code);
  w.key('keydown', code, { repeat: true });
  w.key('keyup', code);
  assert.deepEqual(w.game, [], `${code}: nada llega al juego`);
  w.key('keydown', code); w.key('keyup', code);
  assert.deepEqual(w.game, [`keydown ${code}`, `keyup ${code}`], 'la siguiente pulsación ya es del juego');
}
{ // otras teclas: ni cierran ni pasan, tampoco durante la carga ni las que sigan pulsadas al cerrar
  const w = world();
  w.tip.prepare(DAY);
  w.key('keydown', 'KeyX'); w.key('keyup', 'KeyX');
  assert.equal(w.box.hidden, true);
  w.tip.show();
  assert.equal(w.win.focused, w.ok);
  for (const code of ['KeyZ', 'ArrowUp', 'ShiftRight', 'Space']) { w.key('keydown', code); w.key('keyup', code); }
  w.key('keydown', 'KeyX', { ctrlKey: true }); w.key('keyup', 'KeyX');
  assert.equal(w.box.hidden, false);
  w.key('keydown', 'ArrowUp');
  w.ok.dispatchEvent(new Event('click'));
  assert.equal(w.box.hidden, true, 'el botón cierra');
  w.key('keydown', 'ArrowUp', { repeat: true }); w.key('keyup', 'ArrowUp');
  assert.deepEqual(w.game, []);
  // Si se perdió el «soltar» (cambio de ventana), una pulsación nueva sí cuenta.
  w.tip.cancel(); w.open(NEXT); w.key('keydown', 'KeyX'); w.key('keydown', 'KeyX');
  assert.deepEqual(w.game, ['keydown KeyX']);
}
{ // el tabulador va del botón a la casilla y vuelve
  const w = world();
  w.open();
  const tab = (target) => { const e = Object.assign(new Event('keydown', { cancelable: true }), { code: 'Tab', key: 'Tab' }); Object.defineProperty(e, 'target', { value: target }); w.win.dispatchEvent(e); };
  tab(w.ok); assert.equal(w.win.focused, w.never);
  tab(w.never); assert.equal(w.win.focused, w.ok);
}
{ // mando táctil
  const w = world();
  w.touch('a'); assert.deepEqual(w.game, ['touch a'], 'sin aviso, todo pasa'); w.game.length = 0;
  w.open();
  for (const b of ['start', 'b', 'dpad', 'select']) w.touch(b);
  assert.equal(w.box.hidden, false);
  w.touch('a');
  assert.equal(w.box.hidden, true);
  assert.deepEqual(w.game, []);
  w.touch('start'); assert.deepEqual(w.game, ['touch start']);
}
for (const a of [0, 1]) { // mando de consola: A cierra, y el juego no la ve hasta soltarla y volver a pulsar
  const w = world();
  w.setPad([a]);
  w.open();
  w.frame();
  assert.equal(w.box.hidden, false, 'un botón que ya venía pulsado no lo cierra');
  w.setPad([9, 12], [0, -1]); w.frame();
  assert.deepEqual(w.padSeen(), []);
  assert.equal(w.box.hidden, false, 'START y la cruceta no lo cierran');
  w.setPad([12, a], [0, -1]); w.frame();
  assert.equal(w.box.hidden, true);
  assert.deepEqual(w.padSeen(), [], 'lo que sigue pulsado no llega');
  w.setPad([a, 9]);
  assert.deepEqual(w.padSeen(), [9], 'un botón nuevo sí');
  w.setPad([]); assert.deepEqual(w.padSeen(), []);
  w.setPad([a]); assert.deepEqual(w.padSeen(), [a]);
  w.setPad([12], [0, -1]); assert.deepEqual(w.padSeen(), [12, 'eje -1']);
  w.tip.cancel();
  w.setPad([a]);
  assert.equal(w.nav.getGamepads()[1].buttons[a].pressed, true);
}

// --- Cuándo sale -----------------------------------------------------------------------------
{
  const storage = fakeStorage();
  const shows = (day, w = world(storage)) => { w.open(day); return !w.box.hidden; };
  assert.equal(shows(DAY), true);
  assert.equal(shows(DAY), false, 'una vez al día, sea cual sea el daily o el modo: la clave es única');
  assert.equal(storage.getItem(ORDER_TIP_KEY), DAY);
  const w = world(storage);
  assert.equal(shows(NEXT, w), true);
  w.never.checked = true; w.key('keydown', 'Enter');
  assert.equal(shows('2026-12-31'), false, 'casilla marcada: nunca más');
}
{ // si no toca, no estorba
  const storage = fakeStorage(); storage.setItem(ORDER_TIP_KEY, DAY);
  const w = world(storage);
  w.open(); w.key('keydown', 'Enter'); w.touch('a');
  assert.deepEqual(w.game, ['keydown Enter', 'touch a']);
}
{ // casilla marcada pero partida cerrada sin cerrar el aviso: no cuenta como «no volver a mostrar»
  const w = world(); w.open(); w.never.checked = true; w.tip.cancel();
  assert.equal(w.box.hidden, true);
  w.key('keydown', 'Enter'); assert.deepEqual(w.game, ['keydown Enter']);
  assert.equal(w.storage.getItem(ORDER_TIP_KEY), DAY);
}
{ // sin almacenamiento: sale y se cierra igual, sin repetirse en la misma página
  const broken = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } };
  const w = world(broken);
  w.open(); assert.equal(w.box.hidden, false);
  w.key('keydown', 'Enter'); w.open(); assert.equal(w.box.hidden, true);
}
{ // conexión con la app: solo en partidas del día, después de la carga, y todo el mando táctil pregunta antes
  const app = readFileSync(new URL('../runner/app.js', import.meta.url), 'utf8').replace(/\r/g, '');
  assert.match(app, /if \(!practiceSeed\) orderTip\.prepare\(runDate\);\n\s*coverUntilDrawn\(canvas, showOrderTip\);/);
  assert.match(app, /if \(state !== 'playing'\) orderTip\.cancel\(\);/);
  for (const listener of app.split("addEventListener('pointerdown'").slice(1).filter((s) => /setPointerCapture/.test(s.slice(0, 260)))) {
    assert.match(listener.slice(0, 260), /orderTip\.takes\([\s\S]*setPointerCapture/);
  }
}
{ // el nombre de la opción es el del menú de la ROM: SWITCH solo con la ROM en inglés
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  assert.match(read('runner/index.html'), /<span id="order-tip-switch">CAMBIAR<\/span>/);
  assert.match(read('runner/app.js'), /if \(packHasLocale\(packManifest, lang\(\)\)\) \$\('order-tip-switch'\)\.textContent = t\('runner\.orderSwitch'\);/);
  assert.equal((await import('../shared/i18n/en/runner.js')).default.orderSwitch, 'SWITCH');
}
console.log('order-tip: ok');

// «Jugar» bloqueado mientras se genera un equipo pasado (runner/play-gate.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPlayGate, MAX_WAIT_MS } from '../runner/play-gate.js';

const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const setup = () => {
  const changes = []; const timers = new Map(); let id = 0;
  const gate = createPlayGate({
    onChange: (closed) => changes.push(closed),
    schedule: (fn, ms) => { assert.equal(ms, MAX_WAIT_MS); timers.set(++id, fn); return id; },
    cancel: (n) => timers.delete(n),
  });
  return { gate, changes, timers };
};

{ // se cierra en el acto, devuelve el resultado y se abre al acabar
  const { gate, changes, timers } = setup();
  const job = deferred();
  const run = gate.during(() => job.promise);
  assert.equal(gate.closed, true);
  job.resolve('equipo');
  assert.equal(await run, 'equipo');
  assert.equal(gate.closed, false);
  assert.deepEqual(changes, [true, false]);
  assert.equal(timers.size, 0);
}
{ // si la generación falla también se abre, y el error llega a quien la pidió
  const { gate } = setup();
  await assert.rejects(gate.during(async () => { throw new Error('sin red'); }), /sin red/);
  assert.equal(gate.closed, false);
}
{ // dos a la vez (cambiar de fecha a medias): no se abre hasta que acaban las dos
  const { gate, changes } = setup();
  const a = deferred(); const b = deferred();
  const runs = [gate.during(() => a.promise), gate.during(() => b.promise)];
  a.resolve(); await runs[0];
  assert.equal(gate.closed, true);
  b.resolve(); await runs[1];
  assert.equal(gate.closed, false);
  assert.deepEqual(changes, [true, false]);
}
{ // colgada: el tope la abre, y si acaba después no descuenta dos veces
  const { gate, timers } = setup();
  const slow = deferred(); const other = deferred();
  const first = gate.during(() => slow.promise);
  [...timers.values()][0]();
  assert.equal(gate.closed, false);
  const second = gate.during(() => other.promise);
  slow.resolve(); await first;
  assert.equal(gate.closed, true);
  other.resolve(); await second;
  assert.equal(gate.closed, false);
}
{ // la app lo usa en las dos entradas a una partida y en la única que genera equipos
  const app = readFileSync(new URL('../runner/app.js', import.meta.url), 'utf8');
  assert.match(app, /async function startRun\(\) \{\s*if \(starting \|\| playGate\.closed\) return;/);
  assert.match(app, /playGate\.during\(async \(\) => .*loadArchiveParty\(/);
  assert.equal(app.match(/loadArchiveParty\(/g).length, 1);
}
{ // ese emulador solo lo arranca «Ver equipo»: ni al entrar, ni al cambiar de modo, de día o de fecha
  const app = readFileSync(new URL('../runner/app.js', import.meta.url), 'utf8');
  assert.match(app, /onClick\(ui\.archivePreview, \(\) => \{ showArchivePreview\(\); \}\);/);
  assert.equal(app.match(/showArchivePreview\(/g).length, 2, 'su definición y el botón');
  assert.equal(app.match(/playGate\.during\(/g).length, 1, '«Jugar» solo se bloquea mientras se genera');
}
{ // y al revés: con una partida en marcha ni se cambia la fecha ni se genera nada
  const app = readFileSync(new URL('../runner/app.js', import.meta.url), 'utf8');
  assert.match(app, /return \['loading', 'playing'\]\.includes\(app\.dataset\.state\);/);
  assert.match(app, /async function showArchivePreview\(\) \{\s*if \(!archiveEnabled\(\) \|\| gameRunning\(\)\) return;/);
  assert.match(app, /function setState\(state\) \{\s*app\.dataset\.state = state;[^}]*showArchiveLock\(\);/, 'se bloquea y se libera con cada cambio de estado');
  assert.equal(app.match(/archivePreview\.disabled = /g).length, 1, 'el botón solo se toca en un sitio');
}
{ // «Luchar» con una partida en marcha: ni el botón ni la función la tocan. Se ejecuta el código de la app.
  const app = readFileSync(new URL('../runner/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const source = (name) => app.match(new RegExp(`^function ${name}\\(\\) \\{\\n[\\s\\S]*?^\\}$`, 'm'))[0];
  const run = (state, { closed = false, fightReady = true } = {}) => {
    const calls = [];
    const ui = { archiveDate: {}, archivePreview: {}, archiveFight: {}, archiveLock: {}, randomFight: {}, randomMore: {}, randomAgain: {} };
    const env = {
      app: { dataset: { state } }, ui, playGate: { closed }, fightReady, previewBusy: false,
      archiveSeed: 7, starting: false, selectedMode: 'daily', offersArchive: () => true,
      location: { href: 'http://localhost/runner/?game=x' },
      history: { replaceState: (a, b, url) => calls.push(`url ${url.search}`) },
      renderTitle: () => calls.push('renderTitle'), startRun: () => calls.push('startRun'),
    };
    const seed = new Function(...Object.keys(env), `let practiceSeed = null; let practiceRandom = false;
      ${['gameRunning', 'showArchiveLock', 'fightArchiveTeam'].map(source).join('\n')}
      showArchiveLock(); fightArchiveTeam(); return practiceSeed;`)(...Object.values(env));
    assert.equal(ui.randomFight.disabled, state !== 'title' || closed, '«Combate al azar», igual');
    return { calls, seed, disabled: ui.archiveFight.disabled };
  };
  for (const state of ['loading', 'playing']) {
    assert.deepEqual(run(state), { calls: [], seed: null, disabled: true }, state);
  }
  // Al terminar vuelve, y entonces sí empieza la práctica.
  assert.deepEqual(run('title'), { calls: ['url ?game=x&seed=7', 'renderTitle', 'startRun'], seed: 7, disabled: false });
  assert.equal(run('title', { fightReady: false }).disabled, true, 'sin equipo generado sigue desactivado');
  assert.deepEqual(run('title', { closed: true }), { calls: [], seed: null, disabled: true });
  assert.equal(app.match(/archiveFight\.disabled = /g).length, 1, 'el botón solo se toca en un sitio');
}
console.log('play-gate: ok');

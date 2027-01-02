// La pantalla de «Mundo de Campeones» (mundo/). No es un daily: sin semilla, intento, ranking, historial ni
// estadísticas, y sin una sola petición al servidor del ranking. Reutiliza las piezas sueltas de runner/ y
// shared/; lo que solo existía dentro de runner/app.js (mando, volumen, pantalla completa) está copiado aquí.
//
// Lo propio: lee el bloque MUNDOCAMP-STATE1 (mundo/protocol.js) para guardar la partida en cada punto de
// guardado (mundo/save-store.js), seguir un combate a medias (mundo/fight.js), marcar lo que no se puede
// deshacer cargando un estado (mundo/marks.js) y dar sellos y medallas. Antes de arrancar le dice al juego los
// sellos dorados y lo ya anunciado (mundo/conf.js).

import { Nostalgist } from '../runner/vendor/nostalgist.js';
import { createSlowMonitor } from '../runner/slow-monitor.js';
import { createExitGuard } from '../runner/exit-guard.js';
import { createHaptics, directionPressed } from '../runner/pad-feel.js';
import { DEFAULT_VOLUME, createLongPress, initialVolume, rememberVolume, toggleMute } from '../runner/sound-toggle.js';
import { SPEED_CONFIG, createSpeedControl, createSpeedWatchdog, loadSpeed, saveSpeed } from '../runner/game-speed.js';
import { gameFileUrls, loadGameFiles } from '../runner/game-files.js';
import { onFirstFrame } from '../runner/first-frame.js';
import { downloadedKey, formatMegabytes, measureDownload, needsDownloadNote } from '../runner/download-size.js';
import { CAMP_LAYERS, crearCampamento } from '../runner/campamento.js';
import { unwrapSaveState } from '../runner/archive-party.js';
import { gunzip, gzip } from '../runner/fight-saver.js';
import { sha256Hex } from '../runner/resume-roms.js';
import { createInputGate } from '../runner/order-tip.js';
import { registerServiceWorker } from '../shared/sw-register.js';
import { applyI18n, lang, setLang, t } from '../shared/i18n.js';
import { mountLangSwitch } from '../shared/lang-switch.js';
import { EXTRA_ID, loadExtra, loadPack, packBase, previewOn } from '../shared/mundo-extra.js';
import { GOLD, loadStamps } from '../shared/mundo-sellos.js';
import { HOTKEY_CONFIG } from './hotkeys.js';
import { payPrize, settlePrizes } from './prizes.js';
import { announced, loadMedals, loadSeen, mask, saveSeen } from '../shared/mundo-medallas.js';
import { albumCount, albumGrid, championName, loadName, medalCount } from '../shared/mundo-album.js';
import { BLOCK_SIZE, MODE, RESULT, WHERE, createTracker, nextFight, parseBlock, wouldLose } from './protocol.js';
import { createBlockReader, createStateTaker } from './live.js';
import { createSaveLock, createSaveStore, savedProblem } from './save-store.js';
import { injectConf } from './conf.js';
import { createKeeper, createLedger, resumePlan } from './marks.js';
import {
  FIGHT_KEY, RESET_KEYS, createFightStore, createMundoLive, createMundoSaver, inspectFight, loadSymbols,
} from './fight.js';

const EWRAM = 0x02000000;
const SAVE_TRIES = 3;
const LOAD_TRIES = 60; // unos 30 s con el juego corriendo
const VOLUME_KEY = `hortelano:mundo:volume`;

const $ = (id) => document.getElementById(id);
/** Como onClick de runner/app.js: el botón suelta el foco, que si no se quedaría las teclas del juego. */
function onClick(button, handler) {
  button.addEventListener('click', (event) => {
    event.preventDefault();
    button.blur();
    handler();
  });
}
const app = document.querySelector('.app');
const screen = $('screen');
applyI18n();
// Con una partida guardada, cambiar de idioma pregunta antes: la partida solo vale en el suyo.
const langSwitch = mountLangSwitch($('lang-switch'), { beforeReload: (code) => { void changeLang(code); return false; } });
const touchQuery = window.matchMedia('(pointer: coarse)');
registerServiceWorker({ touch: touchQuery.matches });

// Fondo «Campamento», como en los dailies; parado mientras se juega.
const portraitQuery = window.matchMedia('(pointer: coarse) and (orientation: portrait)');
const landscapeQuery = window.matchMedia('(pointer: coarse) and (orientation: landscape)');
let camp = null;
function frameCamp() {
  const narrow = portraitQuery.matches || window.innerWidth <= 640;
  return { foco: narrow ? 62 : 34, minEscala: narrow ? $('camp').offsetHeight / 313 : 0 };
}
try {
  camp = crearCampamento($('camp-canvas'), { ...CAMP_LAYERS, ...frameCamp(), ritmo: 25 });
} catch (err) {
  console.warn('Fondo no disponible', err);
}
function updateCamp() {
  try { camp?.pausa(app.dataset.state === 'loading' || app.dataset.state === 'playing' || landscapeQuery.matches); } catch { /* solo es el fondo */ }
}
function paintPadScene() {
  if (!portraitQuery.matches) return;
  try {
    const from = $('camp-canvas');
    const to = $('pad-scene');
    to.width = from.width;
    to.height = from.height;
    to.getContext('2d').drawImage(from, 0, 0);
  } catch { /* sin foto: fondo liso */ }
}
// El álbum va bajo la pantalla; en móvil horizontal no cabe ahí y va debajo de la consola.
function placeAlbum() {
  if (landscapeQuery.matches) $('console').after($('sellos'));
  else $('frame').append($('sellos'));
}
placeAlbum();
for (const query of [portraitQuery, landscapeQuery]) {
  query.addEventListener('change', () => {
    placeAlbum();
    const { foco, minEscala } = frameCamp();
    camp?.encuadre(foco, minEscala);
    updateCamp();
  });
}

function paintAlbum() {
  const stamps = loadStamps();
  const medals = loadMedals();
  $('sellos-count').textContent = albumCount(stamps);
  $('medallas-count').textContent = medalCount(medals, stamps);
  $('sellos-grid').replaceChildren(albumGrid(document, stamps, medals));
}

// --- Sonido: el mismo arreglo que runner/app.js, con un volumen maestro sobre lo que cree el emulador. -------
let volume = initialVolume(readSession(VOLUME_KEY), null);
let lastVolume = rememberVolume(volume, DEFAULT_VOLUME);
let muted = false; // mientras se recupera una partida
const audioContexts = [];
const volumeGains = [];
const NativeAudioContext = window.AudioContext;
if (NativeAudioContext) {
  window.AudioContext = class extends NativeAudioContext {
    constructor(...args) {
      super(...args);
      audioContexts.push(this);
      const master = this.createGain();
      master.gain.value = muted ? 0 : volume / 100;
      master.connect(this.destination);
      Object.defineProperty(this, 'destination', { configurable: true, enumerable: true, get: () => master });
      volumeGains.push(master);
    }
  };
}
function readSession(key) { try { return sessionStorage.getItem(key); } catch { return null; } }
function writeSession(key, value) { try { sessionStorage.setItem(key, value); } catch { /* sin almacenamiento */ } }
function applyVolume() {
  for (const node of volumeGains) {
    try { node.gain.value = muted ? 0 : volume / 100; } catch { /* cerrado */ }
  }
}
function showVolume() {
  const silent = volume <= 0;
  $('volume').value = String(volume);
  $('volume-value').textContent = String(volume);
  $('sound').setAttribute('aria-pressed', String(silent));
  $('sound').setAttribute('aria-label', t(silent ? 'runner.soundOn' : 'runner.soundOff'));
  $('sound').querySelector('.icon-sound-on')?.toggleAttribute('hidden', silent);
  $('sound').querySelector('.icon-sound-off')?.toggleAttribute('hidden', !silent);
}
function commitVolume(next) {
  volume = next;
  lastVolume = rememberVolume(volume, lastVolume);
  writeSession(VOLUME_KEY, String(volume));
  showVolume();
  applyVolume();
}
const soundControl = document.querySelector('.sound-control');
let volumeTimer = null;
function setVolumePanel(open) {
  clearTimeout(volumeTimer);
  volumeTimer = open ? setTimeout(() => setVolumePanel(false), 4000) : null;
  soundControl.classList.toggle('is-open', open);
  if (touchQuery.matches) $('sound').setAttribute('aria-expanded', String(open));
}
const soundPress = createLongPress({ onLong: () => setVolumePanel(true) });
$('volume').addEventListener('input', () => {
  commitVolume(Number($('volume').value));
  if (soundControl.classList.contains('is-open')) setVolumePanel(true);
});
$('sound').addEventListener('pointerdown', () => { if (touchQuery.matches && !$('sound').disabled) soundPress.start(); });
for (const type of ['pointerup', 'pointercancel', 'pointerleave']) $('sound').addEventListener(type, () => soundPress.end());
$('sound').addEventListener('contextmenu', (event) => { if (touchQuery.matches) event.preventDefault(); });
onClick($('sound'), () => {
  if (soundPress.consume()) return;
  const next = toggleMute(volume, lastVolume);
  lastVolume = next.lastVolume;
  commitVolume(next.volume);
});
document.addEventListener('pointerdown', (event) => {
  if (touchQuery.matches && !soundControl.contains(event.target)) setVolumePanel(false);
});
if (!touchQuery.matches) $('sound').removeAttribute('aria-expanded');

// --- Pantalla completa (copiada de runner/app.js). ----------------------------------------------------------
let pseudoFullscreen = false;
const canFullscreen = () => Boolean(document.fullscreenEnabled) || touchQuery.matches;
const fullscreenActive = () => Boolean(document.fullscreenElement) || pseudoFullscreen;
function showFullscreen() {
  const active = fullscreenActive();
  $('console').classList.toggle('is-fs', active);
  document.documentElement.classList.toggle('fs-lock', pseudoFullscreen);
  $('fs-label').textContent = t(active ? 'runner.fullscreenExitShort' : 'runner.fullscreen');
  $('fullscreen').setAttribute('aria-label', t(active ? 'runner.fullscreenExit' : 'runner.fullscreen'));
  $('fullscreen').querySelector('.icon-fs-enter')?.toggleAttribute('hidden', active);
  $('fullscreen').querySelector('.icon-fs-exit')?.toggleAttribute('hidden', !active);
}
function enterFullscreen() {
  if (fullscreenActive()) return;
  const simulate = () => {
    if (!touchQuery.matches) return;
    pseudoFullscreen = true;
    showFullscreen();
  };
  if (!document.fullscreenEnabled) { simulate(); return; }
  try { Promise.resolve($('console').requestFullscreen()).catch(simulate); } catch { simulate(); }
}
function leaveFullscreen() {
  if (document.fullscreenElement) {
    try { Promise.resolve(document.exitFullscreen()).catch(() => {}); } catch { /* ya no está */ }
  }
  if (pseudoFullscreen) {
    pseudoFullscreen = false;
    showFullscreen();
  }
}
onClick($('fullscreen'), () => { if (fullscreenActive()) leaveFullscreen(); else enterFullscreen(); });
document.addEventListener('fullscreenchange', showFullscreen);

// --- Aviso de lentitud y x2 ----------------------------------------------------------------------------------
const slowMonitor = createSlowMonitor();
const speedControl = createSpeedControl();
const speedWatchdog = createSpeedWatchdog();
let speedChoice = loadSpeed();
let speedTimer = null;
let slowFrame = 0;

function slowWatchTick(now) {
  slowFrame = requestAnimationFrame(slowWatchTick);
  if (document.hidden) return;
  if (speedControl.fast) { slowMonitor.reset(); return; }
  if (slowMonitor.tick(now)) {
    stopSlowWatch();
    if (readSession('hortelano:slow-note-shown')) return;
    writeSession('hortelano:slow-note-shown', '1');
    $('slow-note').hidden = false;
  }
}
function startSlowWatch() {
  if (slowFrame || readSession('hortelano:slow-note-shown')) return;
  slowMonitor.reset();
  slowFrame = requestAnimationFrame(slowWatchTick);
}
function stopSlowWatch() {
  if (slowFrame) cancelAnimationFrame(slowFrame);
  slowFrame = 0;
}
function showSpeed() {
  const fast = session ? speedControl.fast : speedChoice === 'x2';
  $('speed').textContent = fast ? 'x2' : 'x1';
  $('speed').setAttribute('aria-pressed', String(fast));
}
function speedWatchTick() {
  const emu = session?.emu;
  if (!emu || document.hidden || $('exit-dialog').open || emu.getStatus?.() === 'paused') { speedWatchdog.reset(); return; }
  let frames;
  try { frames = emu.getEmscriptenModule().Browser?.mainLoop?.currentFrameNumber; } catch { return; }
  if (!speedWatchdog.sample(frames, performance.now())) return;
  applySpeed(false);
  $('speed-note').hidden = false;
}
function applySpeed(fast) {
  speedControl.set(fast);
  clearInterval(speedTimer);
  speedTimer = speedControl.fast ? setInterval(speedWatchTick, 250) : null;
  speedWatchdog.reset();
  slowMonitor.reset();
  showSpeed();
}
onClick($('speed'), () => {
  speedChoice = $('speed').getAttribute('aria-pressed') === 'true' ? 'x1' : 'x2';
  saveSpeed(speedChoice);
  $('speed-note').hidden = true;
  if (session) applySpeed(speedChoice === 'x2');
  else showSpeed();
});
document.addEventListener('visibilitychange', () => { slowMonitor.reset(); speedWatchdog.reset(); });
for (const [button, note] of [['slow-note-close', 'slow-note'], ['speed-note-close', 'speed-note'], ['save-note-close', 'save-note']]) {
  onClick($(button), () => { $(note).hidden = true; });
}

// --- Estado de la pantalla -----------------------------------------------------------------------------------
let manifest = null;
let base = null;
let session = null; // la partida en marcha
let starting = false;
const store = createSaveStore();
const lock = createSaveLock();
const ledger = createLedger({ store });
const fights = createFightStore();
let symbols = null; // las direcciones del pack; null si no las trae o aún no se han podido leer
let gate = null; // corta teclado y mando mientras se repite un combate
function canSave() {
  try {
    return Boolean(globalThis.indexedDB && globalThis.navigator?.locks && typeof CompressionStream === 'function' && globalThis.crypto?.subtle);
  } catch {
    return false; // almacenamiento bloqueado
  }
}

function setState(state) {
  app.dataset.state = state;
  if (state !== 'playing') uncover();
  const playing = state === 'playing';
  langSwitch.setDisabled(playing || state === 'loading');
  document.documentElement.classList.toggle('is-playing', playing);
  if (state === 'loading') paintPadScene();
  updateCamp();
  $('sound').disabled = !playing;
  $('volume').disabled = !playing;
  $('fullscreen').disabled = !playing || !canFullscreen();
  if (!playing) setVolumePanel(false);
  if (touchQuery.matches && state !== 'playing' && state !== 'loading') leaveFullscreen();
}

let stopCover = null;
function uncover() {
  stopCover?.();
  stopCover = null;
  delete app.dataset.cover;
}
function coverUntilDrawn(canvas) {
  uncover();
  try {
    app.dataset.cover = 'on';
    const stop = onFirstFrame(canvas, () => {
      app.dataset.cover = 'out';
      const timer = setTimeout(uncover, 300);
      stopCover = () => clearTimeout(timer);
    });
    if (app.dataset.cover === 'on') stopCover = stop;
  } catch { uncover(); }
}

function saveNote(key) {
  $('save-note-text').textContent = t(key);
  $('save-note').hidden = false;
}

let toastTimer = null;
function toast(key) {
  clearTimeout(toastTimer);
  $('toast').textContent = t(key);
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 1800);
}

function showError(heading, text, retry = true) {
  $('error-heading').textContent = t(heading);
  $('error-text').textContent = text;
  $('retry').hidden = !retry;
  setState('error');
}

// --- El juego corriendo --------------------------------------------------------------------------------------
/**
 * Se cumple cuando el juego está corriendo de verdad: con la pestaña oculta o la pregunta de salir abierta no
 * pasa nada en él, así que ahí no cuentan los intentos ni los plazos. Falla si esa partida ya se ha cerrado.
 */
function whenRunning(current) {
  return new Promise((resolve, reject) => {
    let timer = null;
    const look = () => {
      const gone = session !== current;
      if (!gone && (document.hidden || $('exit-dialog').open)) return;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
      if (gone) reject(new Error('partida cerrada')); // i18n-ok: interno
      else resolve();
    };
    timer = setInterval(look, 250);
    document.addEventListener('visibilitychange', look);
    look();
  });
}

// --- Guardar -------------------------------------------------------------------------------------------------
/** Guarda el estado de ahora como la partida. Lanza si no se ha podido. */
async function writeSave(current) {
  // Cuántos combates quedan detrás de este punto: los de cuando se llegó a él.
  const { covers } = current;
  const bytes = await current.takeState();
  // Los datos salen del propio estado, no de la lectura de antes: es lo que volverá al cargarlo.
  const block = parseBlock(unwrapSaveState(bytes).read(EWRAM + current.reader.offset, BLOCK_SIZE));
  if (!block || !block.game || block.result || block.mode === MODE.BATTLE || block.where === WHERE.BATTLE) return;
  const packed = await gzip(bytes);
  if (session !== current || current.ended === block.game || current.keeper.run?.game !== block.game) return;
  const record = {
    v: 1,
    contentVersion: manifest.contentVersion,
    romSha: current.romSha,
    lang: lang(),
    game: block.game,
    saves: block.saves,
    mode: block.mode,
    format: block.format,
    champion: block.champion,
    wins: block.wins,
    continued: block.continued,
    savedAt: new Date().toISOString(),
    state: packed,
    ...current.keeper.record(covers),
  };
  if (!(await store.put(record))) throw new Error('almacén'); // i18n-ok: interno
  current.saved = record;
  // Ahora sí está escrito: los combates de antes ya no están a medias.
  current.keeper.saved(covers);
  if (current.saverFight <= covers) dropFight(current);
  if (current.failed) $('save-note').hidden = true;
  current.failed = false;
  toast('mundo.guardada');
}

/** Un guardado a la vez: si llega otro punto, se repite al acabar. Si falla, reintenta y si no, lo dice. */
async function saveNow(current) {
  if (!current.canSave || session !== current) return;
  if (current.saving) { current.again = true; return; }
  current.saving = true;
  try {
    for (let attempt = 1; session === current; attempt += 1) {
      try {
        await writeSave(current);
        break;
      } catch (err) {
        console.warn('partida: no se pudo guardar', err);
        if (attempt < SAVE_TRIES) { await sleep(1000 * attempt); continue; }
        if (session === current) {
          current.failed = true;
          saveNote('mundo.noGuardada');
        }
        break;
      }
    }
  } finally {
    current.saving = false;
    if (current.again) {
      current.again = false;
      void saveNow(current);
    }
  }
}

function today() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Acaba la partida: el premio queda apuntado junto a «acabada» antes de borrar nada de lo guardado. */
function endRun(current, block) {
  const { stamp, medal } = current.keeper.rewards(block);
  const prize = stamp || medal !== null
    ? { champion: stamp?.champion, sello: stamp?.sello, medal, date: today() }
    : null;
  const finished = block.mode !== MODE.BATTLE && current.keeper.finish(block, prize);
  const given = !prize || payPrize(prize);
  if (prize && given) {
    if (finished) current.keeper.paid();
    paintAlbum();
  }
  if (block.mode === MODE.BATTLE) return;
  void closeRun(current, block, finished, given);
}

async function closeRun(current, block, finished, given) {
  // Hasta que «acabada» no está escrita no se borra nada: cerrando ahora, se repite el último combate.
  const written = finished ? await finished.written : false;
  if (!given) {
    if (session === current) saveNote(written ? 'mundo.premioPendiente' : 'mundo.premioPerdido');
    if (!written) return; // lo guardado se queda: es lo único con lo que volver a ganarlo
  }
  if (finished && session === current) dropFight(current);
  // Solo se borra lo guardado de ESTA partida: un Combate suelto no se lleva por delante un Arcade a medias.
  if (current.saved?.game === block.game) {
    current.saved = null;
    await store.remove();
  }
}

// --- El combate a medias -------------------------------------------------------------------------------------
/** Para el guardado del combate sin borrar lo escrito. */
function dropSaver(current) {
  current.saver?.stop();
  current.saver = null;
  current.saverFight = 0;
}

/** Ese combate ya no se puede seguir: se borra. A mitad de una repetición, el guardado se para al acabarla. */
function dropFight(current) {
  if (!current.canSave) return;
  void fights.remove(FIGHT_KEY);
  if (current.replaying) current.dropDue = true;
  else dropSaver(current);
}

function makeSaver(current, fight, { mode, champion } = current.block) {
  dropSaver(current); // uno por combate
  current.saverFight = fight;
  const { run } = current.keeper;
  current.saver = createMundoSaver({
    emu: current.emu,
    live: current.live,
    symbols: current.symbols,
    fights,
    block: () => current.reader.read(),
    run,
    fight,
    data: {
      lang: lang(), romSha: current.romSha, mode, champion,
    },
  });
}

/** La RAM viva, si el pack trae las direcciones de esta ROM y cuadran con lo que se ve. */
function watchMemory(current) {
  if (!current.symbols || current.live) return;
  const live = createMundoLive(current.reader, current.emu, current.symbols);
  if (live.matches()) current.live = live;
  else console.warn('partida: las direcciones del pack no cuadran con la ROM'); // i18n-ok: consola
}

function finishReplay(current) {
  current.replaying = false;
  gate?.open();
  $('toast').hidden = true;
  $('speed').disabled = false;
  applySpeed(speedChoice === 'x2');
  if (current.dropDue) dropSaver(current);
  current.dropDue = false;
  if (current.saveDue) {
    current.saveDue = false;
    void saveNow(current);
  }
}

/** Cierra el juego y vuelve a la portada. Fuera del fotograma: el emulador no se cierra desde su propio bucle. */
function backToTitle(current, note = null) {
  setTimeout(() => {
    if (session !== current) return;
    stopGame();
    void showTitle(note);
  }, 0);
}

/**
 * Reinicio del juego, o (`rewound`) el fotograma ha ido hacia atrás. No entra en el diario, así que lo guardado del combate se queda como estaba; si hay
 * algo a medias (o la ROM lleva una partida marcada, que el contador nuevo podría repetir) se vuelve a la portada.
 */
function onReset(current, rewound = false) {
  const back = current.canSave && (Boolean(current.keeper.pending) || current.lostGame > 0);
  dropSaver(current);
  current.keeper.reset({ rewound, block: rewound ? current.reader.read() : null });
  current.saved = null;
  current.ended = null;
  if (back) backToTitle(current);
}

function onMark(current, event) {
  if (event.type === 'announced') saveSeen(announced(loadSeen(), event.champion));
  else if (event.type === 'fight') { if (current.canSave && current.live) makeSaver(current, event.n); }
  else if (event.type === 'lost') dropFight(current); // el estado de antes serviría para repetirlo
}

function onEvent(current, event) {
  if (event.type === 'reset') {
    onReset(current, true);
  } else if (event.type === 'save') {
    current.covers = current.keeper.mark.fight;
    if (current.replaying) current.saveDue = true;
    else void saveNow(current);
  } else if (event.type === 'end') {
    current.ended = event.block.game;
    endRun(current, event.block);
  }
}

/** Entre fotograma y fotograma: se lee el bloque y se apunta lo que haya cambiado. */
function frameDone(current) {
  if (current.loading) return;
  const { live } = current;
  if (live) {
    const frame = live.frame();
    const back = !current.replaying && frame < current.lastFrame;
    const combo = !current.replaying && (live.keys() & RESET_KEYS) === RESET_KEYS;
    current.lastFrame = frame;
    if (back || combo) { onReset(current, back); return; }
  }
  const block = current.reader.read();
  if (!block) return;
  current.block = block;
  const events = current.keeper.frame(block, {
    chosen: Boolean(live) && live.mainFunc() === current.symbols.addresses.chosen,
    outcome: live ? live.outcome() : null,
    blind: !live,
  });
  for (const event of events) onMark(current, event);
  for (const event of current.tracker.step(block)) onEvent(current, event);
}

function attach(current) {
  const module = current.emu.getEmscriptenModule();
  const before = module.postMainLoop;
  module.postMainLoop = (...args) => {
    before?.(...args);
    if (session !== current) return;
    try { frameDone(current); } catch (err) { console.warn('partida: fallo en el gancho', err); }
  };
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Busca el bloque hasta que aparezca: false si la partida se ha cerrado o se acaban los intentos (solo cuentan
 * los hechos con el juego corriendo). `onSlow` avisa cuando ya van muchos.
 */
async function findBlock(current, { tries = Infinity, onSlow } = {}) {
  for (let i = 0; i < tries && session === current;) {
    try {
      await whenRunning(current);
      if (await current.reader.locate()) return true;
    } catch (err) {
      console.warn('partida: aún no se puede leer', err);
    }
    if (!document.hidden) i += 1;
    if (i === LOAD_TRIES) onSlow?.();
    await sleep(i < LOAD_TRIES ? 500 : 2000);
  }
  return false;
}

// --- Jugar ---------------------------------------------------------------------------------------------------
function stopGame() {
  const current = session;
  if (current) dropSaver(current);
  gate?.reset();
  session = null;
  stopSlowWatch();
  clearInterval(speedTimer);
  speedControl.detach();
  if (current) {
    try { current.emu.exit(); } catch (err) { console.warn('Emulator exit failed', err); }
    screen.querySelector('canvas')?.remove();
    $('speed').disabled = false;
  }
  lock.release();
  muted = false;
  showSpeed();
  for (const ctx of audioContexts.splice(0)) ctx.close().catch(() => {});
  volumeGains.length = 0;
}

async function romFiles() {
  const files = await loadGameFiles(base, manifest.rom.path, (loaded, total) => {
    $('meter').style.width = total ? `${Math.min(100, (loaded / total) * 100)}%` : '50%';
    const mb = (n) => (n / 1048576).toFixed(1);
    $('loading-detail').textContent = total ? `${mb(loaded)} / ${mb(total)} MB` : `${mb(loaded)} MB`;
  });
  try { localStorage.setItem(downloadedKey(EXTRA_ID), manifest.rom.path); } catch { /* sin almacenamiento */ }
  return files;
}

/** @param {object|null} resume  la partida guardada que se quiere seguir */
async function start(resume = null, { again = false } = {}) {
  if (starting) return;
  starting = true;
  lastStart = { resume, again };
  heldNote = null;
  if (touchQuery.matches) exitGuard.arm({ force: true });
  try {
    if (typeof WebAssembly !== 'object' || typeof DecompressionStream !== 'function') throw new Error(t('runner.badBrowser'));
    stopGame();
    for (const id of ['speed-note', 'save-note', 'toast']) $(id).hidden = true;
    setState('loading');
    $('loading-text').textContent = t('runner.loadingDownload');
    $('loading-detail').textContent = '';
    const files = await romFiles();
    const romSha = globalThis.crypto?.subtle ? await sha256Hex(files.rom) : null;
    // Sin sus direcciones no hay combate a medias ni derrotas: si el pack las declara, no se empieza sin ellas.
    if (typeof manifest.symbols === 'string' && romSha && symbols?.romSha !== romSha) {
      symbols = await loadSymbols(manifest, base, undefined, { tries: 3, romSha });
      if (!symbols) throw new Error(t('mundo.faltaPack'));
    }
    const ours = symbols?.romSha === romSha ? symbols : null;

    // Solo guarda una pestaña. Quien no tiene el candado juega sin guardar ni tocar lo guardado.
    const mine = canSave() && await lock.claim();
    let saved = null;
    let record = null;
    let plan = null;
    let fight = null;
    if (mine) {
      // La portada puede llevar horas abierta, o la otra pestaña haber guardado: se mira con el candado puesto.
      saved = await store.get();
      const problem = savedProblem(saved, { romSha, lang: lang() });
      if (problem === 'lang') { // la portada pregunta antes de borrarla
        lock.release();
        await showTitle();
        return;
      }
      if (resume) {
        record = saved;
        if (problem === 'none') { // no se ha podido leer: no se toca nada
          lock.release();
          await showTitle('mundo.noRecuperada');
          return;
        }
        if (problem) {
          await discard(record, romSha);
          return;
        }
        ({ plan, fight } = await decide(record));
        if (plan.kind === 'gone') { // acabó y no dio tiempo a borrarla
          await forget();
          lock.release();
          await showTitle();
          return;
        }
        if (plan.kind === 'retry') {
          lock.release();
          await showTitle('mundo.noRecuperada');
          return;
        }
      } else if (!again && !problem) {
        // Hay una partida que esta portada no ofrecía: se ofrece antes de pisarla.
        lock.release();
        await showTitle();
        return;
      }
    } else if (resume) {
      lock.release();
      await showTitle();
      return;
    }

    $('loading-text').textContent = t('runner.loadingEmulator');
    $('loading-detail').textContent = '';
    $('meter').style.width = '100%';

    // La marca se escribe antes de arrancar; lo que el juego tiene que saber, en una copia de la ROM.
    const keeper = createKeeper({ ledger, persist: mine });
    if (record) {
      await keeper.resume(record, plan);
      if (plan.kind === 'map') await fights.remove(FIGHT_KEY);
    }
    const lostGame = record && plan.lost ? record.game : 0;
    const stamps = loadStamps().sellos;
    const rom = injectConf(files.rom, {
      gold: mask(Object.keys(stamps).filter((n) => stamps[n].sello === GOLD)),
      seen: mask(loadSeen().vistos),
      lostGame,
    }) ?? files.rom;

    const canvas = document.createElement('canvas');
    canvas.className = 'game-canvas';
    screen.prepend(canvas);
    muted = Boolean(record);
    const emu = await Nostalgist.launch({
      core: 'mgba',
      element: canvas,
      size: { width: 720, height: 480 },
      rom: { fileName: `${EXTRA_ID}.gba`, fileContent: new Blob([rom]) },
      resolveCoreJs: () => files.coreJs,
      resolveCoreWasm: () => files.coreWasm,
      retroarchConfig: {
        audio_mute_enable: false,
        audio_volume: 0,
        savestate_file_compression: false,
        savestate_thumbnail_enable: false,
        input_player1_a: 'x',
        input_player1_b: 'z',
        input_player1_start: 'enter',
        input_player1_select: 'rshift',
        input_player1_up: 'up',
        input_player1_down: 'down',
        input_player1_left: 'left',
        input_player1_right: 'right',
        input_player1_l: 'q',
        input_player1_r: 'w',
        notification_show_save_state: false,
        notification_show_config_override_load: false,
        video_font_enable: false,
        ...SPEED_CONFIG,
        ...HOTKEY_CONFIG,
      },
    });

    const current = {
      emu,
      romSha,
      canSave: mine,
      tracker: createTracker(),
      block: null,
      saved: null,
      ended: null,
      saving: false,
      again: false,
      failed: false,
      loading: true,
      symbols: ours,
      keeper,
      lostGame,
      live: null,
      lastFrame: -1,
      saver: null,
      saverFight: 0,
      covers: 0,
      replaying: false,
      saveDue: false,
      dropDue: false,
    };
    current.takeState = createStateTaker(emu, () => whenRunning(current));
    current.reader = createBlockReader(emu, current.takeState);
    session = current;
    if (app.dataset.state !== 'loading') { stopGame(); return; }
    speedControl.attach(emu);

    if (record) {
      // Con la portada de carga puesta, sin sonido ni mando, hasta que el estado esté cargado.
      $('loading-text').textContent = t('mundo.siguiendo');
      setState('playing');
      app.dataset.cover = 'on';
      const outcome = plan.kind === 'fight' ? await restoreFight(current, record, fight) : await restore(current, record);
      if (session !== current) return;
      if (outcome !== 'ok') {
        stopGame();
        screen.querySelector('canvas')?.remove();
        // Solo se borra lo que está roto de verdad. Un fallo al cargar se dice y se puede reintentar.
        if (outcome === 'corrupt') await discard(record, romSha, 'mundo.descartada');
        else await showTitle('mundo.noRecuperada');
        return;
      }
      muted = false;
      applyVolume();
      uncover();
      if (plan.kind !== 'fight') attach(current); // siguiendo un combate ya está puesto
      if (plan.unresumable) saveNote(record.mode === MODE.LEAGUE ? 'mundo.noRetomableLiga' : 'mundo.noRetomableArcade');
    } else {
      current.loading = false;
      setState('playing');
      coverUntilDrawn(canvas);
      // Partida nueva: si el bloque aparece tarde, lo que ya haya pasado también cuenta.
      current.tracker.sync({ saves: 0, game: 0, result: RESULT.NONE });
      let slow = false;
      const onSlow = () => { slow = true; if (current.canSave) saveNote('mundo.noGuardada'); };
      void findBlock(current, { onSlow }).then((found) => {
        if (!found || session !== current) return;
        if (slow) $('save-note').hidden = true;
        watchMemory(current);
        frameDone(current);
        attach(current);
      });
    }
    applySpeed(current.replaying || speedChoice === 'x2');
    if (current.replaying) {
      // Mientras se repite, a x2, sin mando y diciendo qué pasa.
      $('speed').disabled = true;
      clearTimeout(toastTimer);
      $('toast').textContent = t('mundo.retomando');
      $('toast').hidden = false;
    }
    applyVolume();
    showVolume();
    startSlowWatch();
    seenBusy = !mine && canSave();
    if (!mine) saveNote(canSave() ? 'mundo.otraPestana' : 'mundo.sinGuardado');
  } catch (err) {
    console.error(err);
    stopGame();
    showError('runner.startFailed', `${err?.message || err}${err instanceof TypeError ? t('runner.checkConnection') : ''}`);
  } finally {
    starting = false;
  }
}

/** ¿El estado guardado es una partida como la que dice el registro? */
function holdsRun(state, offset, record) {
  try {
    const block = parseBlock(unwrapSaveState(state).read(EWRAM + offset, BLOCK_SIZE));
    return Boolean(block) && sameRun(block, record);
  } catch {
    return false;
  }
}
const sameRun = (block, record) => block.game === record.game && block.wins === record.wins && block.mode === record.mode
  && block.champion === record.champion;

/**
 * Carga el estado guardado y comprueba que el juego dice lo mismo que se guardó.
 * 'ok', 'corrupt' (lo guardado está roto) o 'failed' (no se ha podido ahora: se conserva).
 */
async function restore(current, record) {
  let state;
  try {
    state = await gunzip(record.state);
  } catch (err) {
    console.warn('partida: lo guardado no se puede abrir', err);
    return 'corrupt';
  }
  try {
    // El bloque no existe hasta que sale el menú: antes no hay dónde comprobar la carga.
    if (!(await findBlock(current, { tries: LOAD_TRIES }))) return 'failed';
    if (!holdsRun(state, current.reader.offset, record)) return 'corrupt';
    await whenRunning(current);
    await current.emu.loadState(new Blob([state]));
    for (let i = 0; i < 100; i += 1) {
      await whenRunning(current);
      const block = current.reader.read();
      if (block && sameRun(block, record)) {
        current.tracker.sync(block);
        current.block = block;
        current.saved = record;
        watchMemory(current);
        current.keeper.loaded(block);
        current.lastFrame = -1;
        current.loading = false;
        return 'ok';
      }
      await sleep(100);
    }
  } catch (err) {
    console.warn('partida: no se pudo recuperar', err);
  }
  return 'failed';
}

/**
 * Carga el estado del combate a medias y repite su diario. 'ok' en cuanto está cargado (la repetición sigue),
 * o 'failed': no se ha podido ahora y se conserva todo.
 */
async function restoreFight(current, record, fight) {
  try {
    if (!(await findBlock(current, { tries: LOAD_TRIES }))) return 'failed';
    watchMemory(current);
    if (!current.live) return 'failed';
    await whenRunning(current);
    attach(current); // antes que el guardado: lo de la partida se apunta primero en cada fotograma
    gate ??= createInputGate({ onKey: (event) => event.preventDefault(), onPadConfirm: () => {} });
    gate.close();
    current.replaying = true;
    setDirection(null);
    makeSaver(current, fight.fight, record);
    return await new Promise((resolve, reject) => {
      let loaded = false;
      const failed = () => {
        if (loaded) backToTitle(current, 'mundo.noRecuperada');
        else resolve('failed');
      };
      current.saver.resume(fight.found, {
        onLoaded: () => {
          loaded = true;
          const block = current.reader.read();
          // Los puntos de guardado, desde el último escrito: si el mapa salió y no dio tiempo, se guarda ahora.
          current.tracker.sync({ ...block, saves: record.saves, result: RESULT.NONE });
          current.block = block;
          current.saved = record;
          current.covers = record.mark.cleared;
          current.keeper.loaded(block);
          current.lastFrame = -1;
          current.loading = false;
          resolve('ok');
        },
        onDone: () => finishReplay(current),
        onFail: failed,
        onLost: failed,
      }).catch(reject);
    });
  } catch (err) {
    console.warn('partida: no se pudo seguir el combate', err);
    return 'failed';
  }
}

/** Lo guardado de esa partida (marca y combate) y qué se hace con ella. */
async function decide(record) {
  const mark = record.run ? await ledger.read(record.run) : null;
  const fight = record.run ? await inspectFight(fights, record, symbols) : { status: 'none' };
  return { plan: resumePlan(record, mark, fight), fight };
}

/** Borra la partida guardada y su combate a medias. Las marcas se quedan. */
async function forget() {
  await store.remove();
  await fights.remove(FIGHT_KEY);
}

/** Lo guardado no vale: se borra y se dice con una frase. */
async function discard(record, romSha, key = null) {
  const problem = savedProblem(record, { romSha, lang: lang() });
  await forget();
  stopGame();
  await showTitle(key ?? (problem === 'rom' ? 'mundo.descartadaRom' : 'mundo.descartada'));
}

/** Vuelve a la portada. El aviso se queda hasta que se empiece otra cosa. */
async function showTitle(note = null) {
  heldNote = note;
  await refreshTitle();
  setState('title');
}

// --- Portada -------------------------------------------------------------------------------------------------
let offered = null;
let heldNote = null;
let lastStart = { resume: null, again: false };
let seenBusy = false;

/** «ARCADE con RED, combate 5 de 8» */
function runText(record) {
  const kind = t(record.mode === MODE.LEAGUE ? 'mundo.modoLiga' : 'mundo.modoArcade');
  const who = championName(record.champion);
  const next = nextFight(record);
  // Sin su nombre (sin red la primera vez), el texto va sin él.
  const values = { kind, who, n: next.n, total: next.total };
  if (next.final) return who ? t('mundo.partidaFinal', values) : t('mundo.partidaFinalSinNombre', values);
  return who ? t('mundo.partida', values) : t('mundo.partidaSinNombre', values);
}

// De una en una, y lo que había se queda hasta tener lo nuevo: «Seguir» nunca se queda sin su partida.
let titleQueue = Promise.resolve();
function refreshTitle() {
  titleQueue = titleQueue.catch(() => {}).then(drawTitle);
  return titleQueue;
}

async function drawTitle() {
  let next = null;
  let note = '';
  const { owed } = await settlePrizes(ledger);
  const busy = await lock.busy();
  seenBusy = busy;
  const record = canSave() ? await store.get() : null;
  if (record) await loadName(record.champion); // el texto de «Seguir» lo nombra
  if (!canSave()) note = t('mundo.sinGuardado');
  else if (busy) note = t('mundo.otraPestana');
  else if (record) {
    const problem = savedProblem(record, { romSha: record.romSha, lang: lang() });
    // La ROM se comprueba al pulsar «Seguir», salvo que el pack ya diga que es otra versión.
    if (problem === 'format') {
      await forget();
      note = t('mundo.descartada');
    } else if (record.contentVersion && record.contentVersion !== manifest.contentVersion) {
      await forget();
      note = t('mundo.descartadaRom');
    } else if (problem === 'lang') askLang(record, lang());
    else next = record;
  }
  let back = '';
  if (next) {
    symbols ??= await loadSymbols(manifest, base);
    const { plan } = await decide(next);
    if (plan.kind === 'gone') {
      // Acabada: no se enseña, se borre ahora o no.
      next = null;
      if (await lock.claim()) { await forget(); lock.release(); }
    } else if (plan.kind !== 'retry') {
      back = t(plan.kind === 'fight' ? 'mundo.vuelveCombate' : next.mode === MODE.LEAGUE ? 'mundo.vuelveSala' : 'mundo.vuelveMapa');
    }
  }
  if (owed) note = t('mundo.premioPendiente');
  offered = next;
  $('resume').hidden = !offered;
  $('play').hidden = Boolean(offered);
  if (offered) $('resume-text').textContent = [t('mundo.seguir', { run: runText(offered) }), back].filter(Boolean).join('. ');
  $('title-note').textContent = note || (heldNote ? t(heldNote) : '');
  paintAlbum();
}

// --- Cambiar de idioma con una partida guardada --------------------------------------------------------------
const LANG_KEYS = { es: 'mundo.enEspanol', en: 'mundo.enIngles' };
let langAsk = null; // { from, to }: el idioma de la partida y el que la borraría

/** Pregunta antes de borrarla. Se llega desde el selector o abriendo esta página ya en el otro idioma. */
function askLang(record, to) {
  const dialog = $('lang-dialog');
  if (dialog.open) return;
  langAsk = { from: record.lang, to };
  const names = { from: t(LANG_KEYS[record.lang] ?? LANG_KEYS.es), to: t(LANG_KEYS[to]) };
  $('lang-dialog-text').textContent = t('mundo.idiomaPregunta', { ...names, run: runText(record) });
  $('lang-keep').textContent = t('mundo.idiomaConservar', names);
  $('lang-drop').textContent = t('mundo.idiomaBorrar', names);
  dialog.showModal();
}

async function changeLang(code) {
  // Con el candado en otra pestaña la partida es suya: aquí no se borra nada, así que no hay nada que preguntar.
  const record = canSave() && !(await lock.busy()) ? await store.get() : null;
  if (record && record.lang === lang()) {
    await loadName(record.champion);
    askLang(record, code);
  } else setLang(code);
}

// Escape y «conservar» son lo mismo: no se borra, y se queda (o se vuelve) al idioma de la partida.
$('lang-dialog').addEventListener('cancel', (event) => { event.preventDefault(); keepLang(); });
function keepLang() {
  $('lang-dialog').close();
  if (langAsk.from !== lang()) setLang(langAsk.from);
}
$('lang-keep').addEventListener('click', keepLang);
$('lang-drop').addEventListener('click', async () => {
  // Otra pestaña puede haberla retomado mientras se preguntaba: entonces no se toca.
  if (await lock.claim()) {
    await forget();
    lock.release();
  }
  $('lang-dialog').close();
  if (langAsk.to !== lang()) setLang(langAsk.to);
  else await refreshTitle();
});

async function showDownloadNote() {
  let downloaded = false;
  try { downloaded = localStorage.getItem(downloadedKey(EXTRA_ID)) === manifest.rom.path; } catch { /* sin almacenamiento */ }
  if (!needsDownloadNote({ touch: touchQuery.matches, downloaded })) return;
  const bytes = await measureDownload(gameFileUrls(base, manifest.rom.path));
  if (!bytes) return;
  $('download-note').textContent = t('runner.firstDownload', { size: formatMegabytes(bytes) });
  $('download-note').hidden = false;
}

// --- Salir ---------------------------------------------------------------------------------------------------
// Con el combate guardado no se pierde nada al salir.
const losing = () => app.dataset.state === 'playing' && Boolean(session) && !session.saver?.stored
  && wouldLose(session.block, session.saved);

let leaving = false;
const exitGuard = createExitGuard({
  history,
  url: () => location.href,
  isInProgress: () => !leaving && losing(),
  openDialog: () => {
    const dialog = $('exit-dialog');
    if (dialog.open) return;
    $('exit-dialog-text').textContent = t(session?.saved ? 'mundo.salirAviso' : 'mundo.salirAvisoSinGuardado');
    dialog.showModal();
    try { session?.emu.pause(); } catch { /* sin emulador */ }
  },
});
for (const id of ['back-menu', 'back-game']) {
  $(id).addEventListener('click', (event) => { if (exitGuard.interceptLink()) event.preventDefault(); });
}
window.addEventListener('popstate', () => { exitGuard.onPopState(); });
window.addEventListener('beforeunload', (event) => {
  if (leaving || !losing()) return;
  event.preventDefault();
  event.returnValue = '';
});
$('exit-dialog').addEventListener('close', () => { document.activeElement?.blur?.(); try { session?.emu.resume(); } catch { /* */ } });
$('exit-stay').addEventListener('click', () => $('exit-dialog').close());
$('exit-leave').addEventListener('click', () => {
  leaving = true;
  location.href = $('back-menu').href;
});
window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });

// --- Teclado y mando (copiado de runner/app.js) --------------------------------------------------------------
window.addEventListener('keydown', (event) => {
  if (event.key === ' ' && event.target.closest?.('button')) return;
  if (app.dataset.state === 'playing' && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(event.key)) event.preventDefault();
});
document.addEventListener('visibilitychange', () => {
  if (!session) return;
  if (document.hidden) session.emu.pause();
  else if (!$('exit-dialog').open) session.emu.resume();
});
function resumeAudio() {
  for (const ctx of audioContexts) if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  applyVolume();
}
window.addEventListener('pointerdown', resumeAudio);
window.addEventListener('keydown', resumeAudio);

const padElement = document.querySelector('.pad');
for (const type of ['touchstart', 'touchmove', 'touchend']) {
  padElement.addEventListener(type, (event) => { if (event.cancelable) event.preventDefault(); }, { passive: false });
}
document.addEventListener('gesturestart', (event) => event.preventDefault());
document.addEventListener('dblclick', (event) => {
  if (event.target instanceof Element && event.target.closest('.pad, .toolbar')) event.preventDefault();
});

const haptics = createHaptics(navigator);
for (const button of document.querySelectorAll('[data-button]')) {
  const release = () => {
    if (!button.classList.contains('is-down')) return;
    button.classList.remove('is-down');
    session?.emu.pressUp(button.dataset.button);
  };
  button.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (session?.loading || session?.replaying) return;
    button.setPointerCapture(event.pointerId);
    button.classList.add('is-down');
    session?.emu.pressDown(button.dataset.button);
    haptics.tap();
  });
  button.addEventListener('pointerup', release);
  button.addEventListener('pointercancel', release);
  button.addEventListener('lostpointercapture', release);
}

const dpad = document.querySelector('.dpad');
let heldDirection = null;
function setDirection(next) {
  if (next === heldDirection) return;
  if (directionPressed(heldDirection, next)) haptics.tap();
  if (heldDirection) session?.emu.pressUp(heldDirection);
  if (next) session?.emu.pressDown(next);
  heldDirection = next;
  dpad.dataset.dir = next ?? '';
}
function directionAt(event) {
  const box = dpad.getBoundingClientRect();
  const dx = event.clientX - (box.left + box.width / 2);
  const dy = event.clientY - (box.top + box.height / 2);
  if (Math.hypot(dx, dy) < box.width * 0.12) return null;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'down' : 'up';
}
dpad.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  if (session?.loading || session?.replaying) return;
  dpad.setPointerCapture(event.pointerId);
  setDirection(directionAt(event));
});
dpad.addEventListener('pointermove', (event) => {
  if (dpad.hasPointerCapture(event.pointerId) && !session?.loading && !session?.replaying) setDirection(directionAt(event));
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) dpad.addEventListener(type, () => setDirection(null));

// --- Arranque ------------------------------------------------------------------------------------------------
onClick($('play'), () => { if (touchQuery.matches) enterFullscreen(); void start(); });
onClick($('resume-go'), () => { if (!offered) return; if (touchQuery.matches) enterFullscreen(); void start(offered); });
// «Empezar de nuevo» no borra nada todavía: lo guardado se sustituye en el primer punto de guardado nuevo.
onClick($('resume-new'), () => { if (touchQuery.matches) enterFullscreen(); void start(null, { again: true }); });
onClick($('retry'), () => { void start(lastStart.resume, { again: lastStart.again }); });

async function boot() {
  const preview = previewOn();
  const entry = await loadExtra();
  if (!entry || (entry.enabled !== true && !preview)) {
    location.replace('../shell/?from=game');
    return;
  }
  base = packBase(entry);
  manifest = await loadPack(entry, lang());
  if (!manifest) {
    showError('runner.startFailed', t('mundo.noDisponible'), false);
    return;
  }
  $('licenses').href = new URL('licenses.txt', base).href;
  await refreshTitle();
  showVolume();
  showSpeed();
  showFullscreen();
  $('fullscreen').hidden = !canFullscreen();
  setState('title');
  void showDownloadNote();
  window.hortelanoMundo = {
    get emulator() { return session?.emu ?? null; },
    get session() { return session; },
    get manifest() { return manifest; },
  };
}

// Enterarse de que la otra pestaña se ha cerrado (no hay ningún aviso del navegador: se pregunta).
setInterval(async () => {
  if (document.hidden || !manifest || starting) return;
  const state = app.dataset.state;
  const waiting = state === 'playing' && session && !session.canSave && seenBusy;
  if (state !== 'title' && !waiting) return;
  const busy = await lock.busy();
  if (busy === seenBusy) return;
  if (state === 'title') { await refreshTitle(); return; }
  seenBusy = busy;
  if (!busy) saveNote('mundo.otraCerrada');
}, 2000);

// Otra pestaña puede haber jugado mientras esta portada estaba abierta.
window.addEventListener('focus', () => { if (app.dataset.state === 'title' && manifest) void refreshTitle(); });

boot().catch((err) => {
  console.error(err);
  showError('runner.startFailed', err?.message || String(err), false);
});

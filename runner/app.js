import { Nostalgist } from './vendor/nostalgist.js';
import { createSlowMonitor } from './slow-monitor.js';
import { countdownReady } from './countdown-guard.js';
import { battleInProgress, createExitGuard } from './exit-guard.js';
import { createHaptics, directionPressed } from './pad-feel.js';
import { DEFAULT_VOLUME, createLongPress, initialVolume, rememberVolume, toggleMute } from './sound-toggle.js';
import { createPlayGate } from './play-gate.js';
import { POLL_MS, SPEED_CONFIG, createSpeedControl, createSpeedWatchdog, loadSpeed, saveSpeed } from './game-speed.js';
import { gameFileUrls, loadGameFiles } from './game-files.js';
import { onFirstFrame } from './first-frame.js';
import { createOrderTip } from './order-tip.js';
import { closedSeeds, createPracticeGuard, firstClosedDay } from './practice-guard.js';
import { randomSeed, savePracticeEnd, takePracticeEnd } from './random-battle.js';
import { registerServiceWorker } from '../shared/sw-register.js';
import { OFFLINE_NOTE, netNoteKey, showOfflineNote } from './offline-note.js';
import { downloadedKey, formatMegabytes, measureDownload, needsDownloadNote } from './download-size.js';
import { getProtocolAdapter } from './protocols/index.js';
import { DEFAULT_MODE, MODE_DAILY, MODE_LLORON, modeMatches, resolveModes } from './game-mode.js';
import { STATUS, attemptStatus, canPlay, offersArchive } from './mode-state.js';
import { modePickerView } from './mode-picker.js';
import { checkGameCompat, getCatalogGame, getLauncherVersion } from './compat.js';
import {
  configureDaily, today, addDays, dailySeed, msUntilTomorrow, loadStats, hydrateStatsFromDisk,
  resultFor, currentStreaks, markBattleStarted, recordResult, settleAbandonedGame,
} from './daily.js';
import { createNamesDiskStore, createStatsDiskMirror } from '../shell/desktop.js';
import { previewTeamForSeed } from './team-preview.js';
import { createHistoryRecorder } from './history-recorder.js';
import { isExpansionPack, isPackV2, localizedManifest, packHasLocale } from './pack-v2.js';
import { loadPackV2 } from './pack-loader.js';
import { prefetchNames, useNamesDisk } from './names-cache.js';
import { createCardTrigger } from './card-trigger.js';
import { dayOf, historyKeyFor, pendingOf } from './history.js';
import { loadHistory, attachTeam } from './history-store.js';
import { hallOfFame, winFinal } from './hall-of-fame.js';
import { cardModel, renderShareCard, downloadCard, CARD_W, CARD_H } from './share-card.js';
import { prepareShare, pressShare, shareText, canCopyImage, pressCopy } from './card-share.js';
import { configureArchiveParty, loadArchiveParty, peekArchiveParty } from './archive-party.js';
import { STEVEN_ARCHIVE_FORMAT } from './steven-archive.js';
import { archiveCacheKey, dropOldArchiveCaches, isFromPreviousRom, previousRomText } from './archive-origin.js';
import { teamView } from './history-view.js';
import { summaryInLang } from './names-es.js';
import { CAMP_LAYERS, campRival, crearCampamento } from './campamento.js';
import { applyI18n, lang, t, tData } from '../shared/i18n.js';
import { mountLangSwitch } from '../shared/lang-switch.js';
import { mountRivalTeams } from './rival-teams.js';
import { spindaPixels } from './sprite-variant.js';
import { loadInstagram } from '../shared/player-profile.js';
import { createRankingRun } from './ranking-run.js';
import { createResumeFight } from './resume-fight.js';
import { sha256Hex } from './resume-roms.js';

// Games built on the pokeemerald-expansion ROM (archive team read from RAM, no preview fallback).
// v2 packs declare it (`engine.family`); v1 packs come from the frozen list in runner/legacy/games.js.
const isExpansionGame = () => isExpansionPack(manifest);

const $ = (id) => document.getElementById(id);
const app = document.querySelector('.app');
applyI18n();
const langSwitch = mountLangSwitch(document.getElementById('lang-switch'));
const screen = $('screen');
const ui = {
  play: $('play'),
  downloadNote: $('download-note'),
  offlineNote: $('offline-note'),
  modePicker: $('mode-picker'),
  retry: $('retry'),
  sound: $('sound'),
  speed: $('speed'),
  speedNote: $('speed-note'),
  netNote: $('net-note'),
  soundControl: document.querySelector('.sound-control'),
  volumePanel: $('volume-panel'),
  volume: $('volume'),
  volumeValue: $('volume-value'),
  fullscreen: $('fullscreen'),
  wins: $('stat-wins'),
  losses: $('stat-losses'),
  winStreak: $('stat-win-streak'),
  dayStreak: $('stat-day-streak'),
  played: $('played'),
  playedResult: $('played-result'),
  playedNext: $('played-next'),
  practiceNote: $('practice-note'),
  practiceEnd: $('practice-end'),
  practiceEndText: $('practice-end-text'),
  practiceBack: $('practice-back'),
  randomFight: $('random-fight'),
  randomMore: $('random-more'),
  randomAgain: $('random-again'),
  loadingText: $('loading-text'),
  loadingDetail: $('loading-detail'),
  meter: $('meter'),
  errorText: $('error-text'),
  gameTitle: $('game-title'),
  bossSprite: $('boss-sprite'),
  today: $('today'),
  modeHeading: $('mode-heading'),
  stats: $('stats'),
  archive: $('archive'),
  archiveDate: $('archive-date'),
  archivePreview: $('archive-preview'),
  archiveLock: $('archive-lock'),
  archiveFight: $('archive-fight'),
  archiveStatus: $('archive-status'),
  archiveTeam: $('archive-team'),
  shareCard: $('share-card'),
  cardModal: $('card-modal'),
  cardPreview: $('card-modal-preview'),
  cardStatus: $('card-modal-status'),
  cardShare: $('card-modal-share'),
  cardCopy: $('card-modal-copy'),
  cardSave: $('card-modal-save'),
  cardClose: $('card-modal-close'),
};

const params = new URLSearchParams(location.search);
const gameId = params.get('game') || sessionStorage.getItem('hortelano:selected-game');
if (!gameId) location.replace('../shell/?from=game');

const session = {
  get(key) { try { return sessionStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { sessionStorage.setItem(key, value); } catch { /* */ } },
  remove(key) { try { sessionStorage.removeItem(key); } catch { /* */ } },
};

// Pantalla completa: la API real si el navegador la ofrece; si no (iPhone), en táctil se simula
// ocupando toda la página (clase is-fs). El estado del emulador no se toca en ningún caso.
const touchQuery = window.matchMedia('(pointer: coarse)');
registerServiceWorker({ touch: touchQuery.matches }); // copia para jugar sin conexión (solo táctil)

// Fondo «Campamento» (runner/campamento.js). Es un adorno: si falla, la app sigue sin él. Desde que se
// pulsa «Jugar» hasta que se vuelve a la portada está parado del todo, sin temporizador.
const portraitQuery = window.matchMedia('(pointer: coarse) and (orientation: portrait)');
const landscapeQuery = window.matchMedia('(pointer: coarse) and (orientation: landscape)');
let camp = null;

function frameCamp() {
  const narrow = portraitQuery.matches || window.innerWidth <= 640;
  // El mismo encuadre en cualquier alto: si no, en móviles bajos la luna queda detrás del título.
  return { foco: narrow ? 62 : 34, minEscala: narrow ? $('camp').offsetHeight / 313 : 0 };
}

try {
  camp = crearCampamento($('camp-canvas'), { ...CAMP_LAYERS, ...frameCamp(), rival: campRival(gameId), ritmo: 25 });
} catch (err) {
  console.warn('Fondo no disponible', err);
}

function updateCamp() {
  const still = gameRunning() || landscapeQuery.matches; // en horizontal el fondo es liso
  try { camp?.pausa(still); } catch { /* solo es el fondo */ }
}

// Móvil en vertical: detrás del mando va una foto fija del fondo (en pantalla completa solo se ve la consola).
function paintPadScene() {
  if (!portraitQuery.matches) return;
  const from = $('camp-canvas');
  const to = $('pad-scene');
  try {
    to.width = from.width;
    to.height = from.height;
    to.getContext('2d').drawImage(from, 0, 0);
  } catch { /* sin foto: fondo liso */ }
}

// Las cifras van bajo la pantalla; en móvil horizontal, dentro de la portada, como siempre.
function placeStats() {
  if (landscapeQuery.matches) ui.bossSprite.after(ui.stats);
  else $('frame').append(ui.stats);
}
placeStats();
for (const query of [portraitQuery, landscapeQuery]) {
  query.addEventListener('change', () => {
    placeStats();
    const { foco, minEscala } = frameCamp();
    camp?.encuadre(foco, minEscala);
    updateCamp();
  });
}

let pseudoFullscreen = false;
const canFullscreen = () => Boolean(document.fullscreenEnabled) || touchQuery.matches;
const fullscreenActive = () => Boolean(document.fullscreenElement) || pseudoFullscreen;

let manifest = null;
let packBase = null;
/** Entrada del registro de packs v2 (runner/pack-v2.js); null con un pack v1. */
let packEntry = null;
let protocol = null;
let practiceSeed = null;
let practiceRandom = false; // «Combate al azar»: su semilla no va en la dirección
// La práctica que acaba de terminar, hasta que se vuelve al daily. «Jugar» se esconde ya: quien siga pulsando
// después de recargar no puede empezar el daily sin querer.
let practiceEnd = takePracticeEnd(session, gameId);
if (practiceEnd) ui.play.hidden = true;
const practiceGuard = createPracticeGuard({ seedFor: (date) => dailySeed(date) });
/** Fuera de la práctica: la portada y la dirección vuelven a ser las del día. */
function leavePractice() {
  practiceSeed = null;
  practiceRandom = false;
  const url = new URL(location.href);
  url.searchParams.delete('seed');
  window.history.replaceState(window.history.state, '', url);
}
let archiveSeed = null;
const archiveIconBase = new URL('./archive/dailygold/', import.meta.url);
let stats = null;
let emu = null;
let readGame = null;
let pollTimer = null;
let runDate = null;
let battleSeen = false;
let runMode = DEFAULT_MODE; // modo que se pidió a la ROM en esta partida
let modeWarned = false;
let modes = [MODE_DAILY]; // modos que ofrece esta room (resolveModes); con uno solo no se muestra nada
let selectedMode = MODE_DAILY;
let otherModeStarted = false; // en modos distintos de daily: el combate ya se avisó al historial
let otherModeRecorded = false;
let historyRecorder = null;
let archiveAvailable = false; // el pack tiene archivo de días pasados (initArchive)
let archiveSince = null; // primer día con la ROM actual (catálogo), si el juego cambió de motor
let simulating = false; // victoria simulada (dev/simulate.js): no publicar en el ranking
let volume = 25;
let lastVolume = DEFAULT_VOLUME; // último volumen con sonido (para reactivarlo tras silenciar)
let starting = false;

// Intentos, ranking y lo que se enseña de ellos (runner/ranking-run.js).
const ranking = createRankingRun({
  gameId, seedFor: (date) => dailySeed(date), recorder: () => historyRecorder, bossName: () => bossName(),
});

// Combate a medias (docs/COMBATE-A-MEDIAS.md): guardarlo mientras se juega y seguirlo al volver.
const resume = createResumeFight({
  gameId,
  attempt: (date, mode) => ranking.attempt(date, mode),
  symbols: () => findArchiveSymbols(),
  emulator: () => emu,
  onResume: (found) => resumeRun(found),
  onSurrender: (found) => giveUp(found.record.date, found.record.mode, 'left'),
  onRestore: (record) => restoreStarted(record),
  context: () => ({ date: today(), lang: lang(), stats: loadStats(), history: readHistory() }),
});

// Mientras se genera un equipo pasado no se puede empezar una partida (runner/play-gate.js).
let fightReady = false;
const playGate = createPlayGate({ onChange: showPlayGate });

function showPlayGate() {
  const closed = playGate.closed;
  ui.play.disabled = closed;
  ui.play.dataset.i18n = closed ? 'runner.preparing' : 'runner.play'; // para el cambio de idioma
  ui.play.textContent = closed ? t('runner.preparing') : t('runner.play');
  ui.retry.disabled = closed;
  showArchiveLock();
}

function setFightReady(ready) {
  fightReady = ready;
  showPlayGate();
}

// Y al revés: con una partida en marcha no se generan equipos pasados ni se empieza otra. La fecha,
// «Ver equipo» y «Luchar» se desactivan al empezar y vuelven solos al terminar.
let previewBusy = false;

function gameRunning() {
  return ['loading', 'playing'].includes(app.dataset.state);
}

function showArchiveLock() {
  const locked = gameRunning();
  ui.archiveDate.disabled = locked;
  ui.archivePreview.disabled = locked || previewBusy;
  ui.archiveFight.disabled = locked || playGate.closed || !fightReady;
  for (const button of [ui.randomFight, ui.randomMore, ui.randomAgain]) button.disabled = locked || playGate.closed;
  ui.archiveLock.hidden = !locked;
}

function setPreviewBusy(busy) {
  previewBusy = busy;
  showArchiveLock();
}
let titleDate = null;
let PHASE;
let RESULT;

const audioContexts = [];
const volumeGains = [];
const NativeAudioContext = window.AudioContext;
if (NativeAudioContext) {
  window.AudioContext = class extends NativeAudioContext {
    constructor(...args) {
      super(...args);
      audioContexts.push(this);
      const realDestination = this.destination;
      const master = this.createGain();
      master.gain.value = volume / 100;
      master.connect(realDestination);
      Object.defineProperty(this, 'destination', {
        configurable: true,
        enumerable: true,
        get: () => master,
      });
      volumeGains.push(master);
    }
  };
}

function volumeKey() {
  return manifest?.client?.volumeKey || `hortelano:${gameId}:volume`;
}

// Jugando, pero con «CARGANDO PARTIDA» encima hasta que el juego dibuja algo (runner/first-frame.js).
let stopCover = null;

function uncover() {
  stopCover?.();
  stopCover = null;
  delete app.dataset.cover;
}

/** `after`: cuando ya se ve el juego. */
function coverUntilDrawn(canvas, after) {
  uncover();
  try {
    app.dataset.cover = 'on';
    const stopLooking = onFirstFrame(canvas, () => {
      app.dataset.cover = 'out'; // fundido corto (CSS)
      const timer = setTimeout(() => { uncover(); after(); }, 300);
      stopCover = () => clearTimeout(timer);
    });
    if (app.dataset.cover === 'on') stopCover = stopLooking;
  } catch { uncover(); after(); } // solo es la portada: el juego ya está en marcha
}

// «¿Quién sale primero?» (runner/order-tip.js). Si algo falla, se quita: el juego no puede quedarse sin mando.
const orderTip = createOrderTip({ box: $('order-tip'), ok: $('order-tip-ok'), never: $('order-tip-never') });
$('order-tip-start').textContent = touchQuery.matches ? 'START' : 'Enter';

function showOrderTip() {
  try { orderTip.show(); } catch (err) { console.warn('Aviso no disponible', err); orderTip.cancel(); }
}

function setState(state) {
  app.dataset.state = state;
  ranking.state(state);
  if (state !== 'playing') uncover();
  if (state !== 'playing') orderTip.cancel();
  const playing = state === 'playing';
  // Cambiar de idioma recarga: con una partida en marcha (o cargando) sería abandonarla.
  // Con un combate a medias tampoco: recargar en otro idioma (otra ROM) lo cerraría.
  langSwitch.setDisabled(playing || state === 'loading' || (state === 'title' && resume.pending));
  document.documentElement.classList.toggle('is-playing', playing); // bloquea el scroll en táctil (CSS)
  showArchiveLock();
  if (state === 'loading') paintPadScene();
  updateCamp();
  updateNetNote();
  ui.sound.disabled = !playing;
  if (ui.volume) ui.volume.disabled = !playing;
  ui.fullscreen.disabled = !playing || !canFullscreen();
  if (!playing) setVolumePanel(false);
  // Táctil: la pantalla completa se pidió con «Jugar». Fuera de la partida el botón de salir está
  // desactivado, así que se sale sola (si no, en iPhone, con la simulada, no habría salida).
  if (touchQuery.matches && state !== 'playing' && state !== 'loading') leaveFullscreen();
}

function applyVolume() {
  const gain = volume / 100;
  for (const node of volumeGains) {
    try { node.gain.value = gain; } catch { /* closed */ }
  }
}

// Nombre del rival en pantalla (el del manifiesto, o su nombre en inglés).
const bossName = () => tData(`runner.boss.${manifest.id}`, manifest.client.bossLabel);

function megabytes(n) {
  return (n / 1048576).toFixed(1);
}

function checkBrowser() {
  if (typeof WebAssembly !== 'object' || typeof DecompressionStream !== 'function') {
    throw new Error(t('runner.badBrowser'));
  }
}

// Aviso de lentitud: una vez por sesión, cerrable, fuera del área de juego.
const SLOW_NOTE_KEY = 'hortelano:slow-note-shown';
const slowMonitor = createSlowMonitor();
let slowFrame = 0;

function slowWatchTick(now) {
  slowFrame = requestAnimationFrame(slowWatchTick);
  if (document.hidden) return;
  if (speedControl.fast) { slowMonitor.reset(); return; } // a x2 los fotogramas de la página no sirven de medida
  if (slowMonitor.tick(now)) {
    stopSlowWatch();
    if (session.get(SLOW_NOTE_KEY)) return;
    session.set(SLOW_NOTE_KEY, '1');
    $('slow-note').hidden = false;
  }
}

function startSlowWatch() {
  if (slowFrame || session.get(SLOW_NOTE_KEY)) return;
  slowMonitor.reset();
  slowFrame = requestAnimationFrame(slowWatchTick);
}

function stopSlowWatch() {
  if (slowFrame) cancelAnimationFrame(slowFrame);
  slowFrame = 0;
}

onClick($('slow-note-close'), () => { $('slow-note').hidden = true; });
document.addEventListener('visibilitychange', () => slowMonitor.reset());
document.addEventListener('fullscreenchange', () => slowMonitor.reset());

// Botón x2: la elección se guarda y se aplica a cada partida. Si el dispositivo no llega, se
// vuelve a x1 solo en esa partida, sin tocar lo guardado.
let speedChoice = loadSpeed();
let speedTimer = null;
const speedControl = createSpeedControl();
const speedWatchdog = createSpeedWatchdog();

function speedWatchTick() {
  // En pausa, con el diálogo de salir o con la pestaña oculta no se mide.
  if (!emu || document.hidden || $('exit-dialog').open || emu.getStatus?.() === 'paused') {
    speedWatchdog.reset();
    return;
  }
  let frames;
  try { frames = emu.getEmscriptenModule().Browser?.mainLoop?.currentFrameNumber; } catch { return; }
  if (!speedWatchdog.sample(frames, performance.now())) return;
  applySpeed(false);
  ui.speedNote.hidden = false;
}

// Pinta el botón: la velocidad de la partida en marcha o, sin partida, la elegida.
function showSpeed() {
  const fast = emu ? speedControl.fast : speedChoice === 'x2';
  ui.speed.textContent = fast ? 'x2' : 'x1';
  ui.speed.setAttribute('aria-pressed', String(fast));
}

// Peleando en práctica se mira más a menudo, para cerrar antes de que la ROM escriba su primer texto.
const PRACTICE_POLL_MS = 50;
let practiceFighting = false;

function startPoll() {
  clearInterval(pollTimer);
  pollTimer = setInterval(watchGame, practiceFighting ? PRACTICE_POLL_MS : speedControl.fast ? POLL_MS.x2 : POLL_MS.x1);
}

function applySpeed(fast) {
  speedControl.set(fast);
  clearInterval(speedTimer);
  speedTimer = null;
  speedWatchdog.reset();
  slowMonitor.reset();
  if (speedControl.fast) speedTimer = setInterval(speedWatchTick, 250);
  if (emu && pollTimer) startPoll(); // con la partida ya cerrándose no se reanuda el sondeo
  showSpeed();
}

onClick(ui.speed, () => {
  speedChoice = ui.speed.getAttribute('aria-pressed') === 'true' ? 'x1' : 'x2';
  saveSpeed(speedChoice);
  ui.speedNote.hidden = true;
  if (emu) applySpeed(speedChoice === 'x2');
  else showSpeed();
});
onClick($('speed-note-close'), () => { ui.speedNote.hidden = true; });
document.addEventListener('visibilitychange', () => speedWatchdog.reset());
ui.speed.dataset.label = t('runner.speedLabel');
showSpeed();

function stopEmulator({ keepLock = false } = {}) {
  resume.detach({ keepLock });
  ui.speed.disabled = false;
  stopSlowWatch();
  clearInterval(speedTimer);
  speedTimer = null;
  speedControl.detach();
  ui.speedNote.hidden = true; // habla de la partida que se cierra
  clearInterval(pollTimer);
  pollTimer = null;
  readGame = null;
  if (emu) {
    try { emu.exit(); } catch (err) { console.warn('Emulator exit failed', err); }
    emu = null;
  }
  showSpeed();
  for (const ctx of audioContexts.splice(0)) ctx.close().catch(() => {});
  volumeGains.length = 0;
}

function resultOf(status) {
  return status === STATUS.WON || status === STATUS.LOST ? status : null;
}

// Historial normalizado para leer estados; null si aún no está listo.
function readHistory() {
  try { return loadHistory(); } catch { return null; }
}

function statusFor(mode, date) {
  return attemptStatus({ mode, date, stats, history: mode === MODE_DAILY ? null : readHistory() });
}

function selectMode(mode) {
  if (starting || !modes.includes(mode) || mode === selectedMode) return;
  selectedMode = mode;
  renderTitle();
  applyArchiveVisibility();
}

// El archivo de días pasados y la práctica son solo del daily: con otro modo elegido no se ofrecen.
function applyArchiveVisibility() {
  if (!ui.archive) return;
  const mode = practiceSeed ? MODE_DAILY : selectedMode;
  const show = archiveAvailable && offersArchive(mode);
  const was = !ui.archive.hidden;
  ui.archive.hidden = !show;
  if (show && !was) {
    syncArchiveDateBounds();
    showKnownArchive();
  }
}

// Elegir modo: solo si la room tiene más de uno (y no en una práctica). Con uno solo no se pinta nada.
function renderModePicker() {
  const view = practiceSeed || practiceEnd ? null : modePickerView({
    modes,
    selected: selectedMode,
    statuses: Object.fromEntries(modes.map((m) => [m, statusFor(m, titleDate)])),
  });
  ui.modePicker.hidden = !view;
  ui.modeHeading.hidden = !view;
  if (!view) {
    ui.modePicker.replaceChildren();
    return;
  }
  ui.modePicker.replaceChildren(...view.map((opt) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mode-option';
    button.dataset.mode = opt.mode;
    button.dataset.state = opt.state;
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', String(opt.selected));
    const name = document.createElement('span');
    name.className = 'mode-name';
    name.textContent = opt.label;
    const state = document.createElement('span');
    state.className = 'mode-state';
    state.textContent = opt.stateText;
    const blurb = document.createElement('span');
    blurb.className = 'mode-blurb';
    blurb.textContent = opt.blurb;
    const short = document.createElement('span'); // móvil en vertical: el CSS enseña uno de los dos
    short.className = 'mode-short';
    short.textContent = opt.short;
    button.append(name, blurb, short, state);
    button.addEventListener('click', (event) => { event.preventDefault(); button.blur(); selectMode(opt.mode); });
    return button;
  }));
}

/** «Martes, 29 de diciembre» / «Tuesday 29 December». */
function longDate(date) {
  const text = new Intl.DateTimeFormat(lang() === 'en' ? 'en-GB' : 'es-ES', { weekday: 'long', day: 'numeric', month: 'long' }) // i18n-ok: códigos de idioma
    .format(new Date(`${date}T12:00:00`));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function renderTitle() {
  titleDate = today();
  ui.today.textContent = longDate(titleDate);
  const { winStreak, dayStreak } = currentStreaks(stats, titleDate);
  ui.wins.textContent = stats.wins;
  ui.losses.textContent = stats.losses;
  ui.winStreak.textContent = winStreak;
  ui.dayStreak.textContent = dayStreak;

  const boss = bossName();
  const mode = practiceSeed ? MODE_DAILY : selectedMode; // la práctica es siempre daily
  const status = practiceSeed ? STATUS.FREE : statusFor(mode, titleDate);
  // Daily: las stats de siempre. Otros modos: su intento del historial.
  const result = practiceSeed ? null : (mode === MODE_DAILY ? resultFor(stats, titleDate) : resultOf(status));
  renderModePicker();
  ui.play.hidden = Boolean(result) || !canPlay(mode, status);
  ui.played.hidden = !ui.play.hidden;
  const practice = Boolean(practiceSeed || practiceEnd);
  ui.practiceEnd.hidden = Boolean(practiceSeed) || !practiceEnd;
  if (!ui.practiceEnd.hidden) {
    ui.play.hidden = true;
    ui.played.hidden = true;
    ui.practiceEndText.textContent = t(practiceEnd.won ? 'runner.practiceWon' : 'runner.practiceLost', { boss });
    ui.randomAgain.hidden = !practiceEnd.random;
  }
  ui.randomMore.hidden = mode !== MODE_DAILY || !result;
  // Un combate a medias (o abierto en otra pestaña) ocupa el sitio de «Jugar» y del resultado.
  if (resume.render({ date: titleDate, mode, boss, practice })) {
    ui.play.hidden = true;
    ui.played.hidden = true;
  }
  if (app.dataset.state === 'title') langSwitch.setDisabled(resume.pending);
  ui.practiceNote.hidden = !practiceSeed;
  if (!ui.played.hidden) {
    const daily = mode === MODE_DAILY;
    let text;
    if (!result) text = t(daily ? 'runner.attemptPending' : 'runner.attemptPendingLloron');
    else if (result === 'won') text = t(daily ? 'runner.wonToday' : 'runner.wonTodayLloron', { boss });
    else text = t(daily ? 'runner.lostToday' : 'runner.lostTodayLloron', { boss });
    ui.playedResult.textContent = text;
  }
  // Tarjeta para compartir: solo si hoy es una victoria con equipo guardado.
  ui.shareCard.hidden = !(result === 'won' && todayCardEntry());
  updateCountdown();
  void showDownloadNote();
  updateOfflineNote();
  ranking.title({ date: titleDate, mode, result, practice, playable: !ui.play.hidden });
}

// Táctil, combate del día, sin conexión: aviso informativo bajo «Jugar» (no bloquea nada ni toca el ranking).
// navigator.onLine no basta (wifi sin internet dice «true»): si dice que hay red, se confirma con una petición ligera.
let offlineNoteToken = 0;
async function updateOfflineNote() {
  const token = ++offlineNoteToken;
  // En Modo Chill no hay ranking del que avisar.
  const playAvailable = !ui.play.hidden && selectedMode === MODE_DAILY;
  const gate = { touch: touchQuery.matches, practice: Boolean(practiceSeed), playAvailable };
  let online = navigator.onLine;
  if (online && showOfflineNote({ ...gate, online: false })) online = await probeOnline();
  if (token !== offlineNoteToken) return;
  const show = showOfflineNote({ ...gate, online });
  ui.offlineNote.textContent = show ? OFFLINE_NOTE : '';
  ui.offlineNote.hidden = !show;
}
async function probeOnline() {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 3000);
  try {
    await fetch(`${packBase}game.manifest.json?probe=${Date.now()}`, { method: 'HEAD', cache: 'no-store', signal: ctl.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
window.addEventListener('online', updateOfflineNote);
window.addEventListener('offline', updateOfflineNote);

// Sin red a media partida del daily: aviso propio en la consola (el de la portada no se ve jugando).
function updateNetNote() {
  const key = netNoteKey({
    playing: app.dataset.state === 'playing',
    online: navigator.onLine,
    practice: Boolean(practiceSeed) || simulating,
    daily: runMode === MODE_DAILY,
    ...(app.dataset.state === 'playing' ? ranking.intent(runDate, runMode) : {}),
  });
  ui.netNote.hidden = !key;
  if (key) $('net-note-text').textContent = t(key);
}
window.addEventListener('online', updateNetNote);
window.addEventListener('offline', updateNetNote);
onClick($('net-note-close'), () => { ui.netNote.hidden = true; });

// Táctil, primera vez en este dispositivo: el peso de la descarga se dice antes de pulsar «Jugar».
let downloadNoteToken = 0;
async function showDownloadNote() {
  const token = ++downloadNoteToken;
  ui.downloadNote.hidden = true;
  let downloaded = null;
  try { downloaded = localStorage.getItem(downloadedKey(gameId)); } catch { /* sin almacenamiento */ }
  if (ui.play.hidden || !needsDownloadNote({ touch: touchQuery.matches, downloaded })) return;
  const bytes = await measureDownload(gameFileUrls(packBase, manifest.rom.path));
  if (token !== downloadNoteToken || !bytes || ui.play.hidden) return;
  ui.downloadNote.textContent = t('runner.firstDownload', { size: formatMegabytes(bytes) });
  ui.downloadNote.hidden = false;
}

// --- Tarjeta para compartir (paso 10b): aparece al ganar y se puede volver a abrir.

let cardCanvas = null;
let cardFile = null;
let cardShareData = null; // PNG y texto listos antes de pulsar COMPARTIR; null si no se puede

function todayCardEntry(mode = practiceSeed ? MODE_DAILY : selectedMode) {
  if (practiceSeed || !manifest) return null;
  try {
    const hof = hallOfFame(loadHistory(), manifest, stats, { mode });
    return hof.entries.find((e) => e.date === titleDate && e.team) ?? null;
  } catch {
    return null;
  }
}

async function openShareCard(mode) {
  if (!todayCardEntry(mode)) return;
  ui.cardPreview.replaceChildren();
  ui.cardStatus.textContent = t('runner.drawing');
  ui.cardSave.disabled = true;
  ui.cardShare.hidden = true;
  ui.cardCopy.hidden = true;
  cardShareData = null;
  cardCanvas = null;
  if (!ui.cardModal.open) ui.cardModal.showModal();
  try {
    // Turnos y PS se leen aparte: si aún están en ello, se espera un momento.
    await historyRecorder?.finalSettled(titleDate, mode ?? selectedMode);
    const entry = todayCardEntry(mode);
    const model = entry && cardModel(entry, {
      game: { id: manifest.id, name: manifest.name, boss: manifest.client.bossLabel },
      instagram: loadInstagram(),
      final: winFinal(loadHistory(), entry.date, entry.mode),
    });
    if (!model) { ui.cardModal.close(); return; }
    cardCanvas = await renderShareCard(model, { doc: document, resolveUrl: (path) => new URL(path, import.meta.url).href });
    cardFile = model.filename;
    cardCanvas.className = 'card-modal-canvas';
    cardCanvas.style.width = `${CARD_W}px`;
    cardCanvas.style.height = `${CARD_H}px`;
    ui.cardPreview.replaceChildren(cardCanvas);
    ui.cardStatus.textContent = '';
    ui.cardSave.disabled = false;
    ui.cardCopy.hidden = !canCopyImage();
    const canvas = cardCanvas;
    const data = await prepareShare(canvas, {
      filename: model.filename,
      text: shareText({ boss: manifest.client.bossLabel, name: manifest.name, mode: entry.mode }),
    });
    if (canvas !== cardCanvas) return; // se ha abierto otra tarjeta mientras tanto
    cardShareData = data;
    ui.cardShare.hidden = !data;
  } catch (err) {
    ui.cardStatus.textContent = t('runner.cardFailed', { error: err?.message || err });
  }
}

const cardTrigger = createCardTrigger({
  // La tarjeta que se abre sola es siempre la del daily (la de lloron solo con su botón).
  open: () => { void openShareCard(MODE_DAILY); },
  hasEntry: () => Boolean(todayCardEntry(MODE_DAILY)),
  isTitle: () => app.dataset.state === 'title',
  refresh: () => renderTitle(),
});

function formatTime(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
}

function updateCountdown() {
  if (titleDate !== today()) {
    renderTitle();
    if (archiveEnabled()) {
      syncArchiveDateBounds();
      showKnownArchive();
    }
    return;
  }
  if (!ui.played.hidden) ui.playedNext.textContent = t('runner.nextBattle', { time: formatTime(msUntilTomorrow()) });
}
setInterval(() => {
  if (countdownReady({ state: app.dataset.state, stats, manifest })) updateCountdown();
}, 1000);

/** El combate guardado consta como empezado, aunque el navegador se apagara antes de escribirlo. */
let bootStats = null;
function restoreStarted({ date, mode, attempt }) {
  if (attempt) ranking.restore(attempt);
  if (mode === MODE_DAILY) markBattleStarted(bootStats, date);
  else if (!pendingOf(loadHistory(), mode)) historyRecorder?.onBattleStarted({ date, mode });
}

/** Recarga para que el arranque decida, una sola vez por minuto (sin bucles). */
function reloadOnce(key) {
  const flag = `hortelano:partida-recarga:${key}`;
  try {
    if (Date.now() - Number(sessionStorage.getItem(flag)) >= 60_000) {
      sessionStorage.setItem(flag, String(Date.now()));
      location.reload();
      return;
    }
  } catch { /* sin sessionStorage: se queda en la portada */ }
  resume.detach();
  renderTitle();
  setState('title');
}

/** «Seguir el combate»: la misma partida, con el estado guardado. */
let toResume = null; // lo recoge el siguiente startRun
let retryFound = null; // la que se estaba siguiendo, hasta que acaba la repetición
function resumeRun(found) {
  if (starting || playGate.closed) {
    if (!starting) resume.detach(); // el candado que cogió el botón
    return undefined;
  }
  if (touchQuery.matches) enterFullscreen();
  selectedMode = found.record.mode;
  toResume = found;
  return startRun().catch((err) => { console.error(err); });
}

/** Cierra sin jugarlo un combate empezado: rendirse ('left') o algo guardado que no se puede seguir. */
function giveUp(date, mode, end) {
  retryFound = null;
  runDate = date;
  runMode = mode;
  stats = loadStats();
  fightEnded('left', () => (mode === MODE_DAILY
    ? recordResult(stats, date, false, end)
    : historyRecorder?.onRecorded({ date, mode, won: false, end })));
  resume.detach();
  renderTitle();
  setState('title');
}

async function startRun() {
  if (starting || playGate.closed) return;
  // «Reintentar» sigue la misma partida. Una práctica nunca la hereda.
  const again = retryFound?.record.mode === selectedMode && retryFound.record.date === today() ? retryFound : null;
  const found = practiceSeed ? null : toResume ?? again;
  toResume = null;
  if (!practiceSeed) retryFound = found;
  if (touchQuery.matches) exitGuard.arm({ force: true }); // gesto del usuario: la entrada de historial no se salta
  starting = true;
  try {
    checkBrowser();
    stopEmulator({ keepLock: !practiceSeed }); // el candado de «Seguir» no se suelta para volver a pedirlo
    ui.speedNote.hidden = true;
    setState('loading');
    ui.loadingText.textContent = t('runner.loadingDownload');
    ui.loadingDetail.textContent = '';
    const symbolsReady = practiceSeed ? null : historyRecorder?.prepare();
    const files = await loadGameFiles(packBase, manifest.rom.path, (loaded, total) => {
      ui.meter.style.width = total ? `${Math.min(100, (loaded / total) * 100)}%` : '50%';
      ui.loadingDetail.textContent = total
        ? `${megabytes(loaded)} / ${megabytes(total)} MB`
        : `${megabytes(loaded)} MB`;
    });

    try { localStorage.setItem(downloadedKey(gameId), manifest.rom.path); } catch { /* sin almacenamiento */ }
    // Otra vez aquí: la portada puede llevar abierta desde ayer.
    if (practiceSeed && !(await practiceGuard.allows(practiceSeed))) {
      leavePractice();
      renderTitle();
      setState('title');
      return;
    }
    const saved = found?.record ?? null;
    runDate = saved?.date ?? today();
    stats = loadStats();
    runMode = practiceSeed ? MODE_DAILY : selectedMode;
    const romSha = practiceSeed || !globalThis.crypto?.subtle ? null : await sha256Hex(files.rom);
    // La misma partida en dos pestañas, no.
    if (!practiceSeed && !(await resume.claim(runDate, runMode))) {
      location.reload();
      return;
    }
    // Ya con el candado: la portada puede ser vieja (otra pestaña jugó, o es de ayer).
    if (saved && !(await resume.revalidate(found))) {
      location.reload();
      return;
    }
    // Sin partida que seguir, nunca un combate nuevo encima de uno sin cerrar: decide el arranque.
    if (!practiceSeed && !saved && await resume.blocksNewFight(runDate, runMode)) {
      reloadOnce(`${gameId}|${runDate}|${runMode}`);
      return;
    }
    if (saved && romSha !== saved.romSha) {
      giveUp(runDate, runMode, 'abandoned');
      return;
    }
    if (!practiceSeed && !saved && !canPlay(runMode, statusFor(runMode, runDate))) {
      resume.detach();
      renderTitle();
      setState('title');
      return;
    }
    const seed = practiceSeed ?? saved?.seed ?? dailySeed(runDate);
    const wins = saved?.wins ?? stats.wins;
    const battles = saved?.battles ?? stats.wins + stats.losses;
    const rom = practiceSeed
      ? protocol.injectConfig(files.rom, { seed })
      : protocol.injectConfig(files.rom, {
        seed,
        wins,
        battles,
        daily: true,
        mode: runMode,
      });

    await symbolsReady; // con tope: el historial los necesita en cuanto empieza el combate
    ui.loadingText.textContent = t('runner.loadingEmulator');
    ui.loadingDetail.textContent = '';
    ui.meter.style.width = '100%';

    // «Ya has jugado con tu @», si la respuesta ha llegado mientras cargaba: antes de gastar el intento.
    if (!practiceSeed && !saved && !(await ranking.confirmLaunch(runDate, runMode))) {
      resume.detach();
      renderTitle();
      setState('title');
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.className = 'game-canvas';
    screen.prepend(canvas);
    emu = await Nostalgist.launch({
      core: 'mgba',
      element: canvas,
      size: { width: 720, height: 480 },
      rom: { fileName: `${manifest.id}.gba`, fileContent: new Blob([rom]) },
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
        input_player1_l: 'q', // las de fábrica: la repetición del combate a medias las necesita por nombre
        input_player1_r: 'w',
        // Sin avisos de «estado guardado» encima del juego.
        notification_show_save_state: false,
        notification_show_config_override_load: false,
        video_font_enable: false,
        ...SPEED_CONFIG,
      },
    });

    readGame = protocol.createGameLink(emu, seed);
    battleSeen = false;
    practiceFighting = false;
    modeWarned = false;
    otherModeStarted = false;
    otherModeRecorded = false;
    ranking.newRun();
    speedControl.attach(emu);
    const run = practiceSeed ? null : {
      emu, seed, date: runDate, mode: runMode, lang: lang(), romSha, wins, battles,
    };
    if (!saved) {
      startPoll();
      applySpeed(speedChoice === 'x2');
      setState('playing');
      if (!practiceSeed) orderTip.prepare(runDate);
      coverUntilDrawn(canvas, showOrderTip);
      if (run) void resume.watch(run);
    } else {
      // Con la portada de carga puesta y sin mando hasta que el estado esté cargado.
      uncover();
      app.dataset.cover = 'on';
      resume.closeInput();
      ui.speed.disabled = true;
      setState('playing');
      void resume.watch(run, {
        found,
        onLoaded: () => {
          battleSeen = true;
          otherModeStarted = true; // su combate ya se avisó al historial
          uncover();
          startPoll();
          exitGuard.arm();
          applySpeed(true);
        },
        onDone: () => { retryFound = null; ui.speed.disabled = false; applySpeed(speedChoice === 'x2'); },
        onFail: () => {
          stopEmulator();
          giveUp(run.date, run.mode, 'abandoned');
        },
        onLost: () => {
          stopEmulator();
          ui.errorText.textContent = t('runner.resumeFailed');
          setState('error');
        },
      });
    }
    applyVolume();
    showVolume();
    startSlowWatch();
  } catch (err) {
    console.error(err);
    stopEmulator();
    const hint = err instanceof TypeError ? t('runner.checkConnection') : '';
    ui.errorText.textContent = `${err?.message || err}${hint}`;
    setState('error');
  } finally {
    starting = false;
  }
}

// Salir con el combate en marcha (solo táctil): diálogo propio en vez de perder el intento sin querer.
const exitGuard = createExitGuard({
  history,
  url: () => location.href,
  isInProgress: () => battleInProgress({
    touch: touchQuery.matches,
    state: app.dataset.state,
    practice: practiceSeed,
    battleSeen,
    hasResult: stats && runDate ? resultFor(stats, runDate) : null,
  }),
  openDialog: () => {
    const dialog = $('exit-dialog');
    if (dialog.open) return;
    dialog.showModal();
    try { emu?.pause(); } catch { /* sin emulador */ } // juego y sonido en pausa mientras se decide
  },
});
for (const id of ['back-menu', 'back-game']) {
  $(id).addEventListener('click', (event) => {
    if (exitGuard.interceptLink()) event.preventDefault();
  });
}
window.addEventListener('popstate', () => { exitGuard.onPopState(); });
let leavingFromDialog = false;
// «Seguir jugando», Esc o gesto de cerrar: se reanuda el juego donde estaba.
$('exit-dialog').addEventListener('close', () => {
  if (leavingFromDialog || document.hidden) return;
  try { emu?.resume(); } catch { /* sin emulador */ }
});
$('exit-stay').addEventListener('click', () => $('exit-dialog').close());
$('exit-leave').addEventListener('click', () => {
  leavingFromDialog = true;
  $('exit-dialog').close();
  if (battleSeen) fightEnded('left'); // salir es abandonar: se guarda ya, no al volver a abrir
  location.href = $('back-menu').href;
});

// Página devuelta por el navegador (bfcache) con una partida ya dada por dejada: ganarla no valdría,
// así que se recarga y queda en la portada.
function fightGivenUp() {
  if (leavingFromDialog) return true;
  if (app.dataset.state !== 'playing' || practiceSeed || simulating || !runDate) return false;
  if (ranking.gaveUp(runDate, runMode)) return true;
  if (runMode !== MODE_DAILY) return !otherModeRecorded && statusFor(runMode, runDate) === 'lost';
  return Boolean(resultFor(loadStats(), runDate)) && !resultFor(stats, runDate);
}
// Página devuelta tal cual por el navegador: lo que enseña (una oferta, «Jugar» o un combate en marcha)
// puede haberse jugado ya en otra pestaña.
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  const fighting = app.dataset.state === 'playing' && !practiceSeed && !simulating;
  const offering = app.dataset.state === 'title' && (resume.pending || !ui.play.hidden);
  if (offering || fightGivenUp()) location.reload();
  // Un combate en marcha solo se recarga si está guardado: sin nada que seguir, recargar sería perderlo.
  else if (fighting) void resume.stored().then((yes) => { if (yes) location.reload(); });
});

// Intentos y ranking: nada en prácticas (tampoco de equipos pasados) ni simulaciones.
const rankingRun = () => ({ practice: Boolean(practiceSeed), simulating });

/** `record` apunta el día en stats o historial; el resultado se guarda antes para no perderlo. */
function fightEnded(outcome, record) {
  ranking.ended(runDate, runMode, outcome, record, rankingRun());
  // Después de guardar el resultado, nunca antes.
  if (!practiceSeed && !simulating) resume.clear(runDate, runMode);
}

function watchGame() {
  let status;
  try { status = readGame?.(); } catch { return; }
  if (!status) return;
  if (practiceSeed) {
    if (status.result !== RESULT.NONE || status.phase === PHASE.FINISHED) endPractice(status.result);
    else if (status.phase >= PHASE.BATTLE && !practiceFighting) {
      practiceFighting = true;
      startPoll();
    }
    return;
  }
  // La ROM escribe el modo que ha usado. Si no es el que se pidió, el resultado no vale para
  // este historial ni para las stats: se avisa una vez y no se registra nada.
  if (!modeMatches(runMode, status.mode)) {
    if (!modeWarned) {
      modeWarned = true;
      console.warn(`La ROM ha usado otro modo (${status.mode}) que el pedido (${runMode}); el resultado no se registra.`); // i18n-ok: consola
    }
    if (status.phase === PHASE.FINISHED) endDailyGame(1000);
    return;
  }
  if (runMode !== MODE_DAILY) {
    watchOtherMode(status);
    return;
  }
  if (status.phase >= PHASE.BATTLE) {
    battleSeen = true;
    ranking.started(runDate, runMode, rankingRun());
    markBattleStarted(stats, runDate);
    exitGuard.arm();
  } else if (battleSeen && status.result === RESULT.NONE) {
    fightEnded('left', () => recordResult(stats, runDate, false, 'left'));
    endDailyGame(0);
    return;
  }
  if (status.result !== RESULT.NONE) {
    const won = status.result === RESULT.WON;
    const before = resultFor(stats, runDate);
    fightEnded(won ? 'won' : 'lost', () => recordResult(stats, runDate, won));
    if (!before && won) cardTrigger.dailyWon(runDate);
  }
  if (status.phase === PHASE.FINISHED) endDailyGame(1000);
}

// Modos distintos de daily (lloron): solo el historial. No tocan stats, rachas ni ranking.
function watchOtherMode(status) {
  if (status.phase >= PHASE.BATTLE) {
    battleSeen = true;
    ranking.started(runDate, runMode, rankingRun());
    if (!otherModeStarted) {
      otherModeStarted = true;
      historyRecorder?.onBattleStarted({ date: runDate, mode: runMode });
    }
  } else if (battleSeen && status.result === RESULT.NONE) {
    if (!otherModeRecorded) {
      otherModeRecorded = true;
      fightEnded('left', () => historyRecorder?.onRecorded({ date: runDate, mode: runMode, won: false, end: 'left' }));
    }
    endDailyGame(0);
    return;
  }
  if (status.result !== RESULT.NONE && !otherModeRecorded) {
    otherModeRecorded = true;
    const won = status.result === RESULT.WON;
    fightEnded(won ? 'won' : 'lost', () => historyRecorder?.onRecorded({ date: runDate, mode: runMode, won, end: 'battle' }));
  }
  if (status.phase === PHASE.FINISHED) endDailyGame(1000);
}

/**
 * En cuanto hay resultado: lo que la ROM dice después («¡Vuelve mañana!» y un récord) es del daily.
 * Se recarga porque cada partida en la misma página se queda con más de 100 MB; la portada lo cuenta.
 */
function endPractice(result) {
  if (result !== RESULT.NONE) savePracticeEnd(session, { gameId, random: practiceRandom, won: result === RESULT.WON });
  leavePractice();
  stopEmulator();
  location.reload();
}

function endDailyGame(delayMs) {
  clearInterval(pollTimer);
  pollTimer = null;
  const date = runDate;
  const mode = runMode;
  setTimeout(async () => {
    // PC lento: cerrar antes de que llegue el save state del final perdería los turnos. Si ya llegó, no espera.
    await historyRecorder?.beforeClose(date, mode);
    stopEmulator();
    renderTitle();
    setState('title');
    cardTrigger.titleShown(titleDate);
  }, delayMs);
}

function onClick(button, handler) {
  if (!button) return;
  button.addEventListener('click', (event) => {
    event.preventDefault();
    button.blur();
    Promise.resolve()
      .then(() => handler())
      .catch((err) => {
        console.error(err);
        ui.errorText.textContent = err?.message || String(err);
        setState('error');
      });
  });
}

// Táctil: «Jugar» también entra en pantalla completa. Se pide dentro del toque que de verdad empieza
// la partida (el navegador exige un gesto) y sin esperar: si falla, la partida empieza igual.
function playFromTap() {
  if (touchQuery.matches) enterFullscreen();
  return startRun().catch((err) => { console.error(err); });
}
onClick(ui.play, () => {
  if (starting || playGate.closed) return undefined;
  return ranking.press({ date: today(), mode: practiceSeed ? MODE_DAILY : selectedMode, practice: Boolean(practiceSeed) }, playFromTap);
});
// Sin acabar de arrancar no hay nada que reintentar: se vuelve a abrir la página.
onClick(ui.retry, () => (booted ? startRun() : location.reload()));

function archiveEnabled() {
  return Boolean(ui.archive && !ui.archive.hidden);
}

function latestArchiveDate() {
  return addDays(firstClosedDay(), -1);
}

function selectedArchiveDate() {
  const value = ui.archiveDate?.value;
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  if (value > latestArchiveDate()) return null;
  return value;
}

function syncArchiveDateBounds() {
  if (!ui.archiveDate) return;
  const latest = latestArchiveDate();
  ui.archiveDate.max = latest;
  if (!ui.archiveDate.value || ui.archiveDate.value > latest) ui.archiveDate.value = latest;
}

const STAT_KEYS = ['runner.statHp', 'runner.statAtk', 'runner.statDef', 'runner.statSpe', 'runner.statSpa', 'runner.statSpd'];

function archiveTip(mon) {
  const tip = document.createElement('div');
  tip.className = 'archive-tip';
  tip.setAttribute('role', 'tooltip');

  const title = document.createElement('p');
  title.className = 'archive-tip-title';
  title.textContent = `${mon.name}${mon.shiny ? ' ✦' : ''}`;
  tip.appendChild(title);

  const meta = document.createElement('p');
  meta.className = 'archive-tip-meta';
  meta.textContent = `${t('runner.level', { n: mon.level })} · ${mon.nature} · ${mon.ability} · ${mon.heldItem}`;
  tip.appendChild(meta);

  const tipStats = document.createElement('dl');
  tipStats.className = 'archive-tip-stats';
  // Por posición y no `mon.statLabels`: las fichas guardadas en la caché vienen en español.
  STAT_KEYS.map((key) => t(key)).forEach((label, i) => {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = String(mon.stats[i]);
    tipStats.append(dt, dd);
  });
  tip.appendChild(tipStats);

  const moves = document.createElement('ol');
  moves.className = 'archive-tip-moves';
  for (const move of mon.moves) {
    const li = document.createElement('li');
    li.textContent = `${move.name} (${move.pp} PP)`;
    moves.appendChild(li);
  }
  tip.appendChild(moves);

  const ivs = document.createElement('p');
  ivs.className = 'archive-tip-ivs';
  ivs.textContent = `IV ${mon.ivs.join('/')} · EV ${mon.evs.join('/')}`;
  tip.appendChild(ivs);
  return tip;
}

function archiveSpriteFallback() {
  const placeholder = document.createElement('span');
  placeholder.className = 'archive-mon-sprite archive-mon-sprite-placeholder';
  placeholder.setAttribute('role', 'img');
  placeholder.setAttribute('aria-label', t('runner.noIcon'));
  placeholder.title = t('runner.noIcon');
  placeholder.textContent = '—';
  return placeholder;
}

function renderArchiveTeam(party) {
  const isSteven = isExpansionGame();
  const legendaryIds = new Set(isSteven
    ? []
    : previewTeamForSeed(archiveSeed, gameId).filter((m) => m.legendary).map((m) => m.id));
  ui.archiveTeam.hidden = false;
  ui.archiveTeam.replaceChildren(...party.map((read) => {
    const mon = isSteven ? summaryInLang(read) : read;
    const li = document.createElement('li');
    li.className = 'archive-mon';
    li.tabIndex = 0;
    if (legendaryIds.has(mon.species)) li.classList.add('is-legendary');
    if (mon.shiny) li.classList.add('is-shiny');

    const iconId = isSteven ? mon.archiveIconId ?? null : mon.species;
    const spriteUrl = iconId !== null
      ? new URL(`icons/${iconId}.png`, archiveIconBase).href
      : isSteven && mon.archiveFrontPath ? new URL(mon.archiveFrontPath, import.meta.url).href : null;
    if (spriteUrl === null) {
      li.appendChild(archiveSpriteFallback());
    } else {
      const img = document.createElement('img');
      img.className = 'archive-mon-sprite';
      img.width = 64;
      img.height = 64;
      img.alt = mon.name;
      img.loading = 'lazy';
      img.decoding = 'async';
      if (isSteven) img.addEventListener('error', () => img.replaceWith(archiveSpriteFallback()), { once: true });
      img.src = spriteUrl;
      li.appendChild(img);
    }

    const name = document.createElement('span');
    name.className = 'archive-mon-name';
    name.textContent = mon.name;

    li.append(name, archiveTip(mon));
    if (legendaryIds.has(mon.species)) {
      const tag = document.createElement('span');
      tag.className = 'archive-mon-tag';
      tag.textContent = t('runner.legendary');
      li.appendChild(tag);
    }
    return li;
  }));
}

// Equipo guardado de un día que se jugó con la ROM anterior: lo que hay en el historial (nivel, objeto
// y movimientos), con los nombres y sprites de aquella ROM. Sin estadísticas: no se guardan.
function renderSavedTeam(team) {
  ui.archiveTeam.hidden = false;
  ui.archiveTeam.replaceChildren(...team.map((mon) => {
    const li = document.createElement('li');
    li.className = 'archive-mon';
    li.tabIndex = 0;
    if (mon.shiny) li.classList.add('is-shiny');
    const px = mon.spinda ? spindaPixels(mon.reader, mon.spinda.personality, mon.spinda.shiny) : null;
    let pic = archiveSpriteFallback();
    if (px) {
      pic = document.createElement('canvas');
      pic.width = 64;
      pic.height = 64;
      pic.getContext('2d').putImageData(new ImageData(px, 64, 64), 0, 0);
      pic.setAttribute('role', 'img');
      pic.setAttribute('aria-label', mon.species);
    } else if (mon.sprite) {
      pic = document.createElement('img');
      pic.width = 64;
      pic.height = 64;
      pic.alt = mon.species;
      pic.src = new URL(mon.sprite, import.meta.url).href;
    }
    pic.classList.add('archive-mon-sprite');
    const name = document.createElement('span');
    name.className = 'archive-mon-name';
    name.textContent = mon.species;

    const tip = document.createElement('div');
    tip.className = 'archive-tip';
    tip.setAttribute('role', 'tooltip');
    const title = document.createElement('p');
    title.className = 'archive-tip-title';
    title.textContent = `${mon.species}${mon.shiny ? ' ✦' : ''}`;
    const meta = document.createElement('p');
    meta.className = 'archive-tip-meta';
    meta.textContent = [
      Number.isInteger(mon.level) ? t('runner.level', { n: mon.level }) : null,
      mon.item === false ? t('runner.noItem') : mon.item,
    ].filter(Boolean).join(' · ');
    const moves = document.createElement('ol');
    moves.className = 'archive-tip-moves';
    for (const move of mon.moves ?? []) {
      const item = document.createElement('li');
      item.textContent = move;
      moves.appendChild(item);
    }
    tip.append(title, meta, moves);
    li.append(pic, name, tip);
    return li;
  }));
}

let archiveRequest = 0;

/**
 * Lo que se puede enseñar de la fecha elegida SIN arrancar el emulador: un equipo ya generado, el
 * guardado de la ROM anterior o su aviso. En el resto, la invitación a pulsar «Ver equipo». Es lo que
 * se llama al entrar y al cambiar de modo, de día o de fecha: nunca genera nada ni bloquea «Jugar».
 * @returns {boolean} true si falta generar el equipo
 */
function showKnownArchive() {
  if (!archiveEnabled()) return false;
  const date = selectedArchiveDate();
  // El jugador ya ha pulsado y su equipo está en camino: no se le quita.
  if (date && previewBusy && archiveSeed === dailySeed(date)) return false;
  archiveRequest += 1; // lo que se estuviera generando era de otra fecha: ya no se pinta
  setPreviewBusy(false);
  setFightReady(false);
  ui.archiveStatus.hidden = false;
  if (!date) {
    archiveSeed = null;
    ui.archiveTeam.hidden = true;
    ui.archiveStatus.textContent = t('runner.pickDate');
    return false;
  }

  const played = readHistory();
  if (isFromPreviousRom(date, { history: played, manifest, since: archiveSince })) {
    // La ROM instalada daría otros Pokémon: ni se genera el equipo ni se ofrece el combate.
    archiveSeed = null;
    const team = teamView(dayOf(played, date), manifest);
    if (team) renderSavedTeam(team);
    else ui.archiveTeam.hidden = true;
    ui.archiveStatus.textContent = previousRomText(date, manifest.name, Boolean(team));
    return false;
  }

  archiveSeed = dailySeed(date);
  const cached = peekArchiveParty(archiveSeed);
  if (cached) {
    renderArchiveTeam(cached);
    setFightReady(true);
    ui.archiveStatus.textContent = t('runner.archiveStatus', { date });
    return false;
  }

  ui.archiveTeam.hidden = true;
  ui.archiveStatus.textContent = t('runner.archiveInvite', { date });
  return true;
}

/** «Ver equipo»: lo único que arranca el emulador de equipos pasados. */
async function showArchivePreview() {
  if (!archiveEnabled() || gameRunning()) return;
  if (!showKnownArchive()) return;
  const requestId = archiveRequest;
  const statusText = t('runner.archiveStatus', { date: selectedArchiveDate() });
  ui.archiveStatus.textContent = t('runner.generating');
  setPreviewBusy(true);
  try {
    const seed = archiveSeed;
    const party = await playGate.during(async () => (await practiceGuard.allows(seed) ? loadArchiveParty(seed) : null));
    if (requestId !== archiveRequest) return;
    if (!party) {
      ui.archiveStatus.textContent = t('runner.pickDate');
      return;
    }
    renderArchiveTeam(party);
    setFightReady(true);
    ui.archiveStatus.textContent = statusText;
  } catch (err) {
    if (requestId !== archiveRequest) return;
    console.error(err);
    if (isExpansionGame()) {
      ui.archiveStatus.textContent = t('runner.teamFailed', { error: err?.message || err });
      return;
    }
    const speciesOnly = previewTeamForSeed(archiveSeed, gameId).map((m) => ({
      species: m.id,
      name: m.name,
      level: 100,
      nature: '—',
      ability: '—',
      heldItem: '—',
      stats: [0, 0, 0, 0, 0, 0],
      moves: [],
      ivs: [],
      evs: [],
      shiny: false,
    }));
    renderArchiveTeam(speciesOnly);
    setFightReady(true);
    ui.archiveStatus.textContent = t('runner.summaryFailed', { error: err?.message || err });
  } finally {
    if (requestId === archiveRequest) setPreviewBusy(false);
  }
}

function fightArchiveTeam() {
  if (gameRunning()) return; // abandonaría la partida en marcha
  if (!archiveSeed || starting || playGate.closed || !offersArchive(selectedMode)) return;
  practiceSeed = archiveSeed;
  practiceRandom = false;
  const url = new URL(location.href);
  url.searchParams.set('seed', String(practiceSeed));
  history.replaceState(history.state, '', url);
  renderTitle();
  startRun();
}

/** Un equipo nuevo cada vez, por el camino de la práctica: no toca intentos, historial ni ranking. */
function fightRandom() {
  if (gameRunning() || starting || playGate.closed) return undefined;
  practiceSeed = randomSeed({ gameId, closed: closedSeeds({ seedFor: dailySeed, clocks: [new Date()] }) });
  practiceRandom = true;
  renderTitle();
  $('console').scrollIntoView({ block: 'nearest' });
  return playFromTap();
}
for (const button of [ui.randomFight, ui.randomMore, ui.randomAgain]) onClick(button, fightRandom);
onClick(ui.practiceBack, () => { practiceEnd = null; renderTitle(); });

// RAM addresses of the party (gPlayerParty…) depend on the exact ROM build, so
// they must travel with the ROM: packs declare their own in manifest.archive.symbols.
// runner/archive/<game>/symbols.json is only a fallback for packs that predate it
// (it matches the ROM bundled with the launcher).
// Una sola descarga para el archivo y para el historial; si falla, se vuelve a pedir la próxima vez.
let archiveSymbols = null;
function findArchiveSymbols() {
  archiveSymbols ??= fetchArchiveSymbols().then((found) => {
    if (!found) archiveSymbols = null;
    return found;
  });
  return archiveSymbols;
}

async function fetchArchiveSymbols() {
  const candidates = [];
  if (manifest?.archive?.symbols) candidates.push(new URL(manifest.archive.symbols, packBase));
  if (!isExpansionGame()) candidates.push(new URL(`./archive/${gameId}/symbols.json`, import.meta.url));
  for (const url of candidates) {
    try {
      const res = await fetch(url);
      if (res.ok) return { url, symbols: await res.json() };
    } catch { /* try the next one */ }
  }
  return null;
}

async function initArchive() {
  if (!ui.archive) return;
  const isSteven = isExpansionGame();
  if (isSteven && manifest?.archive?.format !== STEVEN_ARCHIVE_FORMAT) return;
  try {
    const found = await findArchiveSymbols();
    if (!found) throw new Error('sin archive'); // i18n-ok: interno, no se enseña
    archiveSince = (await getCatalogGame(gameId))?.archiveSince ?? null;
    const cacheKey = archiveCacheKey(manifest, found.symbols);
    dropOldArchiveCaches(gameId, cacheKey);
    configureArchiveParty({
      format: manifest.archive?.format,
      symbolsUrl: found.url.href,
      loadFiles: () => loadGameFiles(packBase, manifest.rom.path),
      injectConfig: (rom, opts) => protocol.injectConfig(rom, opts),
      createGameLink: (emulator, seed) => protocol.createGameLink(emulator, seed),
      romFileName: `${manifest.id}.gba`,
      cacheKey,
    });
    archiveAvailable = true;
    ui.archive.hidden = !offersArchive(selectedMode);
    syncArchiveDateBounds();
    ui.archiveDate.addEventListener('change', () => { showKnownArchive(); });
    onClick(ui.archivePreview, () => { showArchivePreview(); });
    onClick(ui.archiveFight, fightArchiveTeam);
    showKnownArchive();
  } catch {
    archiveAvailable = false;
    ui.archive.hidden = true;
  }
}

function commitVolume(next) {
  volume = next;
  lastVolume = rememberVolume(volume, lastVolume);
  session.set(volumeKey(), String(volume));
  if (manifest?.client?.mutedKey) {
    session.set(manifest.client.mutedKey, volume <= 0 ? '1' : '0');
  }
  showVolume();
  applyVolume();
}

ui.volume?.addEventListener('input', () => {
  commitVolume(Number(ui.volume.value));
  if (ui.soundControl?.classList.contains('is-open')) setVolumePanel(true); // mover el deslizador reinicia el plazo
});

// Táctil: un toque en el icono silencia o reactiva; una pulsación larga abre el deslizador.
const VOLUME_PANEL_MS = 4000; // se cierra solo: flota sobre el juego y puede tapar parte del mando
let volumePanelTimer = null;
function setVolumePanel(open) {
  clearTimeout(volumePanelTimer);
  volumePanelTimer = open ? setTimeout(() => setVolumePanel(false), VOLUME_PANEL_MS) : null;
  ui.soundControl?.classList.toggle('is-open', open);
  if (touchQuery.matches) ui.sound.setAttribute('aria-expanded', String(open));
}

const soundPress = createLongPress({ onLong: () => setVolumePanel(true) });
ui.sound.addEventListener('pointerdown', () => {
  if (touchQuery.matches && !ui.sound.disabled) soundPress.start();
});
for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
  ui.sound.addEventListener(type, () => soundPress.end());
}
ui.sound.addEventListener('contextmenu', (event) => { if (touchQuery.matches) event.preventDefault(); });
ui.sound.addEventListener('click', () => {
  if (soundPress.consume()) return; // era una pulsación larga: ya abrió el volumen
  const next = toggleMute(volume, lastVolume);
  lastVolume = next.lastVolume;
  commitVolume(next.volume);
});
document.addEventListener('pointerdown', (event) => {
  if (touchQuery.matches && ui.soundControl && !ui.soundControl.contains(event.target)) setVolumePanel(false);
});

// Escritorio: el deslizador está siempre a la vista, no hay nada que desplegar.
if (!touchQuery.matches) ui.sound.removeAttribute('aria-expanded');

function showVolume() {
  const silent = volume <= 0;
  if (ui.volume) ui.volume.value = String(volume);
  if (ui.volumeValue) ui.volumeValue.textContent = String(volume);
  ui.sound.setAttribute('aria-pressed', String(silent));
  ui.sound.setAttribute('aria-label', t(silent ? 'runner.soundOn' : 'runner.soundOff'));
  const on = ui.sound.querySelector('.icon-sound-on');
  const off = ui.sound.querySelector('.icon-sound-off');
  on?.toggleAttribute('hidden', silent);
  off?.toggleAttribute('hidden', !silent);
}

function showFullscreen() {
  const active = fullscreenActive();
  $('console').classList.toggle('is-fs', active);
  document.documentElement.classList.toggle('fs-lock', pseudoFullscreen);
  const label = $('fs-label');
  if (label) label.textContent = t(active ? 'runner.fullscreenExitShort' : 'runner.fullscreen');
  ui.fullscreen.setAttribute('aria-label', t(active ? 'runner.fullscreenExit' : 'runner.fullscreen'));
  const enter = ui.fullscreen.querySelector('.icon-fs-enter');
  const exit = ui.fullscreen.querySelector('.icon-fs-exit');
  enter?.toggleAttribute('hidden', active);
  exit?.toggleAttribute('hidden', !active);
}

// Entra en pantalla completa: la real si se puede; si no (iPhone, o la rechaza), la simulada.
// Nunca lanza ni espera: lo que pase aquí no debe frenar el juego.
function enterFullscreen() {
  if (fullscreenActive()) return;
  const simulate = () => {
    if (!touchQuery.matches) return;
    pseudoFullscreen = true;
    showFullscreen();
  };
  if (!document.fullscreenEnabled) {
    simulate();
    return;
  }
  try {
    Promise.resolve($('console').requestFullscreen()).catch(simulate);
  } catch {
    simulate();
  }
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

onClick(ui.fullscreen, () => {
  if (document.fullscreenElement) {
    document.exitFullscreen();
  } else if (pseudoFullscreen) {
    pseudoFullscreen = false;
    showFullscreen();
  } else {
    enterFullscreen();
  }
});

document.addEventListener('fullscreenchange', showFullscreen);

onClick(ui.shareCard, () => void openShareCard());
onClick(ui.cardClose, () => ui.cardModal.close());
onClick(ui.cardShare, () => void pressShare({ data: cardShareData, button: ui.cardShare, saveButton: ui.cardSave, status: ui.cardStatus }));
// Sin onClick (que difiere el manejador): Safari quiere la copia dentro de la propia pulsación.
ui.cardCopy?.addEventListener('click', () => void pressCopy({ canvas: cardCanvas, button: ui.cardCopy, saveButton: ui.cardSave, status: ui.cardStatus }));
onClick(ui.cardSave, async () => {
  if (!cardCanvas || !cardFile) return;
  try {
    await downloadCard(cardCanvas, cardFile);
    ui.cardStatus.textContent = t('runner.cardSaved', { file: cardFile });
  } catch (err) {
    ui.cardStatus.textContent = t('runner.saveFailed', { error: err?.message || err });
  }
});

window.addEventListener('keydown', (event) => {
  // Espacio sobre un botón (x2, sonido, pantalla completa) lo pulsa, como Intro.
  if (event.key === ' ' && event.target.closest?.('button')) return;
  if (app.dataset.state === 'playing' && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(event.key)) {
    event.preventDefault();
  }
});

// El ranking de la portada: su código, sus listas y su CSS se piden la primera vez que se abre.
$('day-ranking')?.addEventListener('toggle', (event) => {
  const panel = event.currentTarget;
  if (!panel.open) return;
  import('./day-ranking.js')
    .then((m) => m.showDayRanking(panel, { gameId, name: () => ui.gameTitle.textContent, date: today }))
    .catch((err) => console.warn('Ranking no disponible', err));
});

document.addEventListener('visibilitychange', () => {
  if (!emu) return;
  if (document.hidden) emu.pause();
  else if (!$('exit-dialog').open) emu.resume(); // con el diálogo abierto sigue en pausa
});

function resumeAudio() {
  for (const ctx of audioContexts) {
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }
  applyVolume();
}
window.addEventListener('pointerdown', resumeAudio);
window.addEventListener('keydown', resumeAudio);

// Sin zoom por doble toque ni pellizco sobre el mando: iOS ignora `touch-action: none`.
const padElement = document.querySelector('.pad');
for (const type of ['touchstart', 'touchmove', 'touchend']) {
  padElement?.addEventListener(type, (event) => { if (event.cancelable) event.preventDefault(); }, { passive: false });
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
    emu?.pressUp(button.dataset.button);
  };
  button.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (resume.replaying || orderTip.takes(button.dataset.button)) return;
    button.setPointerCapture(event.pointerId);
    button.classList.add('is-down');
    emu?.pressDown(button.dataset.button);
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
  if (heldDirection) emu?.pressUp(heldDirection);
  if (next) emu?.pressDown(next);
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
  if (resume.replaying || orderTip.takes('dpad')) return;
  dpad.setPointerCapture(event.pointerId);
  setDirection(directionAt(event));
});
dpad.addEventListener('pointermove', (event) => {
  if (dpad.hasPointerCapture(event.pointerId) && !resume.replaying && !orderTip.takes('dpad')) setDirection(directionAt(event));
});
dpad.addEventListener('pointerup', () => setDirection(null));
dpad.addEventListener('pointercancel', () => setDirection(null));
dpad.addEventListener('lostpointercapture', () => setDirection(null));

async function boot() {
  packBase = new URL(`../games/${gameId}/`, import.meta.url).href;
  const res = await fetch(new URL('game.manifest.json', packBase));
  if (!res.ok) throw new Error(t('runner.noPack', { id: gameId }));
  const packManifest = await res.json();
  manifest = localizedManifest(packManifest, lang()); // con su ROM en el idioma de la página, si la trae
  if (packHasLocale(packManifest, lang())) $('order-tip-switch').textContent = t('runner.orderSwitch');
  else langSwitch.showNote('comun.battleNote');

  const compat = checkGameCompat(manifest, await getLauncherVersion());
  if (!compat.ok) {
    ui.gameTitle.textContent = manifest.name || gameId;
    ui.errorText.textContent = compat.message;
    setState('error');
    ui.retry.hidden = true;
    return;
  }

  // Pack v2: sus símbolos, nombres e imágenes entran al registro antes de que nada los consulte.
  // Con un pack v1 no hace nada y todo sale de las tablas legadas, como siempre.
  if (isPackV2(manifest)) {
    // Escritorio: las tablas de nombres también se copian a app_data/names/<hash>.json.
    useNamesDisk(await createNamesDiskStore().catch(() => null));
    packEntry = await loadPackV2({ manifest: packManifest, packBase });
  } else packEntry = null;

  protocol = getProtocolAdapter(manifest.protocolId);
  PHASE = protocol.PHASE;
  RESULT = protocol.RESULT;
  practiceSeed = protocol.parseSeed(params.get('seed'));
  // Modos de la room: solo los que declara el manifiesto (más ?modes=lloron en desarrollo).
  // El menú abre la room sin ese parámetro: en desarrollo se recuerda durante la sesión de la pestaña.
  let modesSearch = location.search;
  if (['127.0.0.1', 'localhost'].includes(location.hostname)) {
    try {
      if (params.has('modes')) sessionStorage.setItem('dev-modes', params.get('modes'));
      else if (sessionStorage.getItem('dev-modes')) modesSearch = `?modes=${encodeURIComponent(sessionStorage.getItem('dev-modes'))}`;
    } catch { /* sin sessionStorage: solo vale el parámetro de la URL */ }
  }
  modes = resolveModes(manifest, { search: modesSearch, hostname: location.hostname });
  selectedMode = MODE_DAILY;

  const diskMirror = await createStatsDiskMirror(manifest.client.statsKey);
  // Historial por día: misma clave base que stats (hortelano:<juego>:history) y mismo espejo.
  const history = historyRecorder = createHistoryRecorder({
    manifest,
    getEmulator: () => emu,
    seedFor: (date) => dailySeed(date),
    loadSymbols: async () => (await findArchiveSymbols())?.symbols ?? null,
    diskMirror: await createStatsDiskMirror(historyKeyFor(manifest)),
    getPackRef: () => packEntry?.ref ?? null,
    onTeamSaved: ({ date }) => { if (date === titleDate) cardTrigger.teamSaved(date); },
  });
  historyRecorder = history;
  configureDaily({
    statsKey: manifest.client.statsKey,
    seedPrefix: manifest.client.seedPrefix,
    diskMirror,
    onBattleStarted: history.onBattleStarted,
    onRecorded: history.onRecorded,
  });
  if (practiceSeed && !(await practiceGuard.allows(practiceSeed))) leavePractice();

  volume = initialVolume(session.get(volumeKey()), session.get(manifest.client.mutedKey));
  lastVolume = rememberVolume(volume, DEFAULT_VOLUME);

  const loadedStats = await hydrateStatsFromDisk();
  // Antes de settleAbandonedGame: así una partida abandonada se guarda con el equipo
  // que se leyó al empezar el combate.
  await history.ready(loadedStats);
  // Días de un pack v2 que se jugaron con otra versión de sus nombres: se traen antes de pintar el
  // historial (namesTableFor es síncrona). Sin días v2 no hace nada.
  try {
    const hashes = Object.values(loadHistory().days).map((d) => d.pack?.namesHash).filter(Boolean);
    if (hashes.length) await prefetchNames(hashes, { baseUrl: packBase });
  } catch { /* se verán con las tablas legadas o con «#id» */ }
  // Antes de dar nada por abandonado: ¿hay un combate de hoy que se pueda seguir?
  const bootDate = today();
  bootStats = loadedStats;
  const keep = await resume.boot({ date: bootDate, lang: lang(), stats: loadedStats, history: readHistory() });
  stats = keep.has(MODE_DAILY) ? loadedStats : settleAbandonedGame(loadedStats);
  // Una partida de lloron dejada a medias también gasta el intento de ese modo ese día.
  if (!keep.has(MODE_LLORON)) history.settleAbandoned(MODE_LLORON);
  // Lo mismo con los intentos, y se reintenta lo que no llegó a enviarse. No se espera.
  void ranking.boot((date, mode) => resume.holds(date, mode));
  if (modes.includes(resume.offered)) selectedMode = resume.offered;

  ui.gameTitle.textContent = manifest.name;
  document.title = `${manifest.name} · Hortelano's Daily`;
  ui.bossSprite.src = new URL(manifest.client.titleAsset, packBase).href;
  ui.bossSprite.alt = bossName();
  mountRivalTeams($('rival-teams'), gameId, manifest.archive?.spriteSet);

  renderTitle();
  setState('title');
  showVolume();
  showFullscreen();
  ui.fullscreen.hidden = !canFullscreen();
  await initArchive(); // sin cerrar «Jugar»: aquí no se genera ningún equipo

  window.hortelano = {
    get emulator() { return emu; },
    get stats() { return { ...stats }; },
    get manifest() { return manifest; },
  };
  // ?simulate=1 solo en el servidor de desarrollo: el módulo vive en dev/, que no se empaqueta.
  if (['127.0.0.1', 'localhost'].includes(location.hostname) && params.get('simulate') === '1') {
    import('../dev/simulate.js')
      .then((m) => m.install({
        setSimulating: (v) => { simulating = v; },
        states: () => [
          { phase: PHASE.BATTLE, result: RESULT.NONE },
          { phase: PHASE.FINISHED, result: RESULT.WON },
        ],
        startRun: (read) => {
          runDate = today();
          stats = loadStats();
          battleSeen = false;
          readGame = read;
          setState('playing');
          watchGame();
          pollTimer = setInterval(watchGame, 50);
        },
        attachTeam: (team, rom) => attachTeam(runDate, team, 'rom', rom),
      }, window.hortelano))
      .catch(() => {}); // app empaquetada: no hay dev/
  }
}

// Este módulo ya ha cargado: el aviso de index.html (4 s) no hace falta, pero un arranque atascado sí se dice.
let booted = false;
clearTimeout(window.__hortelanoBootTimer);
window.__hortelanoBootTimer = setTimeout(() => {
  if (app.dataset.state !== 'title') return;
  ui.errorText.textContent = t('runner.bootSlow');
  setState('error');
}, 20_000);
boot()
  .then(() => {
    booted = true;
    clearTimeout(window.__hortelanoBootTimer);
  })
  .catch((err) => {
    clearTimeout(window.__hortelanoBootTimer);
    console.error(err);
    ui.errorText.textContent = err?.message || String(err);
    setState('error');
  });

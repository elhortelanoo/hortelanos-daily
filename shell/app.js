import {
  isDesktop,
  whenDesktopReady,
  listInstalledPacks,
  checkLauncherUpdate,
  installLauncherUpdate,
  onLauncherUpdateProgress,
  takeUpdateFailure,
  checkContentUpdates,
  installContentPack,
  getDesktopInfo,
  openExternalUrl,
  errorText,
  playerText,
} from './desktop.js';
import { failureNotice, installEach } from './pack-install.js';
import {
  formatInstagram,
  createSortSwitch,
  loadAllTimeRankingInto,
  loadInstagram,
  loadRankingInto,
  normalizeInstagram,
  saveInstagram,
  setIdentity,
  setInstagramDeclined,
  setStatusText,
} from '../shared/ranking-ui.js';
import { identityErrorMessage, takeInstagramMoved, uploadAvatar } from '../shared/ranking-client.js';
import { createAvatar, setGameNames } from '../shared/player-modal.js';
import { mountProfilePreview, pickPhoto } from '../shared/avatar-picker.js';
import { autoFitText } from '../shared/fit-text.js';
import { initProgressPanel, progressModalOpen } from './progress-ui.js';
import { registerServiceWorker } from '../shared/sw-register.js';
import {
  INAPP_MAIN,
  INAPP_NOTICE_KEY,
  INSTALL_NOTICE_KEY,
  INSTALL_MAIN,
  INSTALL_STEPS,
  installNoticeToShow,
  installPlatform,
  isInAppBrowser,
  isInstalled,
} from './install-notice.js';
import { initHallOfFame, hallOfFameOpen } from './hall-of-fame-ui.js';
import { createDailyCard, noticesFor } from './daily-card.js';
import { initMarcador, marcadorOpen } from './marcador-ui.js';
import { initWorldVideo } from './world-video.js';
import { createAttempts } from '../shared/attempts.js';
import { noticeText } from '../shared/attempt-notices.js';
import { initFeedback, feedbackOpen } from './feedback-ui.js';
import { initShareGame } from './share-ui.js';
import { copyText } from './feedback.js';
import { initTransfer, transferOpen } from './transfer-ui.js';
import { identityHelpOpen, initIdentityHelp, openIdentityHelp } from './identity-help.js';
import { applyI18n, formatDate, lang, t, tData } from '../shared/i18n.js';
import { mountLangSwitch } from '../shared/lang-switch.js';
import { someWithoutLocale } from '../runner/pack-v2.js';
import { initMundoEntry, mundoKey, mundoTabActive } from './mundo-entry.js';

window.__hortelanoShellReady = true;

applyI18n();
// Cambiar de idioma recarga: se vuelve al menú, sin la intro, con el mismo daily elegido.
const langSwitch = mountLangSwitch(document.getElementById('lang-switch'), {
  beforeReload: () => {
    try {
      sessionStorage.setItem(SKIP_BOOT_KEY, '1');
      if (games[selected]) sessionStorage.setItem(SELECTED_GAME_KEY, games[selected].id);
    } catch { /* */ }
  },
});

const bootLog = document.getElementById('boot-log');
const bootSection = document.getElementById('boot');
const menuSection = document.getElementById('menu');
const gameList = document.getElementById('game-list');
const playBtn = document.getElementById('play-btn');
// Táctil: sin teclado, así que ni leyenda de teclas ni textos que hablen de teclas.
const touchQuery = window.matchMedia('(pointer: coarse)');
registerServiceWorker({ touch: touchQuery.matches }); // copia para jugar sin conexión (solo táctil)
const menuStatus = document.getElementById('menu-status');
const shell = document.getElementById('shell');
const updateBar = document.getElementById('update-bar');
const updateStatus = document.getElementById('update-status');
const updateBtn = document.getElementById('update-btn');
const updateLauncherBtn = document.getElementById('update-launcher-btn');
const updateManualBtn = document.getElementById('update-manual-btn');
const updateProgress = document.getElementById('update-progress');
const updateProgressFill = document.getElementById('update-progress-fill');
const changelogBtn = document.getElementById('changelog-btn');
const changelogModal = document.getElementById('changelog-modal');
const changelogModalClose = document.getElementById('changelog-modal-close');
const changelogModalBody = document.getElementById('changelog-modal-body');
const menuHelp = document.getElementById('menu-help');
const helpFab = document.getElementById('help-fab');
const helpModal = document.getElementById('help-modal');
const helpModalClose = document.getElementById('help-modal-close');
const bootHint = document.querySelector('.boot-hint');
const bootRetry = document.getElementById('boot-retry');
const displayMeta = document.getElementById('display-meta');
const displayRepo = document.getElementById('display-repo');
const igStatus = document.getElementById('ig-status');
const igCard = document.getElementById('ig-card');
const igCardHandle = document.getElementById('ig-card-handle');
if (igCardHandle) autoFitText(igCardHandle, { minPx: 7 });
const igCta = document.getElementById('ig-cta');
const igCtaOpen = document.getElementById('ig-cta-open');
const igEdit = document.getElementById('ig-edit');
const igPhoto = document.getElementById('ig-photo');
const igCardAvatar = document.getElementById('ig-card-avatar');
const onboardPreview = document.getElementById('ig-onboard-preview')
  ? mountProfilePreview(document.getElementById('ig-onboard-preview'))
  : null;
const editPreview = document.getElementById('ig-edit-preview')
  ? mountProfilePreview(document.getElementById('ig-edit-preview'))
  : null;
const igEditModal = document.getElementById('ig-edit-modal');
const igEditCurrent = document.getElementById('ig-edit-current');
const igEditInput = document.getElementById('ig-edit-input');
const igEditStatus = document.getElementById('ig-edit-status');
const igEditConfirm = document.getElementById('ig-edit-confirm');
const igEditCancel = document.getElementById('ig-edit-cancel');
const igOnboardModal = document.getElementById('ig-onboard-modal');
const igOnboardInput = document.getElementById('ig-onboard-input');
const igOnboardStatus = document.getElementById('ig-onboard-status');
const igOnboardHint = document.getElementById('ig-onboard-hint');
const igInappStatus = document.getElementById('ig-inapp-status');
const igInappCopy = document.getElementById('ig-inapp-copy');
const igInappStay = document.getElementById('ig-inapp-stay');
const igOnboardYes = document.getElementById('ig-onboard-yes');
const igOnboardNo = document.getElementById('ig-onboard-no');
const igOnboardSave = document.getElementById('ig-onboard-save');
const igOnboardBack = document.getElementById('ig-onboard-back');
const igOnboardRetry = document.getElementById('ig-onboard-retry');
const igOnboardSkip = document.getElementById('ig-onboard-skip');
const rankingPanel = document.getElementById('ranking-panel');
const rankingBoard = document.getElementById('ranking-board');
const rankingStatus = document.getElementById('ranking-status');
const rankingTitle = document.getElementById('ranking-title');
const rankingTabs = document.querySelectorAll('[data-rank-tab]');

const LINES = [
  'HORTELANO BIOS v1.0',
  'Copyright (C) Fan Project — not Nintendo',
  '',
  'Memory check .......... OK',
  'WebAssembly ........... OK',
  'Cartridge bus ......... SCAN',
  'Loading catalog.json ..',
];

const dailyCard = createDailyCard({ fallbackSprite: (game) => { const spr = spriteFor(game); return spr.fallback || spr.animated; } });

let marcador = null;
let games = [];
/** Cambia la lista de dailies y, con ella, el aviso de que algún combate sigue en español. */
function setGames(list) {
  games = list;
  langSwitch.showNote(someWithoutLocale(games, 'en') ? 'comun.battleNoteMenu' : null);
}
let catalogReady = false;
let catalogJob = null; // la lectura del catálogo en marcha, o la última
let catalogBusy = false; // hay una lectura sin terminar
let catalogFailed = false; // la última falló: el arranque enseña el aviso con «Reintentar»
let selected = 0;
let booting = true;
let bootTimer = null;
let contentUpdates = [];
let launcherUpdate = null;
let desktopInfo = null;
let catalogVersion = null; // versión del launcher según catalog.json (la que hay en la web)
let skipRequested = false;
let updateBusy = false;
/** Con una instalación en marcha no se cambia de idioma: recargar la lanzaría otra vez. */
function setUpdateBusy(busy) {
  updateBusy = busy;
  langSwitch.setDisabled(busy, 'comun.langLockedUpdate');
}

/** Changelog accordion: whatever was updated when this session opened starts expanded. */
const LAST_LAUNCHER_VERSION_KEY = 'hortelano:last-launcher-version';
const updatedThisSession = new Set(); // 'launcher' or a game id
const changelogToggled = new Map(); // block id -> open; the player's own choice wins
let launcherVersionNoted = false;

/** The launcher counts as "just updated" if its version differs from the one seen last time. */
function noteLauncherVersion(version) {
  if (launcherVersionNoted || !version) return;
  launcherVersionNoted = true;
  try {
    const previous = localStorage.getItem(LAST_LAUNCHER_VERSION_KEY);
    if (previous && previous !== version) updatedThisSession.add('launcher');
    localStorage.setItem(LAST_LAUNCHER_VERSION_KEY, version);
  } catch { /* Storage is optional. */ }
}

const SKIP_BOOT_KEY = 'hortelano:skip-boot';
const SELECTED_GAME_KEY = 'hortelano:selected-game';

function shouldSkipBoot() {
  try {
    if (sessionStorage.getItem(SKIP_BOOT_KEY) === '1') return true;
  } catch { /* */ }
  const params = new URLSearchParams(location.search);
  return params.get('from') === 'game' || params.get('skipBoot') === '1';
}

function clearSkipBoot() {
  try {
    sessionStorage.removeItem(SKIP_BOOT_KEY);
  } catch { /* */ }
  const url = new URL(location.href);
  if (['from', 'skipBoot', 'arroba'].some((name) => url.searchParams.has(name))) {
    url.searchParams.delete('from');
    url.searchParams.delete('skipBoot');
    url.searchParams.delete('arroba');
    history.replaceState({}, '', url.pathname + url.search + url.hash);
  }
}

function restoreSelectedIndex() {
  try {
    const id = sessionStorage.getItem(SELECTED_GAME_KEY);
    if (!id) return;
    const idx = games.findIndex((g) => g.id === id);
    if (idx >= 0) selected = idx;
  } catch { /* */ }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function setBootHint(text) {
  if (bootHint) bootHint.textContent = text;
}

async function runBoot() {
  bootLog.textContent = '';
  for (const line of LINES) {
    if (!booting || skipRequested) break;
    bootLog.textContent += `${line}\n`;
    await sleep(line ? 120 : 50);
  }
  if (!booting) return;
  bootLog.textContent += `Found ${games.length} daily cartridge(s)\n`;
  if (isDesktop()) {
    bootLog.textContent += `Desktop shell ...... OK (${desktopInfo?.platform || 'webview'})\n`;
  }
  if (skipRequested) {
    showMenu();
    return;
  }
  await sleep(150);
  bootLog.textContent += 'Press START\n';
  setBootHint(touchQuery.matches ? t('shell.tocaContinuar') : t('shell.pulsaContinuar'));
  await sleep(250);
  showMenu();
}

async function loadCatalogFromFetch() {
  const res = await fetch('../catalog/catalog.json');
  if (!res.ok) throw new Error(t('shell.catalogoHttp', { status: res.status }));
  const catalog = await res.json();
  if (!Array.isArray(catalog.games) || !catalog.games.length) {
    throw Object.assign(new Error(t('shell.catalogoVacio')), { emptyCatalog: true });
  }
  catalogVersion = catalog.launcher?.version ?? null;
  const enriched = [];
  for (const entry of catalog.games) {
    let manifest = null;
    let playable = false;
    let reason = '';
    try {
      const mRes = await fetch(`../${entry.packPath}/game.manifest.json`);
      if (!mRes.ok) throw new Error(t('shell.manifestAusente'));
      manifest = await mRes.json();
      if (manifest.status === 'awaiting-content-pack') {
        reason = t('shell.sinRom');
      } else {
        const romRes = await fetch(`../${entry.packPath}/${manifest.rom.path}`, { method: 'HEAD' });
        playable = romRes.ok;
        if (!playable) reason = t('shell.sinRom');
      }
    } catch (err) {
      reason = errorText(err) || t('shell.packInvalido');
    }
    enriched.push({ ...entry, manifest, playable, reason });
  }
  return { ...catalog, games: enriched };
}

/** Overlay app-data pack status from Rust when IPC works; never blocks the menu. */
async function enrichFromDesktop(catalog) {
  if (!isDesktop()) return catalog;
  try {
    desktopInfo = await getDesktopInfo();
    noteLauncherVersion(desktopInfo?.launcherVersion);
  } catch (err) {
    console.warn('get_desktop_info', err);
  }
  try {
    const packs = await listInstalledPacks();
    const byId = new Map(packs.map((p) => [p.id, p]));
    return {
      ...catalog,
      games: catalog.games.map((entry) => {
        const pack = byId.get(entry.id);
        if (!pack) return entry;
        return {
          ...entry,
          contentVersion: pack.contentVersion || entry.contentVersion,
          protocolId: pack.protocolId || entry.protocolId,
          manifest: pack.manifest || entry.manifest,
          playable: pack.playable,
          reason: pack.reason || entry.reason || '',
          source: pack.source,
        };
      }),
    };
  } catch (err) {
    console.warn('list_installed_packs', err);
    return catalog;
  }
}

// Aviso «Añadir a pantalla de inicio» (solo táctil): una vez por dispositivo, cerrable, nunca si ya está instalada.
const installNotice = document.getElementById('install-notice');
let installNoticeScheduled = false;
const noticeFlag = (key) => ({
  get() { try { return localStorage.getItem(key) === '1'; } catch { return false; } },
  set() { try { localStorage.setItem(key, '1'); } catch { /* sin almacenamiento */ } },
});
const installFlag = noticeFlag(INSTALL_NOTICE_KEY);
const inAppFlag = noticeFlag(INAPP_NOTICE_KEY);
let shownKind = null;

function hideInstallNotice() {
  if (!installNotice) return;
  installNotice.hidden = true;
}

function maybeShowInstallNotice() {
  if (!installNotice || installNoticeScheduled) return;
  installNoticeScheduled = true;
  setTimeout(() => {
    if (shell.dataset.screen !== 'menu') return;
    const kind = installNoticeToShow({
      touch: touchQuery.matches,
      installed: isInstalled({
        standaloneMedia: window.matchMedia('(display-mode: standalone)').matches,
        navigatorStandalone: navigator.standalone,
      }),
      dismissed: installFlag.get(),
      inApp: isInAppBrowser(navigator.userAgent),
      inAppDismissed: inAppFlag.get(),
      platform: installPlatform({
        ua: navigator.userAgent,
        platform: navigator.platform,
        maxTouchPoints: navigator.maxTouchPoints,
      }),
    });
    if (!kind) return;
    shownKind = kind;
    document.getElementById('install-notice-main').textContent = kind === 'inapp' ? INAPP_MAIN : INSTALL_MAIN;
    document.getElementById('install-notice-steps').textContent = kind === 'inapp' ? '' : INSTALL_STEPS[kind];
    installNotice.hidden = false;
  }, 1500);
}

document.getElementById('install-notice-close')?.addEventListener('click', () => {
  (shownKind === 'inapp' ? inAppFlag : installFlag).set(); // «una vez por dispositivo»: al cerrarlo no vuelve
  hideInstallNotice();
});
window.addEventListener('appinstalled', () => { installFlag.set(); hideInstallNotice(); });

function showMenu() {
  if (!catalogReady || !games.length) {
    setBootHint(t('shell.cargandoCartuchosEspera'));
    return;
  }
  booting = false;
  skipRequested = false;
  clearTimeout(bootTimer);
  bootSection.hidden = true;
  menuSection.hidden = false;
  if (menuHelp) menuHelp.hidden = false;
  if (helpFab) helpFab.hidden = false;
  shell.dataset.screen = 'menu';
  renderList();
  void dailyCard.refreshProgress(games);
  dailyCard.preload(games);
  marcador?.refresh();
  maybeShowInstallNotice();
  if (isDesktop()) {
    // En su columna, encima de la franja de Twitch: suelto en la esquina la tapaba, y también las pestañas.
    const column = document.querySelector('.menu-head');
    if (updateBar && column) {
      column.prepend(updateBar);
      column.classList.add('has-update-bar');
    }
    syncUpdatesOnOpen().catch((err) => {
      console.warn('syncUpdatesOnOpen', err);
      setUpdateStatus(t('shell.sinUpdates'));
      if (updateBar) updateBar.hidden = false;
      if (changelogBtn) changelogBtn.hidden = false;
      paintChangelogTriggers(false);
    });
  }
}

function requestSkip() {
  if (!catalogReady || !games.length) {
    if (!catalogFailed) setBootHint(t('shell.cargandoCartuchos'));
    return;
  }
  skipRequested = true;
  showMenu();
}

function spriteFor(game) {
  const menu = game.menu || {};
  const animated = menu.sprite || '';
  const fallback = menu.spriteStatic || '';
  return { animated, fallback, accent: menu.accent || '#5cff8a', mascot: menu.mascot || game.boss || '' };
}

/** Nombre del rival tal como se enseña (en inglés, el oficial). */
function bossName(game) {
  return tData(`shell.boss.${game.id}`, game.boss || spriteFor(game).mascot);
}

function isGithubPack(game) {
  // Only when the pack was actually installed from GitHub Releases.
  return game?.source === 'github';
}

function repoUrlFor(game) {
  const repo = game?.content?.repo;
  if (!repo || typeof repo !== 'string') return '';
  return `https://github.com/${repo}`;
}

const GITHUB_ICON_SVG =
  '<svg class="gh-icon" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82A7.7 7.7 0 0 1 8 4.07c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';

function localToday() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

let igOnboardResolver = null;
/** Paso al que lleva «Seguir aquí» desde el aviso del navegador de otra app. */
let igAfterInapp = 'ask';

function hideIgPanels() {
  if (igCard) igCard.hidden = true;
  if (igCta) igCta.hidden = true;
}

/** Cache-buster for the session avatar; bumped after the photo changes. */
let avatarBust = '';

function showIgSession(handle) {
  hideIgPanels();
  if (igCardHandle) igCardHandle.textContent = formatInstagram(handle);
  if (igCardAvatar) {
    igCardAvatar.replaceChildren(createAvatar(handle, { photo: true, size: 'md', bust: avatarBust }));
  }
  if (igCard) igCard.hidden = false;
}

function showIgCta() {
  hideIgPanels();
  if (igCta) igCta.hidden = false;
}

function syncIgUi(statusText = '') {
  const saved = loadInstagram();
  if (saved) showIgSession(saved);
  else showIgCta();
  if (igStatus) igStatus.textContent = statusText || '';
}

function setIgOnboardStep(step) {
  igOnboardModal?.querySelectorAll('[data-ig-step]').forEach((el) => {
    el.hidden = el.getAttribute('data-ig-step') !== step;
  });
  if (igOnboardStatus) igOnboardStatus.textContent = '';
  if (igInappStatus) igInappStatus.textContent = '';
  if (igOnboardHint) igOnboardHint.hidden = step !== 'ask' && step !== 'input';
  if (step === 'input') {
    queueMicrotask(() => igOnboardInput?.focus());
  }
}

function closeIgOnboard(result) {
  const resolve = igOnboardResolver;
  igOnboardResolver = null;
  if (igOnboardModal?.open) igOnboardModal.close();
  if (resolve) resolve(result);
}

/** `step`: 'ask' (la pregunta) o 'input' (derecho a escribir el @). */
function openIgOnboard({ step = 'ask' } = {}) {
  if (!igOnboardModal) return Promise.resolve({ joined: false, skipped: true });
  if (igOnboardResolver) return Promise.resolve({ joined: Boolean(loadInstagram()), skipped: false });
  igAfterInapp = step;
  if (igOnboardInput) igOnboardInput.value = '';
  onboardPreview?.reset();
  if (igOnboardSave) {
    igOnboardSave.disabled = false;
    igOnboardSave.textContent = t('shell.igGuardar');
  }
  // En el navegador de otra app, primero se avisa: el @ quedaría unido a ese navegador.
  setIgOnboardStep(isInAppBrowser(navigator.userAgent) ? 'inapp' : step);
  return new Promise((resolve) => {
    igOnboardResolver = resolve;
    if (!igOnboardModal.open) igOnboardModal.showModal();
  });
}

/**
 * Registers / renames the @ on the server FIRST and only then keeps it locally, so a handle the
 * server rejected (taken, burned, rename limit) never ends up as "my session".
 * If the server rejects but names the @ it has for this device, local state is re-synced to it.
 */
async function persistInstagram(raw, { statusEl, saveBtn, photo = '' } = {}) {
  const handle = normalizeInstagram(raw || '');
  if (!handle) {
    if (statusEl) statusEl.textContent = identityErrorMessage('invalid_instagram');
    return { ok: false, error: 'invalid' };
  }
  const previous = loadInstagram();
  if (statusEl) statusEl.textContent = t('shell.guardando');
  if (saveBtn) saveBtn.disabled = true;
  try {
    const identity = await setIdentity({ instagram: handle });
    if (!identity.ok) {
      if (identity.disabled) {
        saveInstagram(handle);
        setInstagramDeclined(false);
        showIgSession(handle);
        if (statusEl) statusEl.textContent = t('shell.guardadoLocal', { handle: formatInstagram(handle) });
        return { ok: true, handle, localOnly: true };
      }
      const offline = identity.error === 'network' || identity.error === 'timeout';
      if (offline && !previous) {
        // First-time join while offline: keep it locally, the server claims it on the first win.
        saveInstagram(handle);
        setInstagramDeclined(false);
        showIgSession(handle);
        if (statusEl) statusEl.textContent = t('shell.sinConexion');
        return { ok: true, handle, localOnly: true };
      }
      // Traspasado: el @ que nombra el servidor ya no es de aquí.
      const moved = identity.error === 'identity_transferred';
      if (moved) { takeInstagramMoved(); showIgCta(); }
      const current = moved ? '' : identity.instagram ? saveInstagram(identity.instagram) : previous;
      if (statusEl) {
        setStatusText(
          statusEl,
          identity.error === 'rename_limit'
            ? t('shell.quedan', { message: identityErrorMessage('rename_limit'), n: identity.renames_left ?? 0 })
            : identityErrorMessage(identity.error),
          identity.error,
          { onWhy: openIdentityHelp },
        );
      }
      if (current) {
        setInstagramDeclined(false);
        showIgSession(current);
      }
      return { ok: false, error: identity.error || 'server', handle: current };
    }
    saveInstagram(handle);
    setInstagramDeclined(false);
    const left = identity.renames_left ?? 0;
    let photoNote = '';
    if (photo) {
      // The photo needs the @ registered first; a failed upload never blocks joining.
      const up = await uploadAvatar(photo);
      if (up.ok) avatarBust = String(Date.now());
      else photoNote = t('shell.fotoNoSubida');
    }
    if (statusEl) {
      statusEl.textContent = (identity.changed
          ? t('shell.sesionCambios', { handle: formatInstagram(handle), n: left })
          : t('shell.sesion', { handle: formatInstagram(handle) })) + photoNote;
    }
    showIgSession(handle);
    refreshShellRanking();
    return { ok: true, handle, changed: Boolean(identity.changed), renamesLeft: left };
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

/** Changes only the photo of the current @ (no rename, no limit involved). */
async function changePhoto() {
  const handle = loadInstagram();
  if (!handle) return;
  try {
    const photo = await pickPhoto();
    if (!photo) return;
    if (igStatus) igStatus.textContent = t('shell.subiendoFoto');
    const up = await uploadAvatar(photo);
    if (!up.ok) {
      if (igStatus) igStatus.textContent = identityErrorMessage(up.error);
      return;
    }
    avatarBust = String(Date.now());
    showIgSession(handle);
    if (igStatus) igStatus.textContent = t('shell.fotoActualizada');
  } catch {
    if (igStatus) igStatus.textContent = identityErrorMessage('invalid_image');
  }
}

function openIgEdit() {
  if (!igEditModal) return;
  if (igEditCurrent) igEditCurrent.textContent = formatInstagram(loadInstagram());
  if (igEditInput) igEditInput.value = '';
  editPreview?.reset();
  if (igEditStatus) igEditStatus.textContent = '';
  if (igEditConfirm) igEditConfirm.disabled = false;
  if (!igEditModal.open) igEditModal.showModal();
  queueMicrotask(() => igEditInput?.focus());
}

async function confirmIgEdit() {
  const next = normalizeInstagram(igEditInput?.value || '');
  if (next && next === loadInstagram()) {
    if (igEditStatus) igEditStatus.textContent = t('shell.yaEsTuArroba');
    return;
  }
  const result = await persistInstagram(igEditInput?.value || '', {
    statusEl: igEditStatus,
    saveBtn: igEditConfirm,
    photo: editPreview?.getPhoto() || '',
  });
  if (!result.ok) return;
  if (igEditModal?.open) igEditModal.close();
  if (igStatus) {
    igStatus.textContent = t('shell.ahoraEresCambios', { handle: formatInstagram(result.handle), n: result.renamesLeft ?? 0 });
  }
}

/** Copia la dirección de la web, para pegarla en Chrome o Safari. */
async function copyPageLink() {
  const url = new URL('..', location.href).href;
  const copied = await copyText(url, {
    clipboard: navigator.clipboard,
    legacyCopy: () => {
      const field = document.createElement('textarea');
      field.value = url;
      field.readOnly = true;
      igOnboardModal.append(field); // dentro de la ventana: fuera no puede recibir el foco
      field.select();
      field.setSelectionRange(0, url.length);
      const done = document.execCommand('copy');
      field.remove();
      igInappCopy.focus();
      return done;
    },
  });
  igInappStatus.textContent = copied ? t('shell.inappCopiado') : t('shell.inappManual', { url });
}

function finishIgDeclined() {
  setInstagramDeclined(true);
  showIgCta();
  if (igStatus) igStatus.textContent = t('shell.unirteCuando');
  closeIgOnboard({ joined: false, skipped: true });
}

/** `?arroba=1` (la vuelta desde la pantalla de juego): derecho a escribir el @, si no hay ninguno. */
function askForHandle() {
  if (loadInstagram()) return;
  void openIgOnboard({ step: 'input' }).then((result) => {
    if (result?.joined) syncIgUi(t('shell.sesion', { handle: formatInstagram(loadInstagram()) }));
    else syncIgUi(igStatus?.textContent || '');
  });
}

function initPlayerIg() {
  if (!igCard && !igCta) return;
  syncIgUi('');

  igEdit?.addEventListener('click', () => openIgEdit());
  igOnboardInput?.addEventListener('input', () => onboardPreview?.setHandle(igOnboardInput.value));
  igEditInput?.addEventListener('input', () => editPreview?.setHandle(igEditInput.value));
  igPhoto?.addEventListener('click', () => void changePhoto());
  igEditConfirm?.addEventListener('click', () => void confirmIgEdit());
  igEditCancel?.addEventListener('click', () => igEditModal?.close());
  igEditInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void confirmIgEdit();
    }
  });
  igCtaOpen?.addEventListener('click', () => {
    void openIgOnboard().then((result) => {
      if (result?.joined) syncIgUi(t('shell.sesion', { handle: formatInstagram(loadInstagram()) }));
      else syncIgUi(igStatus?.textContent || '');
    });
  });

  igInappCopy?.addEventListener('click', () => void copyPageLink());
  igInappStay?.addEventListener('click', () => setIgOnboardStep(igAfterInapp));
  igOnboardYes?.addEventListener('click', () => setIgOnboardStep('input'));
  igOnboardNo?.addEventListener('click', () => setIgOnboardStep('second'));
  igOnboardRetry?.addEventListener('click', () => setIgOnboardStep('input'));
  igOnboardBack?.addEventListener('click', () => setIgOnboardStep('ask'));
  igOnboardSkip?.addEventListener('click', () => finishIgDeclined());
  igOnboardSave?.addEventListener('click', () => {
    void (async () => {
      const result = await persistInstagram(igOnboardInput?.value || '', {
        statusEl: igOnboardStatus,
        saveBtn: igOnboardSave,
        photo: onboardPreview?.getPhoto() || '',
      });
      if (!result.ok) return;
      if (igOnboardSave) igOnboardSave.textContent = t('shell.guardado');
      closeIgOnboard({ joined: true, skipped: false, handle: result.handle });
    })();
  });
  igOnboardInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      igOnboardSave?.click();
    }
  });
  igOnboardModal?.addEventListener('cancel', (event) => {
    event.preventDefault();
    const visible = igOnboardModal.querySelector('[data-ig-step]:not([hidden])');
    const step = visible?.getAttribute('data-ig-step');
    if (step === 'inapp') setIgOnboardStep('ask');
    else if (step === 'ask') setIgOnboardStep('second');
    else if (step === 'input') setIgOnboardStep('ask');
    else finishIgDeclined();
  });
}

let rankingRequest = 0;
/** 'today' = who won today in the selected ROM; 'all' = most wins ever (all ROMs). */
let rankingTab = 'today';
/** «Primeros» (la que sale siempre al abrir) o «Más rápidos». */
const rankingSort = createSortSwitch({ controls: 'ranking-board', onChange: () => void refreshShellRanking() });
rankingBoard?.before(rankingSort.element);

function syncRankingTabs() {
  rankingTabs.forEach((tab) => {
    const active = tab.dataset.rankTab === rankingTab;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  rankingSort.set(rankingSort.value, rankingTab);
  if (rankingTitle) {
    rankingTitle.textContent = rankingTab !== 'all' ? t('shell.hanGanado')
      : t(rankingSort.value === 'turns' ? 'ranking.bestMarks' : 'shell.masVictorias');
  }
}

async function renderShellRanking(requestId) {
  const game = games[selected];
  if (!rankingPanel || !rankingBoard) return;
  // Switching ROM: drop the previous ROM's board right away; the loader re-shows it if enabled.
  if (rankingPanel.dataset.gameId !== game?.id) rankingPanel.hidden = true;
  if (!game) return;
  rankingPanel.dataset.gameId = game.id;
  setGameNames(Object.fromEntries(games.map((g) => [g.id, g.name])));
  syncRankingTabs();
  const isCurrent = () => requestId === rankingRequest;
  if (rankingTab === 'all') {
    await loadAllTimeRankingInto(rankingBoard, rankingStatus, game.id, {
      modalTitle: t('shell.tituloHistorico', { name: game.name }),
      sort: rankingSort.value,
      isCurrent,
    });
  } else {
    await loadRankingInto(rankingBoard, rankingStatus, game.id, localToday(), {
      modalTitle: t('shell.tituloHoy', { name: game.name }),
      sort: rankingSort.value,
      isCurrent,
    });
  }
}

let rankingChain = Promise.resolve();

/**
 * Reloads run one after another; a refresh superseded before it starts is skipped, and one
 * superseded while loading (`isCurrent`) doesn't paint over the newer board.
 */
function refreshShellRanking() {
  const id = ++rankingRequest;
  rankingChain = rankingChain
    .then(() => (id === rankingRequest ? renderShellRanking(id) : undefined))
    .catch(() => {});
  return rankingChain;
}

rankingTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    const next = tab.dataset.rankTab === 'all' ? 'all' : 'today';
    if (next === rankingTab) return;
    rankingTab = next;
    void refreshShellRanking();
  });
  // Con el foco en las pestañas, las flechas cambian de pestaña y no de entrenador.
  tab.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    event.stopPropagation();
    const other = [...rankingTabs].find((x) => x !== tab);
    other.focus();
    other.click();
  });
});

// «Primeros» es la que sale siempre al abrir, también si el navegador recupera la página con «atrás».
window.addEventListener('pageshow', (event) => {
  if (!event.persisted || rankingSort.value === 'time') return;
  rankingSort.set('time');
  void refreshShellRanking();
});

// Al volver al menú puede haber otro intento gastado, o ser ya otro día.
for (const type of ['focus', 'pageshow']) {
  window.addEventListener(type, () => { if (games.length) void dailyCard.refreshProgress(games); });
}

window.addEventListener('focus', () => {
  // Non-Gold boards can appear while the app is open (the Worker starts announcing the ROM).
  if (games[selected]?.id !== 'dailygold') void refreshShellRanking();
});

function renderDisplay() {
  const game = games[selected];
  if (!game) return;
  const upd = contentUpdates.find((u) => u.gameId === game.id && u.updateAvailable);
  const fromGh = isGithubPack(game);
  const repoUrl = repoUrlFor(game);
  dailyCard.paint(game, noticesFor(game, { reason: playerText(game.reason), update: upd ? upd.remoteVersion || '?' : '' }));
  // Lo técnico, pequeño, en el pie.
  displayMeta.textContent = fromGh
    ? `GitHub · content ${game.contentVersion}`
    : `protocol ${game.protocolId} · content ${game.contentVersion}`;
  displayMeta.classList.toggle('from-github', fromGh);

  if (displayRepo) {
    const repoPath = game?.content?.repo ? `/${game.content.repo}` : '';
    if (repoUrl && repoPath) {
      displayRepo.hidden = false;
      displayRepo.href = repoUrl;
      displayRepo.innerHTML = `${GITHUB_ICON_SVG}<span>${repoPath}</span>`;
      displayRepo.setAttribute('aria-label', t('shell.repoDe', { name: game.name, url: repoUrl }));
    } else {
      displayRepo.hidden = true;
      displayRepo.removeAttribute('href');
      displayRepo.innerHTML = '';
    }
  }

  refreshShellRanking();
}

function renderList() {
  if (!gameList) return;
  gameList.innerHTML = '';
  games.forEach((game, index) => {
    const li = document.createElement('li');
    const isSel = index === selected;
    li.className = `trainer-slot${game.playable ? '' : ' is-disabled'}${isSel ? ' is-selected' : ''}`;
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(isSel));
    li.setAttribute('aria-label', game.name);
    li.tabIndex = -1;
    const spr = spriteFor(game);
    const src = spr.animated || spr.fallback;
    const srcStatic = spr.fallback || spr.animated;
    const ghBadge = isGithubPack(game)
      ? `<span class="pack-gh" title="${t('shell.packGithubTitulo')}" aria-label="${t('shell.packGithub')}">${GITHUB_ICON_SVG}</span>`
      : '';
    li.innerHTML = `
      <span class="cursor" aria-hidden="true">${isSel ? '<img class="cursor-ball" src="assets/sprites/poke-ball.png?v=3" width="28" height="28" alt="">' : ''}</span>
      <div class="sprite-wrap">
        <img class="sprite" src="${src}" data-static="${srcStatic}" alt="">
        ${ghBadge}
      </div>
      <span class="slot-label">${bossName(game) || game.name}</span>
    `;
    const img = li.querySelector('.sprite');
    if (img) {
      img.addEventListener('error', () => {
        if (img.dataset.static && img.src !== img.dataset.static) img.src = img.dataset.static;
      });
    }
    li.addEventListener('click', () => {
      if (selected === index) {
        launchSelected();
        return;
      }
      selected = index;
      renderList();
    });
    gameList.appendChild(li);
  });
  renderDisplay();
}

// Botón «Jugar» (solo se ve en táctil): entrar a un daily sin depender de volver a tocar el entrenador.
playBtn?.addEventListener('click', () => launchSelected());

// El @ se pide en la pantalla de juego, al pulsar «Jugar»: aquí se entra sin preguntar.
function launchSelected() {
  const game = games[selected];
  if (!game) return;
  if (!game.playable) {
    const upd = contentUpdates.find((u) => u.gameId === game.id && u.downloadUrl);
    if (upd) {
      menuStatus.textContent = touchQuery.matches
        ? t('shell.sinRomJuego', { name: game.name })
        : t('shell.sinRomPulsaU', { name: game.name });
      return;
    }
    menuStatus.textContent = t('shell.verProtocolo', { name: game.name, reason: playerText(game.reason) });
    return;
  }
  if (igOnboardModal?.open) return;
  menuStatus.textContent = '';
  try {
    sessionStorage.setItem(SELECTED_GAME_KEY, game.id);
    sessionStorage.setItem(SKIP_BOOT_KEY, '1');
  } catch { /* */ }
  location.href = `../runner/?game=${encodeURIComponent(game.id)}`;
}

function setUpdateStatus(text) {
  if (updateStatus) updateStatus.textContent = text;
  else if (updateBar) updateBar.hidden = false;
}

function pendingContentUpdates(list = contentUpdates) {
  return list.filter((c) => c.updateAvailable && c.downloadUrl);
}

function hasPendingUpdates(pendingContent = pendingContentUpdates()) {
  return Boolean(launcherUpdate?.updateAvailable) || pendingContent.length > 0;
}

function paintChangelogTriggers(hasUpdate = hasPendingUpdates()) {
  const flag = hasUpdate ? '1' : '0';
  const label = hasUpdate ? t('shell.hayNovedades') : t('shell.novedades');
  if (changelogBtn) {
    changelogBtn.hidden = false;
    changelogBtn.dataset.hasUpdate = flag;
    changelogBtn.textContent = label;
  }
}

const CREDIT_LINE = /^\s*cr[eé]ditos?\s*:\s*(\S.*)$/i;

/** "Créditos: …" lines of release notes. They show once, small, at the bottom of the modal. */
function creditLines(raw) {
  if (!raw) return [];
  return String(raw)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.match(CREDIT_LINE)?.[1].trim())
    .filter(Boolean);
}

function notesForDisplay(raw) {
  if (!raw || !String(raw).trim()) return '';
  let text = String(raw)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => !CREDIT_LINE.test(line))
    .join('\n')
    .trim();
  // Desde la 3.4.0 las notas del launcher traen también la parte en inglés.
  const match = (lang() === 'es' ? null : text.match(/##\s*What['’]s new\s*\n([\s\S]*?)(?=\n##\s|$)/i))
    ?? text.match(/##\s*Novedades\s*\n([\s\S]*?)(?=\n##\s|$)/i);
  if (match) {
    text = match[1].trim();
  } else {
    // Bodies antiguos sin ## Novedades: quitar bloques técnicos.
    text = text
      .replace(/\n##\s*(Instalaci[oó]n|Descarga|Pack t[eé]cnico|Technical)\b[\s\S]*$/i, '')
      .trim();
  }

  text = text
    .replace(/^#+\s*/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^[-*]\s+/gm, '• ')
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      if (!t) return true;
      if (/^\(Rellena esto/i.test(t) || /^•\s*\(Rellena esto/i.test(t)) return false;
      if (/sin firma|UNSIGNED_INSTALL|SHA256|content-v\*|checksum/i.test(t)) return false;
      if (/Content packs de cada juego|publican en sus repos/i.test(t)) return false;
      return true;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+$/gm, '')
    .trim();

  return text;
}

function formatReleaseDate(iso) {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return formatDate(date, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** One accordion block: title, version and release date in the header, notes inside. */
function appendChangelogSection(container, { id, title, version, publishedAt, notes, updateAvailable }) {
  const section = document.createElement('details');
  section.className = 'changelog-section';
  section.dataset.update = updateAvailable ? '1' : '0';
  const defaultOpen = updatedThisSession.has(id) || Boolean(updateAvailable);
  section.open = changelogToggled.has(id) ? changelogToggled.get(id) : defaultOpen;

  const head = document.createElement('summary');
  head.className = 'changelog-section-head';
  head.addEventListener('click', () => {
    // The browser flips `open` after this handler; remember what the player chose.
    setTimeout(() => changelogToggled.set(id, section.open), 0);
  });

  const h = document.createElement('h3');
  h.className = 'changelog-section-title';
  h.textContent = title;
  head.appendChild(h);

  const meta = document.createElement('p');
  meta.className = 'changelog-section-meta';
  if (version) {
    const v = document.createElement('span');
    v.className = 'changelog-version';
    v.textContent = version;
    meta.appendChild(v);
  }
  const when = formatReleaseDate(publishedAt);
  if (when) {
    const d = document.createElement('time');
    d.className = 'changelog-date';
    d.dateTime = publishedAt;
    d.textContent = when;
    meta.appendChild(d);
  }
  if (meta.childElementCount) head.appendChild(meta);
  section.appendChild(head);

  const body = notesForDisplay(notes);
  const text = document.createElement('p');
  if (body) {
    text.className = 'changelog-notes';
    text.textContent = body;
  } else {
    text.className = 'changelog-missing';
    text.textContent = t('shell.sinNotas');
  }
  section.appendChild(text);

  container.appendChild(section);
}

function paintChangelogModal() {
  if (!changelogModalBody) return;
  changelogModalBody.replaceChildren();

  if (!launcherUpdate && !contentUpdates.length) {
    const p = document.createElement('p');
    p.className = 'changelog-empty';
    p.textContent = t('shell.sinNotasCargadas');
    changelogModalBody.appendChild(p);
    return;
  }

  // Las notas las escribe quien publica y no siempre están en inglés: se avisa.
  if (lang() !== 'es') {
    const p = document.createElement('p');
    p.className = 'changelog-credits';
    p.textContent = t('shell.notasIdioma');
    changelogModalBody.appendChild(p);
  }

  if (launcherUpdate) {
    const cur = launcherUpdate.currentVersion || '?';
    const latest = launcherUpdate.latestVersion || cur;
    const version = launcherUpdate.updateAvailable
      ? `v${cur} → v${latest}`
      : `v${latest}`;
    appendChangelogSection(changelogModalBody, {
      id: 'launcher',
      title: 'Launcher',
      version,
      publishedAt: launcherUpdate.publishedAt,
      notes: launcherUpdate.notes,
      updateAvailable: Boolean(launcherUpdate.updateAvailable),
    });
  }

  for (const c of contentUpdates) {
    const local = c.localVersion || '?';
    const remote = c.remoteVersion || local;
    const version = c.updateAvailable ? `v${local} → v${remote}` : `v${remote}`;
    appendChangelogSection(changelogModalBody, {
      id: c.gameId,
      title: c.name || c.gameId || 'Pack',
      version,
      publishedAt: c.publishedAt,
      notes: c.notes,
      updateAvailable: Boolean(c.updateAvailable),
    });
  }

  // Credits repeat in every game's notes: show each distinct line once, small, at the end.
  const credits = [...new Set([launcherUpdate?.notes, ...contentUpdates.map((c) => c.notes)].flatMap(creditLines))];
  if (credits.length) {
    const p = document.createElement('p');
    p.className = 'changelog-credits';
    p.textContent = t('shell.creditos', { list: credits.join(' · ') });
    changelogModalBody.appendChild(p);
  }
}

function paintUpdateBar({ pendingContent = pendingContentUpdates(), autoNote = '' } = {}) {
  if (!updateBar) return;
  updateBar.hidden = false;

  const launcherReady = Boolean(launcherUpdate?.updateAvailable);
  updateBar.dataset.launcherUpdate = launcherReady ? '1' : '0';

  const bits = [];
  if (launcherReady) {
    bits.push(`launcher ${launcherUpdate.currentVersion} → ${launcherUpdate.latestVersion}`);
  }
  for (const c of pendingContent) {
    bits.push(`${c.gameId} ${c.localVersion} → ${c.remoteVersion}`);
  }

  if (autoNote) {
    setUpdateStatus(autoNote);
  } else if (!bits.length) {
    setUpdateStatus(t('shell.packsAlDia', { v: desktopInfo?.launcherVersion || launcherUpdate?.currentVersion || '?' }));
  } else {
    setUpdateStatus(bits.join(' · '));
  }

  if (updateBtn) {
    const showPacks = pendingContent.length > 0;
    updateBtn.hidden = !showPacks;
    updateBtn.textContent = showPacks ? t('shell.descargarPacksU') : t('shell.descargarPacks');
  }
  if (updateLauncherBtn) {
    updateLauncherBtn.hidden = !launcherReady;
    if (launcherReady) {
      updateLauncherBtn.textContent = t('shell.actualizarReiniciar', { v: launcherUpdate.latestVersion });
    }
  }

  paintChangelogTriggers(hasPendingUpdates(pendingContent));
  paintChangelogModal();
}

async function refreshUpdates() {
  if (!updateBar) return;
  updateBar.hidden = false;
  setUpdateStatus(t('shell.buscandoUpdates'));
  if (updateBtn) updateBtn.hidden = true;
  if (updateLauncherBtn) updateLauncherBtn.hidden = true;
  if (changelogBtn) {
    changelogBtn.hidden = false;
    changelogBtn.textContent = t('shell.novedades');
  }

  // Independent checks: a failing/slow pack check must never block the launcher self-update
  // (and vice versa). Each failure just leaves its previous value untouched.
  const [launcherRes, contentsRes] = await Promise.allSettled([
    checkLauncherUpdate(),
    checkContentUpdates(),
  ]);
  if (launcherRes.status === 'fulfilled') launcherUpdate = launcherRes.value;
  else console.warn('checkLauncherUpdate', launcherRes.reason);
  if (contentsRes.status === 'fulfilled') contentUpdates = contentsRes.value;
  else console.warn('checkContentUpdates', contentsRes.reason);
  const launcher = launcherUpdate;
  const contents = contentUpdates;
  renderList();
  paintUpdateBar();
  return {
    launcher,
    contents,
    pendingContent: pendingContentUpdates(contents),
  };
}

/** Instala los packs pendientes y devuelve el aviso de los que no se han podido ('' si todos). */
async function installPendingPacks(pending) {
  if (!pending.length) return '';
  setUpdateBusy(true);
  if (updateBtn) updateBtn.disabled = true;
  if (updateLauncherBtn) updateLauncherBtn.disabled = true;
  try {
    const { installed, failed } = await installEach(pending, async (item) => {
      setUpdateStatus(t('shell.descargandoPack', { name: `${item.gameId} ${item.remoteVersion || ''}`.trimEnd() }));
      await installContentPack(item.gameId, item.downloadUrl, item.sha256 || null);
    });
    for (const id of installed) updatedThisSession.add(id);
    const base = await loadCatalogFromFetch();
    const catalog = await enrichFromDesktop(base);
    setGames(catalog.games);
    catalogReady = true;
    renderList();
    return failureNotice(failed, (id) => games.find((g) => g.id === id)?.name, (err) => playerText(errorText(err)));
  } finally {
    setUpdateBusy(false);
    if (updateBtn) updateBtn.disabled = false;
    if (updateLauncherBtn) updateLauncherBtn.disabled = false;
  }
}

/** On menu open: check Releases, auto-install content packs, keep launcher as UI notice. */
async function syncUpdatesOnOpen() {
  // The installer runs after the launcher has exited, so a failed run is only noticed now.
  let lastFailure = null;
  try {
    lastFailure = await takeUpdateFailure();
  } catch (err) {
    console.warn('takeUpdateFailure', err);
  }
  const { pendingContent } = await refreshUpdates();

  let packNotice = '';
  if (pendingContent.length) {
    menuStatus.textContent = t('shell.actualizandoPacks');
    try {
      packNotice = await installPendingPacks(pendingContent);
      await refreshUpdates();
      menuStatus.textContent = packNotice;
      if (packNotice) {
        paintUpdateBar({ autoNote: packNotice });
      } else {
        paintUpdateBar({
          autoNote: launcherUpdate?.updateAvailable
            ? t('shell.packsActualizadosLauncher', { from: launcherUpdate.currentVersion, to: launcherUpdate.latestVersion })
            : t('shell.packsActualizadosDesktop', { v: desktopInfo?.launcherVersion || '?' }),
        });
      }
    } catch (err) {
      menuStatus.textContent = playerText(errorText(err));
      setUpdateStatus(touchQuery.matches ? t('shell.falloPacksTactil') : t('shell.falloPacksTeclado'));
      if (updateBtn) {
        updateBtn.hidden = false;
        updateBtn.textContent = t('shell.reintentarPacks');
      }
    }
  }

  // Packs first (they're quick); then the launcher itself, which restarts the app.
  // If the GitHub API check failed (launcherUpdate unknown) still try: the updater reads
  // latest.json directly and returns null when already up to date.
  if (launcherUpdate && !launcherUpdate.updateAvailable) return;
  if (lastFailure) {
    // It already failed once: don't loop installer → failure on every start, let the player choose.
    showUpdateFailure(
      t('shell.sinCompletar', { to: lastFailure.to }),
    );
    return;
  }
  await installLauncher();
  // Si el launcher no se ha actualizado ni ha fallado, el aviso de los packs sigue a la vista.
  if (packNotice && updateManualBtn?.hidden !== false) menuStatus.textContent = packNotice;
}

/** Plain-language explanation for the errors the self-update can produce. */
function friendlyUpdateError(err) {
  const raw = errorText(err);
  const text = raw.toLowerCase();
  let why;
  if (/signature|firma/.test(text)) {
    why = t('shell.errorFirma');
  } else if (/no space|disk full|os error 112|os error 28|espacio/.test(text)) {
    why = t('shell.errorEspacio');
  } else if (/access is denied|permission denied|os error 5\b|os error 13|read-only|solo lectura|no se puede escribir/.test(text)) {
    why = t('shell.errorPermisos');
  } else if (/updater install|shellexecute|installer|instalador|blocked|bloquead/.test(text)) {
    why = t('shell.errorInstalador');
  } else if (/updater check|error sending request|dns|connect|timed out|timeout|network|offline|http 5\d\d|http 404|portable\.json/.test(text)) {
    why = t('shell.errorRed');
  } else if (/updater download|decode|stream|interrupted|reset/.test(text)) {
    why = t('shell.errorCortada');
  } else {
    why = t('shell.errorGenerico');
  }
  return { why, raw };
}

/** Shows an update failure and offers retry + manual download (never leaves the player stuck). */
function showUpdateFailure(message) {
  menuStatus.textContent = message;
  setUpdateStatus(t('shell.updateSinCompletar'));
  if (updateBar) updateBar.hidden = false;
  if (updateLauncherBtn) {
    updateLauncherBtn.hidden = false;
    updateLauncherBtn.textContent = t('shell.reintentarLauncher');
  }
  if (updateManualBtn) updateManualBtn.hidden = false;
}

/** Paints the self-update bar from the `launcher-update-progress` events sent by Rust. */
function paintLauncherProgress({ phase, version, downloaded = 0, total = null }) {
  if (!updateProgress) return;
  updateProgress.hidden = false;
  const label = version ? `launcher ${version}` : 'launcher';

  if (phase === 'installing') {
    updateProgress.dataset.indeterminate = '0';
    updateProgress.setAttribute('aria-valuenow', '100');
    if (updateProgressFill) updateProgressFill.style.width = '100%';
    setUpdateStatus(t('shell.instalando', { label }));
    return;
  }

  const known = Number(total) > 0;
  const pct = known ? Math.min(100, Math.round((downloaded * 100) / total)) : null;
  updateProgress.dataset.indeterminate = known ? '0' : '1';
  if (known) {
    updateProgress.setAttribute('aria-valuenow', String(pct));
    if (updateProgressFill) updateProgressFill.style.width = `${pct}%`;
    setUpdateStatus(t('shell.descargandoPct', { label, pct }));
  } else {
    updateProgress.removeAttribute('aria-valuenow');
    setUpdateStatus(t('shell.descargandoMb', { label, mb: (downloaded / 1048576).toFixed(1) }));
  }
}

function hideLauncherProgress() {
  if (!updateProgress) return;
  updateProgress.hidden = true;
  updateProgress.dataset.indeterminate = '0';
  if (updateProgressFill) updateProgressFill.style.width = '0';
}

/** Self-update: download + install + restart. Falls back to the release page if it fails. */
async function installLauncher() {
  if (!isDesktop() || updateBusy) return;
  setUpdateBusy(true);
  if (updateLauncherBtn) updateLauncherBtn.disabled = true;
  setUpdateStatus(t('shell.actualizandoLauncher', { v: launcherUpdate?.latestVersion || t('shell.ultimaVersion') }));
  menuStatus.textContent = t('shell.descargandoLauncher');
  let stopProgress = () => {};
  try {
    stopProgress = await onLauncherUpdateProgress(paintLauncherProgress);
  } catch (err) {
    console.warn('onLauncherUpdateProgress', err); // the update still works, just without a bar
  }
  try {
    const installed = await installLauncherUpdate();
    // On success the app restarts before this line; null means nothing to install.
    if (installed == null) menuStatus.textContent = t('shell.launcherAlDia');
  } catch (err) {
    const { why, raw } = friendlyUpdateError(err);
    console.warn('installLauncherUpdate', raw);
    showUpdateFailure(t('shell.reintentarODescargar', { why }));
  } finally {
    stopProgress();
    hideLauncherProgress();
    setUpdateBusy(false);
    if (updateLauncherBtn) updateLauncherBtn.disabled = false;
  }
}

async function applyUpdates() {
  if (!isDesktop() || updateBusy) return;
  menuStatus.textContent = '';
  let pending = pendingContentUpdates();
  if (!pending.length) {
    try {
      const refreshed = await refreshUpdates();
      pending = refreshed.pendingContent;
    } catch (err) {
      menuStatus.textContent = playerText(errorText(err));
      return;
    }
  }
  if (!pending.length) {
    menuStatus.textContent = launcherUpdate?.updateAvailable
      ? t('shell.packsAlDiaHayLauncher')
      : t('shell.sinPacksNuevos');
    return;
  }

  try {
    const packNotice = await installPendingPacks(pending);
    await refreshUpdates();
    menuStatus.textContent = packNotice || t('shell.packsActualizados');
  } catch (err) {
    menuStatus.textContent = playerText(errorText(err));
    setUpdateStatus(t('shell.falloPacks'));
  }
}

async function openLauncherRelease() {
  // Falls back to the releases page when the update check itself failed (e.g. offline).
  const url = launcherUpdate?.htmlUrl || 'https://github.com/elhortelanoo/hortelanos-daily/releases/latest';
  try {
    await openExternalUrl(url);
  } catch {
    window.open(url, '_blank', 'noopener');
  }
  menuStatus.textContent = t('shell.paginaDescargas');
}

function isTypingTarget(el) {
  if (!el || !(el instanceof Element)) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  return Boolean(el.closest?.('input, textarea, select, [contenteditable="true"]'));
}

function onKey(event) {
  if (booting && (event.key === 'Enter' || event.key === ' ')) {
    if (catalogFailed) return; // «Reintentar» se pulsa como cualquier botón
    event.preventDefault();
    requestSkip();
    return;
  }
  if (shell.dataset.screen !== 'menu') return;
  if (!games.length) return;
  // El diálogo de importar/deshacer gestiona sus teclas (Esc lo cierra el propio <dialog>).
  if (progressModalOpen() || hallOfFameOpen() || feedbackOpen() || identityHelpOpen() || transferOpen() || marcadorOpen()) return;
  // Igual con «Ver más» y la ficha del jugador.
  if (document.querySelector('.ranking-modal[open], .player-modal[open]')) return;
  // Don't steal U / arrows / Enter while editing Instagram (or any field).
  if (isTypingTarget(event.target) || isTypingTarget(document.activeElement)) return;
  // Con la pestaña de Mundo delante no actúan las teclas de los dailies; Esc (intro) sí sigue.
  if (mundoTabActive() && event.key !== 'Escape') { mundoKey(event); return; }
  // Con un botón o un enlace enfocado, Intro lo pulsa; las flechas sueltan el foco y vuelven al selector.
  const control = document.activeElement?.closest('button, a[href]');
  if (control && event.key === 'Enter') return;
  if (control && event.key.startsWith('Arrow')) control.blur();
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    event.preventDefault();
    selected = (selected + 1) % games.length;
    renderList();
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    event.preventDefault();
    selected = (selected - 1 + games.length) % games.length;
    renderList();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    launchSelected();
  } else if (event.key === 'Escape') {
    if (igOnboardModal?.open) {
      // Native dialog cancel handler manages the ranking onboarding steps.
      return;
    }
    if (changelogModal?.open) {
      event.preventDefault();
      closeChangelogModal();
      return;
    }
    if (helpModal?.open) {
      event.preventDefault();
      closeHelpModal();
      return;
    }
    if (helpJustClosed) {
      event.preventDefault();
      return;
    }
    location.reload();
  } else if ((event.key === 'u' || event.key === 'U') && isDesktop()) {
    event.preventDefault();
    applyUpdates();
  }
}

bootSection.addEventListener('click', () => {
  if (booting) requestSkip();
});

if (updateBtn) {
  updateBtn.addEventListener('click', () => {
    applyUpdates();
  });
}
if (updateLauncherBtn) {
  updateLauncherBtn.addEventListener('click', () => {
    installLauncher();
  });
}
if (updateManualBtn) {
  updateManualBtn.addEventListener('click', () => {
    openLauncherRelease();
  });
}

if (displayRepo) {
  displayRepo.addEventListener('click', async (event) => {
    const url = displayRepo.href;
    if (!url || displayRepo.hidden) return;
    if (!isDesktop()) return;
    event.preventDefault();
    try {
      await openExternalUrl(url);
    } catch {
      window.open(url, '_blank', 'noopener');
    }
  });
}

let helpJustClosed = false;

function openHelpModal() {
  if (!helpModal) return;
  if (changelogModal?.open) closeChangelogModal();
  if (typeof helpModal.showModal === 'function') helpModal.showModal();
  else helpModal.setAttribute('open', '');
}

function closeHelpModal() {
  if (!helpModal) return;
  if (typeof helpModal.close === 'function') helpModal.close();
  else helpModal.removeAttribute('open');
}

function openChangelogModal() {
  if (!changelogModal) return;
  if (helpModal?.open) closeHelpModal();
  paintChangelogModal();
  if (typeof changelogModal.showModal === 'function') changelogModal.showModal();
  else changelogModal.setAttribute('open', '');
}

function closeChangelogModal() {
  if (!changelogModal) return;
  if (typeof changelogModal.close === 'function') changelogModal.close();
  else changelogModal.removeAttribute('open');
}

if (helpFab) {
  helpFab.addEventListener('click', () => openHelpModal());
}
if (helpModalClose) {
  helpModalClose.addEventListener('click', () => closeHelpModal());
}
if (helpModal) {
  helpModal.addEventListener('click', (event) => {
    if (event.target === helpModal) closeHelpModal();
  });
  helpModal.addEventListener('close', () => {
    helpJustClosed = true;
    setTimeout(() => {
      helpJustClosed = false;
    }, 0);
  });
}

if (changelogBtn) {
  changelogBtn.addEventListener('click', () => openChangelogModal());
}
if (changelogModalClose) {
  changelogModalClose.addEventListener('click', () => closeChangelogModal());
}
if (changelogModal) {
  changelogModal.addEventListener('click', (event) => {
    if (event.target === changelogModal) closeChangelogModal();
  });
  changelogModal.addEventListener('close', () => {
    helpJustClosed = true;
    setTimeout(() => {
      helpJustClosed = false;
    }, 0);
  });
}

window.addEventListener('keydown', onKey);
void initMundoEntry().catch((err) => console.error(err));

initPlayerIg();

// Victorias y resultados que no llegaron a enviarse: al abrir el menú y al volver la red (lo segundo
// lo escucha shared/attempts.js). Aquí no se cierra ninguna pelea: puede estar en otra pestaña.
void createAttempts({
  onNotice: (notice) => {
    const message = noticeText(notice);
    if (message && igStatus) setStatusText(igStatus, message.text, message.error, { onWhy: openIdentityHelp });
  },
}).flush();

// Fetch catalog first (never blocked by Tauri IPC). Desktop ready / enrich is best-effort.
const askHandle = new URLSearchParams(location.search).get('arroba') === '1';
const skipBoot = askHandle || shouldSkipBoot();
if (skipBoot) {
  setBootHint(t('shell.volviendo'));
  bootLog.textContent = 'Restoring menu ..\n';
} else {
  setBootHint(t('shell.cargandoCartuchos'));
  bootLog.textContent = 'Loading catalog.json ..\n';
}

initWorldVideo(document.querySelector('.world-loop'));

initHallOfFame({ catalog: whenCatalog });

initFeedback({ version: () => desktopInfo?.launcherVersion ?? catalogVersion });
initShareGame();

initIdentityHelp();

marcador = initMarcador({ catalog: () => (catalogReady ? games : []), nameOf: (game) => bossName(game) || game.name });

const movedText = (handle) => t('shell.arrobaSeFue', { handle: formatInstagram(handle) });
{
  // Se fue mientras se jugaba (lo dijo el servidor al enviar la victoria): se cuenta al volver al menú.
  const moved = takeInstagramMoved();
  if (moved && !loadInstagram()) syncIgUi(movedText(moved));
}
initTransfer({
  onClaimed: (handle) => {
    avatarBust = String(Date.now());
    syncIgUi(t('shell.sesion', { handle: formatInstagram(handle) }));
    void refreshShellRanking();
  },
  onMoved: (handle) => {
    takeInstagramMoved();
    syncIgUi(movedText(handle));
    void refreshShellRanking();
  },
});

initProgressPanel({
  catalog: () => (catalogReady ? games : []),
  launcherVersion: () => desktopInfo?.launcherVersion ?? null,
  onChange: () => void dailyCard.refreshProgress(games),
});

/** Lee el catálogo y, al llegar, sigue con el arranque y el menú. Nunca hay dos lecturas a la vez. */
function startCatalog() {
  if (catalogBusy || catalogReady) return;
  catalogBusy = true;
  if (catalogFailed) {
    setBootHint(t('shell.cargando'));
    bootRetry.disabled = true;
  }
  catalogJob = loadCatalogFromFetch().then((catalog) => {
    setGames(catalog.games);
    catalogReady = true;
    catalogFailed = false;
    bootRetry.hidden = true;
    restoreSelectedIndex();
  }).finally(() => { catalogBusy = false; });
  catalogJob.then(async () => {
    whenDesktopReady(800)
      .then(() => enrichFromDesktop({ games }))
      .then((enriched) => {
        if (!enriched?.games?.length) return;
        setGames(enriched.games);
        restoreSelectedIndex();
        if (shell.dataset.screen === 'menu') {
          renderList();
          void dailyCard.refreshProgress(games);
        }
      })
      .catch(() => {});

    if (skipBoot) {
      clearSkipBoot();
      showMenu();
      if (askHandle) askForHandle();
      return;
    }

    setBootHint(touchQuery.matches ? t('shell.tocaSaltar') : t('shell.pulsaSaltar'));
    return runBoot();
  }).catch((err) => {
    console.error('Catálogo', err);
    catalogReady = false;
    catalogFailed = true;
    bootLog.textContent = '';
    setBootHint(t('shell.dailiesSinCargar'));
    bootRetry.hidden = false;
    bootRetry.disabled = false;
    if (!document.activeElement || document.activeElement === document.body) bootRetry.focus({ preventScroll: true });
  });
}
bootRetry.addEventListener('click', startCatalog);

/**
 * Los dailies en cuanto el catálogo esté leído ([] solo si de verdad no tiene ninguno). Si no se ha podido leer,
 * falla; con `retry` se vuelve a pedir.
 */
async function whenCatalog({ retry = false } = {}) {
  if (catalogReady) return games;
  if (retry) startCatalog();
  try { await catalogJob; } catch (err) { if (!err?.emptyCatalog) throw err; return []; }
  return games;
}

startCatalog();

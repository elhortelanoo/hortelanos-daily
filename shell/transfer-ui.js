// «Pasar mi @» y «Tengo un código»: el @ pasa de un navegador a otro con un código de un solo uso.
// El servidor hace el traspaso (services/ranking-api, /identity/transfer/start y /claim); aquí, las ventanas.

import {
  claimTransfer, formatInstagram, loadInstagram, normalizeTransferCode, setIdentity, startTransfer, transferErrorMessage,
} from '../shared/ranking-client.js';
import { t } from '../shared/i18n.js';
import { copyText } from './feedback.js';
import { isInAppBrowser } from './install-notice.js';

/** Lo que dura un código en el servidor. La cuenta va con este reloj, no con el del servidor: pueden no ir a la par. */
export const TRANSFER_MS = 10 * 60_000;
/** Hasta cuándo puede llevarse alguien el @ de aquí: mientras, al volver al menú se mira si ya se ha ido. */
const UNTIL_KEY = 'hortelano:player:transfer-until';

const $ = (id) => document.getElementById(id);

/** 9:05 */
export function countdownText(ms) {
  const left = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

/** Q5YTP-MQPC3: en dos trozos se lee y se escribe mejor. */
export const prettyCode = (code) => `${code.slice(0, 5)}-${code.slice(5)}`;

export function transferOpen() {
  return Boolean($('transfer-modal')?.open);
}

function readUntil() {
  try { return Number(localStorage.getItem(UNTIL_KEY)) || 0; } catch { return 0; }
}
function writeUntil(until) {
  try {
    if (until) localStorage.setItem(UNTIL_KEY, String(until));
    else localStorage.removeItem(UNTIL_KEY);
  } catch { /* sin almacenamiento */ }
}

/** `onClaimed(handle)`: el @ ha llegado aquí. `onMoved(handle)`: se ha ido de aquí. */
export function initTransfer({ onClaimed, onMoved }) {
  const modal = $('transfer-modal');
  if (!modal) return;
  const ui = {
    title: $('transfer-title'), handle: $('transfer-handle'), warnStatus: $('transfer-warn-status'), create: $('transfer-create'),
    code: $('transfer-code'), left: $('transfer-left'), codeStatus: $('transfer-code-status'), copy: $('transfer-copy'), again: $('transfer-again'),
    input: $('transfer-input'), enterStatus: $('transfer-enter-status'), claim: $('transfer-claim'), inapp: $('transfer-inapp'), done: $('transfer-done'),
  };
  let live = null; // { code, until, handle } mientras el código vale
  let timer = null;
  let checking = false;

  const show = (view, title) => {
    for (const el of modal.querySelectorAll('[data-transfer-view]')) el.hidden = el.dataset.transferView !== view;
    ui.title.textContent = t(title);
    if (!modal.open) modal.showModal();
  };
  const setError = (el, error) => { el.textContent = transferErrorMessage(error); };

  const paintCode = () => {
    const left = live ? live.until - Date.now() : 0;
    const expired = left <= 0;
    ui.left.textContent = expired ? t('shell.codigoCaducado') : t('shell.codigoQueda', { time: countdownText(left) });
    ui.code.classList.toggle('is-expired', expired);
    ui.copy.hidden = expired;
    ui.again.hidden = !expired;
    if (!expired || !timer) return;
    clearInterval(timer);
    timer = null;
    ui.codeStatus.textContent = '';
    live = null;
    void checkMoved();
  };
  const showCode = () => {
    ui.code.textContent = prettyCode(live.code);
    ui.codeStatus.textContent = '';
    show('code', 'shell.pasarArroba');
    clearInterval(timer);
    timer = setInterval(paintCode, 500);
    paintCode();
    ui.copy.focus();
  };

  /** ¿Ya se han llevado el @? Se pregunta por el de aquí: si sigue siendo suyo, el servidor no cambia nada. */
  async function checkMoved() {
    const until = readUntil();
    const handle = loadInstagram();
    if (!until || !handle || checking) return;
    checking = true;
    try {
      const result = await setIdentity({ instagram: handle });
      if (result.error === 'identity_transferred') {
        writeUntil(0);
        live = null;
        clearInterval(timer);
        timer = null;
        onMoved(handle);
        if (modal.open && !modal.querySelector('[data-transfer-view="code"]').hidden) {
          ui.done.textContent = t('shell.arrobaSeFue', { handle: formatInstagram(handle) });
          show('done', 'shell.pasarArroba');
        }
      } else if (result.ok && Date.now() > until) writeUntil(0);
    } finally {
      checking = false;
    }
  }

  const create = async () => {
    ui.create.disabled = true;
    ui.again.disabled = true;
    const status = modal.querySelector('[data-transfer-view="code"]').hidden ? ui.warnStatus : ui.codeStatus;
    status.textContent = t('shell.creandoCodigo');
    const asked = Date.now();
    const result = await startTransfer();
    ui.create.disabled = false;
    ui.again.disabled = false;
    if (!result.ok) { setError(status, result.error); return; }
    live = { code: result.code, until: asked + TRANSFER_MS, handle: result.instagram };
    writeUntil(live.until);
    if (modal.open) showCode();
  };

  const claim = async () => {
    const code = normalizeTransferCode(ui.input.value);
    if (!code) { setError(ui.enterStatus, 'invalid_code'); ui.input.focus(); return; }
    ui.claim.disabled = true;
    ui.enterStatus.textContent = t('shell.trayendoArroba');
    const result = await claimTransfer(code);
    ui.claim.disabled = false;
    if (!result.ok) { setError(ui.enterStatus, result.error); return; }
    writeUntil(0);
    live = null;
    onClaimed(result.instagram);
    ui.done.textContent = t('shell.arrobaLlego', { handle: formatInstagram(result.instagram) });
    show('done', 'shell.tengoCodigo');
    $('transfer-done-close').focus();
  };

  $('transfer-start-open').addEventListener('click', () => {
    if (live && live.until > Date.now() && live.handle === loadInstagram()) { showCode(); return; }
    const handle = loadInstagram();
    ui.handle.textContent = formatInstagram(handle);
    ui.handle.parentElement.hidden = !handle;
    ui.warnStatus.textContent = handle ? '' : t('shell.sinArrobaQuePasar');
    ui.create.disabled = !handle;
    show('warn', 'shell.pasarArroba');
  });
  $('transfer-claim-open').addEventListener('click', () => {
    ui.input.value = '';
    ui.enterStatus.textContent = '';
    ui.inapp.hidden = !isInAppBrowser(navigator.userAgent);
    show('enter', 'shell.tengoCodigo');
    ui.input.focus();
  });
  ui.create.addEventListener('click', () => void create());
  ui.again.addEventListener('click', () => void create());
  ui.claim.addEventListener('click', () => void claim());
  ui.input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || ui.claim.disabled) return;
    event.preventDefault();
    void claim();
  });
  ui.copy.addEventListener('click', async () => {
    const copied = await copyText(ui.code.textContent, {
      clipboard: navigator.clipboard,
      legacyCopy: () => { getSelection().selectAllChildren(ui.code); return document.execCommand('copy'); },
    });
    if (!copied) getSelection().selectAllChildren(ui.code);
    ui.codeStatus.textContent = t(copied ? 'shell.codigoCopiado' : 'shell.codigoManual');
  });
  for (const button of modal.querySelectorAll('[data-transfer-close]')) button.addEventListener('click', () => modal.close());
  // Que Esc cierre solo esta ventana: en el menú, Esc recarga la página.
  modal.addEventListener('keydown', (event) => event.stopPropagation());
  modal.addEventListener('close', () => {
    clearInterval(timer);
    timer = null;
    void checkMoved();
  });
  // Al volver a esta pestaña, sin gastar el límite de peticiones del servidor (10 por minuto).
  let lastBack = 0;
  const back = () => {
    if (document.hidden || Date.now() - lastBack < 10_000) return;
    lastBack = Date.now();
    void checkMoved();
  };
  window.addEventListener('focus', back);
  document.addEventListener('visibilitychange', back);
  void checkMoved();
}

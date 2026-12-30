// Lo que el ranking enseña en la pantalla de juego: la pregunta del @, el aviso de «ya has jugado» y
// las notas. El HTML está en index.html; aquí no se guarda nada salvo el @ que el jugador escribe.

import { isInAppBrowser } from '../shell/install-notice.js';
import { copyText } from '../shell/feedback.js';
import { setStatusText } from '../shared/ranking-ui.js';
import {
  identityErrorMessage, normalizeInstagram, saveInstagram, setIdentity, setInstagramDeclined,
} from '../shared/ranking-client.js';
import { t } from '../shared/i18n.js';

const $ = (id) => document.getElementById(id);
const PLAYING_NOTE_MS = 12_000;

// Tras esperar al servidor, el navegador puede haber olvidado la pulsación: sin ella no hay pantalla
// completa, así que se pide otra.
const needsNewTap = () => window.matchMedia('(pointer: coarse)').matches
  && Boolean(navigator.userActivation) && !navigator.userActivation.isActive;

/** La pregunta del @ antes de pelear. `onPlay` se llama siempre desde una pulsación (o con ella viva). */
export function createHandleDialog() {
  const dialog = $('handle-dialog');
  if (!dialog) return { open: ({ onPlay }) => onPlay() };
  const input = $('handle-input');
  const status = $('handle-status');
  const save = $('handle-save');
  const skip = $('handle-skip');
  const go = $('handle-go');
  const never = $('handle-never');
  let request = 0;
  let play = () => {};
  let onNever = () => {};

  function step(name) {
    for (const node of dialog.querySelectorAll('[data-step]')) node.hidden = node.dataset.step !== name;
    if (name === 'input') queueMicrotask(() => input.focus());
  }

  function close() {
    request += 1;
    if (never.checked) onNever();
    if (dialog.open) dialog.close();
  }

  function start() {
    close();
    play();
  }

  $('handle-add').addEventListener('click', () => step(isInAppBrowser(navigator.userAgent) ? 'inapp' : 'input'));
  $('handle-without').addEventListener('click', start);
  skip.addEventListener('click', start);
  go.addEventListener('click', start);
  $('handle-back').addEventListener('click', () => { request += 1; step('ask'); });
  $('handle-inapp-stay').addEventListener('click', () => step('input'));
  $('handle-inapp-copy').addEventListener('click', async () => {
    const url = new URL('..', location.href).href;
    const copied = await copyText(url, { clipboard: navigator.clipboard });
    $('handle-inapp-status').textContent = copied ? t('shell.inappCopiado') : t('shell.inappManual', { url });
  });
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });

  async function submit() {
    const handle = normalizeInstagram(input.value);
    if (!handle) {
      status.textContent = identityErrorMessage('invalid_instagram');
      return;
    }
    const mine = request += 1;
    status.textContent = t('marcador.pedirGuardando');
    save.disabled = true;
    const identity = await setIdentity({ instagram: handle });
    if (mine !== request) return; // ya se cerró o se eligió otra cosa
    save.disabled = false;
    if (identity.ok || identity.disabled) {
      saveInstagram(handle);
      setInstagramDeclined(false);
      if (!needsNewTap()) { start(); return; }
      status.textContent = t('marcador.pedirGuardado');
      save.hidden = true;
      skip.hidden = true;
      go.hidden = false;
      go.focus();
      return;
    }
    if (identity.error === 'network' || identity.error === 'timeout') {
      status.textContent = t('marcador.pedirSinRed');
      return;
    }
    setStatusText(status, identityErrorMessage(identity.error), identity.error);
    // El servidor dice qué @ tiene ya este navegador: se recupera, como en el menú.
    if (identity.instagram && saveInstagram(identity.instagram)) skip.textContent = t('marcador.pedirJugar');
  }

  $('handle-form').addEventListener('submit', (event) => {
    event.preventDefault();
    void submit();
  });

  return {
    open({ onPlay, onNeverAgain }) {
      play = onPlay;
      onNever = onNeverAgain ?? (() => {});
      request += 1;
      never.checked = false;
      input.value = '';
      status.textContent = '';
      $('handle-inapp-status').textContent = '';
      save.disabled = false;
      save.hidden = false;
      skip.hidden = false;
      skip.textContent = t('marcador.pedirSin');
      go.hidden = true;
      step('ask');
      if (!dialog.open) dialog.showModal();
    },
  };
}

/** «Ya has jugado este daily con tu @»: pelear igualmente o volver. */
export function createPlayedDialog() {
  const dialog = $('played-dialog');
  if (!dialog) return { open: ({ onFight }) => onFight() };
  let done = null;
  const answer = (fight) => {
    const callbacks = done;
    done = null;
    if (dialog.open) dialog.close();
    if (callbacks) (fight ? callbacks.onFight : callbacks.onBack)?.();
  };
  $('played-fight').addEventListener('click', () => answer(true));
  $('played-back').addEventListener('click', () => answer(false));
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); answer(false); });

  return {
    open({ mode, onFight, onBack }) {
      done = { onFight, onBack };
      $('played-text').textContent = t(mode === 'daily' ? 'marcador.jugadoTexto' : 'marcador.jugadoTextoChill');
      if (!dialog.open) dialog.showModal();
    },
  };
}

/** Notas que no bloquean. Con el juego en marcha se quitan solas a los 12 s y vuelven en la portada. */
export function createNotes() {
  const box = $('rank-note');
  const list = $('rank-note-list');
  const items = new Map();
  let playing = false;
  let timer = null;

  function quietLater() {
    clearTimeout(timer);
    box?.classList.remove('is-quiet');
    if (playing) timer = setTimeout(() => box?.classList.add('is-quiet'), PLAYING_NOTE_MS);
  }

  function paint() {
    if (!box) return;
    list.replaceChildren(...[...items.values()].map(({ text, error }) => {
      const p = document.createElement('p');
      setStatusText(p, text, error);
      return p;
    }));
    box.hidden = !items.size;
  }

  $('rank-note-close')?.addEventListener('click', () => { items.clear(); paint(); });

  return {
    show(key, message) {
      items.delete(key);
      items.set(key, message);
      paint();
      quietLater();
    },
    remove(key) {
      if (items.delete(key)) paint();
    },
    clear() {
      items.clear();
      paint();
    },
    state(state) {
      const now = state === 'playing';
      if (now === playing) return;
      playing = now;
      quietLater();
    },
  };
}

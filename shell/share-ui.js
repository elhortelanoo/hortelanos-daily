// «Enséñale este juego a tus amigos»: abre el menú de compartir del sistema y, si no hay, copia el enlace.

import { SHARE_URL } from '../runner/card-share.js';
import { t } from '../shared/i18n.js';
import { copyText } from './feedback.js';

function legacyCopy(text, button) {
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.cssText = 'position:fixed;top:0;opacity:0';
  document.body.append(field);
  field.select();
  field.setSelectionRange(0, text.length); // iOS no hace caso a select()
  const done = document.execCommand('copy');
  field.remove();
  button.focus();
  return done;
}

export function initShareGame() {
  const button = document.getElementById('share-game');
  const status = document.getElementById('share-game-status');
  if (!button || !status) return;

  // Enter sobre el botón es «compartir», no «jugar» (atajo del menú en shell/app.js).
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  });
  // Mientras tanto no se desactiva: perdería el foco y el siguiente Enter empezaría a jugar.
  let busy = false;
  button.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    status.textContent = '';
    try {
      if (typeof navigator.share === 'function') {
        try {
          await navigator.share({ title: "Hortelano's Daily", text: t('shell.compartirMensaje'), url: SHARE_URL });
          return;
        } catch (err) {
          if (err?.name === 'AbortError') return; // ha cerrado el menú sin elegir
        }
      }
      const copied = await copyText(SHARE_URL, {
        clipboard: navigator.clipboard,
        legacyCopy: () => legacyCopy(SHARE_URL, button),
      });
      status.textContent = copied ? t('shell.compartirCopiado') : t('shell.compartirManual', { url: SHARE_URL });
    } finally {
      busy = false;
    }
  });
}

// Diálogo «Tu @ y tu progreso»: explica que todo se guarda en el navegador donde se juega.
// Se abre desde «Pasar tu progreso», desde la ventana que pide el @ y desde el error de @ ya registrado.

import { SUPPORT_DM_URL } from '../shared/ranking-client.js';
import { openExternalLink } from '../shared/player-modal.js';

const $ = (id) => document.getElementById(id);

export function identityHelpOpen() {
  return Boolean($('identity-help-modal')?.open);
}

/** Puede abrirse encima de otra ventana: al cerrarlo se vuelve a ella, con el foco donde estaba. */
export function openIdentityHelp() {
  const modal = $('identity-help-modal');
  if (!modal || modal.open) return;
  modal.showModal();
  $('identity-help-body').scrollTop = 0;
}

export function initIdentityHelp() {
  const modal = $('identity-help-modal');
  if (!modal) return;
  for (const button of document.querySelectorAll('[data-identity-help]')) button.addEventListener('click', openIdentityHelp);
  $('identity-help-close').addEventListener('click', () => modal.close());
  modal.addEventListener('click', (event) => { if (event.target === modal) modal.close(); });
  // Que Esc cierre solo esta ventana: en el menú, Esc recarga la página.
  modal.addEventListener('keydown', (event) => event.stopPropagation());
  const link = $('identity-help-dm');
  link.href = SUPPORT_DM_URL;
  link.addEventListener('click', (event) => {
    event.preventDefault();
    void openExternalLink(SUPPORT_DM_URL);
  });
}

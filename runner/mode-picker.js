// Pantalla de elegir modo: qué se muestra. Sin DOM (lo pinta app.js).
// Solo aparece si la room tiene más de un modo: con modesFor = ['daily'] devuelve null y el
// launcher se ve exactamente como siempre.

import { MODE_DAILY, MODE_INFO } from './game-mode.js';
import { STATUS } from './mode-state.js';

const STATE_TEXT = {
  [STATUS.FREE]: 'Disponible',
  [STATUS.IN_PROGRESS]: 'En curso',
  [STATUS.WON]: 'Ganado',
  [STATUS.LOST]: 'Perdido',
};

/**
 * @param {{ modes: string[], selected: string, statuses: Record<string, string> }} input
 * @returns {null | Array<{ mode: string, label: string, blurb: string, state: string, stateText: string, selected: boolean }>}
 */
export function modePickerView({ modes, selected, statuses = {} }) {
  if (!Array.isArray(modes) || modes.length < 2) return null;
  const current = modes.includes(selected) ? selected : MODE_DAILY;
  return modes.map((mode) => {
    const state = statuses[mode] ?? STATUS.FREE;
    return {
      mode,
      label: MODE_INFO[mode].label,
      blurb: MODE_INFO[mode].blurb,
      state,
      stateText: STATE_TEXT[state] ?? STATE_TEXT[STATUS.FREE],
      selected: mode === current,
    };
  });
}

// «La de todos»: llega en el siguiente commit.
import { t } from '../../shared/i18n.js';
import { el, ui } from './common.js';
export const reset = () => {};
export const key = () => {};
export const everyoneLine = () => null;
export const paint = () => ui.list.replaceChildren(el('p', 'hof-empty', t('estadisticas.dexUnavailable')));

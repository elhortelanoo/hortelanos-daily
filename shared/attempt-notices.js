// El texto de cada aviso de shared/attempts.js que un jugador puede ver. Sin DOM.
import { t } from './i18n.js';
import { identityErrorMessage } from './ranking-client.js';

const IDENTITY = new Set([
  'instagram_taken', 'handle_released', 'identity_transferred', 'rename_limit', 'handle_locked_today',
]);
const RETRIED = new Set(['rename_limit', 'handle_locked_today']); // con la victoria guardada, se reintenta

/**
 * `notice`: lo que recibe onNotice. Devuelve { text, error } (`error` es el código para el enlace de
 * soporte de setStatusText) o null si no hay nada que contar.
 */
export function noticeText({ code, mode, outcome, result, date }) {
  const chill = mode !== 'daily';
  const win = outcome === 'won' && !chill; // una victoria que iba al ranking
  const say = (key, params) => ({ text: t(key, params), error: code });

  if (IDENTITY.has(code)) {
    let after = null;
    if (!outcome) after = 'marcador.avisoSinArrobaEste';
    else if (win) after = RETRIED.has(code) ? 'marcador.avisoSeReintenta' : 'marcador.avisoNoPublicada';
    const text = identityErrorMessage(code);
    return { text: after ? `${text} ${t(after)}` : text, error: code };
  }
  if (code === 'resolved') {
    return win && result?.sent && result.ranked && !result.error ? { text: t('marcador.avisoPublicada'), error: '' } : null;
  }
  if (code === 'already_played') return say(chill ? 'marcador.avisoYaJugadoChill' : 'marcador.avisoYaJugado');
  if (code === 'attempt_missing') return say(win ? 'marcador.avisoSinInicio' : 'marcador.avisoSinInicioCombate');
  if (code === 'expired') return win ? say('marcador.avisoCaducada', { date }) : null;
  if (code === 'attempt_anonymous') return say('marcador.avisoAnonima');
  if (code === 'attempt_closed') return say('marcador.avisoCerrado');
  if (code === 'attempt_required' || code === 'seed_mismatch' || /^invalid_/.test(code)) return say('marcador.avisoRechazado');
  return say('marcador.avisoNoEnviado');
}

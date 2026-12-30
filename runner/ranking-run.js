// El ranking en la pantalla de juego (docs/MARCADOR.md): junta los intentos con la pregunta del @, el
// «ya has jugado», las notas y lo que sale en la portada. Nada de aquí bloquea ni retrasa el combate
// esperando a la red. En prácticas, equipos pasados y simulaciones no se envía nada.

import { createAttempts } from '../shared/attempts.js';
import { noticeText } from '../shared/attempt-notices.js';
import { loadInstagram, loadInstagramDeclined, rankingConfigured } from '../shared/ranking-client.js';
import { t } from '../shared/i18n.js';
import { createFightTracker } from './ranking-fight.js';
import { createAskMemory, createCheckMemo, shouldAskHandle } from './ranking-gate.js';
import { createHandleDialog, createNotes, createPlayedDialog } from './ranking-screen.js';
import { createCover } from './ranking-cover.js';
import { MODE_DAILY } from './game-mode.js';

// Victoria guardada que se enviará sola en segundos o que ya tiene su propio aviso: no se anuncia.
const QUIET_PENDING = new Set([
  'too_soon', 'conflict', 'busy', 'attempt_missing', 'rename_limit', 'handle_locked_today',
]);

function session() {
  try { return window.sessionStorage; } catch { return null; }
}

/**
 * @param {{ gameId: string, seedFor: (date: string) => number, recorder: () => object|null,
 *   bossName: () => string }} deps
 */
export function createRankingRun({ gameId, seedFor, recorder, bossName }) {
  const notes = createNotes();
  const accepted = new Set(); // «pelear igualmente»: no se le vuelve a decir
  let ranked = false;
  void Promise.resolve(rankingConfigured(gameId)).then((value) => { ranked = value === true; }).catch(() => {});

  const noteKey = (date, mode, code) => `${date}|${mode}|${code}`;

  function onNotice(notice) {
    const own = notice.gameId === gameId;
    if (own && notice.code === 'already_played' && accepted.has(`${notice.date}|${notice.mode}`)) return;
    const winKey = noteKey(notice.date, notice.mode, 'win');
    if (own) notes.remove(winKey);
    const message = noticeText(notice);
    const code = notice.code === 'resolved' ? 'win' : notice.code;
    if (message) notes.show(own ? noteKey(notice.date, notice.mode, code) : `${notice.gameId}|${notice.date}|${code}`, message);
    cover.render();
  }

  const attempts = createAttempts({ onNotice });
  const cover = createCover({ gameId, attempts, bossName });
  const tracker = createFightTracker({
    attempts,
    gameId,
    seedFor,
    recorder,
    onDone({ date, mode, outcome }, result) {
      if (outcome === 'won' && mode === MODE_DAILY && loadInstagram()
        && result.pending && !QUIET_PENDING.has(result.error)) {
        notes.show(noteKey(date, mode, 'win'), { text: t('marcador.avisoPendiente'), error: '' });
      }
      cover.render();
    },
  });

  const checks = createCheckMemo({ check: (fight) => attempts.check(fight), handleOf: loadInstagram, storage: session() });
  const memory = createAskMemory();
  const handleDialog = createHandleDialog();
  const playedDialog = createPlayedDialog();
  const fightOf = (date, mode) => ({ gameId, date, mode, seed: seedFor(date) });
  const mustWarn = (date, mode) => ranked && !accepted.has(`${date}|${mode}`)
    && checks.known(fightOf(date, mode)) === 'already_played';

  function askPlayed(date, mode, onFight, onBack) {
    playedDialog.open({
      mode,
      onFight: () => { accepted.add(`${date}|${mode}`); onFight(); },
      onBack,
    });
  }

  return {
    /** Pulsación de «Jugar»: `start` se llama desde una pulsación, para la pantalla completa. */
    press({ date, mode, practice }, start) {
      if (practice) return start();
      const ask = { date, mode, practice, ranked, handle: loadInstagram(), declined: loadInstagramDeclined(), memory };
      if (shouldAskHandle(ask)) {
        memory.shown(date);
        return handleDialog.open({ onPlay: start, onNeverAgain: () => memory.never() });
      }
      if (mustWarn(date, mode)) return askPlayed(date, mode, start);
      return start();
    },

    /** Justo antes de lanzar el emulador, con lo que ya se sepa. false: el jugador prefiere volver. */
    confirmLaunch(date, mode) {
      if (!mustWarn(date, mode)) return true;
      return new Promise((resolve) => askPlayed(date, mode, () => resolve(true), () => resolve(false)));
    },

    newRun() {
      tracker.reset();
      notes.clear();
    },
    started: (date, mode, run) => tracker.started(date, mode, run),
    ended: (date, mode, outcome, record, run) => { void tracker.ended(date, mode, outcome, record, run); },
    gaveUp: (date, mode) => tracker.gaveUp(date, mode),
    /** Lo que decide el aviso sin red: qué sabe el servidor del intento y con qué @ va (o ninguno). */
    intent(date, mode) {
      const entry = attempts.peek({ gameId, date, mode });
      return { remote: entry?.remote ?? null, handle: entry ? entry.instagram : loadInstagram() || null };
    },

    /** La portada se ha pintado. */
    title({ date, mode, result, practice, playable }) {
      // Se pregunta ya, para no hacer esperar al pulsar «Jugar».
      if (playable && !practice && ranked) void checks.ask(fightOf(date, mode));
      else if (playable && !practice) {
        void Promise.resolve(rankingConfigured(gameId)).then((v) => { if (v === true) void checks.ask(fightOf(date, mode)); });
      }
      cover.render({ date, mode, result, practice });
    },

    state: (state) => notes.state(state),
    /** `skip(date, mode)`: combates que no se dan por abandonados (runner/resume-fight.js). */
    boot: (skip) => tracker.boot(undefined, skip),

    restore: (entry) => attempts.restore(entry),

    /** El intento guardado de ese combate, o null. */
    attempt: (date, mode) => attempts.peek({ gameId, date, mode }),
  };
}

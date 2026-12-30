// Une el combate de la pantalla de juego con los intentos (shared/attempts.js). Sin DOM. Las prácticas
// (también las de equipos pasados) y las simulaciones no envían nada.

import { MODE_DAILY, MODE_LLORON } from './game-mode.js';
import { addDays, today } from './daily.js';

const NO_DATA = { turns: null, aliveCount: null, rivals: null, team: null };
const excluded = ({ practice = false, simulating = false }) => practice || simulating;

/**
 * @param {object} deps
 * @param {object} deps.attempts   createAttempts()
 * @param {string} deps.gameId
 * @param {(date: string) => number} deps.seedFor
 * @param {() => object|null} deps.recorder   runner/history-recorder.js
 * @param {(fight: {date: string, mode: string, outcome: string}, result: object) => void} [deps.onDone]
 */
export function createFightTracker({ attempts, gameId, seedFor, recorder, onDone = () => {} }) {
  const started = new Set();
  const ended = new Set();

  const fightOf = (date, mode) => ({ gameId, date, mode, seed: seedFor(date) });

  // Turnos, vivos, rivales y (solo al ganar el daily) equipo. Todo opcional: nunca frena el envío
  // más de lo que esperan fightData y winData.
  async function dataOf(date, mode, outcome) {
    const history = recorder?.();
    if (!history || outcome === 'left') return NO_DATA;
    try {
      const wantsTeam = outcome === 'won' && mode === MODE_DAILY;
      const [fight, win] = await Promise.all([
        history.fightData(date, mode),
        wantsTeam ? history.winData(date) : null,
      ]);
      return {
        turns: win?.turns ?? fight.turns,
        aliveCount: win?.aliveCount ?? fight.aliveCount,
        rivals: win?.rivals ?? fight.rivals,
        team: win?.team ?? null,
      };
    } catch (err) {
      console.warn('ranking: sin los datos del combate', err);
      return NO_DATA;
    }
  }

  async function complete(date, mode, outcome) {
    const data = await dataOf(date, mode, outcome);
    const result = await attempts.finish({ ...fightOf(date, mode), outcome, ...data });
    try { onDone({ date, mode, outcome }, result); } catch (err) { console.warn('ranking: aviso', err); }
    return result;
  }

  return {
    /** Partida nueva en esta página. */
    reset() {
      started.clear();
      ended.clear();
    },

    started(date, mode, run = {}) {
      if (excluded(run)) return;
      const key = `${date}|${mode}`;
      if (started.has(key)) return;
      started.add(key);
      void attempts.begin(fightOf(date, mode));
    },

    /**
     * El combate ha acabado ('won' | 'lost' | 'left'). Primero se guarda el resultado, luego `record`
     * apunta el día en stats e historial (y con ello se lee la RAM) y por último se envía.
     */
    ended(date, mode, outcome, record, run = {}) {
      if (excluded(run)) {
        record?.();
        return Promise.resolve(null);
      }
      const key = `${date}|${mode}`;
      const again = ended.has(key);
      ended.add(key);
      if (!again) attempts.mark({ ...fightOf(date, mode), outcome });
      record?.();
      return again ? Promise.resolve(null) : complete(date, mode, outcome);
    },

    /** ¿Ese combate está ya guardado como abandonado? (lo cerró «Salir», otra pestaña o el menú) */
    gaveUp: (date, mode) => attempts.peek({ gameId, date, mode })?.result?.outcome === 'left',

    /**
     * Al abrir la pantalla: completa lo que quedó a medias, da por abandonado lo que no tenga ya
     * ninguna pestaña peleando y reintenta lo pendiente. Después de cerrar el historial.
     */
    async boot(now = today(), skip = () => false) {
      try {
        for (const date of [now, addDays(now, -1)]) {
          for (const mode of [MODE_DAILY, MODE_LLORON]) {
            const entry = attempts.peek({ gameId, date, mode });
            if (!entry || entry.done || skip(date, mode)) continue;
            if (!entry.result) await attempts.settleLeft({ gameId, date, mode });
            else if (entry.result.partial) await complete(date, mode, entry.result.outcome);
          }
        }
        await attempts.flush();
      } catch (err) {
        console.warn('ranking: no se pudo poner al día', err);
      }
    },
  };
}

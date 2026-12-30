// «Tú contra Horte»: la comparación (pura) y su caja. La usan el menú y el runner.
// El CSS va aparte, en shared/versus.css: quien pinte la caja tiene que cargarlo.
import { formatNumber, t } from './i18n.js';
import { normalizeInstagram } from './player-profile.js';

export const HORTE_HANDLE = 'elhortelanoo';
const DASH = '—';

const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
const resultOf = (v) => (v === 'won' ? 'won' : v === 'lost' || v === 'left' ? 'lost' : null);

/**
 * Lo que se compara de un día del historial local (runner/history.js), o null si no está terminado.
 * Las victorias de antes solo tienen `final`: de ahí salen los turnos y, si se leyeron todos, los PS.
 */
export function mineFromDay(day) {
  if (!resultOf(day?.result)) return null;
  const hp = day.final?.hp;
  const standing = Array.isArray(hp) && hp.every(Boolean) ? hp.filter((m) => m.hp > 0).length : null;
  return {
    result: day.result,
    mode: day.mode ?? 'daily',
    turns: count(day.fight?.turns) ?? count(day.final?.turns),
    alive: count(day.fight?.alive) ?? standing,
    rivals: count(day.fight?.rivals),
  };
}

/** 'me', 'horte' o 'tie'; null si falta el dato que decide. */
function winnerOf(mine, horte) {
  if (!mine.result || !horte.result) return null;
  if (mine.result !== horte.result) return mine.result === 'won' ? 'me' : 'horte';
  const by = (a, b, moreWins) => (a === b ? 'tie' : (a > b) === moreWins ? 'me' : 'horte');
  const known = (key) => mine[key] !== null && horte[key] !== null;
  if (mine.result === 'won') return known('turns') ? by(mine.turns, horte.turns, false) : null;
  if (!known('rivals')) return null;
  if (mine.rivals !== horte.rivals) return by(mine.rivals, horte.rivals, true);
  return known('turns') ? by(mine.turns, horte.turns, true) : null;
}

/**
 * Qué se enseña de un daily, o null si no toca: Horte no ha jugado, tú no has terminado ese daily ese
 * día, no es el modo daily o eres Horte.
 * @param {{ mine: { result: string, turns: ?number, alive: ?number, rivals: ?number, mode?: string } | null,
 *   horte: object, handle?: string, today?: string }} input `horte`: respuesta de GET /horte.
 *   `handle`: el @ de este navegador. `today`: fecha de hoy, para no decir «hoy» de un día pasado.
 */
export function versusOf({ mine, horte, handle = '', today = null } = {}) {
  if (horte?.attempted !== true || !resultOf(mine?.result)) return null;
  if ((mine.mode ?? 'daily') !== 'daily' || normalizeInstagram(handle || '') === HORTE_HANDLE) return null;
  if (horte.published !== true) return { published: false, text: t('marcador.vsSinPublicar') };

  const me = { result: resultOf(mine.result), turns: count(mine.turns), alive: count(mine.alive), rivals: count(mine.rivals) };
  const him = { result: resultOf(horte.result), turns: count(horte.turns), alive: count(horte.alive_count), rivals: count(horte.rivals_down) };
  const result = (v) => (v ? t(v === 'won' ? 'marcador.vsVictoria' : 'marcador.vsDerrota') : DASH);
  const number = (v) => (v === null ? DASH : formatNumber(v));
  const rows = [{ key: 'result', label: t('marcador.vsResultado'), mine: result(me.result), horte: result(him.result) }];
  for (const [key, label] of [['rivals', t('marcador.vsRivales')], ['turns', t('marcador.vsTurnos')], ['alive', t('marcador.vsEnPie')]]) {
    if (me[key] !== null || him[key] !== null) rows.push({ key, label, mine: number(me[key]), horte: number(him[key]) });
  }
  const winner = winnerOf(me, him);
  const verdict = winner && t({ me: 'marcador.vsGanasTu', horte: 'marcador.vsGanaHorte', tie: 'marcador.vsEmpate' }[winner]);
  const better = count(horte.better);
  const past = Boolean(today && horte.play_date && horte.play_date < today);
  return {
    published: true,
    winner,
    verdict,
    rows,
    better: better === null ? null : t(past ? 'marcador.vsMejor' : 'marcador.vsMejorHoy', { n: better, v: formatNumber(better) }),
  };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/**
 * Pinta lo que devuelve versusOf dentro de `container` (con null lo vacía y lo esconde).
 * `name`: nombre del rival, para cuando hay varios dailies a la vez. Devuelve si ha pintado algo.
 */
export function renderVersus(container, vm, { name = '' } = {}) {
  container.replaceChildren();
  container.hidden = !vm;
  if (!vm) return false;
  const box = el('section', 'versus');
  box.append(el('h3', 'versus-title', name ? `${t('marcador.vsTitulo')} · ${name}` : t('marcador.vsTitulo')));
  if (!vm.published) {
    box.append(el('p', 'versus-note', vm.text));
    container.append(box);
    return true;
  }
  if (vm.verdict) {
    const verdict = el('p', 'versus-verdict', vm.verdict);
    verdict.dataset.winner = vm.winner;
    box.append(verdict);
  }
  const table = el('table', 'versus-table');
  const head = table.createTHead().insertRow();
  head.append(el('td'));
  for (const text of [t('marcador.vsTu'), t('marcador.vsHorte')]) {
    const th = el('th', '', text);
    th.scope = 'col';
    head.append(th);
  }
  const body = table.createTBody();
  for (const row of vm.rows) {
    const tr = body.insertRow();
    tr.dataset.row = row.key;
    const th = el('th', '', row.label);
    th.scope = 'row';
    tr.append(th, el('td', '', row.mine), el('td', '', row.horte));
  }
  box.append(table);
  if (vm.better) box.append(el('p', 'versus-better', vm.better));
  container.append(box);
  return true;
}

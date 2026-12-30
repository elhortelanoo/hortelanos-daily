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
 * Quién tiene el mejor número de una fila: 'me', 'horte' o null (empate o falta uno). Ganando los dos, es
 * mejor tardar menos turnos; perdiendo los dos, aguantar más; si no acabaron igual, no se comparan.
 */
function bestOf(key, me, him) {
  if (me[key] === null || him[key] === null || me[key] === him[key]) return null;
  if (key === 'turns' && me.result !== him.result) return null;
  const more = !(key === 'turns' && me.result === 'won');
  return (me[key] > him[key]) === more ? 'me' : 'horte';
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
  const rows = [{ key: 'result', label: t('marcador.vsResultado'), mine: result(me.result), horte: result(him.result), best: null }];
  const bothWon = me.result === 'won' && him.result === 'won';
  for (const [key, label] of [['rivals', t('marcador.vsRivales')], ['turns', t(bothWon ? 'marcador.vsTurnosGanar' : 'marcador.vsTurnos')], ['alive', t('marcador.vsEnPie')]]) {
    if (me[key] !== null || him[key] !== null) rows.push({ key, label, mine: number(me[key]), horte: number(him[key]), best: bestOf(key, me, him) });
  }
  const winner = winnerOf(me, him);
  const both = me.result === him.result ? me.result : null;
  const verdict = winner && t({
    me: both === 'won' ? 'marcador.vsGanasTurnos' : both ? 'marcador.vsAguantas' : 'marcador.vsGanasTu',
    horte: 'marcador.vsGanaHorte',
    tie: 'marcador.vsEmpate',
  }[winner]);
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
 * Un texto con sus cifras en la letra de los números: en la de los textos, un 2 y un 8 se confunden.
 * @returns {Node[]}
 */
export function withNumbers(text) {
  return String(text).split(/(\d(?:[\d.,]*\d)?)/).filter(Boolean)
    .map((part) => (/^\d/.test(part) ? el('span', 'num', part) : document.createTextNode(part)));
}

/**
 * Pinta lo que devuelve versusOf dentro de `container` (con null lo vacía y lo esconde).
 * `when`: de qué daily y día es («Cintia, hoy»). Devuelve si ha pintado algo.
 */
export function renderVersus(container, vm, { when = '' } = {}) {
  container.replaceChildren();
  container.hidden = !vm;
  if (!vm) return false;
  const box = el('section', 'versus');
  const top = el('header', 'versus-head');
  top.append(el('h3', 'versus-title', t('marcador.vsTitulo')));
  if (when) top.append(el('p', 'versus-when', when));
  box.append(top);
  if (!vm.published) {
    box.append(el('p', 'versus-note', vm.text));
    container.append(box);
    return true;
  }
  // Una sola tabla: las cabeceras son los dos nombres con su resultado, y en medio va lo que se compara.
  const table = el('table', 'versus-table');
  const head = table.createTHead().insertRow();
  const [result, ...rows] = vm.rows;
  const side = (who, name, text) => {
    const th = el('th', `versus-side is-${who}`);
    th.scope = 'col';
    th.append(el('span', 'versus-name', name), el('span', 'versus-result', text));
    return th;
  };
  head.append(side('me', t('marcador.vsTu'), result.mine), el('td', 'versus-vs', 'VS'), side('horte', t('marcador.vsHorte'), result.horte));
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    tr.dataset.row = row.key;
    const th = el('th', '', row.label);
    th.scope = 'row';
    const cell = (who, text) => el('td', `is-${who}${row.best === who ? ' is-best' : ''}`, text);
    tr.append(cell('me', row.mine), th, cell('horte', row.horte));
  }
  box.append(table);
  if (vm.verdict) {
    const verdict = el('p', 'versus-verdict', vm.verdict);
    verdict.dataset.winner = vm.winner;
    box.append(verdict);
  }
  if (vm.better) {
    const better = el('p', 'versus-better');
    better.append(...withNumbers(vm.better));
    box.append(better);
  }
  container.append(box);
  return true;
}

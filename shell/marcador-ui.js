// El marcador del día en el menú: la tira que ocupa el hueco de la frase de arriba y su panel, con
// «Tú contra Horte». Sin datos (sin red, servidor antiguo o respuesta rara) no sale nada y queda la frase.
// Los textos y las cuentas, en shared/marcador-texto.js y shared/versus.js. Aquí no se guarda nada.

import { fetchHorte, fetchMarcador, loadInstagram } from '../shared/ranking-client.js';
import { extremesOf, oddsText, parseMarcador, sidesOf, stripText } from '../shared/marcador-texto.js';
import { HORTE_HANDLE, mineFromDay, renderVersus, versusOf } from '../shared/versus.js';
import { dayOf } from '../runner/history.js';
import { today } from '../runner/daily.js';
import { formatNumber, t } from '../shared/i18n.js';
import { createProgressStore, gamesFromCatalog } from './progress-store.js';
import { isDesktop, loadPlayerStats, savePlayerStats } from './desktop.js';

const REFRESH_MS = 60_000;
const $ = (id) => document.getElementById(id);

export function marcadorOpen() {
  return Boolean($('marcador-modal')?.open);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/** «Rivales 312 – 28 Jugadores», con cada lado en su color. */
function score(counts, className = '') {
  const { rivals, players } = sidesOf(counts);
  const p = el('p', `marcador-score ${className}`.trim());
  p.append(el('span', 'marcador-rivals', rivals), ' – ', el('span', 'marcador-players', players));
  return p;
}

/** La misma proporción, dibujada. Es adorno: los números ya están escritos. */
function bar({ rivals, players }) {
  const box = el('div', 'marcador-bar');
  box.setAttribute('aria-hidden', 'true');
  for (const [name, value] of [['rivals', rivals], ['players', players]]) {
    if (!value) continue;
    const part = el('span', `marcador-bar-${name}`);
    part.style.flexGrow = String(value);
    box.append(part);
  }
  return box;
}

function facts(entries) {
  const list = el('dl', 'marcador-facts');
  for (const [label, value] of entries) {
    const item = el('div');
    item.append(el('dt', '', label), el('dd', '', value === null ? '—' : formatNumber(value)));
    list.append(item);
  }
  return list;
}

function section(title, className = '') {
  const node = el('section', `marcador-section ${className}`.trim());
  node.append(el('h3', '', title));
  return node;
}

/**
 * @param {{ catalog: () => object[], nameOf: (game: object) => string, colorOf: (game: object) => string }} deps
 *   `catalog`: los dailies del menú, en su orden.
 */
export function initMarcador({ catalog, nameOf, colorOf }) {
  const strip = $('marcador-strip');
  const modal = $('marcador-modal');
  if (!strip || !modal) return { refresh: () => {} };
  const slot = strip.parentElement;
  const body = $('marcador-body');
  let data = null;
  let dataDate = null;
  let askedAt = 0;
  let askedDate = null;
  let painted = '';
  let versusSeq = 0;

  function paintStrip() {
    slot.classList.toggle('has-marcador', Boolean(data));
    strip.hidden = !data;
    if (!data) return;
    const text = stripText(data.today);
    $('marcador-strip-text').textContent = text;
    strip.setAttribute('aria-label', t('marcador.verMarcador', { tira: text }));
  }

  function todaySection(games) {
    const node = section(t('marcador.totalHoy'), 'marcador-today');
    const total = data.today;
    if (!total.fights) node.append(el('p', 'marcador-empty', t('marcador.nadieHoy')));
    else node.append(score(total, 'is-big'), bar(total));
    if (total.fighting) node.append(el('p', 'marcador-live', t('marcador.peleando', { v: formatNumber(total.fighting) })));
    const odds = oddsText(total);
    if (odds) node.append(el('p', 'marcador-odds', odds));
    if (odds) {
      const ids = games.map((g) => g.id);
      const { hardest, easiest } = extremesOf(data.games, ids);
      for (const [key, id] of [['marcador.hueso', hardest], ['marcador.asequible', easiest]]) {
        const game = games.find((g) => g.id === id);
        if (!game) continue;
        const line = el('p', 'marcador-extreme');
        line.append(el('span', '', `${t(key)}: `), el('strong', '', nameOf(game)));
        node.append(line);
      }
    }
    return node;
  }

  function card(game, extraClass = '') {
    const node = el('div', `marcador-game ${extraClass}`.trim());
    node.dataset.game = game.id;
    node.style.setProperty('--daily', colorOf(game));
    node.append(el('h4', '', nameOf(game)));
    return node;
  }

  function dailySection(games) {
    const node = section(t('marcador.porDaily'), 'marcador-dailies');
    node.append(el('p', 'marcador-note', t('marcador.porDailyNota')));
    for (const game of games) {
      const counts = data.games[game.id];
      if (!counts) continue;
      const item = card(game);
      if (!counts.fights) item.append(el('p', 'marcador-empty', t('marcador.sinCombates')));
      else {
        item.append(score(counts));
        const odds = oddsText(counts);
        if (odds) item.append(el('p', 'marcador-odds', odds));
        item.append(facts([
          [t('marcador.racha'), counts.streak], [t('marcador.mejorRacha'), counts.best_streak],
          [t('marcador.menosTurnos'), counts.best_turns], [t('marcador.conSeis'), counts.perfect],
        ]));
      }
      node.append(item);
    }
    return node;
  }

  function allTimeSection(games) {
    const all = data.allTime;
    if (!all?.total.fights) return null;
    const node = section(t('marcador.historico'), 'marcador-alltime');
    node.append(score(all.total, 'is-big'), bar(all.total));
    for (const game of games) {
      const counts = all.games[game.id];
      if (!counts?.fights) continue;
      const item = card(game);
      item.append(score(counts), facts([
        [t('marcador.mejorRacha'), counts.best_streak], [t('marcador.menosTurnos'), counts.best_turns],
        [t('marcador.conSeis'), counts.perfect],
      ]));
      node.append(item);
    }
    return node;
  }

  function chillSection(games) {
    const chill = data.chill;
    const day = chill?.today?.fights ? chill.today : null;
    const all = chill?.allTime?.total.fights ? chill.allTime.total : null;
    if (!day && !all) return null;
    const node = section(t('marcador.chill'), 'marcador-chill');
    node.append(el('p', 'marcador-note', t('marcador.chillNota')));
    if (day) {
      node.append(el('h4', 'marcador-sub', t('marcador.totalHoy')), score(day));
      for (const game of games) {
        const counts = chill.games[game.id];
        if (!counts?.fights) continue;
        const item = card(game, 'is-compact');
        item.append(score(counts));
        node.append(item);
      }
    }
    if (all) node.append(el('h4', 'marcador-sub', t('marcador.historico')), score(all));
    return node;
  }

  /** Una caja «Tú contra Horte» por cada daily de hoy que ya se haya terminado. */
  async function paintVersus(box, games, date) {
    const seq = ++versusSeq;
    const handle = loadInstagram();
    if (handle === HORTE_HANDLE) return;
    const list = gamesFromCatalog(games);
    const read = (disk) => createProgressStore({ disk }).readAll(list);
    const progress = await read(isDesktop() ? { load: loadPlayerStats, save: savePlayerStats } : null);
    const found = await Promise.all(games.map(async (game) => {
      const mine = mineFromDay(dayOf(progress[game.manifest?.id]?.history, date));
      if (!mine) return null;
      const horte = await fetchHorte(game.id, date);
      const vm = horte.ok ? versusOf({ mine, horte: horte.data, handle, today: date }) : null;
      return vm && { game, vm };
    }));
    if (seq !== versusSeq) return;
    box.replaceChildren(...found.filter(Boolean).map(({ game, vm }) => {
      const holder = el('div');
      holder.dataset.game = game.id;
      renderVersus(holder, vm, { name: nameOf(game) });
      return holder;
    }));
  }

  function paintPanel(force = false) {
    if (!data) return;
    const games = catalog();
    const state = JSON.stringify([dataDate, data]);
    if (!force && state === painted) return;
    painted = state;
    const versus = el('div', 'marcador-versus');
    versus.id = 'marcador-versus';
    body.replaceChildren(...[todaySection(games), versus, dailySection(games), allTimeSection(games), chillSection(games)].filter(Boolean));
    paintVersus(versus, games, dataDate).catch(() => {});
  }

  /** Pide el marcador, como mucho cada 60 s (o al cambiar de día). Nunca lanza ni dice nada. */
  async function refresh() {
    if ($('menu')?.hidden) return;
    const date = today();
    if (date === askedDate && Date.now() - askedAt < REFRESH_MS) return;
    askedDate = date;
    askedAt = Date.now();
    try {
      const result = await fetchMarcador(date);
      data = result?.ok ? parseMarcador(result.data) : null;
      dataDate = date;
      paintStrip();
      if (modal.open) paintPanel();
    } catch {
      data = null;
      paintStrip();
    }
  }

  strip.addEventListener('click', () => {
    if (modal.open) return;
    paintPanel(true);
    modal.showModal();
    body.scrollTop = 0;
    void refresh();
  });
  $('marcador-close').addEventListener('click', () => modal.close());
  modal.addEventListener('click', (event) => { if (event.target === modal) modal.close(); });
  // Que Esc cierre solo esta ventana: en el menú, Esc recarga la página.
  modal.addEventListener('keydown', (event) => event.stopPropagation());

  for (const type of ['focus', 'pageshow']) window.addEventListener(type, () => void refresh());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });

  // Después de pintar el menú, nunca antes.
  return { refresh: () => { requestAnimationFrame(() => setTimeout(() => void refresh(), 0)); } };
}

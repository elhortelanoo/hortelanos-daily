// «La de todos»: la Pokédex con los combates de todos los jugadores. Los datos son los de GET /pokedex, que se
// piden al abrirla (caché por daily y día, en ranking-client.js).

import { fetchPokedex } from '../../shared/ranking-client.js';
import { formatDate, locale, t } from '../../shared/i18n.js';
import { dexAllModel } from '../dex-todos.js';
import { ui, state, app, el, button, picture, narrow, gameOf, grounded, num, onSwipe, pagerNode, searchNode, statBox } from './common.js';
import { matches, pageOf } from './album-model.js';
import { LISTS, PODIUM, rankingOf } from './ranking-model.js';
import { idsOf, myDex, namer, number, spriteOf } from './species.js';

const LIST_TEXT = {
  most: ['estadisticas.listMost', 'estadisticas.listMostNote'],
  wins: ['estadisticas.listWins', 'estadisticas.listWinsNote'],
  hard: ['estadisticas.listHard', 'estadisticas.listHardNote'],
  unused: ['estadisticas.listUnused', 'estadisticas.listUnusedNote'],
};
const PAGE = 10;
const PAGE_UNUSED = 12;

const ready = new Map(); // daily → { model, ranking, nameOf }, solo lo que se ha pedido en esta apertura
let view = null; // { game, list, page, query, picked }

export function reset() { ready.clear(); view = null; }

/** «gana 1 de cada 8»: o null, si aún no se ha abierto «La de todos» de ese daily. */
export function everyoneLine(gameId, id) {
  const mon = ready.get(gameId)?.ranking.byId.get(id);
  if (!mon || mon.unused) return null;
  return t('estadisticas.albumEveryone', { n: mon.fights, fights: num(mon.fights), odds: oddsText(mon.odds) });
}

function oddsText(o) {
  if (o.kind === 'n') return t('estadisticas.dexOdds', { n: num(o.n) });
  return t({ few: 'estadisticas.dexOddsFew', none: 'estadisticas.dexOddsNone', all: 'estadisticas.dexOddsAll', most: 'estadisticas.dexOddsMost' }[o.kind]);
}

function overallBox(o) {
  if (o.kind === 'n') return statBox(t('estadisticas.dexOneIn', { n: num(o.n) }), t('estadisticas.dexWinsIts'));
  if (o.kind === 'all' || o.kind === 'most') return statBox(t(o.kind === 'all' ? 'estadisticas.dexAllValue' : 'estadisticas.dexMostValue'), t('estadisticas.dexWinTheirs'));
  return statBox('—', oddsText(o));
}

/** «29 %». Por debajo del 10 %, con un decimal: si no, los que menos ganan saldrían todos iguales. */
const percent = (share) => new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: share > 0 && share < 0.1 ? 1 : 0 }).format(share);
const valueOf = (mon) => (view.list === 'most' ? num(mon.fights) : percent(mon.share));

function art(mon, size, className = '') {
  const path = spriteOf(mon.id);
  return path ? grounded(picture(path, size, className)) : el('span', `tod-noart ${className}`, '?');
}

function pick(id) {
  view.picked = id;
  ui.list.querySelector('.tod-detail').replaceWith(detailNode());
  for (const b of ui.list.querySelectorAll('[data-id]')) b.setAttribute('aria-pressed', String(Number(b.dataset.id) === id));
}

function monButton(className, mon) {
  const b = button(className, null, () => pick(mon.id), `mon:${mon.id}`);
  b.dataset.id = String(mon.id);
  b.setAttribute('aria-pressed', String(view.picked === mon.id));
  return b;
}

function podiumNode(list) {
  const { nameOf } = ready.get(view.game.id);
  const box = el('div', 'tod-podium');
  for (const place of [2, 1, 3]) {
    const mon = list[place - 1];
    if (!mon) continue;
    const b = monButton(`tod-step tod-step-${place}`, mon);
    const block = el('span', 'tod-block');
    block.append(el('span', 'tod-step-name', `${place}. ${nameOf(mon.id)}`), el('strong', '', valueOf(mon)));
    b.append(art(mon, narrow.matches ? 96 : 160), block);
    b.style.order = String(place === 1 ? 2 : place === 2 ? 1 : 3);
    box.append(b);
  }
  return box;
}

function rowNode(mon, place, max) {
  const { nameOf } = ready.get(view.game.id);
  const b = monButton('tod-row', mon);
  const mid = el('span', 'tod-mid');
  const line = el('span', 'tod-line');
  line.append(el('span', 'tod-name', nameOf(mon.id)), el('strong', '', valueOf(mon)));
  const bar = el('span', 'vit-bar');
  const fill = el('span');
  fill.style.width = `${max ? ((view.list === 'most' ? mon.fights : mon.share) / max) * 100 : 0}%`;
  bar.append(fill);
  mid.append(line, bar);
  b.append(el('span', 'tod-place', String(place)), art(mon, 48), mid);
  return b;
}

function unusedNode(mon) {
  const b = monButton('tod-unused', mon);
  b.append(art(mon, 80), el('span', '', number(mon.id)));
  b.setAttribute('aria-label', `${t('estadisticas.dexNumber', { id: number(mon.id) })}. ${t('estadisticas.listUnused')}`);
  return b;
}

function listNode() {
  const { ranking, nameOf } = ready.get(view.game.id);
  const full = ranking[view.list];
  const box = el('div', 'tod-list');
  const rated = view.list === 'wins' || view.list === 'hard';
  if (rated && full.length < PODIUM) { box.append(el('p', 'tod-msg', t('estadisticas.listFew'))); return box; }
  const numbered = full.map((mon, i) => ({ mon, place: i + 1 }));
  const found = numbered.filter(({ mon }) => matches(view.query, { id: mon.id, name: mon.unused ? null : nameOf(mon.id) }));
  if (view.list === 'unused') {
    if (!full.length) { box.append(el('p', 'tod-msg', t('estadisticas.listUnusedNone'))); return box; }
  } else if (!view.query) box.append(podiumNode(full));
  if (!found.length) { box.append(el('p', 'tod-msg', t('estadisticas.searchNone'))); return box; }
  const rows = view.list === 'unused' || view.query ? found : found.slice(PODIUM);
  const { page, pages, items } = pageOf(rows, view.page, view.list === 'unused' ? PAGE_UNUSED : PAGE);
  view.page = page;
  const max = view.list === 'most' ? full[0].fights : Math.max(...full.map((m) => m.share));
  const grid = el('div', view.list === 'unused' ? 'tod-silhouettes' : 'tod-rows');
  grid.append(...items.map(({ mon, place }) => (mon.unused ? unusedNode(mon) : rowNode(mon, place, max))));
  onSwipe(grid, turn);
  box.append(grid);
  if (pages > 1) box.append(pagerNode(page, pages, t('estadisticas.pageShort', { page: page + 1, pages }), turn, 'todpage'));
  return box;
}

function repaintList(focus = null) {
  ui.list.querySelector('.tod-list').replaceWith(listNode());
  if (!focus) return;
  const arrows = [...ui.list.querySelectorAll('.hof-arrow')].filter((b) => !b.disabled);
  (arrows.find((b) => b.dataset.k === focus) ?? arrows[0])?.focus({ preventScroll: true });
}

function turn(step) {
  const before = view.page;
  const inPager = document.activeElement?.classList.contains('hof-arrow');
  view.page = Math.max(0, before + step);
  repaintList(inPager ? `todpage:${step}` : null);
}

export function key(event) {
  if (!view || !ui.list.querySelector('.tod-list') || (event.key !== 'PageDown' && event.key !== 'PageUp')) return;
  event.preventDefault();
  turn(event.key === 'PageDown' ? 1 : -1);
}

function detailNode() {
  const { ranking, nameOf } = ready.get(view.game.id);
  const mon = ranking.byId.get(view.picked);
  const box = el('section', 'tod-detail');
  box.setAttribute('aria-live', 'polite');
  if (!mon) return box;
  const show = el('div', `tod-show${mon.unused ? ' is-unused' : ''}`);
  show.append(art(mon, narrow.matches ? 96 : 192));
  const text = el('div', 'tod-text');
  text.append(el('p', 'tod-number', t('estadisticas.dexNumber', { id: number(mon.id) })), el('h3', '', mon.unused ? t('estadisticas.listUnused') : nameOf(mon.id)));
  if (mon.unused) text.append(el('p', 'tod-odds', t('estadisticas.unusedOne')));
  else {
    const figures = el('div', 'tod-figures');
    figures.append(statBox(num(mon.fights), t('estadisticas.dexFightsUnit', { n: mon.fights })));
    if (mon.share !== null) figures.append(statBox(percent(mon.share), t('estadisticas.dexWonShare')));
    const places = el('ul', 'tod-places');
    places.append(el('li', '', t('estadisticas.placeMost', { n: num(mon.place.most) })));
    if (mon.place.wins) places.append(el('li', '', t('estadisticas.placeWins', { n: num(mon.place.wins) })));
    text.append(figures, places);
    if (mon.odds.kind === 'n' && mon.odds.n <= 20) {
      const dots = el('div', 'tod-dots');
      dots.setAttribute('aria-hidden', 'true'); // la frase de debajo dice lo mismo
      for (let i = 0; i < mon.odds.n; i += 1) dots.append(el('span', i ? '' : 'is-win'));
      text.append(dots);
    }
    text.append(el('p', 'tod-odds', mon.odds.kind === 'n' ? t('estadisticas.oddsWith', { n: num(mon.odds.n) }) : `${oddsText(mon.odds).charAt(0).toUpperCase()}${oddsText(mon.odds).slice(1)}.`));
  }
  const you = mon.mine ? t('estadisticas.youHad', { n: mon.mine, times: num(mon.mine), wins: num(mon.won) }) : t(mon.unused ? 'estadisticas.youNeither' : 'estadisticas.youNever');
  text.append(el('p', 'tod-you', you));
  box.append(show, text);
  return box;
}

function fill() {
  const { model, ranking } = ready.get(view.game.id);
  const since = model.since ?? '2026-12-30';
  ui.note.textContent = t('estadisticas.dexUntilYesterday', { date: formatDate(new Date(`${since}T12:00:00`), { day: 'numeric', month: 'long', year: 'numeric' }) });
  if (model.empty) { message('estadisticas.dexEmpty'); return; }
  const first = (list) => ranking[list][0]?.id ?? null;
  view.picked ??= first(view.list);

  const filters = el('div', 'tod-filters strip');
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', t('estadisticas.lists'));
  const hint = el('p', 'tod-hint', t(LIST_TEXT[view.list][1]));
  for (const list of LISTS) {
    const b = button('tod-filter', t(LIST_TEXT[list][0]), () => {
      Object.assign(view, { list, page: 0, picked: first(list) ?? view.picked });
      for (const x of filters.children) x.setAttribute('aria-pressed', String(x === b));
      hint.textContent = t(LIST_TEXT[list][1]);
      repaintList();
      pick(view.picked);
    }, `list:${list}`);
    b.dataset.list = list;
    b.setAttribute('aria-pressed', String(list === view.list));
    filters.append(b);
  }
  const tools = el('div', 'tod-tools');
  tools.append(filters);
  if (!narrow.matches) tools.append(searchNode('tod-search', view.query, (q) => { Object.assign(view, { query: q, page: 0 }); repaintList(); }));
  const main = el('div', 'tod-main');
  main.append(tools, hint, listNode());
  const stats = el('div', 'tod-stats');
  stats.append(statBox(num(model.fights), t('estadisticas.dexFightsUnit', { n: model.fights })), statBox(num(model.pokemon), t('estadisticas.dexDistinct')), overallBox(model.odds));
  const side = el('div', 'tod-side');
  side.append(stats, detailNode());
  const box = el('div', 'tod');
  box.append(main, side);
  ui.list.replaceChildren(box);
}

function message(key, retry = false) {
  const box = el('div', 'hof-message');
  box.append(el('p', 'hof-empty', t(key)));
  if (retry) box.append(button('hof-button', t('estadisticas.dexRetry'), () => app.render(), 'retry'));
  ui.list.replaceChildren(box);
}

export function paint() {
  const game = gameOf(state.tab);
  if (view?.game.id !== game.id) view = { game, list: view?.list ?? 'most', page: 0, query: '', picked: null };
  if (ready.has(game.id)) { fill(); return; }
  message('estadisticas.loading');
  const { seq } = state;
  void fetchPokedex(game.id).catch(() => ({ ok: false })).then((res) => {
    if (seq !== state.seq) return; // ya se ha pintado otra cosa
    const { entries } = myDex(game).dex;
    const model = res.ok ? dexAllModel(res.data, entries) : null;
    if (!model) { message(res.error === 'network' || res.error === 'timeout' ? 'estadisticas.dexOffline' : 'estadisticas.dexUnavailable', true); return; }
    ready.set(game.id, { model, ranking: rankingOf(res.data, entries, idsOf(game)), nameOf: namer(game) });
    fill();
  });
}

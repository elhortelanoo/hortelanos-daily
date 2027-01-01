// Sección «Estadísticas»: la pizarra. «Las tuyas» se calculan al abrir con lo guardado aquí (runner/personal-stats.js),
// sin red y solo con victorias; «Las de todos» salen del marcador.

import { personalStats, statsBlocks } from '../../runner/personal-stats.js';
import { trainerPicFor } from '../../runner/trainer-pics.js';
import { today } from '../../runner/daily.js';
import { fetchMarcador } from '../../shared/ranking-client.js';
import { allTimeRows, MIN_FIGHTS, parseMarcador } from '../../shared/marcador-texto.js';
import { t } from '../../shared/i18n.js';
import { ui, state, app, el, button, picture, gameOf, grounded, num, rivalName, spriteNode, statBox, sentenceDate } from './common.js';
import { nice } from './species.js';
import { monthOf, monthRange, shiftMonth, winDays } from './calendar-model.js';

// El color de cada daily, por su puesto en el catálogo: uno nuevo coge el siguiente.
const COLORS = ['#ffc46b', '#ff9d8f', '#9fd8ff', '#ffe27a', '#b9f0a0', '#d9b8ff', '#8fe8d8', '#ffb3dc'];
const colorOf = (id) => COLORS[state.games.findIndex((g) => g.id === id) % COLORS.length];

let mine = null; // { model, days, range }, calculado una vez por apertura
let view = { game: null, month: null, day: null };

export function reset() { mine = null; view = { game: null, month: null, day: null }; }

function load() {
  if (!mine) {
    const games = state.games.map((g) => ({ ...g, ...state.data[g.id] }));
    const days = winDays(games);
    mine = { model: personalStats(games, { today: today() }), days, range: monthRange(days, today()) };
  }
  return mine;
}

const board = (...children) => { const box = el('div', 'piz'); box.append(...children); return box; };
const trainer = (game, size) => {
  const pic = trainerPicFor(game.id);
  return pic ? grounded(picture(pic, size, 'piz-trainer')) : el('span', 'piz-trainer');
};

function pickGame(id) {
  Object.assign(view, { game: id, day: null });
  app.render();
}

function barsNode(model) {
  const box = el('div', 'piz-bars');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', t('estadisticas.barsLabel'));
  const max = Math.max(1, ...model.games.map((g) => g.wins));
  for (const g of model.games) {
    const game = gameOf(g.id);
    const b = button(`piz-col${view.game && view.game !== g.id ? ' is-off' : ''}`, null, () => pickGame(view.game === g.id ? null : g.id), `bar:${g.id}`);
    b.dataset.game = g.id;
    b.style.setProperty('--tone', colorOf(g.id));
    b.style.setProperty('--part', String(g.wins / max));
    b.setAttribute('aria-pressed', String(view.game === g.id));
    b.setAttribute('aria-label', `${rivalName(game)}: ${t('estadisticas.wins', { n: g.wins })}`);
    b.append(el('strong', '', num(g.wins)), trainer(game, 96), el('span', 'piz-bar'), el('span', 'piz-name', rivalName(game)));
    box.append(b);
  }
  return box;
}

function calendarNode() {
  const { days, range } = load();
  view.month ??= range.latest; // el último mes con victorias: el día 1 no se abre en blanco
  const month = monthOf(days, view.month, view.game);
  const box = el('section', 'piz-cal');
  box.setAttribute('aria-label', t('estadisticas.calendar'));
  const head = el('div', 'piz-cal-head');
  const arrow = (step, sign, label) => {
    const b = button('piz-arrow', sign, () => { Object.assign(view, { month: shiftMonth(view.month, step), day: null }); repaintCalendar(`month:${step}`); }, `month:${step}`);
    b.setAttribute('aria-label', t(label));
    b.disabled = step < 0 ? view.month <= range.first : view.month >= range.last;
    return b;
  };
  const name = el('h3', '', sentenceDate(`${view.month}-01`, { month: 'long', year: 'numeric' }).replace(' de ', ' ')); // i18n-ok: «diciembre de 2026» sin el «de»
  name.setAttribute('aria-live', 'polite');
  head.append(arrow(-1, '←', 'estadisticas.monthPrev'), name, arrow(1, '→', 'estadisticas.monthNext'));
  const grid = el('div', 'piz-days');
  for (const letter of t('estadisticas.weekdays').split(' ')) { const s = el('span', 'piz-weekday', letter); s.setAttribute('aria-hidden', 'true'); grid.append(s); }
  month.days.forEach((d, i) => {
    // Un día sin victoria es igual se perdiera o no se jugara: solo el número.
    const cell = d.games.length ? button('piz-day is-won', null, () => { view.day = view.day === d.date ? null : d.date; repaintCalendar(`day:${d.date}`); }, `day:${d.date}`) : el('span', 'piz-day');
    if (!i) cell.style.gridColumnStart = String(month.offset + 1);
    cell.append(el('span', '', String(d.day)));
    if (d.games.length) {
      const dots = el('span', 'piz-dots');
      for (const id of d.games) { const s = el('span'); s.style.background = colorOf(id); dots.append(s); }
      cell.append(dots);
      cell.setAttribute('aria-pressed', String(view.day === d.date));
      cell.setAttribute('aria-label', dayText(d));
    }
    grid.append(cell);
  });
  const legend = el('ul', 'piz-legend');
  for (const g of state.games) {
    const item = el('li', '', rivalName(g));
    item.style.setProperty('--tone', colorOf(g.id));
    legend.append(item);
  }
  const day = month.days.find((d) => d.date === view.day);
  const text = el('p', 'piz-cal-text', day ? dayText(day) : month.wins ? t('estadisticas.monthWins', { n: month.wins, v: num(month.wins) }) : t('estadisticas.monthNone'));
  text.setAttribute('role', 'status');
  box.append(head, grid, legend, text);
  return box;
}

const dayText = (d) => t('estadisticas.dayWins', { date: sentenceDate(d.date, { day: 'numeric', month: 'long' }), names: d.games.map((id) => rivalName(gameOf(id))).join(', ') });

function repaintCalendar(focus) {
  ui.list.querySelector('.piz-cal').replaceWith(calendarNode());
  const all = [...ui.list.querySelectorAll('.piz-cal button')].filter((b) => !b.disabled);
  (all.find((b) => b.dataset.k === focus) ?? all[0])?.focus({ preventScroll: true });
}

function figuresNode(tiles) {
  const box = el('div', 'piz-figures');
  for (const tile of tiles) box.append(statBox(tile.value, tile.label));
  return box;
}

function monsNode(mons) {
  const box = el('section', 'piz-mons');
  box.append(el('h3', '', t('estadisticas.topMons')));
  const list = el('ol');
  for (const mon of mons) {
    const item = el('li');
    const sprite = spriteNode({ species: mon.name, sprite: mon.sprite });
    if (sprite.tagName === 'IMG') sprite.alt = ''; // el nombre va escrito al lado
    const text = el('div', 'piz-mon');
    const line = el('p');
    line.append(el('span', '', nice(mon.name)), el('strong', '', mon.count));
    const bar = el('span', 'vit-bar');
    const fill = el('span');
    fill.style.width = `${(mon.wins / mons[0].wins) * 100}%`;
    bar.append(fill);
    text.append(line, bar);
    item.append(sprite, text);
    list.append(item);
  }
  box.append(list);
  return box;
}

function paintMine() {
  const { model } = load();
  const blocks = statsBlocks(model, { gameId: view.game, date: (d) => sentenceDate(d) });
  const block = blocks.at(-1); // el del daily elegido o, si no hay, el de todos
  if (!model.total.wins) { ui.list.replaceChildren(board(el('p', 'piz-empty', block.empty))); return; }
  const wins = view.game ? model.games.find((g) => g.id === view.game).wins : model.total.wins;
  const left = el('div', 'piz-left');
  const head = el('div', 'piz-head');
  const total = el('p', 'piz-total');
  total.setAttribute('aria-live', 'polite');
  total.append(el('strong', '', num(wins)), ' ', el('span', '', view.game ? t('estadisticas.winsVs', { n: wins, boss: rivalName(gameOf(view.game)) }) : t('estadisticas.winsLabel', { n: wins })));
  const all = button('piz-all', t('estadisticas.allDailies'), () => pickGame(null), 'bar:');
  all.setAttribute('aria-pressed', String(!view.game));
  head.append(total, all);
  left.append(head, barsNode(model));
  const box = board(left, calendarNode());
  if (block.empty) box.append(el('p', 'piz-empty', block.empty));
  else {
    const figures = block.tiles.slice(1); // la primera son las victorias, que ya están arriba en grande
    if (figures.length) box.append(figuresNode(figures));
    if (block.mons.length) box.append(monsNode(block.mons));
  }
  ui.list.replaceChildren(box);
  const since = model.since ? t('estadisticas.sinceStarted', { date: sentenceDate(model.since) }) : t('estadisticas.sinceSaved');
  ui.note.textContent = t('estadisticas.totalsNote', { since });
}

// ——— Las de todos ———

function everyoneNode(all) {
  const { rivals, players, fights } = all.total;
  const score = el('div', 'piz-score');
  const side = (n, label, className) => { const s = el('p', className); s.append(el('strong', '', num(n)), el('span', '', label)); return s; };
  score.append(side(rivals, t('marcador.ladoRivales', { n: rivals }), 'is-rivals'), el('span', 'piz-dash', '–'), side(players, t('marcador.ladoJugadores', { n: players }), 'is-players'));
  const odds = players ? Math.round(fights / players) : 0;
  const rows = el('div', 'piz-rows');
  for (const g of state.games) {
    const c = all.games[g.id];
    if (!c) continue;
    const row = el('div', 'piz-row');
    const text = el('div', 'piz-row-text');
    const line = el('p');
    const rival = el('span', '', `${rivalName(g)} `);
    rival.append(el('strong', 'is-rivals', num(c.rivals)));
    const won = el('strong', 'is-players', num(c.players));
    won.setAttribute('aria-label', `${t('marcador.ladoJugadores', { n: c.players })}: ${num(c.players)}`);
    line.append(rival, won);
    const bar = el('div', 'piz-versus');
    for (const [n, className] of [[c.rivals, 'is-rivals'], [c.players, 'is-players']]) { const s = el('span', className); s.style.flexGrow = String(n); if (n) bar.append(s); }
    text.append(line, bar);
    row.append(trainer(g, 96), text);
    rows.append(row);
  }
  const box = el('div', 'piz piz-everyone');
  box.append(score);
  if (fights >= MIN_FIGHTS && odds >= 2) box.append(el('p', 'piz-odds', t('estadisticas.playersWin', { n: num(odds) })));
  box.append(rows);
  // Las mismas frases que el marcador; el total ya está arriba en grande.
  const facts = allTimeRows(all, state.games.map((g) => g.id), (id) => rivalName(gameOf(id))).filter((r) => r.key !== 'total');
  if (facts.length) box.append(figuresNode(facts));
  return box;
}

function paintEveryone() {
  const { seq } = state;
  ui.list.replaceChildren(board(el('p', 'piz-empty', t('estadisticas.loading'))));
  void fetchMarcador(today()).catch(() => ({ ok: false })).then((res) => {
    if (seq !== state.seq) return; // ya se ha pintado otra cosa
    const all = res.ok ? parseMarcador(res.data)?.allTime : null;
    if (all?.total.fights) { ui.list.replaceChildren(everyoneNode(all)); return; }
    const box = board(el('p', 'piz-empty', t(all ? 'estadisticas.everyoneEmpty' : 'estadisticas.everyoneError')));
    if (!all) box.append(button('hof-button', t('estadisticas.dexRetry'), () => app.render(), 'retry'));
    ui.list.replaceChildren(box);
  });
}

export const paint = () => (state.all.stats ? paintEveryone() : paintMine());

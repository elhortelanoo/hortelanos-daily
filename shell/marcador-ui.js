// El marcador del día en el menú: la tira que ocupa el hueco de la frase de arriba y su panel, con
// «Tú contra Horte». Sin datos (sin red, servidor antiguo o respuesta rara) no sale nada y queda la frase.
// Los textos y las cuentas, en shared/marcador-texto.js y shared/versus.js. Aquí no se guarda nada.

import { fetchHorte, fetchMarcador, loadInstagram } from '../shared/ranking-client.js';
import { afterFight, allTimeRows, extremesOf, factsOf, gamePhrase, parseMarcador, stripText } from '../shared/marcador-texto.js';
import { HORTE_HANDLE, mineFromDay, renderVersus, versusOf, withNumbers } from '../shared/versus.js';
import { dayOf } from '../runner/history.js';
import { trainerPicFor } from '../runner/trainer-pics.js';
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

/** Una frase, con sus cifras en la letra de los números. */
function phraseOf(className, text) {
  const p = el('p', className);
  p.append(...withNumbers(text));
  return p;
}

/** «312 – 28», con cada lado en su color. Quien no los ve oye de quién es cada número. */
function score({ rivals, players }, className = '') {
  const p = el('p', `marcador-score ${className}`.trim());
  const side = (who, n, label) => {
    const node = el('span', `marcador-${who}`);
    const text = formatNumber(n);
    node.append(el('span', `marcador-n${text.length > 4 ? ' is-long' : ''}`, text), el('span', 'marcador-side', ` ${label}`));
    return node;
  };
  p.append(side('rivals', rivals, t('marcador.ladoRivales', { n: rivals })), el('span', 'marcador-dash', ' – '), side('players', players, t('marcador.ladoJugadores', { n: players })));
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

/** Lista de «nombre · valor». */
function rows(entries) {
  const list = el('dl', 'marcador-rows');
  for (const { key, label, value } of entries) {
    const item = el('div');
    item.dataset.row = key;
    const dd = el('dd');
    dd.append(value);
    item.append(el('dt', '', label), dd);
    list.append(item);
  }
  return list;
}

function section(title, className = '') {
  const node = el('section', `marcador-section ${className}`.trim());
  const head = el('header', 'marcador-head');
  head.append(el('h3', '', title));
  node.append(head);
  return node;
}

/**
 * @param {{ catalog: () => object[], nameOf: (game: object) => string }} deps
 *   `catalog`: los dailies del menú, en su orden.
 */
export function initMarcador({ catalog, nameOf }) {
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

  // «CINTIA» en el catálogo; aquí, «Cintia».
  const nice = (game) => {
    const name = String(nameOf(game));
    return name === name.toUpperCase() ? name.charAt(0) + name.slice(1).toLowerCase() : name;
  };

  function todaySection() {
    const node = section(t('marcador.totalHoy'), 'marcador-today');
    const total = data.today;
    if (total.fighting) node.querySelector('header').append(phraseOf('marcador-live', t('marcador.peleando', { v: formatNumber(total.fighting) })));
    if (!total.fights) {
      node.append(el('p', 'marcador-empty', t('marcador.nadieHoy')));
      return node;
    }
    node.append(score(total, 'is-big'), bar(total));
    const list = el('ul', 'marcador-facts');
    for (const { key, value, label } of factsOf(total, data.games)) {
      const item = el('li');
      item.dataset.fact = key;
      item.append(el('strong', '', value), ' ', el('span', '', label));
      list.append(item);
    }
    node.append(list);
    return node;
  }

  function dailySection(games) {
    const node = section(t('marcador.porDaily'), 'marcador-dailies');
    const grid = el('div', 'marcador-games');
    const { hardest, easiest } = extremesOf(data.games, games.map((g) => g.id));
    for (const game of games) {
      const counts = data.games[game.id];
      if (!counts) continue;
      const item = el('article', 'marcador-game');
      item.dataset.game = game.id;
      const pic = trainerPicFor(game.id);
      if (game.id === hardest) {
        item.classList.add('is-hardest');
        item.append(el('p', 'marcador-tag', t('marcador.hueso')));
      }
      if (pic) {
        const img = el('img', 'marcador-trainer');
        img.alt = '';
        img.width = 64;
        img.height = 64;
        img.src = new URL(pic, new URL('../runner/', import.meta.url)).href;
        img.addEventListener('error', () => img.remove());
        item.append(img);
      }
      item.append(el('h4', '', nice(game)));
      if (counts.fights) item.append(score(counts), bar(counts));
      const phrase = gamePhrase(counts, { easiest: game.id === easiest });
      if (phrase) item.append(phraseOf('marcador-phrase', phrase));
      grid.append(item);
    }
    node.append(grid);
    return node;
  }

  function allTimeSection(games) {
    const names = Object.fromEntries(games.map((g) => [g.id, nice(g)]));
    const list = allTimeRows(data.allTime, games.map((g) => g.id), (id) => names[id]);
    if (!list.length) return null;
    const node = section(t('marcador.historico'), 'marcador-alltime');
    node.append(rows(list));
    return node;
  }

  function chillSection() {
    const chill = data.chill;
    const day = chill?.today?.fights ? chill.today : null;
    const all = chill?.allTime?.total.fights ? chill.allTime.total : null;
    if (!day && !all) return null;
    const node = section(t('marcador.chill'), 'marcador-chill');
    node.append(rows([
      day && { key: 'today', label: t('marcador.chillHoy'), value: score(day) },
      all && { key: 'all', label: t('marcador.chillTotal'), value: score(all) },
    ].filter(Boolean)), el('p', 'marcador-note', t('marcador.chillNota')));
    return node;
  }

  /** Los dailies de hoy ya terminados en modo daily, el último primero: [{ game, mine, at }]. */
  async function finishedToday(games, date) {
    const list = gamesFromCatalog(games);
    const progress = await createProgressStore({ disk: isDesktop() ? { load: loadPlayerStats, save: savePlayerStats } : null }).readAll(list);
    return games.map((game) => {
      const day = dayOf(progress[game.manifest?.id]?.history, date);
      const mine = mineFromDay(day);
      return mine && { game, mine, at: Number(day.at) || 0 };
    }).filter(Boolean).sort((a, b) => b.at - a.at);
  }

  /** «Después de pelear» y «Tú contra Horte»: una caja, y si hay varios dailies, botones para elegir cuál. */
  async function paintMine(after, box, games, date) {
    const seq = ++versusSeq;
    const done = await finishedToday(games, date);
    if (seq !== versusSeq) return;
    const last = done.map(({ game, mine }) => afterFight({ won: mine.result === 'won', boss: nice(game), counts: data?.games[game.id] })).find(Boolean);
    if (last) {
      const node = section(t('marcador.trasTitulo'), 'marcador-after');
      node.append(phraseOf('marcador-after-title', last.title), phraseOf('marcador-after-text', last.text));
      after.replaceChildren(node);
    }
    const handle = loadInstagram();
    if (handle === HORTE_HANDLE) return;
    const found = (await Promise.all(done.map(async ({ game, mine }) => {
      const horte = await fetchHorte(game.id, date);
      const vm = horte.ok ? versusOf({ mine, horte: horte.data, handle, today: date }) : null;
      return vm && { game, vm };
    }))).filter(Boolean);
    if (seq !== versusSeq || !found.length) return;
    const holder = el('div');
    const show = ({ game, vm }) => {
      holder.dataset.game = game.id;
      renderVersus(holder, vm, { when: t('marcador.vsCuando', { boss: nice(game) }) });
      for (const b of box.querySelectorAll('.marcador-pick')) b.setAttribute('aria-pressed', String(b.dataset.pick === game.id));
    };
    box.replaceChildren(holder);
    if (found.length > 1) {
      const picks = el('div', 'marcador-picks');
      for (const one of found) {
        const button = el('button', 'marcador-pick', nice(one.game));
        button.type = 'button';
        button.dataset.pick = one.game.id;
        button.addEventListener('click', () => show(one));
        picks.append(button);
      }
      box.append(picks);
    }
    // Primero el último que se pueda ver ya.
    show(found.find(({ vm }) => vm.published) ?? found[0]);
  }

  function paintPanel(force = false) {
    if (!data) return;
    const games = catalog();
    const state = JSON.stringify([dataDate, data]);
    if (!force && state === painted) return;
    painted = state;
    const after = el('div', 'marcador-after-box');
    const versus = el('div', 'marcador-versus');
    versus.id = 'marcador-versus';
    const left = el('div', 'marcador-col');
    left.append(todaySection(), dailySection(games));
    const right = el('div', 'marcador-col');
    right.append(...[after, versus, allTimeSection(games), chillSection()].filter(Boolean));
    body.replaceChildren(left, right);
    paintMine(after, versus, games, dataDate).catch(() => {});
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

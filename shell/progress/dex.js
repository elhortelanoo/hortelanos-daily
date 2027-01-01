// Sección «Pokédex»: lo que te ha salido a ti y lo de todos los jugadores.
import { dexFor, streaksFor, withPendingDay } from '../../runner/daily-dex.js';
import { today, currentStreaks } from '../../runner/daily.js';
import { frontSpriteFor } from '../../runner/sprite-variant.js';
import { namesTableFor, speciesNameEs } from '../../runner/names-es.js';
import { NAMES_EN } from '../../runner/names-en-data.js';
import { fetchPokedex } from '../../shared/ranking-client.js';
import { formatDate, t } from '../../shared/i18n.js';
import { dexAllModel } from '../dex-todos.js';
import { ui, state, app, el, gameOf, num, rivalName, spriteUrl, statBox, prettyDate, shortFmt, sentenceDate, sinceText } from './common.js';


function renderDex(game) {
  const data = state.data[game.id];
  // Un combate empezado y sin cerrar (abandonado, aún sin volver a entrar en el daily) cuenta aquí
  // como día jugado con su equipo, sin resultado. Solo para mostrar: no se escribe nada.
  const shown = withPendingDay(data.history, data.stats);
  const dex = dexFor(shown.history, game.manifest);
  const best = streaksFor(shown.history, today());
  // La racha actual sale de los contadores, igual que en la pantalla principal del daily; la mejor
  // racha, del historial (cuenta desde su primer día).
  const now = shown.stats ? currentStreaks(shown.stats, today()) : { dayStreak: 0, winStreak: 0 };
  const openNote = shown.provisional ? ` ${t('estadisticas.dexOpen', { date: sentenceDate(shown.provisional) })}` : '';
  ui.note.textContent = `${t('estadisticas.dexNote', { since: sinceText(dex.since ?? best.since) })}${openNote}`;
    ui.list.replaceChildren();
  if (state.all.dex) { // lo de todos: sin la nota de tu historial
    ui.note.textContent = '';
    ui.list.append(dexAllPanel(game, dex.entries));
    return;
  }
  const sinceDate = best.since ? prettyDate(best.since, shortFmt) : null;
  const stats = el('div', 'hof-stats');
  stats.append(
    statBox(now.dayStreak, t('estadisticas.dayStreak')),
    statBox(best.bestDay, sinceDate ? t('estadisticas.bestDayStreakSince', { date: sinceDate }) : t('estadisticas.bestDayStreak')),
    statBox(now.winStreak, t('estadisticas.winStreak')),
    statBox(best.bestWin, sinceDate ? t('estadisticas.bestWinStreakSince', { date: sinceDate }) : t('estadisticas.bestWinStreak')),
  );
  ui.list.append(stats);
  if (!dex.entries.length) {
    ui.list.append(el('p', 'hof-empty', t('estadisticas.noTeams', { name: game.name })));
    return;
  }
  ui.list.append(el('p', 'hof-dex-summary', t('estadisticas.dexSummary', { seen: dex.seen, wonWith: dex.wonWith, days: dex.daysWithTeam })));
  const grid = el('div', 'hof-dex');
  for (const e of dex.entries) {
    const card = el('div', `hof-dex-card${e.wins ? '' : ' hof-dex-card-nowin'}`);
    card.title = e.wins ? t('estadisticas.wonWith', { name: e.name, n: e.wins }) : t('estadisticas.neverWon', { name: e.name });
    if (e.sprite) {
      const img = el('img', 'hof-dex-sprite');
      img.src = spriteUrl(e.sprite);
      img.alt = '';
      img.width = 64;
      img.height = 64;
      card.append(img);
    }
    card.append(el('span', 'hof-dex-num', t('estadisticas.dexNumber', { id: String(e.id).padStart(3, '0') })));
    card.append(el('span', 'hof-dex-name', e.name || `#${e.id}`));
    const counts = el('span', 'hof-dex-counts');
    counts.append(el('span', '', `×${e.days}`), el('span', e.wins ? 'hof-dex-wins' : 'hof-dex-nowins', `★${e.wins}`));
    card.append(counts);
    grid.append(card);
  }
  ui.list.append(grid);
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

// El nombre sale de la tabla del daily; cada una solo trae las especies de su pool, así que si falta
// se mira en las de los otros y, al final, en el inglés (en los Pokémon coincide con el español).
function dexAllNames(game) {
  const tables = [game, ...state.games.filter((g) => g.id !== game.id)]
    .map((g) => namesTableFor({ reader: 'steven-archive', game: g.id }));
  return (id) => {
    const name = tables.map((table) => speciesNameEs(table, id)).find(Boolean);
    const en = NAMES_EN.species[id]; // «Garchomp» aunque la tabla traiga «GARCHOMP»
    if (name && en && name.toUpperCase() === en.toUpperCase()) return en;
    return name ?? en ?? `#${id}`;
  };
}

function dexAllCard(mon, nameOf, top) {
  const card = el('div', `hof-dexall-card${top ? ' hof-dexall-top' : ''}`);
  const name = nameOf(mon.id);
  const sprite = frontSpriteFor('steven-archive', { id: mon.id, personality: null, otId: null, shiny: null }, 'expansion-8fb02c6');
  if (sprite) {
    const img = el('img', 'hof-dexall-sprite');
    img.loading = 'lazy'; // antes que src: hay 180 y más
    img.alt = '';
    img.width = 96;
    img.height = 96;
    img.src = spriteUrl(sprite.path);
    card.append(img);
  } else {
    card.append(el('span', 'hof-dexall-sprite hof-dexall-nosprite', '?'));
  }
  card.append(
    el('span', 'hof-dexall-name', name),
    el('span', 'hof-dexall-fights', num(mon.fights)),
    el('span', 'hof-dexall-unit', t('estadisticas.dexFightsUnit', { n: mon.fights })),
    el('span', 'hof-dexall-odds', oddsText(mon.odds)),
    el('span', 'hof-dexall-mine', t('estadisticas.dexMine', { n: num(mon.mine) })),
  );
  return card;
}

function fillDexAll(panel, game, model) {
  const since = model.since ?? '2026-12-30';
  const foot = el('p', 'hof-dexall-foot', t('estadisticas.dexUntilYesterday', { date: formatDate(new Date(`${since}T12:00:00`), { day: 'numeric', month: 'long', year: 'numeric' }) }));
  if (model.empty) {
    panel.replaceChildren(el('p', 'hof-dexall-msg', t('estadisticas.dexEmpty')), foot);
    return;
  }
  const stats = el('div', 'hof-dexall-stats');
  stats.append(
    statBox(num(model.fights), t('estadisticas.dexFightsVs', { n: model.fights, boss: rivalName(game) })),
    statBox(num(model.pokemon), t('estadisticas.dexDistinct')),
    overallBox(model.odds),
  );
  const grid = el('div', 'hof-dexall-grid');
  const nameOf = dexAllNames(game);
  model.species.forEach((mon, i) => grid.append(dexAllCard(mon, nameOf, i === 0)));
  panel.replaceChildren(stats, grid, foot);
}

/** El panel de «Todos»: se pide al abrirlo (caché por daily y día, en ranking-client.js). */
function dexAllPanel(game, myEntries) {
  const panel = el('div', 'hof-dexall');
  panel.setAttribute('role', 'tabpanel');
  const message = (key) => el('p', 'hof-dexall-msg', t(key));
  panel.append(message('estadisticas.loading'));
  const seq = state.seq;
  void fetchPokedex(game.id).catch(() => ({ ok: false })).then((res) => {
    if (seq !== state.seq) return; // ya se ha pintado otra cosa
    const model = res.ok ? dexAllModel(res.data, myEntries) : null;
    if (model) { fillDexAll(panel, game, model); return; }
    const retry = el('button', 'hof-button', t('estadisticas.dexRetry'));
    retry.type = 'button';
    retry.addEventListener('click', () => app.render());
    panel.replaceChildren(message(res.error === 'network' || res.error === 'timeout' ? 'estadisticas.dexOffline' : 'estadisticas.dexUnavailable'), retry);
  });
  return panel;
}

export const paint = () => renderDex(gameOf(state.tab));

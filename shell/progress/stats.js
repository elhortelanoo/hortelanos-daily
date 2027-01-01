// Sección «Estadísticas»: cifras y listas, calculadas al abrir (runner/personal-stats.js).
import { personalStats, statsBlocks } from '../../runner/personal-stats.js';
import { today } from '../../runner/daily.js';
import { t } from '../../shared/i18n.js';
import { ui, state, el, gameOf, spriteNode, statBox, prettyDate, shortFmt, sentenceDate } from './common.js';

function renderStats(game) {
  const model = personalStats(state.games.map((g) => ({ ...g, ...state.data[g.id] })), { today: today() });
  ui.note.textContent = ''; // la nota va al final de la lista: en el móvil deja sitio a las cifras
    ui.list.replaceChildren();
  for (const block of statsBlocks(model, { gameId: game?.id, date: (d) => prettyDate(d, shortFmt) })) {
    const section = el('section', 'hof-pstats-block');
    if (block.title) section.append(el('h3', 'hof-pstats-title', block.title));
    if (block.empty) {
      section.append(el('p', 'hof-pstats-empty', block.empty));
    } else {
      const tiles = el('div', 'hof-pstats');
      for (const t of block.tiles) tiles.append(statBox(t.value, t.label));
      section.append(tiles);
      if (block.mons.length) {
        section.append(el('h4', 'hof-pstats-sub', t('estadisticas.topMons')));
        const list = el('ol', 'hof-pstats-mons');
        for (const mon of block.mons) {
          const item = el('li', 'hof-pstats-mon');
          const sprite = spriteNode({ species: mon.name, sprite: mon.sprite });
          if (sprite.tagName === 'IMG') sprite.alt = ''; // el nombre va escrito al lado
          item.append(sprite, el('span', 'hof-pstats-name', mon.name), el('span', 'hof-pstats-count', mon.count));
          list.append(item);
        }
        section.append(list);
      }
    }
    ui.list.append(section);
  }
  if (!model.total.wins) return;
  const since = model.since ? t('estadisticas.sinceStarted', { date: sentenceDate(model.since) }) : t('estadisticas.sinceSaved');
  ui.list.append(el('p', 'hof-pstats-empty', t('estadisticas.totalsNote', { since })));
}

export const paint = () => renderStats(gameOf(state.tab));

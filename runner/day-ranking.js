// El ranking en la portada de la pantalla de juego: «Hoy» e «Histórico», cada uno con sus dos vistas.
// runner/app.js solo carga este módulo (y con él las listas y su CSS) cuando se abre el panel.
import { t } from '../shared/i18n.js';
import { createSortSwitch, loadAllTimeRankingInto, loadRankingInto } from '../shared/ranking-ui.js';

const views = new WeakMap();

function loadStyles() {
  return new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('../shared/ranking.css', import.meta.url).href;
    link.onload = link.onerror = () => resolve();
    document.head.append(link);
  });
}

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

async function build(root, { gameId, name, date }) {
  await loadStyles();
  let tab = 'today';
  let request = 0;

  const board = element('div', 'ranking-board');
  board.id = 'day-ranking-board';
  const status = element('p', 'ranking-status');
  status.setAttribute('role', 'status');

  const refresh = async () => {
    const id = ++request;
    const sort = views.get(root).sorts.value;
    const isCurrent = () => id === request;
    const options = { sort, isCurrent, profiles: false };
    const title = (key) => t(key, { name: name() });
    const result = tab === 'all'
      ? await loadAllTimeRankingInto(board, status, gameId, { ...options, modalTitle: title('shell.tituloHistorico') })
      : await loadRankingInto(board, status, gameId, date(), { ...options, modalTitle: title('shell.tituloHoy') });
    if (result?.disabled && isCurrent()) {
      board.replaceChildren();
      status.textContent = t('ranking.offline');
    }
  };

  const sorts = createSortSwitch({ controls: board.id, onChange: () => void refresh() });

  const tabs = element('div', 'ranking-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', t('shell.tipoRanking'));
  const buttons = [['today', 'shell.hoy'], ['all', 'shell.historico']].map(([value, key]) => {
    const button = element('button', 'ranking-tab', t(key));
    button.type = 'button';
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', board.id);
    button.dataset.rankTab = value;
    button.addEventListener('click', () => {
      if (value === tab) return;
      tab = value;
      paint();
      void refresh();
    });
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      event.stopPropagation();
      const other = buttons.find((b) => b !== button);
      other.focus();
      other.click();
    });
    return button;
  });
  function paint() {
    for (const button of buttons) {
      const active = button.dataset.rankTab === tab;
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    }
    sorts.set(sorts.value, tab);
  }
  tabs.append(...buttons);
  paint();

  const body = element('div', 'day-ranking-body');
  body.append(tabs, sorts.element, status, board);
  root.append(body);

  // Tras un combate se vuelve a la portada sin recargar: la lista abierta se pone al día.
  const app = root.closest('.app');
  new MutationObserver(() => {
    if (root.open && app.dataset.state === 'title') void refresh();
  }).observe(app, { attributes: true, attributeFilter: ['data-state'] });

  return { sorts, refresh };
}

/** `name` y `date` son funciones: el nombre llega con el pack y el día puede cambiar con la página abierta. */
export async function showDayRanking(root, options) {
  let view = views.get(root);
  if (!view) {
    view = { pending: null };
    views.set(root, view);
    view.pending = build(root, options).then((built) => Object.assign(view, built));
  }
  await view.pending;
  await view.refresh();
}

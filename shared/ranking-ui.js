import { createBadges } from './badges.js';
import { lang, locale, t } from './i18n.js';
import {
  clearInstagram,
  fetchAllTimeRanking,
  fetchRanking,
  formatInstagram,
  identityErrorMessage,
  identityErrorNeedsContact,
  SUPPORT_DM_URL,
  SUPPORT_HANDLE,
  loadInstagram,
  loadInstagramDeclined,
  normalizeInstagram,
  rankingEnabled,
  saveInstagram,
  setIdentity,
  setInstagramDeclined,
  submitWin,
} from './ranking-client.js';
import { createAvatar, openExternalLink, openPlayerModal } from './player-modal.js';

const PREVIEW_LIMIT = 5;

/**
 * Writes a status line. When `error` is one where the player should contact us (blocked @),
 * a link opens a direct message to the support account on Instagram.
 * With `onWhy`, an @ registered (or moved) elsewhere also gets a «¿Por qué pasa esto?» button that calls it.
 */
export function setStatusText(el, text, error = '', { onWhy = null } = {}) {
  if (!el) return;
  el.replaceChildren(document.createTextNode(text));
  if (onWhy && (error === 'instagram_taken' || error === 'identity_transferred')) {
    const why = document.createElement('button');
    why.type = 'button';
    why.className = 'support-link why-link';
    why.textContent = t('shell.ayudaPorQue');
    why.addEventListener('click', () => onWhy());
    el.append(' ', why);
  }
  if (!identityErrorNeedsContact(error)) return;
  const link = document.createElement('a');
  link.className = 'support-link';
  link.href = SUPPORT_DM_URL;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = t('ranking.supportLink', { handle: SUPPORT_HANDLE });
  link.addEventListener('click', (event) => {
    event.preventDefault();
    void openExternalLink(SUPPORT_DM_URL);
  });
  el.append(' ', link);
}

function formatWonAt(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    // En español, la del navegador, como siempre.
    return d.toLocaleTimeString(lang() === 'es' ? undefined : locale(), { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/** Turnos de una fila en la vista «Más rápidos», o null si no se guardaron (nunca se inventa). */
function turnsOf(entry, mode) {
  const n = mode === 'all' ? entry.best_turns : entry.turns;
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** «Más rápidos»: el orden es el del servidor; solo se asegura que quien no tiene turnos queda al final. */
function inView(entries, { mode, sort }) {
  if (sort !== 'turns') return entries;
  const sorted = [...entries.filter((e) => turnsOf(e, mode) !== null), ...entries.filter((e) => turnsOf(e, mode) === null)];
  // Si hubo que mover a alguien, el número y la medalla van con su sitio nuevo.
  return sorted.every((e, i) => e === entries[i]) ? sorted : sorted.map((e, i) => ({ ...e, rank: i + 1 }));
}

/**
 * The two views of a board. `value`: 'time' (the default) or 'turns'; in 'all' the first one is by wins.
 * Arrows move between them without reaching the page (the menu uses them to change trainer).
 */
export function createSortSwitch({ value = 'time', onChange, controls = '' } = {}) {
  const list = document.createElement('div');
  list.className = 'ranking-sorts';
  list.setAttribute('role', 'tablist');
  list.setAttribute('aria-label', t('ranking.sortGroup'));
  let current = value;
  let mode = 'today';
  const buttons = ['time', 'turns'].map((sort) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ranking-sort';
    button.setAttribute('role', 'tab');
    button.dataset.rankSort = sort;
    if (controls) button.setAttribute('aria-controls', controls);
    button.addEventListener('click', () => {
      if (sort === current) return;
      current = sort;
      paint();
      onChange?.(sort);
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
      const sort = button.dataset.rankSort;
      const active = sort === current;
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      button.textContent = t(sort === 'turns' ? 'ranking.viewFastest' : mode === 'all' ? 'ranking.viewWins' : 'ranking.viewFirst');
    }
  }
  paint();
  list.append(...buttons);
  return {
    element: list,
    get value() { return current; },
    /** `nextMode`: 'today' | 'all' (changes the label of the first view). */
    set(sort, nextMode = mode) { current = sort; mode = nextMode; paint(); },
  };
}

/**
 * `ctx.mode`: 'today' or 'all'. `ctx.sort`: 'time' shows the win time (today) or total wins + streak (all);
 * 'turns' shows the turns of that win / the best mark.
 * Clicking a name opens the player card (`ctx.gameId` limits it to one ROM), unless `ctx.profiles` is false.
 */
function appendRankingItems(ol, entries, highlight, ctx = {}) {
  const mode = ctx.mode || 'today';
  for (const entry of entries) {
    const li = document.createElement('li');
    li.className = 'ranking-item';
    const handle = entry.instagram || '';
    const isYou = Boolean(highlight) && handle === highlight;
    if (isYou) li.classList.add('is-you');
    // Medalla en los tres primeros (el número sigue en el texto, para el lector de pantalla).
    if (entry.rank >= 1 && entry.rank <= 3) li.classList.add(`is-top-${entry.rank}`);

    const rank = document.createElement('span');
    rank.className = 'ranking-rank';
    rank.textContent = String(entry.rank ?? '');

    const linked = ctx.profiles !== false;
    const who = document.createElement(linked ? 'button' : 'span');
    who.className = 'ranking-handle';
    if (linked) {
      who.type = 'button';
      who.title = t('ranking.viewProfile');
    }
    const name = document.createElement('span');
    name.className = 'ranking-handle-name';
    name.textContent = entry.display || formatInstagram(handle);
    // Nunca se corta: uno largo va en letra algo menor y, si hace falta, en dos líneas.
    name.classList.toggle('is-long', name.textContent.length > 18);
    // `photo: true` layers the player's picture over the coloured initial (404 ⇒ initial stays).
    // El @ y sus etiquetas: si no caben en una línea, las etiquetas bajan; no se corta nada.
    const label = document.createElement('span');
    label.className = 'ranking-who';
    label.append(name);
    if (isYou) {
      const you = document.createElement('span');
      you.className = 'ranking-you';
      you.textContent = t('ranking.you');
      label.append(you);
    }
    if (mode === 'today' && entry.first_of_day === true) {
      const first = document.createElement('span');
      first.className = 'ranking-first';
      first.textContent = t('ranking.firstOfDay');
      label.append(first);
    }
    const badges = createBadges(entry.badges);
    if (badges) label.appendChild(badges);
    who.append(createAvatar(handle, { photo: true }), label);
    if (linked) {
      who.addEventListener('click', () => {
        void openPlayerModal(handle, { gameId: ctx.profileGameId || '' });
      });
    }

    const side = document.createElement('span');
    side.className = 'ranking-time';
    if (ctx.sort === 'turns') {
      const turns = turnsOf(entry, mode);
      if (turns !== null) {
        side.textContent = t('ranking.turns', { n: turns });
      } else {
        const dash = document.createElement('span');
        dash.setAttribute('aria-hidden', 'true');
        dash.textContent = '—';
        const hidden = document.createElement('span');
        hidden.className = 'ranking-sr';
        hidden.textContent = t('ranking.noTurns');
        side.title = t('ranking.noTurns');
        side.append(dash, hidden);
      }
    } else if (mode === 'all') {
      const wins = Number(entry.wins) || 0;
      const streak = Number(entry.current_streak) || 0;
      // Compact on purpose: the side panel is narrow and the @ must not get truncated.
      side.textContent = `${wins} 🏆${streak > 1 ? ` 🔥${streak}` : ''}`;
      side.title = t('ranking.winsStreak', { n: wins, streak });
    } else {
      side.textContent = formatWonAt(entry.won_at);
    }

    li.append(rank, who, side);
    ol.appendChild(li);
  }
}

function ensureRankingModal() {
  let dialog = document.getElementById('ranking-modal');
  if (dialog) return dialog;

  dialog = document.createElement('dialog');
  dialog.id = 'ranking-modal';
  dialog.className = 'ranking-modal';
  dialog.setAttribute('aria-labelledby', 'ranking-modal-title');
  dialog.innerHTML = `
    <div class="ranking-modal-card">
      <header class="ranking-modal-head">
        <h2 id="ranking-modal-title"></h2>
        <button type="button" class="ranking-modal-close" >×</button>
      </header>
      <p class="ranking-modal-status" id="ranking-modal-status"></p>
      <div class="ranking-modal-board" id="ranking-modal-board"></div>
    </div>
  `;
  document.body.appendChild(dialog);

  const closeBtn = dialog.querySelector('.ranking-modal-close');
  closeBtn?.setAttribute('aria-label', t('ranking.close'));
  closeBtn?.addEventListener('click', () => closeRankingModal());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeRankingModal();
  });
  return dialog;
}

export function closeRankingModal() {
  const dialog = document.getElementById('ranking-modal');
  if (!dialog) return;
  if (typeof dialog.close === 'function') dialog.close();
  else dialog.removeAttribute('open');
}

export function openRankingModal(
  entries,
  { highlight = '', title = t('ranking.today'), mode = 'today', sort = 'time', profileGameId = '', profiles = true } = {},
) {
  const dialog = ensureRankingModal();
  const titleEl = dialog.querySelector('#ranking-modal-title');
  const statusEl = dialog.querySelector('#ranking-modal-status');
  const boardEl = dialog.querySelector('#ranking-modal-board');
  if (titleEl) titleEl.textContent = sort === 'turns' ? `${title} · ${t('ranking.viewFastest')}` : title;
  if (statusEl) {
    if (!entries.length) statusEl.textContent = t('ranking.nobodyYet');
    else if (mode === 'all') statusEl.textContent = t('ranking.players', { n: entries.length });
    else statusEl.textContent = t('ranking.wins', { n: entries.length });
  }
  if (boardEl) {
    boardEl.replaceChildren();
    if (!entries.length) {
      boardEl.appendChild(buildRankingEmpty());
    } else {
      const ol = document.createElement('ol');
      ol.className = 'ranking-list ranking-list-full';
      appendRankingItems(ol, inView(entries, { mode, sort }), highlight, { mode, sort, profileGameId, profiles });
      boardEl.appendChild(ol);
    }
  }
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

function buildRankingEmpty({
  title = t('ranking.emptyTitle'),
  copy = t('ranking.emptyCopy'),
} = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'ranking-empty';
  wrap.setAttribute('role', 'status');

  const mark = document.createElement('span');
  mark.className = 'ranking-empty-mark';
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = '#';

  const titleEl = document.createElement('p');
  titleEl.className = 'ranking-empty-title';
  titleEl.textContent = title;

  const copyEl = document.createElement('p');
  copyEl.className = 'ranking-empty-copy';
  copyEl.textContent = copy;

  wrap.append(mark, titleEl, copyEl);
  return wrap;
}

/**
 * Renders a compact preview (max 5). Extra entries behind "Ver más" modal.
 */
export function renderRankingList(container, entries, {
  emptyTitle = t('ranking.emptyTitle'),
  emptyCopy = t('ranking.emptyCopy'),
  highlight = '',
  modalTitle = t('ranking.today'),
  mode = 'today',
  sort = 'time',
  profileGameId = '',
  profiles = true,
} = {}) {
  if (!container) return;
  container.replaceChildren();

  if (!entries?.length) {
    container.appendChild(buildRankingEmpty({ title: emptyTitle, copy: emptyCopy }));
    return;
  }

  const preview = inView(entries, { mode, sort }).slice(0, PREVIEW_LIMIT);
  const ol = document.createElement('ol');
  ol.className = 'ranking-list';
  appendRankingItems(ol, preview, highlight, { mode, sort, profileGameId, profiles });
  container.appendChild(ol);

  if (entries.length > PREVIEW_LIMIT) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'ranking-more';
    more.textContent = t('ranking.more', { n: entries.length - PREVIEW_LIMIT });
    more.addEventListener('click', () => {
      openRankingModal(entries, { highlight, title: modalTitle, mode, sort, profileGameId, profiles });
    });
    container.appendChild(more);
  }
}

export async function loadRankingInto(boardEl, statusEl, gameId, playDate, options = {}) {
  const enabled = await rankingEnabled(gameId);
  if (options.isCurrent?.() === false) return;
  const wrap = boardEl?.closest?.('.ranking-panel');
  if (!enabled) {
    if (wrap) wrap.hidden = true;
    return { ok: false, disabled: true, entries: [] };
  }
  if (wrap) wrap.hidden = false;
  if (statusEl) statusEl.textContent = t('ranking.loading');
  const sort = options.sort || 'time';
  const result = await fetchRanking(gameId, playDate, sort);
  if (options.isCurrent?.() === false) return;
  if (result.disabled) {
    if (wrap) wrap.hidden = true;
    return result;
  }
  if (statusEl) {
    if (!result.ok) statusEl.textContent = t('ranking.offline');
    else if (result.entries.length) statusEl.textContent = t('ranking.wonToday', { n: result.entries.length });
    else statusEl.textContent = t('ranking.empty');
  }
  renderRankingList(boardEl, result.ok ? result.entries : [], {
    highlight: loadInstagram(),
    modalTitle: options.modalTitle || t('ranking.today'),
    profileGameId: gameId,
    sort,
    profiles: options.profiles,
    emptyTitle: t(result.ok ? 'ranking.emptyTitle' : 'ranking.loadFailed'),
    emptyCopy: t(result.ok ? 'ranking.emptyCopy' : 'ranking.checkConnection'),
  });
  return result;
}

/** All-time ranking of ONE ROM (most wins first) into the same panel. */
export async function loadAllTimeRankingInto(boardEl, statusEl, gameId, options = {}) {
  const enabled = await rankingEnabled(gameId);
  if (options.isCurrent?.() === false) return;
  const wrap = boardEl?.closest?.('.ranking-panel');
  if (!enabled) {
    if (wrap) wrap.hidden = true;
    return { ok: false, disabled: true, entries: [] };
  }
  if (wrap) wrap.hidden = false;
  if (statusEl) statusEl.textContent = t('ranking.loading');
  const sort = options.sort || 'time';
  const result = await fetchAllTimeRanking(gameId, sort); // per ROM: each game has its own board
  if (options.isCurrent?.() === false) return;
  if (result.disabled) {
    if (wrap) wrap.hidden = true;
    return result;
  }
  if (statusEl) {
    if (!result.ok) statusEl.textContent = t('ranking.offline');
    else if (result.entries.length) statusEl.textContent = t('ranking.players', { n: result.entries.length });
    else statusEl.textContent = t('ranking.empty');
  }
  renderRankingList(boardEl, result.ok ? result.entries : [], {
    highlight: loadInstagram(),
    modalTitle: options.modalTitle || t('ranking.mostWins'),
    mode: 'all',
    sort,
    profiles: options.profiles,
    profileGameId: gameId,
    emptyTitle: t(!result.ok ? 'ranking.loadFailed' : sort === 'turns' ? 'ranking.noMarksTitle' : 'ranking.noWinsTitle'),
    emptyCopy: t(!result.ok ? 'ranking.checkConnection' : sort === 'turns' ? 'ranking.noMarksCopy' : 'ranking.noWinsCopy'),
  });
  return result;
}

export {
  fetchRanking,
  fetchAllTimeRanking,
  rankingEnabled,
  loadInstagram,
  saveInstagram,
  clearInstagram,
  loadInstagramDeclined,
  setInstagramDeclined,
  formatInstagram,
  normalizeInstagram,
  setIdentity,
  submitWin,
  PREVIEW_LIMIT,
};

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
import { isInAppBrowser } from '../shell/install-notice.js';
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

/**
 * `ctx.mode`: 'today' shows the win time, 'all' shows total wins + current streak.
 * Clicking a name opens the player card (`ctx.gameId` limits it to one ROM).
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

    const who = document.createElement('button');
    who.type = 'button';
    who.className = 'ranking-handle';
    who.title = t('ranking.viewProfile');
    const name = document.createElement('span');
    name.className = 'ranking-handle-name';
    name.textContent = entry.display || formatInstagram(handle);
    // Nunca se corta: uno largo va en letra algo menor y, si hace falta, en dos líneas.
    name.classList.toggle('is-long', name.textContent.length > 18);
    // `photo: true` layers the player's picture over the coloured initial (404 ⇒ initial stays).
    who.append(createAvatar(handle, { photo: true }), name);
    if (isYou) {
      const you = document.createElement('span');
      you.className = 'ranking-you';
      you.textContent = t('ranking.you');
      who.append(you);
    }
    const badges = createBadges(entry.badges);
    if (badges) who.appendChild(badges);
    who.addEventListener('click', () => {
      void openPlayerModal(handle, { gameId: ctx.profileGameId || '' });
    });

    const side = document.createElement('span');
    side.className = 'ranking-time';
    if (mode === 'all') {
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
  { highlight = '', title = t('ranking.today'), mode = 'today', profileGameId = '' } = {},
) {
  const dialog = ensureRankingModal();
  const titleEl = dialog.querySelector('#ranking-modal-title');
  const statusEl = dialog.querySelector('#ranking-modal-status');
  const boardEl = dialog.querySelector('#ranking-modal-board');
  if (titleEl) titleEl.textContent = title;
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
      appendRankingItems(ol, entries, highlight, { mode, profileGameId });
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
  profileGameId = '',
} = {}) {
  if (!container) return;
  container.replaceChildren();

  if (!entries?.length) {
    container.appendChild(buildRankingEmpty({ title: emptyTitle, copy: emptyCopy }));
    return;
  }

  const preview = entries.slice(0, PREVIEW_LIMIT);
  const ol = document.createElement('ol');
  ol.className = 'ranking-list';
  appendRankingItems(ol, preview, highlight, { mode, profileGameId });
  container.appendChild(ol);

  if (entries.length > PREVIEW_LIMIT) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'ranking-more';
    more.textContent = t('ranking.more', { n: entries.length - PREVIEW_LIMIT });
    more.addEventListener('click', () => {
      openRankingModal(entries, { highlight, title: modalTitle, mode, profileGameId });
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
  const result = await fetchRanking(gameId, playDate);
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
  const result = await fetchAllTimeRanking(gameId); // per ROM: each game has its own board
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
    profileGameId: gameId,
    emptyTitle: t(result.ok ? 'ranking.noWinsTitle' : 'ranking.loadFailed'),
    emptyCopy: t(result.ok ? 'ranking.noWinsCopy' : 'ranking.checkConnection'),
  });
  return result;
}

export async function promptInstagramIfNeeded() {
  let handle = loadInstagram();
  if (handle) return handle;
  let raw = null;
  if (typeof window !== 'undefined') {
    const lines = [t('ranking.prompt'), t('shell.ayudaYaPuesto')];
    if (isInAppBrowser(navigator.userAgent)) lines.unshift(`${t('shell.instalarInapp')}.`);
    raw = window.prompt(lines.join('\n\n'), '@');
  }
  handle = saveInstagram(raw || '');
  if (!handle) return null;
  const identity = await setIdentity({ instagram: handle });
  if (!identity.ok && ['rename_limit', 'handle_released', 'instagram_taken', 'identity_transferred'].includes(identity.error)) {
    clearInstagram();
    if (typeof window !== 'undefined') {
      // alert() can't hold a link, so print the address for blocked @s.
      const extra = identityErrorNeedsContact(identity.error)
        ? `\n\n${t('ranking.contactAlert', { handle: SUPPORT_HANDLE, url: SUPPORT_DM_URL })}`
        : '';
      window.alert(identityErrorMessage(identity.error) + extra);
    }
    return null;
  }
  return handle;
}

export async function submitWinAndRefresh({ gameId, playDate, seed, boardEl, statusEl }) {
  if (!(await rankingEnabled(gameId))) return { ok: false, disabled: true };

  let handle = loadInstagram();
  if (!handle) handle = await promptInstagramIfNeeded();
  if (!handle) {
    if (statusEl) statusEl.textContent = t('ranking.addHandle');
    return { ok: false, error: 'instagram_required' };
  }

  if (statusEl) statusEl.textContent = t('ranking.sending');
  const result = await submitWin({ gameId, playDate, seed, instagram: handle });
  if (!result.ok) {
    if (statusEl) {
      const map = {
        instagram_taken: identityErrorMessage('instagram_taken'),
        handle_released: identityErrorMessage('handle_released'),
        identity_transferred: identityErrorMessage('identity_transferred'),
        rename_limit: identityErrorMessage('rename_limit'),
        seed_mismatch: t('ranking.seedMismatch'),
        rate_limited: t('ranking.rateLimited'),
        day_full: t('ranking.dayFull'),
        network: t('ranking.noNetwork'),
        timeout: t('ranking.slow'),
      };
      setStatusText(statusEl, map[result.error] || t('ranking.publishFailed'), result.error);
    }
    return result;
  }

  if (boardEl) {
    renderRankingList(boardEl, result.entries, { highlight: normalizeInstagram(handle) });
  }
  if (statusEl) {
    statusEl.textContent = result.rank
      ? t('ranking.published', { rank: result.rank })
      : t('ranking.publishedPlain');
  }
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

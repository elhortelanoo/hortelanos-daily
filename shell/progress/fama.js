// Sección «Hall of Fame»: la galería. Cada victoria es una foto enmarcada con los seis Pokémon en la sala del
// Hall of Fame de ese rival. Solo victorias. Desde cada foto se hace la tarjeta para compartir.

import { isDesktop, errorText } from '../desktop.js';
import { loadInstagram } from '../../shared/player-profile.js';
import { winFinal } from '../../runner/hall-of-fame.js';
import { cardModel, renderShareCard, downloadCard, CARD_W, CARD_H } from '../../runner/share-card.js';
import { prepareShare, pressShare, shareText, canCopyImage, pressCopy } from '../../runner/card-share.js';
import { hofRoomFor } from '../../runner/hof-backgrounds.js';
import { trainerPicFor } from '../../runner/trainer-pics.js';
import { t } from '../../shared/i18n.js';
import { ui, state, el, button, picture, boss, rivalName, gameOf, grounded, narrow, num, onSwipe, pagerNode, spriteNode, spriteUrl, sealThumb, sentenceDate } from './common.js';
import { pageOf } from './album-model.js';
import { nice, niceText } from './species.js';
import { galleryOf, hallTotals, stood } from './fama-model.js';

let gallery = null; // se calcula una vez por apertura
let view = { filter: undefined, key: null, mon: 0, page: 0 };

export function reset() { gallery = null; view = { filter: undefined, key: null, mon: 0, page: 0 }; }

const load = () => (gallery ??= galleryOf(state.games.map((g) => ({ ...g, ...state.data[g.id] }))));
const shown = () => load().photos.filter((p) => !state.filter || p.gameId === state.filter);
const pageSize = () => (narrow.matches ? 12 : 8);

export function tabInfo(id) {
  return { count: num(load().photos.filter((p) => !id || p.gameId === id).length) };
}

/** Pone la sala del rival de fondo. Sin sala, el fondo liso. */
function inRoom(node, gameId) {
  const room = hofRoomFor(gameId);
  if (room) node.style.setProperty('--room', `url("${spriteUrl(room.path)}")`);
  return node;
}

function photoNode(photo) {
  const { entry } = photo;
  const frame = el('div', 'fama-frame');
  const scene = inRoom(el('div', 'fama-photo'), photo.gameId);
  scene.style.setProperty('--n', String(entry.team?.length || 1));
  if (entry.firstWin) scene.append(el('span', 'fama-ribbon', t('estadisticas.firstWinRibbon', { boss: rivalName(gameOf(photo.gameId)) })));
  (entry.team ?? []).forEach((mon, i) => {
    const b = button('fama-mon', null, () => pickMon(photo, i), `mon:${i}`);
    b.setAttribute('aria-pressed', String(i === view.mon));
    b.setAttribute('aria-label', nice(mon.species));
    const art = grounded(spriteNode(mon, 2));
    if (art.tagName === 'IMG') { art.alt = ''; art.loading = 'eager'; }
    b.append(art);
    scene.append(b);
  });
  if (!entry.team) scene.append(el('p', 'fama-noteam', t('estadisticas.noTeam')));
  onSwipe(scene, step);
  frame.append(scene);
  return frame;
}

function plateNode(photo) {
  const { entry } = photo;
  const game = gameOf(photo.gameId);
  const plate = el('div', 'fama-plate');
  const pic = trainerPicFor(game.id);
  if (pic) plate.append(picture(pic, 80, 'fama-trainer'));
  const text = el('div', 'fama-plate-text');
  const facts = [
    entry.dayNumber && t('estadisticas.photoBattle', { n: num(entry.dayNumber) }),
    photo.turns && t('estadisticas.photoTurns', { n: photo.turns, v: num(photo.turns) }),
    photo.standing !== null && t('estadisticas.photoStanding', { n: photo.standing }),
    entry.streak && t('estadisticas.photoStreak', { n: entry.streak, v: num(entry.streak) }),
  ].filter(Boolean); // lo que no se guardó no sale
  text.append(el('h3', '', t('estadisticas.photoTitle', { boss: rivalName(game) })), el('p', 'fama-date', sentenceDate(entry.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })));
  if (facts.length) text.append(el('p', 'fama-facts', facts.join(' · ')));
  const head = el('div', 'fama-seal');
  if (entry.rival) head.append(sealThumb(entry.rival));
  plate.append(text, head);
  return plate;
}

function monNode(photo) {
  const { entry, final } = photo;
  const box = el('section', 'fama-detail');
  const mon = entry.team?.[view.mon];
  if (mon) {
    const info = el('div', 'fama-mon-info');
    info.setAttribute('aria-live', 'polite');
    const show = el('div', 'fama-show');
    show.append(spriteNode(mon, narrow.matches ? 1.5 : 3));
    const text = el('div', 'fama-mon-text');
    text.append(el('h3', '', nice(mon.species)));
    const level = t('estadisticas.level', { n: Number.isInteger(mon.level) ? mon.level : '?' });
    const item = mon.item === false ? t('estadisticas.noItem') : (mon.item ? niceText(mon.item) : t('estadisticas.unknownItem'));
    text.append(el('p', 'fama-level', `${level} · ${item}`));
    const up = stood(final, view.mon);
    if (up !== null) text.append(el('p', up ? 'fama-up' : 'fama-down', t(up ? 'estadisticas.monStood' : 'estadisticas.monFell')));
    const moves = el('ul', 'fama-moves');
    for (let i = 0; i < 4; i += 1) moves.append(el('li', '', mon.moves?.[i] ? niceText(mon.moves[i]) : '—'));
    info.append(show, text, moves);
    box.append(info);
  }
  if (entry.team) box.append(button('hof-button fama-make', t('estadisticas.makeCard'), () => openCard(photo), 'card'));
  else box.append(el('p', 'fama-level', t('tarjeta.noTeam')));
  return box;
}

function thumbNode(photo) {
  const { entry } = photo;
  const game = gameOf(photo.gameId);
  const b = button('fama-thumb', null, () => go(photo), `photo:${photo.key}`);
  b.dataset.photo = photo.key;
  b.setAttribute('aria-pressed', String(photo.key === view.key));
  const scene = inRoom(el('span', 'fama-thumb-scene'), photo.gameId);
  for (const mon of entry.team ?? []) { const s = spriteNode(mon, 1); if (s.tagName === 'IMG') s.alt = ''; scene.append(s); }
  b.append(scene, el('span', 'fama-thumb-name', rivalName(game)), el('span', 'fama-thumb-date', sentenceDate(entry.date)));
  if (entry.firstWin) b.append(el('span', 'fama-thumb-first', '★'));
  return b;
}

function pickMon(photo, i) {
  view.mon = i;
  ui.list.querySelector('.fama-detail').replaceWith(monNode(photo));
  ui.list.querySelectorAll('.fama-mon').forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)));
}

const current = (list) => list.find((p) => p.key === view.key) ?? list[0];

/** Cambia la foto grande sin repintar las miniaturas. */
function go(photo, focus = null) {
  const list = shown();
  view.key = photo.key;
  view.mon = 0;
  ui.list.querySelector('.fama-stage').replaceWith(stageNode(list));
  const page = Math.floor(list.indexOf(photo) / pageSize());
  if (page !== view.page) { view.page = page; repaintThumbs(list); }
  for (const b of ui.list.querySelectorAll('.fama-thumb')) b.setAttribute('aria-pressed', String(b.dataset.photo === photo.key));
  if (focus) refocus(focus);
}

function refocus(key) {
  const all = [...ui.list.querySelectorAll('[data-k]')].filter((b) => !b.disabled);
  const kind = key.split(':')[0];
  (all.find((b) => b.dataset.k === key) ?? all.find((b) => b.dataset.k.startsWith(`${kind}:`)))?.focus({ preventScroll: true });
}

function step(n) {
  const list = shown();
  const next = list[list.indexOf(current(list)) + n];
  if (!next) return;
  const key = document.activeElement?.dataset?.k;
  go(next, key && document.activeElement.closest('.fama-stage') ? key : null);
}

export function key(event) {
  if (!ui.list.querySelector('.fama-stage') || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
  event.preventDefault();
  step(event.key === 'ArrowRight' ? 1 : -1);
}

function stageNode(list) {
  const photo = current(list);
  const at = list.indexOf(photo);
  const stage = el('div', 'fama-stage');
  const left = el('div', 'fama-left');
  const row = el('div', 'fama-plate-row');
  const arrow = (n, sign, label) => {
    const b = button('hof-arrow', sign, () => step(n), `step:${n}`);
    b.setAttribute('aria-label', t(label));
    b.disabled = !list[at + n];
    return b;
  };
  const where = el('span', 'fama-where', t('estadisticas.pageShort', { page: num(at + 1), pages: num(list.length) }));
  row.append(arrow(-1, '←', 'estadisticas.photoPrev'), plateNode(photo), where, arrow(1, '→', 'estadisticas.photoNext'));
  left.append(photoNode(photo), row);
  stage.append(left, monNode(photo));
  return stage;
}

function thumbsNode(list) {
  const box = el('section', 'fama-thumbs');
  const { page, pages, items } = pageOf(list, view.page, pageSize());
  view.page = page;
  const head = el('div', 'fama-thumbs-head');
  head.append(el('h3', '', t('estadisticas.photos')));
  if (pages > 1) {
    head.append(pagerNode(page, pages, t('estadisticas.pageShort', { page: page + 1, pages }), (n) => {
      view.page = page + n;
      repaintThumbs(list);
      refocus(`photos:${n}`);
    }, 'photos'));
  }
  const grid = el('div', 'fama-strip strip');
  grid.append(...items.map(thumbNode));
  box.append(head, grid);
  return box;
}

const repaintThumbs = (list) => ui.list.querySelector('.fama-thumbs').replaceWith(thumbsNode(list));

// ——— La tarjeta para compartir, la de siempre, en su propia ventana ———

function openCard(photo) {
  const game = gameOf(photo.gameId);
  const modal = el('dialog', 'fama-card');
  modal.setAttribute('aria-label', t('tarjeta.make'));
  const close = button('hof-arrow fama-card-close', '✕', () => modal.close());
  close.setAttribute('aria-label', t('shell.cerrar'));
  const status = el('p', 'hof-share-status');
  status.setAttribute('role', 'status');
  const preview = el('div', 'hof-share-preview');
  modal.append(close, preview, status);
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.close(); });
  modal.addEventListener('close', () => { modal.remove(); refocus('card'); });
  ui.modal.append(modal);
  modal.showModal();
  void showCard(game, photo.entry, preview, status);
}

async function showCard(game, entry, preview, status) {
  const model = cardModel(entry, { game: { id: game.id, name: game.name, boss: boss(game) }, instagram: loadInstagram(), final: winFinal(state.data[game.id]?.history, entry.date, entry.mode) });
  if (!model) { status.textContent = t('tarjeta.noTeam'); return; }
  status.textContent = t('tarjeta.drawing');
  try {
    const canvas = await renderShareCard(model, { doc: document, resolveUrl: spriteUrl });
    canvas.className = 'hof-card-canvas';
    canvas.style.width = `${CARD_W}px`;
    canvas.style.height = `${CARD_H}px`;
    const save = el('button', 'hof-button hof-button-primary', t('tarjeta.save'));
    save.type = 'button';
    save.addEventListener('click', async () => {
      try {
        await downloadCard(canvas, model.filename);
        status.textContent = t(isDesktop() ? 'tarjeta.savedDownloads' : 'tarjeta.saved', { file: model.filename });
      } catch (err) {
        status.textContent = t('tarjeta.saveError', { error: errorText(err) });
      }
    });
    // El PNG se prepara ya: al pulsar, el menú del móvil tiene que abrirse sin esperas.
    const data = await prepareShare(canvas, { filename: model.filename, text: shareText({ boss: boss(game), name: game.name }) });
    const actions = el('div', 'hof-share-actions');
    if (data) {
      const share = el('button', 'hof-button hof-button-primary', t('tarjeta.share'));
      share.type = 'button';
      share.addEventListener('click', () => void pressShare({ data, button: share, saveButton: save, status }));
      save.classList.remove('hof-button-primary');
      actions.append(share);
    }
    if (canCopyImage()) {
      const copy = el('button', 'hof-button', t('tarjeta.copy'));
      copy.type = 'button';
      copy.addEventListener('click', () => void pressCopy({ canvas, button: copy, saveButton: save, status }));
      actions.append(copy);
    }
    actions.append(save);
    preview.replaceChildren(canvas, actions);
    status.textContent = '';
  } catch (err) {
    status.textContent = t('tarjeta.drawError', { error: errorText(err) });
  }
}

/** Al cerrar la ventana (o cambiar de sección) no queda la tarjeta encima. */
export function leave() { ui.modal.querySelector('.fama-card')?.close(); }

function renderNote() {
  const totals = hallTotals(load().halls, state.filter);
  const parts = [totals.since ? t('estadisticas.onlyWinsSince', { date: sentenceDate(totals.since) }) : t('estadisticas.onlyWins')];
  if (totals.withoutTeam > 0) parts.push(t('estadisticas.withoutTeam', { total: totals.countedWins, n: totals.withoutTeam }));
  ui.note.textContent = parts.join(' ');
}

export function paint() {
  renderNote();
  if (view.filter !== state.filter) view = { filter: state.filter, key: null, mon: 0, page: 0 };
  const list = shown();
  if (!list.length) {
    const box = el('div', 'hof-message');
    box.append(el('p', 'hof-empty', state.filter ? t('estadisticas.noWinsVs', { name: rivalName(gameOf(state.filter)) }) : t('estadisticas.noWins')));
    ui.list.replaceChildren(box);
    return;
  }
  view.key = current(list).key;
  view.page = Math.floor(list.indexOf(current(list)) / pageSize());
  ui.list.replaceChildren(stageNode(list), thumbsNode(list));
}

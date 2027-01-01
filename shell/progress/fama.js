// Sección «Hall of Fame»: las victorias del historial, la más reciente primero. Solo victorias.
import { isDesktop, errorText } from '../desktop.js';
import { loadInstagram } from '../../shared/player-profile.js';
import { hallOfFame, winFinal } from '../../runner/hall-of-fame.js';
import { cardModel, renderShareCard, downloadCard, darkenColor, CARD_W, CARD_H } from '../../runner/share-card.js';
import { prepareShare, pressShare, shareText, canCopyImage, pressCopy } from '../../runner/card-share.js';
import { hofRoomFor, ROOM_SCALE } from '../../runner/hof-backgrounds.js';
import { trainerPicFor } from '../../runner/trainer-pics.js';
import { t } from '../../shared/i18n.js';
import { ui, state, app, el, boss, gameOf, spriteNode, spriteUrl, sealThumb, prettyDate, sentenceDate } from './common.js';

let opened = null; // la victoria abierta en grande

function renderNote(hof) {
  const parts = [];
  parts.push(hof.since
    ? t('estadisticas.onlyWinsSince', { date: sentenceDate(hof.since) })
    : t('estadisticas.onlyWins'));
  if (hof.withoutTeam > 0) parts.push(t('estadisticas.withoutTeam', { total: hof.countedWins, n: hof.withoutTeam }));
  ui.note.textContent = parts.join(' ');
}

function renderList(game, hof) {
  ui.list.replaceChildren();
    if (!hof.entries.length) {
    ui.list.append(el('p', 'hof-empty', t('estadisticas.noWinsVs', { name: boss(game) || game.name })));
    return;
  }
  for (const entry of hof.entries) {
    const row = el('button', 'hof-entry');
    row.type = 'button';
    const head = el('div', 'hof-entry-head');
    head.append(el('span', 'hof-entry-date', prettyDate(entry.date)));
    if (entry.firstWin) head.append(el('span', 'hof-badge', t('estadisticas.firstWinBadge', { boss: boss(game) })));
    if (entry.rival) head.append(sealThumb(entry.rival));
    row.append(head);
    const team = el('div', 'hof-entry-team');
    if (entry.team) for (const mon of entry.team) team.append(spriteNode(mon, 1));
    else team.append(el('span', 'hof-empty', t('estadisticas.noTeam')));
    row.append(team);
    row.addEventListener('click', () => { opened = entry.date; app.render(); });
    ui.list.append(row);
  }
}

function renderDetail(game, entry) {
  ui.list.replaceChildren();
  const bar = el('div', 'hof-detail-bar');
  const back = el('button', 'hof-button', t('estadisticas.back'));
  back.type = 'button';
  back.addEventListener('click', () => { opened = null; app.render(); });
  bar.append(back);
  const title = el('div', 'hof-detail-title');
  const pic = trainerPicFor(game.id);
  if (pic) {
    const img = el('img', 'hof-trainer');
    img.src = spriteUrl(pic);
    img.alt = boss(game);
    img.width = 64;
    img.height = 64;
    title.append(img);
  }
  title.append(el('span', 'hof-entry-date', prettyDate(entry.date)));
  if (entry.firstWin) title.append(el('span', 'hof-badge', t('estadisticas.firstWinBadge', { boss: boss(game) })));
  bar.append(title);
  ui.list.append(bar);

  const grid = el('div', 'hof-team');
  for (const mon of entry.team || []) {
    const card = el('section', 'hof-mon');
    card.append(spriteNode(mon, 2));
    const info = el('div', 'hof-mon-info');
    const name = el('h3', 'hof-mon-name', mon.species);
    info.append(name);
    info.append(el('p', 'hof-mon-level', t('estadisticas.level', { n: Number.isInteger(mon.level) ? mon.level : '?' })));
    info.append(el('p', 'hof-mon-item', mon.item === false ? t('estadisticas.noItem') : (mon.item || t('estadisticas.unknownItem'))));
    const moves = el('ul', 'hof-mon-moves');
    const list = mon.moves || [];
    for (let i = 0; i < 4; i += 1) moves.append(el('li', null, list[i] || '—'));
    info.append(moves);
    card.append(info);
    grid.append(card);
  }
  ui.list.append(grid);

  const share = el('div', 'hof-share');
  const make = el('button', 'hof-button hof-button-primary', t('tarjeta.make'));
  make.type = 'button';
  const status = el('p', 'hof-share-status');
  status.setAttribute('role', 'status');
  const preview = el('div', 'hof-share-preview');
  make.addEventListener('click', () => void showCard(game, entry, preview, status, make));
  share.append(make, status, preview);
  ui.list.append(share);
}

async function showCard(game, entry, preview, status, button) {
  const model = cardModel(entry, { game: { id: game.id, name: game.name, boss: boss(game) }, instagram: loadInstagram(), final: winFinal(state.data[game.id]?.history, entry.date, entry.mode) });
  if (!model) { status.textContent = t('tarjeta.noTeam'); return; }
  button.disabled = true;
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
  } finally {
    button.disabled = false;
  }
}

// Sala del Hall of Fame del juego, oscurecida igual que en la tarjeta (colores de 5 bits).
const roomUrls = new Map();
function roomUrl(room) {
  if (!roomUrls.has(room.key)) {
    roomUrls.set(room.key, new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, c.width, c.height);
        for (let i = 0; i < data.data.length; i += 4) {
          const [r, g, b] = darkenColor([data.data[i], data.data[i + 1], data.data[i + 2]]);
          data.data[i] = r; data.data[i + 1] = g; data.data[i + 2] = b;
        }
        ctx.putImageData(data, 0, 0);
        resolve(c.toDataURL('image/png'));
      };
      img.onerror = () => { roomUrls.delete(room.key); resolve(null); }; // se reintenta la próxima vez
      img.src = spriteUrl(room.path);
    }));
  }
  return roomUrls.get(room.key);
}

async function renderBackground(game) {
  const body = ui.list;
  const { seq } = state;
  const room = hofRoomFor(game.id);
  const url = room ? await roomUrl(room) : null;
  if (seq !== state.seq) return; // cambió mientras cargaba
  body.classList.toggle('hof-body-room', Boolean(url));
  body.style.backgroundImage = url ? `url("${url}")` : '';
  body.style.backgroundSize = room ? `${room.width * ROOM_SCALE * 2}px ${room.height * ROOM_SCALE * 2}px` : '';
}

export function reset() { opened = null; }

export function paint() {
  const game = gameOf(state.tab);
  const data = state.data[game.id];
  const hof = hallOfFame(data.history, game.manifest, data.stats);
  renderNote(hof);
  void renderBackground(game);
  const entry = hof.entries.find((e) => e.date === opened);
  if (entry) renderDetail(game, entry);
  else renderList(game, hof);
}

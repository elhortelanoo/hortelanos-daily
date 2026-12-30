// Tarjeta del daily elegido: el entrenador en su sala del Hall of Fame, las etiquetas y el intento de
// hoy con la racha. Solo lee el progreso guardado: aquí no se escribe nada.

import { isDesktop, whenDesktopReady, loadPlayerStats, savePlayerStats } from './desktop.js';
import { createProgressStore, gamesFromCatalog } from './progress-store.js';
import { hofRoomFor, ROOM_SCALE } from '../runner/hof-backgrounds.js';
import { trainerPicFor } from '../runner/trainer-pics.js';
import { isPackV2 } from '../runner/pack-v2.js';
import { loadPackV2 } from '../runner/pack-loader.js';
import { modesFor, MODE_DAILY, MODE_LLORON } from '../runner/game-mode.js';
import { withPendingDay } from '../runner/daily-dex.js';
import { currentStreaks, today } from '../runner/daily.js';
import { fightKey, JOURNAL_PREFIX } from '../shared/saved-fight.js';
import { autoFitText } from '../shared/fit-text.js';
import { t } from '../shared/i18n.js';

const runnerUrl = (path) => new URL(path, new URL('../runner/', import.meta.url)).href;

// Color de cada daily. Uno que no esté aquí usa el del catálogo, y si no lo trae, el verde del menú.
const COLORS = { dailygold: '#ffd45c', dailyred: '#ff6b5c', dailysteven: '#b79cff', dailycintia: '#7fd0ff' };
const DEFAULT_COLOR = '#5cff8a';
// El manifiesto no dice si el combate es doble. Un daily que no esté aquí sale sin esa etiqueta.
const DOUBLE = { dailygold: false, dailyred: false, dailysteven: true, dailycintia: false };

// Sala solo para esta tarjeta, con las medidas de la del Hall of Fame. La de Cintia es la misma captura sin
// los tres personajes que salen junto a la máquina; el Hall of Fame sigue con la suya.
const CARD_ROOM = { dailycintia: 'backgrounds/hall-of-fame/platino-tarjeta.png' };
// Punto de la sala (en sus píxeles) que queda en el centro de la escena; sin él, el centro de la imagen.
// En la de Cintia, la máquina y el pasillo tienen el centro en x = 127, no en 128.
const ROOM_FOCUS_X = { dailycintia: 127 };

const HEX = /^#[0-9a-f]{6}$/i;
const own = (table, id) => (Object.hasOwn(table, id) ? table[id] : undefined);

/** La sala de la tarjeta: la del Hall of Fame, con otra imagen si la tarjeta tiene la suya. */
function cardRoomFor(id) {
  const room = hofRoomFor(id);
  return room && { ...room, path: own(CARD_ROOM, id) ?? room.path };
}

export function colorFor(game) {
  return own(COLORS, game?.id) ?? [game?.menu?.accent, game?.manifest?.ui?.accent].find((c) => HEX.test(c ?? '')) ?? DEFAULT_COLOR;
}

/** Etiquetas de un daily, solo con lo que se sabe de él. */
export function tagsFor(game) {
  const tags = [];
  const double = own(DOUBLE, game?.id);
  if (double !== undefined) tags.push(t(double ? 'shell.etiquetaDoble' : 'shell.etiquetaIndividual'));
  const gen = game?.manifest?.engine?.gen;
  if (Number.isInteger(gen) && gen > 0) tags.push(t('shell.etiquetaGen', { n: gen }));
  if (modesFor(game?.manifest).includes(MODE_LLORON)) tags.push(t('shell.etiquetaLloron'));
  return tags;
}

/**
 * El intento de hoy y la racha de días. Un combate empezado y sin cerrar cuenta como jugado (al volver a
 * entrar se cierra como abandonado), salvo que haya una partida guardada: entonces está «a medias».
 * @returns {{ state: 'free'|'won'|'played'|'half', streak: number }}
 */
export function attemptFor({ stats = null, history = null } = {}, date = today(), half = false) {
  if (!stats) return { state: 'free', streak: 0 };
  const shown = withPendingDay(history ?? { days: {} }, stats).stats ?? stats;
  const streak = Math.max(0, Number(currentStreaks(shown, date).dayStreak) || 0);
  if (stats.lastPlayed === date) return { state: stats.lastResult === 'won' ? 'won' : 'played', streak };
  return { state: stats.pending !== date ? 'free' : half ? 'half' : 'played', streak };
}

/** ¿Queda en este navegador la partida de hoy? Basta el diario: está en localStorage y se borra con ella. */
function hasSavedFight(id) {
  try { return localStorage.getItem(JOURNAL_PREFIX + fightKey(id, today(), MODE_DAILY)) !== null; } catch { return false; }
}

/** Avisos: `blocked` ocupa la línea de hoy (no se puede jugar) y `update`, el sitio de las etiquetas. */
export function noticesFor(game, { reason = '', update = '' } = {}) {
  return {
    blocked: game?.playable ? '' : reason || t('shell.noDisponible'),
    update: update ? t('shell.actualizacionLista', { version: update }) : '',
  };
}

/** Caja { x, y, w, h } de lo que no es transparente, o null si no hay nada. */
export function opaqueBox({ data, width, height }) {
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] < 128) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

const loadImage = (src) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error(src));
  img.src = src;
});

/**
 * El entrenador recortado a sus píxeles: así los pies quedan en la misma línea y el centro es el del
 * personaje, no el de la imagen. Los de runner/ son de 64×64 y van todos a ×2, como las salas.
 */
async function trainerCanvas(src) {
  const img = await loadImage(src);
  const full = document.createElement('canvas');
  full.width = img.naturalWidth;
  full.height = img.naturalHeight;
  const ctx = full.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const box = opaqueBox(ctx.getImageData(0, 0, full.width, full.height));
  if (!box) return null;
  const canvas = document.createElement('canvas');
  canvas.className = 'display-trainer';
  canvas.width = box.w;
  canvas.height = box.h;
  canvas.getContext('2d').drawImage(full, -box.x, -box.y);
  const scale = full.height <= 64 ? ROOM_SCALE : 1; // una imagen de reserva ya viene ampliada
  canvas.style.width = `${box.w * scale}px`;
  canvas.style.height = `${box.h * scale}px`;
  return canvas;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/** @param {{ fallbackSprite: (game: object) => string }} deps imagen si el daily no tiene la original */
export function createDailyCard({ fallbackSprite }) {
  const $ = (id) => document.getElementById(id);
  const ui = {
    card: $('select-display'), scene: $('display-scene'), name: $('display-name'), tags: $('display-tags'),
    today: $('display-today'), notice: $('display-notice'), attempt: $('display-attempt'), streak: $('display-streak'),
  };
  const scenes = new Map(); // id → promesa del entrenador ya recortado
  const packs = new Map(); // id → promesa del pack que trae su propia sala o imagen
  let progress = {};
  let current = null;
  let readSeq = 0;
  autoFitText(ui.name, { minPx: 14 });

  // Un pack nuevo trae su sala y su imagen: hay que cargarlo para saberlas. Nunca lanza.
  function packReady(game) {
    const extra = game.manifest?.ui?.hofRoom || game.manifest?.ui?.bossImage;
    if (trainerPicFor(game.id) && hofRoomFor(game.id)) return Promise.resolve(); // ya se conocen
    if (!extra || !isPackV2(game.manifest) || !game.packPath) return Promise.resolve();
    if (!packs.has(game.id)) {
      packs.set(game.id, loadPackV2({ manifest: game.manifest, packBase: new URL(`../${game.packPath}/`, import.meta.url).href })
        .catch((err) => console.warn('daily-card', err)));
    }
    return packs.get(game.id);
  }

  function trainer(game) {
    if (!scenes.has(game.id)) {
      const spare = () => trainerCanvas(new URL(fallbackSprite(game), document.baseURI).href);
      const pic = trainerPicFor(game.id);
      scenes.set(game.id, (pic ? trainerCanvas(runnerUrl(pic)).catch(spare) : spare()).catch(() => {
        scenes.delete(game.id); // sin red: se reintenta la próxima vez
        return null;
      }));
    }
    return scenes.get(game.id);
  }

  async function paintScene(game) {
    if (ui.scene.dataset.game === game.id) return;
    ui.scene.dataset.game = game.id;
    ui.scene.replaceChildren();
    ui.scene.style.backgroundImage = '';
    await packReady(game);
    const canvas = await trainer(game);
    if (ui.scene.dataset.game !== game.id) return; // se ha elegido otro mientras cargaba
    const room = cardRoomFor(game.id);
    ui.scene.style.backgroundImage = room ? `url("${runnerUrl(room.path)}")` : '';
    ui.scene.style.backgroundSize = room ? `${room.width * ROOM_SCALE}px ${room.height * ROOM_SCALE}px` : '';
    const focus = own(ROOM_FOCUS_X, game.id);
    ui.scene.style.backgroundPositionX = room && focus ? `${Math.round(ui.scene.clientWidth / 2) - focus * ROOM_SCALE}px` : '';
    if (canvas) ui.scene.replaceChildren(canvas);
    else delete ui.scene.dataset.game;
  }

  function paintAttempt() {
    if (!current) return;
    const { state, streak } = attemptFor(progress[current.manifest?.id], today(), hasSavedFight(current.manifest?.id));
    const text = { free: 'shell.intentoLibre', won: 'shell.intentoGanado', played: 'shell.intentoJugado', half: 'shell.intentoAMedias' }[state];
    ui.attempt.textContent = t(text);
    ui.attempt.dataset.state = state;
    ui.streak.textContent = streak > 0 ? t('shell.rachaDias', { n: streak }) : '';
    ui.streak.hidden = streak <= 0;
  }

  return {
    /** Pinta el daily elegido. `notices`: lo que devuelve noticesFor. */
    paint(game, { blocked = '', update = '' } = {}) {
      current = game;
      ui.card.style.setProperty('--daily', colorFor(game));
      ui.name.textContent = game.name;
      ui.tags.replaceChildren(...(update ? [update] : tagsFor(game)).map((text) => el('li', update ? 'is-notice' : '', text)));
      ui.notice.textContent = blocked;
      ui.notice.hidden = !blocked;
      ui.today.hidden = Boolean(blocked);
      paintAttempt();
      void paintScene(game);
    },
    /** Vuelve a leer el progreso guardado (sin escribir) y repinta el intento y la racha. */
    async refreshProgress(games) {
      const seq = ++readSeq;
      const read = async (disk) => {
        const all = await createProgressStore({ disk }).readAll(gamesFromCatalog(games));
        if (seq !== readSeq) return;
        progress = all;
        paintAttempt();
      };
      try {
        // Primero lo de este navegador, al momento; en la app de escritorio, después, también el disco.
        await read(null);
        await whenDesktopReady(800);
        if (isDesktop()) await read({ load: loadPlayerStats, save: savePlayerStats });
      } catch (err) { console.warn('daily-card', err); }
    },
    /** Trae ya las imágenes de todos: al cambiar salen al momento y quedan guardadas para sin conexión. */
    preload(games) {
      const medal = new Image();
      medal.src = new URL('assets/medalla.png', import.meta.url).href;
      for (const game of games) {
        void packReady(game).then(() => {
          void trainer(game);
          // La de la tarjeta y la del Hall of Fame, que también tiene que verse sin conexión.
          const rooms = new Set([cardRoomFor(game.id)?.path, hofRoomFor(game.id)?.path]);
          for (const path of rooms) if (path) loadImage(runnerUrl(path)).catch(() => {});
        });
      }
    },
  };
}

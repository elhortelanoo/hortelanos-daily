// Tarjeta para compartir (paso 10b/c): una victoria dibujada como imagen 9:16 de 1080×1920.
// Solo victorias. Estilo pixel art de GBA (Gen 3): se dibuja a 270×480 con una paleta corta,
// sin degradados ni brillos, y se amplía ×4 sin suavizado. El marco (ventana de diálogo de
// GBA) y el cartel «DÍA N» (amarillo con contorno azul) se dibujan aquí, en código.
//
// cardModel() es puro (se prueba en node); renderShareCard() necesita un documento con canvas.

import { spindaPixels } from './sprite-variant.js';
import { drawText, textWidth, GLYPH_H } from './pixel-font.js';
import { hofRoomFor, ROOM_SCALE } from './hof-backgrounds.js';
import { trainerPicFor } from './trainer-pics.js';
import { SEAL_SIZE, loadSealImages, sealPixels } from './rival-stamp.js';

export const CARD_W = 270;
export const CARD_H = 480;
export const CARD_SCALE = 4; // 1080 × 1920

// Paleta corta (colores de 5 bits por canal, como la GBA: múltiplos de 8).
export const PAL = {
  bg: '#203050',
  bgDot: '#283860',
  ink: '#101820',
  frameDark: '#384870',
  frameMid: '#7888b8',
  frameLight: '#f8f8f8',
  paper: '#f8f8f0',
  text: '#383838',
  textShadow: '#d0d0c8',
  white: '#f8f8f8',
  whiteShadow: '#101820',
  yellow: '#f8d030',
  yellowDark: '#d8a010',
  blue: '#2858b8',
  blueDark: '#183070',
  muted: '#a8b8d8',
};

// Oscurecido del fondo: cada color de la sala se mezcla con el azul de la tarjeta y se redondea
// a 5 bits. Sale una paleta igual de corta que la sala (≤16 colores), sin degradados.
export const ROOM_DARKEN = 0.6;

// Sello con el logo (scripts/make-logo-stamp.py lo deja a 64 px y en la paleta de la tarjeta).
export const STAMP = { path: 'brand/logo-stamp.png', cx: 228, cy: 441, angle: -7, wear: 0.07 };

// Sello de la variante del rival (fase B): arriba a la derecha, donde no hay nada, girado hacia el
// otro lado que el logo. El cartel «DÍA N» está centrado y crece con las cifras: el sello solo se
// dibuja si queda a su derecha (`rivalSealFits`).
export const RIVAL_SEAL = { cx: 244, cy: 28, angle: 6, wear: 0.04 };
const BANNER_SCALE = 3;
const BANNER_PAD = 24;

/** Caja (cuadrada, ya girada) que ocupa el sello del rival. */
export function rivalSealBox() {
  const a = (Math.abs(RIVAL_SEAL.angle) * Math.PI) / 180;
  const box = Math.ceil(SEAL_SIZE * Math.cos(a) + SEAL_SIZE * Math.sin(a)) + 2;
  const left = Math.round(RIVAL_SEAL.cx - box / 2);
  const top = Math.round(RIVAL_SEAL.cy - box / 2);
  return { left, top, right: left + box, bottom: top + box, box };
}

/** Rectángulo del cartel «DÍA N» (o «VICTORIA») centrado en la tarjeta. */
export function bannerRect(text) {
  const w = textWidth(text) * BANNER_SCALE + BANNER_PAD;
  const h = (GLYPH_H - 2) * BANNER_SCALE + 2 * BANNER_SCALE + 16;
  const left = Math.round(CARD_W / 2 - w / 2);
  return { left, top: 12, right: left + w, bottom: 12 + h };
}

/** ¿Cabe el sello a la derecha del cartel, sin tocarlo? (con 2 px de aire) */
export function rivalSealFits(bannerText) {
  return rivalSealBox().left >= bannerRect(bannerText).right + 2;
}

// Firma de la serie, fija, junto al sello (aparte del @ del jugador, que va con la racha).
export const SERIES_HANDLE = '@ELHORTELANOO';

/**
 * Disposición vertical de la tarjeta (la misma que usa renderShareCard): dónde acaba el panel del
 * nombre del último Pokémon y dónde caen el sello y la firma. Pura, para poder probarla.
 */
export function cardLayout(stampSize = { width: 55, height: 56 }) {
  const bannerH = (GLYPH_H - 2) * BANNER_SCALE + 6 + 16;
  const winY = 12 + bannerH + 6 + (GLYPH_H * 2 + 4) + (GLYPH_H + 2) + (GLYPH_H + 8);
  const cellH = 98;
  const winH = 16 + cellH * 3;
  const lastPlateBottom = winY + 8 + 2 * cellH + 65 + 26;
  const a = (Math.abs(STAMP.angle) * Math.PI) / 180;
  const box = Math.ceil(stampSize.width * Math.cos(a) + stampSize.height * Math.sin(a)) + 2;
  return {
    winY, winH, cellH, lastPlateBottom,
    stampTop: Math.round(STAMP.cy - box / 2),
    stampBottom: Math.round(STAMP.cy - box / 2) + box,
    stampLeft: Math.round(STAMP.cx - box / 2),
    seriesY: CARD_H - 10,
    rivalSeal: rivalSealBox(),
  };
}

// Pie a la izquierda del sello: centrado en FOOT_X y con FOOT_W px para el texto (el sello girado
// empieza hacia x = STAMP.cx − 40).
export const FOOT_X = 96;
export const FOOT_W = 168;

/**
 * Ajusta un texto al ancho `maxW`: prueba los tamaños de `scales` en orden y, si ni con el último
 * cabe, lo recorta con «.». Sirve para cualquier daily nuevo, sea cual sea su nombre o su jefe.
 */
export function fitText(str, maxW, scales = [2, 1]) {
  for (const scale of scales) {
    if (textWidth(str) * scale <= maxW) return { text: str, scale };
  }
  const scale = scales.at(-1);
  let t = str;
  while (t.length > 1 && textWidth(t) * scale > maxW) t = t.slice(0, -2) + '.';
  return { text: t, scale };
}

/** El @ del jugador a tamaño 2 si cabe en `maxW`; si no, a tamaño 1, recortado si hace falta. */
export function fitHandle(handle, maxW) {
  return fitText(handle, maxW, [2, 1]);
}

// Hueco del texto de la cabecera dentro de su panel (x 30–240): a la derecha del entrenador
// (x 14–78) si lo hay.
export function headerTextBox(hasTrainer) {
  const left = hasTrainer ? 82 : 36;
  const right = 234;
  return { cx: Math.round((left + right) / 2), w: right - left };
}

/** Las tres líneas de la cabecera (juego, contra quién, fecha), ya ajustadas al hueco. */
export function headerLines(model, hasTrainer) {
  const box = headerTextBox(hasTrainer);
  return {
    cx: box.cx,
    w: box.w,
    title: fitText(model.title, box.w, [2, 1]),
    versus: fitText(model.boss ? `VICTORIA CONTRA ${model.boss}` : 'VICTORIA', box.w, [1]),
    date: fitText(model.date, box.w, [1]),
  };
}

const sameHandle = (a, b) => String(a || '').replace(/^@/, '').toLowerCase() === String(b || '').replace(/^@/, '').toLowerCase();

/** Número pseudoaleatorio fijo en [0, 1) para un bloque del sello (mismo día, mismo desgaste). */
export function wearNoise(x, y, seed) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Píxeles del sello girado `angle` grados (vecino más próximo, sin suavizado) y desgastado:
 * se pierden bloques de 2×2 al azar (fijo por `seed`) y más en los bordes de la tinta.
 * `src`: { width, height, data } RGBA. Devuelve { width, height, data }.
 */
export function stampPixels(src, angle, seed, wear = STAMP.wear) {
  const a = (angle * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const size = Math.ceil(Math.abs(src.width * cos) + Math.abs(src.height * sin)) + 2;
  const out = new Uint8ClampedArray(size * size * 4);
  const c0 = size / 2;
  const sx0 = src.width / 2;
  const sy0 = src.height / 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = x + 0.5 - c0;
      const dy = y + 0.5 - c0;
      const sx = Math.floor(dx * cos + dy * sin + sx0);
      const sy = Math.floor(-dx * sin + dy * cos + sy0);
      if (sx < 0 || sy < 0 || sx >= src.width || sy >= src.height) continue;
      const i = (sy * src.width + sx) * 4;
      if (src.data[i + 3] < 128) continue;
      // Desgaste: bloques de 2×2, más probable cerca del borde del sello.
      const edge = Math.hypot(dx, dy) / c0;
      if (wearNoise(x >> 1, y >> 1, seed) < wear * (0.4 + edge * edge)) continue;
      const o = (y * size + x) * 4;
      out[o] = src.data[i];
      out[o + 1] = src.data[i + 1];
      out[o + 2] = src.data[i + 2];
      out[o + 3] = 255;
    }
  }
  return { width: size, height: size, data: out };
}

export function darkenColor([r, g, b], amount = ROOM_DARKEN, base = [0x20, 0x30, 0x50]) {
  const mix = (c, k) => Math.round((c * (1 - amount) + k * amount) / 8) * 8;
  return [mix(r, base[0]), mix(g, base[1]), mix(b, base[2])];
}

const MONTHS = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];

/** «12 DIC 2026» desde «2026-12-12». */
export function cardDate(date) {
  const [y, m, d] = date.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** Nombre del archivo PNG. */
export function cardFileName(gameId, date, mode = 'daily') {
  return `hortelanos-daily-${gameId}-${date}${mode === 'lloron' ? '-lloron' : ''}.png`;
}

/**
 * Lo que va en la tarjeta. `entry`: una entrada de hallOfFame(); `game`: { id, name, boss };
 * `instagram`: el @ de este PC o null. Devuelve null si no es una victoria con equipo.
 */
export function cardModel(entry, { game, instagram = null }) {
  if (!entry?.team?.length) return null;
  const lloron = entry.mode === 'lloron';
  // Modo llorón: el cartel lo dice. La tarjeta de daily no cambia.
  const banner = lloron
    ? 'MODO LLORÓN'
    : (Number.isInteger(entry.dayNumber) && entry.dayNumber > 0 ? `DÍA ${entry.dayNumber}` : 'VICTORIA');
  return {
    gameId: game.id,
    title: (game.name || game.id).toUpperCase(),
    boss: (game.boss || '').toUpperCase(),
    banner,
    date: cardDate(entry.date),
    // El @ del jugador; si es el mismo que la firma de la serie, no se repite.
    instagram: instagram && !sameHandle(instagram, SERIES_HANDLE) ? `@${instagram}` : null,
    series: SERIES_HANDLE,
    streak: Number.isInteger(entry.streak) && entry.streak > 0
      ? `RACHA DE DÍAS: ${entry.streak}`
      : null,
    firstWin: Boolean(entry.firstWin),
    team: entry.team.slice(0, 6).map((m) => ({
      name: m.species,
      level: Number.isInteger(m.level) ? `NV. ${m.level}` : '',
      sprite: m.sprite,
      spinda: m.spinda,
      reader: m.reader,
    })),
    room: hofRoomFor(game.id),
    trainer: trainerPicFor(game.id),
    stamp: { ...STAMP, seed: Number(entry.date.replaceAll('-', '')) },
    // Sello del rival: solo si el día lo trae (fase A), la variante se muestra en la tarjeta y no
    // pisa el cartel.
    rivalStamp: entry.rival?.parts?.length && entry.rival.onCard === true && rivalSealFits(banner)
      ? { view: entry.rival, ...RIVAL_SEAL, seed: Number(entry.date.replaceAll('-', '')) ^ 0x5eed }
      : null,
    filename: cardFileName(game.id, entry.date, lloron ? 'lloron' : 'daily'),
  };
}

// --- Dibujo (navegador)

function canvasOf(doc, w, h) {
  const c = doc.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function rect(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

/** Ventana de diálogo estilo GBA: borde oscuro, banda media, filete claro, esquinas en escalón. */
function gbaWindow(ctx, x, y, w, h, backdrop = null) {
  // contorno exterior con esquinas recortadas
  rect(ctx, x + 2, y, w - 4, h, PAL.ink);
  rect(ctx, x, y + 2, w, h - 4, PAL.ink);
  rect(ctx, x + 1, y + 1, w - 2, h - 2, PAL.ink);
  // banda media
  rect(ctx, x + 2, y + 1, w - 4, h - 2, PAL.frameMid);
  rect(ctx, x + 1, y + 2, w - 2, h - 4, PAL.frameMid);
  // filete oscuro interior y claro
  rect(ctx, x + 4, y + 4, w - 8, h - 8, PAL.frameDark);
  rect(ctx, x + 5, y + 5, w - 10, h - 10, PAL.frameLight);
  // papel, o la sala del fondo vista a través de la ventana
  if (backdrop) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 6, y + 6, w - 12, h - 12);
    ctx.clip();
    ctx.drawImage(backdrop, 0, 0);
    ctx.restore();
  } else {
    rect(ctx, x + 6, y + 6, w - 12, h - 12, PAL.paper);
  }
  // remaches de las esquinas
  for (const [cx, cy] of [[x + 2, y + 2], [x + w - 4, y + 2], [x + 2, y + h - 4], [x + w - 4, y + h - 4]]) {
    rect(ctx, cx, cy, 2, 2, PAL.frameLight);
  }
}

/** Cartel «DÍA N»: placa azul con borde, y el texto amarillo con contorno azul oscuro. */
function banner(ctx, text, cx, y) {
  const scale = BANNER_SCALE;
  const tw = textWidth(text) * scale;
  const th = (GLYPH_H - 2) * scale; // sin la zona de acentos
  const w = tw + BANNER_PAD;
  const h = th + 2 * scale + 16; // sitio para el acento de «DÍA»
  const x = Math.round(cx - w / 2);
  rect(ctx, x + 2, y, w - 4, h, PAL.ink);
  rect(ctx, x, y + 2, w, h - 4, PAL.ink);
  rect(ctx, x + 1, y + 1, w - 2, h - 2, PAL.ink);
  rect(ctx, x + 2, y + 2, w - 4, h - 4, PAL.blue);
  rect(ctx, x + 2, y + h - 5, w - 4, 3, PAL.blueDark); // sombra inferior plana
  const ty = y + 6;
  drawText(ctx, text, cx, ty + 1, { scale, color: PAL.yellowDark, outline: [PAL.blueDark, 2], align: 'center' });
  drawText(ctx, text, cx, ty, { scale, color: PAL.yellow, align: 'center' });
  return h;
}

/** Panel sólido de 1 px de borde (sin brillo). */
function plate(ctx, x, y, w, h, fill = PAL.ink) {
  rect(ctx, x, y, w, h, PAL.frameDark);
  rect(ctx, x + 1, y + 1, w - 2, h - 2, fill);
}

function drawRoom(ctx, doc, img, W, H) {
  const c = canvasOf(doc, img.width, img.height);
  const rctx = c.getContext('2d');
  rctx.drawImage(img, 0, 0);
  const data = rctx.getImageData(0, 0, img.width, img.height);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    const [r, g, b] = darkenColor([px[i], px[i + 1], px[i + 2]]);
    px[i] = r; px[i + 1] = g; px[i + 2] = b;
  }
  rctx.putImageData(data, 0, 0);
  const w = img.width * ROOM_SCALE;
  const h = img.height * ROOM_SCALE;
  ctx.drawImage(c, Math.floor((W - w) / 2), Math.floor((H - h) / 2), w, h);
  // Copia del fondo ya pintado (sala incluida), para verla dentro de la ventana del equipo.
  const full = canvasOf(doc, W, H);
  full.getContext('2d').drawImage(ctx.canvas, 0, 0);
  return full;
}

async function drawStamp(ctx, doc, stamp, resolveUrl) {
  const img = await loadImage(doc, resolveUrl(stamp.path));
  if (!img) return;
  const c = canvasOf(doc, img.width, img.height);
  const sctx = c.getContext('2d');
  sctx.drawImage(img, 0, 0);
  const src = sctx.getImageData(0, 0, img.width, img.height);
  const px = stampPixels(src, stamp.angle, stamp.seed, stamp.wear);
  const out = canvasOf(doc, px.width, px.height);
  const octx = out.getContext('2d');
  const data = octx.createImageData(px.width, px.height);
  data.data.set(px.data);
  octx.putImageData(data, 0, 0);
  ctx.drawImage(out, Math.round(stamp.cx - px.width / 2), Math.round(stamp.cy - px.height / 2));
}

async function drawRivalSeal(ctx, doc, seal, resolveUrl) {
  const images = await loadSealImages(doc, seal.view, resolveUrl);
  const plate = images ? sealPixels(images) : null;
  if (!plate) return; // sin todas las imágenes, sin sello: nunca a medias
  const px = stampPixels(plate, seal.angle, seal.seed, seal.wear);
  const out = canvasOf(doc, px.width, px.height);
  const octx = out.getContext('2d');
  const data = octx.createImageData(px.width, px.height);
  data.data.set(px.data);
  octx.putImageData(data, 0, 0);
  ctx.drawImage(out, Math.round(seal.cx - px.width / 2), Math.round(seal.cy - px.height / 2));
}

function loadImage(doc, url) {
  return new Promise((resolve) => {
    const img = new (doc.defaultView.Image)();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function monImage(doc, mon, resolveUrl) {
  if (mon.spinda && mon.reader) {
    const px = spindaPixels(mon.reader, mon.spinda.personality, mon.spinda.shiny);
    if (px) {
      const c = canvasOf(doc, 64, 64);
      const ctx = c.getContext('2d');
      const img = ctx.createImageData(64, 64);
      img.data.set(px);
      ctx.putImageData(img, 0, 0);
      return c;
    }
  }
  return mon.sprite ? loadImage(doc, resolveUrl(mon.sprite)) : null;
}

/**
 * Dibuja la tarjeta y devuelve un canvas de 1080×1920. `resolveUrl(path)` convierte las rutas
 * de sprite (relativas a runner/) en URL.
 */
export async function renderShareCard(model, { doc = globalThis.document, resolveUrl }) {
  const images = await Promise.all(model.team.map((m) => monImage(doc, m, resolveUrl)));
  const trainer = model.trainer ? await loadImage(doc, resolveUrl(model.trainer)) : null;

  const low = canvasOf(doc, CARD_W, CARD_H);
  const ctx = low.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const W = CARD_W;
  const text = (t, x, y, opts) => drawText(ctx, t, x, y, opts);

  // Fondo liso con una trama de puntos de 2 colores (sin degradado).
  rect(ctx, 0, 0, W, CARD_H, PAL.bg);
  for (let y = 2; y < CARD_H; y += 8) for (let x = (y / 8) % 2 ? 6 : 2; x < W; x += 8) rect(ctx, x, y, 1, 1, PAL.bgDot);
  // Sala del Hall of Fame del juego, ×ROOM_SCALE, centrada y oscurecida (si la hay).
  const room = model.room ? await loadImage(doc, resolveUrl(model.room.path)) : null;
  const backdrop = room ? drawRoom(ctx, doc, room, W, CARD_H) : null;
  // Paneles sólidos detrás del texto, para que se lea sobre la sala.
  const plates = Boolean(room);

  // Cabecera: cartel, juego, contra quién y fecha.
  let y = 12;
  y += banner(ctx, model.banner, W / 2, y) + 6;
  const headTop = y - 4;
  const headH = GLYPH_H * 4 + 14;
  if (plates || trainer) plate(ctx, 30, headTop, W - 60, headH);
  // Con el entrenador a la izquierda, el texto se corre a la derecha para no pisarlo, y cada
  // línea se ajusta al hueco (nombre del daily y jefe pueden ser largos en un daily nuevo).
  const head = headerLines(model, Boolean(trainer));
  const tx = head.cx;
  const { title, versus } = head;
  text(title.text, tx, y + (title.scale === 1 ? GLYPH_H / 2 : 0), { scale: title.scale, color: PAL.white, shadow: PAL.whiteShadow, align: 'center' });
  y += GLYPH_H * 2 + 4;
  text(versus.text, tx, y, { color: PAL.yellow, shadow: PAL.whiteShadow, align: 'center' });
  y += GLYPH_H + 2;
  text(head.date.text, tx, y, { color: PAL.muted, shadow: PAL.whiteShadow, align: 'center' });
  y += GLYPH_H + 8;
  // El entrenador derrotado, de pie sobre el borde inferior del panel de la cabecera.
  if (trainer) ctx.drawImage(trainer, 14, headTop + headH - 64, 64, 64);

  // Ventana con el equipo en rejilla 2×3.
  const winX = 9;
  const winW = W - 18;
  const cellW = Math.floor((winW - 16) / 2);
  const cellH = 98;
  const winH = 16 + cellH * 3;
  gbaWindow(ctx, winX, y, winW, winH, backdrop);
  model.team.forEach((mon, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const cx = winX + 8 + col * cellW + Math.floor(cellW / 2);
    const top = y + 8 + row * cellH;
    const img = images[i];
    if (img) ctx.drawImage(img, cx - 32, top + 4, 64, 64);
    if (backdrop) {
      // Panel sólido bajo el nombre y el nivel, para leerlos sobre la sala.
      const pw = Math.max(textWidth(mon.name), mon.level ? textWidth(mon.level.toUpperCase()) : 0) + 10;
      plate(ctx, cx - Math.ceil(pw / 2), top + 65, pw, mon.level ? 26 : 14, PAL.paper);
    }
    text(mon.name, cx, top + 68, { color: PAL.text, shadow: PAL.textShadow, align: 'center' });
    if (mon.level) text(mon.level.toUpperCase(), cx, top + 80, { color: PAL.frameDark, align: 'center' });
  });
  if (!backdrop) {
    // separadores de la rejilla (1 px)
    rect(ctx, winX + 8 + cellW, y + 10, 1, winH - 20, PAL.textShadow);
    for (let r = 1; r < 3; r += 1) rect(ctx, winX + 10, y + 8 + r * cellH, winW - 20, 1, PAL.textShadow);
  }
  y += winH + 10;

  // Pie: @, racha y la marca. Con sello (abajo a la derecha), el @ y la racha van a su izquierda.
  const fx = model.stamp ? FOOT_X : W / 2;
  const footH = (model.instagram ? GLYPH_H * 2 + 2 : 0) + (model.streak ? GLYPH_H : 0) + 8;
  if (plates && footH > 8) plate(ctx, fx - FOOT_W / 2 - 6, y - 4, FOOT_W + 12, footH);
  if (model.instagram) {
    // A la izquierda del sello caben FOOT_W px: un @ largo baja a tamaño 1 y, si aún no cabe,
    // se corta (Instagram admite hasta 30 caracteres).
    const { text: handle, scale } = fitHandle(model.instagram, FOOT_W);
    text(handle, fx, y + (scale === 1 ? GLYPH_H / 2 : 0), { scale, color: PAL.white, shadow: PAL.whiteShadow, align: 'center' });
    y += GLYPH_H * 2 + 2;
  }
  if (model.streak) text(model.streak, fx, y, { color: PAL.yellow, shadow: PAL.whiteShadow, align: 'center' });
  text("HORTELANO'S DAILY", fx, CARD_H - 14, { color: PAL.muted, shadow: PAL.whiteShadow, align: 'center' });

  // Sello del logo, estampado encima de todo, y la firma de la serie debajo.
  if (model.stamp) await drawStamp(ctx, doc, model.stamp, resolveUrl);
  // El sello del rival es un adorno: si algo falla al dibujarlo, la tarjeta sale igual, sin él.
  if (model.rivalStamp) {
    try { await drawRivalSeal(ctx, doc, model.rivalStamp, resolveUrl); } catch (err) { console.warn('Tarjeta: no se pudo dibujar el sello del rival', err); }
  }
  if (model.series) {
    text(model.series, model.stamp ? model.stamp.cx : W / 2, CARD_H - 10, { color: PAL.yellow, shadow: PAL.whiteShadow, align: 'center' });
  }

  const out = canvasOf(doc, W * CARD_SCALE, CARD_H * CARD_SCALE);
  const octx = out.getContext('2d');
  octx.imageSmoothingEnabled = false;
  octx.drawImage(low, 0, 0, out.width, out.height);
  return out;
}

/** Guarda el canvas como PNG (en escritorio va a Descargas, como la exportación). */
export function downloadCard(canvas, filename, doc = globalThis.document) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) { reject(new Error('No se pudo crear la imagen')); return; }
      const url = URL.createObjectURL(blob);
      const a = doc.createElement('a');
      a.href = url;
      a.download = filename;
      doc.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      resolve();
    }, 'image/png');
  });
}

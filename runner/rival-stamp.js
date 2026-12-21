// Sello de la variante del rival (fase B): contra qué equipo de CINTIA o con qué compañero de
// STEVEN se ganó un día. Se dibuja en la tarjeta (arriba a la derecha, girado y desgastado como el
// sello del logo) y en miniatura en cada entrada del Hall of Fame.
//
// - Modelo (`rivalStampView`): puro, sale de `day.rival` + `day.rom` (fase A) y de la tabla de
//   `rival-variant.js`. Un día sin dato, un juego sin variantes o una ROM que no se conoce dan
//   null: nunca se adivina ni se dibuja medio sello.
// - Píxeles (`sealPixels`): puros, sobre arrays RGBA. Las imágenes de 64×64 se reducen a la mitad
//   por bloques de 2×2 (el color que más se repite, sin mezclas) y se colocan en una placa de
//   papel con borde, a escala entera.
// - Dibujo (`renderSeal`): necesita un documento con canvas.

import { variantInfo } from './rival-variant.js';
import { frontSpritePath } from './front-sprites.js';
import { packAssetUrl, packForGame, packForRom } from './pack-v2.js';
import { trainerStampPic } from './trainer-pics.js';
import { teamReaderFor } from './history-team.js';

/** Lado de la placa del sello (px de la tarjeta, sin girar). */
export const SEAL_SIZE = 45;

const SEAL_COLORS = {
  ink: [0x10, 0x18, 0x20],
  edge: [0x78, 0x88, 0xb8],
  paper: [0xf8, 0xf8, 0xf0],
};

/**
 * Qué dibuja el sello de un día, o null si no hay sello.
 * @param {object} day  día del historial ({ rival: { v }, rom })
 * @param {object} manifest manifest del daily (para el lector de sprites)
 * @returns {{ id: string, label: string, onCard: boolean, parts: Array<{ kind: 'species'|'trainer'|'image', path: string }> } | null}
 */
export function rivalStampView(day, manifest) {
  const id = day?.rival?.v;
  if (typeof id !== 'string' || !id) return null;
  const info = variantInfo(day.rom ?? null, id, null, manifest?.id ?? null);
  const stamp = info?.stamp;
  if (!stamp) return null;
  const parts = [];
  if (Number.isInteger(stamp.species)) {
    const reader = teamReaderFor(manifest);
    const spriteSet = day.pack?.spriteSet ?? packForRom(day.rom)?.spriteSet ?? packForGame(manifest?.id)?.spriteSet ?? null;
    const path = reader ? frontSpritePath(reader, stamp.species, spriteSet) : null;
    if (!path) return null;
    parts.push({ kind: 'species', path });
  }
  // Imagen del propio pack (`stamp.image`, solo v2): la URL ya sale resuelta dentro de su carpeta.
  if (typeof stamp.image === 'string') {
    const path = packAssetUrl(packForRom(day.rom)?.game ?? manifest?.id ?? null, stamp.image);
    if (!path) return null; // medio sello nunca
    parts.push({ kind: 'image', path });
  }
  if (Array.isArray(stamp.trainers)) {
    for (const key of stamp.trainers) {
      const path = trainerStampPic(key);
      if (!path) return null; // medio sello nunca
      parts.push({ kind: 'trainer', path });
    }
  }
  // `onCard`: false en las variantes reservadas (`hideOnCard`): salen en el Hall of Fame, nunca en la tarjeta que se comparte.
  return parts.length ? { id, label: info.label, parts, onCard: !info.hideOnCard } : null;
}

const OUTLINE_MAX = 56; // contorno: casi negro (ningún canal pasa de este valor)
const l = (k) => 0.299 * (k >> 16) + 0.587 * ((k >> 8) & 255) + 0.114 * (k & 255);
const isOutline = (k) => Math.max(k >> 16, (k >> 8) & 255, k & 255) < OUTLINE_MAX;

/** Caja que ocupan los píxeles opacos de una imagen RGBA, o null si no hay ninguno. */
export function opaqueBox(img) {
  let x0 = img.width, y0 = img.height, x1 = -1, y1 = -1;
  for (let y = 0; y < img.height; y += 1) {
    for (let x = 0; x < img.width; x += 1) {
      if (img.data[(y * img.width + x) * 4 + 3] < 128) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Reduce a la mitad una imagen RGBA recortada a sus píxeles opacos: cada bloque de 2×2 da un
 * píxel con el color que más se repite (sin mezclas). Con empate o con un contorno oscuro en el
 * bloque gana el más oscuro, para que las siluetas no se queden sin borde. Un bloque con menos de
 * 2 píxeles opacos queda transparente.
 */
export function halve(img) {
  const box = opaqueBox(img);
  if (!box) return { width: 0, height: 0, data: new Uint8ClampedArray(0) };
  const x0 = box.x - (box.x % 2);
  const y0 = box.y - (box.y % 2);
  const w = Math.ceil((box.x + box.w - x0) / 2);
  const h = Math.ceil((box.y + box.h - y0) / 2);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let by = 0; by < h; by += 1) {
    for (let bx = 0; bx < w; bx += 1) {
      const colors = new Map();
      for (let dy = 0; dy < 2; dy += 1) {
        for (let dx = 0; dx < 2; dx += 1) {
          const x = x0 + bx * 2 + dx;
          const y = y0 + by * 2 + dy;
          if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
          const i = (y * img.width + x) * 4;
          if (img.data[i + 3] < 128) continue;
          const k = (img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2];
          colors.set(k, (colors.get(k) ?? 0) + 1);
        }
      }
      const total = [...colors.values()].reduce((a, b) => a + b, 0);
      if (total < 2) continue;
      const entries = [...colors];
      const dark = entries.filter(([k]) => isOutline(k));
      const pool = dark.length ? dark : entries;
      // Contorno oscuro: el más oscuro. Si no, el que más se repite y, con empate, el más oscuro.
      const pick = pool.reduce((best, cur) => {
        if (!dark.length && cur[1] !== best[1]) return cur[1] > best[1] ? cur : best;
        return l(cur[0]) < l(best[0]) ? cur : best;
      })[0];
      const o = (by * w + bx) * 4;
      out[o] = pick >> 16;
      out[o + 1] = (pick >> 8) & 255;
      out[o + 2] = pick & 255;
      out[o + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

const put = (data, size, x, y, [r, g, b]) => {
  const o = (y * size + x) * 4;
  data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
};

/**
 * Placa del sello (SEAL_SIZE × SEAL_SIZE, RGBA) con las imágenes ya reducidas una al lado de
 * otra y centradas, con los pies en la misma línea. `images`: RGBA de 64×64 (o lo que
 * sea) en el orden en que se dibujan. Con una placa llena de píxeles no opacos devuelve null.
 */
export function sealPixels(images) {
  const size = SEAL_SIZE;
  const data = new Uint8ClampedArray(size * size * 4);
  // Placa con las esquinas en escalón: tinta, filete medio y papel.
  const inside = (x, y, inset) => {
    const a = x - inset, b = y - inset, s = size - 2 * inset;
    if (a < 0 || b < 0 || a >= s || b >= s) return false;
    const cx = Math.min(a, s - 1 - a), cy = Math.min(b, s - 1 - b);
    return cx + cy >= 2; // recorta la esquina un escalón
  };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (inside(x, y, 0)) put(data, size, x, y, SEAL_COLORS.ink);
      if (inside(x, y, 1)) put(data, size, x, y, SEAL_COLORS.edge);
      if (inside(x, y, 2)) put(data, size, x, y, SEAL_COLORS.paper);
    }
  }
  const small = images.map(halve).filter((im) => im.width > 0);
  if (small.length !== images.length) return null;
  const gap = 2;
  const totalW = small.reduce((a, im) => a + im.width, 0) + gap * (small.length - 1);
  const room = size - 6; // margen de 3 px por lado
  if (totalW > room || small.some((im) => im.height > room)) return null;
  const maxH = Math.max(...small.map((im) => im.height));
  const base = Math.floor((size - maxH) / 2) + maxH; // el grupo centrado y las figuras apoyadas en la misma línea
  let x = Math.floor((size - totalW) / 2);
  for (const im of small) {
    const top = base - im.height;
    for (let yy = 0; yy < im.height; yy += 1) {
      for (let xx = 0; xx < im.width; xx += 1) {
        const i = (yy * im.width + xx) * 4;
        if (im.data[i + 3] < 128) continue;
        put(data, size, x + xx, top + yy, [im.data[i], im.data[i + 1], im.data[i + 2]]);
      }
    }
    x += im.width + gap;
  }
  return { width: size, height: size, data };
}

function canvasOf(doc, w, h) {
  const c = doc.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function loadImage(doc, url) {
  return new Promise((resolve) => {
    const img = new (doc.defaultView.Image)();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** Píxeles RGBA de las imágenes del sello, o null si falta alguna (nunca medio sello). */
export async function loadSealImages(doc, view, resolveUrl) {
  const out = [];
  for (const part of view.parts) {
    const img = await loadImage(doc, resolveUrl(part.path));
    if (!img) return null;
    const c = canvasOf(doc, img.width, img.height);
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    out.push(ctx.getImageData(0, 0, img.width, img.height));
  }
  return out;
}

/** Canvas SEAL_SIZE × SEAL_SIZE con el sello sin girar ni desgastar (miniatura), o null. */
export async function renderSeal(doc, view, resolveUrl) {
  const images = await loadSealImages(doc, view, resolveUrl);
  const px = images ? sealPixels(images) : null;
  if (!px) {
    if (images) console.warn(`Sello del rival: ${view.id} no cabe en la placa`);
    return null;
  }
  const c = canvasOf(doc, px.width, px.height);
  const ctx = c.getContext('2d');
  const data = ctx.createImageData(px.width, px.height);
  data.data.set(px.data);
  ctx.putImageData(data, 0, 0);
  return c;
}

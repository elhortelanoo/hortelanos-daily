// El álbum de sellos de «Mundo de Campeones»: las 16 caras del juego, apagadas, plateadas o doradas.
// Lo pintan la portada de mundo/ y el menú. Los estilos, en shared/mundo-album.css; las caras, en
// mundo/img/caras.png (16 de 24 x 32 en fila, en el orden fijo de los campeones; sacadas de la pantalla de elegir
// campeón del propio juego).

import { GOLD, normalizeStamps } from './mundo-sellos.js';
import { lang, t } from './i18n.js';

/** Las caras que enseña el álbum: las 16 de siempre, haya los sellos que haya. */
export const ALBUM_COUNT = 16;

// Nombres propios, como salen en el juego. El orden es el del protocolo y no cambia.
const NAMES = {
  es: ['RED', 'AZUL', 'GIOVANNI', 'LANCE', 'GOLD', 'SILVER', 'BLANCA', 'DÉBORA', 'STEVEN', 'PLUBIO', 'AURA', 'BLASCO', 'CINTIA', 'MAYA', 'ISRAEL', 'HELIO'], // i18n-ok: nombres
  en: ['RED', 'BLUE', 'GIOVANNI', 'LANCE', 'ETHAN', 'SILVER', 'WHITNEY', 'CLAIR', 'STEVEN', 'WALLACE', 'MAY', 'WALLY', 'CYNTHIA', 'DAWN', 'BARRY', 'CYRUS'], // i18n-ok: nombres
};

export const championName = (n, language = lang()) => NAMES[language]?.[n] ?? NAMES.es[n] ?? '';

export const albumCount = (stamps) => t('mundo.cuenta', {
  n: Object.keys(normalizeStamps(stamps).sellos).filter((n) => Number(n) < ALBUM_COUNT).length,
});

/** La rejilla de caras. */
export function albumGrid(doc, stamps) {
  const { sellos } = normalizeStamps(stamps);
  const grid = doc.createElement('ul');
  grid.className = 'mundo-album';
  for (let n = 0; n < ALBUM_COUNT; n += 1) {
    const sello = sellos[n]?.sello ?? null;
    const item = doc.createElement('li');
    item.className = 'mundo-cara';
    item.dataset.sello = sello ?? 'no';
    const key = sello ? (sello === GOLD ? 'mundo.selloOro' : 'mundo.selloPlata') : 'mundo.selloNo';
    const label = t(key, { campeon: championName(n) });
    item.title = label;
    const face = doc.createElement('span');
    face.className = 'mundo-cara-foto';
    face.setAttribute('role', 'img');
    face.setAttribute('aria-label', label);
    face.style.backgroundPositionX = `${(n / (ALBUM_COUNT - 1)) * 100}%`;
    item.append(face);
    grid.append(item);
  }
  return grid;
}

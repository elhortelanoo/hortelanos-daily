// El álbum de sellos de «Mundo de Campeones»: las caras del juego que el jugador tiene abiertas, apagadas,
// plateadas o doradas, y la medalla de Liga de quien la tenga. Lo pintan la portada de mundo/ y el menú. Los
// estilos, en shared/mundo-album.css. Las 16 caras de siempre están en mundo/img/caras.png (de 24 x 32 en fila,
// en el orden fijo de los campeones; sacadas de la pantalla de elegir campeón del propio juego). Las demás van
// una por archivo, igual que sus nombres, y no se piden hasta que ese campeón está abierto.

import { BASE_CHAMPIONS, CHAMPION_COUNT, GOLD, normalizeStamps, unlockedCount } from './mundo-sellos.js';
import { normalizeMedals } from './mundo-medallas.js';
import { lang, t } from './i18n.js';

/** Las caras que están siempre, haya los sellos que haya. */
export const ALBUM_COUNT = BASE_CHAMPIONS;
/** El último no tiene medalla de Liga. */
const MEDAL_CHAMPIONS = CHAMPION_COUNT - 1;

// Nombres propios, como salen en el juego. El orden es el del protocolo y no cambia.
const NAMES = {
  es: ['RED', 'AZUL', 'GIOVANNI', 'LANCE', 'GOLD', 'SILVER', 'BLANCA', 'DÉBORA', 'STEVEN', 'PLUBIO', 'AURA', 'BLASCO', 'CINTIA', 'MAYA', 'ISRAEL', 'HELIO'], // i18n-ok: nombres
  en: ['RED', 'BLUE', 'GIOVANNI', 'LANCE', 'ETHAN', 'SILVER', 'WHITNEY', 'CLAIR', 'STEVEN', 'WALLACE', 'MAY', 'WALLY', 'CYNTHIA', 'DAWN', 'BARRY', 'CYRUS'], // i18n-ok: nombres
};

const extra = new Map();
const asked = new Map();
// En base64 para que no salten a la vista al buscar en el repositorio: no es ninguna protección.
const decode = (text) => new TextDecoder().decode(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));

/** Pide el nombre de un campeón de los que se abren. Sin red o sin archivo se queda sin él. */
export function loadName(n, fetchFn = globalThis.fetch) {
  if (!Number.isInteger(n) || n < ALBUM_COUNT || n >= CHAMPION_COUNT || extra.has(n)) return Promise.resolve();
  if (!asked.has(n)) {
    asked.set(n, (async () => {
      try {
        const res = await fetchFn(new URL(`mundo-campeones/${n}.json`, import.meta.url));
        if (!res.ok) return;
        const data = await res.json();
        extra.set(n, { es: decode(data.es), en: decode(data.en) });
      } catch { /* se volverá a pedir */ } finally {
        asked.delete(n);
      }
    })());
  }
  return asked.get(n);
}

export const championName = (n, language = lang()) => NAMES[language]?.[n] ?? extra.get(n)?.[language]
  ?? NAMES.es[n] ?? extra.get(n)?.es ?? '';

export function albumCount(stamps) {
  const total = unlockedCount(stamps);
  return t('mundo.cuenta', { n: Object.keys(normalizeStamps(stamps).sellos).filter((n) => Number(n) < total).length, total });
}

/** «Liga: 3 de 16»: solo cuentan los abiertos. */
export function medalCount(medals, stamps) {
  const total = Math.min(unlockedCount(stamps), MEDAL_CHAMPIONS);
  return t('mundo.medallasCuenta', { n: Object.keys(normalizeMedals(medals).medallas).filter((n) => Number(n) < total).length, total });
}

/** La rejilla de caras. */
export function albumGrid(doc, stamps, medals) {
  const { sellos } = normalizeStamps(stamps);
  const { medallas } = normalizeMedals(medals);
  const grid = doc.createElement('ul');
  grid.className = 'mundo-album';
  for (let n = 0; n < unlockedCount(stamps); n += 1) {
    const sello = sellos[n]?.sello ?? null;
    const medal = n < MEDAL_CHAMPIONS && Object.hasOwn(medallas, n);
    const item = doc.createElement('li');
    item.className = 'mundo-cara';
    item.dataset.sello = sello ?? 'no';
    const face = doc.createElement('span');
    face.className = 'mundo-cara-foto';
    face.setAttribute('role', 'img');
    const name = () => {
      const key = sello ? (sello === GOLD ? 'mundo.selloOro' : 'mundo.selloPlata') : 'mundo.selloNo';
      const text = t(key, { campeon: championName(n) });
      const label = medal ? t('mundo.conMedalla', { sello: text }) : text;
      item.title = label;
      face.setAttribute('aria-label', label);
    };
    name();
    if (n < ALBUM_COUNT) face.style.backgroundPositionX = `${(n / (ALBUM_COUNT - 1)) * 100}%`;
    else {
      face.style.backgroundImage = `url("${new URL(`../mundo/img/caras/${n}.png`, import.meta.url).href}")`;
      face.style.backgroundSize = '100% 100%';
      void loadName(n).then(name);
    }
    item.append(face);
    if (medal) {
      const mark = doc.createElement('span');
      mark.className = 'mundo-medalla';
      mark.setAttribute('aria-hidden', 'true');
      item.append(mark);
    }
    grid.append(item);
  }
  return grid;
}

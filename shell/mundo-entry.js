// La entrada de «Mundo de Campeones» en el menú. No es un daily: no entra en el selector ni en nada suyo.
// Con «enabled: false» (catalog/extras.json) o sin el pack, este módulo no toca el menú.
// Hay dos diseños para elegir: ?menu=a (una tarjeta bajo el daily) y ?menu=b (dos pestañas arriba).
import { lang, t } from '../shared/i18n.js';
import { albumCount, albumGrid } from '../shared/mundo-album.js';
import { loadExtra, loadPack, previewOn } from '../shared/mundo-extra.js';
import { loadStamps } from '../shared/mundo-sellos.js';

const MENU_KEY = 'hortelano:mundo:menu';
const HREF = '../mundo/';
let tabActive = false;

/** Con la pestaña de Mundo delante, las flechas e Intro no son del selector de dailies. */
export const mundoTabActive = () => tabActive;

function design() {
  const asked = new URLSearchParams(location.search).get('menu');
  try {
    if (asked === 'a' || asked === 'b') sessionStorage.setItem(MENU_KEY, asked);
    return sessionStorage.getItem(MENU_KEY) === 'b' ? 'b' : 'a';
  } catch {
    return asked === 'b' ? 'b' : 'a';
  }
}

export async function initMundoEntry() {
  const preview = previewOn();
  const entry = await loadExtra();
  if (!entry || (!entry.enabled && !preview)) return;
  if (!await loadPack(entry, lang())) return;
  await Promise.all(['../shared/mundo-album.css', './mundo.css'].map((path) => addStyle(new URL(path, import.meta.url))));
  if (design() === 'b') addTabs(entry);
  else addCard(entry);
  // Un progreso importado (o deshecho) trae sellos: se repintan.
  window.addEventListener('hortelano:mundo:sellos', () => {
    const stamps = loadStamps(localStorage);
    for (const grid of document.querySelectorAll('.mundo-album')) grid.replaceWith(albumGrid(document, stamps));
    for (const count of document.querySelectorAll('.mundo-card-count')) count.textContent = albumCount(stamps);
    document.querySelector('.mundo-card')?.setAttribute('aria-label', `${entry.name}. ${t('mundo.lema')} ${albumCount(stamps)}`);
  });
}

function addStyle(href) {
  return new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.onload = resolve;
    link.onerror = resolve;
    document.head.append(link);
  });
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A: tarjeta ancha con el mapa de fondo y los sellos, debajo de «Jugar»: lo de arriba no se mueve. */
function addCard(entry) {
  const stamps = loadStamps(localStorage);
  const card = el('a', 'mundo-card');
  card.href = HREF;
  card.setAttribute('aria-label', `${entry.name}. ${t('mundo.lema')} ${albumCount(stamps)}`);
  const head = el('span', 'mundo-card-head');
  head.append(el('span', 'mundo-card-name', entry.name), el('span', 'mundo-card-count', albumCount(stamps)));
  card.append(head, el('span', 'mundo-card-lema', t('mundo.lema')), albumGrid(document, stamps));
  const before = document.querySelector('.select-stage .progress-nav');
  if (before) before.before(card);
  else document.querySelector('.select-stage')?.append(card);
}

/** B: pestañas «Dailies» y «Mundo de Campeones»; la segunda enseña su portada en el sitio del menú. */
function addTabs(entry) {
  const anchor = document.querySelector('.lang-anchor');
  const layout = document.querySelector('.menu-layout');
  if (!anchor || !layout) return;
  const panel = buildCover(entry);
  const list = el('div', 'mundo-tabs');
  list.setAttribute('role', 'tablist');
  list.setAttribute('aria-label', t('mundo.pestanas'));
  const tabs = [t('mundo.pestanaDailies'), entry.name].map((label, index) => {
    const tab = el('button', 'mundo-tab', label);
    tab.type = 'button';
    tab.id = `mundo-tab-${index}`;
    tab.setAttribute('role', 'tab');
    tab.addEventListener('click', () => select(index));
    return tab;
  });
  panel.setAttribute('aria-labelledby', tabs[1].id);
  const select = (index) => {
    tabActive = index === 1;
    layout.classList.toggle('is-mundo', tabActive);
    panel.hidden = !tabActive;
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
    });
  };
  list.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    // Que no las coja también el selector de dailies.
    event.preventDefault();
    event.stopPropagation();
    const next = event.key === 'ArrowLeft' || event.key === 'Home' ? 0 : 1;
    select(next);
    tabs[next].focus();
  });
  list.append(...tabs);
  anchor.classList.add('has-mundo-tabs');
  anchor.append(list);
  layout.classList.add('has-mundo-tabs');
  layout.append(panel);
  select(0);
}

function buildCover(entry) {
  const stamps = loadStamps(localStorage);
  const panel = el('section', 'mundo-cover');
  panel.id = 'mundo-cover';
  panel.setAttribute('role', 'tabpanel');
  const modes = el('ul', 'mundo-modes');
  for (const [name, desc] of [['mundo.combate', 'mundo.combateDesc'], ['mundo.liga', 'mundo.ligaDesc'], ['mundo.arcade', 'mundo.arcadeDesc']]) {
    const item = el('li', 'mundo-mode');
    item.append(el('strong', '', t(name)), el('span', '', t(desc)));
    modes.append(item);
  }
  const play = el('a', 'mundo-enter', t('mundo.entrar'));
  play.href = HREF;
  const head = el('div', 'mundo-cover-head');
  head.append(el('h3', '', t('mundo.album')), el('span', 'mundo-card-count', albumCount(stamps)));
  panel.append(
    el('h2', 'mundo-cover-name', entry.name), el('p', 'mundo-card-lema', t('mundo.lema')),
    modes, play, head, albumGrid(document, stamps), el('p', 'mundo-cover-note', t('mundo.albumNota')),
  );
  return panel;
}

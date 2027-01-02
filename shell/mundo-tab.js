// La pestaña «Mundo de Campeones» del menú, por secciones: cada una es una función que devuelve su bloque.
// Para sumar otra, se escribe la suya y se añade a SECTIONS.
import { t } from '../shared/i18n.js';
import { albumCount, albumGrid, medalCount } from '../shared/mundo-album.js';
import { loadMedals } from '../shared/mundo-medallas.js';
import { loadStamps } from '../shared/mundo-sellos.js';

export const HREF = '../mundo/';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function section(name, ...children) {
  const node = el('div', `mundo-section mundo-section-${name}`);
  node.append(...children);
  return node;
}

function modos() {
  const list = el('ul', 'mundo-modes');
  for (const [name, desc] of [['mundo.combate', 'mundo.combateDesc'], ['mundo.liga', 'mundo.ligaDesc'], ['mundo.arcade', 'mundo.arcadeDesc']]) {
    const item = el('li', 'mundo-mode');
    item.append(el('strong', '', t(name)), el('span', '', t(desc)));
    list.append(item);
  }
  return section('modos', list);
}

function jugar() {
  const play = el('a', 'mundo-enter', t('mundo.entrar'));
  play.href = HREF;
  return section('jugar', play);
}

function sellos() {
  const stamps = loadStamps();
  const medals = loadMedals();
  const head = el('div', 'mundo-cover-head');
  head.append(el('h3', '', t('mundo.album')), el('span', 'mundo-cover-count', albumCount(stamps)), el('span', 'mundo-cover-count', medalCount(medals, stamps)));
  return section('sellos', head, albumGrid(document, stamps, medals), el('p', 'mundo-cover-note', t('mundo.albumNota')));
}

const SECTIONS = [modos, jugar, sellos];

export function buildMundoTab(entry) {
  const panel = el('section', 'mundo-cover');
  panel.id = 'mundo-cover';
  panel.setAttribute('role', 'tabpanel');
  panel.append(el('h2', 'mundo-cover-name', entry.name), el('p', 'mundo-cover-lema', t('mundo.lema')), ...SECTIONS.map((make) => make()));
  // Un progreso importado (o deshecho) trae sellos, y al volver atrás desde el juego la página puede ser la de
  // antes: en los dos casos se repinta su sección.
  const repaint = () => panel.querySelector('.mundo-section-sellos').replaceWith(sellos());
  window.addEventListener('hortelano:mundo:sellos', repaint);
  window.addEventListener('pageshow', (event) => { if (event.persisted) repaint(); });
  return panel;
}

// La entrada de «Mundo de Campeones» en el menú: dos pestañas, «Dailies» y la suya. No es un daily: no entra en
// el selector ni en nada suyo. Con «enabled: false» (catalog/extras.json) o sin el pack, este módulo no toca el
// menú. Lo que se ve en su pestaña está en mundo-tab.js.
import { lang, t } from '../shared/i18n.js';
import { loadExtra, loadPack, previewOn } from '../shared/mundo-extra.js';
import { HREF, buildMundoTab } from './mundo-tab.js';

// En táctil las pestañas van en su fila, bajo el logo; con ratón, en la franja de arriba, con el idioma.
const COMPACT = '(pointer: coarse)';

let tabActive = false;

/** Con la pestaña de Mundo delante, las teclas de los dailies no actúan. */
export const mundoTabActive = () => tabActive;

/** Las que sí valen ahí, aparte de Esc: Intro sin nada enfocado entra al juego. */
export function mundoKey(event) {
  if (event.key !== 'Enter' || event.repeat) return;
  if (document.activeElement?.closest('button, a[href]') || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  location.assign(HREF);
}

export async function initMundoEntry() {
  const preview = previewOn();
  // «← Menú» desde el juego vuelve a su pestaña. Se quita de la dirección: al recargar, Dailies.
  const back = new URLSearchParams(location.search).get('tab') === 'mundo';
  const entry = await loadExtra();
  if (!entry || (!entry.enabled && !preview)) return;
  if (!await loadPack(entry, lang())) return;
  await Promise.all(['../shared/mundo-album.css', './mundo.css'].map((path) => addStyle(new URL(path, import.meta.url))));
  addTabs(entry, back);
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

/**
 * En la franja de arriba las pestañas se centran sobre la columna del daily, la misma en la que sale el panel,
 * y se estrechan (sin mover su eje) si no caben junto al idioma. En las demás disposiciones manda la hoja de estilos.
 */
function alignTabs(list, anchor, stage) {
  list.style.left = '';
  list.style.width = '';
  if (list.parentElement !== anchor || getComputedStyle(list).position !== 'absolute') return;
  const column = stage.getBoundingClientRect();
  if (!column.width) return;
  const axis = column.left + column.width / 2;
  const box = anchor.getBoundingClientRect();
  let half = 220;
  for (const node of anchor.querySelectorAll('.lang-note, .lang-buttons')) {
    const other = node.getBoundingClientRect();
    if (other.width && other.left > axis) half = Math.min(half, other.left - 10 - axis);
  }
  list.style.width = `${Math.round(2 * half)}px`;
  list.style.left = `${axis - box.left}px`;
}

function addTabs(entry, back) {
  const anchor = document.querySelector('.lang-anchor');
  const layout = document.querySelector('.menu-layout');
  const stage = layout?.querySelector('.select-stage');
  if (!anchor || !stage) return;
  // La leyenda de teclas: las de elegir daily y la de los packs no valen en la otra pestaña.
  for (const row of document.querySelectorAll('#menu-help .help-row, #help-modal .help-row')) {
    if (['←', 'U'].includes(row.querySelector('kbd')?.textContent.trim())) row.classList.add('dailies-only');
  }
  const panel = buildMundoTab(entry);
  const list = document.createElement('div');
  list.className = 'mundo-tabs';
  list.setAttribute('role', 'tablist');
  list.setAttribute('aria-label', t('mundo.pestanas'));
  const tabs = [t('mundo.pestanaDailies'), entry.name].map((label, index) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'mundo-tab';
    tab.textContent = label;
    tab.id = `mundo-tab-${index}`;
    tab.setAttribute('role', 'tab');
    tab.addEventListener('click', () => select(index));
    return tab;
  });
  tabs[1].setAttribute('aria-controls', panel.id);
  panel.setAttribute('aria-labelledby', tabs[1].id);
  const select = (index) => {
    tabActive = index === 1;
    layout.classList.toggle('is-mundo', tabActive);
    document.body.classList.toggle('mundo-open', tabActive);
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
  const compact = window.matchMedia(COMPACT);
  const align = () => alignTabs(list, anchor, stage);
  const place = () => {
    if (compact.matches) stage.before(list);
    else anchor.append(list);
    align();
  };
  compact.addEventListener('change', place);
  place();
  anchor.classList.add('has-mundo-tabs');
  layout.classList.add('has-mundo-tabs');
  layout.append(panel);
  select(back ? 1 : 0);
  // El eje cambia con el ancho de la ventana y de las columnas (y no existe hasta que se enseña el menú).
  const observer = new ResizeObserver(align);
  for (const node of [anchor, layout, stage]) observer.observe(node);
  window.addEventListener('resize', align);
  if (back) {
    const url = new URL(location.href);
    url.searchParams.delete('tab');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }
}

// Selector «ES | EN» del lanzador y del runner, con el aviso de los combates que siguen en español.
// Los estilos, en shared/lang-switch.css; dónde va en cada pantalla, en el style.css de cada página.

import { LANGS, lang, setLang, t } from './i18n.js';

// Cada idioma se nombra a sí mismo, sea cual sea el de la página.
const LANG_NAMES = { es: 'Español', en: 'English' }; // i18n-ok: igual en los dos idiomas

/**
 * Pinta el selector en `root` (vacío en el HTML). `beforeReload(idioma)` se llama justo antes de cambiar; si
 * devuelve false no se cambia: quien lo haya dicho se encarga (p. ej. para preguntar antes).
 * `note` es la clave del aviso que sale en inglés (en español el combate ya va en el idioma de la página).
 * Devuelve { showNote(clave), setDisabled(bool, clave) }: durante una partida o una instalación no se puede cambiar,
 * porque recarga la página; `clave` es el texto que dice por qué.
 */
export function mountLangSwitch(root, { beforeReload, note } = {}) {
  if (!root) return { showNote() {}, setDisabled() {} };
  const doc = root.ownerDocument;
  const element = (tag, className, text) => {
    const node = doc.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const group = element('div', 'lang-buttons');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', t('comun.langLabel'));
  const buttons = LANGS.map((code) => {
    const button = element('button', 'lang-button', code.toUpperCase());
    button.type = 'button';
    button.lang = code;
    button.setAttribute('aria-label', LANG_NAMES[code]);
    button.setAttribute('aria-pressed', String(code === lang()));
    button.addEventListener('click', () => {
      if (code === lang()) return;
      if (beforeReload?.(code) === false) return;
      setLang(code);
    });
    return button;
  });
  group.append(...buttons);
  root.classList.add('lang-switch');
  // El menú lanza el juego con Intro: aquí dentro, Intro y Espacio solo pulsan el botón.
  root.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
  const showNote = (key) => root.replaceChildren(...(key && lang() === 'en' ? [element('p', 'lang-note', t(key))] : []), group);
  showNote(note);
  return {
    showNote,
    setDisabled(disabled, reason = 'comun.langLocked') {
      for (const button of buttons) button.disabled = disabled;
      group.title = disabled ? t(reason) : '';
    },
  };
}

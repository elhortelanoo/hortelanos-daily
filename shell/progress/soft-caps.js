// Los nombres de objetos y ataques de las ROM en español vienen en mayúsculas. Aquí se pasan a «Danza Espada»,
// solo para enseñarlos: ni las tablas ni lo guardado cambian.

const SMALL = new Set(['DE', 'DEL', 'LA', 'EL', 'A', 'E', 'Y']); // i18n-ok: palabras de las tablas de la ROM
const KEEP = new Set(['PS', 'PP', 'X']);

/** Un nombre que ya lleva minúsculas se queda como está, y también las palabras con números (MT01). */
export function softCaps(name) {
  const text = String(name);
  if (text.replaceAll('é', 'É') !== text.toUpperCase()) return text; // i18n-ok: «POKé BALL», la é de las ROM no tiene mayúscula
  return text.split(' ').map((word, i) => {
    if (KEEP.has(word) || /\d/.test(word)) return word;
    if (i && SMALL.has(word)) return word.toLowerCase();
    return word.toLowerCase().replace(/(^|[-.(])(\p{L})/gu, (_, before, letter) => before + letter.toUpperCase());
  }).join(' ');
}

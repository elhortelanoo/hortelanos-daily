// Las ROM en las que se puede dejar un combate a medias. La tabla (runner/resume-roms.json) va por el SHA-256
// del archivo sin parchear, el mismo que declara archive/symbols*.json; `choose` es el valor de
// gBattleMainFunc mientras se elige la acción (con el bit de Thumb). Una ROM que no esté no guarda nada y
// todo se cierra como siempre; scripts/test-medias.mjs falla si un pack de games/ no está.

/** Con la acción elegida, gBattleMainFunc pasa un fotograma por SetActionsAndBattlersTurnOrder. */
export const CHOSEN_OFFSET = 0x186c;

/** Tabla ya leída → { sha: { choose, chosen } }. */
export function parseResumeRoms(data) {
  return Object.fromEntries(Object.entries(data?.roms ?? {}).map(([sha, row]) => {
    const choose = Number(row.choose);
    return [sha, Object.freeze({ choose, chosen: choose + CHOSEN_OFFSET })];
  }));
}

let loading = null;

/** La tabla, pedida una vez. Vacía si no llega: entonces no hay combate a medias. */
export function loadResumeRoms(fetcher = globalThis.fetch) {
  loading ??= fetcher(new URL('./resume-roms.json', import.meta.url))
    .then((res) => { if (!res.ok) throw new Error(String(res.status)); return res.json(); })
    .then(parseResumeRoms)
    .catch(() => { loading = null; return {}; });
  return loading;
}

export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

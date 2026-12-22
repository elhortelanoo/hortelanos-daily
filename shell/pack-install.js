// Instalación automática de content packs: cada juego va por su cuenta, así que un pack que falla
// o que este lanzador no puede usar no deja sin instalar a los demás. Sin DOM ni Tauri.

/**
 * @param {Array<object>} pending entradas de check_content_updates que hay que instalar
 * @param {(item: object) => Promise<unknown>} install instala una
 * @returns {Promise<{ installed: string[], failed: Array<{ gameId: string, error: unknown }> }>}
 */
export async function installEach(pending, install) {
  const installed = [];
  const failed = [];
  for (const item of pending) {
    try {
      await install(item);
      installed.push(item.gameId);
    } catch (error) {
      failed.push({ gameId: item.gameId, error });
    }
  }
  return { installed, failed };
}

/** Una línea por juego que no se ha podido instalar: «Daily Cintia: <motivo>». */
export function failureNotice(failed, nameOf, textOf) {
  return failed.map(({ gameId, error }) => `${nameOf(gameId) || gameId}: ${textOf(error)}`).join(' · ');
}

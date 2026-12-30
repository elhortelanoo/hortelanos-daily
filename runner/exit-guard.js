// Salir con un combate en marcha (solo táctil): pide confirmación antes de perder el intento.
// Aquí solo hay lógica de decisión; el diálogo y la navegación los pone runner/app.js.

/** ¿Hay un combate diario en marcha? (no en práctica ni en archivo, y sin resultado ya guardado) */
export function battleInProgress({ touch, state, practice, battleSeen, hasResult }) {
  return Boolean(touch) && state === 'playing' && !practice && Boolean(battleSeen) && !hasResult;
}

/**
 * Gesto/botón de atrás: al pulsar «Jugar» se apila una entrada de historial; si el usuario
 * "retrocede" con el combate en marcha, se vuelve a apilar y se abre el diálogo en lugar de salir.
 * `history` solo necesita pushState y back (se inyecta para poder probarlo).
 */
export function createExitGuard({ history, isInProgress, openDialog, url = '' }) {
  // Tras recargar (así acaba una práctica) la entrada apilada sigue ahí: no se apila otra.
  let armed = Boolean(history.state?.hortelanoExitGuard);
  return {
    /**
     * Apila la entrada de historial (idempotente). Con `force` se hace al pulsar «Jugar», que es un
     * gesto del usuario: Chrome puede saltarse las entradas creadas sin gesto reciente.
     */
    arm({ force = false } = {}) {
      if (armed || (!force && !isInProgress())) return false;
      history.pushState({ hortelanoExitGuard: true }, '', typeof url === 'function' ? url() : url);
      armed = true;
      return true;
    },
    /** Llamar en `popstate`. Devuelve 'stay' (se queda y avisa), 'leave' (deja seguir hacia atrás) o 'ignore'. */
    onPopState() {
      if (!armed) return 'ignore';
      armed = false;
      if (isInProgress()) {
        history.pushState({ hortelanoExitGuard: true }, '', typeof url === 'function' ? url() : url);
        armed = true;
        openDialog();
        return 'stay';
      }
      history.back();
      return 'leave';
    },
    /** Enlace «← Menú»: true si hay que impedir la navegación y abrir el diálogo. */
    interceptLink() {
      if (!isInProgress()) return false;
      openDialog();
      return true;
    },
  };
}

# Combate a medias (3.5.0)

Si la página se cierra con el combate empezado, al volver el mismo día se sigue donde estaba. No sirve para repetir un turno.

## Por qué no basta con guardar la partida
En las cuatro ROM el azar (`gRngValue`) avanza en cada fotograma, y pulsar A o B acelera el texto: con la misma acción elegida,
pulsar distinto al volver cambia los golpes. Comprobado con `scripts/verify-medias.mjs`: cargando el estado y sin reproducir las
pulsaciones, el azar se separa. Por eso se guarda **estado + diario de pulsaciones**, y al volver se reproduce el diario: sale lo
mismo, fotograma a fotograma, hasta lo último que vio el jugador. Solo entonces vuelve a mandar.

## Piezas
- `runner/live-memory.js`: lee la RAM del juego directamente del montón del emulador, sin save state. Base de EWRAM = posición de la
  marca `DAILYMAX-STATUS1`/`DAILYRED-STATUS1` − 0xAF4; IWRAM = base + 0x40000. Hay varias copias en el montón: la viva es la
  única en la que `gMain.vblankCounter2` (0x030067F4) avanza entre dos lecturas. `HEAPU8` se vuelve a pedir en cada lectura.
- `runner/resume-roms.js`: por SHA-256 de la ROM, el valor de `gBattleMainFunc` (0x0300251C) mientras se elige acción. ES:
  red/gold/steven 0x080859AD, cintia 0x08085B21. EN: red/gold/steven 0x08085A05, cintia 0x08085B79. ROM desconocida: no hay
  combate a medias y todo se cierra como antes. Una prueba falla si un pack de games/ no está en la tabla.
- `runner/fight-journal.js` (puro): entradas `[fotograma, teclas]` y «visto hasta». Las teclas salen de `gMain.heldKeysRaw`
  (0x030067F8, 10 bits: A B SEL START → ← ↑ ↓ R L), que es lo que el juego lee de verdad (teclado, mando o pantalla).
- `runner/fight-saver.js`: engancha `Module.postMainLoop` (se llama tras cada fotograma, también a x2), lleva el diario y pide guardados.
- `shared/saved-fight.js`: IndexedDB (estado) y localStorage (ficha y diario). Lo usan el juego y el menú.
- `runner/save-state-queue.js`: la fila de save states que hoy está dentro de `history-recorder.js`, compartida.

## Cuándo se guarda
1. **Al elegir la acción**: cuando `gBattleMainFunc` pasa a valer «elegir» + 0x186C (`SetActionsAndBattlersTurnOrder`, igual en las ocho ROM; dura un
   fotograma). No vale cualquier salida del valor de elegir: los avisos del menú también lo cambian un momento. Solo en combate y sin resultado.
2. **Cada 1.800 fotogramas** sin guardado, para que el diario sea corto y volver sea rápido.
3. **Al pasar a segundo plano** (`visibilitychange` oculto y `pagehide`): con la página oculta el emulador no corre y no puede
   escribir un save state; se escribe el diario de golpe (localStorage, síncrono, y copia en IndexedDB). Equivale: se vuelve al mismo fotograma.
El diario va a localStorage en cada cambio de teclas y cada 250 ms. Un guardado no se pide si la fila está ocupada o ya hay resultado:
la lectura del final del combate va siempre primero.

**Solo la última**: una clave por juego+día+modo; se sustituye en una transacción y solo por un fotograma mayor. Hasta que el
estado nuevo está escrito, valen el anterior con su diario entero. El estado lleva `id`, `prevId` y `frame`; si el diario es del `prevId`
(corte entre las dos escrituras), se usan sus entradas posteriores a `frame`.

Se guarda: estado comprimido (gzip), su SHA-256, juego, día, modo, idioma, SHA-256 de la ROM, semilla, `attemptId`, wins/battles
inyectados, fotograma, turno (gBattleResults+21, +1) e id/prevId.

## Volver
En `boot()`, **antes** de `settleAbandonedGame`, `settleAbandoned` y `ranking.boot()`. Vale si coinciden juego, día de hoy, modo, idioma y
SHA-256 de la ROM, el `attemptId` es el del intento guardado (`attempts.peek`) y este no tiene resultado, el pendiente de stats (daily) o
del historial (Modo Chill) es de hoy, y el SHA-256 del estado cuadra. Si no: se borra y se cierra como hasta ahora.
- Portada: «Tienes un combate a medias», «Sigue contra X donde lo dejaste, en el turno N.», «Seguir el combate» y «Rendirme» (dos pasos).
- Seguir: arranca la misma ROM con la portada de carga encima, espera a la RAM viva, `loadState`, y comprueba semilla, en combate y fotograma.
  Si algo no cuadra: cierra el emulador, borra y registra como abandonado. Luego reproduce el diario a x2 con el teclado, el mando y la
  pantalla cortados («Retomando el combate…») hasta «visto hasta» + 30 fotogramas, o hasta que se abra un menú de elegir acción después
  de la última pulsación del diario. En el fotograma c se ponen las teclas anotadas en c+1.
- Durante la repetición el diario guardado no cambia; si se cierra otra vez, se vuelve igual. Después sigue creciendo desde ahí.
- El sondeo (`watchGame`) empieza con el estado ya cargado, con `battleSeen = true`. `ranking.started` reutiliza la entrada: mismo `attempt_id`.
- El menú tampoco da por abandonado un intento con ficha válida de hoy.

## Se borra
Al haber resultado (primero se guarda el resultado, luego se borra), al rendirse, al salir con el diálogo («Salir» es rendirse) y al cambiar de día.

## Dos pestañas
Candado exclusivo `hortelano:partida:<juego|día|modo>` (`navigator.locks`) mientras se juega. Si está cogido, ni se sigue, ni se empieza, ni se
cierra: «Esta partida está abierta en otra pestaña». Sin `navigator.locks` no se ofrece.

## Servidor
No cambia. Un intento abierto más de 2 h cuenta para el rival porque su fila sigue sin resultado; al ganar, `/win` la cierra y el marcador
se corrige solo.

## Límites
- Quien toque el almacenamiento a mano puede borrar el diario, igual que hoy puede falsear una victoria.
- Si se apaga el aparato de golpe, el navegador puede perder los últimos segundos del diario; se vuelve al último guardado.

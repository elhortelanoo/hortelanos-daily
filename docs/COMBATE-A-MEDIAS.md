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
- `runner/resume-roms.json` (lo lee `runner/resume-roms.js`): por SHA-256 de la ROM, el valor de `gBattleMainFunc` (0x0300251C) mientras se elige acción. ES:
  red/gold/steven 0x080859AD, cintia 0x08085B21. EN: red/gold/steven 0x08085A05, cintia 0x08085B79. ROM desconocida: no hay
  combate a medias y todo se cierra como antes. Una prueba falla si un pack de games/ no está en la tabla.
  **Con cada ROM nueva hay que añadir su línea**, o ese juego se queda sin combate a medias.
- `runner/fight-journal.js` (puro): entradas `[fotograma, teclas]` y «visto hasta». Las teclas salen de `gMain.heldKeysRaw`
  (0x030067F8, 10 bits: A B SEL START → ← ↑ ↓ R L), que es lo que el juego lee de verdad (teclado, mando o pantalla).
- `runner/fight-saver.js`: engancha `Module.postMainLoop` (se llama tras cada fotograma, también a x2), lleva el diario y pide guardados.
- `shared/saved-fight.js`: IndexedDB (estado con sus datos y copia del diario) y localStorage (diario). El estado y el diario
  de ese momento van en la misma transacción.
- `runner/resume-fight.js`: al abrir, la portada, el candado y poner en marcha guardado y repetición.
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
SHA-256 de la ROM, el `attemptId` es el del intento guardado (`attempts.peek`), ese día no hay resultado (ni en el intento, ni en stats,
ni en el historial) y el SHA-256 del estado cuadra. Si el intento o el pendiente faltan (el navegador se apagó antes de
escribirlos en disco: Chrome puede tardar hasta un minuto con localStorage) **se reponen** con lo guardado, con el mismo `attempt_id`. Si no: se borra y se cierra como hasta ahora.
- Portada: «Tienes un combate a medias», «Sigue contra X donde lo dejaste, en el turno N.», «Seguir el combate» y «Rendirme» (dos pasos).
- Seguir: arranca la misma ROM con la portada de carga encima, espera a la RAM viva, `loadState`, y comprueba semilla, en combate y fotograma.
  Si algo no cuadra: cierra el emulador, borra y registra como abandonado. Luego reproduce el diario a x2 con el teclado, el mando y la
  pantalla cortados («Retomando el combate…») hasta «visto hasta» + 30 fotogramas, o hasta que se abra un menú de elegir acción después
  de la última pulsación del diario. En el fotograma c se ponen las teclas anotadas en c+1.
- Durante la repetición el diario guardado no cambia; si se cierra otra vez, se vuelve igual. Después sigue creciendo desde ahí.
- El sondeo (`watchGame`) empieza con el estado ya cargado, con `battleSeen = true`. `ranking.started` reutiliza la entrada: mismo `attempt_id`.
- El menú no cierra ningún combate (ya era así). Su tarjeta lo enseña como jugado hasta que se entra al daily.

## Se borra
Al haber resultado (primero se guarda el resultado, luego se borra), al rendirse, al salir con el diálogo («Salir» es rendirse) y al cambiar de día.

## Dos pestañas
Candado exclusivo `hortelano:partida:<juego|día|modo>` (`navigator.locks`) mientras se juega. Si está cogido, ni se sigue, ni se empieza, ni se
cierra: «Esta partida está abierta en otra pestaña». Sin `navigator.locks` no se ofrece.

## Servidor
No cambia. Un intento abierto más de 2 h cuenta para el rival porque su fila sigue sin resultado; al ganar, `/win` la cierra y el marcador
se corrige solo.

## Escritorio
El servidor local usa siempre el puerto 18787 (`src-tauri/src/server.rs`; si está ocupado no arranca, no coge otro), así que
IndexedDB y localStorage se conservan entre arranques. No cambia nada en Rust. La exportación de progreso no lleva la partida
(solo exporta sus claves de stats e historial); si se exporta con un combate a medias, sale como abandonado, igual que antes.

## Pruebas
- `npm run test:medias` (sin navegador).
- `node scripts/test-medias-browser.mjs dailyred:es … rendirse danada idioma pestanas manana salir chill chrome marcador capturas coste`
  (Chrome, puppeteer-core y, para `marcador`, `npm ci` en services/ranking-api).

## Coste medido
Chrome sin ventana en el PC de Javier, Daily Red en español, con `MEDIAS_CPU=1|4|6 MEDIAS_RATIO=2 … coste` (30/12/2026).
Huecos = el más largo entre dos fotogramas del juego (ms) en los guardados frente al más largo en tramos iguales sin guardar.

| CPU | velocidad | gancho p99 / máx | búsqueda en el montón | hueco al guardar (mediana / máx) | hueco sin guardar (mediana / máx) | guardado completo |
|---|---|---|---|---|---|---|
| 1x | x1 | 0,2 / 0,4 | 24 | 31,6 / 32,1 | 33,9 / 87 | 163 |
| 1x | x2 | 0,2 / 0,7 | 25 | 9,2 / 9,3 | 9,2 / 12,5 | 260 |
| 4x | x1 | 0,7 / 4,7 | 113 | 36,8 / 45 | 32,9 / 54 | 200 |
| 4x | x2 | 0,7 / 1,2 | 121 | 30,8 / 33 | 32,8 / 104 | 224 |
| 6x | x1 | 1 / 1,4 | 176 | 37 / 40 | 32,1 / 48 | 283 |
| 6x | x2 | 1 / 1,6 | 190 | 39,3 / 43 | 34,3 / 47 | 269 |

El estado son 516 KB, 31-33 KB comprimido. A 1x guardar no añade hueco; a 4x y 6x la mediana sube 4-5 ms como mucho.
«Guardado completo» es de principio a fin (casi todo fuera del fotograma). Pocas muestras de guardado (3-4 por fila).
Con la CPU a 6x el juego tardaba en arrancar más que la búsqueda de la RAM y no se guardaba nada: ahora no se deja de
buscar mientras la partida siga en marcha.

## Caminos que empiezan, borran o cierran
Regla común: nada se borra ni se cierra como abandonado sin haberlo podido mirar, ni con su candado cogido en otra
pestaña; y sin partida que seguir no se empieza un combate encima de uno sin cerrar.

| camino | qué pasa |
|---|---|
| Abrir, partida válida | Se ofrece «Seguir» o «Rendirme»; no se cierra (stats, historial ni intento). |
| Abrir, partida que no vale (dañada, otra ROM o idioma, sin diario, ya con resultado) | Se borra y se cierra como antes. |
| Abrir, no se ha podido mirar (tabla de ROM, IndexedDB lenta o con error) y hay rastro (pendiente, intento o diario) | Tres intentos; aviso «No se ha podido comprobar tu combate» con «Reintentar» (recarga) y «Rendirme». |
| Abrir, IndexedDB que no existe o no se abre nunca y sin diario | No hay partida: se cierra como antes. |
| Abrir, candado de hoy o de un día anterior cogido y algo sin resultado | «Abierta en otra pestaña»; no se toca nada. Al soltarlo se recarga. |
| Abrir otro día, candado libre | Se borra y se cierra como abandonada. |
| «Jugar» (y cualquier `startRun` sin partida) | Con el candado: si ese día y modo tiene intento, pendiente o guardado sin resultado, o queda abierto otro día en otra pestaña, se recarga (una vez por minuto; si no, portada). Nunca un combate nuevo. |
| «Seguir» y «Reintentar» tras fallar | Con el candado se relee y se comprueba que es lo ofrecido; si no, se recarga. «Reintentar» sigue la misma partida. |
| «Seguir», otra ROM descargada | Se cierra como abandonada. |
| «Seguir», el estado no carga en 600 fotogramas | Se cierra como abandonada. |
| «Seguir», fallo del launcher (gancho, descompresión, RAM no encontrada, tabla) | Pantalla de error con «Reintentar»; sin derrota, sigue guardada, mando suelto. |
| «Rendirme» | Con el candado se relee; si cambió, se recarga. Si no, derrota y se borra. |
| Fin del combate / «Salir» en táctil | Se apunta el resultado y después se borra. |
| Cambio de día con la portada abierta y algo a medias | Se recarga y decide el arranque. |
| Cambio de idioma en la portada | Bloqueado con algo a medias. Desde el menú se puede: al volver, la partida ya no vale y se cierra. |
| Página devuelta por «atrás» (bfcache) | Con oferta, combate en marcha o «Jugar» a la vista, se recarga. |
| Menú y Hall of Fame | No cierran ni borran nada. |

Tiempos: peor caso de la fila al acabar = guardado colgado (3 s) + dos lecturas del final (3 s cada una) = 9 s
< `CLOSE_WAIT_MS` (10 s) < `MARK_HOLD_MS` (15 s). El diario lleva `rev`, que sube en cada escritura: gana el más nuevo.

## Límites
- Si el navegador entero muere en los primeros segundos de un combate, antes del primer guardado, no queda nada: el día
  sale como sin jugar, igual que antes de la 3.5.0.
- Quien toque el almacenamiento a mano puede borrar el diario, igual que hoy puede falsear una victoria.
- Si se apaga el aparato de golpe, el navegador puede perder los últimos segundos del diario; se vuelve al último guardado.

# Noche 3.4.0 · marcador e intentos — estado

Rama `marcador-intentos` (worktree `C:\Users\Javier\orca\hortelanos-daily-340-marcador`), PR en borrador contra `version-3.4.0`.
Diseño y contrato: `docs/MARCADOR.md`. Nada de esto está desplegado; producción no se toca.

## Hecho
- [x] Ramas `version-3.4.0` (desde `web`, 360fa74) y `marcador-intentos`; diseño.

- [x] Paso 1: servidor (66 pruebas; `smoke:local` bien)
- [x] Paso 2: final del combate, comprobado con combates reales en las cuatro ROMs (tabla abajo)
- [x] Paso 3: web y app
- [x] Paso 4: punta a punta con el Worker real en local y dos navegadores (20 de 20), `test:web`, Chrome y revisión en Opus
- [x] Paso 5: unido con `idioma-en` en `version-3.4.0`

- [x] Segundo encargo (30/12/2026): panel como la maqueta, «Tú contra Horte» con VS, zona táctil de la tira a 44 px en Linux
  sin ratón, victorias enteras en las cuatro ROMs y app de escritorio de prueba. Capturas en `Descargas\capturas-marcador-2`.

## Siguiente
- Javier: probarlo con `npm run probar:marcador` y decidir cuándo publicar ([PUBLICAR-3.4.0.md](PUBLICAR-3.4.0.md)).

## Rivales tumbados: combates reales (`scripts/verify-battle-end.mjs`)
En «win» el robot deja a los rivales a 1 PS y debilitados, y repone los PS propios; en «lose», los propios a 1. Compara el
contador con los PS en memoria y con lo guardado en el historial.

| ROM | Rivales | Derrota: guardado = memoria | Victoria entera: guardado |
|---|---|---|---|
| Red | 6 | sí (0, 1 y 2 tumbados) | 6 de 6 (4 turnos, 4 en pie) |
| Gold | 6 | sí (2) | 6 de 6 (14 turnos, 3 en pie) |
| Steven (doble) | 6 (3 y 3) | sí (1 y 5) | 6 de 6 (16 turnos, 6 en pie) |
| Cintia | 6 | sí (3 y 5) | 6 de 6 (40 turnos, 6 en pie) |

- Al acabar, el juego ya ha borrado los equipos rivales: queda el contador, que es lo que se usa.
- En Steven la segunda lista de rivales es una copia vieja: cuentan los PS más bajos de cada Pokémon.
- Durante la animación de un debilitado el contador va unas muestras por detrás de los PS; luego coinciden.
- Si el robot pide un `saveState` a la vez que el historial, uno se queda colgado hasta un minuto y el historial da la lectura
  por perdida (`fight: null`). El robot ya los pide de uno en uno.
- El propio lanzador también podía hacerlo (equipo, rival y final a la vez). Ahora `runner/history-recorder.js` los pone en
  fila, con tope de 3 s, y el final del combate va el primero.

## App de escritorio de prueba
Compilada desde `version-3.4.0` (de763d3) en `C:\Users\Javier\orca\hortelanos-daily-340-app`, con identificador
`com.hortelanos.daily.prueba340`, ranking local y sin salida a internet. Los scripts están en su carpeta `prueba` y no se suben.
- Pasa: la pregunta del @, un combate entero ganado, el marcador, «Tú contra Horte» y volver a abrir la app.
- En una de cinco pasadas, con el PC cargado, el historial o las estadísticas no eran idénticos byte a byte tras reabrir. El
  resultado, el @ y el versus seguían bien. No se ha repetido y no se sabe la causa; la prueba ya imprime la diferencia.

## Decisiones
- Panel: dos columnas desde 900 px. «Hoy» y «Uno a uno» a la izquierda; lo tuyo, el histórico y el Chill a la derecha.
- Con varios dailies terminados se ve un «Tú contra Horte» cada vez, con botones para elegir cuál.
- Una frase por daily: el más asequible; si no, racha de 5 o más; si no, la victoria más rápida; si no, la racha que haya.
- «Han jugado hoy» cuenta personas con una columna nueva (`newcomers`) en la fila que ya se escribía: no gasta filas.
- «El día más duro» dice el rival y la proporción, sin la fecha: el servidor tampoco la devuelve.
- Turnos en el versus: si los dos perdieron es mejor aguantar más; si los dos ganaron, menos. Si no, no se resalta ninguno.
- Una victoria que llega con menos de 30 s de intento no se rechaza: el servidor pide esperar y el cliente reintenta.
- Una victoria sin @ sí cuenta como «Jugadores» en el marcador (si no, a las 2 h contaría para el rival).
- El aviso «Pon tu @ antes de pelear» sale en la pantalla del daily, al pulsar «Jugar», y sustituye a la ventana que salía desde el menú.
- El histórico va en su propia fila de contadores: leerlo sumando todos los días gastaría demasiadas filas.
- «Horte ya ha jugado» solo se dice cuando su combate ha terminado, no mientras pelea.

- Una victoria sin `attempt_id` usa el intento de ese dispositivo: perder el identificador guardado no cuesta la victoria.
- El menú enseña siempre «Unirme al ranking» a quien no tiene @, porque ya no salta la ventana al lanzar un daily.
- En móvil horizontal no hay tira: ahí la frase del menú ya estaba oculta y no hay hueco.

- Quien ya dijo que no al ranking en el menú no ve la pregunta del @ al pulsar «Jugar» (y ya no hay ventana tras ganar): no se le insiste.
- Red y Gold: la condición `sameDayOnly` de publicar desaparece. Su única parte viva (no preguntar a quien dijo que no) la cumple la pregunta nueva; la de «solo si es de hoy» perdía una victoria acabada pasada la medianoche, que el servidor acepta.
- El resultado se guarda en cuanto se ve (`attempts.mark`) y se completa después; si la página se cierra, al volver sale (desde el menú, sin turnos ni equipo).
- En móvil horizontal, las notas del ranking no salen sobre el juego: aparecen al volver a la portada.

- Sin red en todo el combate, la victoria no cuenta y se avisa (regla de Javier). Si lo que falla es el servidor (5xx), sí entra.
- El primer resultado gana también en `/win`: un intento ya cerrado como perdido o abandonado no se convierte en victoria.
- Traspaso del @ a mitad de pelea: la victoria se guarda en el sitio nuevo, con el mismo `attempt_id`.

## Revisión (subagente en Opus que no escribió el código)
Encontró 2 fallos graves y 7 menores; arreglados con test: fuga de Horte en `/stats/pokemon`, victoria perdida con el servidor caído,
traspaso a mitad de pelea, @ cambiado sin respuesta, dos `/win` a la vez, `check` de un @ ajeno, lecturas repetidas de `/marcador`,
caducidad en hora local, página restaurada tras «Salir» y una prueba debilitada.

## Filas de D1 por combate (medidas en local, leídas / escritas)
- Sin @, perdido: 14 / 8. Con @, perdido: 14 / 9 (13 / 13 la primera vez del @). Con @, ganado: 33 / 25 (un launcher antiguo ya gastaba 23 / 16).
- Borrado posterior: 4 / 1 por intento. `/marcador` con 300 abiertos: 650 / 0, y 0 / 0 desde la caché.

## Dudas y límites que conviene saber
- Horte tiene que jugar con la 3.4.0: con un launcher antiguo solo llegan victorias y no hay versus hasta medianoche.
- Con ~4.000 victorias con @ en un día se agota el cupo gratis de D1; el tope de 4.000 intentos solo frena a los anónimos, como se pidió.
- Mientras queden launchers antiguos, el marcador y el ranking no cuadran: sus victorias no suman en el marcador.
- La versión de `package.json` sigue en 3.3.1: se sube al preparar la publicación.
- Sin probar: móviles de verdad, Safari, la app de escritorio y Cloudflare real.

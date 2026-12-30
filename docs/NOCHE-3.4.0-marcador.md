# Noche 3.4.0 · marcador e intentos — estado

Rama `marcador-intentos` (worktree `C:\Users\Javier\orca\hortelanos-daily-340-marcador`), PR en borrador contra `version-3.4.0`.
Diseño y contrato: `docs/MARCADOR.md`. Nada de esto está desplegado; producción no se toca.

## Hecho
- [x] Ramas `version-3.4.0` (desde `web`, 360fa74) y `marcador-intentos`; diseño.

## Siguiente
- [x] Paso 1: servidor (57 pruebas; `smoke:local` bien)
- [ ] Paso 2: leer el final del combate (código subido; falta comprobar las cuatro ROMs con combates reales)
- [ ] Paso 3: web y app (hecho: envío de intentos, menú, panel, versus; en curso: pantalla del daily)
- [ ] Paso 4: comprobar
- [ ] Paso 5: juntarlo

## Decisiones
- `marcador-maqueta.png` no está en Descargas: se sigue el estilo del menú.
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
- Borrado posterior: 4 / 1 por intento. `/marcador` con 300 abiertos: 629 / 0, y 0 / 0 desde la caché.

## Dudas

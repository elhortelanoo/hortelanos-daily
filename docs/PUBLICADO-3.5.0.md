# 3.5.0: registro de la publicación (30/12/2026)

OK de Javier a las 18:41 para el servidor y la web. El launcher no se publica todavía. Horas de España.

## 1. Copia y punto de vuelta — 18:42 a 18:46
- Partida: `version-3.5.0` en 3ed9bf0; `web` en 8daeaf0. Pruebas del servidor: 76 de 76. Solo faltaba la migración 0012.
- Worker activo, al que se vuelve si hace falta: `5e0ea0c1-d3c7-4cff-892f-1cd63c0baa67`.
- Copia: `traspaso-20261230T174321Z.sql`, en la carpeta privada de copias de Javier; restaurada en memoria, íntegra. El bookmark está al lado.
- Filas antes: `daily_wins` 54, `device_identities` 234, `device_avatars` 21, `attempts` 143, `battle_counters` 16, `day_teams` 8.
- Victorias en los rankings: Gold 5, Red 9, Steven 39, Cintia 1. Suman 54, como `daily_wins`.

## 2. Migración 0012 — 18:45
- Aplicada; no queda ninguna pendiente. Todas las tablas con las mismas filas o más: `attempts` pasa de 143 a 144 porque alguien estaba jugando.
- Los rankings de los cuatro dailies, iguales, con el Worker anterior todavía puesto.

## 3. Equipos — 18:46
- Banco: `origin/main` de hortelanos-rooms, bd7efc0. 1.460 filas escritas; la segunda pasada, 0.
- `--comprobar`: cuadran 6 de 6 días pasados. Ninguno falla, así que no hizo falta mirar equivalencias de especies.
- Entre esos 6 no hay ninguno de Gold (nadie ha ganado desde que se guardan equipos): comprobado aparte con la ROM publicada, del 25 al 29/12, 5 de 5. Red, igual, 5 de 5.

## 4. Worker — 18:48
- Versión nueva: `c7ec01a7-9a53-45f7-af66-ac2946074729`.
- Las 17 respuestas de los rankings, idénticas a las de antes. Por turnos salen también, al final, quienes no tienen turnos guardados.
- Pokédex: 200 en los cuatro dailies, hasta el 29/12, con 0 combates (cuenta desde el 30/12). Ningún equipo del 30 ni del 31 visible.
- La web de la 3.4.0 funciona con el servidor nuevo: menú, ranking, marcador y portada del juego, en español e inglés, sin errores.
- Durante unos segundos tras el despliegue parte de las respuestas aún venían del Worker anterior; después, 12 de 12 del nuevo.

## 5. Web — 18:57
- CI en verde sobre 361c1ef. Desde 3ed9bf0 solo cambian dos documentos. PR #65 fusionada en `web`: 8e848f4, publicada a las 18:58, etiqueta `web-v52`.
- Comprobado en la web real, sin pelear y con los envíos cortados, en 1366 (español e inglés) y 390: menú, «Primeros» y «Más rápidos» de hoy y del histórico, panel del juego, marcador y Pokédex «Todos» de los cuatro dailies («Mañana saldrán los primeros datos»). Sin errores.
- Quien ya la tenía abierta: en ordenador, una recarga. En móvil con copia guardada, el juego a la primera; el **menú falló hasta las 19:01**, porque GitHub deja guardar cada archivo 10 minutos y se mezclaban nuevos y viejos. Se arregló solo. Puede pasar en cualquier publicación.
- Combate en marcha durante el cambio, simulado en local en móvil y ordenador: sigue, sin recargas. Si se empezó con la web de antes y se cierra a medias, cuenta como abandonado, como hasta ahora.

## Recuentos finales — 19:05
- `daily_wins` 55, `device_identities` 237, `attempts` 166, `official_teams` 1.460; las demás, igual que antes. La victoria nueva es real, de Red.
- Ningún jugador tiene menos victorias que antes; el resto de cambios del ranking global son puestos que se mueven por esa victoria.

## 6. Launcher — sin publicar
- Rama `lanzador-3.5.0`, PR #66 en borrador: versión 3.5.0 y notas en español e inglés. 44 grupos de pruebas en verde. Sin etiqueta ni release: espera a que Javier pruebe el combate a medias en su móvil.

## 7. Launcher — publicación (OK de Javier a las 19:06)
- 19:08 · PR #66 fusionada en `web` con la CI en verde (7b42476). Etiqueta `v3.5.0` en ese commit; compilando el borrador.
- 19:32 · Borrador completo: 22 archivos, los mismos que en la 3.4.0; sumas correctas, 8 firmas válidas y enlaces de `latest.json` y `portable.json` correctos.
- 19:36 · Primer ensayo de la actualización: no empezó. Era la prueba: la app pregunta a GitHub por la última versión y el borrador no se ve. Con esa respuesta simulada también:
- 19:39 · Portable 3.4.0 → 3.5.0 con el ZIP del borrador y datos aparte: bien. Historial, estadísticas y @ idénticos.
- 19:38 · Los cuatro dailies arrancan en español e inglés con el ZIP del borrador, sin red.
- 19:51 · Combate a medias en la app del borrador, sin red: Red y Steven en español, Gold y Cintia en inglés. Matada 4 veces por combate; al volver, mismo intento y todos los fotogramas comparados idénticos. Los cuatro combates, terminados y bien guardados.
- 19:51 · Publicada como última versión (release 504337625, una sola). `latest.json` y `portable.json` públicos iguales a los comprobados; las 8 descargas responden.
- 19:52 · Repetido con el exe 3.4.0 oficial, sin tocar, contra GitHub: se actualiza sola a la 3.5.0, con historial, estadísticas y @ idénticos.
- Sin probar: Mac, Linux, los instaladores y su actualización, y móviles reales.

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

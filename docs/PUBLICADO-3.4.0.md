# Publicación de la 3.4.0 (30/12/2026)

Hora de Madrid. OK de Javier a las 12:29. Se apunta cada paso al terminarlo, sin secretos.

## Antes de empezar
- 12:30 · PR #59 en 43b096b, CI en verde. `web` en 360fa74 (3.3.1).
- La 3.3.1 de escritorio **ya estaba publicada** como última desde las 11:15; se pensaba que seguía en borrador. No se toca: la
  3.4.0 la incluye.
- Horte no tiene ninguna victoria de hoy en los cuatro dailies.
- En marcha: 10 pasadas de cerrar y reabrir la app de escritorio con el PC cargado (paso 4).

## 1. Servidor
- 12:32 · Copia completa hecha y comprobada (fuera del repo, con su punto de restauración). Versión activa del Worker para volver
  atrás: `9e5314bd-429e-452f-b149-2f5dc71bb46e`. Pruebas del servidor en verde. Solo faltaba la 0011, ensayada antes sobre la copia.
- 12:33 · Migración 0011 aplicada. `daily_wins`: 53 antes y 53 después. `device_identities`: 214 y 214.
- 12:33 · Worker desplegado: `5e0ea0c1-d3c7-4cff-892f-1cd63c0baa67`, sin `REQUIRE_ATTEMPT_FROM`.
- 12:35 · Los cuatro rankings (hoy, cinco fechas en total y de siempre) responden **idéntico** a antes de empezar. `/marcador` y
  `/horte` responden, a cero. Los recuentos siguen en 53 y 214.

## 2. Web
- 12:35 · La web publicada hasta ahora funciona con el servidor nuevo: ranking de hoy e histórico, sin errores.
- 12:35 · PR #59 fusionada en `web` (1dfb047) con la CI en verde. Publicada como `web-v46`.
- 12:36 · Comprobada la web real en ordenador (es) y móvil simulado (en), cortando cualquier envío: tira y panel del marcador (a
  cero), selector de idioma e histórico. Los rankings siguen respondiendo idéntico. Sin errores.

## 3. Packs en inglés
- 12:36 · hortelanos-rooms #13: «semilla común» relanzada y en verde; fusionada en `main` (500ba8e). 12:37 · lanzados los cuatro
  `release-room` (borradores).
- 13:02 · Los cuatro borradores creados y verificados: `SHA256SUMS` correcto y las ocho ROM iguales a la tabla.
- 13:22 · Borradores de Red, Gold y Cintia jugados enteros en local, en español y en inglés (ganar, perder y Chill), sin red.
- 13:23 · Publicados `dailyred-v0.3.1` y `dailygold-v0.2.1`. `publish-pack` en seco: los dos bien.
- 13:30 · PR #60 (Red 0.3.1) fusionada con la CI en verde. 13:33 · comprobado en la web real: versión y ROM inglesa correctas.
- 13:34 · PR #61 (Gold 0.2.1) fusionada con la CI en verde. Publicado `dailycintia-v0.1.8`. Steven sigue en pruebas.
- 13:42 · PR #62 (Cintia 0.1.8) fusionada con la CI en verde y comprobada en la web real; Gold también.
- 13:46 · Steven jugado entero en local (español, inglés, perder y Chill) y publicado `dailysteven-v0.1.15`.
- 13:55 · PR #63 (Steven 0.1.15) fusionada con la CI en verde. Los cuatro packs en inglés están en `web`.
- 13:59 · Steven comprobado en la web real; en inglés ya no sale el aviso de «solo en español». hortelanos-rooms #14 vacía las novedades.

## 4. App de escritorio (cerrar y reabrir)
- 12:32–12:55 · 10 pasadas con el PC cargado: 9 limpias. En la otra el robot se quedó atascado dentro del combate, antes de
  reabrir nada; se está mirando aparte.
- 12:58 · Causa de la diferencia de aquella vez: con el PC cargado, la prueba mata la app a la fuerza y el navegador interno puede
  no guardar lo último. La app lo recupera de su copia en disco, que tiene las claves en otro orden: **mismos datos, bytes
  distintos**. No se pierde nada. Prueba nueva en `test-history-recorder.mjs` (copia atrasada o ausente). La comprobación mira
  ahora los datos, y se repiten las 10 pasadas.
- 13:22 · Segunda tanda de 10: 9 limpias, y en la otra el robot perdió el combate. En dos pasadas se dio el caso real (cierre a la
  fuerza con la copia del navegador atrasada) y la app recuperó todo. Tercera tanda en marcha, con el robot corregido.
- 13:41 · Tercera tanda: 9 de 10 limpias. En la otra, la prueba no encontró la página al reabrir.
- 13:57 · Aclarado: no era la app. La ventana acaba siempre en la dirección correcta; era la herramienta de pruebas, que se
  enganchaba mientras la ventana cambiaba de página. Repitiendo ese paso: 8 fallos de 10 antes de corregir la prueba y 0 de 10
  después, con la misma app. (Aquí se apuntó antes, por error, que era un fallo de la app.) Cuarta tanda completa en marcha.
- 14:15 · Cuarta tanda completa: 10 de 10 limpias, con el PC cargado. Una incluyó un cierre a la fuerza y se recuperó todo.

## 5. Lanzador 3.4.0
- 13:59 · PR #64 (versión y notas) abierta contra `web`; pruebas web en verde. No se etiqueta hasta tener 10 de 10 en el punto 4.
- Ensayo de la actualización de la portable con la 3.3.0 oficial y datos aparte (hacia la 3.3.1): bien, con historial y estadísticas idénticos.
- 14:16 · PR #64 fusionada con la CI en verde (8daeaf0); 40 pruebas de Rust en verde. Etiqueta `v3.4.0` en ese commit; compilando el borrador.
- 14:43 · Borrador completo: 22 archivos, sumas correctas, 8 firmas válidas y enlaces de `latest.json` y `portable.json` correctos.
- 14:45 · Portable 3.3.0 → 3.4.0 con el ZIP del borrador y datos aparte: bien. Publicada como última versión.
- 14:47 · Repetido con el exe 3.3.0 oficial, sin tocar, contra GitHub: se actualiza sola, mismos datos, y abre los dailies en los dos idiomas.
- 14:48 · Comprobación final, solo lectura: 53 victorias, como al empezar; 31 respuestas del ranking idénticas a las de antes.
- La 3.3.1 ya estaba publicada desde las 11:15, antes de empezar; no se ha tocado y la 3.4.0 la sustituye como última.

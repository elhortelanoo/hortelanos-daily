# Entrega 3.3.0: la web de hoy, en el lanzador de escritorio

**Sin publicar: no hay etiqueta ni release hasta que Javier diga «saca la versión».**

Todo lo que trae ya está publicado en la web (`web-v35` a `web-v41`). Esta entrega solo sube la versión y escribe las notas.

## Subida de versión: 3.2.1 → 3.3.0

En los mismos sitios que `docs/ENTREGA-3.2.1.md`: `package.json`, `package-lock.json` (2 veces), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` (paquete `hortelanos-daily`), `src-tauri/tauri.conf.json`, `catalog/catalog.json` (`launcher.version`) y `catalog/catalog-v2.preview.json` (regenerado con `node scripts/gen-catalog-v2.mjs`). Notas del modal: `docs/launcher-releases/3.3.0.md`.

No cambian los packs (Gold 0.2.0, Red 0.3.0, Steven 0.1.14, Cintia 0.1.7), su `minLauncherVersion`, los protocolos ni el servidor del ranking.

## Qué cambia para quien viene de la 3.2.1

- Menú con «Tu progreso» (#47) y pantalla de juego «Campamento» (#49), con el aviso del orden del equipo y el Modo Chill.
- Botón x2, equipos posibles del rival, tarjeta, logros, estadísticas, y español e inglés (#42).
- Pasar el @ con un código (#51) y la explicación de cómo se guardan el @ y el progreso (#50).
- La caja de teclas ya no tapa la sesión ni el lápiz en ventanas de hasta 1309 px (#53).

El historial y las rachas se guardan con las mismas claves y en los mismos archivos que en la 3.2.1.

## Orden para publicar

1. Fusionar la PR de versión con la CI en verde.
2. Etiquetar `v3.3.0` en ese commit de `web`: el workflow compila y deja la release en borrador.
3. Revisar los archivos del borrador y publicarlo **por id**, no con `gh release edit`.
4. Comprobar la actualización 3.2.1 → 3.3.0 en un PC con la 3.2.1.

## Pruebas

`npm run test:web`, `npm run test:rust` y la app de escritorio compilada con otro identificador (`dev.unais.hortelanos-daily.prueba330`), con el ranking cortado: una pasada con perfil limpio y otra con una copia de datos reales de la 3.2.1.

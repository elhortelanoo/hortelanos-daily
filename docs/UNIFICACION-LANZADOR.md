# Unificación del lanzador: web móvil + 3.1.3

Objetivo: que la rama `web` de elhortelanoo sea el **único** lanzador, con todo lo que tenía y todo lo que trae la 3.1.3 de unaisdev. Esta rama (`unificar-lanzador`) es la fusión de las dos.

## Qué trae cada lado

**Lado elhortelanoo (`web`)**
- Versión web móvil / PWA: funciona sin instalar, con mando táctil y avisos de "sin conexión" y de "añadir a la pantalla de inicio".
- Las ROMs de los 4 juegos dentro del repo, para que la web pueda jugarlas.
- Packs: Gold 0.1.18, Red 0.2.3, Steven 0.1.12, Cintia 0.1.4.
- Acción de publicar packs, migración de la variante del rival en el ranking, y los documentos de traspaso (Cloudflare y lanzador) con la comprobación `updater:check`.

**Lado unaisdev (`main`, 3.1.3)**
- Modo llorón en el lanzador (un byte de modo en el protocolo).
- Ranking con turnos y equipo.
- Comprobador de ROM (`npm run check:roms`).
- Mínimo de equipo por juego (Red 2700, Gold 2850): CONFIRMADO en `runner/team-preview.js`.
- Reconocimiento de Cintia 0.1.5 y versión 3.1.3.

## Cómo se resolvieron los conflictos

- `runner/app.js`: ambos lados añadían elementos de pantalla en la misma zona. Se conservaron los tres (nota de descarga y aviso sin conexión de la web, selector de modo de 3.1.3).
- `shell/hall-of-fame-ui.js`: se conservaron las importaciones de ambos (las de sellos/logros de la web y `daysOf` de 3.1.3).
- Fusiones automáticas revisadas: `package.json` (los scripts `test`, `test:web` y `test:history` incluyen los tests de ambos lados, también `test:updater-owner`), `catalog.json`, versiones.
- Versión 3.1.3 coherente en `package.json`, `tauri.conf.json`, `Cargo.toml`, `Cargo.lock` y `catalog.json`.
- `sw.js` no necesita cambios: cachea según se piden los archivos, no tiene lista fija de los nuevos.
- Un test de 3.1.3 (nombre del rival reservado) fallaba por una frase en `docs/TRASPASO-CLOUDFLARE.md`; se reformuló sin nombrar la constante.

## Packs

Se dejan Gold 0.1.18, Red 0.2.3, Steven 0.1.12 y Cintia **0.1.4**: son las versiones cuya ROM está dentro del repo (la ROM de Cintia de la web tiene el SHA de la 0.1.4). El reconocimiento de Cintia 0.1.5 que trae 3.1.3 se mantiene, no rompe nada y permitirá subir cuando exista la ROM 0.1.5 en la web. No se ha inventado ningún SHA.

## Tests

CONFIRMADO (pasan): `npm run test:web` completo (incluye test:history, protocols, stats, ranking-seed, streaks, ranking-cache, updater-owner, publish-pack, check:web-files), `test:steven`, `verify` de los 4 packs y `updater:check` (OK: todo apunta al mismo repo).

NO SE PUDO EJECUTAR:
- `test:rust`: el entorno no tiene las librerías GTK del sistema para compilar Tauri. PENDIENTE DE VERIFICAR (en el PC de Javier o en la CI).
- `check:roms`: GitHub devolvió 401 sin credenciales, no comprobó nada. PENDIENTE DE VERIFICAR.

## A probar a mano antes de fusionar

Móvil (web):
1. Abrir la web, jugar un día de cada juego y comprobar el mando táctil.
2. Selector de modo (llorón) visible y funcional; el aviso sin conexión y el de añadir a pantalla de inicio siguen saliendo.
3. Hall of Fame y sellos se ven bien, ranking envía el resultado.

Escritorio:
1. Instalar/abrir el lanzador 3.1.3 compilado y jugar un día de cada juego (Red: equipo mínimo 2700).
2. Modo llorón en Steven y Cintia.
3. Comprobar que el aviso de actualización sigue apuntando a unaisdev/hortelanos-daily (así está ahora, el cambio de dueño es otro paso).

# Publicación de la web: plan y guía

Decisiones aprobadas (2026-12-18):

1. La rama estable es `web`. Es la que sirve GitHub Pages.
2. Todo entra por pull request a `web`. Nada de push directo, force push, rebase ni reset.
3. Las ROMs siguen en el repo por ahora.
4. Orden: primero rama `web` + Pages + guía; después la acción de botón.
5. `unaisdev/hortelanos-daily` está como remoto `upstream`, solo lectura (push desactivado).

`main` y `unaisdev/*` no se tocan.

## Estado actual

- Dirección pública: https://elhortelanoo.github.io/hortelanos-daily/
- Pages sirve la rama `web`, carpeta `/`, build "legacy" (sin Actions). Hay `.nojekyll`.
- `web` se creó desde `web-pruebas-ux` (que era lo que servía Pages), así que el
  contenido no cambió al cambiar de rama. Se comprobó: mismos hashes en `sw.js`,
  `index.html` y las tres ROMs `.gba.gz`.
- `web-pruebas` y `web-pruebas-ux` quedan como ramas antiguas; se pueden borrar cuando se quiera.
- Protección de `web`: requiere pull request (0 aprobaciones, porque eres la única persona),
  aplica también a administradores, sin force push, sin borrado.
- Remotos: `origin` = elhortelanoo/hortelanos-daily; `upstream` = unaisdev/hortelanos-daily
  (solo fetch; `git remote set-url --push upstream DISABLED`).

## Guía: cómo publicar un cambio

1. `git fetch origin && git checkout -b mi-cambio origin/web`
2. Haz los cambios y commit.
3. `git push -u origin mi-cambio`
4. `gh pr create --base web` (o desde la web de GitHub).
5. Cuando se fusione, Pages reconstruye solo (1-2 minutos). Los móviles con el service
   worker viejo recogen la versión nueva en la siguiente visita (el `sw.js` se cachea 10 min).
6. Comprobación rápida: la dirección responde 200, `sw.js` sale como `application/javascript`
   y las ROMs como `application/gzip` con el mismo tamaño.

Traer cosas de unaisdev: `git fetch upstream` y revisar; se integra con cherry-pick o
merge en una rama propia y PR a `web`, nunca directo.

Si hay que cambiar el nombre del service worker o la lista de archivos cacheados,
súbelo a la vez que el cambio que lo necesita, para que no queden cachés a medias.

## Probar cambios en un móvil real sin tocar a los jugadores

Opción más simple: un segundo repositorio de pruebas con su propio Pages
(por ejemplo `hortelanos-daily-pruebas`), que recibe la rama que quieras probar.

Aviso importante sobre el dominio: el almacenamiento del navegador (localStorage,
IndexedDB, Cache Storage) se separa por origen = esquema + host + puerto, NO por ruta.
Si el repo de pruebas queda en `elhortelanoo.github.io/hortelanos-daily-pruebas/`, tiene el
mismo origen que la web real y compartiría el progreso guardado si usan las mismas claves
(y podrían pisarse). El service worker sí se separa por ruta (su ámbito es la carpeta),
pero las cachés se comparten por nombre dentro del origen.

Cómo evitarlo (de más simple a menos):

- Poner el repo de pruebas en otra cuenta u organización de GitHub gratuita
  (`otra-cuenta.github.io` es otro origen). Es lo más simple y no cuesta nada.
- Usar un dominio propio para las pruebas (cuesta el dominio).
- Prefijar las claves de almacenamiento y los nombres de caché según el entorno:
  toca código y es fácil olvidarse.

Pegas de la opción del segundo repo: hay que mantenerlo sincronizado (empujar la rama a
probar), las ROMs (~30 MB) se duplican, la cuenta/organización extra se gestiona aparte,
y lo que se prueba no pasa por la protección ni los tests del repo real. Los jugadores
nunca ven nada de este repo porque no tienen su dirección.

Esta opción está montada: ver «Entorno de pruebas» más abajo.

## Plan aprobado, sección B: acción de botón para publicar un pack nuevo

Texto del plan tal como se aprobó:

- Acción con botón «Run workflow», parámetro: juego. Pasos: leer la última
  release no borrador de su repo, descargar el zip y el SHA256SUMS, comprobar
  el hash, descomprimir en games/<id>/.
- Comprobaciones automáticas: la ROM (su SHA-256) debe estar en
  BATTLE_RESULTS_BY_ROM y RIVAL_VARIANTS_BY_ROM (runner/legacy/battle-results.js,
  runner/legacy/rival-variants.js, congeladas; un pack v2 trae lo suyo) y tener nombres; compat.minLauncherVersion menor o
  igual que la versión de la web; pasar npm test y verify-protocol.sh.
- Si falta una ROM en las tablas, la acción se detiene y dice qué falta.
- Resultado: abre un pull request hacia web con el resumen. Nunca publica
  directamente.
- Orden seguro: rechaza el pack si exige un lanzador más nuevo que la web.
- Debe exigir que contentVersion suba respecto al publicado; si no, los
  jugadores conservarían la ROM vieja.
- Los packs salen de catalog/catalog.json: Red y Gold de elhortelanoo/dailyred y
  elhortelanoo/dailygold (etiqueta content-v*), Steven y Cintia de
  elhortelanoo/hortelanos-rooms (etiqueta <id>-v*). Archivo
  <id>-content.zip.
- Prueba en el pull request de que el service worker vuelve a bajar la ROM al
  cambiar el manifiesto (la de m8.mjs, pasada a scripts/).
- Etiqueta web-v1, web-v2… en cada publicación, para la marcha atrás.

### Cómo está hecha

- `.github/workflows/publish-pack.yml`: el botón. Parámetro `game` (lista de los cuatro juegos).
  Trabaja siempre sobre `web`, deja el resultado en la rama `pack/<juego>-<versión>` y abre un PR hacia `web`.
- `scripts/publish-pack.mjs`: baja, verifica y comprueba. Se puede probar sin tocar nada:
  `node scripts/publish-pack.mjs dailysteven --dry-run` (necesita `gh` con sesión iniciada).
  Pruebas del script: `npm run test:publish-pack`.
- Comprobaciones: etiqueta y `contentVersion` coinciden; `contentVersion` sube respecto al manifiesto
  publicado y al catálogo; `compat.minLauncherVersion` ≤ versión de la web (`catalog.launcher.version`);
  mismo `protocolId` y adapters que ya tiene la web; el SHA-256 de la ROM descomprimida coincide con
  `archive/symbols.json`; el zip no trae enlaces simbólicos; la ROM está en las tablas por ROM.
  Luego `npm run test:web` (como `npm test` pero sin `cargo test`, que no hace falta para la web),
  `scripts/verify-protocol.sh` del pack y `npm run test:sw-browser`.
- **Diferencia con el texto del plan:** `RIVAL_VARIANTS_BY_ROM` y la tabla de nombres por ROM solo existen
  para Steven y Cintia (familia `dailymax`). Red y Gold no tienen variantes de rival y sus nombres vienen de
  la tabla común de Rojo Fuego, así que a ellos solo se les exige `BATTLE_RESULTS_BY_ROM`. Para la familia
  de Steven y Cintia se exigen las tres. Un pack puede traer `gBattleResults` o `rivalVariants` en su
  `archive/symbols.json` en vez de pasar por las tablas (es el camino preferido de CONTENT_RELEASES.md).
- Prueba del service worker: `scripts/test-sw-browser.mjs` (la de m8, en Chrome sin pantalla). Necesita
  `npm i --no-save puppeteer-core` y `CHROME_PATH`. Comprueba, entre otras cosas, que cambiar la
  `contentVersion` del manifiesto vuelve a bajar la ROM de ese daily una sola vez.
- `.github/workflows/tag-web.yml`: cada commit que entra en `web` recibe la etiqueta `web-vN` siguiente.
  Marcha atrás: ver más abajo.

### Para que aparezca el botón

GitHub solo muestra («Run workflow») y deja lanzar por API un workflow que esté en la **rama por defecto** del repo.
Aquí la rama por defecto es `main`, que no se toca, así que `publish-pack.yml` (que vive en `web`) no se puede
lanzar todavía (`gh workflow run` da 404 «not found on the default branch»). Solución limpia: poner `web` como
rama por defecto del repo (Settings → General → Default branch); no modifica `main`. Pendiente de decidir.

### Prueba en seco (`dry_run`)

El botón tiene un parámetro `dry_run`, marcado por defecto. Con él solo descarga la release, comprueba el hash y
las tablas, y deja el informe en la página de la ejecución. No cambia `games/`, no toca el catálogo y no abre PR.
Para publicar de verdad hay que desmarcarlo. Es lo mismo que `node scripts/publish-pack.mjs <juego> --dry-run`.

### Orden de publicación aprobado

1. Gold, 2. Red (pasa directamente de 0.2.1 a 0.2.3), 3. Steven, 4. Cintia. Antes de cada uno, las tablas del
lanzador tienen que reconocer su ROM nueva (ver `docs/inv.json`).

### Inventario de ROMs (18/12/2026)

`docs/inv.json`: por juego, versión y SHA-256 de la ROM que lleva la web, última release no borrador y SHA-256 de
su ROM, y los de las versiones que las tablas conocen. Los SHA-256 son de la ROM descomprimida, calculados bajando
los zips de las releases.

### Cómo se usa

1. Actions → publish-pack → Run workflow → elegir juego.
2. Si se detiene, el resumen de la ejecución dice qué falta (normalmente la ROM en una tabla).
   Se arregla con un PR a `web` y se vuelve a lanzar.
3. Si todo pasa, aparece un PR `Pack <juego> <versión>` con el resumen. Un PR abierto por Actions no
   arranca los checks solo (límite de GitHub): ciérralo y reábrelo para que corra `verify`.
4. Revisar y fusionar. Pages publica en 1-2 minutos.

### Marcha atrás

`git fetch --tags`, `git checkout -b revertir origin/web`, `git revert <commit>` (o `git revert -m 1 <merge>`
del PR) y PR a `web`. Las etiquetas `web-vN` sirven para saber a qué publicación volver:
`git diff web-v3 web-v4 --stat`. No se hace reset ni force push.

## Entorno de pruebas

- Repo: https://github.com/LA-HORTEHUERTA/hortelanos-daily-pruebas (público, Pages sobre la rama `web`).
- Dirección: https://la-hortehuerta.github.io/hortelanos-daily-pruebas/
- Es otro origen (`la-hortehuerta.github.io` ≠ `elhortelanoo.github.io`), así que el progreso guardado
  (localStorage, IndexedDB, cachés, service worker) queda separado del de la web real.
- Sincronización: `.github/workflows/sync-pruebas.yml`. Con cada push a `web-pruebas-ux` envía esa rama,
  con su historial, a la rama `web` del repo de pruebas (push normal). Si el repo de pruebas lo rechaza
  (por ejemplo si se reescribe historial), el workflow falla y GitHub avisa; nunca hay force push.
- Permisos: una deploy key SSH con escritura solo en el repo de pruebas. La clave privada está solo como
  secreto `SYNC_DEPLOY_KEY` de este repo. Para rotarla: crear otra pareja de claves, sustituir la deploy key
  en el repo de pruebas (Settings → Deploy keys) y el secreto, y borrar la copia local.
- No registres un @ de Instagram en la web de pruebas: `shared/ranking-config.json` apunta al ranking real y
  mandaría datos de pruebas al ranking de los jugadores.
- No hay nada que haga la web de pruebas distinta de la real salvo su dirección: el icono y el nombre al
  añadirla a la pantalla de inicio son los mismos.

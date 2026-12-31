# Publicar Mundo de Campeones en la web

**Fusionar en `web` publica al momento.** Nada de esto está hecho.

## Antes de decidir

1. Publicar significa **subir la ROM a un repositorio público**, como las de los dailies. Lo que se sube se queda en
   el historial aunque luego se quite.
2. `licenses.txt` del pack tiene el mapa del menú con **autor pendiente de identificar**. Resuélvelo o decídelo.
3. Pruébalo en el PC con `npm run probar:mundo` y elige diseño de menú: A o B. Las direcciones que da son de
   `localhost`, para este PC. En el móvil no sirve: entrando por la IP del PC con `http` el navegador no dejaría
   guardar.

## Pasos

Desde una copia de trabajo de la rama `mundo-de-campeones-web`:

1. Ponerla al día:
   ```
   git fetch origin
   git merge origin/web
   ```
2. Poner el pack definitivo. Comprueba su SHA-256 contra el de su publicación (el de prueba, 0.1.0, es
   `21dc64b74334defd11ed896b3df287266ee3e49e7d583d3e4ca28961e0df94a7`). El de prueba está en
   `%USERPROFILE%\orca\workspaces\hortelanos-rooms\mundo-de-campeones\dist\mundodecampeones\mundodecampeones-content.zip`;
   copia el zip a la carpeta de trabajo y:
   ```
   Get-FileHash mundodecampeones-content.zip -Algorithm SHA256
   Expand-Archive mundodecampeones-content.zip games/mundodecampeones -Force
   git add -f games/mundodecampeones
   ```
   El `-f` hace falta porque la carpeta está en `.git/info/exclude`. `git diff --cached --stat` debe enseñar el
   manifiesto, `licenses.txt` y las dos ROM.
3. En `catalog/extras.json`, `"enabled": true`.
4. Quitar el diseño que no se elija (ver abajo).
5. `npm run test:web` en verde. Con el pack puesto, también `npm i --no-save puppeteer-core` y
   `npm run test:mundo-browser`.
6. Commit, push, sacar la PR de borrador y esperar la CI.
7. Fusionar la PR. Con eso queda publicado.
8. Abrir la web publicada en el móvil, sin `?mundo=1`, y empezar una partida. Abrir también un daily.

## Quitar el diseño que no se elija

Si se elige **A** (fuera las pestañas):
- `shell/mundo-entry.js`: quitar `addTabs`, `buildCover`, `design`, `MENU_KEY`, `tabActive` y `mundoTabActive`;
  `initMundoEntry` llama solo a `addCard`.
- `shell/app.js`: quitar `mundoTabActive` del `import` y la línea
  `if (mundoTabActive() && …) return;` (con su comentario).
- `shell/mundo.css`: quitar de «B: pestañas» hasta el final, menos `.mundo-card-*`.
- `shared/i18n/es/mundo.js` y `en/mundo.js`: quitar `pestanas`, `pestanaDailies`, `combate`, `combateDesc`, `liga`,
  `ligaDesc`, `arcade`, `arcadeDesc` y `entrar` (`npm run test:i18n` avisa de las que sobren).
- `scripts/test-mundo-browser.mjs`: quitar `'b'` del bucle de diseños y la parte B de la prueba de teclado.

Si se elige **B** (fuera la tarjeta):
- `shell/mundo-entry.js`: quitar `addCard`, `design` y `MENU_KEY`; `initMundoEntry` llama solo a `addTabs`.
- `shell/mundo.css`: quitar las reglas `.mundo-card`, `.mundo-card:*`, `.mundo-card-head`, `.mundo-card-name` y
  `.mundo-card .mundo-album` (se quedan `.mundo-card-count`, `.mundo-card-lema` y `.mundo-cover-head`).
- `scripts/test-mundo-browser.mjs`: quitar `'a'` del bucle y la parte A de la prueba de teclado.

## Volver atrás

- **Rápido** (deja de verse): en `web`, `"enabled": false` en `catalog/extras.json`, por una PR. La página `mundo/`
  manda entonces al menú.
- **Del todo**: en la PR fusionada, botón «Revert», y fusionar la PR que crea.

En los dos casos los sellos y la partida guardada siguen en el navegador de cada jugador y no molestan. La ROM
sigue en el historial del repositorio.

## Cambiar el pack más adelante

1. Sustituir `games/mundodecampeones/`.
2. **Comprobar que `contentVersion` de `game.manifest.json` es distinto del publicado, y si no, subirlo** (por ejemplo
   de `0.1.0` a `0.1.1`). `sw.js` guarda la ROM en el móvil y solo la vuelve a bajar cuando cambia ese número: con el
   mismo número seguiría sirviendo la ROM antigua para siempre.
3. Fusionar.

El flujo `publish-pack` no conoce este juego. Las partidas guardadas con la ROM anterior se descartan solas y se
dice; los sellos se conservan.

## Escritorio

No se saca versión. La próxima que se publique ya llevará `mundo/` y, si el pack está en `games/`, la entrada del
menú: pruébala en la aplicación antes.

## Novedades (borrador)

**Español**

```
## Novedades

- Nuevo: Mundo de Campeones, junto a tus dailies. 16 campeones. Combate, Liga y Arcade.
- Juega cuanto quieras: no gasta tu intento del día ni cuenta para el ranking.
- El Arcade y la Liga se guardan solos: si sales, puedes seguir donde lo dejaste.
- Colecciona los sellos de los 16 campeones: dorado si ganas el Arcade sin continuar, plateado si continúas.
```

**English**

```
## What's new

- New: Mundo de Campeones, next to your dailies. 16 champions. Battle, League and Arcade.
- Play as much as you like: it does not use your daily attempt or count for the ranking.
- Arcade and League save on their own: if you leave, you can pick up where you were.
- Collect the seals of all 16 champions: gold if you win the Arcade without continuing, silver if you continue.
```

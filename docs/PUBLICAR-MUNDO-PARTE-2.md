# Publicar la segunda parte de Mundo de Campeones

**Nada de esto está hecho.** Fusionar en `web` publica al momento. Las partes A, B, C y D salen juntas. La E (récords) va
en su propia PR y puede salir después, o no salir: lo demás no la necesita.

Son tres sitios, en este orden: servidor (solo si va la E), juego y web.

## Antes de empezar

- Las PR están en verde: juego #18 y web #78 (y la de récords, si va).
- Probado en el PC con `npm run probar:mundo -- --sellos 15`, `-- --sellos 16` y `-- --sellos 20`.
- Es una sorpresa: ni en las novedades ni en las PR se dice quiénes son los nuevos.

## 1. Servidor (solo con la parte E)

Los pasos exactos están en la PR de récords. La regla: **primero la migración, después el Worker y al final la web**.
Sin la parte E, el servidor no se toca.

## 2. Juego (`hortelanos-rooms`)

1. Sacar la PR #18 de borrador y fusionarla en `main`. No publica nada ni cambia los dailies.
2. El pack es `dist\mundodecampeones\mundodecampeones-content.zip` del worktree `mundo-parte-2`, versión **0.2.0**:

   `7e8f8403b7f52ad9375874e807e85edd5962b6372ec2e4bee5a79a2bb9463e2f`

   Usa ese archivo, que es el probado. Si se vuelve a compilar saldrá otro SHA-256 y hay que repetir las pruebas.

## 3. Web (`hortelanos-daily`)

Desde el worktree `mundo-parte-2-web`, en PowerShell:

1. Ponerla al día y, si trae algo, esperar la CI otra vez:
   ```
   git fetch origin
   git merge origin/web
   ```
2. Poner el pack. El SHA-256 tiene que ser el de arriba:
   ```
   $zip = '..\..\hortelanos-rooms\mundo-parte-2\dist\mundodecampeones\mundodecampeones-content.zip'
   Get-FileHash $zip -Algorithm SHA256
   Expand-Archive $zip games/mundodecampeones -Force
   git add -f games/mundodecampeones
   git diff --cached --stat
   ```
   Debe enseñar el manifiesto, `licenses.txt`, las dos ROM y dos archivos nuevos en `symbols/`.
3. Comprobar que `contentVersion` de `games/mundodecampeones/game.manifest.json` es `0.2.0`. Con el número anterior, los
   móviles seguirían con la ROM antigua.
4. `npm run test:web` en verde y, con el pack puesto, `npm run test:mundo-browser`.
5. Commit, push, sacar la PR #78 de borrador y esperar la CI.
6. Fusionarla. Con eso queda publicado.
7. En el móvil, abrir la web, entrar en Mundo de Campeones y mirar que tus sellos siguen ahí. Abrir también un daily.

## Lo que notarán los jugadores

- Los sellos se conservan. La partida guardada de la 0.1.5 no: es de otra ROM, se descarta y se dice.
- En español cambian los nombres y textos de algunos objetos, los mismos que ya cambiaron en `main`.
- La aplicación de escritorio que ya tienen instalada sigue con la versión que lleva dentro hasta que se publique otra.

## Volver atrás

- **Deja de verse, rápido:** `"enabled": false` en `catalog/extras.json`, por una PR a `web`.
- **Volver a la 0.1.5:** botón «Revert» en la PR #78 fusionada, y fusionar la que crea. El pack viejo lleva su número
  viejo, así que los móviles lo vuelven a bajar. Las partidas guardadas con la 0.2.0 se descartan.
  **Ojo:** la web anterior solo conoce 16 campeones. Quien abra el juego con ella puede perder los sellos del 16 al 20 que
  ya tuviera. Por eso es mejor apagar la entrada y publicar un arreglo que revertir.
- **Juego:** `main` no hace falta tocarlo; la PR #18 no cambia nada de los dailies.
- **Servidor:** revertir antes la web. Después, el Worker anterior. La base de datos se queda como está.

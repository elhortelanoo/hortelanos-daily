# Publicar la 3.3.0 en la web

**Publicada el 29/12/2026:** commit `6aebe36`, etiqueta `web-v35`. Los pasos quedan como registro; para deshacerla, ver «Volver atrás».

Fusionar en `web` publica al momento para todo el mundo. Los comandos valen en PowerShell y en Git Bash, desde `C:\Users\Javier\orca\hortelanos-daily`.

Lo que se publica es la #42 en el commit `fbc5d53afc8fb0d2e65c67bfc4fdb0410986c4be`. Ya lleva dentro la #37 a la #41, la #44, la #45 y la #46.

## Antes

- Prueba en tu móvil https://la-hortehuerta.github.io/hortelanos-daily-pruebas/ (es ese mismo código). No registres ahí un @: usa el ranking de verdad.
- Las claves de los logros nuevos quedan fijas desde que se publiquen.

## Publicar

1. Cambiar la base y quitar el borrador:

   ```
   gh pr edit 42 --base web
   gh pr ready 42
   ```

2. Comprobar que se puede fusionar y que la CI está en verde. Tiene que decir `MERGEABLE`:

   ```
   gh pr view 42 --json baseRefName,mergeable,headRefOid
   gh pr checks 42
   ```

3. Fusionar con squash y el mensaje ya escrito. Si la #42 hubiera cambiado desde estas pruebas, el comando se niega:

   ```
   gh pr merge 42 --squash --match-head-commit fbc5d53afc8fb0d2e65c67bfc4fdb0410986c4be --subject "Lanzador 3.3.0: x2, equipos del rival, logros, estadísticas e inglés (#42)" --body-file ../hortelanos-daily-330-noche/docs/publicar-3.3.0/squash.txt
   ```

   Si lo haces desde la página de GitHub, elige «Squash and merge», **borra la lista de commits** que propone y pega `squash.txt`.

4. A los 1-2 minutos, comprobar https://elhortelanoo.github.io/hortelanos-daily/ : que sale el selector ES | EN y el botón x2, que tu historial sigue ahí y que arranca un daily (hasta que empiece el combate no gasta el intento).

5. Cerrar las PR que ya van dentro. GitHub no lo hace solo con un squash:

   ```
   gh pr close 37 --comment "Incluida en la #42."
   gh pr close 38 --comment "Incluida en la #42."
   gh pr close 39 --comment "Incluida en la #42."
   gh pr close 40 --comment "Incluida en la #42."
   gh pr close 41 --comment "Incluida en la #42."
   gh pr close 44 --comment "Incluida en la #42."
   gh pr close 45 --comment "Incluida en la #42."
   gh pr close 46 --comment "Incluida en la #42."
   ```

## Novedades

`novedades-es.md` y `novedades-en.md`, listas para copiar en redes o en las notas de versión.

## Volver atrás

La publicación actual es `web-v34` (`60f5880`). La 3.3.0 recibirá sola la etiqueta siguiente, `web-v35` si no se publica nada antes.

**Lo más rápido:** en la página de la #42 ya fusionada, botón «Revert». GitHub abre una PR que deshace todo; se fusiona y en 1-2 minutos vuelve la web de antes.

**Con comandos** (en Git Bash; cambia `COMMIT` por el del squash, que sale con el primero):

```
gh pr view 42 --json mergeCommit --jq .mergeCommit.oid
git fetch origin --tags
git worktree add ../hortelanos-daily-revertir -b revertir-3.3.0 origin/web
git -C ../hortelanos-daily-revertir revert --no-edit COMMIT
git -C ../hortelanos-daily-revertir diff web-v34 --stat
git -C ../hortelanos-daily-revertir push -u origin revertir-3.3.0
gh pr create --base web --head revertir-3.3.0 --title "Volver a la 3.2.1" --body "Deshace la #42."
gh pr merge revertir-3.3.0 --merge
```

El `diff` no debe enseñar nada si no se ha publicado otra cosa entre medias. `gh pr merge` da error hasta que la CI esté en verde: espera un par de minutos y repítelo. Nunca `reset` ni `force push`.

**El progreso no se pierde al volver:** la 3.3.0 no cambia el formato del historial. Los logros nuevos dejan de verse, y vuelven si se publica otra vez.

## Escritorio

Esto publica solo la web. La versión sigue en 3.2.1 y la app de escritorio no cambia: para sacarla hacen falta otra PR que suba la versión, con las notas en `docs/launcher-releases/3.3.0.md`, y la etiqueta `v3.3.0`.

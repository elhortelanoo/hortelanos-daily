# Traspaso del launcher a elhortelanoo: actualizaciones y clave de firma

**Objetivo:** que **elhortelanoo** publique versiones del launcher (y de los packs) desde su repo, firmadas con **su** clave, y que los launchers ya instalados se pasen solos a ese repo. Al terminar, nada depende de `unaisdev`.

Estado: **propuesta, no ejecutada**. Datos comprobados el 19-12-2026. El ranking (Cloudflare) va aparte, en `docs/TRASPASO-CLOUDFLARE.md` (PR #13).

---

## 1. Qué depende hoy de unaisdev

`npm run updater:check` lo enseña en cualquier momento.

| Pieza | Dónde | Hoy |
|---|---|---|
| Actualizador (Tauri) | `src-tauri/tauri.conf.json` → `plugins.updater.endpoints` | `unaisdev/hortelanos-daily/releases/latest/download/latest.json` |
| Actualizador del portable de Windows | `src-tauri/src/portable.rs` → `MANIFEST_URL` | `…unaisdev/hortelanos-daily…/portable.json` |
| Aviso «hay versión nueva» | `src-tauri/src/updates.rs` → `LAUNCHER_REPO` | `unaisdev/hortelanos-daily` (API de GitHub) |
| Enlace de respaldo | `shell/app.js` | `…unaisdev/hortelanos-daily/releases/latest` |
| Clave pública del actualizador | `tauri.conf.json` → `plugins.updater.pubkey` | id `EBAF20743077B127`. La usan el actualizador y el portable |
| Clave privada | secreto de Actions `TAURI_SIGNING_PRIVATE_KEY` | **solo** en `unaisdev/hortelanos-daily`. No hay secreto de contraseña |
| Releases publicadas | GitHub Releases | v3.0.0 … v3.1.2 en `unaisdev/hortelanos-daily` |
| Packs Gold, Red y Steven | `catalog/catalog.json` → `content.repo` | `unaisdev/dailygold`, `unaisdev/dailyred`, `unaisdev/dailysteven` |
| Pack Cintia | ídem | `elhortelanoo/dailycintia-content` (ya es suyo) |

No hace falta tocar los créditos y licencias que nombran a unaisdev (`shell/index.html`, `games/*/licenses.txt`, `README.md`, `Cargo.toml`): son autoría, no dependencias.

No hay certificados de Apple ni de Microsoft que traspasar: macOS va con firma ad-hoc y Windows sin firmar.

## 2. Por qué hace falta una «versión puente»

Un launcher instalado solo hace caso a dos cosas que lleva **dentro del ejecutable**:

1. **la dirección** donde busca versiones (la de `unaisdev`);
2. **la clave pública** con la que comprueba la firma (la de Unai).

Ninguna de las dos se puede cambiar a distancia. Por eso hace falta **una última versión publicada en `unaisdev` y firmada con la clave de Unai**, que lleve ya dentro la dirección de `elhortelanoo` y la clave nueva. Cada launcher se actualiza a ella como siempre y, desde ese momento, solo mira el repo de elhortelanoo y solo acepta su firma.

La clave privada de Unai **no se puede sacar** de los secretos de GitHub (GitHub nunca enseña su valor). Por eso el plan no la mueve: Unai firma la versión puente con el workflow de su repo, que ya la tiene, y elhortelanoo estrena una clave propia que solo tiene él.

## 3. Plan

**Unai** = dueño de `unaisdev`. **Hortelano** = elhortelanoo.

### Fase 1: Hortelano prepara su repo (no afecta a nadie)

1. **Clave nueva**, en su ordenador, desde la raíz del repo (`npm ci` antes):
   ```sh
   npx tauri signer generate -w ~/.tauri/hortelanos-daily.key
   ```
   Pide una contraseña. Salen `hortelanos-daily.key` (privada) y `hortelanos-daily.key.pub` (pública).
   **Copia de los dos ficheros y de la contraseña en un gestor de contraseñas.** Si se pierden, los launchers instalados ya no aceptarán ninguna actualización y habría que reinstalarlos a mano.
2. **Secretos** en `elhortelanoo/hortelanos-daily` → *Settings → Secrets and variables → Actions*:
   - `TAURI_SIGNING_PRIVATE_KEY`: el contenido de `hortelanos-daily.key`;
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: la contraseña.
3. **Activar Actions** en el repo si sale el aviso de fork (*Actions → «I understand my workflows, go ahead and enable them»*).
4. **Proteger las etiquetas `v*`** (*Settings → Rules → Rulesets*, objetivo «tags», patrón `v*`), para que solo él pueda crearlas: cada etiqueta `v*` lanza una publicación.
5. **Ensayo sin riesgo:** *Actions → release-launcher → Run workflow* sobre `web`. Crea un **borrador** `dev-<sha>`. Comprobar que trae `latest.json`, los `.sig` y `portable.json`, y **borrarlo** después: un borrador `dev-…` no se publica nunca.

### Fase 2: Hortelano prepara la versión puente (una PR a `web`)

```sh
npm run updater:set -- --repo elhortelanoo/hortelanos-daily --pubkey ~/.tauri/hortelanos-daily.key.pub
npm run updater:check -- --expect elhortelanoo/hortelanos-daily
```

`updater:set` cambia la dirección en los cinco sitios de la tabla y pone la clave pública nueva. `updater:check` falla si queda algo apuntando a otro repo.

En la misma PR:
- subir la versión (por ejemplo 3.2.0) en `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` y `catalog/catalog.json`, y escribir `docs/launcher-releases/3.2.0.md`;
- packs: ver la sección 4.

Fusionar cuando la CI esté en verde. **Todavía no se publica nada.**

### Fase 3: publicar la versión puente en los dos repos

1. **Hortelano** etiqueta en su repo el commit fusionado:
   ```sh
   git fetch origin && git tag v3.2.0 origin/web && git push origin v3.2.0
   ```
   El workflow la firma con **su** clave y deja un borrador. Revisarlo y **publicarlo** (no como pre-release). Desde ese momento las instalaciones nuevas salen de su repo.
2. **Unai** publica **la misma etiqueta y el mismo commit** en `unaisdev`, que es donde miran los launchers instalados:
   ```sh
   git fetch https://github.com/elhortelanoo/hortelanos-daily.git tag v3.2.0
   git push <remoto de unaisdev/hortelanos-daily> v3.2.0
   ```
   El workflow de `unaisdev` lo firma con **la clave antigua**. Revisar el borrador (que `latest.json` traiga las cuatro plataformas y `portable.json`) y **publicarlo como «latest»**.
   En las notas, una línea: «A partir de esta versión, las actualizaciones llegan desde github.com/elhortelanoo/hortelanos-daily».

El orden importa: si la puente de `unaisdev` saliera antes que la de elhortelanoo, los launchers ya actualizados no encontrarían nada en el repo nuevo. No rompe nada, pero se evita.

### Fase 4: comprobar con un launcher real

1. En un PC con la 3.1.x instalada, buscar actualizaciones (botón de actualizar o tecla **U**): tiene que instalar la 3.2.0.
2. Ya en la 3.2.0, buscar otra vez: no tiene que ofrecer nada, porque ya consulta `elhortelanoo` y allí la última es la misma.
3. La prueba definitiva llega con la **siguiente** versión (3.2.1), publicada **solo** en elhortelanoo: ese PC tiene que actualizarse solo. Repetirlo con el portable de Windows.

### Fase 5: cierre en unaisdev

- **No publicar nunca más** releases del launcher en `unaisdev/hortelanos-daily`: los launchers que aún no se hayan actualizado las tomarían.
- **No borrar** el repo ni la release puente: hay gente que actualiza tarde. Se puede **archivar** el repo (*Settings → Archive*): las releases se siguen descargando.
- Pasados unos meses, Unai puede borrar el secreto `TAURI_SIGNING_PRIVATE_KEY` de `unaisdev`. Mientras exista, se puede rehacer la versión puente si algo sale mal.

## 4. Packs de contenido (Gold, Red y Steven)

El launcher busca cada pack en `api.github.com/repos/<content.repo>/releases/latest` y comprueba el zip con el `SHA256SUMS` de esa misma release (no lleva firma). El workflow `publish-pack.yml` de la web lee el mismo `catalog.json`.

**Opción recomendada: transferir los repos.** Unai pasa `unaisdev/dailygold`, `unaisdev/dailyred` y `unaisdev/dailysteven` a elhortelanoo (*Settings → Transfer ownership*). Conservan historial y releases (los secretos de Actions conviene revisarlos después), y GitHub **redirige** las direcciones antiguas, así que los launchers instalados siguen encontrando los packs sin cambiar nada. En la PR de la fase 2 se cambia `content.repo` en `catalog/catalog.json` a la dirección nueva para no depender de la redirección.
La redirección se rompe si alguna vez se crea otro repo con el mismo nombre en `unaisdev`.

**Si Unai prefiere quedarse los repos:** Hortelano crea `elhortelanoo/<juego>-content`, como ya hace con Cintia, y los apunta en el catálogo de la fase 2. Hasta que todos los launchers estén en la 3.2.0, cada pack nuevo se tiene que publicar en los dos sitios.

## 5. Reglas para mantenerlo (Hortelano)

1. **La clave privada no va nunca al repo**, ni en un commit ni en un fichero ignorado de la carpeta del proyecto. Vive en `~/.tauri/`, en el gestor de contraseñas y en el secreto de Actions.
2. **Publicar = subir una etiqueta `v<versión>`** desde `web`, con la CI en verde. La etiqueta tiene que coincidir con `package.json` y deben existir las notas `docs/launcher-releases/<versión>.md` (si no, el workflow falla).
3. **Las cuatro versiones a la vez:** `package.json`, `tauri.conf.json`, `Cargo.toml` y `catalog.json`.
4. **Publicar siempre el borrador como «latest»**, nunca como pre-release: el actualizador solo mira `releases/latest`.
5. **Nunca publicar un borrador `dev-…`** (los que crea «Run workflow» a mano): su `portable.json` apunta a esa etiqueta.
6. **`npm run updater:check`** antes de cada publicación: tiene que decir `OK` y su propio repo. Va incluido en `npm test`.
7. **Cambiar de clave en el futuro** sigue el mismo esquema que este traspaso: una versión firmada con la clave vieja que ya lleve la nueva (`npm run updater:set -- --repo <el mismo> --pubkey <nueva.pub>`), y después todo con la nueva.

## 6. Otros cabos sueltos

**El repo es un fork.** `elhortelanoo/hortelanos-daily` aparece como «forked from unaisdev/hortelanos-daily» y sigue en la red de forks de Unai. Por eso GitHub propone por defecto abrir las PR contra `unaisdev`, y los forks públicos dependen de esa red.
Para que sea un repo independiente, Hortelano (dueño del fork) lo pide al soporte de GitHub: *support.github.com → «Detach fork»*. Se conservan el historial, las ramas, las releases, los secretos y Pages. Se puede hacer en cualquier momento y no afecta al traspaso.

**Accesos.** Hortelano ya es admin del repo y `unaisdev` es colaborador con escritura. Cuando ya no haga falta, Hortelano puede bajarlo a lectura o quitarlo (*Settings → Collaborators*). La web ya se publica desde su repo (Pages, rama `web`).

**Enlaces al proyecto (en la PR de la fase 2).** Apuntan a `unaisdev/hortelanos-daily` como «casa» del proyecto y conviene cambiarlos a la nueva:
- `README.md`: el enlace de ejemplo a las releases del launcher;
- `games/dailycintia/licenses.txt` y `games/dailysteven/licenses.txt`: «Hortelano's Daily (https://github.com/…)»;
- `docs/CONTENT_RELEASES.md` y `docs/PUBLICACION-WEB.md`: los repos de los packs, según lo que se decida en la sección 4.

**Créditos.** «Desarrollado por unaisdev» (`shell/index.html`), `authors` de `src-tauri/Cargo.toml` y el historial de commits son autoría, no dependencias: se quedan como estén salvo que Unai diga lo contrario. El historial no se reescribe.

**No cambiar el identificador de la app** (`identifier: dev.unais.hortelanos-daily` en `tauri.conf.json`). Aunque lleve «unais», es un nombre interno que nadie ve. De él sale la carpeta de datos del launcher (`app_data_dir`: packs, partidas y ajustes) y la identidad de la instalación. Si cambia, el launcher se instala como otra app y empieza de cero.

## 7. Resumen de tareas

| # | Quién | Qué |
|---|---|---|
| 1 | Hortelano | clave nueva con copia, secretos, Actions, protección de etiquetas y ensayo `dev-` |
| — | Unai | decidir sobre los packs: transferir los repos o duplicarlos |
| 2 | Hortelano (PR) | `updater:set`, versión 3.2.0, catálogo de packs |
| 3.1 | Hortelano | etiqueta `v3.2.0` en su repo y publicar |
| 3.2 | Unai | la misma etiqueta en `unaisdev`, publicar como «latest» |
| 4 | los dos | probar con un launcher 3.1.x y después con la 3.2.1 |
| 5 | Unai | no publicar más en `unaisdev`; archivar; más adelante, borrar el secreto |
| 6 | Hortelano | pedir a GitHub que separe el fork; revisar colaboradores |

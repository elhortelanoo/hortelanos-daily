# Content packs en GitHub Releases

Cada juego publica su propio zip. El launcher solo lo descarga y verifica.

## Convención

| Campo | Valor |
|-------|--------|
| Tag | `content-vX.Y.Z` (ej. `content-v0.1.0`) |
| Asset | `<id>-content.zip` (`dailygold-content.zip`) |
| Checksums | `SHA256SUMS` o `SHA256SUMS-<id>.txt` en el mismo Release |
| Dentro del zip | `game.manifest.json` en la **raíz**, ROM, assets |
| Body del Release | Notas en castellano para el modal **Novedades** del launcher — ver [RELEASE_NOTES.md](RELEASE_NOTES.md) |

## Empaquetar desde este repo (dev)

```sh
scripts/package-content.sh games/dailygold
# → dist/content/dailygold-content-v0.1.0.zip + SHA256SUMS-dailygold.txt
```

Sube el zip al Release del repo dueño (`elhortelanoo/dailygold` / `elhortelanoo/dailyred`; Steven y Cintia, `elhortelanoo/hortelanos-rooms`), no al launcher, salvo fallback centralizado.

## Comprobar el equipo con cada pack nuevo (Daily Red y Daily Gold)

El launcher calcula en JavaScript el equipo de una fecha (`runner/team-preview.js`) para el archivo de días pasados de los juegos basados en pokefirered. Ese cálculo puede dejar de coincidir con la ROM si un pack cambia el generador de equipos, y el error no se ve a simple vista. **Con cada content pack nuevo de estos juegos, antes de darlo por bueno:**

```sh
node scripts/verify-team-preview.mjs dailygold dailyred   # necesita Google Chrome; --days N para más fechas
```

Arranca la ROM del pack en un Chrome sin ventana, lee el equipo de la memoria y lo compara con el calculado. Si sale algún `DISTINTO`, no fiarse del cálculo para ese juego.

Último resultado (12/12/2026): Daily Gold 0.1.17 coincide en 10/10; **Daily Red 0.2.1 no coincide en 6/10**. El historial por día no usa este cálculo: lee el equipo del emulador ([PLAN-HISTORIAL.md](PLAN-HISTORIAL.md)).

## Orden si cambia el protocolo ROM

1. Adapter nuevo en `runner/protocols/` + Release del **launcher**.
2. Content pack con el nuevo `protocolId` y `compat.minLauncherVersion`.
3. Nunca al revés (el menú bloqueará packs cuyo adapter no exista).

Ver [PROTOCOL.md](PROTOCOL.md).

## Sprites frontales con cada pack nuevo

Los sprites del historial y la tarjeta (`runner/sprites/front/`) salen del decomp y el commit exactos con los que se compila cada pack. Si un pack nuevo cambia `PRET_COMMIT` (Red, Gold) o `RHH_COMMIT` (Steven, Cintia), o toca `graphics/pokemon/` o `P_GBA_STYLE_SPECIES_GFX`, hay que volver a extraerlos y compararlos con el juego: ver [front-sprites.md](front-sprites.md).

Lo mismo con la imagen del jefe de la tarjeta (`runner/sprites/trainers/`): con cada pack nuevo, volver a pasar `scripts/extract-trainer-pics.py` con `--rom` y comprobar que imagen y paleta coinciden con la ROM (ver `runner/sprites/trainers/SOURCE.json`). Y si un pack cambia la sala del Hall of Fame o deja de compilarse sobre Rojo Fuego, revisar `runner/backgrounds/hall-of-fame/SOURCE.json`.

## Nombres en español con cada pack nuevo

> **Pack v2:** no hace falta nada de lo que sigue. El pack trae `archive/names-es.json` y el lanzador lo lee primero ([PACK-V2.md](PACK-V2.md)). Lo de abajo es para los packs v1 y las tablas legadas, que están **congeladas**.

Los nombres de especies, objetos y movimientos del historial salen de tablas estáticas (`runner/legacy/names-es-data.js`). Con cada pack nuevo de Steven o Cintia hay que extraer la tabla de su ROM, porque va por SHA-256 de la ROM. Con uno de Red o Gold, hay que comprobar con `scripts/verify-names-es.py` que la ROM sigue llevando las mismas tablas de Rojo Fuego ES-ES. Pasos en [names-es.md](names-es.md#repetir-con-un-pack-nuevo).

## Turnos y PS finales con cada pack nuevo

> **Pack v2:** `archive/symbols.json` lleva siempre `gBattleResults` y el manifiesto `battle.turnCountOffset`. No se toca ninguna tabla ([PACK-V2.md](PACK-V2.md)). Lo de abajo es para los packs v1.

Al ganar, el historial guarda los turnos del combate y los PS de cada Pokémon (`runner/battle-end.js`). Los PS salen de `gPlayerParty`, que ya está en `archive/symbols.json`. Los turnos salen de `gBattleResults`, que **no** está en los símbolos de los packs actuales: el launcher lo busca en la tabla `BATTLE_RESULTS_BY_ROM` (`runner/legacy/battle-results.js`, congelada), por SHA-256 de la ROM. Con un pack nuevo (de cualquiera de los cuatro) la tabla no lo conoce y esos días se guardan **sin turnos** (los PS sí). Para recuperarlos hay dos caminos:

- **Mejor:** que el pack añada `gBattleResults` a su `archive/symbols.json` (sale del `.map` de la compilación). El launcher lo usa antes que la tabla, y así un daily nuevo funciona solo con su pack.
- **Si no:** localizarlo en la ROM nueva viendo subir el contador turno a turno en un combate de práctica (procedimiento en `docs/PLAN-HISTORIAL.md`, sección 12) y añadir la entrada a la tabla.

## Variante del rival con cada pack nuevo (Daily Cintia y Daily Steven)

> **Pack v2:** las variantes van en `rival.variants` del manifiesto y los huecos de `gParties` en `battle.opponentParties`; no se añade nada a las tablas ([PACK-V2.md](PACK-V2.md)). Lo de abajo es para los packs v1 y la tabla `runner/legacy/rival-variants.js`, congelada.

El historial guarda qué equipo de CINTIA o qué compañero de STEVEN tocó cada día (`rival: { v }`), y la tarjeta y el Hall of Fame lo usarán como sello. Se reconoce por el **equipo entero** del rival leído de la RAM, comparado con una tabla por ROM en `runner/legacy/rival-variants.js` (`RIVAL_VARIANTS_BY_ROM`, clave: SHA-256 de `archive/symbols.json`).

- **Con cada pack nuevo de Cintia o Steven** (cambie o no `dailymax_rivals.party`), hay que añadir su entrada a la tabla con las especies de cada variante, o el pack puede traerlas en su `symbols.json` como `rivalVariants: [{ "id": "dp", "species": [442, …] }]`. Sin entrada, esos días se guardan sin variante (sin sello), y no se puede recuperar después. Para que la variante se **dibuje**, su entrada de `RIVAL_VARIANTS_BY_ROM` lleva además `stamp` (`{ species }` con el sprite frontal, o `{ trainers: [...] }` con imágenes de `runner/sprites/trainers/`); las variantes declaradas solo en `symbols.json` se guardan pero no se dibujan.
- **Comprobarlo jugando** cada variante (práctica con `?seed=` de una fecha que la elija): el equipo leído debe coincidir con la tabla.
- **Un daily nuevo con variantes** declara su tabla igual; uno sin variantes no necesita nada.

## Comprobar que el launcher conoce la ROM de un pack

Antes de publicar un pack nuevo, ejecuta `npm run check:roms -- --zip dist/content/<pack>.zip` (también sirve sin `--zip` para ver el último publicado de cada juego). Dice, por juego, si el launcher conoce la ROM (turnos y variante del rival) y, si no, qué tabla hay que tocar. Además, el workflow `rom-coverage` lo ejecuta cada día contra las releases publicadas y, si falla, abre una issue con la etiqueta `rom-no-cubierta` (y la cierra cuando vuelve a ir bien).

## Packs v2 (`manifestVersion: 2`): publicar con `publish-pack`

El flujo es el mismo (botón «Run workflow» de `publish-pack`, siempre pull request hacia `web`), con tres diferencias:

- La release se busca por `content.tagPrefix` en `content.repo`: la versión más alta que no sea borrador y cuya etiqueta sea el prefijo seguido de x.y.z (con el catálogo v2, `dailysteven` y `dailycintia` usan `<id>-v0.3.0` en `elhortelanoo/hortelanos-rooms`; `dailyred` y `dailygold` siguen con `content-v`).
- Un pack v2 no pasa por las tablas por SHA (están congeladas en `runner/legacy/`): `checkPack` comprueba el manifiesto contra `docs/pack-v2.schema.json`, los símbolos, los archivos que nombra, el conjunto de sprites y que el pack no exija un lanzador anterior a la 3.2.0 ni más nuevo que la web.
- Al subir la versión, `publish-pack` regenera también `catalog/catalog-v2.preview.json`, en el mismo cambio.
- Al aplicar, las tablas de nombres de las versiones anteriores quedan en `games/<id>/names/<hash>.json` (ver `docs/PACK-V2.md`).

`dailycintia` y `dailysteven` están **activados** en el catálogo v2: sus packs salen de `elhortelanoo/hortelanos-rooms`. `dailyred` y `dailygold` siguen en sus repos (docs/PACK-V2.md).

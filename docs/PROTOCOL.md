# Protocolo ROM ↔ runner (Hortelano's Daily)

No es una API de red. Es el contrato binario entre la ROM parcheada (C en pret/pokefirered) y el JavaScript del runner.

## Identificadores

Hay dos protocolos. Hablan el mismo formato de bloques y solo cambian las firmas (los 16 bytes de magic). Cada uno tiene su adaptador en `runner/protocols/<protocolId>.js`, y un pack declara el suyo en `protocolId` (y en `compat.runnerAdapters`).

| `protocolId` | Config (magic) | Estado (magic) | Lo hablan |
|---|---|---|---|
| `dailyred-conf-v2+status-v1` | `DAILYRED-CONF-V2` | `DAILYRED-STATUS1` | Daily Gold y Daily Red actuales (base pokefirered) |
| `dailymax-conf-v1+status-v1` | `DAILYMAX-CONF-V1` | `DAILYMAX-STATUS1` | Daily Steven y Daily Cintia (base pokeemerald-expansion) |

Los nombres `dailyred` y `dailymax` son identificadores: no dicen qué juego usa cada protocolo, y no se renombran porque romperían packs y lanzadores publicados. Está previsto que Red y Gold pasen a `dailymax-conf-v1+status-v1` cuando se porten al motor común; el pack v2 no crea ningún protocolo nuevo.

El esquema del manifiesto, que cruza `protocolId` con sus firmas, está en [PACK-V2.md](PACK-V2.md).

## Bloques

Los dos protocolos usan los mismos offsets. Cambia solo el magic.

### Config en ROM — `DAILYRED-CONF-V2` / `DAILYMAX-CONF-V1`

Tras 16 bytes de magic, little-endian. Los offsets se cuentan **desde el final del magic**:

| Offset | Tipo | Campo |
|--------|------|--------|
| 0 | u32 | seed |
| 4 | u16 | wins |
| 6 | u16 | battles |
| 8 | u8 | daily (1 = un combate) |
| **9** | u8 | **modo** (`padding[0]`): 0 = daily, 1 = llorón. Cualquier otro valor se lee como daily |

El runner busca el magic y escribe estos campos **antes** de arrancar mGBA (`injectConfig`). El modo lo pide el lanzador; una ROM antigua que no lo lee lo ignora y juega en daily. Constante: `CONFIG_MODE_OFFSET` en `runner/game-mode.js`.

### Estado en RAM — `DAILYRED-STATUS1` / `DAILYMAX-STATUS1`

Tras 16 bytes de magic + u32 seed (debe coincidir con la seed de boot). Los offsets se cuentan **desde el principio del magic**:

| Offset desde magic | Tipo | Campo |
|--------------------|------|--------|
| 16 | u32 | seed |
| 20 | u8 | phase (0 explorar, 1 combate, 2 resultado, 3 fin) |
| 21 | u8 | result (0 none, 1 won, 2 lost) |
| **22** | u8 | **modo** con el que la ROM ha jugado: 0 = daily, 1 = llorón |

El byte 22 lo escribe la ROM. Un pack anterior al modo llorón lo deja a 0, que significa daily, y es válido si se pidió daily. Si el lanzador pidió llorón y la ROM devuelve otro modo, la partida no sirve (`modeMatches` en `runner/game-mode.js`). Constante: `STATUS_MODE_OFFSET`.

Los offsets 9 (config, desde el final del magic) y 22 (estado, desde el principio) miden desde sitios distintos. No son el mismo offset en dos bloques.

### Fuera del protocolo: `gBattleResults`

El turno en que acabó el combate no viaja por estos bloques: el lanzador lo lee de `gBattleResults` en la RAM del emulador, con la dirección de `archive/symbols.json`. Dentro de esa estructura, el contador está en el offset **19** (`0x13`) en las ROM de pokefirered y en el **21** (`0x15`) en las de pokeemerald-expansion, porque el nombre del jugador ocupa 11 y 13 bytes. En un pack v2 lo declara `battle.turnCountOffset`.

## Cómo bumpear el protocolo

1. Añadir adapter en `runner/protocols/<nuevo-id>.js` y registrarlo en `runner/protocols/index.js`.
2. Publicar **nuevo launcher** que incluya ese adapter.
3. Solo entonces publicar content packs con el nuevo `protocolId` y `minLauncherVersion`.
4. CI de content debe fallar si el adapter no existe en el último Release del launcher.

Nunca publiques un pack con magic nuevo sin launcher compatible.

El byte de modo (offsets 9 y 22) ya existe en los dos protocolos. Un campo nuevo en un bloque, aunque sea relleno, se trata como un cambio de protocolo.

## Verificación local

```sh
scripts/verify-protocol.sh games/dailygold
```

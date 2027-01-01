# Mundo de Campeones, parte 2: avance

Rama `mundo-parte-2` (juego) y `mundo-parte-2-web` (web). Nada publicado ni fusionado.

| Parte | Estado |
|---|---|
| A. Puente y medallas | web hecha y probada con el pack 0.2.0 de prueba (`docs/MUNDO-DE-CAMPEONES-WEB.md`) |
| B, C, D, E | sin empezar |

## Contrato de la parte A entre juego y web

### Configuración en la ROM, `MUNDOCAMP-CONF01` (32 bytes, little-endian, alineado a 4, una sola vez)

| Byte | Tipo | Qué es | ROM sin tocar |
|---|---|---|---|
| 0–15 | texto | firma, sin cero final | |
| 16 | u32 | versión | 1 |
| 20 | u32 | sellos dorados, un bit por número (0–20) | 0 |
| 24 | u32 | desbloqueos ya anunciados, un bit por número | 0 |
| 28 | u32 | número de partida que se retoma con una derrota | 0 |

- La web la escribe sobre una copia, después de calcular `romSha` y antes de lanzar.
- El último campo solo se rellena al retomar un guardado marcado, con el número de partida que trae ese guardado. Si el estado no llega a cargarse, hay que reiniciar el emulador con ese campo a 0: el contador de partidas empieza de nuevo y podría coincidir.
- El juego trata esa partida como continuada: sello plateado y sin otro continuar. La web lo comprueba además por su cuenta.

### Estado, `MUNDOCAMP-STATE1` versión 2 (44 bytes)

Bytes 0–24 y 28–35 como en la versión 1. Byte 25: derrota. 26: último anunciado, 255 si ninguno. 27: 0. 36 u16: turnos. 38 u16: debilitados. 40 u32: 0. Turnos = suma de `battleTurnCounter` tal como lo deja el motor, igual para todos.

### Direcciones de memoria en el pack

- `symbols/mundo.json` (español) y `symbols/mundo-en.json`. En el manifiesto: `symbols` arriba y `locales.en.symbols`.
- Salen del ELF en cada compilación. Direcciones finales, no base más desplazamiento:

```json
{ "format": "mundo-v1", "romSha256": "…",
  "addresses": { "mundo": 0, "frame": 0, "heldKeys": 0, "inBattle": 0, "mainFunc": 0, "choose": 0, "chosen": 0,
                 "turn": 0, "rng": 0, "battleMons": 0, "outcome": 0 } }
```

- `mundo` = `gHoLMundo`; `frame` = `gMain.vblankCounter2`; `heldKeys` = `gMain.heldKeysRaw`; `inBattle` = byte de `gMain` con ese bit (máscara 2); `mainFunc` = `gBattleMainFunc`; `choose` y `chosen` = `HandleTurnActionSelectionState` y `SetActionsAndBattlersTurnOrder`, con el bit Thumb; `turn` = `gBattleResults.battleTurnCounter`; `rng` = `gRngValue`.
- La web compara `romSha256` con la ROM descargada. Si no cuadra o falta, no se puede retomar a medias.

### Marca de la partida en la web

- Cada partida lleva un identificador propio de la web; el número del juego se repite al reiniciar.
- La marca se escribe de forma síncrona en localStorage y también en IndexedDB, y se arrastra en todos los guardados siguientes. Vale la más grave de las dos.
- `lost`: byte 25 a 1, o combate ya jugado (elegida la primera acción) que no se puede retomar. Da sello plateado, o ninguna medalla.
- `reopened`: se cerró después de empezar un combate y antes del siguiente punto de guardado. Puede dar sello, nunca récord.

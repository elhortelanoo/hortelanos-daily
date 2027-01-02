# Mundo de Campeones, parte 2: avance

Rama `mundo-parte-2` (juego) y `mundo-parte-2-web` (web). Nada publicado ni fusionado.

| Parte | Estado |
|---|---|
| A. Puente y medallas | web hecha y probada con el pack 0.2.0 (`docs/MUNDO-DE-CAMPEONES-WEB.md`), con `web` traída hasta #76 |
| B, C. Campeones y sus escenarios (juego) | cerradas en `mundo-parte-2` |
| D. Álbum y web | programada; falta acabar la pasada completa y revisarla |
| E. Récords | sin empezar |

## Por dónde va y qué toca después (2 de enero de 2027, 12:30, corte para reiniciar el PC)

Hecho: A, B y C cerradas en los dos lados. D programada en `mundo-parte-2-web` (`b0c0c30`), con CI en verde.
La D no está cerrada: su pasada completa se cortó a propósito con 61 de 89 casos pasados y 0 fallos. Entre los 61 están todos los de Mundo de Campeones. Faltan 28: partidas a medias de los dailies.

Toca, en orden:

1. Terminar la pasada de la D. En este worktree, la misma orden sigue donde iba (`<D>` = `C:\Users\Javier\AppData\Local\Temp\claude\s\170127113613\scratchpad\d`):

       node scripts/pasada-completa.mjs --commit b0c0c30 --pack <D>\pack.zip --elf <D>\elf\rom.elf --out <D>\pasada

   Si Windows ha vaciado la carpeta temporal: el pack está en el worktree del juego, `dist/mundodecampeones/mundodecampeones-content.zip` (SHA `7e8f8403…`), y los ELF, registros y resultados están copiados en `build/pasada-d/` del worktree del juego (fuera de git). Con una carpeta nueva, `--solo` admite solo los casos que faltan.
2. Revisar el cambio y las capturas `d-` de la D, que aún no ha revisado nadie más que quien la programó, y cerrarla.
3. Parte E (récords), en su rama `mundo-parte-2-records`, sobre el último commit de la D y con su propia PR en borrador. El plan está en `build/plan-de.md` del worktree del juego.
4. Traer lo último de `main` y de `web`, resolver choques y repetir las pruebas de lo mezclado, incluidos los cuatro dailies.
5. Revisión de todos los cambios de principio a fin, como si fueran de otra persona, y corregir.
6. Poner al día las descripciones de las PR (juego #18, web #78; borradores en el worktree del juego, `build/pasada-d/pr-*.md`), con la CI en verde.
7. Escribir `docs/PUBLICAR-MUNDO-PARTE-2.md`: servidor, juego y web, en ese orden, y la vuelta atrás.
8. Informe en `C:\Users\Javier\Downloads\mundo-parte-2-informe.md`.

**No apagar el PC**, ni al terminar: Javier lo ha anulado el 2 de enero de 2027.

Para el informe: la espalda del número 20 no tiene autor en los créditos; en español, los combates múltiples muestran «sent out» en inglés (ya en la 0.1.5); nadie ha escuchado las músicas nuevas.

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

## Parte A, lado web: cómo se comprueba

    npm run test:mundo
    MUNDO_ELF=<rom.elf del mismo pack> npm run test:mundo-medias-browser
    npm run pasada:completa -- --commit <sha> --pack <zip> --elf <rom.elf> --out <carpeta>

La pasada completa corre cada caso en su proceso, sobre un commit fijo, espera a que nadie más esté compilando o probando en el equipo, sigue tras un fallo y, relanzada con la misma carpeta, continúa donde iba.

Las pruebas escriben en la memoria del juego para acortar combates. Lo que se escribe antes de cerrar queda en el estado guardado y la repetición lo reproduce; después de retomar no se toca nada. El ELF tiene que ser el de la ROM del pack: la prueba lo comprueba y falla si no cuadra.

### Última pasada (2 de enero de 2027)

Pack con SHA-256 `5a5626083d9fea87c67a16a2f362559c85ec6b262098fad90da1afe0f5a8d108`.

- Sobre `e468161`, los 83 casos: 80 pasan y 3 fallan (`a-silver`, `a-substitute-kill`, `dailygold:en`). En los tres la prueba se atascaba antes de llegar a lo que comprueba.
- Desde `e468161` solo cambian guiones de prueba y lo traído de `web` (comprobado con `git diff`), así que esos 80 se dan por buenos salvo lo repetido abajo.
- Sobre `a2d647f` (con `web` en #76): `test:web`, `test:mundo-browser`, copia del progreso, las pruebas de «Tu progreso», service worker, arranque, `a-gold`, `a-silver` y `l-medal` pasan.
- Sobre `9bfd5f5`: los cuatro casos del sustituto, `a-substitute-kill` dos veces más y un caso de cada daily (Gold en los dos idiomas) pasan.

## Avisos para el lado del juego

- La ROM de prueba no está compilada como versión final: un aserto del motor le enseña al jugador la pantalla azul.
- Poner a 0 PS el Pokémon al que el rival ya ha elegido cambiar hace saltar uno (`IsValidSwitchIn`). Solo se ha visto escribiendo en la memoria desde las pruebas.

## Sin probar

- iPhone y Android reales, y mando físico.

## Parte D: cómo se comprueba

    node scripts/test-mundo-marcas.mjs
    node scripts/test-mundo-copia-browser.mjs
    MUNDO_PACK_VIEJO=<pack 0.1.5 descomprimido> node scripts/test-mundo-album-browser.mjs
    MUNDO_ELF=<rom.elf> npm run test:mundo-medias-browser -- d-cadena-15 d-cadena-19 d-ultimo-tactil d-ultimo-perdiendo

La pasada completa los incluye todos. Los casos `d-` ganan los combates con los PS forzados en memoria y parten de sellos puestos a mano.

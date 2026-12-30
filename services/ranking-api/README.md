# Ranking API (Cloudflare Workers Free + D1)

API compartida de “quién ha ganado hoy” para Daily Gold, Steven, Red y Cintia.

## Producción

Desde el 23-12-2026 está en la cuenta de Cloudflare de **elhortelanoo**:

| Pieza | Valor |
|---|---|
| URL | `https://hortelanos-daily-ranking.elhortelanoo.workers.dev` |
| `account_id` | `c887c541cf093b35c067370c4b196fd6` |
| D1 `hortelanos-daily-ranking` | `2a8e1b4d-c0df-4cbb-85aa-566521cf6e76` |
| Migraciones | 0001–0010 aplicadas |

La URL antigua (`https://hortelanos-daily-ranking.hortelanos-daily.workers.dev`) es un reenvío a la nueva, en la cuenta de Unai ([`services/ranking-proxy`](../ranking-proxy)). Sirve a los launchers que aún no se han actualizado.

## Coste

- Pensado para el plan **Workers Free** ($0).
- Si se agota el cupo diario, las peticiones fallan — **no factura**.
- No actives el plan Paid para este Worker.

## Montarlo desde cero en otra cuenta

En producción ya está hecho: no crees otra base. Para desplegar cambios, sigue el [runbook](../../docs/RANKING-SERVIDOR-FUNCIONES.md#3-runbook-de-despliegue-tarea-0).

1. Cuenta Cloudflare + Node 18+.
2. En esta carpeta:

```sh
cd services/ranking-api
npm install
npx wrangler login
# o: export CLOUDFLARE_API_TOKEN=...  CLOUDFLARE_ACCOUNT_ID=...
npm run db:create
```

3. Copia el `database_id` que imprime el create en [`wrangler.toml`](wrangler.toml), y pon el `account_id` de esa cuenta (`npx wrangler whoami`).
4. Migra y despliega:

```sh
npm run db:migrate:remote
npm run deploy
```

5. Pon la URL `https://hortelanos-daily-ranking.<subdomain>.workers.dev` en [`../../shared/ranking-config.json`](../../shared/ranking-config.json) → `apiUrl`.

Opcional (endurecer writes):

```sh
npx wrangler secret put SUBMIT_SECRET
```

Luego el cliente tendría que enviar header `x-hortelano-submit` (aún no cableado en el launcher; se puede añadir después).

## Endpoints

| Método | Ruta | Uso |
|--------|------|-----|
| GET | `/health` | Ping |
| GET | `/ranking?game=dailygold&date=YYYY-MM-DD[&sort=time\|turns]` | Lista del día (por hora, o por menos turnos); marca `first_of_day` |
| GET | `/ranking/all[?game=][&sort=turns]` | Ranking histórico por nº de victorias (todas las ROMs si no hay `game`), con racha actual; con `game`, `first_ever`; `sort=turns` → mejor marca por `@` |
| GET | `/player/<handle>[?game=]` | Ficha: rank, victorias, racha actual/mejor y historial (día + ROM, más reciente primero) |
| GET | `/avatar/<handle>` | Foto de perfil del jugador; `404` → la UI pinta la inicial |
| POST | `/avatar` | Subir/cambiar la foto del device (JPEG/PNG/WebP ≤ 16 KB) |
| POST | `/identity` | Registrar / renombrar `@` del device |
| POST | `/win` | Upsert victoria (`turns`, `alive_count`, `team`, `rival_variant` opcionales) |
| POST | `/identity/transfer/start` | PC antiguo: pide un código de traspaso de un solo uso (10 min) |
| POST | `/identity/transfer/claim` | PC nuevo: canjea el código y se lleva el `@`, victorias, insignia y foto |
| GET | `/stats/pokemon?game=[&date=]` | Especies más presentes en equipos ganadores (solo días anteriores a hoy en España) |
| GET | `/pokedex?game=` | Pokédex de todos: combates y victorias por Pokémon; necesita la migración 0012 y `npm run admin:equipos` ([contrato](../../docs/MARCADOR.md)) |
| GET | `/stats/today[?date=]` | Victorias del día por ROM y jugadores distintos |
| GET | `/poll/current` | Encuesta abierta (o la última cerrada) con recuentos |
| POST | `/vote` | Votar en la encuesta abierta (un voto por dispositivo y por `@`) |
| POST | `/attempt` | Empezar un combate (diario o Modo Chill); 30/min por IP con `/attempt/finish` |
| POST | `/attempt/finish` | Cómo acabó (`lost`, `left`, `won`); la victoria diaria con `@` va por `/win` |
| GET | `/marcador?date=` | Marcador del día e histórico por daily y modo (caché de 60 s) |
| GET | `/horte?game=&date=` | Tú contra Horte: si ha jugado y, cuando se publica, cómo le fue |

Contrato completo (ejemplos, errores y qué tiene que hacer el cliente): [`docs/RANKING-SERVIDOR-FUNCIONES.md`](../../docs/RANKING-SERVIDOR-FUNCIONES.md).

Body `/identity`:

```json
{
  "device_id": "uuid-local",
  "instagram": "usuario"
}
```

Primer `@` del device es gratis. Después, **máximo 2 cambios por día UTC** (el día lo decide el servidor; no se acepta fecha del cliente).

Un cambio de `@` **mueve todas las victorias pasadas al `@` nuevo** (el ranking lo refleja) y **quema el `@` antiguo**: nadie puede volver a reclamarlo, ni su dueño anterior, hasta que un admin lo libere (ver abajo).

Errores: `429 rename_limit` · `409 instagram_taken` (otro device lo usa) · `409 handle_released` (`@` quemado).

Body `/win`:

```json
{
  "game_id": "dailygold",
  "play_date": "2026-11-13",
  "seed": "1234567890",
  "instagram": "usuario",
  "device_id": "uuid-local",
  "turns": 42,
  "alive_count": 3,
  "team": [6, 3, 9, 150, 25, 1],
  "rival_variant": "aura"
}
```

`turns` (1–300), `alive_count` (0–6), `team` (6 ids internos de especie de la ROM) y `rival_variant` son **opcionales**. Un valor fuera de rango se guarda como `NULL` (o se ignora, en `team`) y la victoria se acepta igual. Un reenvío de la misma victoria rellena las métricas vacías, pero nunca cambia las ya guardadas.

`rival_variant` es la variante del rival de ese día: en Daily Steven `aura` o `blasco`, y en Daily Cintia `dp`, `pt` o `new`. Daily Gold y Daily Red no tienen variante. Cualquier otro valor se guarda como `NULL`, y en los días de evento de Cintia siempre es `NULL`. **Ninguna respuesta de la API la devuelve**: solo se guarda en `daily_wins.rival_variant`.

## Intentos, marcador y Tú contra Horte (3.4.0)

Contrato completo (cuerpos, respuestas y errores): [`docs/MARCADOR.md`](../../docs/MARCADOR.md). `/win` admite además `attempt_id` y `rivals_down`; un launcher antiguo (sin intento) se sigue aceptando igual. Un `@` no se puede cambiar el día (hora de España) en que ya ha peleado (`409 handle_locked_today`).

**Variable opcional `REQUIRE_ATTEMPT_FROM`** (apagada). Con una fecha `AAAA-MM-DD`, desde ese `play_date` una victoria sin intento recibe `409 attempt_required`. Deja fuera a los launchers antiguos: no la enciendas sin avisar.

**Publicar el combate de Horte** antes de medianoche (hora de España). Contra la D1 local por defecto; en producción pide escribir el juego (o `--confirm <juego>`):

```sh
npm run admin:publicar-horte -- dailygold             # ensayo local
npm run admin:publicar-horte -- dailygold --remote    # producción
```

**Filas de D1 por combate** (`node scripts/medir-filas.mjs`, leídas / escritas): anónimo perdido 14 / 8; con `@` perdido 14 / 9 (13 / 13 la primera vez del `@`); con `@` ganado 33 / 25; borrar un intento viejo 4 / 1; `GET /marcador` sin caché con 300 combates abiertos 641 / 0.

## Seguridad (ya en el Worker)

- Whitelist de juegos + recompute de seed diaria (`dailyoro:`).
- Fechas de submit: solo hoy / ayer / mañana UTC (skew).
- Validación de `@` Instagram y `device_id`.
- Unique `(game, date, device)` y `(game, date, instagram)`.
- Identidad por device: máx. 2 renombres/día UTC (`rename_limit`); un `@` activo por device y `@` abandonados quemados (`released_handles`).
- Rate limit soft por IP.
- Cap 5k wins/día y body ≤ 2 KB.
- CORS configurable (`ALLOWED_ORIGINS`).
- Sin listados globales ni updates ajenos.

Límite honesto: el cliente puede mentir sobre haber ganado; no hay prueba ROM. Suficiente para comunidad fan con anti-spam.

## Administración: `@` bloqueados

Al renombrarse, el `@` antiguo se guarda en la tabla D1 `released_handles` y nadie puede volver a usarlo. Para liberarlo (por ejemplo, alguien se equivocó o se perdió una cuenta):

```sh
cd services/ranking-api
npx wrangler login                              # una vez (o CLOUDFLARE_API_TOKEN)

npm run admin:list-released                      # ver los @ bloqueados (D1 remota)
npm run admin:release-handle -- nombre_usuario   # liberar un @ (acepta @nombre)
```

Añade `--local` al final para operar contra la D1 de `wrangler dev`.

Alternativas equivalentes:

- **Dashboard de Cloudflare** → Storage & Databases → D1 → `hortelanos-daily-ranking` → Console:
  `DELETE FROM released_handles WHERE instagram = 'nombre_usuario';`
- **Wrangler directo**:
  `npx wrangler d1 execute hortelanos-daily-ranking --remote --command "DELETE FROM released_handles WHERE instagram = 'nombre_usuario'"`

Tras liberarlo, cualquier dispositivo puede reclamarlo con `POST /identity` (incluido su dueño anterior).

## Fotos de perfil

Instagram no ofrece una API pública estable para obtener la foto de cualquier @ (los servicios que lo hacen, como unavatar, son de pago), así que **la foto la elige el propio jugador**:

- Al unirse, o al pulsar el icono de cámara de la tarjeta de sesión, elige una imagen. El cliente la recorta al centro, la reduce a 128×128 y la comprime a JPEG (unos 3-10 KB).
- `POST /avatar` `{ device_id, image: "data:image/jpeg;base64,…" }` la guarda en D1 (`device_avatars`). Solo acepta JPEG/PNG/WebP reales (se comprueban los magic bytes), máx. 16 KB, y solo del dispositivo que ya tiene un `@` registrado.
- `GET /avatar/<handle>` sirve la foto del dispositivo que tiene ese `@` ahora; `404` → la UI pinta un círculo con la inicial.
- La foto se guarda por dispositivo, no por `@`: **si renombras, la foto te sigue**.
- Sin R2 ni servicios externos: coste $0.

> Límite honesto: nadie demuestra ser dueño de un `@` de Instagram, igual que ya pasaba con el nombre. El preview del onboarding incluye «Verificar en Instagram ↗» para que el jugador compruebe que escribió bien su `@`.

## Traspaso de `@` a otro PC

El `device_id` es la contraseña de la identidad y nunca se exporta. En su lugar:

1. PC antiguo: `POST /identity/transfer/start { device_id }` → `{ code: "Q5YTPMQPC3", expires_at }` (10 min, un solo uso; pedir otro anula el anterior). Como mucho 3 códigos por PC y día UTC (`429 transfer_limit`). Solo se guarda el SHA-256 del código.
2. PC nuevo (sin victorias, `@`, insignia ni foto propios): `POST /identity/transfer/claim { device_id, code }`. Admite minúsculas, guiones, O→0 e I/L→1.
3. En un solo lote atómico se mueven `device_identities`, `daily_wins`, `event_clears` y `device_avatars`. El PC antiguo recibe `409 identity_transferred` si vuelve a usar ese `@` mientras otro PC lo tenga.

El cupo de renombres del día y los `@` quemados viajan con la identidad. Además, el traspaso **cuenta como un cambio del PC antiguo** ese día UTC: si ya había gastado los 2, su siguiente `@` da `429 rename_limit` hasta mañana. Un traspaso no sirve para saltarse ningún límite.

Primero se valida el código: cualquier fallo responde `400 invalid_code`, sin decir el motivo, y solo después `409 device_in_use`. Si el mismo PC repite el mismo código ya canjeado (respuesta perdida), recibe `200` con la misma identidad y `already: true`. Hay un límite propio de 5 canjes por minuto e IP.

### Código de 24 horas para quien perdió el navegador antiguo

Quien ya no puede entrar donde puso su `@` no puede pedir el código. Se lo das tú, **después de comprobar que te escribe desde esa misma cuenta de Instagram**:

```sh
npm run admin:transfer-code -- @usuario --local     # ensayo, contra la D1 local de wrangler dev
npm run admin:transfer-code -- @usuario --remote    # producción: antes pide escribir el @
```

- Sin `--remote` va contra la D1 local. Sin terminal, producción exige `--confirm usuario`.
- El código vale 24 horas y un solo uso. Se canjea igual que los otros, en «Tengo un código», y el jugador no puede tener otro `@` ni victorias en ese navegador (`device_in_use`).
- Crear otro código para el mismo `@` anula el anterior. También lo anula el jugador si pide uno desde el navegador antiguo.
- Se ve una sola vez y en la base solo queda su SHA-256. La orden nunca enseña el `device_id`.
- Si dice que ese `@` no está registrado, no se ha creado nada: revisa cómo está escrito.
- No necesita desplegar el Worker ni migraciones nuevas: usa la tabla `identity_transfers`.

## Estadísticas por Pokémon

El equipo de cada día sale de la seed, así que todos los ganadores de un día tienen el mismo. `day_teams` guarda **un equipo por día** con cuántos clientes lo han enviado. `/stats/pokemon` usa el más enviado de cada día y lo pondera por las victorias de ese día: un cliente falso no lo cambia. No se guarda `device_id` ni IP.

> Límite honesto: solo llegan victorias, así que no hay «tasa de victoria por Pokémon». Los rangos de especie por ROM están en `SPECIES_MAX` (`src/seed.js`); Gold y Red (FireRed) llegan a 411; Steven y Cintia (pokeemerald-expansion `8fb02c6`), a 1572.

## Votaciones

No hay endpoint público para crear encuestas; solo el script de administración, con la cuenta de Cloudflare:

```sh
npm run admin:poll-create -- jefe-daily-5 "¿Quién es el jefe del daily 5?" "Lance" "Clair" "Red" --days 7
npm run admin:poll-create -- id "Pregunta" "A" "B" --opens 2027-02-01T00:00Z --closes 2027-02-08T00:00Z
npm run admin:poll-list
npm run admin:poll-close -- jefe-daily-5      # cierra ya; los resultados siguen visibles
```

**Por defecto van contra la D1 local** de `wrangler dev`. Para producción, añade `--remote`: `create` y `close` piden escribir el id de la encuesta (o `--confirm <id>`; sin terminal, sin `--confirm` se niegan). `list --remote` solo lee. `--days` va de más de 0 a 365. Usan el `wrangler` de `node_modules` con el propio Node, sin `npx` (funciona en Windows).

```sh
npm run admin:poll-create -- jefe-daily-5 "¿…?" "Lance" "Clair" --days 7 --remote --confirm jefe-daily-5
```

Para votar hace falta un `@` registrado. Se admite un voto por dispositivo y otro por `@`: traspasar el `@` no da un voto nuevo (`409 already_voted` devuelve el voto ya hecho). `my_vote` solo llega en la respuesta de `POST /vote`: el `device_id` nunca va en una URL.

> Límite honesto: un `device_id` se puede inventar, así que el resultado es orientativo y no es un recuento auditable.

## Migraciones

`0006_identity_transfers.sql` (códigos de traspaso), `0007_day_teams.sql` (equipo del día) y `0008_polls.sql` (`polls` + `votes`) solo **añaden** tablas. El código tolera que falten 0006 a 0008: el traspaso, las estadísticas y las votaciones fallan con `503`, pero las identidades y las victorias siguen funcionando. Runbook de despliegue: [`docs/RANKING-SERVIDOR-FUNCIONES.md`](../../docs/RANKING-SERVIDOR-FUNCIONES.md#3-runbook-de-despliegue-tarea-0).

`0009_review_fixes.sql` (correcciones de la revisión) añade índices sobre `daily_wins` (para que `/stats/today` y `/ranking/all?game=` no recorran la tabla), índices de caducidad y de cupo en `identity_transfers`, dos columnas en `identity_transfers` (cupo de cambios del PC antiguo) y `votes.instagram` con índice único parcial. **Aplícala antes de desplegar el Worker**: sin ella, `transfer/claim` y `POST /vote` dan `503`. El Worker antiguo funciona igual con ella aplicada.

`0010_rival_variant.sql` añade la columna `daily_wins.rival_variant` (admite `NULL`, sin índice). **Aplícala antes de desplegar el Worker**: el Worker nuevo la escribe en cada victoria, así que sin ella `POST /win` da `503`. El Worker antiguo funciona igual con ella aplicada.

`0011_attempts.sql` (intentos, marcador y Horte) añade tablas y la columna `daily_wins.verified`; no toca ninguna fila. **Aplícala antes de desplegar el Worker**: sin ella `/win`, los rankings y las rutas nuevas fallan. El Worker antiguo funciona igual con ella aplicada.

Tests: `npm test` (Node 22.5+, usa `node:sqlite`). Prueba con concurrencia real (tarda medio minuto), solo contra local: `npm run db:migrate:local`, `npx wrangler dev --local --port 8799` y `npm run smoke:local -- http://127.0.0.1:8799`.

`0004_avatars.sql` crea `device_avatars`. `0003_profiles.sql` crea `released_handles`, índices de historial y un índice único sobre `device_identities(instagram)`. Antes de aplicarla en remoto, comprueba que no haya duplicados:

```sh
npx wrangler d1 execute hortelanos-daily-ranking --remote --command "SELECT instagram, COUNT(*) n FROM device_identities GROUP BY instagram HAVING n > 1"
```

## Evento especial de Daily Cintia (insignia + aviso)

Un día de cada 80 (`DAILYMAX_SPECIAL_ODDS` en la ROM) el rival no es CINTIA. Eso sale solo de la seed, así que el Worker
lo calcula (`isSpecialDay` en `src/seed.js`): **una victoria de Daily Cintia en un día de evento = evento superado**.
El cliente no manda nada extra, no hay nada que falsificar aparte de la propia victoria.

- La tabla `event_clears` (migración `0005`) guarda quién lo superó, por dispositivo (el renombre conserva la insignia).
- `/ranking`, `/ranking/all` y `/player/<@>` devuelven `badges: ["cintia-event"]`; el cliente pinta el icono de Arceus
  (`shell/assets/badges/arceus.png`, `shared/badges.js`).
- **Si cambias `DAILYMAX_SPECIAL_ODDS` en la ROM, cambia `CINTIA_SPECIAL_ODDS` en `src/seed.js`.**

### Aviso a tu móvil (Discord)

1. Discord: crea un servidor tuyo (gratis) → un canal → ⚙ Editar canal → Integraciones → Webhooks → Nuevo webhook → *Copiar URL*.
2. `cd services/ranking-api && npx wrangler secret put EVENT_WEBHOOK` y pega la URL.
3. Aplica la migración y despliega: `npm run db:migrate:remote && npm run deploy`.

Sin `EVENT_WEBHOOK` todo funciona igual, solo que sin aviso. El mensaje incluye `@`, día y hora.

### Traspaso a otra cuenta de Cloudflare

Ver [`docs/TRASPASO-CLOUDFLARE.md`](../../docs/TRASPASO-CLOUDFLARE.md). Comandos: `npm run traspaso:export`, `npm run traspaso:import -- <fichero>` y `npm run traspaso:counts`.
El secreto opcional `PROXY_SECRET` solo sirve mientras la URL antigua sea un reenvío (`services/ranking-proxy`): con él, el límite por IP usa la IP del jugador que manda el reenvío (`src/client-ip.js`). Sin él, nada cambia.

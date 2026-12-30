# Intentos, marcador del día y Tú contra Horte (3.4.0)

Contrato entre el Worker (`services/ranking-api`) y el cliente (`shared/`, `runner/`, `shell/`).
Regla por encima de todas: **una victoria ya guardada en `daily_wins` no se borra, no se oculta, no se
marca y no se recalcula**, y ante la duda una victoria nueva se acepta o se deja pendiente, no se pierde.

## Tablas nuevas (migración 0011; ninguna tabla de antes pierde ni cambia datos)

- `attempts` (WITHOUT ROWID, clave `game_id, play_date, mode, device_id`): `attempt_id`, `instagram`
  (null = anónimo), `opened_at` (ms), `closed_at`, `result` (null | won | lost | left), `turns`,
  `rivals_down`, `alive_count`, `counted` (1; 0 = intento del daily de Horte), `open_token`, `close_token`.
  Índice único parcial `(game_id, play_date, mode, instagram) WHERE instagram IS NOT NULL`.
  Índice parcial `(opened_at, play_date, game_id, mode) WHERE result IS NULL AND counted = 1`.
- `battle_counters` (WITHOUT ROWID, clave `game_id, play_date, mode`): `started, wins, losses, lefts,
  streak, best_streak, best_turns, perfect, newcomers`. Una fila por día y otra con `play_date = 'all'` (histórico).
- `attempt_quota` (`day` UTC, `n`): intentos contados ese día.
- `horte_days` (clave `game_id, play_date`): `opened_at, result, turns, rivals_down, alive_count,
  published_at, settled_token, better, better_at`. Solo modo daily. No se borra nunca.
- `daily_wins.verified INTEGER` (nulo en todo lo anterior): 1 si la victoria tenía intento. No sale en ninguna respuesta.

**Cada intento cuenta una vez**: todo va en un `batch` (atómico). La primera sentencia escribe un token
aleatorio de esta petición (`open_token` / `close_token`) solo si la fila era nueva o estaba abierta; las
de los contadores leen de la fila *con ese token*. Si la petición se repite, no hay fila con su token y no suman.

## POST /attempt

`{ game_id, play_date, seed, mode: 'daily'|'lloron', device_id, attempt_id, instagram?, check? }`

Mismas validaciones que `/win` (secreto, juego, fecha, semilla, dispositivo), más `invalid_mode` e
`invalid_attempt` (`attempt_id`: `[A-Za-z0-9-]{8,64}`). Límite propio por IP: 30 por minuto.

- `check: true`: no escribe nada ni reclama el @. 200 `{ ok, check: true }` o 409 `already_played`. Solo mira el @
  si es el de la identidad de ese `device_id`; con cualquier otro, solo el dispositivo (no dice quién ha jugado).
- Con @: si el dispositivo ya tiene identidad, **se usa la suya, no la enviada** (aquí nunca se renombra); si no,
  `claimIdentity` antes de guardar, y sus errores salen como en `/win`. Las respuestas 200/201 a una petición con @
  llevan `instagram` (el que vale) para que el cliente corrija el suyo.
- Nuevo: 201 `{ ok, already: false, ranked: <hay @>, counted }`.
- Mismo `attempt_id` del mismo dispositivo: 200 `{ ok, already: true, ranked, closed }`. Un intento anónimo no
  pasa a tener @ al repetirlo.
- Otro intento de ese @ o de ese dispositivo, o (modo daily) una victoria ya guardada: 409 `already_played`.
- Anónimo con el tope del día lleno (4.000): 200 `{ ok, ranked: false, counted: false }` sin guardar nada.
  Los que llevan @ y las victorias siguen entrando.

## POST /attempt/finish

`{ game_id, play_date, seed, mode, device_id, attempt_id, result: 'lost'|'left'|'won', turns?, rivals_down?, alive_count? }`

Un dato imposible queda en null, nunca rechaza (`turns` 1–300, `rivals_down` 0–12, `alive_count` 0–6).
- Primero en llegar: 200 `{ ok, already: false, day }`. Repetido: 200 `{ ok, already: true, result, day }` con el
  resultado guardado (el primero gana).
- Sin intento: 404 `attempt_missing`. Otro `attempt_id`: 409 `already_played`.
- `won` solo vale para intentos anónimos y para el Modo Chill; en un daily con @: 409 `use_win`.
- `day` = `{ streak, best_streak, wins, fights, cut_streak }`: el daily y el modo de ese intento tras sumar.
  `fights` = victorias + derrotas + abandonos de ese día: los combates sin acabar no entran (en `/marcador` sí).
  `cut_streak` es la racha que corta una victoria (0 si no). En los intentos de Horte, `day: null`.

## POST /win

Admite además `rivals_down` y `attempt_id`. Orden:
1. Victoria ya guardada de ese dispositivo: como siempre (`already: true`).
2. Intento diario del dispositivo:
   - no hay y no viene `attempt_id`: launcher antiguo, **se acepta como antes** (salvo `REQUIRE_ATTEMPT_FROM`,
     variable apagada: con fecha `AAAA-MM-DD`, desde ese `play_date` responde 409 `attempt_required`);
   - no hay y viene `attempt_id`: si el intento de ese daily y día con el @ enviado tiene **ese mismo** `attempt_id`
     (traspaso del @ a mitad de pelea), se usa: la victoria queda en el dispositivo que lo tiene ahora, sin reclamar
     nada para el viejo. Si no, 409 `attempt_missing`;
   - viene un `attempt_id` distinto: 409 `already_played`;
   - hay intento y no viene `attempt_id` (el cliente lo perdió): se trata con ese intento, igual que si viniera;
   - anónimo: se cierra como ganado (cuenta en el marcador) y 409 `attempt_anonymous`, con `day`;
   - ya cerrado: 409 `attempt_closed` (si está en `won` con @ y la victoria ya está guardada, `already: true`);
   - abierto hace menos de 30 s: 409 `too_soon` con `retry_in` (segundos). **No cierra nada**: el cliente reintenta;
   - abierto: victoria con `verified = 1`, cierre y contadores en el mismo batch. El @ es el de la identidad de ese
     dispositivo (sigue a un cambio de nombre).
3. La respuesta de siempre más `day`.

Las victorias sin intento no entran en el marcador.

## Identidad

- Cambiar el @ si ese @ ya ha peleado hoy (intento con @ o victoria, de cualquier daily o modo; «hoy» en
  Europe/Madrid): 409 `handle_locked_today`. Poner el primero después de pelear sin @ sí se puede.
- `/identity/transfer/claim` mueve también los intentos de ese @ de ayer, hoy y mañana. Si el sitio nuevo ya tenía
  uno anónimo del mismo daily, día y modo, se queda el del @ (los contadores no cambian).

## GET /marcador?date=AAAA-MM-DD

```
{ date,
  today: { fights, rivals, players, fighting, people },    // los cuatro dailies, modo daily
  games: { <id>: { fights, rivals, players, fighting, losses, lefts, streak, best_streak, best_turns, perfect } },
  all_time: { today-like total (sin people), games: {…}, hardest_day: { game_id, fights, players } | null },
  chill: { today: {…}, games: {…}, all_time: {…} } }
```
- `players` = victorias. `rivals` = derrotas + abandonos + sin resultado pasadas 2 h =
  `started − wins − (abiertos hace menos de 2 h)`. `fights = rivals + players`.
- `fighting` = abiertos hace menos de 20 min. Se lee solo el tramo de 2 h del índice de abiertos.
- `people` = personas distintas que han empezado algún daily ese día. Sale de `newcomers`: al abrir un intento, su fila de
  contadores (que ya se escribía) suma 1 si ese dispositivo y ese @ no tenían otro ese día. No gasta filas escritas.
- `hardest_day` = el daily y día ya cerrado con menor proporción de victorias (20 combates o más). Se lee una vez al día por
  instancia del Worker y va **sin fecha**, para no señalar ningún día.
- Caché de 60 s (cabecera y memoria del Worker; abiertos e histórico se leen una vez para todas las fechas). Mientras el resultado de Horte está oculto, su combate no se suma.

## Pokédex de todos (3.5.0)

Todos llevan el mismo equipo cada día, así que no se guarda nada por jugador ni por combate: se cruzan los contadores
del día (`battle_counters`, solo modo daily) con el equipo cargado (`official_teams`).

**Tabla** (migración 0012, solo añade): `official_teams` (WITHOUT ROWID, clave `game_id, play_date`, `species` = JSON de
6 ids ordenados). Privada: ningún endpoint la devuelve por día y ninguna petición escribe en ella. Lo que envían los
clientes (`day_teams`) no se usa aquí, así que un cliente falso no puede colar un equipo.

`GET /pokedex?game=<id>`:
```
{ game_id, since: '2026-12-30', until: <ayer en Europe/Madrid>,
  days, days_with_team, fights, wins, pokemon,
  species: [{ species, fights, wins }] }        // por fights desc, luego species
```
- Cuentan los días de `since` a `until`. El de hoy (en España) entra a las 00:00 en hora de España.
- `fights` = combates empezados y `wins` = victorias de los contadores. Las victorias de antes de la 3.4.0 no están.
  El «1 de cada N que gana» es `fights / wins`; el cliente enseña porcentajes solo con 20 combates o más.
- `fights`, `wins` y `days` incluyen los días sin equipo cargado; `species` y `pokemon`, solo `days_with_team`.
  Un Pokémon repetido en un equipo cuenta una vez ese día.
- Sin días todavía: `species: []` y `until` puede ser anterior a `since`. Cuántas veces le ha salido a cada uno lo
  calcula el cliente: no se pide al servidor.
- 400 `invalid_game`, 429 `rate_limited`, 503 `db_unavailable` (también si falta la migración; el resto sigue igual).
- Caché de 10 min por juego en el Worker (se renueva al cambiar el día en España) y `max-age=300`.
- Filas leídas con 365 días de los cuatro dailies (`scripts/medir-filas.mjs`): 1.097 sin caché, 0 en caché.

**Carga de equipos** (una vez, y de nuevo antes de que se acabe el banco):
`npm run admin:equipos -- --banco <clon de hortelanos-rooms> [--ref origin/main]`, local por defecto; producción con
`--remote` (pide escribir `equipos` o `--confirm equipos`). Solo lee fecha y especie, solo escribe las filas que faltan
o cambian y no deja los equipos en el repo. `--comprobar` compara, en los días ya pasados, lo cargado con el equipo más
enviado por los ganadores.

Orden al publicar: migración 0012, carga de equipos y después el Worker.

## Otros cambios de la 3.5.0

- `/stats/pokemon` solo cuenta días anteriores a hoy en Europe/Madrid; con `?date=` de hoy o futuro, listas vacías.
- `/ranking`: `first_of_day` es siempre la victoria visible más temprana del día, también con `sort=turns` y el tablero lleno.
- `/ranking/all?sort=turns`: quien nunca envió turnos va al final, con `best_turns` y `best_play_date` a null, por
  orden de primera victoria.

## Horte (@elhortelanoo)

Oculto mientras haya fila en `horte_days` sin `published_at` y `play_date >= hoy en Europe/Madrid`. Las victorias de
antes de la 3.4.0 no tienen fila: nunca se ocultan. Oculto = fuera de `/ranking`, `/ranking/all` (victorias, racha,
mejor marca, `first_ever`), `/player`, `/stats/*`, insignias, puestos de los demás, `/win` (también el suyo: `rank: null`)
y `/marcador`. Su equipo del día no se apunta nunca en `day_teams`. Al hacerse visible, su combate se suma una vez a
los contadores.

`GET /horte?game=&date=` → `{ game_id, play_date, attempted, published }` y, solo publicado,
`result, rivals_down, turns, alive_count, better`. `attempted` solo es cierto con el combate terminado (o abierto hace
más de 2 h); una victoria de launcher antiguo (sin intento) no lo pone cierto hasta que es visible. `npm run admin:publicar-horte -- <juego> [--local|--remote] [--confirm <juego>]`: local por defecto.

`better`: gana quien venció; entre ganadores, menos turnos; entre perdedores, más rivales tumbados y, si empatan, más turnos.

## Limpieza y límites

Se borran por lotes pequeños los intentos de más de 8 días. Nunca contadores, `horte_days` ni `daily_wins`.
No se guardan IPs. Ninguna respuesta lleva `device_id`, `attempt_id` ajenos ni tokens.
Ninguna respuesta nueva distingue un día de otro en Daily Cintia.

## Cliente

- `shared/attempts.js`: una entrada por juego, día y modo en `localStorage` (`hortelano:attempts`) con su `attempt_id`.
  Envía `/attempt` al empezar el combate y reintenta (2, 4, 8, 10, 10… s y al volver la red) mientras dure; no bloquea.
- Al acabar: con @, `/win` con `attempt_id`; sin @ o Modo Chill, `/attempt/finish`. Lo que falle por red, 5xx, 429,
  `too_soon` o `conflict` queda guardado y se reintenta, también al volver a abrir el menú o el daily.
- Si el servidor contesta con un 5xx a `/attempt` y ninguno llega a confirmarse, la victoria va a `/win` sin `attempt_id`: un fallo
  nuestro no cuesta la victoria. Si solo falló la red, `attempt_missing`: no cuenta y se avisa.
- Servidor sin `/attempt` (404 `not_found`): todo como antes de la 3.4.0, `/win` sin `attempt_id`.
- Prácticas, equipos pasados y simulaciones no envían nada.

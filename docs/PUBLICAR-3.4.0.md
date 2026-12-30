# Publicar la 3.4.0: servidor y web

Nada de esto está ejecutado. Orden: **copia → migración 0011 → Worker → web**. Detalle de cada paso y cuenta propietaria:
[RANKING-SERVIDOR-FUNCIONES.md](RANKING-SERVIDOR-FUNCIONES.md#3-runbook-de-despliegue-tarea-0).

**Cuándo:** un día en que Horte todavía no haya jugado, y que no juegue hasta tener la web nueva. El Worker antiguo no sabe
ocultar su resultado, y con un launcher antiguo solo llegan victorias.

## 1. Copia y punto de vuelta

Desde la carpeta de `version-3.4.0`, en PowerShell:

```powershell
cd services\ranking-api
npm ci
npx wrangler whoami                    # la cuenta tiene que ser c887c541cf093b35c067370c4b196fd6
npm test                               # en verde
npx wrangler deployments list --name hortelanos-daily-ranking          # APUNTA el id de la versión activa
npx wrangler d1 migrations list hortelanos-daily-ranking --remote      # solo debe faltar la 0011
npm run traspaso:export                # copia en C:\Users\<tú>\hortelanos-backups; APUNTA el «bookmark»
npm run traspaso:counts                # APUNTA las filas de daily_wins y device_identities
```

Si falta alguna migración que no sea la 0011, parar. La copia contiene los `device_id`: no se comparte.

## 2. Migración

```powershell
npm run db:migrate:remote
npm run traspaso:counts                # daily_wins y device_identities: como mínimo lo apuntado, nunca menos
```

Solo añade cuatro tablas, sus índices y una columna vacía (`daily_wins.verified`). El Worker antiguo sigue funcionando con ella.

## 3. Worker

```powershell
npm run deploy
```

Nunca antes que la migración: sin ella fallan `/win` y los rankings. `REQUIRE_ATTEMPT_FROM` no se pone (apagada): los launchers
antiguos siguen entrando.

Comprobar, solo con lecturas:

```powershell
$api = 'https://hortelanos-daily-ranking.elhortelanoo.workers.dev'
$d = (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd')
Invoke-RestMethod "$api/health"
Invoke-RestMethod "$api/marcador?date=$d" | ConvertTo-Json -Depth 6                  # a cero al principio
foreach ($g in 'dailygold','dailyred','dailysteven','dailycintia') { Invoke-RestMethod "$api/ranking?game=$g&date=$d" | Out-Null; "$g bien" }
Invoke-RestMethod "$api/ranking/all?game=dailygold" | ConvertTo-Json -Depth 4        # las victorias de siempre
```

## 4. Web

Fusionar la PR de `version-3.4.0` en `web`: publica la web y pone sola la etiqueta `web-vN`. Después, los packs en inglés
([NOCHE-3.4.0-idioma.md](NOCHE-3.4.0-idioma.md), «Orden para publicar») y, cuando se quiera, la versión de escritorio.

Si la web saliera antes que el Worker no se pierde ninguna victoria: usa `/win` como hasta ahora y el marcador no aparece.

## 5. Vuelta atrás

- **Web:** revertir la fusión en `web`. El Worker nuevo funciona con la web antigua.
- **Worker:** `npx wrangler rollback <id apuntado> --name hortelanos-daily-ranking`. **La 0011 se queda puesta**: no se borra nada.
  Mejor no hacerlo entre el combate de Horte y la medianoche, porque su resultado se vería.
- **Datos, último recurso:** `npx wrangler d1 time-travel restore hortelanos-daily-ranking --bookmark=<bookmark apuntado>`.
  Borra TODO lo ocurrido desde la copia, también las victorias nuevas. No hace falta para volver atrás el código.

## Uso diario

- Enseñar el resultado de Horte antes de medianoche: `npm run admin:publicar-horte -- dailygold --remote`, desde `services/ranking-api`. Pide confirmación.
- Cupo gratis de D1: 100.000 filas escritas al día. Una victoria con @ gasta 25 (antes 16) y una derrota, 8 o 9.

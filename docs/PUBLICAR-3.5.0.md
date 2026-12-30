# Publicar la 3.5.0: servidor, web y lanzador

Nada de esto está ejecutado. Orden: **copia → migración 0012 → equipos → comprobar → Worker → web → lanzador**.
Cuenta propietaria y detalle: [RANKING-SERVIDOR-FUNCIONES.md](RANKING-SERVIDOR-FUNCIONES.md#3-runbook-de-despliegue-tarea-0).

Los packs no cambian: mismas ROM y mismas versiones.

## 1. Copia y punto de vuelta

Desde la carpeta de `version-3.5.0`, en PowerShell:

```powershell
cd services\ranking-api
npm ci
npx wrangler whoami                    # la cuenta tiene que ser c887c541cf093b35c067370c4b196fd6
npm test                               # en verde
npx wrangler deployments list --name hortelanos-daily-ranking          # APUNTA el id de la versión activa
npx wrangler d1 migrations list hortelanos-daily-ranking --remote      # solo debe faltar la 0012
npm run traspaso:export                # copia en C:\Users\<tú>\hortelanos-backups; APUNTA el «bookmark»
npm run traspaso:counts                # APUNTA las filas de daily_wins y device_identities
```

Si falta otra migración, parar. La copia contiene los `device_id`: no se comparte.

## 2. Migración

```powershell
npm run db:migrate:remote
npm run traspaso:counts                # nunca menos que lo apuntado
```

Solo añade la tabla `official_teams`, que es privada. El Worker de ahora sigue funcionando con ella.

## 3. Equipos

```powershell
$banco = 'C:\Users\Javier\orca\hortelanos-rooms'
git -C $banco fetch origin
npm run admin:equipos -- --banco $banco --remote --confirm equipos     # 1.460 filas; una segunda vez, 0
npm run admin:equipos -- --comprobar --remote --confirm equipos        # compara con los equipos de los días ya jugados
```

**Si no cuadran casi todos los días, parar:** el banco no sería el de las ROM publicadas. Un día suelto que no cuadre puede ser un equipo
falso enviado por un cliente. Contra los datos reales no se ha probado nunca. `--comprobar` solo mira días pasados.

El banco llega hasta el **31/10/2027**. Antes de esa fecha hay que ampliarlo y repetir este paso; si no, los días nuevos cuentan
en el total del daily pero no en cada Pokémon.

## 4. Worker

```powershell
npm run deploy
```

Comprobar, solo con lecturas:

```powershell
$api = 'https://hortelanos-daily-ranking.elhortelanoo.workers.dev'
$d = (Get-Date).ToString('yyyy-MM-dd')
Invoke-RestMethod "$api/health"
foreach ($g in 'dailygold','dailyred','dailysteven','dailycintia') {
  $p = Invoke-RestMethod "$api/pokedex?game=$g"; "$g hasta $($p.until): $($p.fights) combates, $($p.pokemon) Pokémon"   # hasta AYER
  Invoke-RestMethod "$api/ranking?game=$g&date=$d&sort=turns" | Out-Null
}
Invoke-RestMethod "$api/ranking/all?game=dailygold&sort=turns" | ConvertTo-Json -Depth 4
```

El recuento empieza el 30/12/2026, así que el 30 sale vacío y el primer día con datos es el 31.

## 5. Web

Fusionar la PR #65 en `web`: publica la web y pone sola la etiqueta `web-vN`.
Si saliera antes que el Worker no se pierde ninguna victoria: «Todos» diría que no está disponible.

## 6. Lanzador

Como en la 3.4.0: subir la versión a 3.5.0 en una rama aparte y seguir el proceso de siempre. Aquí no se ha subido el número.

## 7. Vuelta atrás

- **Web:** revertir la fusión en `web`. Un combate a medias guardado se queda sin usar y ese día cuenta como abandonado.
- **Worker:** `npx wrangler rollback <id apuntado> --name hortelanos-daily-ranking`. La 0012 se queda puesta.
- **Datos, último recurso:** `npx wrangler d1 time-travel restore hortelanos-daily-ranking --bookmark=<bookmark apuntado>`. Borra
  todo lo ocurrido desde la copia, también las victorias nuevas.

## A partir de ahora

Cada ROM nueva necesita su línea en `runner/resume-roms.json`. Sin ella ese daily funciona, pero sin combate a medias; una prueba avisa.

## Verlo antes con datos inventados

`npm run probar:marcador` desde la raíz. No toca el ranking real y explica dónde mirar cada cosa.

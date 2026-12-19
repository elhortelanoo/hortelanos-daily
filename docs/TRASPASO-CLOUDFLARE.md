# Traspaso del ranking a la cuenta de Cloudflare de elhortelanoo

**Objetivo:** que el servidor del ranking (Worker + base D1) pase a la cuenta de Cloudflare de **elhortelanoo**. Así puede desplegar, migrar y administrar sin pedir cada cambio a Unai. Hay que copiar los datos actuales y dejar el servicio funcionando sin cortes para los jugadores.

Estado: **propuesta, no ejecutada**. Datos comprobados el 19-12-2026.

---

## 1. Qué hay hoy

| Pieza | Valor |
|---|---|
| Cuenta de Cloudflare | la de Unai (plan **Workers Free**) |
| Worker | `hortelanos-daily-ranking` |
| URL pública | `https://hortelanos-daily-ranking.hortelanos-daily.workers.dev` (`hortelanos-daily` es el subdominio `workers.dev` **de la cuenta de Unai**) |
| Base D1 | `hortelanos-daily-ranking`, id `eca9b63a-3714-4c58-bf0e-9c478dc6d8c8`, región WEUR, unos 280 kB |
| Migraciones | 0001–0009 aplicadas. La 0010 (`rival_variant`) está fusionada en `web` y falta desplegarla |
| Secretos | `EVENT_WEBHOOK` (aviso de Discord del evento de Cintia, ahora al Discord de Unai). No hay `SUBMIT_SECRET` |
| Variables | ninguna; `ALLOWED_ORIGINS` vale `*` por defecto |

Quién llama a esa URL:

- **El launcher.** `shared/ranking-config.json` → `apiUrl` **va dentro del instalable** (`scripts/prepare-desktop-www.mjs` copia `shared/`). Un launcher instalado sigue llamando a la URL antigua hasta que se actualiza.
- **La web** (GitHub Pages, rama `web`), que lee el mismo fichero. Cambia en cuanto se publica.

## 2. Por qué no basta con «mover» el Worker

- Cloudflare **no transfiere** Workers ni bases D1 de una cuenta a otra. Hay que crearlos en la cuenta nueva y copiar los datos.
- El subdominio `workers.dev` es de cada cuenta, así que **la URL cambia**: pasa a ser `https://hortelanos-daily-ranking.<subdominio-de-elhortelanoo>.workers.dev`.
- Como los launchers instalados llevan la URL antigua, durante la transición la cuenta de Unai mantiene en esa URL un **Worker de reenvío** muy pequeño. Este Worker manda cada petición al Worker nuevo, no tiene base de datos y no hace falta tocarlo.

> Si solo se quisiera que elhortelanoo pudiera desplegar, sin cambiar de dueño, bastaría con invitarle como miembro de la cuenta de Unai (Manage Account → Members). Este documento cubre el traspaso completo, que es lo que se ha pedido.

## 3. Plan por fases

**Unai** = dueño de la cuenta actual. **Hortelano** = elhortelanoo, dueño de la cuenta nueva.

### Fase 0: cambio de código previo (una PR, antes del día del cambio)

**Problema:** al pasar por el reenvío, todas las peticiones de los launchers antiguos llegarían al Worker nuevo desde la misma IP, la del Worker de reenvío. El límite actual es de **10 POST por minuto e IP** (`RATE.postPerIp` en `src/index.js`), así que se rechazarían victorias con `429`.

**Cambio:** `clientIp()` acepta la IP real que envía el reenvío, **solo** si llega con el secreto compartido `PROXY_SECRET`:

```js
// services/ranking-api/src/index.js — clientIp pasa a recibir env (9 llamadas: clientIp(request) → clientIp(request, env))
function clientIp(request, env) {
  const secret = env?.PROXY_SECRET;
  if (secret && request.headers.get('x-hortelano-proxy') === secret) {
    const forwarded = request.headers.get('x-hortelano-client-ip');
    if (forwarded) return forwarded;
  }
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}
```

Necesita un test: sin el secreto, o con un secreto incorrecto, se sigue usando `cf-connecting-ip`. Sin `PROXY_SECRET` configurado, el Worker funciona exactamente igual que ahora.

En la misma PR se añade el Worker de reenvío en `services/ranking-proxy/`:

```js
// services/ranking-proxy/src/index.js
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const target = new URL(url.pathname + url.search, env.TARGET);
    const headers = new Headers(request.headers);
    headers.set('x-hortelano-client-ip', request.headers.get('cf-connecting-ip') || '');
    headers.set('x-hortelano-proxy', env.PROXY_SECRET);
    const hasBody = !['GET', 'HEAD'].includes(request.method);
    return fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      redirect: 'manual',
    });
  },
};
```

```toml
# services/ranking-proxy/wrangler.toml — se despliega en la cuenta de UNAI, con el MISMO nombre
name = "hortelanos-daily-ranking"
main = "src/index.js"
compatibility_date = "2025-11-01"
# Por si Cloudflare bloquea el fetch entre URLs *.workers.dev (error 1042); el ensayo de la fase 1 lo confirma.
compatibility_flags = ["global_fetch_strictly_public"]
workers_dev = true
preview_urls = false

[vars]
TARGET = "https://hortelanos-daily-ranking.<subdominio-de-elhortelanoo>.workers.dev"
# PROXY_SECRET: con `wrangler secret put PROXY_SECRET`, nunca aquí.
```

### Fase 1: Hortelano prepara su cuenta (sin tráfico todavía)

1. Crear la cuenta de Cloudflare, gratis, y **activar la verificación en dos pasos**. **No activar Workers Paid.**
2. En Workers & Pages, elegir el subdominio `workers.dev` de la cuenta. De ahí sale la URL nueva.
3. En su ordenador, desde `services/ranking-api`:
   ```sh
   npm ci
   npx wrangler login          # con SU cuenta
   npx wrangler whoami         # anota el Account ID
   npx wrangler d1 create hortelanos-daily-ranking --location weur   # anota el database_id nuevo
   ```
4. En una rama, poner en `services/ranking-api/wrangler.toml` el `database_id` nuevo y el **`account_id`** de su cuenta. Con `account_id` fijado, nadie despliega por error en otra cuenta.
5. **No** ejecutar `npm run db:migrate:remote` todavía: la base tiene que estar **vacía** para importar.
6. Secretos del Worker nuevo:
   ```sh
   npx wrangler secret put EVENT_WEBHOOK    # webhook de SU Discord (opcional)
   npx wrangler secret put PROXY_SECRET     # valor aleatorio: openssl rand -hex 32
   ```
   El `PROXY_SECRET` se pasa a Unai por un canal privado, nunca en el repo ni en un canal público.
7. `npm run deploy` y comprobar `curl https://hortelanos-daily-ranking.<sub>.workers.dev/health`. `/health` no usa la base; el resto dará `503` hasta importar, y nadie llama todavía a esa URL.
8. **Ensayo del reenvío** (Unai): desplegar `services/ranking-proxy` con otro nombre (`name = "hortelanos-daily-ranking-ensayo"`) y comprobar que su `/health` responde lo mismo. Con `npx wrangler tail` en la cuenta de Hortelano se ve que llega la IP real. Después, borrar el ensayo con `npx wrangler delete --name hortelanos-daily-ranking-ensayo`.

### Fase 2: día del cambio (los dos a la vez, unos 15 minutos, en un momento tranquilo)

1. **Unai** se asegura de que la versión desplegada es la de `web` (con la 0010 aplicada), anota la versión activa (`npx wrangler deployments list`) y exporta la base:
   ```sh
   npx wrangler d1 time-travel info hortelanos-daily-ranking      # anota el bookmark (punto de restauración)
   npx wrangler d1 export hortelanos-daily-ranking --remote --output traspaso.sql
   ```
   Pasa `traspaso.sql` a Hortelano **por un canal privado**: contiene los `device_id`, que funcionan como contraseña de cada identidad. Si la descarga falla con `fetch failed` (en la red de Unai un proxy intercepta el TLS de R2), repetirla desde otra red; el bookmark permite restaurar igualmente.
2. **Hortelano** importa en su base vacía y comprueba:
   ```sh
   npx wrangler d1 execute hortelanos-daily-ranking --remote --file traspaso.sql
   npx wrangler d1 migrations list hortelanos-daily-ranking --remote    # debe decir "No migrations to apply"
   npx wrangler d1 execute hortelanos-daily-ranking --remote --command \
     "SELECT (SELECT COUNT(*) FROM daily_wins) wins, (SELECT COUNT(*) FROM device_identities) ids, (SELECT COUNT(*) FROM device_avatars) fotos"
   ```
   El export completo trae el esquema, los índices y la tabla `d1_migrations`. Probado en local: una base vacía queda con las 10 tablas, los 17 índices y sin migraciones pendientes. Los recuentos tienen que coincidir con los de la base de Unai.
3. **Hortelano** comprueba la URL nueva con GET (sin victorias de prueba): `/health`, `/ranking?game=<g>&date=<hoy>` con 200 en los cuatro juegos, `/ranking/all?game=dailygold` y `/stats/today`.
4. **Unai** despliega el reenvío **con el nombre real**. Sustituye al Worker del ranking en su cuenta; la base antigua queda intacta como copia:
   ```sh
   cd services/ranking-proxy
   npx wrangler secret put PROXY_SECRET     # el mismo valor que en la cuenta nueva
   npx wrangler deploy
   ```
5. **Los dos** comprueban que la URL antigua devuelve lo mismo que la nueva (`/health` y `/ranking` de hoy).
6. **Hortelano** vuelve a comparar los recuentos con la base antigua. Si entre el export y el reenvío entró alguna victoria o identidad en la base antigua, Unai la busca (`SELECT * FROM daily_wins WHERE won_at > '<hora del export>'`) y se copia a mano en la nueva.

### Fase 3: launcher y web apuntan a la URL nueva

Una PR con:

- `shared/ranking-config.json` y `shared/ranking-config.example.json` → `apiUrl` nueva;
- `services/ranking-api/wrangler.toml` con el `database_id` y el `account_id` nuevos (fase 1);
- docs: `services/ranking-api/README.md` y el runbook de `docs/RANKING-SERVIDOR-FUNCIONES.md` (habla de la «cuenta propietaria», que pasa a ser la de elhortelanoo); `docs/PENDIENTE-CLOUDFLARE-STEVEN.md` ya está resuelto y se puede borrar.

Al fusionarla se publica la web, y después **una versión nueva del launcher**. A medida que los jugadores se actualizan, dejan de pasar por el reenvío.

### Fase 4: cierre

- Unai mira el tráfico del reenvío (Workers → `hortelanos-daily-ranking` → Metrics). Cuando lleve unas dos semanas casi a cero, o en la fecha que se acuerde, lo borra con `npx wrangler delete --name hortelanos-daily-ranking`.
- Unai conserva la base antigua un mes más como copia y después la borra con `npx wrangler d1 delete hortelanos-daily-ranking`.
- Hortelano puede borrar el secreto `PROXY_SECRET` (`npx wrangler secret delete PROXY_SECRET`). Sin él, el Worker vuelve a usar solo `cf-connecting-ip`.

## 4. Si algo sale mal

- **Antes de la fase 2, paso 4:** los jugadores siguen en el sistema de siempre. Basta con no seguir.
- **Después del reenvío:** Unai ejecuta `npx wrangler rollback <versión anotada en la fase 2, paso 1> --name hortelanos-daily-ranking`. La URL antigua vuelve a servir el Worker real con la base antigua. Si en ese rato entraron victorias en la base nueva, se copian de vuelta a mano (son pocas).
- **La importación falla a medias:** Hortelano borra la base nueva (`npx wrangler d1 delete`), la crea otra vez, actualiza el `database_id` y repite la fase 2 desde el paso 2.

## 5. Reglas para mantener el servidor (Hortelano)

1. **Plan Free siempre.** Si se agota el cupo diario, las peticiones fallan pero **no se cobra**. No activar Workers Paid.
2. **Orden de cada despliegue**, sin saltarse ningún paso:
   `npm test` → copia (`d1 export` y `d1 time-travel info`) → anotar la versión activa (`deployments list`) → `npm run db:migrate:remote` → `npm run deploy` → comprobar con GET.
   **La migración va antes del Worker.** El Worker nuevo puede depender de una columna nueva; por ejemplo, sin la 0010 `POST /win` da `503`.
3. **Volver atrás:** `npx wrangler rollback <versión anterior> --name hortelanos-daily-ranking`. Las migraciones solo añaden tablas y columnas: no hace falta deshacerlas.
4. **Nada de victorias de prueba en producción.** Para probar, en local: `npm run db:migrate:local`, `npx wrangler dev --local --port 8799` y `npm run smoke:local -- http://127.0.0.1:8799`.
5. **Las copias contienen `device_id`**: guardarlas fuera del repo y no compartirlas por canales públicos.
6. **Los secretos, solo con `wrangler secret put`**, nunca en `wrangler.toml` ni en commits. Si algún día se despliega desde GitHub Actions, hay que crear un API token con permisos mínimos (Workers Scripts: Edit y D1: Edit en su cuenta) y guardarlo como secreto del repo.
7. **Administración:** liberar un @ (`npm run admin:release-handle`) y las encuestas (`npm run admin:poll-*` con `--remote`) usan su sesión de wrangler. Detalles en `services/ranking-api/README.md`.
8. **Si cambia la ROM de Cintia** (`DAILYMAX_SPECIAL_ODDS`), hay que cambiar `CINTIA_SPECIAL_ODDS` en `services/ranking-api/src/seed.js`.
9. **Recomendado a medio plazo:** un dominio propio en Cloudflare (por ejemplo `api.<dominio>`) como *Custom Domain* del Worker. Así la URL deja de depender de la cuenta, y otro cambio de dueño no obligaría a sacar un launcher nuevo ni a mantener un reenvío.

## 6. Resumen de tareas

| # | Quién | Qué |
|---|---|---|
| 0 | cualquiera (PR) | `clientIp` con `PROXY_SECRET`, `services/ranking-proxy/` y test |
| 1 | Hortelano | cuenta, 2FA, subdominio, D1 vacía, `wrangler.toml`, secretos, deploy (solo `/health`) |
| 1.8 | Unai | ensayo del reenvío con otro nombre |
| 2.1 | Unai | bookmark de Time Travel y export; pasar el fichero en privado |
| 2.2–2.3 | Hortelano | importar, recuentos y GET |
| 2.4–2.6 | Unai + Hortelano | reenvío con el nombre real, comprobar y comparar recuentos |
| 3 | Hortelano (PR) | `apiUrl` nueva, web y launcher nuevo |
| 4 | Unai | borrar el reenvío y, un mes después, la base antigua |

> Fuera de este documento: el autoactualizador del launcher todavía busca las versiones en `github.com/unaisdev/hortelanos-daily` (`src-tauri/tauri.conf.json` → `plugins.updater.endpoints`), y la clave de firma de las actualizaciones es la de Unai. Si también se quiere que Hortelano publique launchers sin depender de Unai, es otro traspaso, con su propio plan.

# Estudio para después de la 3.3.0

Solo estudio: no se ha programado nada de esto. Los costes son estimaciones de trabajo (**bajo**: un cambio pequeño; **medio**: una PR normal; **alto**: varias PRs o tocar ROM y servidor a la vez). Lo que no se ha podido comprobar está dicho en cada punto.

## Resumen

| Idea | Qué toca | Coste | Recomendación |
|---|---|---|---|
| Ranking por rapidez | Solo lanzador | Bajo | **Hacer ya**: el servidor está listo |
| Primer ganador del día | Solo lanzador | Bajo | **Hacer ya** |
| Pasar el @ a otro dispositivo | Solo lanzador | Medio | **Hacer ya**: es lo que más dolor evita |
| Marcador del día | Solo lanzador | Bajo | **Hacer ya** en versión simple |
| Votaciones | Solo lanzador | Medio | Hacer cuando haya algo que votar |
| Tú contra Horte | Solo lanzador (1.ª versión) | Medio | Hacer después de rapidez |
| Buscar perfiles por @ | Lanzador; servidor si se quiere autocompletar o dar de baja | Bajo | Hacer con @ exacto, decidiendo antes las bajas |
| Intentos ilimitados | Solo lanzador | Medio | Hacer como modo libre, sin ROM nueva |
| Tipos en los logros | Lanzador y tabla generada | Bajo-medio | Siguiente tanda de logros |
| Medir botones | Lanzador y servidor | Medio | Hacer, con contadores por día y sin identificador |
| ROMs en inglés | Rooms, packs y lanzador | Alto | Esperar a ver cuánta gente usa el inglés |
| Ligas | Servidor y lanzador | Alto | Lo último, y con las reglas claras antes |

Lo primero que haría: **rapidez, primer ganador y pasar el @**. Las tres están hechas en el servidor y no se ven en ningún sitio.

---

## 1. Lo que ya está en el servidor y falta en el lanzador

Según `docs/RANKING-SERVIDOR-FUNCIONES.md`, producción tiene las migraciones 0001 a 0010. No he consultado producción; lo que falta sale de buscar en `shared/`, `shell/` y `runner/`.

### Ranking por rapidez
- **Hecho:** el lanzador ya manda los turnos y los Pokémon en pie de cada victoria, siempre que los pueda leer. El servidor ordena con `sort=turns`, en el ranking del día y en el histórico.
- **Falta:** la pestaña «Más rápidos» y enseñar los turnos. Las victorias sin turnos salen al final de la lista del día con «—», y en la histórica no salen.
- **Riesgo:** los turnos los dice el cliente, así que se pueden falsear con valores creíbles. Vale para picarse, no para dar premios.
- **Ojo:** «rapidez» son turnos, no minutos. El botón x2 no da ventaja.

### Primer ganador
- **Hecho:** `first_of_day` en cada entrada del ranking y `first_ever` por juego.
- **Falta:** un icono junto al nombre y, si se quiere, una línea con el primero de la historia de cada daily.
- **Riesgo:** ninguno serio. Premia a quien juega a medianoche; conviene que sea un detalle y no un logro.
- **Ojo:** el servidor lo marca sobre las 100 filas que devuelve. Hay que tomarlo de la lista ordenada por hora, porque en la de rapidez podría salir otro si hay más de 100 victorias.

### Pasar el @ a otro dispositivo
- **Hecho:** código de un solo uso de 10 caracteres que caduca a los 10 minutos. Mueve @, victorias, insignias y foto, con sus límites y errores.
- **Falta:** las dos pantallas («Generar código» y «Tengo un código»), la cuenta atrás y los textos de error. `identity_transferred` todavía sale como error genérico.
- **Riesgos:** el dispositivo antiguo pierde el @, y hay que decirlo antes. El nuevo tiene que estar limpio: si allí ya se registró un @, aunque sea sin ganar, no se puede usar, y hoy no hay forma de vaciarlo.
- **Lo que hay que arreglar a la vez:** el dispositivo antiguo sigue recordando el @, y sus victorias se rechazarían sin aviso. Al pasar el @ hay que borrarlo allí y decirlo.
- **Límites:** 3 códigos al día, y cuenta como un cambio de @.
- **No mueve** el historial local (Hall of Fame, Pokédex, logros). Eso sigue yendo por Exportar e Importar, así que las dos cosas deberían estar juntas en la misma pantalla.

### Votaciones
- **Hecho:** un voto por dispositivo y por @, y cierre automático. Se crean con `npm run admin:poll-create`, que sin `--remote` va a la base de pruebas local.
- **Ojo:** se enseña la última encuesta abierta, pero nada impide abrir dos a la vez. No hay que solapar fechas.
- **Falta:** la tarjeta para votar y ver resultados, y recordar tu voto.
- **Riesgos:** hace falta @ para votar, y se puede votar de más con otro dispositivo o navegador y otro @. Es orientativo.

---

## 2. Marcador del día, Tú contra Horte y ligas

### Marcador del día
- **Qué es:** «Hoy, 34 victorias de 20 jugadores en el ranking: 12 a Red, 9 a Gold…». Son dos cifras distintas: quien gana los cuatro dailies suma cuatro victorias.
- **Hace falta:** solo pintarlo. `GET /stats/today` ya da las victorias por daily y los jugadores distintos. Hay que mandarle siempre la fecha: sin ella usa el día UTC, y el lanzador, el local.
- **Límite:** solo cuenta a quien ha puesto @. Hay que escribir «en el ranking» y no «jugadores».
- **No se puede** dar el porcentaje de gente que gana: el servidor no sabe quién lo intenta, y contarlo sería contar derrotas.
- **Recomendación:** hacerlo, con el dato en caché un minuto, como ya lo sirve el servidor.

### Tú contra Horte
- **Qué es:** tus victorias, racha y turnos frente a los de @elhortelanoo, del día y en total.
- **Primera versión, sin servidor:** pedir `/player/elhortelanoo` y comparar con tu perfil. Los turnos del día salen de la lista del ranking, que se corta en 100 victorias; los tuyos pueden salir del historial local.
- **Límite:** el perfil no trae turnos por victoria. Para «quién lo hizo en menos turnos esta semana» habría que añadir `turns` a `/player`, que es un cambio pequeño y compatible.
- **Riesgo:** si un día no juegas tú, el marcador se queda cojo. Conviene enseñar solo los días en que ganasteis los dos y decir «Horte aún no ha ganado hoy», que no es una derrota.
- **Recomendación:** empezar por la versión sin servidor.

### Ligas
- **Qué es:** grupos que compiten por semanas o meses.
- **Hace falta en el servidor:** tablas de ligas y miembros, un código para unirse, puntuación, cierre de temporada y expulsar o salir. En el lanzador, pantallas para todo eso.
- **Decisiones que faltan:** qué puntúa (días ganados o turnos), cuánto dura, si son privadas o automáticas y qué pasa al cambiar de @.
- **Riesgos:** sin cuentas de verdad, hacer trampas es fácil. También hay que moderar los nombres.
- **Coste en el plan gratis:** D1 da 5 millones de filas leídas y 100.000 escritas al día. Las ligas pequeñas caben. Una clasificación global recalculada en cada visita, no: habría que guardar resúmenes.
- **Recomendación:** antes, una prueba barata sin tablas nuevas: un «ranking del mes» calculado con las victorias que ya se guardan. Pide una ruta nueva en el servidor, con el resultado en caché para no leer el mes entero en cada visita. Si la gente lo mira, entonces ligas privadas con código.

---

## 3. Perfiles buscables por @

- **Hecho:** `/player/<@>` y la ficha que se abre desde el ranking.
- **Falta:** una casilla para escribir el @ y un enlace para compartir la ficha.
- **Con @ exacto** no hay que tocar el servidor. El servidor responde lo mismo si el @ no existe que si aún no ha ganado, así que el texto debe decir «no existe o todavía no ha ganado».
- **Con autocompletar** hace falta una ruta nueva que busque por el principio del @, con un mínimo de 3 letras y como mucho 10 resultados. Facilita copiar la lista entera de jugadores.
- **Privacidad:** son @ de Instagram que la gente puso para salir en una lista. Buscarlos los hace más visibles, así que hay que avisarlo al registrarse y dar una forma de borrarse. Hoy no hay ninguna: solo se puede a mano en la base de datos. Cambiarse de @ no borra nada, mueve las victorias y bloquea el @ antiguo.
- **Suplantación:** nadie demuestra que el @ sea suyo. Cuanto más visibles sean los perfiles, más importa.
- **Recomendación:** @ exacto y sin autocompletar. Antes, decidir cómo se da de baja alguien (coste medio: borrar en varias tablas y comprobar quién lo pide).

---

## 4. Intentos ilimitados

- **Qué hay:** la práctica ya arranca el combate con cualquier semilla, no gasta el intento y no guarda nada. Hoy solo se llega desde «Equipos pasados».
- **Opción A, modo libre en el lanzador:** un botón «Combate libre» que elige una semilla al azar, con «Otro equipo» y «Repetir». Sin ROM ni pack nuevos, y vale para los 4 dailies y los que vengan.
- **Opción B, room aparte:** pack, manifiesto y tarjeta propios. Coste alto. Solo compensa si cambian las reglas, por ejemplo una torre de combates seguidos.
- **Riesgos:** quita valor al intento diario si se confunde con él, así que debe verse distinto y no contar para nada. La semilla al azar no puede coincidir con la de hoy ni con la de un día futuro, o se podría ensayar el daily.
- **Recomendación:** opción A, disponible después de jugar el daily de hoy.

---

## 5. ROMs en inglés sin cambiar los equipos del día

- **Por qué es posible:** el motor (`pokeemerald-expansion`) es inglés de origen, y el español se aplica encima al compilar (`engine/locale/es`). El equipo sale de la semilla, las reglas de `room.json` y los datos de cada especie; el generador no mira ningún texto.
- **Qué hace falta en hortelanos-rooms:**
  1. Un idioma por compilación, con su carpeta. Hoy el español se da por hecho en los scripts, los textos propios y la comprobación de textos.
  2. Traducir lo nuestro: diálogos, rivales y menús.
  3. Pasar el **banco dorado completo** con la ROM inglesa y exigir los mismos equipos: 365 fechas en los dos modos. Es la prueba de que no cambian. El banco no guarda si un Pokémon es shiny, así que eso se comprueba aparte.
- **Qué hace falta en packs y lanzador:** elegir entre dos ROMs por daily, cada una con su SHA-256, sus direcciones de memoria y sus nombres. Se puede hacer con dos packs por versión o con un pack con dos ROMs; lo segundo pide cambiar el esquema v2.
- **Riesgos:**
  - Las direcciones pueden cambiar. Si se leen mal, se pierden equipo, turnos o resultado sin que se note.
  - Se duplican compilar, probar y publicar en cada versión.
  - Alguien podría cambiar de idioma con un combate a medias.
- **Recomendación:** esperar. Con la interfaz en inglés de esta versión se puede medir cuánta gente la usa. Si compensa, empezar por un solo daily y con dos packs, que no toca el esquema del pack. Los dos tendrían que compartir el id del juego, o contarían como dailies distintos en el historial y el ranking, y el catálogo tendría que saber elegir por idioma.
- **Sin comprobar:** no he compilado ninguna ROM en inglés.

---

## 6. Medir qué botones se usan, sin cookies

- **Qué hay:** nada en `web`. La rama antigua `analiticas-y-errores` (Unai) usaba Sentry con un identificador por instalación guardado en el navegador. No la recomiendo: legalmente ese identificador se parece mucho a una cookie.
- **Propuesta:** contadores agregados. El lanzador manda «`x2` pulsado, versión 3.3.0, web», sin identificador, sin @ y sin guardar nada en el navegador. El servidor suma por día y botón, y no guarda la IP.
- **Dónde guardarlo:**

| | D1 (la base actual) | Workers Analytics Engine |
|---|---|---|
| Plan gratis | 100.000 filas escritas al día, **compartidas con las victorias** | 100.000 puntos escritos y 10.000 consultas al día |
| Duración | Lo que se quiera | 3 meses |
| Riesgo | Si se llena, dejan de guardarse victorias | No gasta escrituras de la base |

- **Recomendación:** Analytics Engine, para no gastar las escrituras de las victorias. Hay que añadirlo a la configuración del Worker y preparar una consulta para leerlo. Una lista cerrada de 10 o 15 botones y un solo envío al cerrar la página.
- **Riesgos:** cada envío gasta una de las 100.000 peticiones diarias del Worker, que comparte con el ranking: si se agotan, el ranking también deja de responder. Por eso, un solo envío por visita. Se puede inflar a mano. No dice cuántas personas son, solo cuántas pulsaciones.
- **Legal:** sin identificador ni nada guardado en el dispositivo es el caso más suave, pero no soy abogado. Conviene una línea en la página que lo cuente y un interruptor para apagarlo.
- **Fuentes:** [precios](https://developers.cloudflare.com/analytics/analytics-engine/pricing/) y [límites](https://developers.cloudflare.com/analytics/analytics-engine/limits/) de Analytics Engine, [D1](https://developers.cloudflare.com/d1/platform/pricing/) y [Workers](https://developers.cloudflare.com/workers/platform/limits/).

---

## 7. Logros con datos nuevos de la ROM

| Dato | Qué hace falta | ¿Vale para días pasados? | Coste | Recomendación |
|---|---|---|---|---|
| **Tipos** | Una tabla de tipos por especie generada desde el motor. No hay que tocar la ROM: las especies ya se guardan. | Sí | Bajo-medio | **Lo primero** |
| **Shiny en Red y Gold** | Desde los packs nuevos, los cuatro dailies escriben el mismo bloque de equipo, que ya lleva la marca de shiny. Falta contrastarlo con un shiny en Red y en Gold; como sale en uno de cada 1.365 combates, mejor forzarlo en una ROM de pruebas. El logro `shinyWin` está en la PR #40 y hoy los deja fuera a propósito. | Los días de los packs antiguos solo por cálculo, sin contrastar | Bajo | Comprobar y abrir el logro a los cuatro |
| **Cambios de Pokémon** | El motor lleva un contador de cambios, pero también sube al sacar un sustituto tras un debilitado, y quizá con los cambios del rival. Hay que probarlo en las 4 ROMs antes de prometer «ganar sin cambiar». | No | Medio | Segunda tanda |
| **Especies del rival** | Nada nuevo en la ROM: en Steven y Cintia ya se guarda la variante de cada día, y en Red y Gold siempre es el mismo equipo. Falta la tabla de Red y Gold y los logros. | Sí, los días con la variante guardada | Bajo-medio | Esperar a que haya más rivales |

- **Tipos, ojo con las generaciones:** la tabla tiene que ser la de la generación de cada daily. El tipo Hada no existe ni en 3.ª ni en 4.ª, así que Gardevoir es solo Psíquico.
- **Ideas:** ganar con los 17 tipos (colección), un equipo con 6 tipos distintos y ganar sin cambiar de Pokémon.
- **Riesgo común:** una clave de logro publicada no se puede cambiar. Lo que no sirva para días pasados debe decir desde cuándo cuenta, para que nadie crea que ha perdido algo.

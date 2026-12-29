# Noche 3.3.0

Nada está fusionado ni publicado en la web oficial: todo son ramas y PRs en borrador.

**Para probarla:** https://la-hortehuerta.github.io/hortelanos-daily-pruebas/ lleva la #42 completa. No registres ahí un @: esa web usa el ranking de verdad.

## Tras la revisión de Javier (29/12/2026)

- **Umbrales (#40):** `itemsWon` 15/30/40, `movesWon` 100/200/300 y `monthWins` 15/40/75. El resto de la tabla, aprobada. Un test nuevo falla si `itemsWon` pide más objetos de los que salen; son 43, sacados de las reglas de las rooms con `scripts/gen-battle-items.mjs`.
- **Variocolor (#38):** fuera del paste, de la pantalla y de los datos, en todos los equipos.
- Los dos cambios están en `integracion-3.3.0` y en la #42.

### Combates enteros a x2 sobre la #42

Los PS finales se compararon con la RAM en el momento de ganar. Turnos y Pokémon en pie coinciden en el historial, el envío al ranking (falso, en local) y la tarjeta. El robot juega con ventaja (el rival a 1 PS), así que prueba el guardado, no la dificultad.

| Daily | Resultado | Turnos | En pie |
|---|---|---|---|
| Red | victoria | 9 | 5/6 |
| Steven | victoria | 9 | 5/6 |
| Cintia | victoria | 15 | 4/6 |

### Compañero de STEVEN: diagnóstico, sin arreglar

**Sí, un día puede quedarse sin compañero, aunque en condiciones normales no pasa.**

- **Causa:** el combate empieza con 3 Pokémon de STEVEN y 3 del compañero. Al acabar la presentación, la ROM copia los 3 del compañero al equipo de STEVEN y no borra los originales (`HoL_MergeOpponentTeams`). Desde ahí se leen 6+3, que no coincide con ninguna variante.
- **Margen medido:** la lectura buena dura de 14 a 16 s a x1 y de 7,5 a 8,3 s a x2, con AURA y con BLASCO. La app lee en cuanto empieza el combate y normalmente acierta a la primera.
- **Cuándo falla:** si esa lectura llega tarde. Se reprodujo a x2 retrasando 9 s la descarga de `symbols.json`, como en una conexión muy lenta: el equipo propio se guarda y el compañero no. El x2 deja la mitad de margen.
- **El reintento al acabar no lo salva:** al ganar, la ROM ya ha vaciado los equipos rivales. Con Cintia tampoco sirve, pero su lectura vale durante todo el combate.
- **Efecto:** ese día sale sin sello y no suma para «Todos los caminos», «Coleccionista de sellos» ni «Viejos conocidos». La victoria, la racha, los turnos y la vida se guardan bien.
- **Arreglo propuesto:** si el primer equipo tiene 6 y los 3 últimos son los del segundo, contar solo el primero. Y tener los símbolos cargados antes de empezar. Los días ya perdidos se podrían recuperar, porque el compañero depende de la semilla del día.

## Informe

### Qué está listo

| Orden | PR | Qué trae |
|---|---|---|
| 1 | [#37](https://github.com/elhortelanoo/hortelanos-daily/pull/37) | Botón x2 |
| 2 | [#38](https://github.com/elhortelanoo/hortelanos-daily/pull/38) | Equipos posibles del rival, con «Copiar paste» |
| 3 | [#39](https://github.com/elhortelanoo/hortelanos-daily/pull/39) | Tarjeta: «Copiar imagen», turnos y «6/6 en pie» |
| 4 | [#40](https://github.com/elhortelanoo/hortelanos-daily/pull/40) | 13 familias de logros nuevas, con la tabla ya aprobada |
| 5 | [#41](https://github.com/elhortelanoo/hortelanos-daily/pull/41) | Estadísticas personales |
| 6 | [#42](https://github.com/elhortelanoo/hortelanos-daily/pull/42) | Español e inglés |
| Cuando quieras | [#43](https://github.com/elhortelanoo/hortelanos-daily/pull/43) | Estudio, solo un documento |

Cada PR la revisó alguien que no había visto el trabajo, y lo que encontró de peso está corregido.

### Cómo fusionar

**Ojo: fusionar en `web` es publicar.** La página se sirve desde esa rama, así que cada fusión sale al momento para todo el mundo. Prueba antes en el móvil. Desde que se publiquen los logros, sus claves quedan fijas.

- **Todo de una vez, lo más fácil:** cambia la base de la #42 a `web` y fusiona solo esa. Ya lleva dentro las otras cinco y no da conflictos. Después se cierran las #37 a #41.
- **De una en una:** en el orden de la tabla. Solo choca `package.json`, en la #38 y en la #41, porque cada PR añade su test en la misma línea: hay que quedarse con todos. Al final, cambia la base de la #42 a `web`; si choca algo, vale siempre su versión.
- **Con squash** en la #40 y en la #42, y con un mensaje corto escrito por ti en vez de la lista de commits.

### Qué no está

- **No probado en aparatos reales:** ni móviles, ni la app de escritorio. Todo es Chrome en este PC.
- **Nadie ha escuchado el sonido a x2.** Sale más agudo.
- **La versión sigue en 3.2.1.** No la he tocado.
- **En inglés queda en español:** el combate, las notas de versión, el mensaje del buzón de fallos, la insignia del ranking y los errores técnicos.

### Qué probar en el móvil

1. **x2:** pulsarlo jugando, con sonido, en vertical y en horizontal. Que no petardee y que el combate acabe bien.
2. **Tarjeta:** ganar, «Copiar imagen» y pegar en WhatsApp o Instagram. En iPhone y en Android.
3. **Equipos del rival:** abrir el desplegable antes de jugar y pegar un paste en Showdown.
4. **Logros y estadísticas** con tu historial de verdad.
5. **Inglés:** cambiar de idioma, jugar y volver. Leer los logros en inglés, que llevan bromas nuevas.
6. **Escritorio:** abrir la app, x2, copiar la tarjeta y cambiar de idioma.

### Qué decidí por ti

Lo que más conviene mirar; el resto está en «Decisiones».

- La racha de días jugados no sale en Estadísticas, porque deja contar derrotas. La Pokédex ya las enseñaba juntas: decide si se quita.
- Si el aparato no llega a x2, vuelve a x1 solo en esa partida.
- STEVEN se copia por trío, con AURA y con BLASCO.
- La línea de turnos de la tarjeta sale solo si están los dos datos.
- Los nombres y bromas en inglés.

---

## Para retomar

Cada tarea tiene su worktree en `C:\Users\Javier\orca\hortelanos-daily-330-*`:

| Tarea | Worktree | Rama | Estado |
|---|---|---|---|
| 1. Botón x2 | `-x2` | `velocidad-x2` | hecha, PR #37 en borrador |
| 2. Equipos del rival | `-equipos` | `equipos-rival` | hecha, PR #38 en borrador |
| 3. Tarjeta | `-tarjeta` | `tarjeta-copiar` | hecha, PR #39 en borrador |
| 4. Logros | `-logros` | `logros-3-3` | hecha, PR #40 en borrador |
| 5. Estadísticas | `-estadisticas` | `estadisticas` | hecha, PR #41 en borrador |
| 6. Español / inglés | `-idiomas` | `idiomas` sobre `integracion-3.3.0` | hecha, PR #42 en borrador |
| 7. Estudio | `-estudio` | `estudio-3.3.0` | hecha, PR #43 en borrador |
| Cuaderno y capturas | `-noche` | `noche-3.3.0` | sin PR, no hace falta fusionarla |
| Prueba de convivencia | `-integracion` | `integracion-3.3.0` | base de la #42 |
| Web de pruebas | `-pruebas` | `pruebas-3.3.0` (local), subida a `web-pruebas-ux` | en línea |

## Punto de partida

- `web` en `60f5880` (lanzador 3.2.1). No había nada de la 3.3.0 en ninguna rama ni worktree: se empieza de cero.
- Las suites web (`npm run test:web`) pasan en `web` antes de tocar nada.

## Convivencia de las tareas 1 a 5

- `integracion-3.3.0` junta las cinco ramas y pasa 54 de 54 suites. Solo choca `package.json`, porque cada PR añade su test en la misma línea: basta con quedarse con todos.
- Combate completo de Gold a x2 en esa rama, con un Pokémon debilitado: 9 turnos y 5/6 en pie en el historial, en el envío al ranking (falso, en local) y en la tarjeta. Red, Steven y Cintia se completaron después, sobre la #42 (tabla de arriba).

## Decisiones

- **x2:** se usa el avance rápido del propio emulador, limitado a 2×, en vez de tocar el núcleo. Medido con los ciclos de la GBA: 1,99–2,00×, también con la CPU a un cuarto.
- **Paste del rival:** sin cabecera `=== [gen3] … ===`, porque al importar un solo equipo Showdown la tomaría por un Pokémon. La generación se dice junto al botón y al copiar.

- **x2, si el dispositivo no llega:** por debajo de 1,4× durante 4 segundos vuelve a x1 solo en esa partida y lo avisa. La elección guardada no cambia.
- **x2, sonido:** se remuestrea para que no petardee, así que suena más agudo. Nadie lo ha escuchado todavía.
- **Sexo de STEVEN, AURA y BLASCO:** la ROM lo sortea en cada partida, así que no se enseña ni va en el paste. En los demás sí.
- **Si cambian los equipos en un pack nuevo** hay que volver a pasar `gen-rival-teams` y `verify-rival-teams`. Mientras no se haga, la app sigue enseñando los de antes y el test lo avisa sin fallar, para no bloquear la publicación de packs. Se podría llevar dentro del pack más adelante.
- **STEVEN se copia por trío** (con AURA y con BLASCO), porque sus seis Pokémon nunca salen juntos y hay dos repetidos.
- **Tarjeta:** los turnos y «6/6 en pie» van en una línea bajo la racha. Si falta cualquiera de los dos datos no sale la línea y la tarjeta es idéntica a la de antes.
- **Logros, tabla aparte:** las pruebas antiguas fijan la lista exacta de logros. Para no tocarlas, los nuevos van en `ACHIEVEMENTS_33` y la pantalla usa la suma de las dos tablas. Si prefieres una sola, hay que cambiar tres pruebas, y eso lo decides tú.
- **Logros, umbrales:** aprobados por Javier el 29/12/2026, con `itemsWon`, `movesWon` y `monthWins` cambiados. Después de publicar quedan fijos.
- **Estadísticas, dónde:** una cuarta vista en la ventana del Hall of Fame, con todos los dailies juntos y el de la pestaña debajo.
- **Estadísticas, días jugados:** la racha de días jugados no sale, porque al lado de la de victorias deja contar derrotas. La Pokédex ya enseña las dos juntas desde antes; no lo he tocado, decide tú.
- **Idiomas, base de la PR:** va contra `integracion-3.3.0` para que solo se vean los idiomas. Cuando las otras cinco estén en `web`, se cambia la base a `web`.
- **Idiomas, qué sigue en español:** el combate, las notas de versión de GitHub, el mensaje copiado del buzón de fallos, la insignia del ranking y los errores técnicos.
- **Idiomas, al cambiar se recarga la página,** y durante una partida el selector está desactivado para no contar un abandono.
- **Estudio antes de tiempo:** lo escribí mientras se hacía la tarjeta, porque es solo un documento y no toca nada de las demás tareas.
- **`npm test` en este PC:** `verify` falla en Windows por las rutas de Python (también sin tocar nada) y los tests de Rust exigirían recompilar unos 6 GB por worktree. Esas dos partes se comprueban en la CI de cada PR; el resto, en local.

## Dudas

- **Compañero de STEVEN en el historial:** resuelta, ver el diagnóstico de arriba. Falta decidir si se arregla.
- **Título del juego en móvil vertical (ya existía, sin tocar).** Al rival se le corta la cabeza, porque el contenido no cabe en la pantalla del juego. Pasa igual en `web`.
- **Aviso «Sin conexión» en táctil (ya existía, sin tocar).** Queda por debajo de la pantalla del juego y no se ve.
- **Botón de la tarjeta tras ganar en Cintia, en móvil vertical.** Queda cortado por el borde de abajo. Tiene la misma pinta que el recorte del título: no cabe todo.

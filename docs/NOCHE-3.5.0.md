# Noche 3.5.0 · ranking, Pokédex de todos y combate a medias — estado

Rama común `version-3.5.0` (worktree `hortelanos-daily-350`), PR #65 en borrador contra `web`. **Nada publicado ni desplegado.**
Parte 1: `ranking-y-comunidad` (y `movil-350` para los fallos de móvil). Parte 2: `combate-a-medias`.

## Pasos
- [x] Ramas y PR en borrador
- [x] 1A Ranking: «Primeros» y «Más rápidos», en el menú y en el juego
- [x] 1B Pokédex: servidor (75 pruebas) y pestañas «Tú» y «Todos»
- [x] 1C Fallos de móvil (cabeza de Steven, aviso «Sin conexión», turnos con el PC lento)
- [ ] 2 Combate a medias: diseño hecho ([COMBATE-A-MEDIAS.md](COMBATE-A-MEDIAS.md), en su rama); programándose
- [x] `probar:marcador` ampliado
- [ ] Unión, pruebas en verde, revisión final, capturas y `PUBLICAR-3.5.0.md`

## Decisiones
- Los equipos salen de una tabla privada (`official_teams`) que se carga una vez desde el banco dorado: 1.460 filas y ninguna escritura por
  combate. Lo que envían los clientes no se usa, así que nadie puede colar un equipo. El banco llega hasta el 31/10/2027.
- `/stats/pokemon` enseñaba el equipo de hoy en cuanto alguien ganaba. Ahora solo hasta ayer.
- Histórico: la primera vista se llama «Victorias», porque ordena por número de victorias, no por hora.
- La pantalla de juego no tenía ranking: ahora hay un panel plegado bajo la consola que solo pide datos al abrirlo.
- Combate a medias: el azar de las cuatro ROM avanza en cada fotograma y pulsar A acelera el texto. Guardar solo la partida dejaría repetir la
  suerte; se guardan también las pulsaciones y se reproducen al volver.

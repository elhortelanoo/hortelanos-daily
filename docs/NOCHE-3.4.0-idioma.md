EN CURSO

# Noche 3.4.0: los cuatro dailies en inglés

PR del lanzador: #55 (destino `version-3.4.0`). PR de las rooms: hortelanos-rooms #13. Los dos en borrador. Nada publicado.

## Hecho y probado
- Las cuatro rooms compilan en inglés. Textos propios en `rooms/<id>/locale/en/`; lo demás es el inglés oficial del motor.
- **ROM españolas idénticas byte a byte a las publicadas** (compiladas en la CI desde la rama): Red 0.3.0, Gold 0.2.0, Steven 0.1.14 y Cintia 0.1.7.
- Banco dorado por muestra (20 fechas por modo, daily y Chill) con las cuatro ROM inglesas: mismos equipos que en español. El banco no se ha regenerado.
- IA de Red (1560 situaciones) y Gold (4392): iguales al original. Cintia: 400 equipos sin problemas y 70 de 70 pruebas de mecánicas.
- Restos de español: buscadas en cada ROM inglesa todas las cadenas de las tablas del castellano; ninguna aparece.
- El aviso «In some games, battle text is only in Spanish» sale solo si algún daily no trae ROM inglesa.

## Pendiente
- Partidas enteras en el navegador (daily y Chill, ganar y perder), sin conexión, móvil simulado y escritorio.
- Packs de ensayo definitivos y orden de publicación.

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
- Menús de antes del combate, menús del combate, ficha y los estados (SLP, PSN, BRN, FRZ, PAR, FNT) vistos en inglés en las cuatro.
- Packs preparados en local, sin publicar, con la ROM española idéntica a la publicada y `verify-pack` en verde: Red 0.3.1, Gold 0.2.1, Steven 0.1.15 y Cintia 0.1.8.
- App de escritorio (compilada aparte, con otro identificador): arranca, pide la ROM inglesa y conserva el intento al recargar y al cambiar de idioma.

## Pendiente
- Acabar la tanda de partidas enteras: Chill, sin conexión en móvil simulado, y días jugados en un idioma vistos en el otro.
- CI de las rooms.

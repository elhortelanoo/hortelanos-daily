LISTA

# Noche 3.4.0: los cuatro dailies en inglés

PR del lanzador: #55 (destino `version-3.4.0`). PR de las rooms: hortelanos-rooms #13. Los dos en borrador. Nada publicado.

## Hecho y probado
- Las cuatro rooms compilan en inglés. Textos propios en `rooms/<id>/locale/en/`; lo demás es el inglés oficial del motor.
- **ROM españolas idénticas byte a byte a las publicadas**, con el compilador de la CI: Red 0.3.0, Gold 0.2.0, Steven 0.1.14 y Cintia 0.1.7.
- Mismos equipos: banco dorado por muestra (20 fechas por modo, daily y Chill) con las cuatro ROM inglesas. El banco no se ha regenerado.
- IA de Red (1560 situaciones) y Gold (4392) igual a la original. Cintia: 400 equipos sin problemas y 70 de 70 pruebas de mecánicas.
- Combates enteros en el navegador, en inglés, ganando y perdiendo, en daily y en Chill, en las cuatro. Steven, con sus dos compañeros. Turnos, tarjeta, historial, sprites y sello del rival.
- Un día jugado en un idioma se ve bien en el otro, en los dos sentidos. Al cambiar de idioma o recargar, el intento sigue gastado; durante el combate, el selector está cerrado.
- Móvil simulado sin conexión: menú, combate entero y guardado, en las cuatro.
- App de escritorio (compilada aparte): combates enteros en inglés y en español.
- Textos: menús, combate, ficha y estados (SLP, PSN, BRN, FRZ, PAR, FNT) vistos en las cuatro; ninguna cadena de las tablas en castellano aparece en las ROM inglesas.
- El lanzador 3.3.0 sin modificar juega los cuatro packs nuevos en español.
- Los 68 archivos de tests del lanzador y la CI de los dos repos en verde, salvo «semilla común» de hortelanos-rooms: compara el esquema con el de `web` y pasará cuando la 3.4.0 llegue allí. En local, contra esta rama, pasa.

## Packs preparados en local, sin publicar

| Daily | Pack | ROM española | ROM inglesa |
|---|---|---|---|
| Red | 0.3.1 | `e1184cba…` | `03f4fc2b…` |
| Gold | 0.2.1 | `938a476e…` | `79fcda71…` |
| Steven | 0.1.15 | `67ccd3a9…` | `cc9f011f…` |
| Cintia | 0.1.8 | `6817d239…` | `42ce11cc…` |

`verify-pack` en verde en los cuatro.

## Orden para publicar
1. Fusionar #55 en `version-3.4.0` y, cuando esté todo lo demás, `version-3.4.0` en `web`.
2. En hortelanos-rooms #13, relanzar «semilla común»: tiene que ponerse en verde. Fusionar en `main`.
3. Lanzar `release-room` desde `main` para `red` 0.3.1, `gold` 0.2.1, `steven` 0.1.15 y `cintia` 0.1.8. Comprobar que los SHA-256 de las ROM son los de la tabla.
4. Probar los borradores y publicarlos.
5. Lanzar `publish-pack` para cada uno, primero con `dry_run`. Revisar y fusionar sus PR en `web`, de uno en uno.
6. Vaciar las novedades de los packs en una PR.

Entre los pasos 1 y 5 no se rompe nada: los dailies sin ROM inglesa se siguen jugando en español, con su aviso.

## Sin cambiar, ya estaba así
- Sin conexión, la tarjeta sale sin sprites y el menú enseña «Failed to fetch». Pasa igual en la 3.3.0 en español.
- El menú OPTION sale en inglés también en las ROM españolas.

## Pendiente
- Extra, no hace falta para juntar: banco dorado completo (365 fechas por modo) con las ROM inglesas, en marcha.

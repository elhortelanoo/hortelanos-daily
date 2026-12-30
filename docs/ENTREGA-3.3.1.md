# Entrega 3.3.1: «Jugar» sin espera y la tarjeta de Cintia

**Sin publicar: la etiqueta espera a que Javier confirme la fusión, y la release se queda en borrador hasta que la pruebe y lo diga.**

Lo que trae ya está publicado en la web (`web-v43` y `web-v44`). Esta entrega solo sube la versión y escribe las notas.

## Subida de versión: 3.3.0 → 3.3.1

En los mismos sitios que `docs/ENTREGA-3.3.0.md`. Notas del modal: `docs/launcher-releases/3.3.1.md`. El README enlaza ahora a la última versión, sin número.

No cambian los packs, su `minLauncherVersion`, los protocolos, el historial ni el servidor del ranking.

## Qué cambia para quien viene de la 3.3.0

- El emulador de «Equipos pasados» solo arranca al pulsar «Ver equipo», así que «Jugar» no se bloquea al entrar (#56).
- La tarjeta de Cintia del menú usa la sala sin personajes, centrada (#54). El Hall of Fame no cambia.

## Orden para publicar

1. Javier fusiona la PR de versión con la CI en verde.
2. Etiquetar `v3.3.1` en ese commit de `web`: el workflow compila y deja la release en borrador.
3. Comprobar binarios, firmas y `SHA256SUMS`.
4. Javier prueba el borrador. Con su OK, publicarlo **por id**, no con `gh release edit`.

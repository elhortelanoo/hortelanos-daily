# «Combate al azar» y menú en móvil al publicar

Rama `combate-al-azar`, desde `origin/web` (7b42476). Dos trabajos con commits separados. Sin publicar.

## Trabajo 2: el menú en móvil al publicar

**Reproducido** (`npm run test:sw-publish-browser`, con `SW_FILE=<sw.js de antes>`): se abre la versión A, se
publica la B con un módulo que exporta algo nuevo y se vuelve a abrir.

- Si todas las copias tienen la misma edad, sale la versión vieja entera: no falla, pero no se ve lo nuevo.
- Si tienen edades distintas (GitHub Pages manda `Age`), el menú no arranca:
  `badges.js does not provide an export named…`.

**Causa:** la sospecha era cierta. `sw.js` pedía «red primero» con `fetch(request)`, que se conforma con la copia
que el navegador guarda 10 minutos.

**Arreglo:** páginas, JS, CSS y JSON se piden con `cache: 'no-cache'`: se pregunta siempre y, si no han cambiado,
el servidor contesta 304. Eso solo no bastaba: al recargar en la misma pestaña, Chrome reutiliza el JS de su
memoria sin preguntar a `sw.js`, y el menú seguía roto. Por eso esas respuestas se entregan además marcadas para
comprobarse siempre (`Cache-Control: no-cache`). ROM, emulador, imágenes y fuentes, como antes. Sin `skipWaiting` y sin recargas.

**Coste** al reabrir el menú antes de 10 minutos: de 2 peticiones a 111, todas 304 y sin bajar ningún archivo.
En GitHub Pages un 304 son unos 600 bytes de cabeceras sin comprimir: como mucho unos 64 KB. Pasados los 10
minutos ya se preguntaba igual.

**Sin cubrir:**

- La primera publicación con este arreglo: el móvil aún tiene el `sw.js` viejo hasta cerrar todas las pestañas.
- Quien juega sin `sw.js`: ordenador, o la primera visita en móvil. También se reproduce ahí.
- «Atrás» justo después: Chrome puede enseñar la página anterior tal cual, entera pero de la versión vieja.
- Abrir justo mientras GitHub reparte la publicación, o con una red de más de 5 segundos por archivo (se usa la
  copia guardada de ese archivo).

## Trabajo 1: «Combate al azar»

Botón en «Equipos pasados» y, con el daily de hoy terminado, bajo el resultado. Usa el camino de la práctica
(`practiceSeed`), no es un modo y su semilla no se escribe en la dirección.

- **Semillas** (`runner/random-battle.js`): 32 bits, nunca 0, ni de un día sin cerrar, ni reservadas.
- **Final** (también en «Luchar» y `?seed=`): se cierra al leer el resultado. La ROM empieza a escribir a los
  170-195 ms, el récord sale hacia los 600 ms y «mañana» desde 1,5 s (x1). Peleando en práctica se mira cada
  50 ms en vez de 500 (x1) o 250 (x2).
- **Memoria** jugando a Red, diez combates en la misma pestaña (MB): recargando, 278 286 288 272 291 291 278 294
  294 289; sin recargar, 307 438 608 775 938 1105 1256 1478 1644 1810 (unos 165 por combate).
- Al volver, «Jugar» no se ve hasta pulsar «Volver al daily»: quien siga pulsando no empieza el daily sin querer.
- «Atrás» en móvil: tras recargar no se apila otra entrada por combate (`runner/exit-guard.js`).

**Pruebas:** `npm run test:practice` (100.000 semillas por juego) y `npm run test:random-browser` (los cuatro
dailies con el daily sin jugar, ganado, perdido y a medias). En esta última el resultado se escribe donde lo
escribe la ROM; con `-- --real` se juegan combates de verdad, con `-- --memoria` se mide la memoria y con
`SHOTS=<carpeta>` se hacen las capturas.

Capturas en `docs/combate-al-azar/`: 360, 390 y 1440 px, en español e inglés.

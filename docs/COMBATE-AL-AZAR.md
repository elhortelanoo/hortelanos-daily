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

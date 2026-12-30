# Noche 3.4.0 · marcador e intentos — estado

Rama `marcador-intentos` (worktree `C:\Users\Javier\orca\hortelanos-daily-340-marcador`), PR en borrador contra `version-3.4.0`.
Diseño y contrato: `docs/MARCADOR.md`. Nada de esto está desplegado; producción no se toca.

## Hecho
- [x] Ramas `version-3.4.0` (desde `web`, 360fa74) y `marcador-intentos`; diseño.

## Siguiente
- [ ] Paso 1: servidor
- [ ] Paso 2: leer el final del combate
- [ ] Paso 3: web y app
- [ ] Paso 4: comprobar
- [ ] Paso 5: juntarlo

## Decisiones
- `marcador-maqueta.png` no está en Descargas: se sigue el estilo del menú.
- Una victoria que llega con menos de 30 s de intento no se rechaza: el servidor pide esperar y el cliente reintenta.
- Una victoria sin @ sí cuenta como «Jugadores» en el marcador (si no, a las 2 h contaría para el rival).
- El aviso «Pon tu @ antes de pelear» sale en la pantalla del daily, al pulsar «Jugar», y sustituye a la ventana que salía desde el menú.
- El histórico va en su propia fila de contadores: leerlo sumando todos los días gastaría demasiadas filas.
- «Horte ya ha jugado» solo se dice cuando su combate ha terminado, no mientras pelea.

## Dudas

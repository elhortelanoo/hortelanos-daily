# Noche 3.3.0

Cuaderno del trabajo autónomo. Se actualiza al acabar cada tarea. Nada está fusionado ni publicado: todo son ramas y PRs en borrador contra `web`.

## Para retomar

Cada tarea tiene su worktree en `C:\Users\Javier\orca\hortelanos-daily-330-*`:

| Tarea | Worktree | Rama | Estado |
|---|---|---|---|
| 1. Botón x2 | `-x2` | `velocidad-x2` | en marcha |
| 2. Equipos del rival | `-equipos` | `equipos-rival` | sin empezar |
| 3. Tarjeta | `-tarjeta` | `tarjeta-copiar` | sin empezar |
| 4. Logros | `-logros` | `logros-3-3` | sin empezar |
| 5. Estadísticas | `-estadisticas` | `estadisticas` | sin empezar |
| 6. Español / inglés | (se crea al llegar) | `idiomas` sobre `integracion-3.3.0` | sin empezar |
| 7. Estudio | `-noche` | `noche-3.3.0` | sin empezar |

## Punto de partida

- `web` en `60f5880` (lanzador 3.2.1). No había nada de la 3.3.0 en ninguna rama ni worktree: se empieza de cero.
- Las suites web (`npm run test:web`) pasan en `web` antes de tocar nada.

## Decisiones

- **x2:** se usa el avance rápido del propio emulador, limitado a 2×, en vez de tocar el núcleo. Medido con los ciclos de la GBA: 1,99–2,00×, también con la CPU a un cuarto.
- **Paste del rival:** sin cabecera `=== [gen3] … ===`, porque al importar un solo equipo Showdown la tomaría por un Pokémon. La generación se dice junto al botón y al copiar.

## Dudas

(ninguna por ahora)

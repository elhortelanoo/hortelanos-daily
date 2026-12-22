# Entrega 3.2.0: lector de packs v2 y packs que piden un lanzador más nuevo

**Sin publicar: no hay etiqueta ni release hasta el OK de Javier.**

## Subida de versión: 3.1.3 → 3.2.0

Cambiada en los mismos sitios que lista `docs/ENTREGA-3.0.1.md`: `package.json`, `package-lock.json` (2 veces), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` (paquete `hortelanos-daily`), `src-tauri/tauri.conf.json`, `catalog/catalog.json` (`launcher.version`) y este documento. `catalog/catalog-v2.preview.json` se regenera a partir del catálogo. Notas del modal: `docs/launcher-releases/3.2.0.md`.

## Qué cambia

- La 3.2.0 es el primer lanzador que admite packs v2 (`docs/PACK-V2.md`).
- Catálogo v2 activable por juego, solo `dailysteven` y `dailycintia`. **Todavía sin activar**: `catalog.json` no cambia de repos.
- El escritorio no sustituye un pack instalado por otro que pide un lanzador más nuevo o un protocolo que no conoce, y un pack que falla no detiene a los demás.

## Antes de compilar la 3.2.0 de escritorio

**Cintia y Steven tienen que estar activados ANTES de compilar**, porque el catálogo va dentro de la app compilada. Primero se publica en `hortelanos-rooms` una release de cada uno, después `node scripts/gen-catalog-v2.mjs --activate dailycintia,dailysteven` y por último se compila (`docs/PACK-V2.md`, «Orden con la 3.2.0 de escritorio»).

## Pruebas

`npm run test:web` y `cargo test --manifest-path src-tauri/Cargo.toml`.

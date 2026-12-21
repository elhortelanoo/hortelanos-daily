// TABLAS LEGADAS, CONGELADAS (docs/PACK-V2.md, «Tablas legadas»). No se añade ninguna ROM ni juego
// nuevo: un pack v2 trae todo lo suyo en su manifiesto. Estas filas siguen aquí porque los packs v1
// y los días ya guardados las necesitan. Las vigila scripts/test-legacy-frozen.mjs.

// Juegos sobre pokeemerald-expansion (equipo del archivo leído de la RAM, sin vista previa en JS).
// En v2 sale de `engine.family === "hol-expansion"` (runner/pack-v2.js).
export const LEGACY_EXPANSION_GAMES = new Set(['dailysteven', 'dailycintia']);

// Suelo del total de estadísticas base de la vista previa de Red y Gold (réplica del generador de
// Rojo Fuego). El archivo de días pasados de un pack v2 usa la ROM: no hay réplica.
export const MIN_TEAM_BASE_STAT_TOTAL = { dailyred: 2700, dailygold: 2850 };

// Imagen del jefe de cada daily (runner/sprites/trainers). En v2: `ui.bossImage`.
export const TRAINER_PICS = ['dailyred', 'dailygold', 'dailysteven', 'dailycintia'];

// Imágenes de los compañeros de STEVEN para el sello (runner/sprites/trainers). En v2: `stamp.image`.
export const STAMP_PICS = {
  steven: 'sprites/trainers/dailysteven.png',
  aura: 'sprites/trainers/dailysteven-aura.png',
  blasco: 'sprites/trainers/dailysteven-blasco.png',
};

// Sala del Hall of Fame de cada daily. En v2: `ui.hofRoom`.
export const ROOM_BY_GAME = {
  dailyred: 'firered',
  dailygold: 'gold',
  dailysteven: 'emerald',
  dailycintia: 'platinum',
};

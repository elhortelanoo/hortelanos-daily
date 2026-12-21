// TABLAS LEGADAS, CONGELADAS (docs/PACK-V2.md, «Tablas legadas»). No se añade ninguna ROM nueva:
// un pack v2 declara gBattleResults en archive/symbols.json y el desplazamiento de turnos en
// battle.turnCountOffset. Estas filas siguen aquí porque los días ya guardados y los packs v1 las
// necesitan. tests: scripts/test-legacy-frozen.mjs.

// Desplazamiento de battleTurnCounter dentro de gBattleResults por familia de ROM:
// pokefirered (nombre de 11 bytes) y pokeemerald-expansion (nombre de 13 bytes).
export const TURN_OFFSET_BY_READER = { 'gen3-party': 0x13, 'steven-archive': 0x15 };

// gBattleResults por SHA-256 de la ROM (el de archive/symbols.json). Localizado en cada ROM
// viendo subir el contador turno a turno en combates reales (docs/PLAN-HISTORIAL.md, sección 12).
// Otra compilación lo mueve: con un pack nuevo hay que volver a localizarlo (CONTENT_RELEASES).
export const BATTLE_RESULTS_BY_ROM = {
  // Daily Red 0.2.2
  '73ab3291d55e52bd5e55ae07d1dfcc921b530969a6ed375355ca3e63053e07ba': 0x0300531c,
  // Daily Gold 0.1.17
  '1b9ae55a8ce15982beb009ff384601a8c69d1bf62cd218b8799e57b445a60543': 0x03005500,
  // Daily Steven 0.1.11
  'e17e37919fbd9b613b49e024ab4cac2aa62ac44ab2b6ca8bf3473c447d939ab5': 0x0300252c,
  // Daily Cintia 0.1.3
  '131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929': 0x0300252c,
  // Daily Red 0.2.3
  'c44854a1c38196046119507b2391171d7f68bbcd0d7246d9559c15ba992158ed': 0x03005500,
  // Daily Gold 0.1.18
  'e77976f5cbaa98e6798f168d35b0c9869da6d860ab17a0f009a5c7b74bf58fa8': 0x03005500,
  // Daily Steven 0.1.12
  'd408efbfa90fd68a34fdfec50340f053c80b4b6b028e59baecb3e7149b6dfde8': 0x0300252c,
  // Daily Cintia 0.1.4
  '27cc28a775eefd7ead2a8d6b0611f461051aeb00edb4df9d40536e16b4ba78c3': 0x0300252c,
  // Daily Cintia 0.1.5
  '44b081f8bdb86f3c519b0c2a2950d60ea5ae3c25e54d88a686c98d68fd0f4a6b': 0x0300252c,
  // Daily Steven 0.1.13 (modo llorón)
  'd61fae98567480abcd073e15cb863817ff07986b413513359c50aed6376bb3a4': 0x0300252c,
  // Daily Cintia 0.1.6 (modo llorón)
  '52ad79a2f9a482fe0c0973b53a2e5ee361bff06b8c7bbf8dd066443372b45791': 0x0300252c,
};

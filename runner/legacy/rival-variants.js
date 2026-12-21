// TABLAS LEGADAS, CONGELADAS (docs/PACK-V2.md, «Tablas legadas»). No se añade ninguna ROM ni juego
// nuevo: un pack v2 trae todo lo suyo en su manifiesto. Estas filas siguen aquí porque los packs v1
// y los días ya guardados las necesitan. Las vigila scripts/test-legacy-frozen.mjs.

/** Huecos de gParties con equipos rivales (OPPONENT_A y OPPONENT_B), por familia de ROM. */
export const OPPONENT_PARTIES_BY_READER = { 'steven-archive': [1, 3] };

// Especies: números de include/constants/species.h de pokeemerald-expansion 8fb02c6. Equipos:
// overlay/data/dailymax_rivals.party de cada repo (Cintia content-v0.1.3, Steven 0.1.11).
const S = {
  SKARMORY: 227, BLAZIKEN: 257, SWELLOW: 277, GARDEVOIR: 282, AGGRON: 306, ALTARIA: 334,
  CRADILY: 346, MILOTIC: 350, DUSCLOPS: 356, SALAMENCE: 373, METAGROSS: 376, ROSERADE: 407,
  GASTRODON: 423, SPIRITOMB: 442, GARCHOMP: 445, LUCARIO: 448, TOGEKISS: 468, GLACEON: 471,
  PORYGON_Z: 474, ARCEUS: 493,
  // Formas de la expansión (include/constants/species.h de 8fb02c6).
  DIALGA_ORIGIN: 1069, PALKIA_ORIGIN: 1070, GIRATINA_ORIGIN: 1071,
};

/**
 * Variantes por ROM. `id`: lo que se guarda en el día (corto, estable). `stamp`: qué dibuja el
 * sello (fase B): un sprite frontal (`species`) o imágenes de entrenador (`trainers`).
 */
export const RIVAL_VARIANTS_BY_ROM = {
  // Daily Cintia 0.1.3: TRAINER_HOL_CYNTHIA, _2 y _3, en el orden que elige la semilla.
  '131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929': [
    { id: 'dp', label: 'Equipo de Diamante y Perla', stamp: { species: S.GASTRODON },
      species: [S.SPIRITOMB, S.ROSERADE, S.GASTRODON, S.LUCARIO, S.MILOTIC, S.GARCHOMP] },
    { id: 'pt', label: 'Equipo de Platino', stamp: { species: S.TOGEKISS },
      species: [S.SPIRITOMB, S.ROSERADE, S.LUCARIO, S.TOGEKISS, S.MILOTIC, S.GARCHOMP] },
    { id: 'new', label: 'Equipo nuevo', stamp: { species: S.PORYGON_Z },
      species: [S.SPIRITOMB, S.PORYGON_Z, S.GLACEON, S.TOGEKISS, S.LUCARIO, S.GARCHOMP] },
    // Variante reservada (id neutro `ev`): sello solo en el Hall of Fame, nunca en la tarjeta, y un
    // logro que no aparece hasta ganarla. Equipo: el reservado del pack de Cintia 0.1.3.
    { id: 'ev', label: 'Combate secreto', stamp: { species: S.ARCEUS }, hideOnCard: true,
      achievement: { id: 'ev', title: 'EL DÍA QUE NADIE ESPERABA', desc: 'Has ganado el combate secreto de Daily Cintia.' },
      species: [S.SPIRITOMB, S.DIALGA_ORIGIN, S.PALKIA_ORIGIN, S.TOGEKISS, S.GARCHOMP, S.GIRATINA_ORIGIN] },
  ],
  // Daily Steven 0.1.11: STEVEN (3 de sus 6, según el compañero) + AURA o BLASCO (3 cada uno).
  'e17e37919fbd9b613b49e024ab4cac2aa62ac44ab2b6ca8bf3473c447d939ab5': [
    { id: 'aura', label: 'Con AURA', stamp: { trainers: ['steven', 'aura'] },
      species: [S.SKARMORY, S.CRADILY, S.METAGROSS, S.BLAZIKEN, S.SWELLOW, S.SALAMENCE] },
    { id: 'blasco', label: 'Con BLASCO', stamp: { trainers: ['steven', 'blasco'] },
      species: [S.SKARMORY, S.METAGROSS, S.AGGRON, S.ALTARIA, S.GARDEVOIR, S.DUSCLOPS] },
  ],
};

// Packs que solo cambian gráficos: mismos equipos que la ROM anterior.
RIVAL_VARIANTS_BY_ROM['27cc28a775eefd7ead2a8d6b0611f461051aeb00edb4df9d40536e16b4ba78c3'] = RIVAL_VARIANTS_BY_ROM['131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929']; // Cintia 0.1.4
RIVAL_VARIANTS_BY_ROM['44b081f8bdb86f3c519b0c2a2950d60ea5ae3c25e54d88a686c98d68fd0f4a6b'] = RIVAL_VARIANTS_BY_ROM['131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929']; // Cintia 0.1.5
RIVAL_VARIANTS_BY_ROM['d408efbfa90fd68a34fdfec50340f053c80b4b6b028e59baecb3e7149b6dfde8'] = RIVAL_VARIANTS_BY_ROM['e17e37919fbd9b613b49e024ab4cac2aa62ac44ab2b6ca8bf3473c447d939ab5']; // Steven 0.1.12
RIVAL_VARIANTS_BY_ROM['52ad79a2f9a482fe0c0973b53a2e5ee361bff06b8c7bbf8dd066443372b45791'] = RIVAL_VARIANTS_BY_ROM['131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929']; // Cintia 0.1.6 (modo llorón: mismos equipos)
RIVAL_VARIANTS_BY_ROM['d61fae98567480abcd073e15cb863817ff07986b413513359c50aed6376bb3a4'] = RIVAL_VARIANTS_BY_ROM['e17e37919fbd9b613b49e024ab4cac2aa62ac44ab2b6ca8bf3473c447d939ab5']; // Steven 0.1.13 (modo llorón: mismos equipos)

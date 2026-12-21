// TABLAS LEGADAS, CONGELADAS (docs/PACK-V2.md, «Tablas legadas»). No se añade ninguna ROM ni juego
// nuevo: un pack v2 trae todo lo suyo en su manifiesto. Estas filas siguen aquí porque los packs v1
// y los días ya guardados las necesitan. Las vigila scripts/test-legacy-frozen.mjs.

export const STEVEN_SPRITE_ROM_SHA256 = new Set([
  'e34c3805231bc919e27c9443b1e588ca9f54ed8a4bb3cf72b6d15bb82f031360', // content-v0.1.2
  'e259d55a1e9280b52db34c5663daca8da945ad80fc8e7013b4829b190bb63c37', // content-v0.1.3
  '09dd5aff74ffa86d75ce5f716829102479453943d5b2e646f58fb2aab09dd4c1', // content-v0.1.4
  'e745d66dfe9072d6d694b62cf573884625d95540cf186a87ed6d76e17ba8dc09', // content-v0.1.5
  '146b7b238b0e1f971b62d5f93bf9abc2ea114a96044924a0b41ed212c3116e7f', // content-v0.1.6
  '611af1e4bdc6520761c33b13b409ebc8c60d20ff7b9eacdbf43aca7fd1951385', // content-v0.1.7
  'b3f809b414067779c57d01629409bae374c182fdc9cd87ffc7b479b3fd120172', // content-v0.1.8
  'e17e37919fbd9b613b49e024ab4cac2aa62ac44ab2b6ca8bf3473c447d939ab5', // content-v0.1.11
  'd408efbfa90fd68a34fdfec50340f053c80b4b6b028e59baecb3e7149b6dfde8', // content-v0.1.12
  // Daily Cintia: misma expansión fijada (8fb02c6), mismos IDs de especie.
  '999a500b64828fe978506e74ec56e880bbb6fe1c8217695f7d99cb8959ff211a', // dailycintia content-v0.1.0
  'be1f78f41bc352487f9d81fc7c1131aa320c95f03e854f015009ca09ec89d4c5', // dailycintia content-v0.1.1
  '1165d9f0adff6d651589eb11c6aa3caeb5d77de1b0d57c8530e73329304c0344', // dailycintia content-v0.1.2
  '131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929', // dailycintia content-v0.1.3
  '27cc28a775eefd7ead2a8d6b0611f461051aeb00edb4df9d40536e16b4ba78c3', // dailycintia content-v0.1.4
  '44b081f8bdb86f3c519b0c2a2950d60ea5ae3c25e54d88a686c98d68fd0f4a6b', // dailycintia content-v0.1.5
  '52ad79a2f9a482fe0c0973b53a2e5ee361bff06b8c7bbf8dd066443372b45791', // dailycintia content-v0.1.6
  'd61fae98567480abcd073e15cb863817ff07986b413513359c50aed6376bb3a4', // content-v0.1.13
]);

// Conjunto de sprites frontales que usa cada familia de ROM cuando el pack no declara
// `archive.spriteSet` (packs v1). En v2 lo elige el pack entre los conjuntos que conoce
// runner/front-sprites.js.
export const SPRITE_SET_BY_READER = {
  'gen3-party': 'pokefirered-037335f',
  'steven-archive': 'expansion-8fb02c6',
};

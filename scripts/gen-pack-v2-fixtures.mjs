#!/usr/bin/env node
/**
 * Genera tests/fixtures/pack-v2/<id>/ con el manifiesto v2 y los símbolos de los 4 packs actuales
 * a partir de las tablas por SHA del lanzador (docs/PACK-V2.md, sección «Casos de prueba»).
 * Run: node scripts/gen-pack-v2-fixtures.mjs
 *
 * Fuentes: game.manifest.json y archive/symbols.json de cada pack; BATTLE_RESULTS_BY_ROM,
 * el desplazamiento de turnos y RIVAL_VARIANTS_BY_ROM del runner; FRONT_SPRITE_SETS; SPECIES_MAX
 * del ranking; el color y el menú del catálogo. Las rutas de `ui.*` son ilustrativas: los casos de
 * prueba no llevan ROM ni imágenes.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { battleEndLayout } from '../runner/battle-end.js';
import { BATTLE_RESULTS_BY_ROM } from '../runner/legacy/battle-results.js';
import { FRONT_SPRITE_SETS } from '../runner/front-sprites.js';
import { rivalLayout } from '../runner/rival-variant.js';
import { RIVAL_VARIANTS_BY_ROM } from '../runner/legacy/rival-variants.js';
import { SPECIES_MAX } from '../services/ranking-api/src/seed.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = join(ROOT, 'tests/fixtures/pack-v2');
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const catalog = readJson('catalog/catalog.json');

// Lo que no está en ninguna tabla del lanzador: motor, generación y reglas. Los de Steven y Cintia
// vienen del documento de diseño (DISENO-MOTOR-COMUN.md, secciones 2 y 3); los de Red y Gold, de
// MIN_TEAM_BASE_STAT_TOTAL (runner/team-preview.js).
const EXTRA = {
  dailyred: { reader: 'gen3-party', engine: { family: 'pokefirered', gen: 3, base: '037335f' }, rules: { minBst: { daily: 2700 }, gen: 3, legendaryOdds: 8 } },
  dailygold: { reader: 'gen3-party', engine: { family: 'pokefirered', gen: 3, base: '037335f' }, rules: { minBst: { daily: 2850 }, gen: 3, legendaryOdds: 8 } },
  dailysteven: { reader: 'steven-archive', engine: { family: 'hol-expansion', gen: 3, base: '8fb02c6f' }, rules: { minBst: { daily: 2700, lloron: 2800 }, gen: 3, legendaryOdds: 8 } },
  dailycintia: { reader: 'steven-archive', engine: { family: 'hol-expansion', gen: 4, base: '8fb02c6f' }, rules: { minBst: { daily: 2700, lloron: 2800 }, gen: 4, legendaryOdds: 8 } },
};

// Solo las variantes públicas (sin `hideOnCard`): los casos de prueba viven en un repo público y
// no llevan datos de variantes reservadas. El esquema las admite; el test las cubre con una sintética.
function publicVariants(sha) {
  const all = RIVAL_VARIANTS_BY_ROM[sha];
  return all ? all.filter((v) => !v.hideOnCard) : null;
}

for (const [id, extra] of Object.entries(EXTRA)) {
  const v1 = readJson(`games/${id}/game.manifest.json`);
  const sym = readJson(`games/${id}/archive/symbols.json`);
  const menu = catalog.games.find((g) => g.id === id).menu;
  const sha = sym.romSha256;
  const gBattleResults = BATTLE_RESULTS_BY_ROM[sha];
  if (!Number.isInteger(gBattleResults)) throw new Error(`${id}: la ROM ${sha} no está en BATTLE_RESULTS_BY_ROM`);
  const turnCountOffset = battleEndLayout(extra.reader, { gPlayerParty: sym.gPlayerParty }).turnOffset;
  const expansion = extra.reader === 'steven-archive';

  const manifest = {
    manifestVersion: 2,
    id: v1.id,
    name: v1.name,
    contentVersion: v1.contentVersion,
    ...(v1.modes ? { modes: v1.modes } : {}),
    protocolId: v1.protocolId,
    rom: v1.rom,
    client: v1.client,
    archive: {
      ...(v1.archive.format ? { format: v1.archive.format } : {}),
      symbols: v1.archive.symbols,
      names: 'archive/names-es.json',
      spriteSet: FRONT_SPRITE_SETS[extra.reader].dir,
      speciesMax: SPECIES_MAX[id],
    },
    engine: extra.engine,
    battle: { turnCountOffset, ...(expansion ? { opponentParties: [1, 3] } : {}) },
    ...(publicVariants(sha) ? { rival: { variants: publicVariants(sha) } } : {}),
    ui: { bossImage: 'assets/boss.png', hofRoom: 'assets/hof.png', accent: menu.accent },
    rules: extra.rules,
    compat: { minLauncherVersion: '3.2.0', runnerAdapters: v1.compat.runnerAdapters },
  };
  if (expansion && !rivalLayout(extra.reader, { gPlayerParty: sym.gPlayerParty, romSha256: sha })) {
    throw new Error(`${id}: sin variantes en RIVAL_VARIANTS_BY_ROM`);
  }

  // En v2 gBattleResults es obligatorio en symbols.json. Se deja solo lo que necesita el test.
  const symbols = {
    ...(sym.format ? { format: sym.format } : {}),
    romSha256: sha,
    gPlayerParty: sym.gPlayerParty,
    gPlayerPartyCount: sym.gPlayerPartyCount,
    gBattleResults,
    ...(sym.gDailyMaxArchive !== undefined ? { gDailyMaxArchive: sym.gDailyMaxArchive } : {}),
  };

  mkdirSync(join(OUT, id, 'archive'), { recursive: true });
  writeFileSync(join(OUT, id, 'game.manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(OUT, id, 'archive/symbols.json'), `${JSON.stringify(symbols, null, 2)}\n`);
  console.log(`${id} ${v1.contentVersion} -> ${join('tests/fixtures/pack-v2', id)}`);
}

#!/usr/bin/env node
/**
 * Genera runner/names-es-data.js: tablas id → nombre en español de España de especies,
 * movimientos y objetos, para mostrar los equipos del historial a partir de sus ids.
 *
 * - Red y Gold (pokefirered, ids de Rojo Fuego): tablas oficiales de Rojo Fuego ES-ES de la
 *   decompilación abierta Acimut/pokefirered, rama pret_europe, commit fijado (la misma fuente
 *   con la que se compila el texto de Daily Gold). Se toma la rama GAME_LANGUAGE == SPANISH y
 *   se cruza por constante con las tablas del launcher (runner/archive-data.js).
 * - Steven y Cintia (pokeemerald-expansion): tablas sacadas de la propia ROM de cada pack con
 *   scripts/extract-expansion-names.py (una por ROM, identificada por su SHA-256). Se quedan
 *   fuera los nombres que la ROM no tiene traducidos (texto de la expansión en inglés, con
 *   minúsculas): el juego no los da en ningún equipo y no son español.
 *
 * Uso:
 *   node scripts/gen-names-es.mjs --acimut <árbol pokefirered pret_europe>
 *        --expansion <game>=<content>=<tabla.json> [--expansion …] [--report <informe.json>]
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ITEM_NAMES, MOVE_NAMES, SPECIES_NAMES } from '../runner/archive-data.js';

export const ACIMUT_SOURCE = 'https://github.com/Acimut/pokefirered';
export const ACIMUT_REF = 'pret_europe';
export const ACIMUT_COMMIT = '6651454608dcc61356b60c20154214d773689730';

// --- Cabeceras C con #if GAME_LANGUAGE == LANGUAGE_X, evaluadas como build en español.
export function activeLines(text, language = 'LANGUAGE_SPANISH') {
  const out = [];
  const stack = []; // { active, taken, parent }
  const isActive = () => stack.every((f) => f.active);
  const cond = (expr) => {
    const m = expr.match(/GAME_LANGUAGE\s*==\s*(LANGUAGE_\w+)/);
    if (!m) throw new Error(`condición no soportada: ${expr}`);
    return m[1] === language;
  };
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    let m;
    if ((m = t.match(/^#if\s+(.*)$/))) {
      const v = cond(m[1]);
      stack.push({ active: v, taken: v });
    } else if ((m = t.match(/^#elif\s+(.*)$/))) {
      const f = stack[stack.length - 1];
      const v = !f.taken && cond(m[1]);
      f.active = v;
      f.taken = f.taken || v;
    } else if (/^#else\b/.test(t)) {
      const f = stack[stack.length - 1];
      f.active = !f.taken;
      f.taken = true;
    } else if (/^#endif\b/.test(t)) {
      stack.pop();
    } else if (isActive()) {
      out.push(line);
    }
  }
  if (stack.length) throw new Error('#if sin cerrar');
  return out;
}

export function parseNameTable(text, prefix) {
  const names = {};
  for (const line of activeLines(text)) {
    const m = line.match(new RegExp(`\\[(${prefix}\\w+)\\]\\s*=\\s*_\\("(.*)"\\)`));
    if (m) names[m[1]] = m[2];
  }
  return names;
}

const usable = (name) => typeof name === 'string' && name && !/^[?()\-$]+$/.test(name) && !/[{}]/.test(name);

export function buildGen3(acimutDir) {
  const species = parseNameTable(readFileSync(join(acimutDir, 'src/data/text/species_names.h'), 'utf8'), 'SPECIES_');
  const moves = parseNameTable(readFileSync(join(acimutDir, 'src/data/text/move_names.h'), 'utf8'), 'MOVE_');
  const itemsJson = JSON.parse(readFileSync(join(acimutDir, 'src/data/items.json'), 'utf8'));
  const items = Object.fromEntries(itemsJson.items.map((it) => [it.itemId, it.spanish]));
  const itemsEnglish = Object.fromEntries(itemsJson.items.map((it) => [it.itemId, it.english]));
  const byId = (consts, prefix, table, english = {}) => {
    const out = {};
    const fallback = {};
    const missing = [];
    consts.forEach((c, id) => {
      if (!id || !c || c === 'NONE') return;
      const name = table[`${prefix}${c}`];
      if (usable(name)) out[id] = name;
      else {
        missing.push({ id, const: `${prefix}${c}`, name: name ?? null });
        // Sin nombre en español: el inglés de Rojo Fuego, si lo hay (si no, se mostrará el número).
        if (usable(english[`${prefix}${c}`])) fallback[id] = english[`${prefix}${c}`];
      }
    });
    return { names: out, fallback, missing };
  };
  return {
    species: byId(SPECIES_NAMES, 'SPECIES_', species),
    moves: byId(MOVE_NAMES, 'MOVE_', moves),
    items: byId(ITEM_NAMES, 'ITEM_', items, itemsEnglish),
  };
}

// Traducido = texto de juego en mayúsculas. La expansión deja en inglés y con minúsculas lo
// que la traducción no cubre (p. ej. «Prism Scale»).
const translated = (name) => usable(name) && !/[a-z]/.test(name.replace(/é/g, ''));

export function buildExpansion(tablePath) {
  const t = JSON.parse(readFileSync(tablePath, 'utf8'));
  const pick = (rows) => {
    const names = {};
    const consts = {};
    const fallback = {};
    const untranslated = [];
    for (const [id, row] of Object.entries(rows)) {
      if (translated(row.name)) names[id] = row.name;
      else {
        untranslated.push(Number(id));
        // Lo que muestra el juego, en inglés: respaldo para no dejar un hueco.
        if (usable(row.name)) fallback[id] = row.name;
      }
      if (row.const) consts[id] = row.const;
    }
    return { names, fallback, consts, untranslated };
  };
  return { romSha256: t.romSha256, layout: t.layout, species: pick(t.species), moves: pick(t.moves), items: pick(t.items) };
}

// --- Cruce Red/Gold ↔ Steven/Cintia por constante.
const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

export function crossCheck(gen3, exp) {
  const report = {};
  for (const kind of ['species', 'moves', 'items']) {
    const prefix = { species: 'SPECIES_', moves: 'MOVE_', items: 'ITEM_' }[kind];
    const constsGen3 = { species: SPECIES_NAMES, moves: MOVE_NAMES, items: ITEM_NAMES }[kind];
    const expByConst = {};
    for (const [id, c] of Object.entries(exp[kind].consts)) expByConst[c] = id;
    const same = [];
    const accentsOnly = [];
    const different = [];
    for (const [id, name] of Object.entries(gen3[kind].names)) {
      const c = `${prefix}${constsGen3[id]}`;
      const eid = expByConst[c];
      if (eid === undefined) continue;
      const other = exp[kind].names[eid];
      if (!other) continue;
      if (other === name) same.push(c);
      else if (fold(other) === fold(name)) accentsOnly.push({ const: c, gen3: name, expansion: other });
      else different.push({ const: c, gen3: name, expansion: other });
    }
    report[kind] = { common: same.length + accentsOnly.length + different.length, same: same.length, accentsOnly, different };
  }
  return report;
}

function main() {
  const args = process.argv.slice(2);
  const get = (flag) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));
  const [acimut] = get('--acimut');
  if (!acimut) throw new Error('falta --acimut');
  const gen3 = buildGen3(acimut);
  const builds = get('--expansion').map((spec) => {
    const [game, content, path] = spec.split('=');
    return { game, content, ...buildExpansion(path) };
  });

  const report = {
    gen3: { missing: Object.fromEntries(Object.entries(gen3).map(([k, v]) => [k, v.missing])) },
    builds: builds.map((b) => ({
      game: b.game,
      content: b.content,
      romSha256: b.romSha256,
      untranslated: { species: b.species.untranslated, moves: b.moves.untranslated, items: b.items.untranslated },
      vsGen3: crossCheck(gen3, b),
    })),
  };

  const data = {
    gen3: {
      source: `${ACIMUT_SOURCE} (${ACIMUT_REF}, ${ACIMUT_COMMIT}): tablas oficiales de Rojo Fuego ES-ES`,
      species: gen3.species.names,
      moves: gen3.moves.names,
      items: gen3.items.names,
      // Sin nombre en español: texto en inglés (se muestra antes que el número).
      fallback: { species: gen3.species.fallback, moves: gen3.moves.fallback, items: gen3.items.fallback },
    },
    expansion: builds.map((b) => ({
      game: b.game,
      content: b.content,
      romSha256: b.romSha256,
      source: 'Texto de la propia ROM del pack (scripts/extract-expansion-names.py)',
      species: b.species.names,
      moves: b.moves.names,
      items: b.items.names,
      fallback: { species: b.species.fallback, moves: b.moves.fallback, items: b.items.fallback },
    })),
  };
  const js = [
    '// Auto-generated by scripts/gen-names-es.mjs — do not edit by hand.',
    '// Nombres en español de España por id. Ver docs/names-es.md.',
    `export const GEN3_NAMES_ES = ${JSON.stringify(data.gen3)};`,
    `export const EXPANSION_NAMES_ES = ${JSON.stringify(data.expansion)};`,
    '',
  ].join('\n');
  writeFileSync(new URL('../runner/legacy/names-es-data.js', import.meta.url), js);
  const [reportPath] = get('--report');
  if (reportPath) writeFileSync(reportPath, JSON.stringify(report, null, 1));
  const counts = (t) => Object.fromEntries(['species', 'moves', 'items'].map((k) => [k, Object.keys(t[k]).length]));
  console.log('gen3', counts(data.gen3), 'sin nombre:', Object.fromEntries(Object.entries(report.gen3.missing).map(([k, v]) => [k, v.length])));
  for (const b of report.builds) {
    const e = data.expansion.find((x) => x.romSha256 === b.romSha256);
    console.log(b.game, b.content, counts(e), 'sin traducir:', Object.fromEntries(Object.entries(b.untranslated).map(([k, v]) => [k, v.length])));
    for (const [k, v] of Object.entries(b.vsGen3)) {
      console.log(`  ${k}: ${v.common} en común, ${v.same} iguales, ${v.accentsOnly.length} solo tildes/mayúsculas, ${v.different.length} distintos`);
    }
  }
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('gen-names-es.mjs')) main();

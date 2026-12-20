#!/usr/bin/env node
/**
 * Where the launcher looks for its own updates, and which key it trusts (docs/TRASPASO-LAUNCHER.md).
 *
 *   npm run updater:check                                   # show repo + key id per place; fails if they disagree
 *   npm run updater:check -- --expect elhortelanoo/hortelanos-daily
 *   npm run updater:set -- --repo elhortelanoo/hortelanos-daily --pubkey ~/.tauri/hortelanos-daily.key.pub
 *
 * Places: src-tauri/tauri.conf.json (updater endpoint + pubkey), src-tauri/src/portable.rs (Windows
 * portable manifest), src-tauri/src/updates.rs (the "new version" notice), shell/app.js (fallback link)
 * and src-tauri/README.md. Also lists the content-pack repos of catalog/catalog.json.
 * `--root <dir>` runs it on another copy of the repo (tests).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = '[A-Za-z0-9-]+/[A-Za-z0-9._-]+';

/** Each place: a regex whose group 1 is the repo, and how to write a new repo into the match. */
export const PLACES = [
  {
    file: 'src-tauri/tauri.conf.json',
    what: 'actualizador (latest.json)',
    re: new RegExp(`https://github\\.com/(${REPO})/releases/latest/download/latest\\.json`),
    put: (repo) => `https://github.com/${repo}/releases/latest/download/latest.json`,
  },
  {
    file: 'src-tauri/src/portable.rs',
    what: 'portable de Windows (portable.json)',
    re: new RegExp(`https://github\\.com/(${REPO})/releases/latest/download/portable\\.json`),
    put: (repo) => `https://github.com/${repo}/releases/latest/download/portable.json`,
  },
  {
    file: 'src-tauri/src/updates.rs',
    what: 'aviso de versión nueva (API de GitHub)',
    re: new RegExp(`const LAUNCHER_REPO: &str = "(${REPO})";`),
    put: (repo) => `const LAUNCHER_REPO: &str = "${repo}";`,
  },
  {
    file: 'shell/app.js',
    what: 'enlace de respaldo a las releases',
    re: new RegExp(`'https://github\\.com/(${REPO})/releases/latest'`),
    put: (repo) => `'https://github.com/${repo}/releases/latest'`,
  },
  {
    file: 'src-tauri/README.md',
    what: 'documentación',
    re: new RegExp(`Release \`v\\*\` en \`(${REPO})\``),
    put: (repo) => `Release \`v*\` en \`${repo}\``,
  },
];

const CONF = 'src-tauri/tauri.conf.json';

/** Key id of a Tauri updater public key (the base64 text of the `.key.pub` file). */
export function keyId(pubkey) {
  const text = Buffer.from(String(pubkey).trim(), 'base64').toString('utf8');
  const match = text.match(/^untrusted comment: minisign public key: ([0-9A-F]{16})\r?\nRW[A-Za-z0-9+/=]{54}\r?\n?$/);
  return match ? match[1] : null;
}

export function inspect(root) {
  const places = PLACES.map((place) => {
    const text = readFileSync(join(root, place.file), 'utf8');
    const found = text.match(new RegExp(place.re.source, 'g')) || [];
    const repo = found.length === 1 ? found[0].match(place.re)[1] : null;
    return { ...place, repo, matches: found.length };
  });
  const conf = JSON.parse(readFileSync(join(root, CONF), 'utf8'));
  const pubkey = conf.plugins?.updater?.pubkey || '';
  const catalog = JSON.parse(readFileSync(join(root, 'catalog/catalog.json'), 'utf8'));
  const packs = (catalog.games || []).map((g) => ({ id: g.id, repo: g.content?.repo || null }));
  return { places, pubkey, keyId: keyId(pubkey), packs };
}

export function problems(report, expect) {
  const out = [];
  for (const p of report.places) {
    if (p.matches !== 1) out.push(`${p.file}: se esperaba 1 dirección del launcher y hay ${p.matches}`);
  }
  const repos = new Set(report.places.map((p) => p.repo).filter(Boolean));
  if (repos.size > 1) out.push(`no todos apuntan al mismo repo: ${[...repos].join(', ')}`);
  if (expect && (repos.size !== 1 || !repos.has(expect))) out.push(`se esperaba ${expect}`);
  if (!report.keyId) out.push(`${CONF}: plugins.updater.pubkey no es una clave pública de Tauri válida`);
  return out;
}

export function setOwner(root, { repo, pubkey }) {
  if (!new RegExp(`^${REPO}$`).test(repo || '')) throw new Error(`--repo no válido: ${repo}`);
  if (pubkey !== undefined && !keyId(pubkey)) throw new Error('--pubkey no es una clave pública de Tauri (el contenido del .key.pub)');
  // Check every place first, so a failure leaves no file half-changed.
  const updated = PLACES.map((place) => {
    const path = join(root, place.file);
    const text = readFileSync(path, 'utf8');
    const found = text.match(new RegExp(place.re.source, 'g')) || [];
    if (found.length !== 1) throw new Error(`${place.file}: se esperaba 1 dirección del launcher y hay ${found.length}`);
    return [path, text.replace(place.re, place.put(repo))];
  });
  for (const [path, text] of updated) writeFileSync(path, text);
  if (pubkey !== undefined) {
    const path = join(root, CONF);
    const text = readFileSync(path, 'utf8');
    const current = JSON.parse(text).plugins.updater.pubkey;
    // Replace the string in place, so the rest of the file keeps its formatting.
    writeFileSync(path, text.replace(`"pubkey": "${current}"`, `"pubkey": "${pubkey.trim()}"`));
    if (JSON.parse(readFileSync(path, 'utf8')).plugins.updater.pubkey !== pubkey.trim()) {
      throw new Error(`${CONF}: no se pudo cambiar la pubkey`);
    }
  }
}

function print(report) {
  console.log('Dónde busca el launcher sus actualizaciones:');
  for (const p of report.places) console.log(`  ${(p.repo || '¿?').padEnd(32)} ${p.file}  (${p.what})`);
  console.log(`\nClave pública del actualizador: ${report.keyId || 'NO VÁLIDA'}`);
  console.log('\nPacks de contenido (catalog/catalog.json):');
  for (const p of report.packs) console.log(`  ${(p.repo || '—').padEnd(32)} ${p.id}`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const opt = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const root = resolve(opt('--root') || join(dirname(fileURLToPath(import.meta.url)), '..'));
  try {
    if (argv[0] === 'check') {
      const report = inspect(root);
      print(report);
      const bad = problems(report, opt('--expect'));
      if (bad.length) {
        console.error(`\nProblemas:\n  - ${bad.join('\n  - ')}`);
        process.exit(1);
      }
      console.log('\nOK: todo apunta al mismo repo.');
    } else if (argv[0] === 'set') {
      const pubFile = opt('--pubkey');
      const pubkey = pubFile ? readFileSync(pubFile.replace(/^~(?=\/)/, process.env.HOME || '~'), 'utf8') : undefined;
      setOwner(root, { repo: opt('--repo'), pubkey });
      const report = inspect(root);
      print(report);
      const bad = problems(report, opt('--repo'));
      if (bad.length) throw new Error(bad.join('; '));
      console.log('\nCambiado. Revisa el diff y sube la versión (package.json, tauri.conf.json, Cargo.toml, catalog.json).');
    } else {
      console.error('Uso: updater-owner.mjs check [--expect <owner/repo>] | set --repo <owner/repo> [--pubkey <file.key.pub>]  [--root <dir>]');
      process.exit(1);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

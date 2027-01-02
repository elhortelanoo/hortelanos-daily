// La pasada completa sobre un commit fijo: test:web, las pruebas de navegador de Mundo y de «Tu progreso», cada
// caso de test:mundo-medias-browser y cada caso de test:medias-browser. Un proceso y un registro por caso; antes
// de cada uno espera a que nadie más esté compilando o probando en el equipo; no para al primer fallo; lo que ya tiene
// resultado no se repite, así que tras un corte se lanza la misma orden otra vez.
//
//   node scripts/pasada-completa.mjs --commit <sha> --pack <mundodecampeones-content.zip> --elf <rom.elf> --out <carpeta>
//     --solo a,b     solo esos casos (p. ej. web,mundo-medias:a-gold,medias:chrome)
//     --veces N      cada caso N veces
//     --jobs 2       dos a la vez como mucho (los que miden tiempos van siempre solos)
//     --puerto N     desplaza los puertos, para dos pasadas a la vez en carpetas distintas
//
// Todo corre en copias del commit dentro de <carpeta>. test:web, en una copia limpia; lo demás, en otra con el
// pack puesto encima. Necesita node_modules con puppeteer-core y services/ranking-api con `npm ci` hecho.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, openSync, closeSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const option = (name, fallback = null) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const HERE = fileURLToPath(new URL('..', import.meta.url));
const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }).trim();
if (!option('commit') || !option('out')) {
  console.error('uso: node scripts/pasada-completa.mjs --commit <sha> --out <carpeta> [--pack <zip>] [--elf <rom.elf>] [--solo …] [--veces N] [--jobs 2]');
  process.exit(2);
}
const commit = git(HERE, 'rev-parse', `${option('commit')}^{commit}`);
const out = resolve(option('out'));
const zip = option('pack') ? resolve(option('pack')) : null;
const elf = option('elf') ? resolve(option('elf')) : process.env.MUNDO_ELF; // lo piden los casos de test:mundo-medias-browser
const times = Number(option('veces', 1));
const jobs = Math.min(2, Number(option('jobs', 1)));
const port = Number(option('puerto', 0)); // se suma a los puertos: para dos pasadas a la vez
const only = option('solo')?.split(',') ?? null;
for (const dir of ['logs', 'res', 'shots']) mkdirSync(join(out, dir), { recursive: true });

// --- Las copias ----------------------------------------------------------------------------------------------
const packSha = zip ? createHash('sha256').update(readFileSync(zip)).digest('hex') : 'el del commit';
const fixed = join(out, 'fijo.json');
if (existsSync(fixed)) {
  const was = JSON.parse(readFileSync(fixed, 'utf8'));
  if (was.commit !== commit || was.pack !== packSha) throw new Error(`${out} es de otro commit o pack: usa una carpeta nueva`);
} else writeFileSync(fixed, JSON.stringify({ commit, pack: packSha }));

function copy(name, withPack) {
  const dir = join(out, name);
  const done = join(out, `${name}.lista`);
  if (existsSync(done)) return dir;
  execFileSync('git', ['clone', '-q', '--no-checkout', resolve(HERE), dir]);
  git(dir, 'checkout', '-q', commit);
  symlinkSync(join(HERE, 'node_modules'), join(dir, 'node_modules'), 'junction');
  symlinkSync(join(HERE, 'services/ranking-api/node_modules'), join(dir, 'services/ranking-api/node_modules'), 'junction');
  if (withPack && zip) {
    const unpacked = join(out, 'pack');
    mkdirSync(unpacked);
    const tar = process.platform === 'win32' ? 'C:/Windows/System32/tar.exe' : 'bsdtar';
    execFileSync(tar, ['-xf', zip, '-C', unpacked]);
    cpSync(unpacked, join(dir, 'games/mundodecampeones'), { recursive: true });
  }
  writeFileSync(done, '');
  return dir;
}
const clean = copy('limpio', false);
const packed = copy('con-pack', true);
const version = (dir) => JSON.parse(readFileSync(join(dir, 'games/mundodecampeones/game.manifest.json'), 'utf8')).contentVersion;

// --- Los casos -----------------------------------------------------------------------------------------------
const source = (file) => readFileSync(join(packed, 'scripts', file), 'utf8').replace(/\r\n/g, '\n');
const keys = (file) => {
  const block = source(file).split('\nconst CASES = {\n')[1].split('\n};\n')[0];
  return [...block.matchAll(/^ {2}(?:async )?'?([a-z][a-z0-9-]*)'?\s*[(:,]/gm)].map((m) => m[1]);
};
const dailies = ['dailyred', 'dailygold', 'dailysteven', 'dailycintia'].flatMap((g) => [`${g}:es`, `${g}:en`]);
const all = [
  { id: 'web', cwd: clean, cmd: 'npm', argv: ['run', 'test:web'], shell: true },
  ...[['mundo-browser', 'test-mundo-browser'], ['mundo-copia', 'test-mundo-copia-browser'], ['mundo-album', 'test-mundo-album-browser'], ['progreso', 'test-progreso-browser'],
    ['progress-views', 'test-progress-views'], ['hof', 'test-hof-loading-browser'], ['dex-todos', 'test-dex-todos-browser'],
    ['sw', 'test-sw-browser'], ['arranque', 'test-arranque-browser']].map(([id, script]) => ({ id, cwd: packed, argv: [`scripts/${script}.mjs`] })),
  ...keys('test-mundo-medias-browser.mjs').map((name) => ({
    id: `mundo-medias:${name}`, cwd: packed, argv: ['scripts/test-mundo-medias-browser.mjs', name], ok: `  ok  ${name} (`,
  })),
  ...[...dailies, ...keys('test-medias-browser.mjs')].map((name) => ({
    id: `medias:${name}`, cwd: packed, argv: ['scripts/test-medias-browser.mjs', name],
  })),
];
// Con otro navegador al lado, estos no miden lo que dicen.
// El del álbum cambia el pack de su copia para probar la actualización.
const alone = (id) => /-kill|-gap|coste|huecos|^web$|^mundo-album$/.test(id);
const queue = all.filter((c) => !only || only.includes(c.id))
  .flatMap((c) => Array.from({ length: times }, (_, i) => ({ ...c, n: times > 1 ? i + 1 : 0 })));
if (!queue.length) throw new Error(`ningún caso casa con ${only}`);

// --- Correr --------------------------------------------------------------------------------------------------
const stem = (c) => `${c.id.replace(/:/g, '_')}${c.n ? `_${c.n}` : ''}`;
const result = (c) => join(out, 'res', `${stem(c)}.json`);
function report() {
  const rows = queue.map((c) => {
    const r = existsSync(result(c)) ? JSON.parse(readFileSync(result(c), 'utf8')) : null;
    return `${r ? (r.ok ? 'PASA ' : 'FALLA') : '-----'} ${c.id}${c.n ? ` #${c.n}` : ''}${r ? ` (${r.secs} s) logs/${stem(c)}.log` : ''}`;
  });
  const count = (word) => rows.filter((row) => row.startsWith(word)).length;
  writeFileSync(join(out, 'resultado.txt'), [
    `commit ${commit}`,
    `pack ${zip ?? ''} sha256 ${packSha} (versión ${version(packed)}; en la copia limpia, ${version(clean)})`,
    `${count('PASA')} pasan, ${count('FALLA')} fallan, ${count('-----')} sin correr`,
    '', ...rows, '',
  ].join('\n'));
  return count('FALLA');
}
function run(c, slot) {
  return new Promise((done) => {
    const log = join(out, 'logs', `${stem(c)}.log`);
    const fd = openSync(log, 'w');
    const started = Date.now();
    const env = {
      ...process.env,
      MUNDO_ELF: elf ?? '',
      WRANGLER_SEND_METRICS: 'false',
      MUNDO_JOBS: '1',
      MUNDO_TEST_PORT: String(8861 + port + slot),
      MEDIAS_PORT: String(8961 + port + slot),
      // Propios, para no dar con un servidor de otra consola en el de por defecto.
      PROGRESO_TEST_PORT: String(8831 + port + slot),
      HOF_TEST_PORT: String(8834 + port + slot),
      DEX_TEST_PORT: String(8837 + port + slot),
      SW_TEST_PORT: String(8841 + port + slot),
      ARRANQUE_TEST_PORT: String(8847 + port + slot),
      MUNDO_COPIA_PORT: String(8844 + port + slot),
      MUNDO_ALBUM_PORT: String(8874 + port + slot),
      MUNDO_PACK_VIEJO: join(clean, 'games/mundodecampeones'), // el que está en git
      MUNDO_SHOTS: join(out, 'shots', stem(c)),
      MEDIAS_SHOTS: join(out, 'shots', stem(c)),
    };
    const child = spawn(c.cmd ?? process.execPath, c.argv, { cwd: c.cwd, env, shell: Boolean(c.shell), stdio: ['ignore', fd, fd] });
    const limit = setTimeout(() => { // un caso colgado no para la pasada
      if (process.platform === 'win32') execFileSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' });
      else child.kill('SIGKILL');
    }, 45 * 60000);
    child.on('exit', (code) => {
      clearTimeout(limit);
      closeSync(fd);
      // Salir bien sin haber corrido el caso no vale.
      const ok = code === 0 && (!c.ok || readFileSync(log, 'utf8').includes(c.ok));
      writeFileSync(result(c), JSON.stringify({ ok, code, secs: Math.round((Date.now() - started) / 1000), commit, pack: packSha }));
      console.log(`${ok ? 'PASA ' : 'FALLA'} ${stem(c)}`);
      report();
      done();
    });
  });
}
// Las pruebas y compilaciones de otras consolas (un servidor local parado no cuenta) van antes que las nuestras.
function busy() {
  if (process.platform !== 'win32') return null;
  const ps = 'Get-CimInstance Win32_Process | Select-Object Name,ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress';
  const list = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8', maxBuffer: 64 << 20 }));
  const mine = new Set([process.pid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of list) if (!mine.has(p.ProcessId) && mine.has(p.ParentProcessId)) { mine.add(p.ProcessId); grew = true; }
  }
  const heavy = list.find((p) => !mine.has(p.ProcessId) && (
    /^(cargo|rustc|ffmpeg)\.exe$/i.test(p.Name)
    || (p.Name === 'chrome.exe' && /--headless/.test(p.CommandLine ?? '') && !/--type=/.test(p.CommandLine))
    || (p.Name === 'node.exe' && /scripts[\\/](test|check|probar|release|build)|vite build|wrangler(\.js)? |tauri build/.test(p.CommandLine ?? ''))));
  if (heavy) return `${heavy.Name} ${heavy.ProcessId}`;
  try { // compilaciones dentro de WSL, sin arrancarla si está parada
    if (!execFileSync('wsl.exe', ['-l', '--running'], { encoding: 'utf16le' }).includes('Ubuntu')) return null;
    const found = execFileSync('wsl.exe', ['-d', 'Ubuntu', '--exec', 'pgrep', '-l', '^(make|cc1|cc1plus|arm-none-eabi.*|cargo|rustc|ffmpeg)$'], { encoding: 'utf8' });
    return `WSL ${found.trim().split('\n')[0]}`;
  } catch { return null; } // pgrep sale con 1 si no hay nada
}
async function whenIdle(c) {
  for (let who = busy(); who; who = busy()) {
    console.log(`${new Date().toISOString()} ${stem(c)} espera: ${who}`);
    await new Promise((done) => { setTimeout(done, 60000); });
  }
}
const pending = queue.filter((c) => !existsSync(result(c)));
report();
const together = pending.filter((c) => jobs > 1 && !alone(c.id));
for (const c of pending.filter((p) => !together.includes(p))) { await whenIdle(c); await run(c, 0); }
await Promise.all(Array.from({ length: jobs }, async (_, slot) => {
  for (let c = together.shift(); c; c = together.shift()) { await whenIdle(c); await run(c, slot); }
}));
const failed = report();
console.log(`fin: ${failed} fallos. ${join(out, 'resultado.txt')}`);
process.exit(failed ? 1 : 0);

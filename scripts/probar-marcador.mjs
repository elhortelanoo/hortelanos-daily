#!/usr/bin/env node
// Para probar el marcador en el PC sin tocar nada de verdad:  npm run probar:marcador
//
// Un solo proceso sirve la web y, en /api, el Worker de verdad (services/ranking-api/src) sobre SQLite
// en memoria con datos inventados (ranking, marcador, Horte y Pokédex de todos). No hace falta instalar nada (node:sqlite viene con Node).
// El ranking real queda fuera de alcance por dos lados: la web recibe un ranking-config.json que apunta
// aquí (el del repo no se toca) y una CSP que solo le deja conectar con este mismo servidor.
// Solo escucha en 127.0.0.1. Todo se borra al cerrar (Ctrl+C).
//
//   node scripts/probar-marcador.mjs [--port 8934] [--no-abrir]
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../services/ranking-api/src/index.js';
import { clearMarcadorCache } from '../services/ranking-api/src/marcador.js';
import { clearPokedexCache, handlePokedex } from '../services/ranking-api/src/pokedex.js';
import { madridDate } from '../services/ranking-api/src/http.js';
import { ALLOWED_GAMES, expectedSeed } from '../services/ranking-api/src/seed.js';
import { createHarness } from '../services/ranking-api/test/harness.js';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const DEFAULT_PORT = 8934;
/** Solo este servidor: ni el Worker de verdad ni ningún otro sitio. */
export const CSP = "connect-src 'self' blob: data:; img-src 'self' data: blob:; media-src 'self' data: blob:; "
  + "frame-src 'self'; form-action 'self'";

const SERVED = new Set(['shell', 'runner', 'shared', 'catalog', 'games', 'docs', 'icons', 'index.html', 'manifest.webmanifest']);
const SHORTCUT = 'dev/probar-atajo.js';
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
};

// --- Datos inventados ------------------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, '0');
/** La fecha del reloj del PC, que es la que usa la web. */
export function localDate(at = new Date()) {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}
const daysBefore = (date, n) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

/**
 * La Pokédex de verdad cuenta desde el 30/12/2026; aquí, desde los días inventados. Solo lo puede
 * hacer este probador, que llama él mismo a `handlePokedex`: el Worker no admite otro inicio.
 */
export const probeSince = (today) => daysBefore(today, 12);

const block = (from) => [from, from + 1, from + 2, from + 3, from + 4];
/**
 * Equipos INVENTADOS (números seguidos de la Pokédex), no los del banco. `null` = día sin equipo
 * cargado. Hoy y mañana llevan 1001-1006: nunca deben salir. Cintia no tiene ninguno (Pokédex vacía).
 */
function fakeTeam(game, back) {
  if (back <= 0) return [1001, 1002, 1003, 1004, 1005, 1006];
  const k = back % 4;
  if (game === 'dailygold') return back === 3 ? null : [25, ...block(1 + 5 * k)];
  if (game === 'dailyred') return back === 2 ? [129, 130, 131, 132, 134, 135] : [133, ...block(152 + 5 * k)];
  if (game === 'dailysteven') return [6, ...block(252 + 5 * k)];
  return null;
}

const NAMES = ['ana', 'bruno', 'carla', 'dario', 'elena', 'fabio', 'gala', 'hugo', 'iris', 'jon', 'kira', 'leo'];
const PLACES = ['de.mentira', 'inventado', 'de.prueba', 'falso'];
const handle = (i) => `${NAMES[i % NAMES.length]}.${PLACES[Math.floor(i / NAMES.length) % PLACES.length]}`;

/**
 * Llena la base local. Horte: publicado en Gold, jugado sin publicar en Red, sin jugar en los otros.
 * Devuelve nada: todo queda en la base.
 */
export function seed(h, { now = Date.now(), today = localDate(new Date(now)) } = {}) {
  let state = 20260101;
  const rand = (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * n);
  };
  const sql = [];
  const q = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
  const insert = (table, row) => sql.push(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(q).join(', ')})`);
  const counters = new Map();
  const add = (game, date, mode, fight) => {
    for (const day of [date, 'all']) {
      const key = `${game}|${day}|${mode}`;
      const c = counters.get(key) ?? {
        game_id: game, play_date: day, mode, started: 0, wins: 0, losses: 0, lefts: 0,
        streak: 0, best_streak: 0, best_turns: null, perfect: 0, newcomers: 0,
      };
      c.started += 1;
      if (serial % 5 < 2) c.newcomers += 1; // dos personas por cada cinco combates
      if (fight.result === 'won') {
        c.wins += 1;
        c.streak = 0;
        c.best_turns = c.best_turns === null ? fight.turns : Math.min(c.best_turns, fight.turns);
        if (fight.alive_count === 6) c.perfect += 1;
      } else if (fight.result) {
        c[fight.result === 'lost' ? 'losses' : 'lefts'] += 1;
        c.streak += 1;
        c.best_streak = Math.max(c.best_streak, c.streak);
      }
      counters.set(key, c);
    }
  };

  // Cuántos combates por daily y modo hoy, y cuántos de cada 100 se ganan.
  const plan = { dailygold: [164, 9, 41], dailyred: [132, 14, 28], dailysteven: [97, 6, 19], dailycintia: [88, 8, 12] };
  let serial = 0;
  for (const game of ALLOWED_GAMES) {
    const [fights, odds, chill] = plan[game] ?? [60, 10, 10];
    // De los días más antiguos a hoy, para que las rachas salgan en orden.
    for (let back = 12; back >= 0; back -= 1) {
      const date = daysBefore(today, back);
      for (const mode of ['daily', 'lloron']) {
        let total = mode === 'daily' ? (back ? 20 + rand(fights) : fights) : (back ? rand(chill) : chill);
        // Para la Pokédex: un día de Red con muy pocos combates y Steven sin victorias hasta ayer.
        if (game === 'dailyred' && back === 2 && mode === 'daily') total = 7;
        const chance = game === 'dailysteven' && back ? 0 : odds;
        let winners = 0;
        for (let i = 0; i < total; i += 1) {
          serial += 1;
          const result = rand(100) < (mode === 'daily' ? chance : odds * 4) ? 'won' : rand(10) < 8 ? 'lost' : 'left';
          const fight = {
            result,
            turns: result === 'won' ? 14 + rand(40) : 5 + rand(30),
            rivals_down: result === 'won' ? 6 : rand(6),
            alive_count: result === 'won' ? 1 + rand(6) : 0,
          };
          add(game, date, mode, fight);
          const device = `mentira-${serial}`;
          const at = back ? Date.parse(`${date}T${pad(8 + rand(12))}:${pad(rand(60))}:00Z`) : now - 3_600_000 * rand(10) - rand(3_600_000);
          let name = null;
          if (result === 'won' && mode === 'daily' && winners < 36) {
            name = handle(winners);
            winners += 1;
            insert('daily_wins', {
              id: `w-${serial}`, game_id: game, play_date: date, seed: expectedSeed(game, date), instagram: name,
              device_id: device, won_at: new Date(at).toISOString(), alive_count: fight.alive_count, turns: fight.turns, verified: 1,
            });
          }
          // Los intentos sueltos solo se guardan 8 días.
          if (back <= 1) {
            insert('attempts', {
              game_id: game, play_date: date, mode, device_id: device, attempt_id: `intento-${serial}`, instagram: name,
              opened_at: at - 600_000, closed_at: at, ...fight, counted: 1, open_token: 't', close_token: 't',
            });
          }
        }
      }
    }
    // Unos cuantos «peleando ahora mismo».
    for (let i = 0; i < 3 + rand(9); i += 1) {
      serial += 1;
      add(game, today, 'daily', { result: null });
      insert('attempts', {
        game_id: game, play_date: today, mode: 'daily', device_id: `mentira-${serial}`, attempt_id: `intento-${serial}`,
        opened_at: now - 1000 * rand(500), counted: 1, open_token: 't',
      });
    }
  }
  const extraWin = (game, date, name, at, turns = null) => insert('daily_wins', {
    id: `w-${name}-${game}-${date}`, game_id: game, play_date: date, seed: expectedSeed(game, date), instagram: name,
    device_id: `mentira-${name}`, won_at: new Date(at).toISOString(), alive_count: turns === null ? null : 3, turns, verified: 1,
  });
  for (const game of ALLOWED_GAMES) {
    // El más rápido de hoy llega el último: así no es el primero.
    serial += 1;
    add(game, today, 'daily', { result: 'won', turns: 9, alive_count: 3 });
    extraWin(game, today, 'rayo.inventado', now - 30_000, 9);
    // Sin turnos guardados (como las victorias antiguas): en «Más rápidos» sale al final, sin cifra.
    extraWin(game, today, 'sinturnos.de.mentira', now - 60_000);
    for (const back of [4, 5, 6]) {
      const date = daysBefore(today, back);
      extraWin(game, date, 'antigua.de.mentira', Date.parse(`${date}T12:00:00Z`));
    }
    for (let back = 12; back >= -1; back -= 1) {
      const team = fakeTeam(game, back);
      if (team) insert('official_teams', { game_id: game, play_date: daysBefore(today, back), species: JSON.stringify(team) });
    }
  }
  for (const row of counters.values()) insert('battle_counters', row);

  const horte = (game, fight, publishedAt) => {
    insert('horte_days', { game_id: game, play_date: today, opened_at: now - 5_400_000, ...fight, published_at: publishedAt });
    insert('attempts', {
      game_id: game, play_date: today, mode: 'daily', device_id: 'mentira-horte', attempt_id: `intento-horte-${game}`,
      instagram: 'elhortelanoo', opened_at: now - 5_400_000, closed_at: now - 4_800_000, ...fight,
      counted: 0, open_token: 't', close_token: 't',
    });
    if (fight.result === 'won') {
      insert('daily_wins', {
        id: `w-horte-${game}`, game_id: game, play_date: today, seed: expectedSeed(game, today), instagram: 'elhortelanoo',
        device_id: 'mentira-horte', won_at: new Date(now - 4_800_000).toISOString(), alive_count: fight.alive_count,
        turns: fight.turns, verified: 1,
      });
    }
  };
  horte('dailygold', { result: 'won', turns: 31, rivals_down: 6, alive_count: 2 }, new Date(now - 3_600_000).toISOString());
  horte('dailyred', { result: 'lost', turns: 24, rivals_down: 4, alive_count: 0 }, null);

  h.exec(`BEGIN; ${sql.join(';\n')}; COMMIT;`);
}

// --- Servidor ---------------------------------------------------------------------------------------

async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 512 * 1024) break;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const page = (title, html) => `<!doctype html><html lang="es"><meta charset="utf-8"><title>${title}</title>
<body style="font:18px system-ui;margin:40px;background:#111;color:#eee">${html}</body></html>`;

/** Borra lo que este navegador guardó de ESTE puerto y va al menú. No toca la web de verdad. */
/** Dónde mirar cada cosa nueva. Lo mismo en la consola y en la página. */
export const GUIDE = [
  ['Ranking de hoy', 'En el menú, panel del ranking: «Primeros» y «Más rápidos». rayo.inventado es el más rápido, no el primero; sinturnos.de.mentira va al final, sin cifra («Ver más»).'],
  ['Ranking histórico', 'Pestaña «Histórico» del mismo panel, también con las dos vistas. antigua.de.mentira no tiene turnos. Si ganas con tu @, sales tú.'],
  ['Pokédex de todos', 'Botón «Pokédex» del menú, pestaña «Todos». Equipos inventados. Gold y Red con datos (Red tiene alguno con pocos combates), Steven sin victorias, Cintia vacía. Lo de hoy no sale.'],
  ['Marcador', 'La tira de arriba del menú: hoy, por daily, histórico y Chill.'],
  ['Tú contra Horte', 'Gana o pierde en Gold (Horte ya publicó). En Red aún no: termina tu combate y abre /publicar-horte?juego=dailyred.'],
  ['Jugar', 'Entra en un daily, «Jugar», @ inventado. En el combate, abajo a la izquierda, atajo para ganar o perder rápido.'],
  ['Combate a medias', 'Empieza un combate, elige un ataque, cierra la pestaña (no esta ventana) y vuelve a /shell/ al mismo daily: «Seguir el combate» o «Rendirme». No uses el atajo antes de cerrar.'],
  ['Salir', '«Salir» a mitad de combate cuenta para el rival. Luego no puedes repetir ni cambiar de @.'],
];

const guideHtml = `<h1 style="font-size:22px">Prueba local: todo es inventado</h1><dl>${GUIDE
  .map(([where, what]) => `<dt style="color:#fc0;margin-top:14px">${where}</dt><dd style="margin:2px 0 0">${what}</dd>`).join('')}</dl>
<p style="margin-top:20px"><a style="color:#8cf" href="/shell/">Abrir el menú</a> (se abre en esta pestaña; para volver aquí, /ayuda)</p>`;

/** Borra lo que este navegador guardó de ESTE puerto y enseña la guía. No toca la web de verdad. */
const CLEAN_PAGE = page('Prueba local', `<div id="guia" hidden>${guideHtml}</div><p id="espera">Empezando de cero…</p><script type="module">
localStorage.clear(); sessionStorage.clear();
try { for (const k of await caches.keys()) await caches.delete(k); } catch {}
try { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch {}
document.getElementById('espera').remove();
document.getElementById('guia').hidden = false;
</script>`);

export async function startProbe({ port = DEFAULT_PORT, now = Date.now() } = {}) {
  let h;
  const reset = () => {
    h?.close();
    h = createHarness();
    seed(h, { now });
  };
  reset();
  let ips = 0;
  let origin = '';

  const since = () => probeSince(localDate(new Date(now)));

  async function api(req, res, url) {
    ips += 1;
    const headers = {
      'content-type': req.headers['content-type'] ?? 'application/json',
      // Una IP por petición: el límite de Cloudflare no pinta nada probando en un PC.
      'cf-connecting-ip': `10.${(ips >> 16) & 255}.${(ips >> 8) & 255}.${ips & 255}`,
    };
    const request = new Request(`${origin}${url.pathname.slice(4)}${url.search}`, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await body(req),
    });
    // La Pokédex, con el inicio inventado; todo lo demás, el Worker tal cual.
    const response = req.method === 'GET' && url.pathname === '/api/pokedex'
      ? await handlePokedex(request, { DB: h.DB }, { since: since() })
      : await worker.fetch(request, { DB: h.DB }, { waitUntil: (p) => p.catch(() => {}) });
    const out = Object.fromEntries(response.headers);
    out['cache-control'] = 'no-store';
    res.writeHead(response.status, out);
    res.end(Buffer.from(await response.arrayBuffer()));
  }

  function send(res, status, type, content, extra = {}) {
    res.writeHead(status, {
      'Content-Type': type,
      'Content-Security-Policy': CSP,
      'Cache-Control': 'no-store',
      ...extra,
    });
    res.end(content);
  }

  const html = (res, content, status = 200) => send(res, status, types['.html'], content);
  const missing = (res) => send(res, 404, 'text/plain; charset=utf-8', 'No existe');

  async function handle(req, res) {
    const url = new URL(req.url, origin);
    const path = decodeURIComponent(url.pathname);
    if (path === '/api' || path.startsWith('/api/')) return api(req, res, url);
    if (path === '/') return send(res, 302, 'text/plain', '', { Location: '/shell/' });
    if (path === '/reiniciar') {
      reset();
      clearMarcadorCache();
      clearPokedexCache();
      return html(res, CLEAN_PAGE);
    }
    if (path === '/ayuda') return html(res, page('Prueba local', guideHtml));
    if (path === '/publicar-horte') {
      const game = url.searchParams.get('juego') || 'dailyred';
      if (!ALLOWED_GAMES.includes(game)) return html(res, page('No', '<p>Ese juego no existe.</p>'), 400);
      h.exec(`UPDATE horte_days SET published_at = COALESCE(published_at, '${new Date().toISOString()}')
        WHERE game_id = '${game}' AND play_date = '${madridDate()}'`);
      clearMarcadorCache();
      const row = h.query(`SELECT result FROM horte_days WHERE game_id = '${game}' AND play_date = '${madridDate()}'`)[0];
      return html(res, page('Horte', row
        ? `<p>Publicado el combate de Horte de ${game}.</p><p>Vuelve al <a style="color:#8cf" href="/shell/">menú</a> y espera un minuto (o recarga).</p>`
        : `<p>Horte no ha jugado hoy ${game}: no hay nada que publicar.</p>`));
    }
    // La copia para jugar sin conexión no pinta nada aquí: así no se queda nada pegado.
    if (path === '/sw.js') return missing(res);
    if (path.endsWith('/ranking-config.json')) {
      const config = JSON.parse(await readFile(join(root, 'shared/ranking-config.json'), 'utf8'));
      config.apiUrl = `${origin}/api`;
      return send(res, 200, types['.json'], JSON.stringify(config));
    }

    let file = normalize(join(root, path));
    const rel = relative(root, file).split(sep);
    if (!SERVED.has(rel[0]) && rel.join('/') !== SHORTCUT) return missing(res);
    try {
      if ((await stat(file)).isDirectory()) {
        if (!url.pathname.endsWith('/')) return send(res, 302, 'text/plain', '', { Location: `${url.pathname}/${url.search}` });
        file = join(file, 'index.html');
      }
      let content = await readFile(file);
      // El atajo de la prueba solo existe aquí: se añade al vuelo, en el repo no cambia nada.
      if (rel.join('/') === 'runner' || rel.join('/') === 'runner/index.html') {
        content = content.toString('utf8').replace('</body>', `<script type="module" src="/${SHORTCUT}"></script>\n</body>`);
      }
      return send(res, 200, types[extname(file)] || 'application/octet-stream', content);
    } catch {
      return missing(res);
    }
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(err);
      if (!res.headersSent) send(res, 500, 'text/plain; charset=utf-8', 'Error');
      else res.end();
    });
  });
  await new Promise((done, failed) => {
    server.once('error', failed);
    server.listen(port, '127.0.0.1', done);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin,
    get db() { return h; },
    close: () => new Promise((done) => {
      server.closeAllConnections();
      server.close(() => { h.close(); done(); });
    }),
  };
}

function openBrowser(url) {
  const [command, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch { /* se abre a mano */ }
}

const help = (origin) => `
  PRUEBA LOCAL  (todo es inventado: no toca el ranking de verdad)

  Menú:   ${origin}/shell/
  Guía:   ${origin}/ayuda

${GUIDE.map(([where, what]) => `  ${where}\n    ${what}`).join('\n')}

  Empezar de cero:  ${origin}/reiniciar
  Cerrar:           Ctrl+C en esta ventana
`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--port');
  const port = at >= 0 ? Number(args[at + 1]) : DEFAULT_PORT;
  let probe;
  try {
    probe = await startProbe({ port });
  } catch (err) {
    console.error(err.code === 'EADDRINUSE'
      ? `El puerto ${port} está ocupado: ¿ya tienes la prueba abierta en otra ventana?`
      : err);
    process.exit(1);
  }
  console.log(help(probe.origin));
  // Cada arranque empieza limpio en el navegador y en la base.
  if (!args.includes('--no-abrir')) openBrowser(`${probe.origin}/reiniciar`);
  const stop = () => { void probe.close().then(() => process.exit(0)); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

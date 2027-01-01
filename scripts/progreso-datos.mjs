// Datos inventados para probar «Tu progreso» (historiales vacío, corto y largo, y respuestas del ranking) y
// un menú abierto en Chrome con ellos. Nunca se toca el ranking real: se corta todo lo que no sea este servidor.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const json = (path) => JSON.parse(readFileSync(`${ROOT}${path}`, 'utf8'));
const addDays = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const madridToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
export const GAMES = ['dailygold', 'dailyred', 'dailysteven', 'dailycintia'];
const VARIANTS = { dailysteven: ['aura', 'blasco'], dailycintia: ['dp', 'pt', 'new'] }; // solo las que se enseñan

/** Números siempre iguales: las capturas y las pruebas no cambian de una vez a otra. */
function dice(seed) {
  let s = seed >>> 0;
  return (n) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
}

/** { stats, history } de un daily: `days` días hasta ayer; gana 2 de cada 3. */
export function sampleGame(id, days, { seed = 7, until = addDays(madridToday(), -1), source = id } = {}) {
  const names = json(`games/${source}/archive/names-es.json`);
  const species = Object.keys(names.species).map(Number);
  const moves = Object.keys(names.moves).map(Number).filter((n) => n > 0);
  const items = Object.keys(names.items).map(Number).filter((n) => n > 0);
  const rnd = dice(seed + GAMES.indexOf(source) * 101);
  const out = {};
  let wins = 0; let winStreak = 0; let last = null;
  for (let i = 0; i < days; i += 1) {
    const date = addDays(until, i - days + 1);
    const won = rnd(3) > 0;
    const team = Array.from({ length: 6 }, () => ({
      id: species[rnd(species.length)], level: 100, item: items[rnd(items.length)], moves: Array.from({ length: 4 }, () => moves[rnd(moves.length)]),
      personality: rnd(2 ** 31), otId: rnd(2 ** 31), shiny: rnd(12) === 0,
    }));
    out[date] = {
      result: won ? 'won' : 'lost', end: 'battle', at: Date.parse(`${date}T18:00:00Z`), content: null, rom: null, team, teamSource: 'rom', dayNumber: i + 1, streak: i + 1,
      ...(won ? { final: { turns: 6 + rnd(30), hp: team.map(() => ({ hp: rnd(2) ? 1 + rnd(300) : 0, max: 320 })) } } : {}),
      ...(VARIANTS[source] && id === source ? { rival: { v: VARIANTS[source][rnd(VARIANTS[source].length)] } } : {}),
    };
    if (won) { wins += 1; winStreak += 1; } else winStreak = 0;
    last = date;
  }
  return {
    history: { v: 2, game: id, days: out, pending: null },
    stats: days ? { wins, losses: days - wins, winStreak, dayStreak: days, lastPlayed: last, lastResult: winStreak ? 'won' : 'lost', pending: null } : null,
  };
}

/** localStorage de un jugador: 'vacio' | 'corto' | 'largo'. */
export function sampleStorage(kind, ids = GAMES) {
  const days = { vacio: 0, corto: 3, largo: 75 }[kind];
  const out = {};
  for (const id of ids) {
    const { history, stats } = sampleGame(id, days, { source: GAMES.includes(id) ? id : 'dailygold' });
    if (!days) continue;
    out[`hortelano:${id}:history`] = JSON.stringify(history);
    out[`hortelano:${id}:stats`] = JSON.stringify(stats);
  }
  return out;
}

/** Respuesta de GET /pokedex. Faltan algunas especies, y las últimas tienen menos de 20 combates. */
export function samplePokedex(total = 386, missing = 16) {
  const rnd = dice(99);
  const ids = Array.from({ length: total }, (_, i) => i + 1).filter((id) => id % Math.floor(total / missing) !== 13);
  const species = ids.map((id, i) => { const fights = i % 11 === 5 ? 4 + rnd(15) : 60 + rnd(260); return { species: id, fights, wins: Math.round(fights * (0.02 + rnd(40) / 100)) }; });
  return { since: '2026-12-30', until: '2026-12-31', fights: 9777, wins: 1222, pokemon: species.length, days: 2, days_with_team: 2, species };
}

const counts = (rivals, players, extra = {}) => ({ fights: rivals + players, rivals, players, fighting: 0, streak: 0, best_streak: 12, perfect: 3, people: 40, best_turns: 8, ...extra });
/** Respuesta de GET /marcador. */
export const sampleMarcador = (ids = GAMES) => ({
  today: counts(312, 28), games: Object.fromEntries(ids.map((id) => [id, counts(78, 7)])),
  all_time: {
    ...counts(23830, 4007, { best_turns: 5 }),
    games: Object.fromEntries(ids.map((id, i) => [id, counts(4540 + 800 * i, 722 + 150 * i, { best_streak: 20 + i * 7, best_turns: 5 + i })])),
    hardest_day: { game_id: ids.at(-1), fights: 62, players: 2 },
  },
});

/**
 * Página del menú con un historial. `api.mode`: 'ok' | 'offline' | 'hold'. `extra`: dailies de más, copias del
 * de Gold con otro nombre, para comprobar que uno nuevo entra solo.
 */
export async function openMenu(browser, base, { lang = 'es', width = 1440, height = 1000, kind = 'largo', mode = 'ok', extra = 0, storage = {}, calm = true } = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const touch = width < 700;
  const api = { mode, asked: [], held: [], local: [] };
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport({ width, height, hasTouch: touch, isMobile: touch });
  if (calm) await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.setBypassServiceWorker(true);
  const fakes = Array.from({ length: extra }, (_, i) => `dailynuevo${i + 1}`);
  const ids = [...GAMES, ...fakes];
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = new URL(req.url());
    const answer = (body, status = 200) => req.respond({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
    if (url.origin === base) {
      api.local.push(url.pathname);
      if (fakes.length && url.pathname === '/catalog/catalog.json') {
        const catalog = json('catalog/catalog.json');
        const gold = catalog.games.find((g) => g.id === 'dailygold');
        fakes.forEach((id, i) => catalog.games.push({ ...gold, id, name: `Daily Nuevo ${i + 1}`, boss: `NUEVO ${i + 1}`, packPath: `games/${id}` }));
        answer(catalog); return;
      }
      const fake = /^\/games\/(dailynuevo\d)\/(.*)$/.exec(url.pathname);
      if (fake) {
        if (fake[2] === 'game.manifest.json') {
          const m = json('games/dailygold/game.manifest.json');
          answer({ ...m, id: fake[1], name: fake[1], client: { ...m.client, statsKey: `hortelano:${fake[1]}:stats`, bossLabel: `NUEVO ${fake[1].at(-1)}` } });
        } else if (fake[2].endsWith('.json')) answer(json(`games/dailygold/${fake[2]}`));
        else req.abort();
        return;
      }
      req.continue(); return;
    }
    if (/^(data|blob):/.test(url.protocol)) { req.continue(); return; }
    if (req.method() !== 'GET') { req.abort(); return; }
    api.asked.push(url.pathname + url.search);
    const reply = () => {
      if (url.pathname === '/health') answer({ ok: true, games: ids });
      else if (url.pathname === '/pokedex') { const game = url.searchParams.get('game'); answer({ game_id: game, ...samplePokedex(game === 'dailycintia' ? 493 : 386) }); } else if (url.pathname === '/marcador') answer(sampleMarcador(ids));
      else answer({ entries: [] });
    };
    if (api.mode === 'offline') req.abort('internetdisconnected');
    else if (api.mode === 'hold') api.held.push(reply);
    else reply();
  });
  await page.goto(`${base}/shell/`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((s, l) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); localStorage.setItem('hortelano:lang', l); }, { ...sampleStorage(kind, ids), ...storage }, lang);
  await page.reload({ waitUntil: 'networkidle2' });
  return { ctx, page, errors, api };
}

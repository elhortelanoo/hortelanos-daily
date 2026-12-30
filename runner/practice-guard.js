// Qué días se pueden practicar: solo los que ya han pasado. El servidor de desarrollo (scripts/serve.mjs) no
// tiene ese límite; ni la web ni la app de escritorio lo son, aunque la app también se sirva desde 127.0.0.1.

import { addDays, today } from './daily.js';

export const DAYS_AHEAD = 400;
const TIMEOUT_MS = 2500;

const earliest = (dates) => dates.reduce((a, b) => (b < a ? b : a));
const latest = (dates) => dates.reduce((a, b) => (b > a ? b : a));

/** El día en España, que es el del ranking. */
export function madridDay(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now);
    const get = (type) => parts.find((p) => p.type === type).value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return today(now);
  }
}

/** Primer día que aún no se puede practicar: hoy, aquí o en España, el que vaya más atrasado. */
export const firstClosedDay = (now = new Date()) => earliest([today(now), madridDay(now)]);

/** Las semillas de los días sin pasar. `clocks`: la hora del aparato y, si se sabe, la de verdad. Puro. */
export function closedSeeds({ seedFor, clocks }) {
  const seeds = new Set();
  const end = addDays(latest(clocks.map((now) => today(now))), DAYS_AHEAD);
  for (let date = earliest(clocks.map(firstClosedDay)); date <= end; date = addDays(date, 1)) seeds.add(seedFor(date));
  return seeds;
}

export const isClosedSeed = (seed, options) => closedSeeds(options).has(seed);

const limited = (request, init) => request(init.url, { method: init.method, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });

/** Solo lo contesta scripts/serve.mjs. Sin respuesta clara, no es desarrollo. */
export async function isDevServer({ hostname = location.hostname, request = (...a) => fetch(...a) } = {}) {
  if (!['127.0.0.1', 'localhost'].includes(hostname)) return false;
  try {
    const res = await limited(request, { url: '/__dev', method: 'GET' });
    return res.ok && (await res.json())?.dev === true;
  } catch {
    return false;
  }
}

/** La hora del servidor de la página, o null (sin red). */
export async function serverClock({ request = (...a) => fetch(...a), url = location.pathname } = {}) {
  try {
    const res = await limited(request, { url, method: 'HEAD' });
    const time = Date.parse(res.headers.get('date') ?? '');
    return Number.isFinite(time) ? new Date(time) : null;
  } catch {
    return null;
  }
}

export function createPracticeGuard({ seedFor, dev = isDevServer, clock = serverClock, now = () => new Date() }) {
  let developing = null;
  return {
    /** Se mira cada vez: la página puede llevar abierta desde ayer. */
    async allows(seed) {
      developing ??= dev();
      if (await developing) return true;
      const real = await clock();
      return !isClosedSeed(seed, { seedFor, clocks: real ? [now(), real] : [now()] });
    },
  };
}

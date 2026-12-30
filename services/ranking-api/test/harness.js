import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import currentWorker from '../src/index.js';
import { clearMarcadorCache } from '../src/marcador.js';
import { clearPokedexCache } from '../src/pokedex.js';

// Shared by every harness of a test file: the rate limiter lives in the Worker module.
let ips = 0;
const nextIp = () => {
  ips += 1;
  return `10.${(ips >> 16) & 255}.${(ips >> 8) & 255}.${ips & 255}`;
};

/**
 * Runs the real Worker against in-memory SQLite (same queries as D1).
 * `upTo` applies only the migrations up to that number; `migrate()` applies the rest later.
 * `worker` swaps in another build of the Worker (the migration test runs the previous one).
 */
export function createHarness(extraEnv = {}, { upTo = Infinity, worker = currentWorker } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  clearMarcadorCache();
  clearPokedexCache();
  // Every migration, in order (new ones are picked up without editing this list).
  const migrations = new URL('../migrations/', import.meta.url);
  const pending = readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort();
  const migrate = (limit = Infinity) => {
    while (pending.length && Number.parseInt(pending[0], 10) <= limit) {
      sqlite.exec(readFileSync(new URL(pending.shift(), migrations), 'utf8'));
    }
  };
  migrate(upTo);
  // D1's run() reports affected rows as `meta.changes`; node:sqlite reports `changes`.
  const asD1 = (result) => ({ ...result, meta: { changes: Number(result.changes) } });
  // Every SQL text the Worker prepared, in order (to check query plans).
  const sqlLog = [];
  const DB = {
    // D1 batches are atomic; mirror that with a transaction.
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        // Like D1: a SELECT inside a batch hands back its rows.
        const results = statements.map((statement) => (statement.reads ? statement.all() : statement.run()));
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
    prepare(sql) {
      sqlLog.push(sql);
      // D1 uses numbered params (?1, ?2, a number may repeat); SQLite's driver here is positional,
      // so expand the arguments in order of appearance.
      const order = [...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1]) - 1);
      const statement = sqlite.prepare(sql.replace(/\?\d+/g, '?'));
      return {
        bind(...args) {
          const positional = order.map((i) => args[i]);
          return {
            reads: /^\s*(SELECT|WITH)\b|\bRETURNING\b/i.test(sql),
            first: () => statement.get(...positional),
            all: () => ({ results: statement.all(...positional) }),
            run: () => asD1(statement.run(...positional)),
          };
        },
      };
    },
  };
  const call = async (pathname, body) => {
    // A fresh IP per call: these tests are about rules, not about the soft rate limiter.
    const response = await worker.fetch(new Request('https://ranking.test' + pathname, {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': nextIp() },
    }), { DB, ...extraEnv });
    return [response.status, await response.json()];
  };
  // Raw response (for binary endpoints like /avatar/<handle>).
  const raw = (pathname) => worker.fetch(new Request('https://ranking.test' + pathname, {
    headers: { 'cf-connecting-ip': '198.51.100.7' },
  }), { DB });
  // Status and exact body text of a GET, each from its own address.
  const text = async (pathname) => {
    const response = await worker.fetch(new Request('https://ranking.test' + pathname, {
      headers: { 'cf-connecting-ip': nextIp() },
    }), { DB, ...extraEnv });
    return [response.status, await response.text()];
  };
  // Seed rows the API can't create (wins on past days).
  const exec = (sql) => sqlite.exec(sql);
  // Read rows straight from the database (to check what was stored).
  const query = (sql) => sqlite.prepare(sql).all().map((row) => ({ ...row }));
  // SQLite's plan for one statement ("SCAN t" = reads the whole table or index).
  const plan = (sql) => sqlite
    .prepare(`EXPLAIN QUERY PLAN ${sql.replace(/\?\d+/g, '?')}`)
    .all()
    .map((row) => row.detail);
  return { call, raw, text, DB, exec, query, plan, sqlLog, migrate, close: () => sqlite.close() };
}

/**
 * Freeze `new Date()` / `Date.now()` at `iso`; `clock.set(iso)` moves it, `clock.restore()` ends it.
 * Same trick as the Cintia event test, for code expiry and poll windows.
 */
export function freezeClock(iso) {
  const RealDate = Date;
  let now = RealDate.parse(iso);
  globalThis.Date = class extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(now); }
    static now() { return now; }
  };
  return {
    set(next) { now = RealDate.parse(next); },
    restore() { globalThis.Date = RealDate; },
  };
}

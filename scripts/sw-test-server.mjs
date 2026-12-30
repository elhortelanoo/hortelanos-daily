// Servidor de pruebas del service worker (lo arranca scripts/test-sw-browser.mjs): sirve el worktree y deja cortar la conexión o cambiar la versión del pack.
//   /__ctl?offline=1|0  &version=X (contentVersion de dailyred)   /__stats  → contadores
//   /__ctl?publish=A|B  como GitHub Pages: cada archivo se puede guardar 10 minutos (max-age=600), con ETag y 304.
//          En B, shell/app.js usa algo nuevo de shared/badges.js. «old=ruta,ruta»: archivos que la red de
//          distribución ya tenía guardados (cabecera Age) y que caducan en un segundo.   &reset=1 → contadores a cero
import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const ROOT = process.argv[2];
const PORT = Number(process.argv[3] || 8791);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.gz': 'application/gzip', '.txt': 'text/plain', '.mp4': 'video/mp4', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon' };
const state = { offline: false, version: null, romGets: 0, manifestHits: [], swHits: 0, publish: null, old: [], gets: 0, notModified: 0, bytes: 0, log: [] };

/** La web publicada: A tal cual; B, con un módulo que exporta algo nuevo y otro que lo usa. */
const published = (path, body, version) => {
  if (path === '/shell/app.js') {
    const uses = version === 'B' ? "import { novedad } from '../shared/badges.js';\n" : '';
    return Buffer.from(`${uses}window.__publicada = '${version}';\n${body}`);
  }
  if (path === '/shared/badges.js' && version === 'B') return Buffer.from(`${body}\nexport const novedad = 1;\n`);
  return body;
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__ctl') {
    if (url.searchParams.has('offline')) state.offline = url.searchParams.get('offline') === '1';
    if (url.searchParams.has('version')) state.version = url.searchParams.get('version') || null;
    if (url.searchParams.has('publish')) state.publish = url.searchParams.get('publish') || null;
    if (url.searchParams.has('old')) state.old = url.searchParams.get('old').split(',').filter(Boolean);
    if (url.searchParams.has('reset')) Object.assign(state, { gets: 0, notModified: 0, bytes: 0, log: [] });
    res.end(JSON.stringify(state)); return;
  }
  if (url.pathname === '/__stats') { res.end(JSON.stringify(state)); return; }
  if (state.offline) { req.socket.destroy(); return; }
  let path = decodeURIComponent(url.pathname);
  if (path.endsWith('/')) path += 'index.html';
  if (state.publish && path === '/shell') { res.writeHead(301, { Location: `/shell/${url.search}` }); res.end(); return; }
  const file = normalize(join(path === '/sw.js' && process.env.SW_FILE ? '' : ROOT, path === '/sw.js' && process.env.SW_FILE ? process.env.SW_FILE : path));
  if (!file.startsWith(normalize(ROOT)) && file !== normalize(process.env.SW_FILE ?? ROOT)) { res.writeHead(403); res.end(); return; }
  try {
    let body = await readFile(file);
    const headers = { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Content-Length': undefined };
    if (/\/rom\/[^/]+\.gz$/.test(path) && req.method === 'GET') state.romGets += 1;
    if (path.endsWith('/sw.js')) state.swHits += 1;
    if (path === '/games/dailyred/game.manifest.json') {
      state.manifestHits.push({ cc: req.headers['cache-control'] || null, pragma: req.headers.pragma || null });
      headers['Cache-Control'] = 'max-age=3600'; // caché HTTP larga: solo un fetch con no-store verá la versión nueva
      if (state.version) { const j = JSON.parse(body.toString('utf8')); j.contentVersion = state.version; body = Buffer.from(JSON.stringify(j)); }
    }
    if (state.publish) {
      body = published(path, body, state.publish);
      headers.ETag = `"${createHash('sha1').update(body).digest('hex').slice(0, 16)}"`;
      headers['Cache-Control'] = 'max-age=600';
      if (state.old.includes(path)) headers.Age = '599';
      const same = req.headers['if-none-match'] === headers.ETag;
      if (req.method === 'GET') {
        state.gets += 1;
        if (same) state.notModified += 1;
        else state.bytes += body.length;
        state.log.push(`${same ? 304 : 200} ${path}`);
      }
      if (same) { delete headers['Content-Length']; res.writeHead(304, headers); res.end(); return; }
    }
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404); res.end('no');
  }
}).listen(PORT, () => console.log(`m8server ${PORT}`));

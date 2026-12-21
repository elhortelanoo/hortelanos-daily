// Lector y escritor de zip mínimos, sin dependencias, para scripts/publish-pack.mjs y sus tests.
//
// Lee zips con entradas «stored» (0) o «deflate» (8), que es lo que hacen `zip`, GitHub Actions y
// los empaquetadores de los packs. Rechaza lo que un pack no debe traer: rutas que salen de la
// carpeta (`..`, absolutas, `\`, unidad `C:`), enlaces simbólicos, cifrado, zip64, entradas
// repetidas, y un tamaño descomprimido por encima del tope (zips bomba). No usa `unzip` del
// sistema: así el comportamiento y los mensajes son los mismos en Windows, Linux y la CI.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

export const LIMITS = Object.freeze({ maxEntries: 5000, maxBytes: 256 * 1024 * 1024 });

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Nombre de entrada válido y seguro, o lanza. Devuelve el nombre sin la barra final. */
export function safeEntryName(raw) {
  if (typeof raw !== 'string' || raw === '') throw new Error('El zip tiene una entrada sin nombre.');
  if (raw.includes('\0') || raw.includes('\\')) throw new Error(`El zip tiene una ruta no valida: ${JSON.stringify(raw)}.`);
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) throw new Error(`El zip tiene una ruta absoluta: ${raw}.`);
  const name = raw.endsWith('/') ? raw.slice(0, -1) : raw;
  if (name.split('/').some((p) => p === '' || p === '.' || p === '..')) throw new Error(`El zip tiene una ruta que sale de la carpeta: ${raw}.`);
  return name;
}

/**
 * Entradas del zip: `{ name, isDir, method, size, read() }`. `read()` descomprime y comprueba CRC.
 * Lanza ante cualquier cosa que un pack no debe traer (ver arriba).
 */
export function readZip(buf, limits = LIMITS) {
  const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i -= 1) {
    if (bytes.readUInt32LE(i) === SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('No es un zip valido (no tiene directorio central).');
  const count = bytes.readUInt16LE(eocd + 10);
  const cdSize = bytes.readUInt32LE(eocd + 12);
  const cdOffset = bytes.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new Error('Zip64 no esta soportado.');
  if (count > limits.maxEntries) throw new Error(`El zip tiene ${count} entradas (maximo ${limits.maxEntries}).`);

  const entries = [];
  const seen = new Set();
  let total = 0;
  let at = cdOffset;
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > bytes.length || bytes.readUInt32LE(at) !== SIG_CENTRAL) throw new Error('Directorio central del zip dañado.');
    const madeBy = bytes.readUInt16LE(at + 4);
    const flags = bytes.readUInt16LE(at + 8);
    const method = bytes.readUInt16LE(at + 10);
    const crc = bytes.readUInt32LE(at + 16);
    const csize = bytes.readUInt32LE(at + 20);
    const usize = bytes.readUInt32LE(at + 24);
    const nameLen = bytes.readUInt16LE(at + 28);
    const extraLen = bytes.readUInt16LE(at + 30);
    const commentLen = bytes.readUInt16LE(at + 32);
    const external = bytes.readUInt32LE(at + 38);
    const local = bytes.readUInt32LE(at + 42);
    const rawName = bytes.toString('utf8', at + 46, at + 46 + nameLen);
    at += 46 + nameLen + extraLen + commentLen;

    const isDir = rawName.endsWith('/');
    const name = safeEntryName(rawName);
    if (flags & 1) throw new Error(`El zip tiene una entrada cifrada: ${name}.`);
    if (csize === 0xffffffff || usize === 0xffffffff) throw new Error('Zip64 no esta soportado.');
    // Host «Unix» (3): los 16 bits altos del atributo externo son el modo; 0o120000 es un enlace.
    if (madeBy >> 8 === 3 && ((external >>> 16) & 0o170000) === 0o120000) throw new Error(`El zip contiene enlaces simbolicos (${name}).`);
    if (seen.has(name)) throw new Error(`El zip repite la entrada ${name}.`);
    seen.add(name);
    total += usize;
    if (total > limits.maxBytes) throw new Error(`El zip descomprimido pasa de ${limits.maxBytes} bytes.`);

    entries.push({
      name, isDir, method, size: usize,
      read() {
        if (isDir) return Buffer.alloc(0);
        if (local + 30 > bytes.length || bytes.readUInt32LE(local) !== SIG_LOCAL) throw new Error(`Cabecera local dañada en ${name}.`);
        const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
        const raw = bytes.subarray(start, start + csize);
        if (raw.length !== csize) throw new Error(`Datos truncados en ${name}.`);
        let out;
        if (method === 0) out = Buffer.from(raw);
        else if (method === 8) out = inflateRawSync(raw, { maxOutputLength: Math.max(usize, 1) });
        else throw new Error(`Metodo de compresion ${method} no soportado en ${name}.`);
        if (out.length !== usize) throw new Error(`Tamaño incorrecto en ${name}.`);
        if (crc32(out) !== crc) throw new Error(`CRC incorrecto en ${name}: el zip esta dañado.`);
        return out;
      },
    });
  }
  return entries;
}

/** Descomprime en `dir` (que debe existir o se crea). Devuelve las rutas de los archivos escritos. */
export function unzipTo(buf, dir, limits = LIMITS) {
  const root = resolve(dir);
  mkdirSync(root, { recursive: true });
  const written = [];
  for (const e of readZip(buf, limits)) {
    const target = resolve(join(root, ...e.name.split('/')));
    if (target !== root && !target.startsWith(root + sep)) throw new Error(`El zip sale de la carpeta: ${e.name}.`);
    if (e.isDir) { mkdirSync(target, { recursive: true }); continue; }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, e.read());
    written.push(e.name);
  }
  return written;
}

/**
 * Zip de prueba. `entries`: `{ name, data?: Buffer|string, method?: 0|8, symlink?: boolean }`.
 * `name` no se valida: así los tests pueden fabricar zips malos (`../x`, enlaces…).
 */
export function makeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data ?? '');
    const method = e.method ?? 8;
    const body = method === 8 ? deflateRawSync(data) : data;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(SIG_LOCAL, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(SIG_CENTRAL, 0); central.writeUInt16LE((3 << 8) | 20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28);
    const mode = e.symlink ? 0o120777 : e.name.endsWith('/') ? 0o040755 : 0o100644;
    central.writeUInt32LE((mode << 16) >>> 0, 38); central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(SIG_EOCD, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

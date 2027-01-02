// Solo para `npm run probar:mundo -- --sellos N`: el servidor de este PC añade a la página un guion que deja los
// N primeros sellos en dorado (campeones 0 a N-1). Nada de lo que se publica admite simularlo: la web solo lee
// lo que haya en su propio almacenamiento.

export const MAX_STAMPS = 21;

/** El número pedido con --sellos (y los argumentos sin él), o null si no se pide. Lanza si no vale. */
export function takeStamps(args) {
  const at = args.indexOf('--sellos');
  if (at < 0) return { count: null, rest: args };
  const text = args[at + 1] ?? '';
  const count = Number(text);
  if (!/^\d+$/.test(text) || count > MAX_STAMPS) throw new Error(`--sellos pide un número de 0 a ${MAX_STAMPS}.`);
  return { count, rest: [...args.slice(0, at), ...args.slice(at + 2)] };
}

/**
 * La página con el guion delante de todo. `run` distingue cada arranque del servidor: se aplica una vez, y lo que
 * se gane después probando no se pisa al recargar.
 */
export function withStamps(html, count, run) {
  const script = `<script>(() => {
  if (localStorage.getItem('prueba:mundo:sellos') === '${run}') return;
  const fecha = new Date().toISOString().slice(0, 10);
  const sellos = Object.fromEntries(Array.from({ length: ${count} }, (_, n) => [n, { sello: 'oro', fecha }]));
  localStorage.setItem('hortelano:mundo:sellos', JSON.stringify({ v: 1, sellos }));
  localStorage.removeItem('hortelano:mundo:vistos');
  localStorage.setItem('prueba:mundo:sellos', '${run}');
})();</script>`;
  return html.replace(/<head[^>]*>/i, (head) => `${head}\n  ${script}`);
}

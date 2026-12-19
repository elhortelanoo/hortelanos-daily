/**
 * IP used by the soft rate limiter.
 *
 * Normally Cloudflare's `cf-connecting-ip`. While the old URL is a forwarding Worker
 * (see services/ranking-proxy and docs/TRASPASO-CLOUDFLARE.md), every forwarded request
 * arrives from the proxy, so the proxy sends the player's IP in `x-hortelano-client-ip`.
 * That header is trusted only when it comes with the shared `PROXY_SECRET`; anyone else
 * sending it is ignored. Without `PROXY_SECRET` set, nothing changes.
 */
export function clientIp(request, env) {
  const secret = env?.PROXY_SECRET;
  if (secret && safeEqual(request.headers.get('x-hortelano-proxy') || '', secret)) {
    const forwarded = request.headers.get('x-hortelano-client-ip')?.trim();
    if (forwarded) return forwarded;
  }
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

/** Constant-time string comparison (length still leaks, which is fine for a random secret). */
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

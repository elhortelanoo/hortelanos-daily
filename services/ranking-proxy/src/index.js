/**
 * Forwarding Worker for the Cloudflare handover (docs/TRASPASO-CLOUDFLARE.md).
 *
 * Deployed on the OLD account with the old name, so launchers that still carry the old
 * *.workers.dev URL keep working: every request goes, unchanged, to the ranking Worker
 * on the new account (`TARGET`). It has no database.
 *
 * The player's IP travels in `x-hortelano-client-ip`, signed with the shared `PROXY_SECRET`,
 * so the new Worker's rate limiter sees players and not this proxy (src/client-ip.js).
 */
export default {
  async fetch(request, env) {
    if (!env.TARGET || !env.PROXY_SECRET) {
      return Response.json({ error: 'proxy_not_configured' }, { status: 503 });
    }
    const url = new URL(request.url);
    const target = new URL(url.pathname + url.search, env.TARGET);
    const headers = new Headers(request.headers);
    // The old host would route the request back here.
    headers.delete('host');
    headers.set('x-hortelano-client-ip', request.headers.get('cf-connecting-ip') || '');
    headers.set('x-hortelano-proxy', env.PROXY_SECRET);
    const hasBody = !['GET', 'HEAD'].includes(request.method);
    return fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      redirect: 'manual',
    });
  },
};

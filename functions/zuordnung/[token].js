// GET /zuordnung/[token] -> serves SPA shell (index.html) preserving #k=<key> URL fragment
export async function onRequestGet({ request, env }) {
    const assetUrl = new URL('/', request.url);
    const res = await env.ASSETS.fetch(new Request(assetUrl.toString(), {
        method: 'GET',
        headers: request.headers
    }));
    const headers = new Headers(res.headers);
    headers.set('Cache-Control', 'no-store');
    headers.set('Referrer-Policy', 'no-referrer');
    return new Response(res.body, {
        status: res.status,
        headers
    });
}

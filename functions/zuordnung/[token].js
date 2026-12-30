// GET /zuordnung/[token] -> serves SPA shell (index.html) with <base href="/"> preserving #k=<key> URL fragment
export async function onRequestGet({ request, env, params }) {
    const token = String(params?.token || '');
    if (!token || !/^[a-zA-Z0-9_-]+$/.test(token)) {
        return new Response('Not Found', {
            status: 404,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
    }

    const assetUrl = new URL('/', request.url);
    const res = await env.ASSETS.fetch(new Request(assetUrl.toString(), {
        method: 'GET',
        headers: request.headers
    }));

    const headers = new Headers(res.headers);
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Cache-Control', 'no-store');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.delete('Content-Length');

    let html = await res.text();
    if (!/<base\s/i.test(html)) {
        html = html.replace(/<head>/i, '<head>\n    <base href="/">');
    }

    return new Response(html, {
        status: res.status,
        headers
    });
}

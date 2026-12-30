import { hashPassword } from '../utils.js';

export async function onRequestGet({ request, env }) {
    const url = new URL(request.url);
    const origin = url.origin;
    const token = (url.searchParams.get('token') || '').trim();

    if (!token) {
        return Response.redirect(`${origin}/?verified=invalid`, 302);
    }

    try {
        const tokenHash = await hashPassword(token);
        const { results } = await env.DB.prepare(
            'SELECT id, user_id, expires_at FROM email_verifications WHERE token_hash = ?'
        ).bind(tokenHash).all();

        if (!results || results.length === 0) {
            return Response.redirect(`${origin}/?verified=invalid`, 302);
        }

        const record = results[0];
        if (new Date(record.expires_at) < new Date()) {
            await env.DB.prepare('DELETE FROM email_verifications WHERE id = ?').bind(record.id).run();
            return Response.redirect(`${origin}/?verified=expired`, 302);
        }

        await env.DB.prepare('UPDATE users SET email_verified = 1 WHERE id = ?')
            .bind(record.user_id)
            .run();

        await env.DB.prepare('DELETE FROM email_verifications WHERE user_id = ?')
            .bind(record.user_id)
            .run();

        return Response.redirect(`${origin}/?verified=1`, 302);
    } catch (e) {
        return Response.redirect(`${origin}/?verified=invalid`, 302);
    }
}

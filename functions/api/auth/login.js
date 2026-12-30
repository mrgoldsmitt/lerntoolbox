import { hashPassword, generateId } from '../utils.js';
import { normalizeEmail } from './_email.js';

export async function onRequestPost({ request, env }) {
    try {
        const body = await request.json().catch(() => null);
        const email = normalizeEmail(body?.email);
        const password = body?.password || '';

        if (!email || !password) {
            return new Response(JSON.stringify({ error: 'Falsche E-Mail oder Passwort' }), { status: 401 });
        }

        const hash = await hashPassword(password);
        const { results } = await env.DB.prepare('SELECT id, email, email_verified FROM users WHERE LOWER(email) = ? AND password_hash = ?')
            .bind(email, hash)
            .all();

        if (results.length === 0) {
            return new Response(JSON.stringify({ error: 'Falsche E-Mail oder Passwort' }), { status: 401 });
        }

        const user = results[0];
        if (user.email_verified === 0) {
            return new Response(JSON.stringify({
                error: 'Bitte bestätige zuerst deine E-Mail-Adresse über den Link in deinem Postfach.',
                needsVerification: true,
                email: user.email
            }), { status: 403 });
        }

        const userId = user.id;
        const sessionId = generateId();

        // Expiration in 7 days
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 7);

        await env.DB.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
            .bind(sessionId, userId, expiresAt.toISOString())
            .run();

        const headers = new Headers();
        headers.append('Set-Cookie', `lerntoolbox_session=${sessionId}; HttpOnly; Secure; SameSite=Lax; Path=/; Expires=${expiresAt.toUTCString()}`);

        return new Response(JSON.stringify({ success: true, user: { email: user.email } }), {
            status: 200,
            headers
        });
    } catch (e) {
        return new Response(JSON.stringify({ error: e.message }), { status: 500 });
    }
}

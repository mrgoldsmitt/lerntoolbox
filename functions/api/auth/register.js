import { hashPassword, generateId } from '../utils.js';
import {
    normalizeEmail,
    isValidEmail,
    hasEmailVerificationConfigured,
    createAndSendVerification
} from './_email.js';

export async function onRequestPost({ request, env }) {
    try {
        const body = await request.json().catch(() => null);
        const email = normalizeEmail(body?.email);
        const password = body?.password;
        const birth_date = body?.birth_date;

        if (!isValidEmail(email)) {
            return new Response(JSON.stringify({
                error: 'Bitte gib eine gültige E-Mail-Adresse ein.'
            }), { status: 400 });
        }

        if (!password || password.length < 6 || !birth_date) {
            return new Response(JSON.stringify({
                error: 'Ungültige Eingaben. Bitte E-Mail, Passwort (min. 6 Zeichen) und Geburtsdatum angeben.'
            }), { status: 400 });
        }

        const existing = await env.DB.prepare('SELECT id FROM users WHERE LOWER(email) = ?').bind(email).all();
        if (existing.results.length > 0) {
            return new Response(JSON.stringify({ error: 'Benutzer existiert bereits' }), { status: 400 });
        }

        const userId = generateId();
        const hash = await hashPassword(password);
        const verificationRequired = hasEmailVerificationConfigured(env);

        await env.DB.prepare('INSERT INTO users (id, email, password_hash, birth_date, email_verified) VALUES (?, ?, ?, ?, ?)')
            .bind(userId, email, hash, birth_date, verificationRequired ? 0 : 1)
            .run();

        if (verificationRequired) {
            try {
                await createAndSendVerification(request, env, { userId, email });
            } catch (mailErr) {
                await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId).run().catch(() => {});
                return new Response(JSON.stringify({
                    error: 'Bestätigungs-E-Mail konnte nicht gesendet werden. Bitte prüfe die E-Mail-Adresse oder versuche es später erneut.'
                }), { status: 502 });
            }
        }

        return new Response(JSON.stringify({
            success: true,
            verificationRequired
        }), { status: 201 });
    } catch (e) {
        return new Response(JSON.stringify({ error: e.message }), { status: 500 });
    }
}

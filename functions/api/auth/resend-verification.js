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

        if (!isValidEmail(email)) {
            return new Response(JSON.stringify({ error: 'Bitte gib eine gültige E-Mail-Adresse ein.' }), { status: 400 });
        }

        if (!hasEmailVerificationConfigured(env)) {
            return new Response(JSON.stringify({ error: 'E-Mail-Verifizierung ist aktuell nicht konfiguriert.' }), { status: 400 });
        }

        const { results } = await env.DB.prepare(
            'SELECT id, email, email_verified FROM users WHERE LOWER(email) = ?'
        ).bind(email).all();

        if (results.length > 0 && results[0].email_verified === 0) {
            const user = results[0];
            const recent = await env.DB.prepare(
                'SELECT created_at FROM email_verifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 1'
            ).bind(user.id).all();

            if (recent.results && recent.results.length > 0) {
                const createdAt = new Date(recent.results[0].created_at).getTime();
                if (Number.isFinite(createdAt) && Date.now() - createdAt < 60 * 1000) {
                    return new Response(JSON.stringify({
                        error: 'Bitte warte eine Minute, bevor du eine neue Bestätigungs-E-Mail anforderst.'
                    }), { status: 429 });
                }
            }

            await createAndSendVerification(request, env, { userId: user.id, email: user.email });
        }

        return new Response(JSON.stringify({
            success: true,
            message: 'Falls ein unbestätigter Account zu dieser E-Mail existiert, wurde ein neuer Bestätigungslink gesendet.'
        }), { status: 200 });
    } catch (e) {
        return new Response(JSON.stringify({ error: e.message }), { status: 500 });
    }
}

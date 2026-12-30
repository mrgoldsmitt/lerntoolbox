import { generateId, generateSecureToken, hashPassword } from '../utils.js';

const EMAIL_REGEX = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function normalizeEmail(raw) {
    return String(raw ?? '').trim().toLowerCase();
}

export function isValidEmail(raw) {
    const email = normalizeEmail(raw);
    if (!email || email.length > 254) return false;
    const atIdx = email.indexOf('@');
    if (atIdx <= 0 || atIdx > 64) return false;
    const local = email.slice(0, atIdx);
    const domain = email.slice(atIdx + 1);
    if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
    const tld = domain.split('.').pop() || '';
    if (tld.length < 2) return false;
    return EMAIL_REGEX.test(email);
}

export function hasEmailVerificationConfigured(env) {
    return Boolean(env && typeof env.RESEND_API_KEY === 'string' && env.RESEND_API_KEY.trim());
}

export async function createAndSendVerification(request, env, { userId, email }) {
    const token = generateSecureToken();
    const tokenHash = await hashPassword(token);
    const verificationId = generateId();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    await env.DB.prepare('DELETE FROM email_verifications WHERE user_id = ?')
        .bind(userId)
        .run();

    await env.DB.prepare(
        'INSERT INTO email_verifications (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)'
    ).bind(verificationId, userId, tokenHash, expiresAt).run();

    const origin = new URL(request.url).origin;
    const verifyUrl = `${origin}/api/auth/verify-email?token=${encodeURIComponent(token)}`;
    const fromAddress = (env.MAIL_FROM && String(env.MAIL_FROM).trim()) || 'Lerntoolbox <noreply@lerntoolbox.mrgoldsmitt.work>';

    const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${env.RESEND_API_KEY}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            from: fromAddress,
            to: [email],
            subject: 'Bitte bestätige deine E-Mail-Adresse für Lerntoolbox',
            html: `
                <div style="font-family: system-ui, -apple-system, sans-serif; max-width: 520px; margin: 0 auto; color: #1e293b;">
                    <h2 style="margin-bottom: 12px;">Willkommen bei Lerntoolbox!</h2>
                    <p>Bitte bestätige deine E-Mail-Adresse, um deine Registrierung abzuschließen:</p>
                    <p style="margin: 24px 0;">
                        <a href="${verifyUrl}" style="display: inline-block; padding: 12px 20px; background: #2563eb; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600;">
                            E-Mail-Adresse bestätigen
                        </a>
                    </p>
                    <p style="font-size: 13px; color: #64748b;">
                        Oder kopiere diesen Link in deinen Browser:<br>
                        <a href="${verifyUrl}" style="color: #2563eb; word-break: break-all;">${verifyUrl}</a>
                    </p>
                    <p style="font-size: 12px; color: #94a3b8;">Dieser Link ist 24 Stunden gültig. Falls du dich nicht registriert hast, kannst du diese E-Mail ignorieren.</p>
                </div>
            `,
            text: `Willkommen bei Lerntoolbox!\n\nBitte bestätige deine E-Mail-Adresse über folgenden Link (24 Stunden gültig):\n${verifyUrl}\n\nFalls du dich nicht registriert hast, kannst du diese E-Mail ignorieren.`
        })
    });

    if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw new Error(`Bestätigungs-E-Mail konnte nicht gesendet werden (${res.status}). ${errBody}`.trim());
    }

    return { verifyUrl, expiresAt };
}

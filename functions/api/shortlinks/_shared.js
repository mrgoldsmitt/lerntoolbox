// Shared helpers, validation, and strict access control for the URL shortener (mrgoldsmitt.work)

import { getSession } from '../utils.js';

export const SHORTLINK_ORIGIN = 'https://mrgoldsmitt.work';
export const DEFAULT_ALLOWED_SHORTENER_EMAIL = 's_schmidt@outlook.de';

const SLUG_CHARSET = 'abcdefghjkmnpqrstuvwxyz23456789';
const SLUG_REGEX = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export const RESERVED_SLUGS = new Set([
    'index',
    'index.html',
    'style.css',
    'main.js',
    'manifest.json',
    'assets',
    'api',
    'favicon',
    'favicon.ico',
    'robots.txt',
    'sitemap.xml',
    'sw.js',
    'offline.html',
    'worker.js',
    'well-known'
]);

export function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
}

export function getAllowedShortenerEmail(env) {
    return String(env?.SHORTENER_ALLOWED_EMAIL || DEFAULT_ALLOWED_SHORTENER_EMAIL)
        .trim()
        .toLowerCase();
}

export function isShortenerAllowedEmail(email, env) {
    if (typeof email !== 'string') return false;
    const normalized = email.trim().toLowerCase();
    return normalized.length > 0 && normalized === getAllowedShortenerEmail(env);
}

export async function requireShortenerUser(request, env) {
    const userId = await getSession(request, env);
    if (!userId) {
        return { errorResponse: jsonResponse({ error: 'Nicht authentifiziert' }, 401) };
    }

    const { results } = await env.DB.prepare(
        'SELECT id, email, email_verified FROM users WHERE id = ?'
    ).bind(userId).all();

    if (!results || results.length === 0) {
        return { errorResponse: jsonResponse({ error: 'Nicht authentifiziert' }, 401) };
    }

    const user = results[0];
    if (user.email_verified === 0) {
        return {
            errorResponse: jsonResponse({
                error: 'Bitte bestätige zuerst deine E-Mail-Adresse.'
            }, 403)
        };
    }

    if (!isShortenerAllowedEmail(user.email, env)) {
        return {
            errorResponse: jsonResponse({
                error: 'Zugriff verweigert: Dieses Werkzeug ist nur für autorisierte Benutzer freigeschaltet.'
            }, 403)
        };
    }

    return { userId: user.id, email: user.email };
}

export function normalizeSlug(raw) {
    let slug = String(raw ?? '').trim();
    slug = slug.replace(/^https?:\/\/(www\.)?mrgoldsmitt\.work\/?/i, '');
    slug = slug.replace(/^(www\.)?mrgoldsmitt\.work\/?/i, '');
    slug = slug.replace(/^\/+|\/+$/g, '');
    return slug;
}

export function validateSlug(rawSlug) {
    const slug = normalizeSlug(rawSlug);
    if (!slug) {
        return { error: 'Bitte gib einen gültigen Suffix ein.' };
    }
    if (slug.length > 64) {
        return { error: 'Der Suffix darf maximal 64 Zeichen lang sein.' };
    }
    if (!SLUG_REGEX.test(slug)) {
        return {
            error: 'Der Suffix darf nur Buchstaben, Ziffern, Bindestriche (-) und Unterstriche (_) enthalten und muss mit einem Buchstaben oder einer Ziffer beginnen.'
        };
    }
    if (RESERVED_SLUGS.has(slug.toLowerCase())) {
        return { error: `Der Suffix „${slug}“ ist reserviert und kann nicht verwendet werden.` };
    }
    return { slug };
}

export function generateRandomSlug(length = 4) {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < length; i++) {
        out += SLUG_CHARSET[bytes[i] % SLUG_CHARSET.length];
    }
    return out;
}

export function validateTargetUrl(rawUrl, slug = '') {
    let candidate = String(rawUrl ?? '').trim();
    if (!candidate) {
        return { error: 'Bitte gib eine Ziel-URL ein.' };
    }
    if (candidate.length > 2048) {
        return { error: 'Die Ziel-URL darf maximal 2048 Zeichen lang sein.' };
    }

    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate) && /^[^\s]+\.[^\s]+/.test(candidate)) {
        candidate = `https://${candidate}`;
    }

    let parsed;
    try {
        parsed = new URL(candidate);
    } catch {
        return { error: 'Bitte gib eine gültige HTTP- oder HTTPS-URL ein.' };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { error: 'Es sind nur http:// und https:// Ziel-URLs erlaubt.' };
    }

    if (!parsed.hostname || parsed.hostname.includes(' ')) {
        return { error: 'Bitte gib eine gültige Ziel-URL ein.' };
    }

    if (slug && parsed.hostname.toLowerCase() === 'mrgoldsmitt.work') {
        const targetPath = parsed.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
        if (targetPath === slug.toLowerCase()) {
            return { error: 'Ein Kurzlink darf nicht auf sich selbst weiterleiten.' };
        }
    }

    return { url: parsed.toString() };
}

export function sanitizeTitle(rawTitle) {
    return String(rawTitle ?? '')
        .replace(/[\u0000-\u001F]/g, '')
        .trim()
        .slice(0, 120);
}

export function formatShortLink(row) {
    return {
        id: row.id,
        slug: row.slug,
        shortUrl: `${SHORTLINK_ORIGIN}/${row.slug}`,
        targetUrl: row.target_url,
        title: row.title || '',
        isActive: row.is_active === 1 || row.is_active === true,
        clickCount: Number(row.click_count) || 0,
        lastClickedAt: row.last_clicked_at || null,
        createdAt: row.created_at,
        updatedAt: row.updated_at
    };
}

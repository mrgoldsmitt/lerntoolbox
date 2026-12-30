// GET /api/shortlinks, POST /api/shortlinks

import { generateId } from '../utils.js';
import {
    jsonResponse,
    requireShortenerUser,
    normalizeSlug,
    validateSlug,
    generateRandomSlug,
    validateTargetUrl,
    sanitizeTitle,
    formatShortLink
} from './_shared.js';

export async function onRequestGet({ request, env }) {
    try {
        const auth = await requireShortenerUser(request, env);
        if (auth.errorResponse) return auth.errorResponse;

        const { results } = await env.DB.prepare(
            `SELECT id, slug, target_url, title, is_active, click_count, last_clicked_at, created_at, updated_at
             FROM short_links
             WHERE user_id = ?
             ORDER BY created_at DESC`
        ).bind(auth.userId).all();

        return jsonResponse({
            links: (results || []).map(formatShortLink)
        }, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

export async function onRequestPost({ request, env }) {
    try {
        const auth = await requireShortenerUser(request, env);
        if (auth.errorResponse) return auth.errorResponse;

        const body = await request.json().catch(() => null);
        if (!body || typeof body !== 'object') {
            return jsonResponse({ error: 'Ungültige Anfrage.' }, 400);
        }

        const rawSlug = normalizeSlug(body.slug ?? body.suffix ?? '');
        let slug = '';

        if (rawSlug) {
            const slugCheck = validateSlug(rawSlug);
            if (slugCheck.error) {
                return jsonResponse({ error: slugCheck.error }, 400);
            }
            slug = slugCheck.slug;

            const existing = await env.DB.prepare(
                'SELECT id FROM short_links WHERE LOWER(slug) = LOWER(?) LIMIT 1'
            ).bind(slug).all();

            if (existing.results && existing.results.length > 0) {
                return jsonResponse({
                    error: `Der Suffix „${slug}“ ist bereits vergeben. Bitte wähle einen anderen.`
                }, 409);
            }
        } else {
            for (let attempt = 0; attempt < 10; attempt++) {
                const candidate = generateRandomSlug(4);
                const slugCheck = validateSlug(candidate);
                if (slugCheck.error) continue;
                const existing = await env.DB.prepare(
                    'SELECT id FROM short_links WHERE LOWER(slug) = LOWER(?) LIMIT 1'
                ).bind(slugCheck.slug).all();
                if (!existing.results || existing.results.length === 0) {
                    slug = slugCheck.slug;
                    break;
                }
            }
            if (!slug) {
                // Fallback to 5 chars if 4-char space gets dense
                const candidate = generateRandomSlug(5);
                slug = candidate;
            }
        }

        const urlCheck = validateTargetUrl(body.targetUrl ?? body.target_url ?? body.url, slug);
        if (urlCheck.error) {
            return jsonResponse({ error: urlCheck.error }, 400);
        }

        const title = sanitizeTitle(body.title ?? '');
        const id = generateId();
        const now = new Date().toISOString();

        await env.DB.prepare(
            `INSERT INTO short_links (id, user_id, slug, target_url, title, is_active, click_count, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`
        ).bind(id, auth.userId, slug, urlCheck.url, title, now, now).run();

        const created = formatShortLink({
            id,
            slug,
            target_url: urlCheck.url,
            title,
            is_active: 1,
            click_count: 0,
            last_clicked_at: null,
            created_at: now,
            updated_at: now
        });

        return jsonResponse({ success: true, link: created }, 201);
    } catch (e) {
        if (String(e.message || '').toLowerCase().includes('unique')) {
            return jsonResponse({ error: 'Dieser Suffix ist bereits vergeben.' }, 409);
        }
        return jsonResponse({ error: e.message }, 500);
    }
}

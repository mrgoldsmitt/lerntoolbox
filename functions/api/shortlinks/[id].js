// PUT /api/shortlinks/:id, DELETE /api/shortlinks/:id

import {
    jsonResponse,
    requireShortenerUser,
    validateSlug,
    validateTargetUrl,
    sanitizeTitle,
    formatShortLink
} from './_shared.js';

export async function onRequestPut({ request, env, params }) {
    try {
        const auth = await requireShortenerUser(request, env);
        if (auth.errorResponse) return auth.errorResponse;

        const linkId = String(params?.id || '').trim();
        if (!linkId) {
            return jsonResponse({ error: 'Link-ID fehlt.' }, 400);
        }

        const { results } = await env.DB.prepare(
            `SELECT id, user_id, slug, target_url, title, is_active, click_count, last_clicked_at, created_at, updated_at
             FROM short_links
             WHERE id = ? AND user_id = ?
             LIMIT 1`
        ).bind(linkId, auth.userId).all();

        if (!results || results.length === 0) {
            return jsonResponse({ error: 'Kurzlink nicht gefunden.' }, 404);
        }

        const current = results[0];
        const body = await request.json().catch(() => null);
        if (!body || typeof body !== 'object') {
            return jsonResponse({ error: 'Ungültige Anfrage.' }, 400);
        }

        let nextSlug = current.slug;
        if (body.slug !== undefined || body.suffix !== undefined) {
            const slugCheck = validateSlug(body.slug ?? body.suffix);
            if (slugCheck.error) {
                return jsonResponse({ error: slugCheck.error }, 400);
            }
            nextSlug = slugCheck.slug;

            const existing = await env.DB.prepare(
                'SELECT id FROM short_links WHERE LOWER(slug) = LOWER(?) AND id != ? LIMIT 1'
            ).bind(nextSlug, linkId).all();

            if (existing.results && existing.results.length > 0) {
                return jsonResponse({
                    error: `Der Suffix „${nextSlug}“ ist bereits vergeben.`
                }, 409);
            }
        }

        let nextUrl = current.target_url;
        if (body.targetUrl !== undefined || body.target_url !== undefined || body.url !== undefined) {
            const urlCheck = validateTargetUrl(body.targetUrl ?? body.target_url ?? body.url, nextSlug);
            if (urlCheck.error) {
                return jsonResponse({ error: urlCheck.error }, 400);
            }
            nextUrl = urlCheck.url;
        } else {
            const selfLoopCheck = validateTargetUrl(nextUrl, nextSlug);
            if (selfLoopCheck.error) {
                return jsonResponse({ error: selfLoopCheck.error }, 400);
            }
        }

        const nextTitle = body.title !== undefined ? sanitizeTitle(body.title) : (current.title || '');
        const nextActive = body.isActive !== undefined
            ? (body.isActive ? 1 : 0)
            : (body.is_active !== undefined ? (body.is_active ? 1 : 0) : current.is_active);
        const now = new Date().toISOString();

        await env.DB.prepare(
            `UPDATE short_links
             SET slug = ?, target_url = ?, title = ?, is_active = ?, updated_at = ?
             WHERE id = ? AND user_id = ?`
        ).bind(nextSlug, nextUrl, nextTitle, nextActive, now, linkId, auth.userId).run();

        const updated = formatShortLink({
            ...current,
            slug: nextSlug,
            target_url: nextUrl,
            title: nextTitle,
            is_active: nextActive,
            updated_at: now
        });

        return jsonResponse({ success: true, link: updated }, 200);
    } catch (e) {
        if (String(e.message || '').toLowerCase().includes('unique')) {
            return jsonResponse({ error: 'Dieser Suffix ist bereits vergeben.' }, 409);
        }
        return jsonResponse({ error: e.message }, 500);
    }
}

export async function onRequestDelete({ request, env, params }) {
    try {
        const auth = await requireShortenerUser(request, env);
        if (auth.errorResponse) return auth.errorResponse;

        const linkId = String(params?.id || '').trim();
        if (!linkId) {
            return jsonResponse({ error: 'Link-ID fehlt.' }, 400);
        }

        const res = await env.DB.prepare(
            'DELETE FROM short_links WHERE id = ? AND user_id = ?'
        ).bind(linkId, auth.userId).run();

        if (res?.meta?.changes === 0) {
            return jsonResponse({ error: 'Kurzlink nicht gefunden.' }, 404);
        }

        return jsonResponse({ success: true }, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

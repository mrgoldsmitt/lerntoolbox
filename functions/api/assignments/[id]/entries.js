// POST / DELETE /api/assignments/[id]/entries (owner-only manual assignment/removal)
import { getSession, generateId } from '../../utils.js';
import { jsonResponse, isValidEnvelopeString, sanitizeItemId } from '../_shared.js';

export async function onRequestPost({ request, env, params }) {
    try {
        const userId = await getSession(request, env);
        if (!userId) return jsonResponse({ error: 'Nicht authentifiziert' }, 401);

        const { id: listId } = params;
        const { results } = await env.DB.prepare(
            'SELECT id FROM assignment_lists WHERE id = ? AND owner_user_id = ?'
        ).bind(listId, userId).all();

        if (!results || results.length === 0) {
            return jsonResponse({ error: 'Zuordnungsliste nicht gefunden oder keine Berechtigung' }, 404);
        }

        const body = await request.json().catch(() => null);
        const itemId = sanitizeItemId(body?.item_id);
        const encryptedEntry = typeof body?.encrypted_entry === 'string'
            ? body.encrypted_entry
            : (body?.encrypted_entry ? JSON.stringify(body.encrypted_entry) : '');

        if (!itemId) {
            return jsonResponse({ error: 'Ungültige item_id.' }, 400);
        }
        if (!isValidEnvelopeString(encryptedEntry)) {
            return jsonResponse({ error: 'Ungültiges E2EE-Eintragspaket.' }, 400);
        }

        const entryId = generateId();
        const actorKey = `owner:${generateId()}`;
        const now = new Date().toISOString();

        await env.DB.prepare(
            `INSERT INTO assignment_entries (id, list_id, item_id, actor_key, user_id, encrypted_entry, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).bind(entryId, listId, itemId, actorKey, userId, encryptedEntry, now).run();

        await env.DB.prepare('UPDATE assignment_lists SET updated_at = ? WHERE id = ?')
            .bind(now, listId).run();

        return jsonResponse({
            success: true,
            entry: {
                id: entryId,
                item_id: itemId,
                actor_key: actorKey,
                encrypted_entry: encryptedEntry,
                created_at: now
            }
        }, 201);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

export async function onRequestDelete({ request, env, params }) {
    try {
        const userId = await getSession(request, env);
        if (!userId) return jsonResponse({ error: 'Nicht authentifiziert' }, 401);

        const { id: listId } = params;
        const url = new URL(request.url);
        const entryId = String(url.searchParams.get('entry_id') || '').trim();
        if (!entryId) {
            return jsonResponse({ error: 'entry_id fehlt.' }, 400);
        }

        const { results } = await env.DB.prepare(
            'SELECT id FROM assignment_lists WHERE id = ? AND owner_user_id = ?'
        ).bind(listId, userId).all();

        if (!results || results.length === 0) {
            return jsonResponse({ error: 'Zuordnungsliste nicht gefunden oder keine Berechtigung' }, 404);
        }

        const info = await env.DB.prepare(
            'DELETE FROM assignment_entries WHERE id = ? AND list_id = ?'
        ).bind(entryId, listId).run();

        if (!info.meta || info.meta.changes === 0) {
            return jsonResponse({ error: 'Eintrag nicht gefunden.' }, 404);
        }

        await env.DB.prepare('UPDATE assignment_lists SET updated_at = ? WHERE id = ?')
            .bind(new Date().toISOString(), listId).run();

        return jsonResponse({ success: true }, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

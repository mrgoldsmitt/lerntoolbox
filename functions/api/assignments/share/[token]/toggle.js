// POST /api/assignments/share/[token]/toggle
import { getSession, generateId } from '../../../utils.js';
import {
    jsonResponse,
    normalizeAccessMode,
    normalizeItemLimits,
    isAssignmentExpired,
    isValidEnvelopeString,
    sanitizeItemId,
    resolveShareActor,
    checkAuthenticatedEmailAllowlist,
    buildShareResponse
} from '../../_shared.js';

export async function onRequestPost({ request, env, params }) {
    try {
        const token = String(params?.token || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
        if (!token) {
            return jsonResponse({ error: 'Ungültiger Zuordnungslink.' }, 404);
        }

        const { results } = await env.DB.prepare(
            'SELECT * FROM assignment_lists WHERE share_token = ?'
        ).bind(token).all();

        if (!results || results.length === 0 || Number(results[0].is_active) === 0) {
            return jsonResponse({ error: 'Diese Zuordnungsliste ist nicht aktiv oder wurde deaktiviert.' }, 404);
        }

        const row = results[0];
        const accessMode = normalizeAccessMode(row.access_mode);
        const userId = await getSession(request, env);

        if (accessMode === 'authenticated') {
            if (!userId) {
                return jsonResponse({
                    error: 'Für diese Zuordnungsliste musst du mit deinem Lerntoolbox-Konto angemeldet sein.'
                }, 401);
            }
            const allowed = await checkAuthenticatedEmailAllowlist(env, row, userId);
            if (!allowed) {
                return jsonResponse({
                    error: 'Dein Lerntoolbox-Konto ist für diese Zuordnungsliste nicht freigeschaltet.'
                }, 403);
            }
        }

        const actor = await resolveShareActor(request, env, userId);
        if (!actor.actorKey) {
            return jsonResponse({
                error: 'Teilnehmer-Kennung fehlt. Bitte lade die Seite neu oder gib deinen Namen an.'
            }, 400);
        }

        if (Number(row.locked) === 1) {
            return jsonResponse({ error: 'Diese Zuordnungsliste ist derzeit gesperrt.' }, 400);
        }

        if (isAssignmentExpired(row.due_date)) {
            return jsonResponse({ error: 'Die Frist für diese Zuordnungsliste ist abgelaufen.' }, 400);
        }

        const body = await request.json().catch(() => null);
        const itemId = sanitizeItemId(body?.item_id);
        if (!itemId) {
            return jsonResponse({ error: 'Ungültiger Eintrag.' }, 400);
        }

        const itemLimits = normalizeItemLimits(row.item_limits_json);
        if (!Object.prototype.hasOwnProperty.call(itemLimits, itemId)) {
            return jsonResponse({ error: 'Eintrag nicht gefunden.' }, 404);
        }

        const { results: existingRows } = await env.DB.prepare(
            'SELECT id FROM assignment_entries WHERE list_id = ? AND item_id = ? AND actor_key = ?'
        ).bind(row.id, itemId, actor.actorKey).all();

        const now = new Date().toISOString();

        if (existingRows && existingRows.length > 0) {
            // Unassign
            if (Number(row.allow_self_unassign) === 0) {
                return jsonResponse({
                    error: 'Eigene Einträge können in dieser Liste nicht selbst wieder entfernt werden.'
                }, 400);
            }
            await env.DB.prepare(
                'DELETE FROM assignment_entries WHERE list_id = ? AND item_id = ? AND actor_key = ?'
            ).bind(row.id, itemId, actor.actorKey).run();
        } else {
            // Assign
            const encryptedEntry = typeof body?.encrypted_entry === 'string'
                ? body.encrypted_entry
                : (body?.encrypted_entry ? JSON.stringify(body.encrypted_entry) : '');
            if (!isValidEnvelopeString(encryptedEntry)) {
                return jsonResponse({ error: 'Ungültiges E2EE-Eintragspaket.' }, 400);
            }

            const maxAssignees = Number(itemLimits[itemId]) || 0;
            if (maxAssignees > 0) {
                const { results: countRows } = await env.DB.prepare(
                    'SELECT COUNT(*) AS cnt FROM assignment_entries WHERE list_id = ? AND item_id = ?'
                ).bind(row.id, itemId).all();
                const currentCount = Number(countRows?.[0]?.cnt) || 0;
                if (currentCount >= maxAssignees) {
                    return jsonResponse({ error: 'Dieser Eintrag ist bereits voll belegt.' }, 409);
                }
            }

            const maxPerPerson = Math.max(0, Number(row.max_per_person) || 0);
            if (maxPerPerson > 0) {
                const { results: myRows } = await env.DB.prepare(
                    'SELECT COUNT(*) AS cnt FROM assignment_entries WHERE list_id = ? AND actor_key = ?'
                ).bind(row.id, actor.actorKey).all();
                const myCount = Number(myRows?.[0]?.cnt) || 0;
                if (myCount >= maxPerPerson) {
                    return jsonResponse({
                        error: `Du hast die maximale Anzahl von ${maxPerPerson} Zuordnung(en) bereits erreicht.`
                    }, 400);
                }
            }

            const entryId = generateId();
            try {
                await env.DB.prepare(
                    `INSERT INTO assignment_entries (id, list_id, item_id, actor_key, user_id, encrypted_entry, created_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?)`
                ).bind(entryId, row.id, itemId, actor.actorKey, actor.userId, encryptedEntry, now).run();
            } catch (err) {
                return jsonResponse({ error: 'Du bist diesem Eintrag bereits zugeordnet.' }, 409);
            }
        }

        await env.DB.prepare('UPDATE assignment_lists SET updated_at = ? WHERE id = ?')
            .bind(now, row.id).run();

        const updatedPayload = await buildShareResponse(env, { ...row, updated_at: now }, actor, userId);
        return jsonResponse(updatedPayload, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

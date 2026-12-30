// GET / PUT / DELETE /api/assignments/[id] (owner-only)
import { getSession } from '../utils.js';
import {
    jsonResponse,
    generateShareToken,
    isValidEnvelopeString,
    normalizeItemLimits,
    normalizeEmailHashes,
    normalizeAccessMode,
    normalizeVisibility,
    normalizeDueDate,
    parseJsonSafe
} from './_shared.js';

export async function onRequestGet({ request, env, params }) {
    try {
        const userId = await getSession(request, env);
        if (!userId) return jsonResponse({ error: 'Nicht authentifiziert' }, 401);

        const { id } = params;
        const { results } = await env.DB.prepare(
            `SELECT id, share_token, owner_wrapped_key, encrypted_payload, item_limits_json,
                    access_mode, public_visibility, max_per_person, allow_self_unassign,
                    locked, due_date, is_active, restrict_to_emails, allowed_email_hashes_json,
                    created_at, updated_at
             FROM assignment_lists
             WHERE id = ? AND owner_user_id = ?`
        ).bind(id, userId).all();

        if (!results || results.length === 0) {
            return jsonResponse({ error: 'Zuordnungsliste nicht gefunden' }, 404);
        }

        const row = results[0];
        const { results: entryRows } = await env.DB.prepare(
            'SELECT id, item_id, actor_key, encrypted_entry, created_at FROM assignment_entries WHERE list_id = ? ORDER BY created_at ASC'
        ).bind(row.id).all();

        return jsonResponse({
            list: {
                id: row.id,
                share_token: row.share_token,
                owner_wrapped_key: row.owner_wrapped_key,
                encrypted_payload: row.encrypted_payload,
                item_limits: parseJsonSafe(row.item_limits_json, {}),
                access_mode: normalizeAccessMode(row.access_mode),
                public_visibility: normalizeVisibility(row.public_visibility),
                max_per_person: Number(row.max_per_person) || 0,
                allow_self_unassign: Number(row.allow_self_unassign) !== 0,
                locked: Number(row.locked) === 1,
                due_date: row.due_date || null,
                is_active: Number(row.is_active) !== 0,
                restrict_to_emails: Number(row.restrict_to_emails) === 1,
                allowed_email_hashes: parseJsonSafe(row.allowed_email_hashes_json, []),
                entries: (entryRows || []).map(e => ({
                    id: e.id,
                    item_id: e.item_id,
                    actor_key: e.actor_key,
                    encrypted_entry: e.encrypted_entry,
                    created_at: e.created_at
                })),
                created_at: row.created_at,
                updated_at: row.updated_at
            }
        }, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

export async function onRequestPut({ request, env, params }) {
    try {
        const userId = await getSession(request, env);
        if (!userId) return jsonResponse({ error: 'Nicht authentifiziert' }, 401);

        const { id } = params;
        const { results } = await env.DB.prepare(
            'SELECT * FROM assignment_lists WHERE id = ? AND owner_user_id = ?'
        ).bind(id, userId).all();

        if (!results || results.length === 0) {
            return jsonResponse({ error: 'Zuordnungsliste nicht gefunden oder keine Berechtigung' }, 404);
        }

        const existing = results[0];
        const body = await request.json().catch(() => null);
        if (!body || typeof body !== 'object') {
            return jsonResponse({ error: 'Ungültige Anfrage.' }, 400);
        }

        const encryptedPayload = body.encrypted_payload !== undefined
            ? (typeof body.encrypted_payload === 'string' ? body.encrypted_payload : JSON.stringify(body.encrypted_payload))
            : existing.encrypted_payload;

        if (!isValidEnvelopeString(encryptedPayload)) {
            return jsonResponse({ error: 'Ungültiges E2EE-Listenpaket.' }, 400);
        }

        const ownerWrappedKey = body.owner_wrapped_key !== undefined
            ? String(body.owner_wrapped_key || '').trim()
            : existing.owner_wrapped_key;

        if (!ownerWrappedKey || ownerWrappedKey.length > 4096) {
            return jsonResponse({ error: 'Ungültiger owner_wrapped_key.' }, 400);
        }

        const itemLimits = (body.item_limits !== undefined || body.item_limits_json !== undefined)
            ? normalizeItemLimits(body.item_limits ?? body.item_limits_json)
            : parseJsonSafe(existing.item_limits_json, {});

        const accessMode = body.access_mode !== undefined
            ? normalizeAccessMode(body.access_mode)
            : normalizeAccessMode(existing.access_mode);

        const publicVisibility = body.public_visibility !== undefined
            ? normalizeVisibility(body.public_visibility)
            : normalizeVisibility(existing.public_visibility);

        const maxPerPerson = body.max_per_person !== undefined
            ? Math.max(0, Math.min(99, parseInt(body.max_per_person, 10) || 0))
            : Number(existing.max_per_person) || 0;

        const allowSelfUnassign = body.allow_self_unassign !== undefined
            ? (body.allow_self_unassign === false || body.allow_self_unassign === 0 ? 0 : 1)
            : Number(existing.allow_self_unassign);

        const locked = body.locked !== undefined
            ? (body.locked === true || body.locked === 1 ? 1 : 0)
            : Number(existing.locked);

        const dueDate = body.due_date !== undefined
            ? normalizeDueDate(body.due_date)
            : existing.due_date;

        const isActive = body.is_active !== undefined
            ? (body.is_active === false || body.is_active === 0 ? 0 : 1)
            : Number(existing.is_active);

        const restrictToEmails = body.restrict_to_emails !== undefined
            ? (body.restrict_to_emails === true || body.restrict_to_emails === 1 ? 1 : 0)
            : Number(existing.restrict_to_emails);

        const allowedEmailHashes = (body.allowed_email_hashes !== undefined || body.allowed_email_hashes_json !== undefined)
            ? normalizeEmailHashes(body.allowed_email_hashes ?? body.allowed_email_hashes_json)
            : parseJsonSafe(existing.allowed_email_hashes_json, []);

        const shareToken = body.regenerate_token === true ? generateShareToken() : existing.share_token;
        const now = new Date().toISOString();

        await env.DB.prepare(
            `UPDATE assignment_lists
             SET share_token = ?, owner_wrapped_key = ?, encrypted_payload = ?, item_limits_json = ?,
                 access_mode = ?, public_visibility = ?, max_per_person = ?, allow_self_unassign = ?,
                 locked = ?, due_date = ?, is_active = ?, restrict_to_emails = ?,
                 allowed_email_hashes_json = ?, updated_at = ?
             WHERE id = ? AND owner_user_id = ?`
        ).bind(
            shareToken,
            ownerWrappedKey,
            encryptedPayload,
            JSON.stringify(itemLimits),
            accessMode,
            publicVisibility,
            maxPerPerson,
            allowSelfUnassign,
            locked,
            dueDate,
            isActive,
            restrictToEmails,
            JSON.stringify(allowedEmailHashes),
            now,
            id,
            userId
        ).run();

        return jsonResponse({
            success: true,
            list: {
                id,
                share_token: shareToken,
                owner_wrapped_key: ownerWrappedKey,
                encrypted_payload: encryptedPayload,
                item_limits: itemLimits,
                access_mode: accessMode,
                public_visibility: publicVisibility,
                max_per_person: maxPerPerson,
                allow_self_unassign: allowSelfUnassign !== 0,
                locked: locked === 1,
                due_date: dueDate,
                is_active: isActive !== 0,
                restrict_to_emails: restrictToEmails === 1,
                allowed_email_hashes: allowedEmailHashes,
                updated_at: now
            }
        }, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

export async function onRequestDelete({ request, env, params }) {
    try {
        const userId = await getSession(request, env);
        if (!userId) return jsonResponse({ error: 'Nicht authentifiziert' }, 401);

        const { id } = params;

        const { results } = await env.DB.prepare(
            'SELECT id FROM assignment_lists WHERE id = ? AND owner_user_id = ?'
        ).bind(id, userId).all();

        if (!results || results.length === 0) {
            return jsonResponse({ error: 'Zuordnungsliste nicht gefunden oder keine Berechtigung' }, 404);
        }

        await env.DB.prepare('DELETE FROM assignment_entries WHERE list_id = ?').bind(id).run();
        await env.DB.prepare('DELETE FROM assignment_lists WHERE id = ? AND owner_user_id = ?').bind(id, userId).run();

        return jsonResponse({ success: true }, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

// GET /api/assignments, POST /api/assignments (owner-only)
import { getSession, generateId } from '../utils.js';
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

export async function onRequestGet({ request, env }) {
    try {
        const userId = await getSession(request, env);
        if (!userId) return jsonResponse({ error: 'Nicht authentifiziert' }, 401);

        const { results } = await env.DB.prepare(
            `SELECT l.id, l.share_token, l.owner_wrapped_key, l.encrypted_payload, l.item_limits_json,
                    l.access_mode, l.public_visibility, l.max_per_person, l.allow_self_unassign,
                    l.locked, l.due_date, l.is_active, l.restrict_to_emails,
                    l.allowed_email_hashes_json, l.created_at, l.updated_at,
                    (SELECT COUNT(*) FROM assignment_entries e WHERE e.list_id = l.id) AS entry_count
             FROM assignment_lists l
             WHERE l.owner_user_id = ?
             ORDER BY l.updated_at DESC`
        ).bind(userId).all();

        const lists = (results || []).map(row => ({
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
            entry_count: Number(row.entry_count) || 0,
            created_at: row.created_at,
            updated_at: row.updated_at
        }));

        return jsonResponse({ lists }, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

export async function onRequestPost({ request, env }) {
    try {
        const userId = await getSession(request, env);
        if (!userId) return jsonResponse({ error: 'Nicht authentifiziert' }, 401);

        const body = await request.json().catch(() => null);
        if (!body || typeof body !== 'object') {
            return jsonResponse({ error: 'Ungültige Anfrage.' }, 400);
        }

        const ownerWrappedKey = typeof body.owner_wrapped_key === 'string' ? body.owner_wrapped_key.trim() : '';
        const encryptedPayload = typeof body.encrypted_payload === 'string'
            ? body.encrypted_payload
            : (body.encrypted_payload ? JSON.stringify(body.encrypted_payload) : '');

        if (!ownerWrappedKey || ownerWrappedKey.length > 4096) {
            return jsonResponse({ error: 'Fehlender owner_wrapped_key.' }, 400);
        }
        if (!isValidEnvelopeString(encryptedPayload)) {
            return jsonResponse({ error: 'Ungültiges E2EE-Listenpaket.' }, 400);
        }

        const id = generateId();
        const shareToken = generateShareToken();
        const itemLimits = normalizeItemLimits(body.item_limits ?? body.item_limits_json);
        const accessMode = normalizeAccessMode(body.access_mode);
        const publicVisibility = normalizeVisibility(body.public_visibility);
        const maxPerPerson = Math.max(0, Math.min(99, parseInt(body.max_per_person, 10) || 0));
        const allowSelfUnassign = body.allow_self_unassign === false || body.allow_self_unassign === 0 ? 0 : 1;
        const locked = body.locked === true || body.locked === 1 ? 1 : 0;
        const dueDate = normalizeDueDate(body.due_date);
        const isActive = body.is_active === false || body.is_active === 0 ? 0 : 1;
        const restrictToEmails = body.restrict_to_emails === true || body.restrict_to_emails === 1 ? 1 : 0;
        const allowedEmailHashes = normalizeEmailHashes(body.allowed_email_hashes ?? body.allowed_email_hashes_json);
        const now = new Date().toISOString();

        await env.DB.prepare(
            `INSERT INTO assignment_lists (
                id, owner_user_id, share_token, owner_wrapped_key, encrypted_payload, item_limits_json,
                access_mode, public_visibility, max_per_person, allow_self_unassign, locked, due_date,
                is_active, restrict_to_emails, allowed_email_hashes_json, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
            id,
            userId,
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
            now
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
                allow_self_unassign: allowSelfUnassign === 1,
                locked: locked === 1,
                due_date: dueDate,
                is_active: isActive === 1,
                restrict_to_emails: restrictToEmails === 1,
                allowed_email_hashes: allowedEmailHashes,
                entry_count: 0,
                entries: [],
                created_at: now,
                updated_at: now
            }
        }, 201);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

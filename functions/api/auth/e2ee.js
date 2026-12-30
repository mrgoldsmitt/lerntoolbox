// GET /api/auth/e2ee, PUT /api/auth/e2ee
// Stores and retrieves per-user E2EE wrapped master keys (Zero-Knowledge).
import { getSession } from '../utils.js';

function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store'
        }
    });
}

export async function onRequestGet({ request, env }) {
    try {
        const userId = await getSession(request, env);
        if (!userId) {
            return jsonResponse({ error: 'Nicht authentifiziert' }, 401);
        }

        const { results } = await env.DB.prepare(
            'SELECT salt, wrapped_key, recovery_wrapped_key, version, updated_at FROM user_e2ee_keys WHERE user_id = ?'
        ).bind(userId).all();

        if (!results || results.length === 0) {
            return jsonResponse({ configured: false }, 200);
        }

        const row = results[0];
        return jsonResponse({
            configured: true,
            salt: row.salt,
            wrapped_key: row.wrapped_key,
            recovery_wrapped_key: row.recovery_wrapped_key || null,
            version: Number(row.version) || 1,
            updated_at: row.updated_at || null
        }, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

export async function onRequestPut({ request, env }) {
    try {
        const userId = await getSession(request, env);
        if (!userId) {
            return jsonResponse({ error: 'Nicht authentifiziert' }, 401);
        }

        const body = await request.json().catch(() => null);
        if (!body || typeof body !== 'object') {
            return jsonResponse({ error: 'Ungültige Anfrage.' }, 400);
        }

        const salt = typeof body.salt === 'string' ? body.salt.trim() : '';
        const wrappedKey = typeof body.wrapped_key === 'string' ? body.wrapped_key.trim() : '';
        const recoveryWrappedKey = typeof body.recovery_wrapped_key === 'string' && body.recovery_wrapped_key.trim()
            ? body.recovery_wrapped_key.trim()
            : null;
        const version = Number(body.version) || 1;

        if (!salt || salt.length > 256 || !wrappedKey || wrappedKey.length > 4096) {
            return jsonResponse({ error: 'Fehlende oder ungültige Schlüsseldaten.' }, 400);
        }
        if (recoveryWrappedKey && recoveryWrappedKey.length > 4096) {
            return jsonResponse({ error: 'Ungültiger Recovery-Schlüssel.' }, 400);
        }

        const now = new Date().toISOString();
        await env.DB.prepare(
            `INSERT INTO user_e2ee_keys (user_id, salt, wrapped_key, recovery_wrapped_key, version, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET
                salt = excluded.salt,
                wrapped_key = excluded.wrapped_key,
                recovery_wrapped_key = excluded.recovery_wrapped_key,
                version = excluded.version,
                updated_at = excluded.updated_at`
        ).bind(userId, salt, wrappedKey, recoveryWrappedKey, version, now, now).run();

        return jsonResponse({
            success: true,
            configured: true,
            version,
            updated_at: now
        }, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

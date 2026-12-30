// GET /api/assignments/share/[token]
import { getSession } from '../../utils.js';
import {
    jsonResponse,
    normalizeAccessMode,
    isAssignmentExpired,
    resolveShareActor,
    checkAuthenticatedEmailAllowlist,
    buildShareResponse
} from '../_shared.js';

export async function onRequestGet({ request, env, params }) {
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

        if (accessMode === 'authenticated' && !userId) {
            // Zero leakage: do NOT return encrypted_payload or entries when login is required
            return jsonResponse({
                authenticated: false,
                requiresAuth: true,
                access_mode: 'authenticated',
                locked: Number(row.locked) === 1,
                due_date: row.due_date || null,
                is_expired: isAssignmentExpired(row.due_date),
                restrict_to_emails: Number(row.restrict_to_emails) === 1
            }, 200);
        }

        if (accessMode === 'authenticated' && userId) {
            const allowed = await checkAuthenticatedEmailAllowlist(env, row, userId);
            if (!allowed) {
                return jsonResponse({
                    error: 'Dein Lerntoolbox-Konto ist für diese Zuordnungsliste nicht freigeschaltet.'
                }, 403);
            }
        }

        const actor = await resolveShareActor(request, env, userId);
        const payload = await buildShareResponse(env, row, actor, userId);
        return jsonResponse(payload, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

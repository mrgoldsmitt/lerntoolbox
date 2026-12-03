import { getSession } from "../../utils.js";
import { jsonResponse, validateAndNormalizeQuiz, formatQuizRow } from "../_shared.js";

export async function onRequestGet({ request, env, params }) {
    try {
        const userId = await getSession(request, env);
        const { id } = params;

        const { results } = await env.DB.prepare(
            "SELECT id, user_id, title, description, category, tags, author_name, is_public, question_count, play_count, clone_count, forked_from_id, quiz_json, created_at, updated_at FROM fastbuzz_quizzes WHERE id = ?"
        ).bind(id).all();

        if (!results || results.length === 0) {
            return jsonResponse({ error: "Fastbuzz nicht gefunden" }, 404);
        }

        const row = results[0];
        if (row.is_public !== 1 && row.user_id !== userId) {
            return jsonResponse({ error: "Fastbuzz nicht gefunden" }, 404);
        }

        return jsonResponse({ quiz: formatQuizRow(row, userId, true) }, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

export async function onRequestPut({ request, env, params }) {
    try {
        const userId = await getSession(request, env);
        if (!userId) {
            return jsonResponse({ error: "Nicht authentifiziert" }, 401);
        }

        const { id } = params;
        const body = await request.json().catch(() => null);

        // Support lightweight visibility-only toggle as well as full update
        if (body && body.visibilityOnly === true && typeof body.isPublic === "boolean") {
            const isPublic = body.isPublic ? 1 : 0;
            const now = new Date().toISOString();
            const info = await env.DB.prepare(
                "UPDATE fastbuzz_quizzes SET is_public = ?, author_name = COALESCE(?, author_name), updated_at = ? WHERE id = ? AND user_id = ?"
            ).bind(
                isPublic,
                typeof body.authorName === "string" && body.authorName.trim() ? body.authorName.trim().slice(0, 40) : null,
                now,
                id,
                userId
            ).run();

            if (!info.meta || info.meta.changes === 0) {
                return jsonResponse({ error: "Fastbuzz nicht gefunden oder keine Berechtigung" }, 404);
            }
            return jsonResponse({ success: true, isPublic: isPublic === 1, updatedAt: now }, 200);
        }

        const validated = validateAndNormalizeQuiz(body);
        if (validated.error) {
            return jsonResponse({ error: validated.error }, 400);
        }

        const now = new Date().toISOString();
        const info = await env.DB.prepare(
            `UPDATE fastbuzz_quizzes SET
                title = ?, description = ?, category = ?, tags = ?, author_name = ?,
                is_public = ?, question_count = ?, quiz_json = ?, updated_at = ?
            WHERE id = ? AND user_id = ?`
        ).bind(
            validated.title,
            validated.description,
            validated.category,
            validated.tagsJson,
            validated.authorName,
            validated.isPublic,
            validated.questionCount,
            validated.quizJson,
            now,
            id,
            userId
        ).run();

        if (!info.meta || info.meta.changes === 0) {
            return jsonResponse({ error: "Fastbuzz nicht gefunden oder keine Berechtigung" }, 404);
        }

        const { results } = await env.DB.prepare(
            "SELECT id, user_id, title, description, category, tags, author_name, is_public, question_count, play_count, clone_count, forked_from_id, quiz_json, created_at, updated_at FROM fastbuzz_quizzes WHERE id = ?"
        ).bind(id).all();

        return jsonResponse({ success: true, quiz: formatQuizRow(results[0], userId, true) }, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

export async function onRequestDelete({ request, env, params }) {
    try {
        const userId = await getSession(request, env);
        if (!userId) {
            return jsonResponse({ error: "Nicht authentifiziert" }, 401);
        }

        const { id } = params;
        const info = await env.DB.prepare(
            "DELETE FROM fastbuzz_quizzes WHERE id = ? AND user_id = ?"
        ).bind(id, userId).run();

        if (!info.meta || info.meta.changes === 0) {
            return jsonResponse({ error: "Fastbuzz nicht gefunden oder keine Berechtigung" }, 404);
        }

        return jsonResponse({ success: true }, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

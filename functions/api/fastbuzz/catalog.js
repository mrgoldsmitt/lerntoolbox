import { getSession } from "../utils.js";
import { jsonResponse, formatQuizRow } from "./_shared.js";

export async function onRequestGet({ request, env }) {
    try {
        const userId = await getSession(request, env);
        const url = new URL(request.url);
        const q = (url.searchParams.get("q") || "").trim();
        const category = (url.searchParams.get("category") || "").trim();
        const sort = (url.searchParams.get("sort") || "newest").trim();
        const limit = Math.max(1, Math.min(60, Number(url.searchParams.get("limit")) || 40));
        const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);

        let sql = `
            SELECT id, user_id, title, description, category, tags, author_name,
                   is_public, question_count, play_count, clone_count, forked_from_id,
                   created_at, updated_at
            FROM fastbuzz_quizzes
            WHERE is_public = 1
        `;
        const params = [];

        if (category && category !== "Alle") {
            sql += " AND category = ?";
            params.push(category);
        }

        if (q) {
            const pattern = `%${q}%`;
            sql += " AND (title LIKE ? OR description LIKE ? OR tags LIKE ? OR category LIKE ? OR author_name LIKE ?)";
            params.push(pattern, pattern, pattern, pattern, pattern);
        }

        if (sort === "popular") {
            sql += " ORDER BY play_count DESC, updated_at DESC";
        } else if (sort === "cloned") {
            sql += " ORDER BY clone_count DESC, updated_at DESC";
        } else {
            sql += " ORDER BY updated_at DESC";
        }

        sql += " LIMIT ? OFFSET ?";
        params.push(limit, offset);

        const { results } = await env.DB.prepare(sql).bind(...params).all();
        const quizzes = (results || []).map(row => formatQuizRow(row, userId, false));

        return jsonResponse({ quizzes }, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

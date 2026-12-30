import { getSession, generateId } from "../../utils.js";
import { jsonResponse, validateAndNormalizeQuiz, formatQuizRow, checkUserQuizLimit } from "../_shared.js";

export async function onRequestGet({ request, env }) {
    try {
        const userId = await getSession(request, env);
        if (!userId) {
            return jsonResponse({ error: "Nicht authentifiziert" }, 401);
        }

        const { results } = await env.DB.prepare(
            "SELECT id, user_id, title, description, category, tags, author_name, is_public, question_count, play_count, clone_count, forked_from_id, quiz_json, created_at, updated_at FROM fastbuzz_quizzes WHERE user_id = ? ORDER BY updated_at DESC"
        ).bind(userId).all();

        const quizzes = (results || []).map(row => formatQuizRow(row, userId, true));
        return jsonResponse({ quizzes }, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

export async function onRequestPost({ request, env }) {
    try {
        const userId = await getSession(request, env);
        if (!userId) {
            return jsonResponse({ error: "Nicht authentifiziert" }, 401);
        }

        const limitErr = await checkUserQuizLimit(env, userId);
        if (limitErr) {
            return jsonResponse({ error: limitErr }, 403);
        }

        const body = await request.json().catch(() => null);
        const validated = validateAndNormalizeQuiz(body);
        if (validated.error) {
            return jsonResponse({ error: validated.error }, 400);
        }

        const id = generateId();
        const now = new Date().toISOString();
        const forkedFromId = body && typeof body.forkedFromId === "string" ? body.forkedFromId.slice(0, 64) : null;

        await env.DB.prepare(
            `INSERT INTO fastbuzz_quizzes (
                id, user_id, title, description, category, tags, author_name,
                is_public, question_count, play_count, clone_count, forked_from_id,
                quiz_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)`
        ).bind(
            id,
            userId,
            validated.title,
            validated.description,
            validated.category,
            validated.tagsJson,
            validated.authorName,
            validated.isPublic,
            validated.questionCount,
            forkedFromId,
            validated.quizJson,
            now,
            now
        ).run();

        const quiz = {
            id,
            title: validated.title,
            description: validated.description,
            category: validated.category,
            tags: JSON.parse(validated.tagsJson),
            authorName: validated.authorName,
            isPublic: validated.isPublic === 1,
            questionCount: validated.questionCount,
            playCount: 0,
            cloneCount: 0,
            forkedFromId,
            isOwner: true,
            createdAt: now,
            updatedAt: now,
            quizData: validated.quizData
        };

        return jsonResponse({ success: true, quiz }, 201);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

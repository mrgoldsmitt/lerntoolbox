import { getSession, generateId } from "../../../utils.js";
import { jsonResponse, formatQuizRow, checkUserQuizLimit } from "../../_shared.js";

export async function onRequestPost({ request, env, params }) {
    try {
        const userId = await getSession(request, env);
        const { id } = params;

        const { results } = await env.DB.prepare(
            "SELECT id, user_id, title, description, category, tags, author_name, is_public, question_count, play_count, clone_count, forked_from_id, quiz_json, created_at, updated_at FROM fastbuzz_quizzes WHERE id = ?"
        ).bind(id).all();

        if (!results || results.length === 0) {
            return jsonResponse({ error: "Fastbuzz nicht gefunden" }, 404);
        }

        const source = results[0];
        if (source.is_public !== 1 && source.user_id !== userId) {
            return jsonResponse({ error: "Dieses Fastbuzz ist privat." }, 403);
        }

        if (userId) {
            const limitErr = await checkUserQuizLimit(env, userId);
            if (limitErr) {
                return jsonResponse({ error: limitErr }, 403);
            }
        }

        await env.DB.prepare(
            "UPDATE fastbuzz_quizzes SET clone_count = clone_count + 1 WHERE id = ?"
        ).bind(id).run();

        let parsedData = {};
        try {
            parsedData = JSON.parse(source.quiz_json);
        } catch {
            parsedData = {};
        }

        const copyTitle = `${source.title} (Kopie)`.slice(0, 120);
        parsedData.title = copyTitle;

        if (!userId) {
            // Guest: return full quiz payload to save in localStorage
            return jsonResponse({
                success: true,
                mode: "local",
                quizData: {
                    ...parsedData,
                    title: copyTitle,
                    description: source.description || "",
                    category: source.category || "Allgemeinwissen",
                    tags: JSON.parse(source.tags || "[]"),
                    authorName: "Ich",
                    isPublic: false,
                    forkedFromId: source.id
                }
            }, 200);
        }

        // Logged-in user: insert private copy in D1
        const newId = generateId();
        const now = new Date().toISOString();
        const copyJson = JSON.stringify(parsedData);

        await env.DB.prepare(
            `INSERT INTO fastbuzz_quizzes (
                id, user_id, title, description, category, tags, author_name,
                is_public, question_count, play_count, clone_count, forked_from_id,
                quiz_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 0, 0, ?, ?, ?, ?)`
        ).bind(
            newId,
            userId,
            copyTitle,
            source.description || "",
            source.category || "Allgemeinwissen",
            source.tags || "[]",
            "Community",
            source.question_count || 0,
            source.id,
            copyJson,
            now,
            now
        ).run();

        const createdRow = {
            id: newId,
            user_id: userId,
            title: copyTitle,
            description: source.description || "",
            category: source.category || "Allgemeinwissen",
            tags: source.tags || "[]",
            author_name: "Community",
            is_public: 0,
            question_count: source.question_count || 0,
            play_count: 0,
            clone_count: 0,
            forked_from_id: source.id,
            quiz_json: copyJson,
            created_at: now,
            updated_at: now
        };

        return jsonResponse({
            success: true,
            mode: "cloud",
            quiz: formatQuizRow(createdRow, userId, true)
        }, 201);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

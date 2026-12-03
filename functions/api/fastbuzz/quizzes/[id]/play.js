import { getSession } from "../../../utils.js";
import { jsonResponse } from "../../_shared.js";

export async function onRequestPost({ request, env, params }) {
    try {
        const userId = await getSession(request, env);
        const { id } = params;

        const info = await env.DB.prepare(
            "UPDATE fastbuzz_quizzes SET play_count = play_count + 1 WHERE id = ? AND (is_public = 1 OR user_id = ?)"
        ).bind(id, userId || "").run();

        if (!info.meta || info.meta.changes === 0) {
            return jsonResponse({ error: "Fastbuzz nicht gefunden" }, 404);
        }

        return jsonResponse({ success: true }, 200);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

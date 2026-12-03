import { getSession } from "../../utils.js";
import { jsonResponse, validateAndNormalizeQuiz } from "../_shared.js";

function generatePin() {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    const num = 100000 + (arr[0] % 900000);
    return String(num);
}

export async function onRequestPost({ request, env }) {
    try {
        if (!env.FASTBUZZ_ROOMS) {
            return jsonResponse({ error: "Fastbuzz Echtzeit-Engine ist nicht gebunden (FASTBUZZ_ROOMS fehlt)." }, 503);
        }

        const body = await request.json().catch(() => null);
        if (!body || !body.quiz) {
            return jsonResponse({ error: "Quiz-Daten fehlen." }, 400);
        }

        const validated = validateAndNormalizeQuiz(body.quiz);
        if (validated.error) {
            return jsonResponse({ error: validated.error }, 400);
        }

        const settings = body.settings || {};
        const quizPayload = {
            id: typeof body.quiz.id === "string" ? body.quiz.id : null,
            ...validated.quizData
        };

        let pin = null;
        let hostToken = null;

        for (let attempt = 0; attempt < 6; attempt++) {
            const candidate = generatePin();
            const roomId = env.FASTBUZZ_ROOMS.idFromName(candidate);
            const stub = env.FASTBUZZ_ROOMS.get(roomId);

            const initResp = await stub.fetch("https://fastbuzz.internal/init", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    pin: candidate,
                    quiz: quizPayload,
                    settings
                })
            });

            if (initResp.status === 201 || initResp.status === 200) {
                const initData = await initResp.json();
                pin = initData.pin || candidate;
                hostToken = initData.hostToken;
                break;
            }
            if (initResp.status !== 409) {
                const errData = await initResp.json().catch(() => ({}));
                return jsonResponse({ error: errData.error || "Session konnte nicht gestartet werden." }, initResp.status);
            }
        }

        if (!pin || !hostToken) {
            return jsonResponse({ error: "Kein freier Spiel-PIN verfügbar. Bitte erneut versuchen." }, 503);
        }

        // Best-effort play counter increment if backed by a D1 quiz
        if (quizPayload.id && env.DB) {
            try {
                const userId = await getSession(request, env);
                await env.DB.prepare(
                    "UPDATE fastbuzz_quizzes SET play_count = play_count + 1 WHERE id = ? AND (is_public = 1 OR user_id = ?)"
                ).bind(quizPayload.id, userId || "").run();
            } catch {}
        }

        const origin = new URL(request.url).origin;
        return jsonResponse({
            pin,
            hostToken,
            joinUrl: `${origin}/?fastbuzz=${pin}`
        }, 201);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

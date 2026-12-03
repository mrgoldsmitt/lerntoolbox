import { jsonResponse } from "../_shared.js";

export async function onRequestGet({ env, params }) {
    try {
        if (!env.FASTBUZZ_ROOMS) {
            return jsonResponse({ error: "Fastbuzz Echtzeit-Engine ist nicht verfügbar." }, 503);
        }

        const pin = String(params.pin || "").trim();
        if (!/^\d{6}$/.test(pin)) {
            return jsonResponse({ exists: false, error: "Ungültiger 6-stelliger Spiel-PIN." }, 400);
        }

        const roomId = env.FASTBUZZ_ROOMS.idFromName(pin);
        const stub = env.FASTBUZZ_ROOMS.get(roomId);
        const resp = await stub.fetch("https://fastbuzz.internal/info", { method: "GET" });
        const data = await resp.json();

        return jsonResponse(data, resp.status);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

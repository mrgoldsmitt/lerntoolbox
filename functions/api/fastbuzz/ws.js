import { jsonResponse } from "./_shared.js";

export async function onRequestGet({ request, env }) {
    try {
        if (!env.FASTBUZZ_ROOMS) {
            return jsonResponse({ error: "Fastbuzz Echtzeit-Engine nicht gebunden." }, 503);
        }

        if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") {
            return jsonResponse({ error: "WebSocket-Upgrade erforderlich." }, 426);
        }

        const url = new URL(request.url);
        const pin = (url.searchParams.get("pin") || "").trim();
        if (!/^\d{6}$/.test(pin)) {
            return jsonResponse({ error: "Ungültiger 6-stelliger PIN." }, 400);
        }

        const roomId = env.FASTBUZZ_ROOMS.idFromName(pin);
        const stub = env.FASTBUZZ_ROOMS.get(roomId);

        // Forward original request (including Upgrade, query params, headers) to Durable Object
        return await stub.fetch(request);
    } catch (e) {
        return jsonResponse({ error: e.message }, 500);
    }
}

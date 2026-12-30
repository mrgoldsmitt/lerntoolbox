// Shared validation and serialization helpers for Fastbuzz Pages Functions

export const MAX_QUIZZES_PER_USER = 100;

export async function checkUserQuizLimit(env, userId) {
    if (!userId) {
        return "Nicht authentifiziert";
    }
    const { results } = await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM fastbuzz_quizzes WHERE user_id = ?"
    ).bind(userId).all();
    const count = Number(results?.[0]?.count) || 0;
    if (count >= MAX_QUIZZES_PER_USER) {
        return `Maximal ${MAX_QUIZZES_PER_USER} eigene Fastbuzzes pro Benutzer erlaubt. Bitte lösche zuerst ein bestehendes Fastbuzz.`;
    }
    return null;
}

export function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: { "Content-Type": "application/json; charset=utf-8" }
    });
}

export function sanitizeImageUrl(url) {
    if (typeof url !== "string") return "";
    const trimmed = url.trim();
    if (!trimmed) return "";
    if (/^https?:\/\//i.test(trimmed)) {
        return trimmed.slice(0, 1000);
    }
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i.test(trimmed)) {
        return trimmed.length <= 140000 ? trimmed : "";
    }
    return "";
}

export function isValidE2eeEnvelope(val) {
    if (!val || typeof val !== "object" || Array.isArray(val)) return false;
    return val.__e2ee__ === 1
        && val.alg === "AES-256-GCM"
        && typeof val.iv === "string" && val.iv.length >= 12 && val.iv.length <= 64
        && typeof val.ct === "string" && val.ct.length >= 16;
}

export function validateAndNormalizeQuiz(raw) {
    if (!raw || typeof raw !== "object") {
        return { error: "Ungültige Quiz-Daten." };
    }

    const isPublic = raw.isPublic === true || raw.isPublic === 1 || raw.is_public === 1 ? 1 : 0;

    // Allow Zero-Knowledge E2EE envelopes ONLY for private quizzes (is_public === 0)
    if (isPublic === 0 && raw.encryptedPayload) {
        const envelope = typeof raw.encryptedPayload === "string"
            ? (() => { try { return JSON.parse(raw.encryptedPayload); } catch { return null; } })()
            : raw.encryptedPayload;
        if (!isValidE2eeEnvelope(envelope)) {
            return { error: "Ungültiges E2EE-Datenpaket." };
        }
        const quizJson = JSON.stringify(envelope);
        if (quizJson.length > 512000) {
            return { error: "Das Fastbuzz überschreitet das Größenlimit von 500 KB." };
        }
        const title = String(raw.title ?? "").trim().slice(0, 512);
        if (!title) {
            return { error: "Bitte gib einen Titel für das Fastbuzz ein." };
        }
        const description = String(raw.description ?? "").trim().slice(0, 1200);
        const category = String(raw.category ?? "Privat").trim().slice(0, 60) || "Privat";
        const authorName = String(raw.authorName ?? raw.author_name ?? "Privat").replace(/[\u0000-\u001F]/g, "").trim().slice(0, 40) || "Privat";
        const questionCount = Math.max(0, Math.min(100, Number(raw.questionCount) || 0));

        return {
            title,
            description,
            category,
            tagsJson: "[]",
            authorName,
            isPublic: 0,
            questionCount,
            quizJson,
            quizData: envelope
        };
    }

    const title = String(raw.title ?? "").replace(/[\u0000-\u001F]/g, "").trim().slice(0, 120);
    if (!title) {
        return { error: "Bitte gib einen Titel für das Fastbuzz ein." };
    }

    const description = String(raw.description ?? "").trim().slice(0, 500);
    const category = String(raw.category ?? "Allgemeinwissen").trim().slice(0, 60) || "Allgemeinwissen";
    const authorName = String(raw.authorName ?? raw.author_name ?? "Community").replace(/[\u0000-\u001F]/g, "").trim().slice(0, 40) || "Community";

    const rawTags = Array.isArray(raw.tags)
        ? raw.tags
        : (typeof raw.tags === "string" ? raw.tags.split(",") : []);
    const tags = [...new Set(
        rawTags.map(t => String(t).trim().slice(0, 24)).filter(Boolean)
    )].slice(0, 8);

    const rawQuestions = Array.isArray(raw.questions) ? raw.questions : [];
    if (rawQuestions.length === 0) {
        return { error: "Ein Fastbuzz benötigt mindestens eine Frage." };
    }
    if (rawQuestions.length > 100) {
        return { error: "Maximal 100 Fragen pro Fastbuzz erlaubt." };
    }

    const questions = [];
    for (let i = 0; i < rawQuestions.length; i++) {
        const q = rawQuestions[i];
        if (!q || typeof q !== "object") {
            return { error: `Frage ${i + 1} ist ungültig.` };
        }
        const type = ["single", "multi", "truefalse", "poll"].includes(q.type) ? q.type : "single";
        const text = String(q.text ?? "").trim().slice(0, 400);
        if (!text) {
            return { error: `Frage ${i + 1} benötigt einen Fragetext.` };
        }
        const rawOpts = Array.isArray(q.options) ? q.options.slice(0, 4) : [];
        if (rawOpts.length < 2) {
            return { error: `Frage ${i + 1} benötigt mindestens 2 Antwortmöglichkeiten.` };
        }
        const options = rawOpts.map((opt, idx) => ({
            text: String(opt?.text ?? "").trim().slice(0, 160),
            isCorrect: type === "poll" ? false : Boolean(opt?.isCorrect)
        }));
        if (options.some(o => !o.text)) {
            return { error: `Alle Antwortfelder in Frage ${i + 1} müssen ausgefüllt sein.` };
        }
        if (type !== "poll" && !options.some(o => o.isCorrect)) {
            return { error: `Frage ${i + 1} benötigt mindestens eine richtige Antwort.` };
        }
        const timeLimit = Math.max(5, Math.min(180, Number(q.timeLimit) || 20));
        const points = type === "poll"
            ? "none"
            : (["standard", "double", "none"].includes(q.points) ? q.points : "standard");

        questions.push({
            id: typeof q.id === "string" && q.id ? q.id.slice(0, 64) : `q_${i + 1}`,
            type,
            text,
            image: sanitizeImageUrl(q.image),
            timeLimit,
            points,
            explanation: String(q.explanation ?? "").trim().slice(0, 500),
            options
        });
    }

    const quizData = {
        schema: "lerntoolbox.fastbuzz.v1",
        title,
        description,
        category,
        tags,
        authorName,
        questions
    };

    const quizJson = JSON.stringify(quizData);
    if (quizJson.length > 512000) {
        return { error: "Das Fastbuzz überschreitet das Größenlimit von 500 KB (z. B. durch zu große Bilder)." };
    }

    return {
        title,
        description,
        category,
        tagsJson: JSON.stringify(tags),
        authorName,
        isPublic,
        questionCount: questions.length,
        quizJson,
        quizData
    };
}

export function formatQuizRow(row, currentUserId = null, includeData = true) {
    let tags = [];
    try { tags = JSON.parse(row.tags || "[]"); } catch {}
    let quizData = null;
    if (includeData && row.quiz_json) {
        try { quizData = JSON.parse(row.quiz_json); } catch {}
    }

    return {
        id: row.id,
        title: row.title,
        description: row.description || "",
        category: row.category || "Allgemeinwissen",
        tags: Array.isArray(tags) ? tags : [],
        authorName: row.author_name || "Community",
        isPublic: row.is_public === 1,
        questionCount: Number(row.question_count) || 0,
        playCount: Number(row.play_count) || 0,
        cloneCount: Number(row.clone_count) || 0,
        forkedFromId: row.forked_from_id || null,
        isOwner: Boolean(currentUserId && row.user_id === currentUserId),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        ...(includeData ? { quizData } : {})
    };
}

// js/fastbuzz/FastbuzzStore.js
(function () {
    const LOCAL_KEY = "lerntoolbox_fastbuzz_quizzes";
    const MAX_QUIZZES_PER_USER = 100;

    const CATEGORIES = [
        "Allgemeinwissen",
        "Informatik",
        "Mathematik",
        "Deutsch",
        "Englisch",
        "Naturwissenschaften",
        "Geschichte & Politik",
        "Wirtschaft",
        "Musik & Kunst",
        "Sport",
        "Sonstiges"
    ];

    const QUESTION_TYPES = [
        { value: "single", label: "Quiz (1 richtige Antwort)" },
        { value: "multi", label: "Mehrfachauswahl (mehrere richtig)" },
        { value: "truefalse", label: "Wahr oder Falsch" },
        { value: "poll", label: "Umfrage (ohne Punkte)" }
    ];

    const TIME_LIMITS = [5, 10, 15, 20, 30, 45, 60, 90, 120];

    const POINT_MODES = [
        { value: "standard", label: "Standard (bis 1.000 Pkt)" },
        { value: "double", label: "Doppelt (bis 2.000 Pkt)" },
        { value: "none", label: "Keine Punkte" }
    ];

    const AVATARS = (window.FastbuzzIcons && window.FastbuzzIcons.AVATAR_IDS) || [
        "av:bolt", "av:rocket", "av:star", "av:crown", "av:flame", "av:atom",
        "av:compass", "av:music", "av:shield", "av:diamond", "av:bot", "av:target"
    ];

    const OPTION_META = [
        { key: "A", colorClass: "fb-opt-a", label: "Option A" },
        { key: "B", colorClass: "fb-opt-b", label: "Option B" },
        { key: "C", colorClass: "fb-opt-c", label: "Option C" },
        { key: "D", colorClass: "fb-opt-d", label: "Option D" }
    ];

    function getOptionMeta(index, questionType = "single") {
        if (questionType === "truefalse") {
            return index === 0
                ? { key: "W", colorClass: "fb-opt-true", icon: "check", label: "Wahr" }
                : { key: "F", colorClass: "fb-opt-false", icon: "x", label: "Falsch" };
        }
        return OPTION_META[index] || OPTION_META[0];
    }

    function escapeHtml(str) {
        return String(str ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function generateId(prefix = "fb") {
        if (window.crypto && typeof window.crypto.randomUUID === "function") {
            return `${prefix}_${window.crypto.randomUUID()}`;
        }
        return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }

    function sanitizeImageUrl(url) {
        if (typeof url !== "string") return "";
        const trimmed = url.trim();
        if (!trimmed) return "";
        if (/^https?:\/\//i.test(trimmed)) return trimmed.slice(0, 1000);
        if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i.test(trimmed)) {
            return trimmed.length <= 140000 ? trimmed : "";
        }
        return "";
    }

    function compressImageFile(file, maxDim = 800, quality = 0.78) {
        return new Promise((resolve, reject) => {
            if (!file || !file.type || !file.type.startsWith("image/")) {
                reject(new Error("Bitte wähle eine gültige Bilddatei aus."));
                return;
            }
            const reader = new FileReader();
            reader.onerror = () => reject(new Error("Bild konnte nicht gelesen werden."));
            reader.onload = () => {
                const img = new Image();
                img.onerror = () => reject(new Error("Bild konnte nicht dekodiert werden."));
                img.onload = () => {
                    let w = img.width;
                    let h = img.height;
                    if (w > maxDim || h > maxDim) {
                        const scale = Math.min(maxDim / w, maxDim / h);
                        w = Math.max(1, Math.round(w * scale));
                        h = Math.max(1, Math.round(h * scale));
                    }
                    const canvas = document.createElement("canvas");
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext("2d");
                    ctx.drawImage(img, 0, 0, w, h);

                    let dataUrl = canvas.toDataURL("image/webp", quality);
                    if (!dataUrl.startsWith("data:image/webp") || dataUrl.length > 130000) {
                        dataUrl = canvas.toDataURL("image/jpeg", quality);
                    }
                    if (dataUrl.length > 138000) {
                        dataUrl = canvas.toDataURL("image/jpeg", 0.55);
                    }
                    if (dataUrl.length > 140000) {
                        reject(new Error("Das Bild ist auch komprimiert noch zu groß (max. ~100 KB)."));
                        return;
                    }
                    resolve(dataUrl);
                };
                img.src = reader.result;
            };
            reader.readAsDataURL(file);
        });
    }

    function createEmptyQuestion(type = "single") {
        if (type === "truefalse") {
            return {
                id: generateId("q"),
                type: "truefalse",
                text: "",
                image: "",
                timeLimit: 15,
                points: "standard",
                explanation: "",
                options: [
                    { text: "Wahr", isCorrect: true },
                    { text: "Falsch", isCorrect: false }
                ]
            };
        }
        return {
            id: generateId("q"),
            type,
            text: "",
            image: "",
            timeLimit: 20,
            points: type === "poll" ? "none" : "standard",
            explanation: "",
            options: [
                { text: "", isCorrect: type !== "poll" },
                { text: "", isCorrect: false },
                { text: "", isCorrect: false },
                { text: "", isCorrect: false }
            ]
        };
    }

    function createBlankQuiz(overrides = {}) {
        const now = new Date().toISOString();
        return {
            id: overrides.id || generateId("fb"),
            title: overrides.title || "Neues Fastbuzz",
            description: overrides.description || "",
            category: overrides.category || "Allgemeinwissen",
            tags: Array.isArray(overrides.tags) ? overrides.tags : [],
            authorName: overrides.authorName || "Community",
            isPublic: Boolean(overrides.isPublic),
            forkedFromId: overrides.forkedFromId || null,
            playCount: Number(overrides.playCount) || 0,
            cloneCount: Number(overrides.cloneCount) || 0,
            isOwner: overrides.isOwner !== false,
            createdAt: overrides.createdAt || now,
            updatedAt: overrides.updatedAt || now,
            questions: Array.isArray(overrides.questions) && overrides.questions.length > 0
                ? overrides.questions
                : [createEmptyQuestion("single")]
        };
    }

    function normalizeQuestion(raw, idx = 0) {
        const type = ["single", "multi", "truefalse", "poll"].includes(raw?.type) ? raw.type : "single";
        let options = Array.isArray(raw?.options) ? raw.options.slice(0, 4) : [];
        if (type === "truefalse") {
            options = [
                { text: String(options[0]?.text || "Wahr").slice(0, 160), isCorrect: Boolean(options[0]?.isCorrect) },
                { text: String(options[1]?.text || "Falsch").slice(0, 160), isCorrect: Boolean(options[1]?.isCorrect) }
            ];
            if (!options[0].isCorrect && !options[1].isCorrect) {
                options[0].isCorrect = true;
            }
        } else {
            while (options.length < 2) {
                options.push({ text: "", isCorrect: false });
            }
            options = options.map(o => ({
                text: String(o?.text ?? "").slice(0, 160),
                isCorrect: type === "poll" ? false : Boolean(o?.isCorrect)
            }));
        }

        return {
            id: typeof raw?.id === "string" && raw.id ? raw.id : generateId(`q${idx + 1}`),
            type,
            text: String(raw?.text ?? "").slice(0, 400),
            image: sanitizeImageUrl(raw?.image || ""),
            timeLimit: Math.max(5, Math.min(180, Number(raw?.timeLimit) || 20)),
            points: type === "poll" ? "none" : (["standard", "double", "none"].includes(raw?.points) ? raw.points : "standard"),
            explanation: String(raw?.explanation ?? "").slice(0, 500),
            options
        };
    }

    function normalizeQuiz(raw) {
        const source = raw?.quizData ? { ...raw.quizData, ...raw } : (raw || {});
        const questionsRaw = Array.isArray(source.questions) ? source.questions : [];
        const questions = questionsRaw.length > 0
            ? questionsRaw.map((q, i) => normalizeQuestion(q, i))
            : [createEmptyQuestion("single")];

        const tags = Array.isArray(source.tags)
            ? source.tags.map(t => String(t).trim()).filter(Boolean).slice(0, 8)
            : [];

        const now = new Date().toISOString();
        return {
            id: typeof source.id === "string" && source.id ? source.id : generateId("fb"),
            title: String(source.title || "Unbenanntes Fastbuzz").trim().slice(0, 120),
            description: String(source.description || "").trim().slice(0, 500),
            category: CATEGORIES.includes(source.category) ? source.category : (source.category || "Allgemeinwissen"),
            tags,
            authorName: String(source.authorName || source.author_name || "Community").trim().slice(0, 40) || "Community",
            isPublic: Boolean(source.isPublic || source.is_public === 1),
            forkedFromId: source.forkedFromId || source.forked_from_id || null,
            questionCount: questions.length,
            playCount: Number(source.playCount ?? source.play_count ?? 0),
            cloneCount: Number(source.cloneCount ?? source.clone_count ?? 0),
            isOwner: source.isOwner !== false,
            createdAt: source.createdAt || source.created_at || now,
            updatedAt: source.updatedAt || source.updated_at || now,
            questions
        };
    }

    function validateQuizForSaveOrPlay(quiz) {
        if (!quiz || !String(quiz.title || "").trim()) {
            return "Bitte gib einen Quiz-Titel ein.";
        }
        if (!Array.isArray(quiz.questions) || quiz.questions.length === 0) {
            return "Bitte füge mindestens eine Frage hinzu.";
        }
        for (let i = 0; i < quiz.questions.length; i++) {
            const q = quiz.questions[i];
            if (!String(q.text || "").trim()) {
                return `Frage ${i + 1}: Bitte einen Fragetext eingeben.`;
            }
            const validOpts = (q.options || []).filter(o => String(o.text || "").trim().length > 0);
            if (validOpts.length < 2) {
                return `Frage ${i + 1}: Mindestens 2 ausgefüllte Antworten erforderlich.`;
            }
            if ((q.options || []).some(o => !String(o.text || "").trim())) {
                return `Frage ${i + 1}: Leere Antwortfelder bitte ausfüllen oder entfernen (min. 2 Antworten).`;
            }
            if (q.type !== "poll" && !q.options.some(o => o.isCorrect)) {
                return `Frage ${i + 1}: Mindestens eine Antwort als richtig markieren.`;
            }
        }
        return null;
    }

    function createDemoQuiz() {
        return normalizeQuiz({
            id: generateId("fb_demo"),
            title: "Allgemeinwissen & Digitales (Demo)",
            description: "Ein kurzes Demo-Fastbuzz zum Ausprobieren von Einzelwahl, Wahr/Falsch, Mehrfachauswahl und Umfrage.",
            category: "Allgemeinwissen",
            tags: ["Demo", "Einstieg", "Schule"],
            authorName: "Lerntoolbox",
            isPublic: false,
            questions: [
                {
                    type: "single",
                    text: "Welcher Planet in unserem Sonnensystem wird auch als der 'Rote Planet' bezeichnet?",
                    timeLimit: 20,
                    points: "standard",
                    explanation: "Eisenoxid (Rost) auf der Oberfläche verleiht dem Mars seine rötliche Färbung.",
                    options: [
                        { text: "Venus", isCorrect: false },
                        { text: "Mars", isCorrect: true },
                        { text: "Jupiter", isCorrect: false },
                        { text: "Saturn", isCorrect: false }
                    ]
                },
                {
                    type: "truefalse",
                    text: "HTML steht für 'HyperText Markup Language'.",
                    timeLimit: 15,
                    points: "standard",
                    explanation: "HTML ist die Standard-Auszeichnungssprache für Webseiten.",
                    options: [
                        { text: "Wahr", isCorrect: true },
                        { text: "Falsch", isCorrect: false }
                    ]
                },
                {
                    type: "multi",
                    text: "Welche dieser Zahlen sind Primzahlen? (Mehrere Antworten möglich!)",
                    timeLimit: 25,
                    points: "double",
                    explanation: "2, 7 und 13 sind nur durch 1 und sich selbst teilbar. 9 = 3 × 3.",
                    options: [
                        { text: "2", isCorrect: true },
                        { text: "7", isCorrect: true },
                        { text: "9", isCorrect: false },
                        { text: "13", isCorrect: true }
                    ]
                },
                {
                    type: "poll",
                    text: "Wie hat dir diese kurze Demo-Runde gefallen?",
                    timeLimit: 15,
                    points: "none",
                    explanation: "Bei Umfragen gibt es keine falschen Antworten – jede Stimme zählt!",
                    options: [
                        { text: "Super schnell!", isCorrect: false },
                        { text: "Macht Spaß!", isCorrect: false },
                        { text: "Gute Übersicht", isCorrect: false },
                        { text: "Will ich selbst erstellen", isCorrect: false }
                    ]
                }
            ]
        });
    }

    function createQuizFromFlashcards(flashcardsList) {
        if (!Array.isArray(flashcardsList) || flashcardsList.length < 2) {
            return null;
        }
        const validCards = flashcardsList.filter(c => c && (c.front || c.question) && (c.back || c.answer));
        if (validCards.length < 2) return null;

        const questions = validCards.slice(0, 40).map((card, idx) => {
            const prompt = String(card.front || card.question).trim().slice(0, 350);
            const answer = String(card.back || card.answer).trim().slice(0, 150);
            const distractors = validCards
                .filter((_, i) => i !== idx)
                .map(c => String(c.back || c.answer).trim().slice(0, 150))
                .filter(t => t && t !== answer);

            // Shuffle distractors and pick up to 3
            const shuffled = distractors.slice().sort(() => Math.random() - 0.5).slice(0, 3);
            const rawOpts = [
                { text: answer, isCorrect: true },
                ...shuffled.map(text => ({ text, isCorrect: false }))
            ].sort(() => Math.random() - 0.5);

            return {
                id: generateId("q"),
                type: "single",
                text: prompt,
                image: "",
                timeLimit: 20,
                points: "standard",
                explanation: "",
                options: rawOpts
            };
        });

        return normalizeQuiz({
            title: "Flashcards-Quiz",
            description: `Automatisch aus ${questions.length} Karteikarten erstellt.`,
            category: "Allgemeinwissen",
            tags: ["Flashcards"],
            questions
        });
    }

    // --- LocalStorage CRUD ---
    function getLocalQuizzes() {
        try {
            const raw = localStorage.getItem(LOCAL_KEY);
            if (!raw) return [];
            const arr = JSON.parse(raw);
            if (!Array.isArray(arr)) return [];
            return arr.map(normalizeQuiz);
        } catch {
            return [];
        }
    }

    function setLocalQuizzes(list) {
        localStorage.setItem(LOCAL_KEY, JSON.stringify(list.map(normalizeQuiz)));
    }

    function saveLocalQuiz(quiz) {
        const normalized = normalizeQuiz({
            ...quiz,
            isPublic: false,
            updatedAt: new Date().toISOString()
        });
        const list = getLocalQuizzes();
        const idx = list.findIndex(q => q.id === normalized.id);
        if (idx >= 0) {
            list[idx] = normalized;
        } else {
            if (list.length >= MAX_QUIZZES_PER_USER) {
                throw new Error(`Maximal ${MAX_QUIZZES_PER_USER} eigene Fastbuzzes erlaubt. Bitte lösche zuerst ein bestehendes Fastbuzz.`);
            }
            list.unshift(normalized);
        }
        setLocalQuizzes(list);
        return normalized;
    }

    function deleteLocalQuiz(id) {
        const list = getLocalQuizzes().filter(q => q.id !== id);
        setLocalQuizzes(list);
    }

    // --- Cloud API ---
    async function apiRequest(url, options = {}) {
        const res = await fetch(url, {
            ...options,
            headers: {
                "Content-Type": "application/json",
                ...(options.headers || {})
            }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `Anfrage fehlgeschlagen (${res.status})`);
        }
        return data;
    }

    async function decryptCloudQuizRow(row) {
        if (!row || typeof row !== "object") return row;
        if (!window.LTBCrypto || !window.LTBCrypto.isUnlocked()) return row;
        const mk = window.LTBCrypto.getMasterKey();
        const copy = { ...row };
        try {
            if (window.LTBCrypto.isEncryptedString(copy.title)) {
                copy.title = await window.LTBCrypto.decryptString(mk, copy.title);
            }
            if (window.LTBCrypto.isEncryptedString(copy.description)) {
                copy.description = await window.LTBCrypto.decryptString(mk, copy.description);
            }
            if (copy.quizData && window.LTBCrypto.isEncryptedEnvelope(copy.quizData)) {
                const plainQuiz = await window.LTBCrypto.decryptJson(mk, copy.quizData);
                if (plainQuiz && typeof plainQuiz === "object") {
                    copy.title = plainQuiz.title || copy.title;
                    copy.description = plainQuiz.description || copy.description;
                    copy.category = plainQuiz.category || copy.category;
                    copy.tags = Array.isArray(plainQuiz.tags) ? plainQuiz.tags : copy.tags;
                    copy.authorName = plainQuiz.authorName || copy.authorName;
                    copy.questions = Array.isArray(plainQuiz.questions) ? plainQuiz.questions : [];
                    copy.quizData = plainQuiz;
                    copy.isEncrypted = true;
                }
            }
        } catch (_) {
            copy.title = copy.title || "🔒 Verschlüsseltes Quiz";
        }
        return copy;
    }

    async function fetchCloudQuizzes() {
        const data = await apiRequest("/api/fastbuzz/quizzes");
        const rows = data.quizzes || [];
        const decrypted = await Promise.all(rows.map(decryptCloudQuizRow));
        return decrypted.map(normalizeQuiz);
    }

    async function saveCloudQuiz(quiz, isNew = false) {
        const isPublic = Boolean(quiz.isPublic);
        const useE2ee = Boolean(!isPublic && window.LTBCrypto && window.LTBCrypto.isUnlocked());
        let payload;

        if (useE2ee) {
            const mk = window.LTBCrypto.getMasterKey();
            const plainData = {
                schema: "lerntoolbox.fastbuzz.v1",
                title: quiz.title,
                description: quiz.description,
                category: quiz.category,
                tags: quiz.tags,
                authorName: quiz.authorName || "Privat",
                questions: quiz.questions
            };
            const encryptedPayload = await window.LTBCrypto.encryptJson(mk, plainData);
            const encTitle = await window.LTBCrypto.encryptString(mk, quiz.title || "Privates Quiz");
            const encDesc = quiz.description
                ? await window.LTBCrypto.encryptString(mk, quiz.description)
                : "";
            payload = {
                title: encTitle,
                description: encDesc,
                category: "Privat",
                tags: [],
                authorName: "Privat",
                isPublic: false,
                questionCount: Array.isArray(quiz.questions) ? quiz.questions.length : 0,
                forkedFromId: quiz.forkedFromId || null,
                encryptedPayload
            };
        } else {
            payload = {
                title: quiz.title,
                description: quiz.description,
                category: quiz.category,
                tags: quiz.tags,
                authorName: quiz.authorName || "Community",
                isPublic,
                forkedFromId: quiz.forkedFromId || null,
                questions: quiz.questions
            };
        }

        if (isNew || !quiz.id || quiz.id.startsWith("fb_")) {
            const data = await apiRequest("/api/fastbuzz/quizzes", {
                method: "POST",
                body: JSON.stringify(payload)
            });
            const dec = await decryptCloudQuizRow(data.quiz);
            return normalizeQuiz(dec);
        }

        const data = await apiRequest(`/api/fastbuzz/quizzes/${encodeURIComponent(quiz.id)}`, {
            method: "PUT",
            body: JSON.stringify(payload)
        });
        const dec = await decryptCloudQuizRow(data.quiz);
        return normalizeQuiz(dec);
    }

    async function toggleCloudVisibility(id, isPublic, authorName) {
        return await apiRequest(`/api/fastbuzz/quizzes/${encodeURIComponent(id)}`, {
            method: "PUT",
            body: JSON.stringify({ visibilityOnly: true, isPublic: Boolean(isPublic), authorName })
        });
    }

    async function deleteCloudQuiz(id) {
        return await apiRequest(`/api/fastbuzz/quizzes/${encodeURIComponent(id)}`, {
            method: "DELETE"
        });
    }

    async function fetchQuizById(id) {
        const data = await apiRequest(`/api/fastbuzz/quizzes/${encodeURIComponent(id)}`);
        return normalizeQuiz(data.quiz);
    }

    async function fetchCatalog({ q = "", category = "", sort = "newest", limit = 40, offset = 0 } = {}) {
        const params = new URLSearchParams();
        if (q) params.set("q", q);
        if (category && category !== "Alle") params.set("category", category);
        if (sort) params.set("sort", sort);
        params.set("limit", String(limit));
        params.set("offset", String(offset));
        const data = await apiRequest(`/api/fastbuzz/catalog?${params.toString()}`);
        return data.quizzes || [];
    }

    async function cloneCatalogQuiz(id) {
        const data = await apiRequest(`/api/fastbuzz/quizzes/${encodeURIComponent(id)}/clone`, {
            method: "POST"
        });
        if (data.mode === "local" && data.quizData) {
            const localCopy = saveLocalQuiz({
                ...data.quizData,
                id: generateId("fb")
            });
            return { mode: "local", quiz: localCopy };
        }
        return { mode: "cloud", quiz: normalizeQuiz(data.quiz) };
    }

    async function migrateLocalQuizzesToCloud() {
        const locals = getLocalQuizzes();
        if (locals.length === 0) return 0;
        let migrated = 0;
        const remaining = [];
        for (const q of locals) {
            try {
                await saveCloudQuiz({ ...q, isPublic: false }, true);
                migrated++;
            } catch {
                remaining.push(q);
            }
        }
        setLocalQuizzes(remaining);
        return migrated;
    }

    // --- Import / Export ---
    function triggerBlobDownload(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    function slugifyFilename(name) {
        return String(name || "fastbuzz")
            .toLowerCase()
            .replace(/[^a-z0-9äöüß_-]+/gi, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 60) || "fastbuzz";
    }

    function toExportPayload(quiz) {
        const q = normalizeQuiz(quiz);
        return {
            schema: "lerntoolbox.fastbuzz.v1",
            exportedAt: new Date().toISOString(),
            title: q.title,
            description: q.description,
            category: q.category,
            tags: q.tags,
            authorName: q.authorName,
            questions: q.questions.map(item => ({
                type: item.type,
                text: item.text,
                image: item.image,
                timeLimit: item.timeLimit,
                points: item.points,
                explanation: item.explanation,
                options: item.options.map(o => ({ text: o.text, isCorrect: Boolean(o.isCorrect) }))
            }))
        };
    }

    function exportQuizAsJSON(quiz) {
        const payload = toExportPayload(quiz);
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
        triggerBlobDownload(blob, `${slugifyFilename(quiz.title)}.fastbuzz.json`);
    }

    function exportAllQuizzesAsJSON(quizzes) {
        const payload = {
            schema: "lerntoolbox.fastbuzz.bundle.v1",
            exportedAt: new Date().toISOString(),
            quizzes: (quizzes || []).map(toExportPayload)
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
        triggerBlobDownload(blob, `fastbuzz-sammlung-${new Date().toISOString().slice(0, 10)}.fastbuzz.json`);
    }

    function csvCell(val) {
        const str = String(val ?? "");
        if (/[";,\n\r]/.test(str)) {
            return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
    }

    function exportQuizAsCSV(quiz) {
        const q = normalizeQuiz(quiz);
        const headers = [
            "Fragetext", "Typ", "Zeit(s)", "Punkte",
            "Antwort A", "Antwort B", "Antwort C", "Antwort D",
            "Richtig(1-4)", "Erklärung"
        ];
        const rows = [headers.join(";")];
        q.questions.forEach(item => {
            const opts = item.options || [];
            const correctNums = opts
                .map((o, i) => (o.isCorrect ? String(i + 1) : null))
                .filter(Boolean)
                .join(",");
            rows.push([
                csvCell(item.text),
                csvCell(item.type),
                csvCell(item.timeLimit),
                csvCell(item.points),
                csvCell(opts[0]?.text || ""),
                csvCell(opts[1]?.text || ""),
                csvCell(opts[2]?.text || ""),
                csvCell(opts[3]?.text || ""),
                csvCell(correctNums),
                csvCell(item.explanation || "")
            ].join(";"));
        });

        const bom = "\uFEFF";
        const blob = new Blob([bom + rows.join("\r\n")], { type: "text/csv;charset=utf-8" });
        triggerBlobDownload(blob, `${slugifyFilename(q.title)}.csv`);
    }

    function downloadCSVTemplate() {
        const sample = [
            "Fragetext;Typ;Zeit(s);Punkte;Antwort A;Antwort B;Antwort C;Antwort D;Richtig(1-4);Erklärung",
            '"Was ist die Hauptstadt von Deutschland?";single;20;standard;München;Berlin;Hamburg;Köln;2;"Berlin ist seit 1990 Hauptstadt."',
            '"Wasser kocht bei Normaldruck bei 100 Grad Celsius.";truefalse;15;standard;Wahr;Falsch;;;1;""',
            '"Welche Sprachen laufen nativ im Browser?";multi;30;double;HTML;CSS;JavaScript;Python;1,2,3;"HTML, CSS und JS sind Web-Standards."'
        ].join("\r\n");
        const blob = new Blob(["\uFEFF" + sample], { type: "text/csv;charset=utf-8" });
        triggerBlobDownload(blob, "fastbuzz-vorlage.csv");
    }

    function parseCSVLines(text, delimiter) {
        const rows = [];
        let row = [];
        let field = "";
        let inQuotes = false;

        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            const next = text[i + 1];

            if (inQuotes) {
                if (ch === '"' && next === '"') {
                    field += '"';
                    i++;
                } else if (ch === '"') {
                    inQuotes = false;
                } else {
                    field += ch;
                }
            } else {
                if (ch === '"') {
                    inQuotes = true;
                } else if (ch === delimiter) {
                    row.push(field.trim());
                    field = "";
                } else if (ch === "\r" && next === "\n") {
                    row.push(field.trim());
                    rows.push(row);
                    row = [];
                    field = "";
                    i++;
                } else if (ch === "\n" || ch === "\r") {
                    row.push(field.trim());
                    rows.push(row);
                    row = [];
                    field = "";
                } else {
                    field += ch;
                }
            }
        }
        if (field.length > 0 || row.length > 0) {
            row.push(field.trim());
            rows.push(row);
        }
        return rows.filter(r => r.some(cell => cell.length > 0));
    }

    function parseImportedText(text, filename = "") {
        const cleanText = String(text || "").replace(/^\uFEFF/, "").trim();
        if (!cleanText) throw new Error("Die Datei ist leer.");

        const lowerName = filename.toLowerCase();
        if (lowerName.endsWith(".json") || cleanText.startsWith("{") || cleanText.startsWith("[")) {
            const parsed = JSON.parse(cleanText);
            if (Array.isArray(parsed)) {
                return parsed.map(item => normalizeQuiz({ ...item, id: generateId("fb"), isPublic: false }));
            }
            if (Array.isArray(parsed.quizzes)) {
                return parsed.quizzes.map(item => normalizeQuiz({ ...item, id: generateId("fb"), isPublic: false }));
            }
            if (Array.isArray(parsed.questions)) {
                return [normalizeQuiz({ ...parsed, id: generateId("fb"), isPublic: false })];
            }
            throw new Error("Unbekanntes JSON-Format.");
        }

        // CSV import
        const firstLine = cleanText.split(/\r?\n/)[0] || "";
        const delimiter = (firstLine.split(";").length >= firstLine.split(",").length) ? ";" : ",";
        const rows = parseCSVLines(cleanText, delimiter);
        if (rows.length < 2) {
            throw new Error("CSV muss eine Kopfzeile und mindestens eine Frage enthalten.");
        }

        const questions = [];
        for (let i = 1; i < rows.length; i++) {
            const cols = rows[i];
            const qText = cols[0] || "";
            if (!qText) continue;
            const type = ["single", "multi", "truefalse", "poll"].includes((cols[1] || "").toLowerCase())
                ? cols[1].toLowerCase()
                : "single";
            const timeLimit = Math.max(5, Math.min(180, Number(cols[2]) || 20));
            const points = ["standard", "double", "none"].includes((cols[3] || "").toLowerCase())
                ? cols[3].toLowerCase()
                : "standard";
            const rawOpts = [cols[4], cols[5], cols[6], cols[7]].filter(v => v && v.length > 0);
            const correctSet = new Set(
                String(cols[8] || "1")
                    .split(/[,\s|]+/)
                    .map(n => Number(n.trim()))
                    .filter(n => n >= 1 && n <= 4)
            );
            const explanation = cols[9] || "";

            const options = rawOpts.map((optText, idx) => ({
                text: optText,
                isCorrect: type === "poll" ? false : correctSet.has(idx + 1)
            }));
            if (options.length >= 2) {
                questions.push(normalizeQuestion({
                    type,
                    text: qText,
                    timeLimit,
                    points,
                    explanation,
                    options
                }, i - 1));
            }
        }

        if (questions.length === 0) {
            throw new Error("Keine gültigen Fragen in der CSV-Datei gefunden.");
        }

        const baseTitle = filename.replace(/\.(csv|txt)$/i, "") || "Importiertes Fastbuzz";
        return [normalizeQuiz({
            id: generateId("fb"),
            title: baseTitle,
            description: "Aus CSV importiert",
            questions
        })];
    }

    function exportSessionResultsAsCSV(leaderboard, questionStats, quizTitle) {
        const lines = [];
        lines.push(["Rang", "Name", "Punkte", "Richtige Antworten", "Max. Serie"].join(";"));
        (leaderboard || []).forEach((p, idx) => {
            lines.push([
                idx + 1,
                csvCell(p.name),
                p.score,
                p.correctCount,
                p.maxStreak || p.streak || 0
            ].join(";"));
        });

        if (Array.isArray(questionStats) && questionStats.length > 0) {
            lines.push("");
            lines.push(["Frage #", "Fragetext", "Antworten", "Richtig", "Quote (%)", "Ø Zeit (s)"].join(";"));
            questionStats.forEach(s => {
                lines.push([
                    s.questionIndex + 1,
                    csvCell(s.text),
                    s.totalAnswers,
                    s.correctAnswers,
                    s.accuracy,
                    (s.avgResponseMs / 1000).toFixed(1)
                ].join(";"));
            });
        }

        const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
        triggerBlobDownload(blob, `fastbuzz-ergebnisse-${slugifyFilename(quizTitle)}.csv`);
    }

    window.FastbuzzStore = {
        MAX_QUIZZES_PER_USER,
        CATEGORIES,
        QUESTION_TYPES,
        TIME_LIMITS,
        POINT_MODES,
        AVATARS,
        OPTION_META,
        getOptionMeta,
        escapeHtml,
        generateId,
        sanitizeImageUrl,
        compressImageFile,
        createEmptyQuestion,
        createBlankQuiz,
        normalizeQuestion,
        normalizeQuiz,
        validateQuizForSaveOrPlay,
        createDemoQuiz,
        createQuizFromFlashcards,
        getLocalQuizzes,
        saveLocalQuiz,
        deleteLocalQuiz,
        fetchCloudQuizzes,
        saveCloudQuiz,
        toggleCloudVisibility,
        deleteCloudQuiz,
        fetchQuizById,
        fetchCatalog,
        cloneCatalogQuiz,
        migrateLocalQuizzesToCloud,
        exportQuizAsJSON,
        exportAllQuizzesAsJSON,
        exportQuizAsCSV,
        downloadCSVTemplate,
        parseImportedText,
        exportSessionResultsAsCSV
    };
})();

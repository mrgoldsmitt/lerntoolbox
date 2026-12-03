import { DurableObject } from "cloudflare:workers";

const ROOM_TTL_MS = 3 * 60 * 60 * 1000;
const INTRO_DURATION_MS = 3000;
const GRACE_MS = 500;

const FUN_ADJECTIVES = [
    "Flinker", "Schlauer", "Mutiger", "Wacher", "Lustiger", "Starker",
    "Kleiner", "Großer", "Goldener", "Blauer", "Grüner", "Wilder",
    "Ruhiger", "Frecher", "Kühner", "Schneller"
];

const FUN_ANIMALS = [
    "Fuchs", "Panda", "Delfin", "Adler", "Tiger", "Koala", "Pinguin",
    "Otter", "Falke", "Luchs", "Biber", "Igel", "Wolf", "Dachs", "Gepard", "Eule"
];

const ALLOWED_AVATARS = [
    "av:bolt", "av:rocket", "av:star", "av:crown", "av:flame", "av:atom",
    "av:compass", "av:music", "av:shield", "av:diamond", "av:bot", "av:target",
    "🦊", "🐼", "🐬", "🦅", "🐯", "🐨", "🐧", "🦦", "🦉", "🐺",
    "🦁", "🐸", "🐙", "🦄", "🐝", "🦖", "🚀", "⚡", "🌟", "🎯"
];

function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: { "Content-Type": "application/json; charset=utf-8" }
    });
}

function generateSecretToken() {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

function sanitizeNickname(raw) {
    if (typeof raw !== "string") return "";
    return raw.replace(/[\u0000-\u001F\u007F<>]/g, "").trim().slice(0, 24);
}

function generateFriendlyNickname(existingNamesSet) {
    for (let attempt = 0; attempt < 30; attempt++) {
        const adj = FUN_ADJECTIVES[Math.floor(Math.random() * FUN_ADJECTIVES.length)];
        const animal = FUN_ANIMALS[Math.floor(Math.random() * FUN_ANIMALS.length)];
        const candidate = `${adj} ${animal}`.slice(0, 24);
        if (!existingNamesSet.has(candidate.toLowerCase())) {
            return candidate;
        }
    }
    const suffix = Math.floor(10 + Math.random() * 89);
    return `Gast ${suffix}`;
}

function prepareQuizForSession(quiz, settings) {
    const rawQuestions = Array.isArray(quiz.questions) ? quiz.questions : [];
    let prepared = rawQuestions.map((q, origIdx) => {
        const type = ["single", "multi", "truefalse", "poll"].includes(q.type) ? q.type : "single";
        const options = Array.isArray(q.options) ? q.options.slice(0, 4) : [];
        const indices = options.map((_, i) => i);
        const order = (settings.shuffleAnswers && type !== "truefalse") ? shuffleArray(indices) : indices;
        const mappedOptions = order.map((oldIdx, newIdx) => ({
            index: newIdx,
            text: String(options[oldIdx]?.text ?? "").slice(0, 160),
            isCorrect: Boolean(options[oldIdx]?.isCorrect)
        }));
        const timeLimit = Math.max(5, Math.min(180, Number(q.timeLimit) || 20));
        const pointMode = ["standard", "double", "none"].includes(q.points) ? q.points : "standard";
        return {
            origIndex: origIdx,
            type,
            text: String(q.text ?? "").slice(0, 400),
            image: typeof q.image === "string" ? q.image.slice(0, 140000) : "",
            timeLimit,
            points: type === "poll" ? "none" : pointMode,
            explanation: String(q.explanation ?? "").slice(0, 500),
            options: mappedOptions
        };
    });

    if (settings.shuffleQuestions && prepared.length > 1) {
        prepared = shuffleArray(prepared);
    }
    return prepared;
}

export class FastbuzzRoom extends DurableObject {
    constructor(ctx, env) {
        super(ctx, env);
        this.ctx = ctx;
        this.env = env;

        this.ctx.storage.sql.exec(`
            CREATE TABLE IF NOT EXISTS room_state (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS players (
                id TEXT PRIMARY KEY,
                token TEXT NOT NULL,
                name TEXT NOT NULL,
                avatar TEXT NOT NULL,
                score INTEGER DEFAULT 0,
                streak INTEGER DEFAULT 0,
                max_streak INTEGER DEFAULT 0,
                correct_count INTEGER DEFAULT 0,
                previous_rank INTEGER DEFAULT 0,
                connected INTEGER DEFAULT 1,
                kicked INTEGER DEFAULT 0,
                joined_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS answers (
                question_index INTEGER NOT NULL,
                player_id TEXT NOT NULL,
                choice_json TEXT NOT NULL,
                is_correct INTEGER NOT NULL,
                points INTEGER NOT NULL,
                response_ms INTEGER NOT NULL,
                answered_at INTEGER NOT NULL,
                PRIMARY KEY (question_index, player_id)
            );
        `);

        this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    }

    getMeta() {
        const rows = this.ctx.storage.sql.exec(
            "SELECT value FROM room_state WHERE key = 'meta'"
        ).toArray();
        if (rows.length === 0) return null;
        try {
            return JSON.parse(rows[0].value);
        } catch {
            return null;
        }
    }

    saveMeta(meta) {
        meta.updatedAt = Date.now();
        this.ctx.storage.sql.exec(
            "INSERT OR REPLACE INTO room_state (key, value) VALUES ('meta', ?)",
            JSON.stringify(meta)
        );
    }

    getQuestions() {
        const rows = this.ctx.storage.sql.exec(
            "SELECT value FROM room_state WHERE key = 'questions'"
        ).toArray();
        if (rows.length === 0) return [];
        try {
            return JSON.parse(rows[0].value);
        } catch {
            return [];
        }
    }

    saveQuestions(questions) {
        this.ctx.storage.sql.exec(
            "INSERT OR REPLACE INTO room_state (key, value) VALUES ('questions', ?)",
            JSON.stringify(questions)
        );
    }

    getActivePlayers() {
        return this.ctx.storage.sql.exec(
            "SELECT id, name, avatar, score, streak, max_streak, correct_count, previous_rank, connected, joined_at FROM players WHERE kicked = 0 ORDER BY score DESC, joined_at ASC"
        ).toArray();
    }

    getPublicPlayers() {
        return this.getActivePlayers().map((p, idx) => ({
            id: p.id,
            name: p.name,
            avatar: p.avatar,
            score: p.score,
            streak: p.streak,
            maxStreak: p.max_streak,
            correctCount: p.correct_count,
            rank: idx + 1,
            previousRank: p.previous_rank || (idx + 1),
            connected: p.connected === 1
        }));
    }

    getConnectedPlayerCount() {
        const rows = this.ctx.storage.sql.exec(
            "SELECT COUNT(*) AS cnt FROM players WHERE kicked = 0 AND connected = 1"
        ).toArray();
        return rows[0]?.cnt || 0;
    }

    getAnsweredCount(questionIndex) {
        const rows = this.ctx.storage.sql.exec(
            "SELECT COUNT(*) AS cnt FROM answers a JOIN players p ON a.player_id = p.id WHERE a.question_index = ? AND p.kicked = 0",
            questionIndex
        ).toArray();
        return rows[0]?.cnt || 0;
    }

    sanitizeQuestionForPlayer(q, showAnswerTextOnDevices) {
        return {
            type: q.type,
            text: q.text,
            image: q.image,
            timeLimit: q.timeLimit,
            points: q.points,
            options: q.options.map(opt => ({
                index: opt.index,
                text: showAnswerTextOnDevices ? opt.text : ""
            }))
        };
    }

    sanitizeQuestionForHost(q) {
        return {
            type: q.type,
            text: q.text,
            image: q.image,
            timeLimit: q.timeLimit,
            points: q.points,
            options: q.options.map(opt => ({
                index: opt.index,
                text: opt.text
            }))
        };
    }

    buildHostState(meta, questions) {
        const q = questions[meta.questionIndex] || null;
        const players = this.getPublicPlayers();
        const activeCount = players.filter(p => p.connected).length;
        const answeredCount = q ? this.getAnsweredCount(meta.questionIndex) : 0;
        const base = {
            pin: meta.pin,
            title: meta.title,
            phase: meta.phase,
            locked: Boolean(meta.locked),
            settings: meta.settings,
            questionIndex: meta.questionIndex,
            totalQuestions: questions.length,
            questionStartedAt: meta.questionStartedAt || null,
            questionEndsAt: meta.questionEndsAt || null,
            introEndsAt: meta.introEndsAt || null,
            players,
            playerCount: players.length,
            activeCount,
            answeredCount,
            serverNow: Date.now()
        };

        if (q && (meta.phase === "intro" || meta.phase === "question")) {
            base.question = this.sanitizeQuestionForHost(q);
        }
        if (meta.phase === "reveal" && meta.lastRevealHost) {
            base.reveal = meta.lastRevealHost;
        }
        if (meta.phase === "leaderboard" || meta.phase === "podium") {
            base.leaderboard = players;
        }
        if (meta.phase === "podium") {
            base.questionStats = this.computeAllQuestionStats(questions);
        }
        return base;
    }

    buildPlayerState(meta, questions, playerId) {
        const q = questions[meta.questionIndex] || null;
        const players = this.getPublicPlayers();
        const me = players.find(p => p.id === playerId) || null;
        const hasAnswered = q
            ? this.ctx.storage.sql.exec(
                "SELECT choice_json FROM answers WHERE question_index = ? AND player_id = ?",
                meta.questionIndex,
                playerId
            ).toArray().length > 0
            : false;

        const base = {
            pin: meta.pin,
            title: meta.title,
            phase: meta.phase,
            settings: {
                showAnswerTextOnDevices: Boolean(meta.settings.showAnswerTextOnDevices),
                nicknameGenerator: Boolean(meta.settings.nicknameGenerator),
                allowLateJoin: Boolean(meta.settings.allowLateJoin)
            },
            questionIndex: meta.questionIndex,
            totalQuestions: questions.length,
            questionStartedAt: meta.questionStartedAt || null,
            questionEndsAt: meta.questionEndsAt || null,
            introEndsAt: meta.introEndsAt || null,
            playerCount: players.length,
            me,
            hasAnswered,
            serverNow: Date.now()
        };

        if (q && meta.phase === "intro") {
            base.questionPreview = {
                type: q.type,
                points: q.points,
                timeLimit: q.timeLimit
            };
        }
        if (q && meta.phase === "question") {
            base.question = this.sanitizeQuestionForPlayer(q, meta.settings.showAnswerTextOnDevices);
        }
        if (meta.phase === "reveal" && q) {
            base.reveal = this.buildPlayerReveal(meta, q, playerId, players);
        }
        if (meta.phase === "leaderboard" || meta.phase === "podium") {
            base.topPlayers = players.slice(0, 5);
        }
        return base;
    }

    buildPlayerReveal(meta, q, playerId, rankedPlayers) {
        const ansRows = this.ctx.storage.sql.exec(
            "SELECT choice_json, is_correct, points, response_ms FROM answers WHERE question_index = ? AND player_id = ?",
            meta.questionIndex,
            playerId
        ).toArray();

        const meIdx = rankedPlayers.findIndex(p => p.id === playerId);
        const me = meIdx >= 0 ? rankedPlayers[meIdx] : null;
        const rank = meIdx >= 0 ? meIdx + 1 : 0;
        const ahead = meIdx > 0 ? rankedPlayers[meIdx - 1] : null;
        const behindBy = ahead && me ? Math.max(0, ahead.score - me.score) : 0;

        const correctIndices = q.options.filter(o => o.isCorrect).map(o => o.index);
        const ans = ansRows[0] || null;
        let myChoices = [];
        if (ans) {
            try { myChoices = JSON.parse(ans.choice_json); } catch {}
        }

        return {
            questionIndex: meta.questionIndex,
            type: q.type,
            answered: Boolean(ans),
            myChoices,
            isCorrect: ans ? ans.is_correct === 1 : false,
            pointsEarned: ans ? ans.points : 0,
            totalScore: me ? me.score : 0,
            streak: me ? me.streak : 0,
            rank,
            previousRank: me ? me.previousRank : rank,
            behindBy,
            behindName: ahead ? ahead.name : null,
            correctIndices,
            correctTexts: q.options.filter(o => o.isCorrect).map(o => o.text),
            explanation: q.explanation || ""
        };
    }

    computeAllQuestionStats(questions) {
        return questions.map((q, idx) => {
            const rows = this.ctx.storage.sql.exec(
                "SELECT is_correct, response_ms FROM answers a JOIN players p ON a.player_id = p.id WHERE a.question_index = ? AND p.kicked = 0",
                idx
            ).toArray();
            const total = rows.length;
            const correct = rows.filter(r => r.is_correct === 1).length;
            const avgMs = total > 0 ? Math.round(rows.reduce((acc, r) => acc + r.response_ms, 0) / total) : 0;
            const accuracy = total > 0 ? Math.round((correct / total) * 100) : 0;
            return {
                questionIndex: idx,
                text: q.text,
                type: q.type,
                totalAnswers: total,
                correctAnswers: correct,
                accuracy,
                avgResponseMs: avgMs
            };
        });
    }

    sendToSocket(ws, payload) {
        try {
            ws.send(JSON.stringify(payload));
        } catch {
            // Ignore broken socket
        }
    }

    broadcastHost(payload) {
        for (const ws of this.ctx.getWebSockets("host")) {
            this.sendToSocket(ws, payload);
        }
    }

    broadcastPlayers(payloadFactory) {
        for (const ws of this.ctx.getWebSockets("player")) {
            const att = ws.deserializeAttachment();
            if (!att || !att.playerId) continue;
            const payload = typeof payloadFactory === "function" ? payloadFactory(att.playerId) : payloadFactory;
            if (payload) this.sendToSocket(ws, payload);
        }
    }

    scheduleNextAlarm(meta) {
        const cleanupAt = (meta.createdAt || Date.now()) + ROOM_TTL_MS;
        let nextAt = cleanupAt;
        if (meta.alarmAt && meta.alarmAt < nextAt) {
            nextAt = meta.alarmAt;
        }
        return this.ctx.storage.setAlarm(nextAt);
    }

    async fetch(request) {
        const url = new URL(request.url);

        if (request.method === "POST" && url.pathname === "/init") {
            const existing = this.getMeta();
            if (
                existing &&
                existing.phase !== "ended" &&
                existing.updatedAt &&
                (Date.now() - existing.updatedAt) < ROOM_TTL_MS
            ) {
                return jsonResponse({ error: "PIN bereits belegt" }, 409);
            }

            const body = await request.json().catch(() => null);
            if (!body || !body.quiz || !Array.isArray(body.quiz.questions) || body.quiz.questions.length === 0) {
                return jsonResponse({ error: "Ungültiges Quiz" }, 400);
            }

            // Close any leftover sockets from an expired room
            for (const ws of this.ctx.getWebSockets()) {
                try { ws.close(4000, "New session initialized"); } catch {}
            }

            this.ctx.storage.sql.exec("DELETE FROM answers; DELETE FROM players; DELETE FROM room_state;");

            const rawSettings = body.settings || {};
            const settings = {
                shuffleQuestions: Boolean(rawSettings.shuffleQuestions),
                shuffleAnswers: Boolean(rawSettings.shuffleAnswers),
                showAnswerTextOnDevices: rawSettings.showAnswerTextOnDevices !== false,
                nicknameGenerator: Boolean(rawSettings.nicknameGenerator),
                allowLateJoin: rawSettings.allowLateJoin !== false,
                skipIntro: Boolean(rawSettings.skipIntro)
            };

            const questions = prepareQuizForSession(body.quiz, settings);
            const hostToken = generateSecretToken();
            const now = Date.now();
            const meta = {
                pin: String(body.pin || ""),
                quizId: body.quiz.id || null,
                title: String(body.quiz.title || "Fastbuzz Quiz").slice(0, 120),
                hostToken,
                phase: "lobby",
                locked: false,
                questionIndex: 0,
                settings,
                createdAt: now,
                updatedAt: now,
                alarmAction: "cleanup",
                alarmAt: now + ROOM_TTL_MS
            };

            this.saveQuestions(questions);
            this.saveMeta(meta);
            await this.ctx.storage.setAlarm(now + ROOM_TTL_MS);

            return jsonResponse({ ok: true, pin: meta.pin, hostToken }, 201);
        }

        if (request.method === "GET" && url.pathname === "/info") {
            const meta = this.getMeta();
            if (!meta || meta.phase === "ended" || (Date.now() - meta.updatedAt) > ROOM_TTL_MS) {
                return jsonResponse({ exists: false }, 200);
            }
            const questions = this.getQuestions();
            const players = this.getPublicPlayers();
            return jsonResponse({
                exists: true,
                pin: meta.pin,
                title: meta.title,
                phase: meta.phase,
                questionCount: questions.length,
                playerCount: players.length,
                locked: Boolean(meta.locked),
                allowLateJoin: Boolean(meta.settings.allowLateJoin),
                nicknameGenerator: Boolean(meta.settings.nicknameGenerator)
            }, 200);
        }

        if ((request.headers.get("Upgrade") || "").toLowerCase() === "websocket") {
            const meta = this.getMeta();
            if (!meta || meta.phase === "ended" || (Date.now() - meta.updatedAt) > ROOM_TTL_MS) {
                return jsonResponse({ error: "Spiel-Session nicht gefunden oder beendet" }, 404);
            }

            const role = url.searchParams.get("role") === "host" ? "host" : "player";
            const questions = this.getQuestions();

            if (role === "host") {
                const token = url.searchParams.get("token") || "";
                if (!token || token !== meta.hostToken) {
                    return jsonResponse({ error: "Ungültiger Host-Token" }, 403);
                }

                const pair = new WebSocketPair();
                const [client, server] = Object.values(pair);
                this.ctx.acceptWebSocket(server, ["host"]);
                server.serializeAttachment({ role: "host" });

                this.sendToSocket(server, {
                    type: "state_sync",
                    state: this.buildHostState(meta, questions)
                });

                return new Response(null, { status: 101, webSocket: client });
            }

            // Player connection
            const reconnectId = url.searchParams.get("playerId") || "";
            const reconnectToken = url.searchParams.get("playerToken") || "";

            const pair = new WebSocketPair();
            const [client, server] = Object.values(pair);
            this.ctx.acceptWebSocket(server, ["player"]);

            if (reconnectId && reconnectToken) {
                const existingRows = this.ctx.storage.sql.exec(
                    "SELECT id, token, name, avatar, kicked FROM players WHERE id = ?",
                    reconnectId
                ).toArray();

                if (existingRows.length > 0 && existingRows[0].token === reconnectToken && existingRows[0].kicked === 0) {
                    this.ctx.storage.sql.exec(
                        "UPDATE players SET connected = 1 WHERE id = ?",
                        reconnectId
                    );
                    server.serializeAttachment({ role: "player", playerId: reconnectId });

                    const playerState = this.buildPlayerState(meta, questions, reconnectId);
                    this.sendToSocket(server, {
                        type: "joined",
                        playerId: reconnectId,
                        reconnectToken,
                        player: playerState.me,
                        state: playerState
                    });

                    const players = this.getPublicPlayers();
                    this.broadcastHost({
                        type: "players_updated",
                        players,
                        playerCount: players.length,
                        activeCount: players.filter(p => p.connected).length
                    });

                    return new Response(null, { status: 101, webSocket: client });
                }
            }

            server.serializeAttachment({ role: "player", playerId: null });
            this.sendToSocket(server, {
                type: "hello",
                pin: meta.pin,
                title: meta.title,
                phase: meta.phase,
                locked: Boolean(meta.locked),
                allowLateJoin: Boolean(meta.settings.allowLateJoin),
                nicknameGenerator: Boolean(meta.settings.nicknameGenerator),
                serverNow: Date.now()
            });

            return new Response(null, { status: 101, webSocket: client });
        }

        return jsonResponse({ error: "Not found" }, 404);
    }

    async transitionToQuestion(meta, questions) {
        const q = questions[meta.questionIndex];
        if (!q) {
            return this.transitionToPodium(meta, questions);
        }

        const now = Date.now();
        const endsAt = now + q.timeLimit * 1000;
        meta.phase = "question";
        meta.questionStartedAt = now;
        meta.questionEndsAt = endsAt;
        meta.introEndsAt = null;
        meta.lastRevealHost = null;
        meta.alarmAction = "reveal";
        meta.alarmAt = endsAt;
        this.saveMeta(meta);
        await this.scheduleNextAlarm(meta);

        const activeCount = this.getConnectedPlayerCount();
        this.broadcastHost({
            type: "phase_change",
            phase: "question",
            questionIndex: meta.questionIndex,
            totalQuestions: questions.length,
            questionStartedAt: now,
            questionEndsAt: endsAt,
            activeCount,
            answeredCount: 0,
            question: this.sanitizeQuestionForHost(q),
            serverNow: Date.now()
        });

        this.broadcastPlayers(() => ({
            type: "phase_change",
            phase: "question",
            questionIndex: meta.questionIndex,
            totalQuestions: questions.length,
            questionStartedAt: now,
            questionEndsAt: endsAt,
            question: this.sanitizeQuestionForPlayer(q, meta.settings.showAnswerTextOnDevices),
            serverNow: Date.now()
        }));
    }

    async transitionToIntro(meta, questions, questionIndex) {
        const q = questions[questionIndex];
        if (!q) {
            return this.transitionToPodium(meta, questions);
        }

        // Snapshot previous ranks before this question alters scores
        const currentRanked = this.getActivePlayers();
        currentRanked.forEach((p, idx) => {
            this.ctx.storage.sql.exec(
                "UPDATE players SET previous_rank = ? WHERE id = ?",
                idx + 1,
                p.id
            );
        });

        meta.questionIndex = questionIndex;
        if (meta.settings.skipIntro) {
            return this.transitionToQuestion(meta, questions);
        }

        const now = Date.now();
        const introEndsAt = now + INTRO_DURATION_MS;
        meta.phase = "intro";
        meta.introEndsAt = introEndsAt;
        meta.questionStartedAt = null;
        meta.questionEndsAt = null;
        meta.lastRevealHost = null;
        meta.alarmAction = "start_question";
        meta.alarmAt = introEndsAt;
        this.saveMeta(meta);
        await this.scheduleNextAlarm(meta);

        this.broadcastHost({
            type: "phase_change",
            phase: "intro",
            questionIndex,
            totalQuestions: questions.length,
            introEndsAt,
            question: this.sanitizeQuestionForHost(q),
            serverNow: Date.now()
        });

        this.broadcastPlayers(() => ({
            type: "phase_change",
            phase: "intro",
            questionIndex,
            totalQuestions: questions.length,
            introEndsAt,
            questionPreview: {
                type: q.type,
                points: q.points,
                timeLimit: q.timeLimit
            },
            serverNow: Date.now()
        }));
    }

    async transitionToReveal(meta, questions) {
        if (meta.phase !== "question") return;
        const q = questions[meta.questionIndex];
        if (!q) return;

        // Players who did not answer lose their streak (except on poll)
        if (q.type !== "poll") {
            this.ctx.storage.sql.exec(
                "UPDATE players SET streak = 0 WHERE kicked = 0 AND id NOT IN (SELECT player_id FROM answers WHERE question_index = ?)",
                meta.questionIndex
            );
        }

        const ansRows = this.ctx.storage.sql.exec(
            "SELECT a.choice_json, a.is_correct, a.points, a.response_ms FROM answers a JOIN players p ON a.player_id = p.id WHERE a.question_index = ? AND p.kicked = 0",
            meta.questionIndex
        ).toArray();

        const counts = q.options.map(() => 0);
        let correctCount = 0;
        for (const r of ansRows) {
            if (r.is_correct === 1) correctCount++;
            try {
                const chosen = JSON.parse(r.choice_json);
                if (Array.isArray(chosen)) {
                    for (const idx of chosen) {
                        if (typeof idx === "number" && idx >= 0 && idx < counts.length) {
                            counts[idx]++;
                        }
                    }
                }
            } catch {}
        }

        const correctIndices = q.options.filter(o => o.isCorrect).map(o => o.index);
        const players = this.getPublicPlayers();

        const hostReveal = {
            questionIndex: meta.questionIndex,
            type: q.type,
            counts,
            totalAnswers: ansRows.length,
            correctCount,
            correctIndices,
            explanation: q.explanation || "",
            hasMoreQuestions: meta.questionIndex + 1 < questions.length
        };

        meta.phase = "reveal";
        meta.lastRevealHost = hostReveal;
        meta.alarmAction = "cleanup";
        meta.alarmAt = (meta.createdAt || Date.now()) + ROOM_TTL_MS;
        this.saveMeta(meta);
        await this.scheduleNextAlarm(meta);

        this.broadcastHost({
            type: "phase_change",
            phase: "reveal",
            questionIndex: meta.questionIndex,
            totalQuestions: questions.length,
            reveal: hostReveal,
            players,
            serverNow: Date.now()
        });

        this.broadcastPlayers((playerId) => ({
            type: "phase_change",
            phase: "reveal",
            questionIndex: meta.questionIndex,
            totalQuestions: questions.length,
            reveal: this.buildPlayerReveal(meta, q, playerId, players),
            serverNow: Date.now()
        }));
    }

    async transitionToLeaderboard(meta, questions) {
        const players = this.getPublicPlayers();
        meta.phase = "leaderboard";
        meta.alarmAction = "cleanup";
        meta.alarmAt = (meta.createdAt || Date.now()) + ROOM_TTL_MS;
        this.saveMeta(meta);
        await this.scheduleNextAlarm(meta);

        this.broadcastHost({
            type: "phase_change",
            phase: "leaderboard",
            questionIndex: meta.questionIndex,
            totalQuestions: questions.length,
            leaderboard: players,
            serverNow: Date.now()
        });

        this.broadcastPlayers((playerId) => {
            const idx = players.findIndex(p => p.id === playerId);
            return {
                type: "phase_change",
                phase: "leaderboard",
                questionIndex: meta.questionIndex,
                totalQuestions: questions.length,
                topPlayers: players.slice(0, 5),
                me: idx >= 0 ? players[idx] : null,
                rank: idx >= 0 ? idx + 1 : 0,
                serverNow: Date.now()
            };
        });
    }

    async transitionToPodium(meta, questions) {
        const players = this.getPublicPlayers();
        const questionStats = this.computeAllQuestionStats(questions);

        meta.phase = "podium";
        meta.alarmAction = "cleanup";
        meta.alarmAt = (meta.createdAt || Date.now()) + ROOM_TTL_MS;
        this.saveMeta(meta);
        await this.scheduleNextAlarm(meta);

        this.broadcastHost({
            type: "phase_change",
            phase: "podium",
            totalQuestions: questions.length,
            leaderboard: players,
            questionStats,
            serverNow: Date.now()
        });

        this.broadcastPlayers((playerId) => {
            const idx = players.findIndex(p => p.id === playerId);
            return {
                type: "phase_change",
                phase: "podium",
                totalQuestions: questions.length,
                topPlayers: players.slice(0, 3),
                me: idx >= 0 ? players[idx] : null,
                rank: idx >= 0 ? idx + 1 : 0,
                serverNow: Date.now()
            };
        });
    }

    async webSocketMessage(ws, rawMessage) {
        if (typeof rawMessage !== "string") return;
        let msg;
        try {
            msg = JSON.parse(rawMessage);
        } catch {
            return;
        }
        if (!msg || typeof msg.type !== "string") return;

        const meta = this.getMeta();
        if (!meta || meta.phase === "ended") {
            this.sendToSocket(ws, { type: "session_ended" });
            return;
        }
        const questions = this.getQuestions();
        const att = ws.deserializeAttachment() || {};

        // --- HOST COMMANDS ---
        if (att.role === "host") {
            if (msg.type === "start_game") {
                if (meta.phase === "lobby") {
                    await this.transitionToIntro(meta, questions, 0);
                }
                return;
            }
            if (msg.type === "skip_intro") {
                if (meta.phase === "intro") {
                    await this.transitionToQuestion(meta, questions);
                }
                return;
            }
            if (msg.type === "end_question") {
                if (meta.phase === "question") {
                    await this.transitionToReveal(meta, questions);
                }
                return;
            }
            if (msg.type === "next_phase") {
                if (meta.phase === "intro") {
                    await this.transitionToQuestion(meta, questions);
                } else if (meta.phase === "question") {
                    await this.transitionToReveal(meta, questions);
                } else if (meta.phase === "reveal") {
                    if (meta.questionIndex + 1 < questions.length) {
                        await this.transitionToLeaderboard(meta, questions);
                    } else {
                        await this.transitionToPodium(meta, questions);
                    }
                } else if (meta.phase === "leaderboard") {
                    if (meta.questionIndex + 1 < questions.length) {
                        await this.transitionToIntro(meta, questions, meta.questionIndex + 1);
                    } else {
                        await this.transitionToPodium(meta, questions);
                    }
                }
                return;
            }
            if (msg.type === "toggle_lock") {
                meta.locked = !meta.locked;
                this.saveMeta(meta);
                this.broadcastHost({ type: "room_lock_changed", locked: meta.locked });
                return;
            }
            if (msg.type === "kick_player" && typeof msg.playerId === "string") {
                this.ctx.storage.sql.exec(
                    "UPDATE players SET kicked = 1, connected = 0 WHERE id = ?",
                    msg.playerId
                );
                for (const pws of this.ctx.getWebSockets("player")) {
                    const pAtt = pws.deserializeAttachment();
                    if (pAtt && pAtt.playerId === msg.playerId) {
                        this.sendToSocket(pws, { type: "kicked", reason: "Du wurdest vom Host entfernt." });
                        try { pws.close(4001, "Kicked by host"); } catch {}
                    }
                }
                const players = this.getPublicPlayers();
                this.broadcastHost({
                    type: "players_updated",
                    players,
                    playerCount: players.length,
                    activeCount: players.filter(p => p.connected).length
                });
                return;
            }
            if (msg.type === "restart_game") {
                this.ctx.storage.sql.exec("DELETE FROM answers;");
                this.ctx.storage.sql.exec("UPDATE players SET score = 0, streak = 0, max_streak = 0, correct_count = 0, previous_rank = 0;");
                const updatedQuestions = prepareQuizForSession({ title: meta.title, questions }, meta.settings);
                this.saveQuestions(updatedQuestions);
                meta.phase = "lobby";
                meta.questionIndex = 0;
                meta.questionStartedAt = null;
                meta.questionEndsAt = null;
                meta.introEndsAt = null;
                meta.lastRevealHost = null;
                meta.alarmAction = "cleanup";
                meta.alarmAt = Date.now() + ROOM_TTL_MS;
                this.saveMeta(meta);
                await this.scheduleNextAlarm(meta);

                this.broadcastHost({
                    type: "state_sync",
                    state: this.buildHostState(meta, updatedQuestions)
                });
                this.broadcastPlayers((playerId) => ({
                    type: "state_sync",
                    state: this.buildPlayerState(meta, updatedQuestions, playerId)
                }));
                return;
            }
            if (msg.type === "end_game") {
                meta.phase = "ended";
                this.saveMeta(meta);
                for (const pws of this.ctx.getWebSockets("player")) {
                    this.sendToSocket(pws, { type: "session_ended" });
                    try { pws.close(4002, "Session ended"); } catch {}
                }
                for (const hws of this.ctx.getWebSockets("host")) {
                    this.sendToSocket(hws, { type: "session_ended" });
                    try { hws.close(4002, "Session ended"); } catch {}
                }
                this.ctx.storage.sql.exec("DELETE FROM answers; DELETE FROM players; DELETE FROM room_state;");
                return;
            }
            return;
        }

        // --- PLAYER COMMANDS ---
        if (att.role === "player") {
            if (msg.type === "join") {
                if (att.playerId) {
                    const state = this.buildPlayerState(meta, questions, att.playerId);
                    this.sendToSocket(ws, { type: "state_sync", state });
                    return;
                }
                if (meta.locked) {
                    this.sendToSocket(ws, { type: "join_error", code: "LOCKED", message: "Dieser Raum ist aktuell gesperrt." });
                    return;
                }
                if (meta.phase !== "lobby" && !meta.settings.allowLateJoin) {
                    this.sendToSocket(ws, { type: "join_error", code: "IN_PROGRESS", message: "Das Quiz läuft bereits. Später Beitreten ist deaktiviert." });
                    return;
                }

                const existingPlayers = this.getActivePlayers();
                if (existingPlayers.length >= 150) {
                    this.sendToSocket(ws, { type: "join_error", code: "FULL", message: "Der Raum ist voll (max. 150 Mitspieler)." });
                    return;
                }

                const existingNames = new Set(existingPlayers.map(p => p.name.toLowerCase()));
                let name = "";
                if (meta.settings.nicknameGenerator) {
                    name = generateFriendlyNickname(existingNames);
                } else {
                    name = sanitizeNickname(msg.name);
                    if (!name) {
                        this.sendToSocket(ws, { type: "join_error", code: "INVALID_NAME", message: "Bitte gib einen Spitznamen ein." });
                        return;
                    }
                    if (existingNames.has(name.toLowerCase())) {
                        let suffix = 2;
                        let candidate = `${name.slice(0, 20)} #${suffix}`;
                        while (existingNames.has(candidate.toLowerCase())) {
                            suffix++;
                            candidate = `${name.slice(0, 20)} #${suffix}`;
                        }
                        name = candidate;
                    }
                }

                const defaultPool = ALLOWED_AVATARS.slice(0, 12);
                const avatar = ALLOWED_AVATARS.includes(msg.avatar)
                    ? msg.avatar
                    : defaultPool[Math.floor(Math.random() * defaultPool.length)];
                const playerId = crypto.randomUUID();
                const reconnectToken = generateSecretToken();
                const now = Date.now();

                this.ctx.storage.sql.exec(
                    "INSERT INTO players (id, token, name, avatar, score, streak, max_streak, correct_count, previous_rank, connected, kicked, joined_at) VALUES (?, ?, ?, ?, 0, 0, 0, 0, ?, 1, 0, ?)",
                    playerId,
                    reconnectToken,
                    name,
                    avatar,
                    existingPlayers.length + 1,
                    now
                );

                ws.serializeAttachment({ role: "player", playerId });

                const playerState = this.buildPlayerState(meta, questions, playerId);
                this.sendToSocket(ws, {
                    type: "joined",
                    playerId,
                    reconnectToken,
                    player: playerState.me,
                    state: playerState
                });

                const players = this.getPublicPlayers();
                this.broadcastHost({
                    type: "player_joined",
                    player: playerState.me,
                    players,
                    playerCount: players.length,
                    activeCount: players.filter(p => p.connected).length
                });
                return;
            }

            if (msg.type === "answer") {
                const playerId = att.playerId;
                if (!playerId) return;

                const pRows = this.ctx.storage.sql.exec(
                    "SELECT id, score, streak, max_streak, correct_count, kicked FROM players WHERE id = ?",
                    playerId
                ).toArray();
                if (pRows.length === 0 || pRows[0].kicked === 1) return;
                const player = pRows[0];

                if (meta.phase !== "question" || msg.questionIndex !== meta.questionIndex) return;
                const now = Date.now();
                if (meta.questionEndsAt && now > meta.questionEndsAt + GRACE_MS) return;

                const q = questions[meta.questionIndex];
                if (!q) return;

                const rawChoices = Array.isArray(msg.choices) ? msg.choices : [msg.choices];
                const uniqueChoices = [...new Set(
                    rawChoices
                        .map(c => Number(c))
                        .filter(c => Number.isInteger(c) && c >= 0 && c < q.options.length)
                )];
                if (uniqueChoices.length === 0) return;

                const finalChoices = q.type === "multi" ? uniqueChoices : [uniqueChoices[0]];
                const correctSet = new Set(q.options.filter(o => o.isCorrect).map(o => o.index));

                const startedAt = meta.questionStartedAt || now;
                const timeLimitMs = Math.max(1000, q.timeLimit * 1000);
                const responseMs = Math.max(50, Math.min(timeLimitMs, now - startedAt));

                const maxBase = q.points === "double" ? 2000 : (q.points === "none" ? 0 : 1000);
                const ratio = Math.max(0, Math.min(1, responseMs / timeLimitMs));
                const speedBase = Math.round(maxBase * (1 - ratio / 2));

                let isCorrect = false;
                let basePoints = 0;

                if (q.type === "poll") {
                    isCorrect = true;
                    basePoints = 0;
                } else if (q.type === "multi") {
                    const allCorrect = finalChoices.every(idx => correctSet.has(idx));
                    if (allCorrect && correctSet.size > 0) {
                        isCorrect = finalChoices.length === correctSet.size;
                        basePoints = Math.round(speedBase * (finalChoices.length / correctSet.size));
                    }
                } else {
                    isCorrect = correctSet.has(finalChoices[0]);
                    basePoints = isCorrect ? speedBase : 0;
                }

                let newStreak = player.streak;
                let streakBonus = 0;
                if (q.type !== "poll") {
                    if (isCorrect) {
                        newStreak = player.streak + 1;
                        if (maxBase > 0 && newStreak >= 2) {
                            streakBonus = Math.min((newStreak - 1) * 100, 500);
                        }
                    } else {
                        newStreak = 0;
                    }
                }

                const totalPoints = basePoints + streakBonus;
                const insertRes = this.ctx.storage.sql.exec(
                    "INSERT OR IGNORE INTO answers (question_index, player_id, choice_json, is_correct, points, response_ms, answered_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    meta.questionIndex,
                    playerId,
                    JSON.stringify(finalChoices),
                    isCorrect ? 1 : 0,
                    totalPoints,
                    responseMs,
                    now
                );

                if (insertRes.rowsWritten > 0) {
                    const newScore = player.score + totalPoints;
                    const newMaxStreak = Math.max(player.max_streak || 0, newStreak);
                    const newCorrectCount = player.correct_count + (isCorrect && q.type !== "poll" ? 1 : 0);
                    this.ctx.storage.sql.exec(
                        "UPDATE players SET score = ?, streak = ?, max_streak = ?, correct_count = ? WHERE id = ?",
                        newScore,
                        newStreak,
                        newMaxStreak,
                        newCorrectCount,
                        playerId
                    );
                }

                this.sendToSocket(ws, {
                    type: "answer_ack",
                    questionIndex: meta.questionIndex,
                    choices: finalChoices
                });

                const answeredCount = this.getAnsweredCount(meta.questionIndex);
                const totalActive = this.getConnectedPlayerCount();

                this.broadcastHost({
                    type: "answer_count",
                    questionIndex: meta.questionIndex,
                    answeredCount,
                    totalActive
                });

                if (totalActive > 0 && answeredCount >= totalActive && meta.alarmAction === "reveal") {
                    const fastRevealAt = Date.now() + 350;
                    if (!meta.alarmAt || fastRevealAt < meta.alarmAt) {
                        meta.alarmAt = fastRevealAt;
                        this.saveMeta(meta);
                        await this.scheduleNextAlarm(meta);
                    }
                }
            }
        }
    }

    async webSocketClose(ws, code) {
        const att = ws.deserializeAttachment();
        if (att && att.role === "player" && att.playerId) {
            this.ctx.storage.sql.exec(
                "UPDATE players SET connected = 0 WHERE id = ?",
                att.playerId
            );
            const meta = this.getMeta();
            if (meta && meta.phase !== "ended") {
                const players = this.getPublicPlayers();
                this.broadcastHost({
                    type: "players_updated",
                    players,
                    playerCount: players.length,
                    activeCount: players.filter(p => p.connected).length
                });
            }
        }
        try { ws.close(code, "Closed"); } catch {}
    }

    async webSocketError(ws) {
        await this.webSocketClose(ws, 1011);
    }

    async alarm() {
        const meta = this.getMeta();
        if (!meta || meta.phase === "ended") return;
        const questions = this.getQuestions();

        if (meta.alarmAction === "start_question" && meta.phase === "intro") {
            await this.transitionToQuestion(meta, questions);
            return;
        }
        if (meta.alarmAction === "reveal" && meta.phase === "question") {
            await this.transitionToReveal(meta, questions);
            return;
        }
        // Cleanup expired room
        if (Date.now() - (meta.createdAt || 0) >= ROOM_TTL_MS - 1000) {
            for (const ws of this.ctx.getWebSockets()) {
                this.sendToSocket(ws, { type: "session_ended" });
                try { ws.close(4002, "Session expired"); } catch {}
            }
            this.ctx.storage.sql.exec("DELETE FROM answers; DELETE FROM players; DELETE FROM room_state;");
        }
    }
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (url.pathname === "/health") {
            return jsonResponse({ ok: true, service: "lerntoolbox-fastbuzz-realtime" });
        }
        if (url.pathname === "/ws") {
            const pin = url.searchParams.get("pin") || "";
            if (!/^\d{6}$/.test(pin)) {
                return jsonResponse({ error: "Ungültiger PIN" }, 400);
            }
            const id = env.FASTBUZZ_ROOMS.idFromName(pin);
            return env.FASTBUZZ_ROOMS.get(id).fetch(request);
        }
        return jsonResponse({ error: "Not found" }, 404);
    }
};

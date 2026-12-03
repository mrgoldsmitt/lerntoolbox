// js/fastbuzz/FastbuzzHost.js
(function () {
    const SESSION_KEY = "lerntoolbox_fastbuzz_host_session";

    class FastbuzzHostController {
        constructor({ mountEl, onExit }) {
            this.mountEl = mountEl;
            this.onExit = onExit;
            this.client = null;
            this.state = null;
            this.status = "closed";
            this.timerInterval = null;
            this.lastTickSec = null;
            this.qrModalOpen = false;
            this.pendingQuiz = null;
        }

        getSavedSession() {
            try {
                const raw = sessionStorage.getItem(SESSION_KEY);
                return raw ? JSON.parse(raw) : null;
            } catch {
                return null;
            }
        }

        saveSession(pin, hostToken, title) {
            try {
                sessionStorage.setItem(SESSION_KEY, JSON.stringify({ pin, hostToken, title, savedAt: Date.now() }));
            } catch {}
        }

        clearSavedSession() {
            try {
                sessionStorage.removeItem(SESSION_KEY);
            } catch {}
        }

        async createAndStart(quiz, settings) {
            const err = window.FastbuzzStore.validateQuizForSaveOrPlay(quiz);
            if (err) {
                alert(err);
                return false;
            }

            this.mountEl.innerHTML = `
                <div class="fb-stage-loading">
                    <div class="fb-spinner"></div>
                    <p>Starte Echtzeit-Raum für <strong>${window.FastbuzzStore.escapeHtml(quiz.title)}</strong>…</p>
                </div>
            `;

            try {
                const res = await fetch("/api/fastbuzz/session/create", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ quiz, settings })
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) {
                    throw new Error(data.error || "Session konnte nicht erstellt werden.");
                }

                this.saveSession(data.pin, data.hostToken, quiz.title);
                this.connect(data.pin, data.hostToken);
                return true;
            } catch (e) {
                this.mountEl.innerHTML = `
                    <div class="fb-empty-card">
                        <h3>Fehler beim Starten</h3>
                        <p>${window.FastbuzzStore.escapeHtml(e.message)}</p>
                        <button type="button" class="btn-primary" id="fb-host-error-back">Zurück</button>
                    </div>
                `;
                document.getElementById("fb-host-error-back")?.addEventListener("click", () => this.exit());
                return false;
            }
        }

        connect(pin, hostToken) {
            this.disconnectClientOnly();
            this.client = new window.FastbuzzRealtimeClient({
                onStatus: (status, info) => {
                    this.status = status;
                    this.updateConnectionBadge();
                    if (status === "closed" && info && info.code === 4002) {
                        this.clearSavedSession();
                    }
                },
                onMessage: (msg) => this.handleServerMessage(msg)
            });
            this.client.connect({ role: "host", pin, token: hostToken });
        }

        disconnectClientOnly() {
            this.stopTimerLoop();
            if (this.client) {
                this.client.disconnect();
                this.client = null;
            }
        }

        handleServerMessage(msg) {
            const audio = window.FastbuzzAudio;
            switch (msg.type) {
                case "state_sync":
                    this.state = msg.state;
                    this.render();
                    break;
                case "player_joined":
                    if (this.state) {
                        this.state.players = msg.players;
                        this.state.playerCount = msg.playerCount;
                        this.state.activeCount = msg.activeCount;
                        if (this.state.phase === "lobby") {
                            audio.playJoin();
                            this.updateLobbyPlayers();
                        } else {
                            this.updateLiveCounters();
                        }
                    }
                    break;
                case "players_updated":
                    if (this.state) {
                        this.state.players = msg.players;
                        this.state.playerCount = msg.playerCount;
                        this.state.activeCount = msg.activeCount;
                        if (this.state.phase === "lobby") {
                            this.updateLobbyPlayers();
                        } else {
                            this.updateLiveCounters();
                        }
                    }
                    break;
                case "room_lock_changed":
                    if (this.state) {
                        this.state.locked = msg.locked;
                        this.renderLobbyLockButton();
                    }
                    break;
                case "answer_count":
                    if (this.state) {
                        this.state.answeredCount = msg.answeredCount;
                        this.state.activeCount = msg.totalActive;
                        this.updateLiveCounters();
                    }
                    break;
                case "phase_change":
                    if (!this.state) this.state = {};
                    this.state.phase = msg.phase;
                    if (typeof msg.questionIndex === "number") this.state.questionIndex = msg.questionIndex;
                    if (typeof msg.totalQuestions === "number") this.state.totalQuestions = msg.totalQuestions;
                    if (msg.question) this.state.question = msg.question;
                    if (msg.introEndsAt !== undefined) this.state.introEndsAt = msg.introEndsAt;
                    if (msg.questionStartedAt !== undefined) this.state.questionStartedAt = msg.questionStartedAt;
                    if (msg.questionEndsAt !== undefined) this.state.questionEndsAt = msg.questionEndsAt;
                    if (typeof msg.activeCount === "number") this.state.activeCount = msg.activeCount;
                    if (typeof msg.answeredCount === "number") this.state.answeredCount = msg.answeredCount;
                    if (msg.reveal) this.state.reveal = msg.reveal;
                    if (msg.players) this.state.players = msg.players;
                    if (msg.leaderboard) this.state.leaderboard = msg.leaderboard;
                    if (msg.questionStats) this.state.questionStats = msg.questionStats;

                    if (msg.phase === "reveal") audio.playReveal(true);
                    if (msg.phase === "leaderboard") audio.playLeaderboard();
                    if (msg.phase === "podium") audio.playPodium();

                    this.render();
                    break;
                case "session_ended":
                    this.clearSavedSession();
                    this.disconnectClientOnly();
                    this.exit();
                    break;
            }
        }

        stopTimerLoop() {
            if (this.timerInterval) {
                clearInterval(this.timerInterval);
                this.timerInterval = null;
            }
            this.lastTickSec = null;
        }

        updateConnectionBadge() {
            const badge = this.mountEl.querySelector("#fb-host-conn-badge");
            if (!badge) return;
            badge.className = `fb-conn-pill fb-conn-${this.status}`;
            const labels = {
                connected: "Live verbunden",
                connecting: "Verbinde…",
                reconnecting: "Verbindung wird wiederhergestellt…",
                offline: "Offline",
                closed: "Getrennt"
            };
            badge.textContent = labels[this.status] || this.status;
        }

        getJoinUrl() {
            const pin = this.state?.pin || "";
            return `${window.location.origin}/?fastbuzz=${pin}`;
        }

        formatPin(pin) {
            const s = String(pin || "");
            return s.length === 6 ? `${s.slice(0, 3)} ${s.slice(3)}` : s;
        }

        renderHeaderBar() {
            const st = this.state;
            const muted = window.FastbuzzAudio.isMuted();
            const isFs = document.body.classList.contains("fastbuzz-fullscreen");
            const I = window.FastbuzzIcons;
            return `
                <div class="fb-live-topbar">
                    <div class="fb-live-topbar-left">
                        <span class="fb-pin-chip">PIN <strong>${this.formatPin(st.pin)}</strong></span>
                        <span class="fb-quiz-title-chip">${window.FastbuzzStore.escapeHtml(st.title)}</span>
                        <span id="fb-host-conn-badge" class="fb-conn-pill fb-conn-${this.status}">${I.svg("wifi", 14)} Live</span>
                    </div>
                    <div class="fb-live-topbar-actions">
                        <button type="button" class="btn-secondary fb-btn-ic" id="fb-host-mute-btn" title="${muted ? "Ton einschalten" : "Stummschalten"}" aria-label="${muted ? "Ton einschalten" : "Stummschalten"}">
                            ${muted ? I.svg("volume-off", 16) : I.svg("volume-on", 16)}
                            <span class="fb-hide-xs">${muted ? "Ton aus" : "Ton an"}</span>
                        </button>
                        <button type="button" class="btn-secondary fb-btn-ic" id="fb-host-fs-btn" title="Präsentationsmodus umschalten" aria-label="Präsentationsmodus umschalten">
                            ${isFs ? I.svg("minimize", 16) : I.svg("maximize", 16)}
                            <span class="fb-hide-xs">${isFs ? "Beenden" : "Vollbild"}</span>
                        </button>
                        <button type="button" class="btn-secondary fb-btn-ic fb-danger-btn" id="fb-host-end-btn" aria-label="Session beenden">
                            ${I.svg("x", 16)}
                            <span class="fb-hide-xs">Beenden</span>
                        </button>
                    </div>
                </div>
            `;
        }

        bindTopbarEvents() {
            this.updateConnectionBadge();
            const I = window.FastbuzzIcons;
            document.getElementById("fb-host-mute-btn")?.addEventListener("click", () => {
                const muted = window.FastbuzzAudio.toggleMute();
                const btn = document.getElementById("fb-host-mute-btn");
                if (btn) {
                    btn.innerHTML = `${muted ? I.svg("volume-off", 16) : I.svg("volume-on", 16)}<span class="fb-hide-xs">${muted ? "Ton aus" : "Ton an"}</span>`;
                }
            });
            document.getElementById("fb-host-fs-btn")?.addEventListener("click", () => {
                window.fastbuzzApp?.toggleFullscreen();
                const btn = document.getElementById("fb-host-fs-btn");
                const isFs = document.body.classList.contains("fastbuzz-fullscreen");
                if (btn) {
                    btn.innerHTML = `${isFs ? I.svg("minimize", 16) : I.svg("maximize", 16)}<span class="fb-hide-xs">${isFs ? "Beenden" : "Vollbild"}</span>`;
                }
            });
            document.getElementById("fb-host-end-btn")?.addEventListener("click", async () => {
                const ok = await window.fastbuzzApp?.confirmAction(
                    "Live-Session beenden?",
                    "Alle verbundenen Mitspieler werden getrennt."
                );
                if (ok) {
                    this.client?.send({ type: "end_game" });
                    this.clearSavedSession();
                    this.disconnectClientOnly();
                    this.exit();
                }
            });
        }

        render() {
            this.stopTimerLoop();
            if (!this.state) return;

            const phase = this.state.phase;
            if (phase === "lobby") {
                this.renderLobby();
            } else if (phase === "intro") {
                this.renderIntro();
            } else if (phase === "question") {
                this.renderQuestion();
            } else if (phase === "reveal") {
                this.renderReveal();
            } else if (phase === "leaderboard") {
                this.renderLeaderboard();
            } else if (phase === "podium") {
                this.renderPodium();
            }
        }

        renderLobby() {
            const st = this.state;
            const joinUrl = this.getJoinUrl();
            const esc = window.FastbuzzStore.escapeHtml;
            const I = window.FastbuzzIcons;

            this.mountEl.innerHTML = `
                <div class="fb-host-shell">
                    ${this.renderHeaderBar()}
                    <div class="fb-lobby-hero">
                        <div class="fb-lobby-join-card">
                            <div class="fb-lobby-join-info">
                                <div class="fb-lobby-label">Mitspielen unter</div>
                                <div class="fb-lobby-url-row">
                                    <code id="fb-lobby-url-val" class="fb-lobby-url">${esc(joinUrl)}</code>
                                    <span class="fb-copy">
                                        <button type="button" class="fb-copy-button" command="--copy" commandfor="fb-lobby-url-val" aria-label="Beitritts-Link kopieren">
                                            <span class="fb-copy-icon-default" aria-hidden="true">${I.svg("copy", 16)}</span>
                                            <span class="fb-copy-icon-done" aria-hidden="true">${I.svg("check", 16)}</span>
                                        </button>
                                        <span class="fb-copy-tip" role="status"></span>
                                    </span>
                                </div>
                                <div class="fb-lobby-label" style="margin-block-start: 1rem;">Spiel-PIN</div>
                                <div class="fb-lobby-pin-row">
                                    <span id="fb-lobby-pin-val" class="fb-lobby-pin" data-raw="${esc(st.pin)}">${this.formatPin(st.pin)}</span>
                                    <span class="fb-copy">
                                        <button type="button" class="fb-copy-button" command="--copy" commandfor="fb-lobby-pin-val" aria-label="Spiel-PIN kopieren">
                                            <span class="fb-copy-icon-default" aria-hidden="true">${I.svg("copy", 16)}</span>
                                            <span class="fb-copy-icon-done" aria-hidden="true">${I.svg("check", 16)}</span>
                                        </button>
                                        <span class="fb-copy-tip" role="status"></span>
                                    </span>
                                </div>
                                <div class="fb-lobby-meta-badges">
                                    <span class="fb-inline-ic">${I.svg("layers", 14)} ${st.totalQuestions} Fragen</span>
                                    ${st.settings?.shuffleQuestions ? `<span class="fb-inline-ic">${I.svg("shuffle", 14)} Gemischt</span>` : ""}
                                    ${st.settings?.nicknameGenerator ? `<span class="fb-inline-ic">${I.svg("dice", 14)} Zufallsnamen</span>` : ""}
                                </div>
                            </div>
                            <div class="fb-lobby-qr-box" id="fb-lobby-qr-box" title="Klicken zum Vergrößern" tabindex="0" role="button" aria-label="QR-Code vergrößern">
                                <div id="fb-lobby-qr"></div>
                                <span class="fb-qr-caption fb-inline-ic">${I.svg("qr", 14)} Vergrößern</span>
                            </div>
                        </div>

                        <div class="fb-lobby-controls">
                            <div class="fb-player-counter fb-inline-ic">
                                ${I.svg("users", 20)}
                                <span id="fb-lobby-player-count">${st.playerCount || 0}</span> Mitspieler im Raum
                            </div>
                            <div class="fb-lobby-buttons">
                                <button type="button" class="btn-secondary fb-btn-ic" id="fb-lobby-lock-btn"></button>
                                <button type="button" class="btn-primary fb-btn-ic fb-start-btn" id="fb-lobby-start-btn" ${(st.playerCount || 0) === 0 ? "data-empty=\"1\"" : ""}>
                                    ${I.svg("play", 18)}
                                    <span>Quiz starten</span>
                                </button>
                            </div>
                        </div>
                    </div>

                    <div id="fb-lobby-players-grid" class="fb-lobby-players-grid"></div>
                </div>
            `;

            this.bindTopbarEvents();
            this.renderLobbyLockButton();
            this.updateLobbyPlayers();

            // Render QR Code
            const qrMount = document.getElementById("fb-lobby-qr");
            if (qrMount && typeof window.QRCode === "function") {
                qrMount.innerHTML = "";
                new window.QRCode(qrMount, {
                    text: joinUrl,
                    width: 164,
                    height: 164,
                    colorDark: "#00255e",
                    colorLight: "#ffffff",
                    correctLevel: window.QRCode.CorrectLevel.M
                });
            }

            document.getElementById("fb-lobby-qr-box")?.addEventListener("click", () => this.openLargeQr(joinUrl));
            document.getElementById("fb-lobby-lock-btn")?.addEventListener("click", () => {
                this.client?.send({ type: "toggle_lock" });
            });
            document.getElementById("fb-lobby-start-btn")?.addEventListener("click", () => {
                if ((this.state?.playerCount || 0) === 0) {
                    if (!confirm("Es ist noch kein Mitspieler beigetreten. Trotzdem starten?")) return;
                }
                this.client?.send({ type: "start_game" });
            });
        }

        openLargeQr(joinUrl) {
            const dlg = document.getElementById("fastbuzz-qr-dialog");
            const mount = document.getElementById("fb-qr-dialog-mount");
            const pinEl = document.getElementById("fb-qr-dialog-pin");
            if (!dlg || !mount) return;
            mount.innerHTML = "";
            if (typeof window.QRCode === "function") {
                new window.QRCode(mount, {
                    text: joinUrl,
                    width: 300,
                    height: 300,
                    colorDark: "#00255e",
                    colorLight: "#ffffff",
                    correctLevel: window.QRCode.CorrectLevel.M
                });
            }
            if (pinEl) pinEl.textContent = this.formatPin(this.state?.pin);
            dlg.showModal();
        }

        renderLobbyLockButton() {
            const btn = document.getElementById("fb-lobby-lock-btn");
            if (!btn || !this.state) return;
            const I = window.FastbuzzIcons;
            btn.innerHTML = this.state.locked
                ? `${I.svg("lock", 16)}<span>Entsperren</span>`
                : `${I.svg("unlock", 16)}<span>Raum sperren</span>`;
        }

        updateLobbyPlayers() {
            const countEl = document.getElementById("fb-lobby-player-count");
            const gridEl = document.getElementById("fb-lobby-players-grid");
            const startBtn = document.getElementById("fb-lobby-start-btn");
            if (!gridEl || !this.state) return;
            const players = this.state.players || [];
            if (countEl) countEl.textContent = String(players.length);
            if (startBtn) startBtn.dataset.empty = players.length === 0 ? "1" : "0";

            if (players.length === 0) {
                gridEl.innerHTML = `
                    <div class="fb-lobby-waiting-hint">
                        Warte auf Mitspieler… Teile den <strong>PIN</strong> oder zeige den <strong>QR-Code</strong> am Beamer.
                    </div>
                `;
                return;
            }

            const esc = window.FastbuzzStore.escapeHtml;
            const I = window.FastbuzzIcons;
            gridEl.innerHTML = players.map(p => `
                <button type="button" class="fb-player-chip ${p.connected ? "" : "fb-player-offline"}" data-kick-id="${esc(p.id)}" title="Klicken, um ${esc(p.name)} zu entfernen">
                    ${I.renderAvatar(p.avatar, 26)}
                    <span class="fb-player-name">${esc(p.name)}</span>
                    <span class="fb-player-kick-x" aria-hidden="true">${I.svg("x", 14)}</span>
                </button>
            `).join("");

            gridEl.querySelectorAll("[data-kick-id]").forEach(el => {
                el.addEventListener("click", () => {
                    const pid = el.getAttribute("data-kick-id");
                    const p = players.find(x => x.id === pid);
                    if (p && confirm(`"${p.name}" aus dem Spiel entfernen?`)) {
                        this.client?.send({ type: "kick_player", playerId: pid });
                    }
                });
            });
        }

        renderIntro() {
            const st = this.state;
            const q = st.question;
            const esc = window.FastbuzzStore.escapeHtml;
            const I = window.FastbuzzIcons;
            const typeMap = {
                single: "Einzelwahl",
                multi: "Mehrfachauswahl",
                truefalse: "Wahr oder Falsch",
                poll: "Umfrage (keine Punkte)"
            };
            const ptsBadge = q?.points === "double" ? "2× Doppelte Punkte" : (q?.points === "none" ? "Ohne Punkte" : "1.000 Max. Punkte");

            this.mountEl.innerHTML = `
                <div class="fb-host-shell">
                    ${this.renderHeaderBar()}
                    <div class="fb-intro-stage">
                        <div class="fb-intro-badge">Frage ${st.questionIndex + 1} von ${st.totalQuestions}</div>
                        <div class="fb-intro-meta">
                            <span>${typeMap[q?.type] || "Quiz"}</span>
                            <span>•</span>
                            <span>${ptsBadge}</span>
                            <span>•</span>
                            <span class="fb-inline-ic">${I.svg("clock", 15)} ${q?.timeLimit || 20} Sek.</span>
                        </div>
                        <h2 class="fb-intro-question">${esc(q?.text || "")}</h2>
                        <div class="fb-intro-countdown" id="fb-intro-countdown">3</div>
                        <button type="button" class="btn-secondary fb-btn-ic" id="fb-skip-intro-btn">
                            <span>Sofort starten</span>
                            ${I.svg("arrow-right", 16)}
                        </button>
                    </div>
                </div>
            `;
            this.bindTopbarEvents();
            document.getElementById("fb-skip-intro-btn")?.addEventListener("click", () => {
                this.client?.send({ type: "skip_intro" });
            });

            this.timerInterval = setInterval(() => {
                const now = this.client ? this.client.getEstimatedServerNow() : Date.now();
                const rem = Math.max(0, Math.ceil(((st.introEndsAt || now) - now) / 1000));
                const el = document.getElementById("fb-intro-countdown");
                if (el) el.textContent = String(rem);
            }, 150);
        }

        renderQuestion() {
            const st = this.state;
            const q = st.question;
            const esc = window.FastbuzzStore.escapeHtml;
            const safeImg = window.FastbuzzStore.sanitizeImageUrl(q?.image || "");
            const I = window.FastbuzzIcons;

            this.mountEl.innerHTML = `
                <div class="fb-host-shell">
                    ${this.renderHeaderBar()}
                    <div class="fb-question-stage">
                        <div class="fb-question-header">
                            <div class="fb-question-step">
                                Frage <strong>${st.questionIndex + 1}</strong> / ${st.totalQuestions}
                                ${q.type === "multi" ? '<span class="fb-type-pill">Mehrfachauswahl</span>' : ""}
                                ${q.type === "poll" ? '<span class="fb-type-pill">Umfrage</span>' : ""}
                                ${q.points === "double" ? '<span class="fb-type-pill fb-pill-gold">2× Punkte</span>' : ""}
                            </div>
                            <button type="button" class="btn-secondary fb-btn-ic" id="fb-end-question-btn">
                                <span>Antworten schließen</span>
                                ${I.svg("arrow-right", 16)}
                            </button>
                        </div>

                        <div class="fb-question-banner">
                            <div class="fb-progress-ring-wrapper">
                                <progress id="fb-host-progress-ring" value="100" max="100" aria-label="Verbleibende Zeit" aria-valuetext="${q.timeLimit} Sekunden" class="fb-progress-ring"></progress>
                                <div id="fb-host-timer-text" class="fb-progress-ring-content" aria-hidden="true">${q.timeLimit}</div>
                            </div>

                            <div class="fb-question-main">
                                <h2 class="fb-question-text">${esc(q.text)}</h2>
                                ${safeImg ? `<div class="fb-question-image-wrap"><img src="${esc(safeImg)}" alt="Frage-Illustration" class="fb-question-image"></div>` : ""}
                            </div>

                            <div class="fb-answer-counter-box">
                                <div class="fb-answer-counter-num" id="fb-host-answered-count">${st.answeredCount || 0}</div>
                                <div class="fb-answer-counter-label">von <span id="fb-host-active-count">${st.activeCount || st.playerCount || 0}</span> Antworten</div>
                            </div>
                        </div>

                        <div class="fb-options-grid ${q.options.length <= 2 ? "fb-options-two" : ""}">
                            ${q.options.map((opt, idx) => {
                                const meta = window.FastbuzzStore.getOptionMeta(idx, q.type);
                                return `
                                    <div class="fb-host-option ${meta.colorClass}">
                                        ${I.renderOptionBadge(idx, q.type, 20)}
                                        <span class="fb-opt-text">${esc(opt.text)}</span>
                                    </div>
                                `;
                            }).join("")}
                        </div>
                    </div>
                </div>
            `;

            this.bindTopbarEvents();
            document.getElementById("fb-end-question-btn")?.addEventListener("click", () => {
                this.client?.send({ type: "end_question" });
            });

            const ringEl = document.getElementById("fb-host-progress-ring");
            window.fastbuzzApp?.attachProgressRingObserver(ringEl);

            const totalMs = Math.max(1000, q.timeLimit * 1000);
            const updateTimer = () => {
                const now = this.client ? this.client.getEstimatedServerNow() : Date.now();
                const remMs = Math.max(0, (st.questionEndsAt || now) - now);
                const remSec = Math.ceil(remMs / 1000);
                const pct = Math.max(0, Math.min(100, Math.round((remMs / totalMs) * 100)));

                const textEl = document.getElementById("fb-host-timer-text");
                if (textEl) textEl.textContent = String(remSec);
                if (ringEl) {
                    ringEl.setAttribute("value", String(pct));
                    ringEl.setAttribute("aria-valuetext", `${remSec} Sekunden`);
                    if (remSec <= 5) {
                        ringEl.setAttribute("data-urgent", "1");
                    }
                }
                if (remSec <= 5 && remSec > 0 && this.lastTickSec !== remSec) {
                    this.lastTickSec = remSec;
                    window.FastbuzzAudio.playTick(remSec <= 3);
                }
            };
            updateTimer();
            this.timerInterval = setInterval(updateTimer, 150);
        }

        updateLiveCounters() {
            const ansEl = document.getElementById("fb-host-answered-count");
            const actEl = document.getElementById("fb-host-active-count");
            if (ansEl && this.state) ansEl.textContent = String(this.state.answeredCount || 0);
            if (actEl && this.state) actEl.textContent = String(this.state.activeCount || this.state.playerCount || 0);
        }

        renderReveal() {
            const st = this.state;
            const q = st.question || { options: [] };
            const rev = st.reveal || { counts: [], correctIndices: [], totalAnswers: 0, explanation: "" };
            const esc = window.FastbuzzStore.escapeHtml;
            const totalVotes = Math.max(0, rev.totalAnswers || (rev.counts || []).reduce((a, b) => a + b, 0));
            const correctSet = new Set(rev.correctIndices || []);
            const I = window.FastbuzzIcons;

            this.mountEl.innerHTML = `
                <div class="fb-host-shell">
                    ${this.renderHeaderBar()}
                    <div class="fb-reveal-stage">
                        <div class="fb-question-header">
                            <div class="fb-question-step">Auswertung — Frage ${st.questionIndex + 1} / ${st.totalQuestions}</div>
                            <button type="button" class="btn-primary fb-btn-ic" id="fb-reveal-next-btn">
                                ${rev.hasMoreQuestions
                                    ? `<span>Rangliste anzeigen</span>${I.svg("arrow-right", 16)}`
                                    : `${I.svg("trophy", 16)}<span>Siegerehrung</span>${I.svg("arrow-right", 16)}`
                                }
                            </button>
                        </div>

                        <h2 class="fb-reveal-question">${esc(q.text || "")}</h2>

                        <div class="fb-reveal-list">
                            ${(q.options || []).map((opt, idx) => {
                                const count = rev.counts?.[idx] || 0;
                                const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                                const isPoll = rev.type === "poll";
                                const isCorrect = isPoll || correctSet.has(idx);
                                const meta = window.FastbuzzStore.getOptionMeta(idx, q.type);
                                return `
                                    <div class="fb-reveal-row ${meta.colorClass} ${isPoll ? "fb-reveal-poll" : (isCorrect ? "fb-reveal-correct" : "fb-reveal-wrong")}" style="--vote-pct: ${pct}%;">
                                        <div class="fb-reveal-bar-bg" aria-hidden="true"></div>
                                        <div class="fb-reveal-row-inner">
                                            ${I.renderOptionBadge(idx, q.type, 18)}
                                            <span class="fb-reveal-opt-text">${esc(opt.text)}</span>
                                            <div class="fb-reveal-row-stats">
                                                ${!isPoll && isCorrect ? `<span class="fb-reveal-correct-tag fb-inline-ic">${I.svg("check-circle", 15)}<span>Richtig</span></span>` : ""}
                                                <span class="fb-reveal-votes">${count}</span>
                                                <span class="fb-reveal-pct">${pct}%</span>
                                            </div>
                                        </div>
                                    </div>
                                `;
                            }).join("")}
                        </div>

                        ${rev.explanation ? `
                            <div class="fb-explanation-box">
                                ${I.svg("bulb", 18, "fb-callout-icon")}
                                <span><strong>Erklärung:</strong> ${esc(rev.explanation)}</span>
                            </div>
                        ` : ""}
                    </div>
                </div>
            `;

            this.bindTopbarEvents();
            document.getElementById("fb-reveal-next-btn")?.addEventListener("click", () => {
                this.client?.send({ type: "next_phase" });
            });
        }

        renderLeaderboard() {
            const st = this.state;
            const list = (st.leaderboard || st.players || []).slice(0, 8);
            const maxScore = Math.max(1, list[0]?.score || 1);
            const esc = window.FastbuzzStore.escapeHtml;
            const I = window.FastbuzzIcons;

            this.mountEl.innerHTML = `
                <div class="fb-host-shell">
                    ${this.renderHeaderBar()}
                    <div class="fb-leaderboard-stage">
                        <div class="fb-question-header">
                            <div class="fb-question-step">Zwischenstand nach Frage ${st.questionIndex + 1} / ${st.totalQuestions}</div>
                            <button type="button" class="btn-primary fb-btn-ic" id="fb-lb-next-btn">
                                ${st.questionIndex + 1 < st.totalQuestions
                                    ? `<span>Nächste Frage</span>${I.svg("arrow-right", 16)}`
                                    : `${I.svg("trophy", 16)}<span>Siegerehrung</span>${I.svg("arrow-right", 16)}`
                                }
                            </button>
                        </div>

                        <div class="fb-lb-list">
                            ${list.length === 0 ? `<p class="fb-muted">Keine Mitspieler.</p>` : list.map((p, idx) => {
                                const delta = (p.previousRank || (idx + 1)) - (idx + 1);
                                const deltaBadge = delta > 0
                                    ? `<span class="fb-rank-up fb-inline-ic">${I.svg("arrow-up", 13)} ${delta}</span>`
                                    : (delta < 0 ? `<span class="fb-rank-down fb-inline-ic">${I.svg("arrow-down", 13)} ${Math.abs(delta)}</span>` : "");
                                const barWidth = Math.max(12, Math.round((p.score / maxScore) * 100));
                                return `
                                    <div class="fb-lb-row" style="--bar-w: ${barWidth}%;">
                                        <div class="fb-lb-rank">${idx + 1}</div>
                                        <div class="fb-lb-avatar">${I.renderAvatar(p.avatar, 32)}</div>
                                        <div class="fb-lb-name">
                                            <span>${esc(p.name)}</span>
                                            ${p.streak >= 2 ? `<span class="fb-streak-badge fb-inline-ic">${I.svg("flame", 14)} ${p.streak}</span>` : ""}
                                            ${deltaBadge}
                                        </div>
                                        <div class="fb-lb-score">${p.score.toLocaleString("de-DE")} Pkt</div>
                                    </div>
                                `;
                            }).join("")}
                        </div>
                    </div>
                </div>
            `;

            this.bindTopbarEvents();
            document.getElementById("fb-lb-next-btn")?.addEventListener("click", () => {
                this.client?.send({ type: "next_phase" });
            });
        }

        renderPodium() {
            const st = this.state;
            const list = st.leaderboard || st.players || [];
            const stats = st.questionStats || [];
            const esc = window.FastbuzzStore.escapeHtml;
            const I = window.FastbuzzIcons;

            const first = list[0];
            const second = list[1];
            const third = list[2];

            const gradableStats = stats.filter(s => s.type !== "poll" && s.totalAnswers > 0);
            const hardest = gradableStats.slice().sort((a, b) => a.accuracy - b.accuracy)[0] || null;

            this.mountEl.innerHTML = `
                <div class="fb-host-shell">
                    ${this.renderHeaderBar()}
                    <div class="fb-podium-stage">
                        <div class="fb-confetti" aria-hidden="true"></div>
                        <h2 class="fb-podium-title fb-inline-ic">${I.svg("trophy", 26)} <span>Siegerehrung: ${esc(st.title)}</span></h2>

                        <div class="fb-podium-grid">
                            ${second ? `
                                <div class="fb-podium-slot fb-podium-2">
                                    <div class="fb-podium-avatar">${I.renderAvatar(second.avatar, 44)}</div>
                                    <div class="fb-podium-name">${esc(second.name)}</div>
                                    <div class="fb-podium-pts">${second.score.toLocaleString("de-DE")} Pkt</div>
                                    <div class="fb-podium-step">${I.svg("medal", 20)} 2</div>
                                </div>
                            ` : ""}
                            ${first ? `
                                <div class="fb-podium-slot fb-podium-1">
                                    <div class="fb-podium-crown" aria-hidden="true">${I.svg("crown", 28)}</div>
                                    <div class="fb-podium-avatar">${I.renderAvatar(first.avatar, 52)}</div>
                                    <div class="fb-podium-name">${esc(first.name)}</div>
                                    <div class="fb-podium-pts">${first.score.toLocaleString("de-DE")} Pkt</div>
                                    <div class="fb-podium-step">${I.svg("trophy", 22)} 1</div>
                                </div>
                            ` : ""}
                            ${third ? `
                                <div class="fb-podium-slot fb-podium-3">
                                    <div class="fb-podium-avatar">${I.renderAvatar(third.avatar, 44)}</div>
                                    <div class="fb-podium-name">${esc(third.name)}</div>
                                    <div class="fb-podium-pts">${third.score.toLocaleString("de-DE")} Pkt</div>
                                    <div class="fb-podium-step">${I.svg("medal", 20)} 3</div>
                                </div>
                            ` : ""}
                        </div>

                        <div class="fb-podium-actions">
                            <button type="button" class="btn-secondary fb-btn-ic" id="fb-export-results-btn">${I.svg("bar-chart", 16)} <span>Ergebnisse als CSV</span></button>
                            <button type="button" class="btn-primary fb-btn-ic" id="fb-restart-session-btn">${I.svg("refresh", 16)} <span>Nochmal spielen</span></button>
                            <button type="button" class="btn-secondary fb-btn-ic" id="fb-finish-session-btn">${I.svg("x", 16)} <span>Beenden</span></button>
                        </div>

                        ${hardest ? `
                            <div class="fb-hardest-card">
                                ${I.svg("target", 18, "fb-callout-icon")}
                                <span><strong>Schwierigste Frage:</strong> „${esc(hardest.text)}“ — ${hardest.accuracy}% richtig (${hardest.correctAnswers} von ${hardest.totalAnswers})</span>
                            </div>
                        ` : ""}

                        ${list.length > 0 ? `
                            <div class="fb-results-table-wrap">
                                <table class="fb-results-table">
                                    <thead>
                                        <tr>
                                            <th>Platz</th>
                                            <th>Spieler</th>
                                            <th>Richtig</th>
                                            <th>Max. Serie</th>
                                            <th>Punkte</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        ${list.map((p, idx) => `
                                            <tr>
                                                <td>#${idx + 1}</td>
                                                <td><span class="fb-inline-ic">${I.renderAvatar(p.avatar, 24)} ${esc(p.name)}</span></td>
                                                <td>${p.correctCount}</td>
                                                <td>${p.maxStreak || p.streak || 0}</td>
                                                <td><strong>${p.score.toLocaleString("de-DE")}</strong></td>
                                            </tr>
                                        `).join("")}
                                    </tbody>
                                </table>
                            </div>
                        ` : ""}
                    </div>
                </div>
            `;

            this.bindTopbarEvents();
            document.getElementById("fb-export-results-btn")?.addEventListener("click", () => {
                window.FastbuzzStore.exportSessionResultsAsCSV(list, stats, st.title);
            });
            document.getElementById("fb-restart-session-btn")?.addEventListener("click", () => {
                this.client?.send({ type: "restart_game" });
            });
            document.getElementById("fb-finish-session-btn")?.addEventListener("click", () => {
                this.client?.send({ type: "end_game" });
                this.clearSavedSession();
                this.disconnectClientOnly();
                this.exit();
            });
        }

        exit() {
            this.disconnectClientOnly();
            this.state = null;
            if (typeof this.onExit === "function") this.onExit();
        }
    }

    window.FastbuzzHostController = FastbuzzHostController;
})();

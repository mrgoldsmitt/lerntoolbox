// js/fastbuzz/FastbuzzPlayer.js
(function () {
    const PLAYER_SESSION_KEY = "lerntoolbox_fastbuzz_player_session";

    class FastbuzzPlayerController {
        constructor({ mountEl, onExit }) {
            this.mountEl = mountEl;
            this.onExit = onExit;
            this.client = null;
            this.status = "closed";
            this.pin = "";
            this.roomInfo = null;
            this.playerId = null;
            this.reconnectToken = null;
            this.state = null;
            this.selectedMulti = new Set();
            this.selectedAvatar = window.FastbuzzStore.AVATARS[0];
            this.timerInterval = null;
            this.keydownHandler = null;
        }

        getSavedSession() {
            try {
                const raw = sessionStorage.getItem(PLAYER_SESSION_KEY);
                return raw ? JSON.parse(raw) : null;
            } catch {
                return null;
            }
        }

        saveSession(data) {
            try {
                sessionStorage.setItem(PLAYER_SESSION_KEY, JSON.stringify({ ...data, savedAt: Date.now() }));
            } catch {}
        }

        clearSavedSession() {
            try {
                sessionStorage.removeItem(PLAYER_SESSION_KEY);
            } catch {}
        }

        openJoinScreen(prefillPin = "") {
            this.disconnectClientOnly();
            this.state = null;
            this.roomInfo = null;
            this.pin = /^\d{6}$/.test(String(prefillPin)) ? String(prefillPin) : "";
            this.renderJoinPinStep();

            if (this.pin) {
                const saved = this.getSavedSession();
                if (saved && saved.pin === this.pin && saved.playerId && saved.reconnectToken) {
                    this.reconnect(saved);
                    return;
                }
                this.lookupPin(this.pin);
            }
        }

        reconnect(saved) {
            this.pin = saved.pin;
            this.playerId = saved.playerId;
            this.reconnectToken = saved.reconnectToken;
            this.mountEl.innerHTML = `
                <div class="fb-stage-loading">
                    <div class="fb-spinner"></div>
                    <p>Verbinde wieder mit Spiel <strong>${this.pin}</strong>…</p>
                </div>
            `;
            this._startSocket({
                role: "player",
                pin: this.pin,
                playerId: this.playerId,
                playerToken: this.reconnectToken
            });
        }

        async lookupPin(pin) {
            const clean = String(pin || "").replace(/\s+/g, "").trim();
            const errEl = document.getElementById("fb-join-pin-error");
            if (!/^\d{6}$/.test(clean)) {
                if (errEl) {
                    errEl.textContent = "Bitte gib einen gültigen 6-stelligen Spiel-PIN ein.";
                    errEl.style.display = "block";
                }
                return;
            }

            const btn = document.getElementById("fb-join-check-btn");
            if (btn) {
                btn.disabled = true;
                btn.textContent = "Prüfe…";
            }

            try {
                const res = await fetch(`/api/fastbuzz/session/${clean}`);
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data.exists) {
                    throw new Error(data.error || "Kein aktives Spiel mit diesem PIN gefunden.");
                }
                if (data.locked) {
                    throw new Error("Dieser Raum ist vom Host gesperrt.");
                }
                if (data.phase !== "lobby" && !data.allowLateJoin) {
                    throw new Error("Das Quiz läuft bereits und spätes Beitreten ist deaktiviert.");
                }

                this.pin = clean;
                this.roomInfo = data;
                this.renderJoinNameStep();
            } catch (e) {
                if (errEl) {
                    errEl.textContent = e.message;
                    errEl.style.display = "block";
                }
                if (btn) {
                    btn.disabled = false;
                    btn.textContent = "Weiter →";
                }
            }
        }

        renderJoinPinStep() {
            const esc = window.FastbuzzStore.escapeHtml;
            const I = window.FastbuzzIcons;
            this.mountEl.innerHTML = `
                <div class="fb-player-join-wrap">
                    <div class="fb-player-card">
                        <div class="fb-player-logo fb-inline-ic" style="justify-content:center;">${I.svg("zap", 24)} <span>Fastbuzz</span></div>
                        <h2>Spiel beitreten</h2>
                        <p class="fb-muted">Gib den 6-stelligen Spiel-PIN vom Bildschirm ein.</p>
                        <div id="fb-join-pin-error" class="fb-alert-error" style="display: none;"></div>
                        <form id="fb-join-pin-form" class="fb-join-form">
                            <input type="text" inputmode="numeric" pattern="[0-9\\s]*" maxlength="7" id="fb-join-pin-input"
                                class="fb-pin-input" placeholder="000 000" value="${esc(this.pin)}" autocomplete="off" autofocus>
                            <button type="submit" class="btn-primary fb-btn-ic fb-join-submit" id="fb-join-check-btn">
                                <span>Weiter</span>${I.svg("arrow-right", 18)}
                            </button>
                        </form>
                        <button type="button" class="btn-secondary fb-btn-ic fb-join-back-btn" id="fb-join-cancel-btn">
                            ${I.svg("arrow-left", 16)}<span>Zurück zu Fastbuzz</span>
                        </button>
                    </div>
                </div>
            `;

            document.getElementById("fb-join-pin-form")?.addEventListener("submit", (e) => {
                e.preventDefault();
                const val = document.getElementById("fb-join-pin-input")?.value || "";
                this.lookupPin(val);
            });
            document.getElementById("fb-join-cancel-btn")?.addEventListener("click", () => this.exit());
        }

        renderJoinNameStep() {
            const info = this.roomInfo || {};
            const esc = window.FastbuzzStore.escapeHtml;
            const avatars = window.FastbuzzStore.AVATARS;
            const I = window.FastbuzzIcons;

            this.mountEl.innerHTML = `
                <div class="fb-player-join-wrap">
                    <div class="fb-player-card">
                        <div class="fb-pin-chip" style="margin: 0 auto 0.75rem;">PIN: ${this.pin}</div>
                        <h2>${esc(info.title || "Fastbuzz Live")}</h2>
                        <p class="fb-muted">${info.questionCount || 0} Fragen • ${info.playerCount || 0} Mitspieler</p>
                        <div id="fb-join-name-error" class="fb-alert-error" style="display: none;"></div>
                        <form id="fb-join-name-form" class="fb-join-form">
                            ${info.nicknameGenerator ? `
                                <div class="fb-info-pill fb-inline-ic" style="justify-content:center;">${I.svg("dice", 16)} <span>Der Host vergibt automatisch lustige Tiernamen!</span></div>
                            ` : `
                                <label for="fb-player-name-input" class="sr-only">Dein Spitzname</label>
                                <input type="text" maxlength="24" id="fb-player-name-input" class="fb-name-input"
                                    placeholder="Dein Spitzname" autocomplete="nickname" required autofocus>
                            `}

                            <div class="fb-avatar-picker-label">Wähle dein Icon:</div>
                            <div class="fb-avatar-grid" id="fb-avatar-grid">
                                ${avatars.map(av => `
                                    <button type="button" class="fb-avatar-btn ${av === this.selectedAvatar ? "active" : ""}" data-avatar="${av}" aria-label="${esc(I.formatAvatarLabel(av))}">${I.renderAvatar(av, 34)}</button>
                                `).join("")}
                            </div>

                            <button type="submit" class="btn-primary fb-btn-ic fb-join-submit" id="fb-join-enter-btn">
                                ${I.svg("play", 16)}<span>Beitreten!</span>
                            </button>
                        </form>
                        <button type="button" class="btn-secondary fb-join-back-btn" id="fb-join-change-pin-btn">Anderer PIN</button>
                    </div>
                </div>
            `;

            document.querySelectorAll("#fb-avatar-grid .fb-avatar-btn").forEach(btn => {
                btn.addEventListener("click", () => {
                    this.selectedAvatar = btn.getAttribute("data-avatar");
                    document.querySelectorAll("#fb-avatar-grid .fb-avatar-btn").forEach(b => b.classList.remove("active"));
                    btn.classList.add("active");
                });
            });

            document.getElementById("fb-join-change-pin-btn")?.addEventListener("click", () => {
                this.pin = "";
                this.renderJoinPinStep();
            });

            document.getElementById("fb-join-name-form")?.addEventListener("submit", (e) => {
                e.preventDefault();
                const nameInput = document.getElementById("fb-player-name-input");
                const name = nameInput ? nameInput.value.trim() : "Spieler";
                if (!info.nicknameGenerator && !name) return;

                const enterBtn = document.getElementById("fb-join-enter-btn");
                if (enterBtn) {
                    enterBtn.disabled = true;
                    enterBtn.textContent = "Verbinde…";
                }

                this._startSocket({ role: "player", pin: this.pin }, () => {
                    this.client?.send({
                        type: "join",
                        name,
                        avatar: this.selectedAvatar
                    });
                });
            });
        }

        _startSocket(params, onHelloCallback = null) {
            this.disconnectClientOnly();
            this._onHelloCallback = onHelloCallback;
            this.client = new window.FastbuzzRealtimeClient({
                onStatus: (status, info) => {
                    this.status = status;
                    this.updateConnBadge();
                    if (status === "closed" && info && (info.code === 4001 || info.code === 4002)) {
                        this.clearSavedSession();
                    }
                },
                onMessage: (msg) => this.handleServerMessage(msg)
            });
            this.client.connect(params);
        }

        handleServerMessage(msg) {
            const audio = window.FastbuzzAudio;
            switch (msg.type) {
                case "hello":
                    if (typeof this._onHelloCallback === "function") {
                        const cb = this._onHelloCallback;
                        this._onHelloCallback = null;
                        cb();
                    }
                    break;
                case "join_error": {
                    this.disconnectClientOnly();
                    const errEl = document.getElementById("fb-join-name-error") || document.getElementById("fb-join-pin-error");
                    if (errEl) {
                        errEl.textContent = msg.message || "Beitritt fehlgeschlagen.";
                        errEl.style.display = "block";
                    } else {
                        alert(msg.message || "Beitritt fehlgeschlagen.");
                        this.renderJoinPinStep();
                    }
                    const btn = document.getElementById("fb-join-enter-btn");
                    if (btn) {
                        btn.disabled = false;
                        btn.textContent = "Beitreten!";
                    }
                    break;
                }
                case "joined":
                    this.playerId = msg.playerId;
                    this.reconnectToken = msg.reconnectToken;
                    this.state = msg.state;
                    this.saveSession({
                        pin: this.pin,
                        playerId: msg.playerId,
                        reconnectToken: msg.reconnectToken
                    });
                    this.client?.updateReconnectParams({
                        playerId: msg.playerId,
                        playerToken: msg.reconnectToken
                    });
                    audio.playJoin();
                    this.render();
                    break;
                case "state_sync":
                    this.state = msg.state;
                    this.selectedMulti.clear();
                    this.render();
                    break;
                case "phase_change":
                    if (!this.state) this.state = {};
                    this.state.phase = msg.phase;
                    if (typeof msg.questionIndex === "number") this.state.questionIndex = msg.questionIndex;
                    if (typeof msg.totalQuestions === "number") this.state.totalQuestions = msg.totalQuestions;
                    if (msg.introEndsAt !== undefined) this.state.introEndsAt = msg.introEndsAt;
                    if (msg.questionStartedAt !== undefined) this.state.questionStartedAt = msg.questionStartedAt;
                    if (msg.questionEndsAt !== undefined) this.state.questionEndsAt = msg.questionEndsAt;
                    if (msg.questionPreview) this.state.questionPreview = msg.questionPreview;
                    if (msg.question) {
                        this.state.question = msg.question;
                        this.state.hasAnswered = false;
                        this.selectedMulti.clear();
                    }
                    if (msg.reveal) {
                        this.state.reveal = msg.reveal;
                        if (this.state.me) {
                            this.state.me.score = msg.reveal.totalScore;
                            this.state.me.streak = msg.reveal.streak;
                        }
                        if (msg.reveal.type !== "poll") {
                            audio.playReveal(msg.reveal.isCorrect);
                        }
                    }
                    if (msg.topPlayers) this.state.topPlayers = msg.topPlayers;
                    if (msg.me) this.state.me = msg.me;
                    if (typeof msg.rank === "number" && this.state.me) this.state.me.rank = msg.rank;
                    if (msg.phase === "podium") audio.playPodium();
                    this.render();
                    break;
                case "answer_ack":
                    if (this.state && msg.questionIndex === this.state.questionIndex) {
                        this.state.hasAnswered = true;
                        audio.playLock();
                        this.render();
                    }
                    break;
                case "kicked":
                    this.clearSavedSession();
                    this.disconnectClientOnly();
                    this.renderNoticeScreen("Entfernt", msg.reason || "Du wurdest vom Host aus der Session entfernt.");
                    break;
                case "session_ended":
                    this.clearSavedSession();
                    this.disconnectClientOnly();
                    this.renderNoticeScreen("Spiel beendet", "Der Host hat die Live-Session beendet.");
                    break;
            }
        }

        renderNoticeScreen(title, message) {
            this.stopTimersAndKeys();
            const esc = window.FastbuzzStore.escapeHtml;
            this.mountEl.innerHTML = `
                <div class="fb-player-join-wrap">
                    <div class="fb-player-card">
                        <h2>${esc(title)}</h2>
                        <p class="fb-muted">${esc(message)}</p>
                        <button type="button" class="btn-primary fb-join-submit" id="fb-notice-ok-btn">Neuem Spiel beitreten</button>
                        <button type="button" class="btn-secondary fb-join-back-btn" id="fb-notice-exit-btn">Zur Übersicht</button>
                    </div>
                </div>
            `;
            document.getElementById("fb-notice-ok-btn")?.addEventListener("click", () => this.openJoinScreen(""));
            document.getElementById("fb-notice-exit-btn")?.addEventListener("click", () => this.exit());
        }

        stopTimersAndKeys() {
            if (this.timerInterval) {
                clearInterval(this.timerInterval);
                this.timerInterval = null;
            }
            if (this.keydownHandler) {
                document.removeEventListener("keydown", this.keydownHandler);
                this.keydownHandler = null;
            }
        }

        updateConnBadge() {
            const el = document.getElementById("fb-player-conn-badge");
            if (!el) return;
            const I = window.FastbuzzIcons;
            el.className = `fb-conn-pill fb-conn-${this.status}`;
            const map = {
                connected: "Live",
                connecting: "Verbinde…",
                reconnecting: "Neuverbinden…",
                offline: "Offline",
                closed: "Getrennt"
            };
            el.innerHTML = `${I.svg("wifi", 13)} <span>${map[this.status] || this.status}</span>`;
        }

        renderPlayerTopbar() {
            const me = this.state?.me;
            const esc = window.FastbuzzStore.escapeHtml;
            const I = window.FastbuzzIcons;
            return `
                <div class="fb-player-topbar">
                    <div class="fb-player-id-badge">
                        ${I.renderAvatar(me?.avatar, 28)}
                        <strong>${esc(me?.name || "")}</strong>
                    </div>
                    <div class="fb-player-top-right">
                        <span id="fb-player-conn-badge" class="fb-conn-pill fb-conn-${this.status}">${I.svg("wifi", 13)} <span>Live</span></span>
                        <span class="fb-score-pill">${(me?.score || 0).toLocaleString("de-DE")} Pkt</span>
                        <button type="button" class="btn-secondary fb-leave-btn" id="fb-player-leave-btn" aria-label="Spiel verlassen" title="Spiel verlassen">${I.svg("x", 16)}</button>
                    </div>
                </div>
            `;
        }

        bindPlayerTopbar() {
            this.updateConnBadge();
            document.getElementById("fb-player-leave-btn")?.addEventListener("click", () => {
                if (confirm("Möchtest du das aktuelle Spiel verlassen?")) {
                    this.clearSavedSession();
                    this.exit();
                }
            });
        }

        render() {
            this.stopTimersAndKeys();
            if (!this.state) return;
            const phase = this.state.phase;
            const esc = window.FastbuzzStore.escapeHtml;
            const me = this.state.me || {};
            const I = window.FastbuzzIcons;

            if (phase === "lobby") {
                this.mountEl.innerHTML = `
                    <div class="fb-player-shell">
                        ${this.renderPlayerTopbar()}
                        <div class="fb-player-center-card">
                            <div class="fb-player-big-avatar">${I.renderAvatar(me.avatar, 64)}</div>
                            <h2>Du bist drin, ${esc(me.name || "")}!</h2>
                            <p class="fb-muted">Siehst du deinen Namen auf dem großen Bildschirm? Gleich geht's los…</p>
                            <div class="fb-pulse-dot"></div>
                        </div>
                    </div>
                `;
                this.bindPlayerTopbar();
                return;
            }

            if (phase === "intro") {
                this.mountEl.innerHTML = `
                    <div class="fb-player-shell">
                        ${this.renderPlayerTopbar()}
                        <div class="fb-player-center-card">
                            <div class="fb-intro-badge">Frage ${this.state.questionIndex + 1} / ${this.state.totalQuestions}</div>
                            <h2>Mach dich bereit!</h2>
                            <p class="fb-muted">Schau auf die Frage und wähle gleich schnell aus.</p>
                            <div class="fb-spinner"></div>
                        </div>
                    </div>
                `;
                this.bindPlayerTopbar();
                return;
            }

            if (phase === "question") {
                this.renderPlayerQuestion();
                return;
            }

            if (phase === "reveal") {
                this.renderPlayerReveal();
                return;
            }

            if (phase === "leaderboard" || phase === "podium") {
                const rank = me.rank || 1;
                const badgeIcon = rank === 1 ? I.svg("trophy", 56, "fb-gold") : (rank <= 3 ? I.svg("medal", 56, "fb-silver") : I.svg("medal", 48));
                this.mountEl.innerHTML = `
                    <div class="fb-player-shell">
                        ${this.renderPlayerTopbar()}
                        <div class="fb-player-center-card">
                            <div class="fb-player-big-avatar">${phase === "podium" ? badgeIcon : I.renderAvatar(me.avatar, 64)}</div>
                            <h2>${phase === "podium" ? "Endstand" : "Zwischenstand"}</h2>
                            <div class="fb-player-rank-hero">Platz ${rank}</div>
                            <p class="fb-player-points-hero">${(me.score || 0).toLocaleString("de-DE")} Punkte</p>
                            ${phase === "podium" ? `
                                <p class="fb-muted">${me.correctCount || 0} richtige Antworten • Beste Serie: ${me.maxStreak || 0}</p>
                                <button type="button" class="btn-primary fb-btn-ic fb-join-submit" id="fb-player-newgame-btn" style="margin-block-start: 1rem;">
                                    ${I.svg("play", 16)}<span>Neuem Spiel beitreten</span>
                                </button>
                            ` : `<p class="fb-muted">Gleich geht es weiter mit der nächsten Frage…</p>`}
                        </div>
                    </div>
                `;
                this.bindPlayerTopbar();
                document.getElementById("fb-player-newgame-btn")?.addEventListener("click", () => {
                    this.clearSavedSession();
                    this.openJoinScreen("");
                });
            }
        }

        renderPlayerQuestion() {
            const st = this.state;
            const q = st.question;
            const esc = window.FastbuzzStore.escapeHtml;
            const I = window.FastbuzzIcons;

            if (st.hasAnswered) {
                this.mountEl.innerHTML = `
                    <div class="fb-player-shell">
                        ${this.renderPlayerTopbar()}
                        <div class="fb-player-center-card">
                            <div class="fb-player-big-avatar fb-text-success">${I.svg("check-circle", 64)}</div>
                            <h2>Antwort gesendet!</h2>
                            <p class="fb-muted">Warte auf die anderen Mitspieler… Bist du heute der Schnellste?</p>
                        </div>
                    </div>
                `;
                this.bindPlayerTopbar();
                return;
            }

            const safeImg = window.FastbuzzStore.sanitizeImageUrl(q?.image || "");
            const isMulti = q.type === "multi";
            const compactMode = q.options.every(o => !o.text || !o.text.trim());

            this.mountEl.innerHTML = `
                <div class="fb-player-shell">
                    ${this.renderPlayerTopbar()}
                    <div class="fb-player-q-wrap">
                        <div class="fb-player-q-meta">
                            <span>Frage ${st.questionIndex + 1} / ${st.totalQuestions}</span>
                            <span id="fb-player-timer-pill" class="fb-player-timer-pill fb-inline-ic">${I.svg("clock", 15)} <span>${q.timeLimit}s</span></span>
                        </div>
                        <div class="fb-player-q-text">${esc(q.text)}</div>
                        ${safeImg ? `<img src="${esc(safeImg)}" alt="Fragebild" class="fb-player-q-img">` : ""}
                        ${isMulti ? `<div class="fb-multi-hint">Mehrere Antworten möglich — wähle aus und bestätige unten.</div>` : ""}

                        <div class="fb-player-options-grid ${q.options.length <= 2 ? "fb-options-two" : ""} ${compactMode ? "fb-options-compact" : ""}">
                            ${q.options.map((opt, idx) => {
                                const meta = window.FastbuzzStore.getOptionMeta(idx, q.type);
                                const active = this.selectedMulti.has(idx);
                                const fallbackLabel = q.type === "truefalse" ? (idx === 0 ? "Wahr" : "Falsch") : meta.label;
                                return `
                                    <button type="button" class="fb-player-opt-btn ${meta.colorClass} ${active ? "selected" : ""}" data-opt-idx="${idx}" ${isMulti ? `aria-pressed="${active ? "true" : "false"}"` : ""}>
                                        ${I.renderOptionBadge(idx, q.type, 20)}
                                        <span class="fb-opt-text">${esc(opt.text || fallbackLabel)}</span>
                                        ${isMulti ? `<span class="fb-opt-check" aria-hidden="true">${active ? I.svg("check", 16) : ""}</span>` : ""}
                                    </button>
                                `;
                            }).join("")}
                        </div>

                        ${isMulti ? `
                            <button type="button" class="btn-primary fb-multi-submit-btn" id="fb-player-multi-submit" ${this.selectedMulti.size === 0 ? "disabled" : ""}>
                                Antwort absenden (${this.selectedMulti.size} gewählt)
                            </button>
                        ` : ""}
                    </div>
                </div>
            `;

            this.bindPlayerTopbar();

            const submitChoices = (choicesArr) => {
                this.client?.send({
                    type: "answer",
                    questionIndex: st.questionIndex,
                    choices: choicesArr
                });
            };

            document.querySelectorAll("[data-opt-idx]").forEach(btn => {
                btn.addEventListener("click", () => {
                    const idx = Number(btn.getAttribute("data-opt-idx"));
                    if (isMulti) {
                        const checkEl = btn.querySelector(".fb-opt-check");
                        if (this.selectedMulti.has(idx)) {
                            this.selectedMulti.delete(idx);
                            btn.classList.remove("selected");
                            btn.setAttribute("aria-pressed", "false");
                            if (checkEl) checkEl.innerHTML = "";
                        } else {
                            this.selectedMulti.add(idx);
                            btn.classList.add("selected");
                            btn.setAttribute("aria-pressed", "true");
                            if (checkEl) checkEl.innerHTML = I.svg("check", 16);
                        }
                        const subBtn = document.getElementById("fb-player-multi-submit");
                        if (subBtn) {
                            subBtn.disabled = this.selectedMulti.size === 0;
                            subBtn.textContent = `Antwort absenden (${this.selectedMulti.size} gewählt)`;
                        }
                    } else {
                        submitChoices([idx]);
                    }
                });
            });

            document.getElementById("fb-player-multi-submit")?.addEventListener("click", () => {
                if (this.selectedMulti.size > 0) {
                    submitChoices(Array.from(this.selectedMulti));
                }
            });

            // Keyboard shortcuts 1-4, A-D, W/F
            this.keydownHandler = (e) => {
                if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
                const k = e.key.toLowerCase();
                let optIdx = -1;
                if (k >= "1" && k <= "4") optIdx = Number(k) - 1;
                else if (k === "a") optIdx = 0;
                else if (k === "b") optIdx = 1;
                else if (k === "c") optIdx = 2;
                else if (k === "d") optIdx = 3;
                else if (q.type === "truefalse" && k === "w") optIdx = 0;
                else if (q.type === "truefalse" && k === "f") optIdx = 1;

                if (optIdx >= 0 && optIdx < q.options.length) {
                    const targetBtn = document.querySelector(`[data-opt-idx="${optIdx}"]`);
                    targetBtn?.click();
                } else if (e.key === "Enter" && isMulti && this.selectedMulti.size > 0) {
                    submitChoices(Array.from(this.selectedMulti));
                }
            };
            document.addEventListener("keydown", this.keydownHandler);

            this.timerInterval = setInterval(() => {
                const now = this.client ? this.client.getEstimatedServerNow() : Date.now();
                const remSec = Math.max(0, Math.ceil(((st.questionEndsAt || now) - now) / 1000));
                const pill = document.getElementById("fb-player-timer-pill");
                if (pill) {
                    const span = pill.querySelector("span");
                    if (span) span.textContent = `${remSec}s`;
                    pill.classList.toggle("urgent", remSec <= 5);
                }
            }, 200);
        }

        renderPlayerReveal() {
            const st = this.state;
            const rev = st.reveal || {};
            const esc = window.FastbuzzStore.escapeHtml;
            const I = window.FastbuzzIcons;

            let cardClass = "fb-feedback-wrong";
            let iconSvg = I.svg("x-circle", 56);
            let heading = rev.answered ? "Leider falsch!" : "Zeit abgelaufen!";

            if (rev.type === "poll") {
                cardClass = "fb-feedback-poll";
                iconSvg = I.svg("bar-chart", 56);
                heading = rev.answered ? "Stimme gezählt!" : "Nicht abgestimmt";
            } else if (rev.isCorrect) {
                cardClass = "fb-feedback-correct";
                iconSvg = I.svg("check-circle", 56);
                heading = "Richtig!";
            }

            const gapInfo = rev.rank > 1 && rev.behindName
                ? `Platz ${rev.rank} — ${rev.behindBy.toLocaleString("de-DE")} Pkt hinter ${esc(rev.behindName)}`
                : (rev.rank === 1 ? `${I.svg("crown", 16)} Du bist auf Platz 1!` : "");

            this.mountEl.innerHTML = `
                <div class="fb-player-shell">
                    ${this.renderPlayerTopbar()}
                    <div class="fb-player-feedback-card ${cardClass}">
                        <div class="fb-feedback-icon">${iconSvg}</div>
                        <h2>${heading}</h2>
                        ${rev.pointsEarned > 0 ? `<div class="fb-feedback-pts">+ ${rev.pointsEarned.toLocaleString("de-DE")} Punkte</div>` : ""}
                        ${rev.streak >= 2 ? `<div class="fb-feedback-streak fb-inline-ic" style="justify-content:center;">${I.svg("flame", 16)} Antwortserie: ${rev.streak} in Folge!</div>` : ""}
                        ${gapInfo ? `<div class="fb-feedback-rank fb-inline-ic" style="justify-content:center;">${gapInfo}</div>` : ""}
                        ${(!rev.isCorrect && rev.type !== "poll" && Array.isArray(rev.correctTexts) && rev.correctTexts.length > 0) ? `
                            <div class="fb-feedback-solution">
                                <strong>Richtige Antwort:</strong> ${rev.correctTexts.map(esc).join(", ")}
                            </div>
                        ` : ""}
                        ${rev.explanation ? `
                            <div class="fb-feedback-explanation fb-inline-ic" style="justify-content:center;">${I.svg("bulb", 16)} <span>${esc(rev.explanation)}</span></div>
                        ` : ""}
                    </div>
                </div>
            `;
            this.bindPlayerTopbar();
        }

        disconnectClientOnly() {
            this.stopTimersAndKeys();
            if (this.client) {
                this.client.disconnect();
                this.client = null;
            }
        }

        exit() {
            this.disconnectClientOnly();
            this.state = null;
            if (typeof this.onExit === "function") this.onExit();
        }
    }

    window.FastbuzzPlayerController = FastbuzzPlayerController;
})();

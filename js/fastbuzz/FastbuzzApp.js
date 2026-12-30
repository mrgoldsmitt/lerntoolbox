// js/fastbuzz/FastbuzzApp.js
(function () {
    const Store = window.FastbuzzStore;

    // --- Modern Web Guidance: Copy Button (Invoker Commands + Fallback + VoiceOver dedup) ---
    let lastCopiedMessage = "";
    const copyTimers = new WeakMap();

    function legacyCopy(text) {
        const previousFocus = document.activeElement;
        const field = Object.assign(document.createElement("textarea"), { value: text });
        field.setAttribute("readonly", "");
        field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
        document.body.append(field);
        field.select();
        try {
            return document.execCommand("copy");
        } finally {
            field.remove();
            previousFocus?.focus({ preventScroll: true });
        }
    }

    function reportCopy(button, ok) {
        const tip = button.nextElementSibling;
        clearTimeout(copyTimers.get(button));
        button.removeAttribute("data-copied");
        button.removeAttribute("data-failed");
        let message = ok ? "Kopiert" : "Fehler beim Kopieren";
        if (message === lastCopiedMessage) message += "\u00A0";
        lastCopiedMessage = message;
        if (tip) tip.textContent = "";
        void button.offsetWidth;
        button.setAttribute(ok ? "data-copied" : "data-failed", "");
        requestAnimationFrame(() => {
            if (tip) tip.textContent = message;
        });
        copyTimers.set(button, setTimeout(() => {
            button.removeAttribute("data-copied");
            button.removeAttribute("data-failed");
            if (tip) tip.textContent = "";
        }, 2000));
    }

    async function performCopy(button, target) {
        if (!target) return;
        const text = target.dataset?.raw
            ? target.dataset.raw
            : (target.matches("input, textarea") ? target.value : target.innerText.trim());
        if (!text) return;
        try {
            await navigator.clipboard.writeText(text);
            reportCopy(button, true);
        } catch {
            if (legacyCopy(text)) {
                reportCopy(button, true);
            } else {
                reportCopy(button, false);
            }
        }
    }

    let copyHandlersInitialized = false;
    function initCopyHandlers() {
        if (copyHandlersInitialized) return;
        copyHandlersInitialized = true;

        document.addEventListener("command", (event) => {
            if (event.command && event.command.startsWith("--copy")) {
                performCopy(event.source, event.target);
            }
        }, true);

        if (!("CommandEvent" in window)) {
            document.addEventListener("click", (event) => {
                if (event.defaultPrevented) return;
                const button = event.target.closest('button[command^="--copy"]');
                if (!button) return;
                const target = document.getElementById(button.getAttribute("commandfor"));
                if (target) performCopy(button, target);
            });
        }
    }

    function initDialogLightDismissFallback() {
        if (!("closedBy" in HTMLDialogElement.prototype)) {
            const outside = (e, dialog) => {
                const r = dialog.getBoundingClientRect();
                return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
            };
            for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
                let pressedOutside = false;
                dialog.addEventListener("pointerdown", (e) => { pressedOutside = outside(e, dialog); });
                dialog.addEventListener("pointerup", (e) => { if (pressedOutside && outside(e, dialog)) dialog.close(); });
            }
        }
    }

    class FastbuzzApp {
        constructor() {
            this.initialized = false;
            this.view = "library"; // library | catalog | join | editor | host | player
            this.isLoggedIn = false;
            this.user = null;
            this.quizzes = [];
            this.catalogQuizzes = [];
            this.catalogQuery = "";
            this.catalogCategory = "Alle";
            this.catalogSort = "newest";
            this.catalogLoading = false;
            this.catalogSearchTimer = null;

            this.editingQuiz = null;
            this.editingIsNew = false;
            this.activeQuestionIdx = 0;
            this.selectedQuestionIndices = new Set();

            this.hostCtrl = null;
            this.playerCtrl = null;
            this.pendingHostQuiz = null;
            this.progressObserver = null;
            this.toastTimer = null;
        }

        init() {
            if (this.initialized) return;
            this.initialized = true;

            window.FastbuzzIcons?.ensureSprite();
            initCopyHandlers();
            initDialogLightDismissFallback();

            this.syncAuthFromGlobal();
            this.bindStaticDialogs();
            this.setupDragDropImport();
            this.renderShell();
            this.loadLibrary();
        }

        onActivate() {
            this.init();
            this.syncAuthFromGlobal();
            if (this.view === "library") {
                this.loadLibrary();
            } else if (this.view === "catalog") {
                this.loadCatalog();
            }
        }

        syncAuthFromGlobal() {
            const u = typeof currentUser !== "undefined" ? currentUser : (window.currentUser || null);
            this.isLoggedIn = Boolean(u);
            this.user = u || null;
        }

        onAuthChanged(isLoggedIn, user) {
            this.isLoggedIn = Boolean(isLoggedIn);
            this.user = user || null;
            if (!this.initialized) return;
            if (this.view === "library" || this.view === "catalog") {
                this.loadLibrary();
                if (this.view === "catalog") this.loadCatalog();
            } else if (this.view === "editor") {
                this.renderBody();
            }
        }

        openJoinWithPin(pin) {
            const cleanPin = String(pin || "").replace(/\D/g, "");
            if (!/^\d{6}$/.test(cleanPin)) return;
            if (typeof window.setMode === "function" && typeof currentMode !== "undefined" && currentMode !== "fastbuzz") {
                window.setMode("fastbuzz", true);
            } else {
                document.querySelectorAll(".section").forEach(sec => sec.classList.remove("active"));
                document.getElementById("fastbuzz-section")?.classList.add("active");
            }
            this.init();
            this.setView("player");
            this.enterFullscreen();
            this.ensurePlayerCtrl().openJoinScreen(cleanPin);
        }

        ensureHostCtrl() {
            const mountEl = document.getElementById("fb-stage-mount");
            if (!this.hostCtrl) {
                this.hostCtrl = new window.FastbuzzHostController({
                    mountEl,
                    onExit: () => {
                        this.exitFullscreen();
                        this.setView("library");
                    }
                });
            } else {
                this.hostCtrl.mountEl = mountEl;
            }
            return this.hostCtrl;
        }

        ensurePlayerCtrl() {
            const mountEl = document.getElementById("fb-stage-mount");
            if (!this.playerCtrl) {
                this.playerCtrl = new window.FastbuzzPlayerController({
                    mountEl,
                    onExit: () => {
                        this.exitFullscreen();
                        this.setView("library");
                    }
                });
            } else {
                this.playerCtrl.mountEl = mountEl;
            }
            return this.playerCtrl;
        }

        enterFullscreen() {
            document.body.classList.add("fastbuzz-fullscreen");
        }

        exitFullscreen() {
            document.body.classList.remove("fastbuzz-fullscreen");
            if (document.fullscreenElement && document.exitFullscreen) {
                document.exitFullscreen().catch(() => {});
            }
        }

        toggleFullscreen() {
            const isFs = document.body.classList.toggle("fastbuzz-fullscreen");
            if (isFs && document.documentElement.requestFullscreen && window.innerWidth > 900) {
                document.documentElement.requestFullscreen().catch(() => {});
            } else if (!isFs && document.fullscreenElement && document.exitFullscreen) {
                document.exitFullscreen().catch(() => {});
            }
        }

        attachProgressRingObserver(progressEl) {
            if (this.progressObserver) {
                this.progressObserver.disconnect();
                this.progressObserver = null;
            }
            if (!progressEl) return;
            if (!CSS.supports("width: attr(value type(<number>))")) {
                progressEl.style.setProperty("--value", progressEl.getAttribute("value") || "100");
                this.progressObserver = new MutationObserver(() => {
                    progressEl.style.setProperty("--value", progressEl.getAttribute("value") || "0");
                });
                this.progressObserver.observe(progressEl, {
                    attributes: true,
                    attributeFilter: ["value"]
                });
            }
        }

        showToast(msg, isError = false) {
            const toast = document.getElementById("fb-toast");
            if (!toast) return;
            clearTimeout(this.toastTimer);
            toast.textContent = msg;
            toast.className = `fb-toast ${isError ? "fb-toast-error" : "fb-toast-ok"} visible`;
            this.toastTimer = setTimeout(() => {
                toast.classList.remove("visible");
            }, 3200);
        }

        confirmAction(title, bodyText) {
            return new Promise((resolve) => {
                const dlg = document.getElementById("fastbuzz-confirm-dialog");
                if (!dlg) {
                    resolve(confirm(`${title}\n${bodyText}`));
                    return;
                }
                document.getElementById("fb-confirm-title").textContent = title;
                document.getElementById("fb-confirm-text").textContent = bodyText;
                dlg.returnValue = "";
                const onClose = () => {
                    dlg.removeEventListener("close", onClose);
                    const result = dlg.returnValue === "confirm";
                    dlg.returnValue = "";
                    resolve(result);
                };
                dlg.addEventListener("close", onClose);
                dlg.showModal();
            });
        }

        bindStaticDialogs() {
            const settingsDlg = document.getElementById("fastbuzz-host-settings-dialog");
            settingsDlg?.addEventListener("close", async () => {
                const rv = settingsDlg.returnValue;
                settingsDlg.returnValue = "";
                if (rv === "start" && this.pendingHostQuiz) {
                    const quiz = this.pendingHostQuiz;
                    this.pendingHostQuiz = null;
                    const settings = {
                        shuffleQuestions: Boolean(document.getElementById("fb-set-shuffle-q")?.checked),
                        shuffleAnswers: Boolean(document.getElementById("fb-set-shuffle-a")?.checked),
                        showAnswerTextOnDevices: Boolean(document.getElementById("fb-set-show-text")?.checked),
                        nicknameGenerator: Boolean(document.getElementById("fb-set-nickgen")?.checked),
                        allowLateJoin: Boolean(document.getElementById("fb-set-latejoin")?.checked),
                        skipIntro: Boolean(document.getElementById("fb-set-skip-intro")?.checked)
                    };
                    this.setView("host");
                    this.enterFullscreen();
                    const ok = await this.ensureHostCtrl().createAndStart(quiz, settings);
                    if (!ok) {
                        this.exitFullscreen();
                    }
                } else {
                    this.pendingHostQuiz = null;
                }
            });

            const fileInput = document.getElementById("fb-import-file-input");
            fileInput?.addEventListener("change", async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) await this.handleImportFile(file);
            });

            document.getElementById("fb-import-paste-btn")?.addEventListener("click", async () => {
                const text = document.getElementById("fb-import-paste")?.value || "";
                if (!text.trim()) {
                    this.showToast("Bitte füge JSON- oder CSV-Inhalt ein oder wähle eine Datei.", true);
                    return;
                }
                const format = text.trim().startsWith("{") || text.trim().startsWith("[") ? "import.json" : "import.csv";
                try {
                    await this.importFromText(text, format);
                } catch (err) {
                    this.showToast(err.message || "Import fehlgeschlagen.", true);
                }
            });

            document.getElementById("fb-download-csv-tpl-btn")?.addEventListener("click", () => {
                Store.downloadCSVTemplate();
            });
        }

        setupDragDropImport() {
            const section = document.getElementById("fastbuzz-section");
            const overlay = document.getElementById("fastbuzz-drop-overlay");
            if (!section || !overlay) return;

            let dragDepth = 0;
            section.addEventListener("dragenter", (e) => {
                if (this.view === "host" || this.view === "player") return;
                if (e.dataTransfer?.types?.includes("Files")) {
                    dragDepth++;
                    overlay.style.display = "flex";
                }
            });
            section.addEventListener("dragleave", () => {
                dragDepth = Math.max(0, dragDepth - 1);
                if (dragDepth === 0) overlay.style.display = "none";
            });
            section.addEventListener("dragover", (e) => {
                if (this.view === "host" || this.view === "player") return;
                e.preventDefault();
            });
            section.addEventListener("drop", async (e) => {
                e.preventDefault();
                dragDepth = 0;
                overlay.style.display = "none";
                const file = e.dataTransfer?.files?.[0];
                if (file) await this.handleImportFile(file);
            });
        }

        setView(view) {
            if (view === "join") {
                this.view = "player";
                this.renderShell();
                this.enterFullscreen();
                this.ensurePlayerCtrl().openJoinScreen("");
                return;
            }
            this.view = view;
            this.renderShell();
            if (view === "library") this.renderBody();
            if (view === "catalog") this.loadCatalog();
            if (view === "editor") this.renderBody();
            if (window.LTBFab && typeof window.LTBFab.refresh === "function") {
                window.LTBFab.refresh();
            }
        }

        renderShell() {
            const mount = document.getElementById("fastbuzz-app-root");
            if (!mount) return;
            const isStage = this.view === "host" || this.view === "player";
            const I = window.FastbuzzIcons;

            mount.innerHTML = `
                <div class="fb-app-container ${isStage ? "fb-app-stage-mode" : ""}">
                    ${!isStage ? `
                        <header class="fb-nav-header">
                            <div class="fb-nav-brand">
                                <span class="fb-brand-badge fb-inline-ic">${I.svg("zap", 22)} <span>Fastbuzz</span></span>
                                <span class="fb-brand-sub">Live-Quiz &amp; Umfragen</span>
                            </div>
                            <nav class="fb-nav-tabs" aria-label="Fastbuzz Bereiche">
                                <button type="button" class="fb-tab-btn ${this.view === "library" ? "active" : ""}" data-fb-tab="library">
                                    ${I.svg("library", 16)}
                                    <span>Meine</span><span class="fb-hide-xs">&nbsp;Fastbuzzes</span>
                                </button>
                                <button type="button" class="fb-tab-btn ${this.view === "catalog" ? "active" : ""}" data-fb-tab="catalog">
                                    ${I.svg("globe", 16)}
                                    <span>Katalog</span>
                                </button>
                                <button type="button" class="fb-tab-btn fb-tab-join" data-fb-tab="join">
                                    ${I.svg("gamepad", 16)}
                                    <span>Mitspielen</span>
                                </button>
                            </nav>
                        </header>
                    ` : ""}
                    <div id="fb-body-mount" class="${isStage ? "fb-hidden" : ""}"></div>
                    <div id="fb-stage-mount" class="${isStage ? "" : "fb-hidden"}"></div>
                </div>
                <div id="fb-toast" class="fb-toast" role="status" aria-live="polite"></div>
            `;

            mount.querySelectorAll("[data-fb-tab]").forEach(btn => {
                btn.addEventListener("click", () => {
                    const target = btn.getAttribute("data-fb-tab");
                    this.setView(target);
                });
            });
        }

        async loadLibrary() {
            this.syncAuthFromGlobal();
            if (this.isLoggedIn) {
                try {
                    this.quizzes = await Store.fetchCloudQuizzes();
                } catch (e) {
                    this.showToast(e.message, true);
                    this.quizzes = [];
                }
            } else {
                this.quizzes = Store.getLocalQuizzes();
            }
            if (this.view === "library") {
                this.renderBody();
            }
        }

        async loadCatalog() {
            this.catalogLoading = true;
            if (this.view === "catalog") this.renderBody();
            try {
                this.catalogQuizzes = await Store.fetchCatalog({
                    q: this.catalogQuery,
                    category: this.catalogCategory,
                    sort: this.catalogSort
                });
            } catch (e) {
                this.showToast(e.message, true);
                this.catalogQuizzes = [];
            } finally {
                this.catalogLoading = false;
                if (this.view === "catalog") this.renderBody();
            }
        }

        renderBody() {
            const body = document.getElementById("fb-body-mount");
            if (!body) return;
            if (this.view === "library") {
                this.renderLibrary(body);
            } else if (this.view === "catalog") {
                this.renderCatalog(body);
            } else if (this.view === "editor") {
                this.renderEditor(body);
            }
        }

        hasReachedQuizLimit() {
            return Array.isArray(this.quizzes) && this.quizzes.length >= Store.MAX_QUIZZES_PER_USER;
        }

        showQuizLimitToast() {
            this.showToast(`Maximal ${Store.MAX_QUIZZES_PER_USER} eigene Fastbuzzes erlaubt. Bitte lösche zuerst ein bestehendes Fastbuzz.`, true);
        }

        renderLibrary(container) {
            const esc = Store.escapeHtml;
            const I = window.FastbuzzIcons;
            const localCount = Store.getLocalQuizzes().length;
            const savedHost = this.ensureHostCtrl().getSavedSession();
            const hasFlashcards = typeof window.flashcards !== "undefined" && Array.isArray(window.flashcards) && window.flashcards.length >= 2;

            container.innerHTML = `
                <div class="fb-library-wrap">
                    ${savedHost && savedHost.pin ? `
                        <div class="fb-banner fb-banner-live">
                            <div class="fb-banner-text">
                                ${I.svg("zap", 18, "fb-banner-icon")}
                                <span>Aktive Host-Session <strong>${esc(savedHost.title || "")}</strong> (PIN: ${esc(savedHost.pin)})</span>
                            </div>
                            <div class="fb-banner-actions">
                                <button type="button" class="btn-primary fb-btn-ic" id="fb-resume-host-btn">${I.svg("play", 15)} <span>Verbinden</span></button>
                                <button type="button" class="btn-secondary" id="fb-discard-host-btn">Verwerfen</button>
                            </div>
                        </div>
                    ` : ""}

                    <div class="fb-banner ${this.isLoggedIn ? "fb-banner-cloud" : "fb-banner-local"}">
                        <div class="fb-banner-text">
                            ${this.isLoggedIn
                                ? `${I.svg("cloud", 18, "fb-banner-icon")}<span><strong>Konto-Speicher aktiv (${esc(this.user?.email || "")}):</strong> Sicher im Konto gespeichert — privat oder öffentlich im Katalog teilbar.</span>`
                                : `${I.svg("hard-drive", 18, "fb-banner-icon")}<span><strong>Lokaler Speicher:</strong> Lokal in diesem Browser gesichert. Melde dich an für Cloud-Sync &amp; Katalog.</span>`
                            }
                        </div>
                        ${(!this.isLoggedIn || localCount > 0) ? `
                            <div class="fb-banner-actions">
                                ${!this.isLoggedIn ? `<button type="button" class="btn-secondary" onclick="openLoginModal()">Anmelden</button>` : ""}
                                ${(this.isLoggedIn && localCount > 0) ? `
                                    <button type="button" class="btn-primary fb-btn-ic" id="fb-migrate-local-btn">${I.svg("upload", 15)} <span>${localCount} lokale ins Konto</span></button>
                                ` : ""}
                            </div>
                        ` : ""}
                    </div>

                    <div class="fb-action-bar">
                        <button type="button" class="btn-primary fb-btn-ic" id="fb-new-quiz-btn">${I.svg("plus", 16)} <span>Neues Fastbuzz</span></button>
                        <button type="button" class="btn-secondary fb-btn-ic" id="fb-import-btn">${I.svg("upload", 16)} <span>Importieren</span></button>
                        ${hasFlashcards ? `<button type="button" class="btn-secondary fb-btn-ic" id="fb-from-flashcards-btn">${I.svg("layers", 16)} <span>Aus Flashcards (${window.flashcards.length})</span></button>` : ""}
                        <button type="button" class="btn-secondary fb-btn-ic" id="fb-load-demo-btn">${I.svg("sparkles", 16)} <span>Demo-Quiz</span></button>
                        ${this.quizzes.length > 0 ? `<button type="button" class="btn-secondary fb-btn-ic" id="fb-export-all-btn">${I.svg("download", 16)} <span>Alle exportieren</span></button>` : ""}
                    </div>

                    ${this.quizzes.length === 0 ? `
                        <div class="fb-empty-card">
                            <div class="fb-empty-icon">${I.svg("zap", 40)}</div>
                            <h3>Noch keine eigenen Fastbuzzes</h3>
                            <p class="fb-muted">Erstelle dein erstes Live-Quiz, importiere eine JSON/CSV-Datei oder stöbere im öffentlichen Katalog.</p>
                            <div class="fb-empty-actions">
                                <button type="button" class="btn-primary fb-btn-ic" id="fb-empty-create-btn">${I.svg("plus", 16)} <span>Erstes Fastbuzz erstellen</span></button>
                                <button type="button" class="btn-secondary fb-btn-ic" id="fb-empty-demo-btn">${I.svg("sparkles", 16)} <span>Demo-Quiz</span></button>
                                <button type="button" class="btn-secondary fb-btn-ic" id="fb-empty-catalog-btn">${I.svg("globe", 16)} <span>Katalog</span></button>
                            </div>
                        </div>
                    ` : `
                        <div class="fb-quiz-grid">
                            ${this.quizzes.map(q => {
                                const isPublic = this.isLoggedIn && q.isPublic;
                                return `
                                <article class="fb-quiz-card" data-quiz-id="${esc(q.id)}">
                                    <div class="fb-quiz-card-top">
                                        <span class="fb-cat-badge">${esc(q.category)}</span>
                                        <span class="fb-vis-pill fb-inline-ic ${isPublic ? "fb-vis-public" : "fb-vis-private"}">
                                            ${isPublic ? `${I.svg("globe", 12)} <span>Öffentlich</span>` : `${I.svg("lock", 12)} <span>Privat</span>`}
                                        </span>
                                    </div>
                                    <div class="fb-quiz-card-body">
                                        <h3 class="fb-quiz-card-title">${esc(q.title)}</h3>
                                        <p class="fb-quiz-card-desc">${esc(q.description || "Keine Beschreibung")}</p>
                                    </div>
                                    <div class="fb-quiz-card-stats">
                                        <span class="fb-inline-ic">${I.svg("layers", 14)} ${q.questions?.length || q.questionCount || 0} Fragen</span>
                                        ${isPublic ? `<span class="fb-inline-ic">${I.svg("play", 13)} ${q.playCount || 0}</span><span class="fb-inline-ic">${I.svg("copy", 13)} ${q.cloneCount || 0}</span>` : ""}
                                    </div>
                                    <div class="fb-quiz-card-footer">
                                        <div class="fb-card-primary-row">
                                            <button type="button" class="btn-primary fb-btn-ic fb-card-play" data-id="${esc(q.id)}">${I.svg("play", 15)} <span>Spielen</span></button>
                                            <button type="button" class="btn-secondary fb-btn-ic fb-card-edit" data-id="${esc(q.id)}">${I.svg("edit", 15)} <span>Bearbeiten</span></button>
                                        </div>
                                        <div class="fb-card-tools-row">
                                            ${this.isLoggedIn ? `
                                                <button type="button" class="fb-icon-tool fb-card-vis" data-id="${esc(q.id)}" title="${isPublic ? "Auf privat stellen" : "Im Katalog veröffentlichen"}" aria-label="${isPublic ? "Auf privat stellen" : "Im Katalog veröffentlichen"}">
                                                    ${isPublic ? I.svg("lock", 15) : I.svg("globe", 15)}
                                                </button>
                                            ` : ""}
                                            <button type="button" class="fb-icon-tool fb-card-dup" data-id="${esc(q.id)}" title="Duplizieren" aria-label="Duplizieren">${I.svg("copy", 15)}</button>
                                            <button type="button" class="fb-icon-tool fb-card-exp-json" data-id="${esc(q.id)}" title="Als JSON exportieren" aria-label="Als JSON exportieren">${I.svg("file-json", 15)}</button>
                                            <button type="button" class="fb-icon-tool fb-card-exp-csv" data-id="${esc(q.id)}" title="Als CSV exportieren" aria-label="Als CSV exportieren">${I.svg("file-spreadsheet", 15)}</button>
                                            <button type="button" class="fb-icon-tool fb-danger-btn fb-card-del" data-id="${esc(q.id)}" title="Löschen" aria-label="Löschen">${I.svg("trash", 15)}</button>
                                        </div>
                                    </div>
                                </article>
                            `;
                            }).join("")}
                        </div>
                    `}
                </div>
            `;

            // Bind events
            document.getElementById("fb-resume-host-btn")?.addEventListener("click", () => {
                this.setView("host");
                this.enterFullscreen();
                this.ensureHostCtrl().connect(savedHost.pin, savedHost.hostToken);
            });
            document.getElementById("fb-discard-host-btn")?.addEventListener("click", () => {
                this.ensureHostCtrl().clearSavedSession();
                this.renderBody();
            });
            document.getElementById("fb-migrate-local-btn")?.addEventListener("click", async () => {
                const count = await Store.migrateLocalQuizzesToCloud();
                const remaining = Store.getLocalQuizzes().length;
                if (remaining > 0) {
                    this.showToast(`${count} Fastbuzz(es) übertragen. ${remaining} verblieben (Limit: max. ${Store.MAX_QUIZZES_PER_USER} pro Konto).`, true);
                } else {
                    this.showToast(`${count} Fastbuzz(es) in dein Konto übertragen.`);
                }
                await this.loadLibrary();
            });

            const createNew = () => {
                if (this.hasReachedQuizLimit()) {
                    this.showQuizLimitToast();
                    return;
                }
                this.editingQuiz = Store.createBlankQuiz();
                this.editingIsNew = true;
                this.activeQuestionIdx = 0;
                this.selectedQuestionIndices.clear();
                this.setView("editor");
            };
            document.getElementById("fb-new-quiz-btn")?.addEventListener("click", createNew);
            document.getElementById("fb-empty-create-btn")?.addEventListener("click", createNew);

            document.getElementById("fb-import-btn")?.addEventListener("click", () => this.openImportDialog());
            document.getElementById("fb-export-all-btn")?.addEventListener("click", () => Store.exportAllQuizzesAsJSON(this.quizzes));

            const loadDemo = async () => {
                if (this.hasReachedQuizLimit()) {
                    this.showQuizLimitToast();
                    return;
                }
                const demo = Store.createDemoQuiz();
                const saved = await this.saveQuizDirect(demo, true);
                if (saved) this.showToast("Demo-Fastbuzz geladen!");
            };
            document.getElementById("fb-load-demo-btn")?.addEventListener("click", loadDemo);
            document.getElementById("fb-empty-demo-btn")?.addEventListener("click", loadDemo);
            document.getElementById("fb-empty-catalog-btn")?.addEventListener("click", () => this.setView("catalog"));

            document.getElementById("fb-from-flashcards-btn")?.addEventListener("click", async () => {
                if (this.hasReachedQuizLimit()) {
                    this.showQuizLimitToast();
                    return;
                }
                const q = Store.createQuizFromFlashcards(window.flashcards);
                if (!q) {
                    this.showToast("Mindestens 2 gültige Karteikarten benötigt.", true);
                    return;
                }
                this.editingQuiz = q;
                this.editingIsNew = true;
                this.activeQuestionIdx = 0;
                this.selectedQuestionIndices.clear();
                this.setView("editor");
                this.showToast("Quiz aus deinen Flashcards erstellt! Jetzt prüfen & speichern.");
            });

            container.querySelectorAll(".fb-card-play").forEach(btn => {
                btn.addEventListener("click", () => {
                    const q = this.quizzes.find(x => x.id === btn.dataset.id);
                    if (q) this.openHostSettings(q);
                });
            });
            container.querySelectorAll(".fb-card-edit").forEach(btn => {
                btn.addEventListener("click", () => {
                    const q = this.quizzes.find(x => x.id === btn.dataset.id);
                    if (q) {
                        this.editingQuiz = Store.normalizeQuiz(JSON.parse(JSON.stringify(q)));
                        this.editingIsNew = false;
                        this.selectedQuestionIndices.clear();
                        this.activeQuestionIdx = 0;
                        this.setView("editor");
                    }
                });
            });
            container.querySelectorAll(".fb-card-vis").forEach(btn => {
                btn.addEventListener("click", async () => {
                    if (!this.isLoggedIn) {
                        this.showToast("Bitte melde dich an, um Fastbuzzes im öffentlichen Katalog zu teilen.", true);
                        return;
                    }
                    const q = this.quizzes.find(x => x.id === btn.dataset.id);
                    if (!q) return;
                    try {
                        await Store.toggleCloudVisibility(q.id, !q.isPublic, q.authorName);
                        this.showToast(!q.isPublic ? "Fastbuzz ist jetzt öffentlich im Katalog!" : "Fastbuzz auf privat gestellt.");
                        await this.loadLibrary();
                    } catch (e) {
                        this.showToast(e.message, true);
                    }
                });
            });
            container.querySelectorAll(".fb-card-dup").forEach(btn => {
                btn.addEventListener("click", async () => {
                    if (this.hasReachedQuizLimit()) {
                        this.showQuizLimitToast();
                        return;
                    }
                    const q = this.quizzes.find(x => x.id === btn.dataset.id);
                    if (!q) return;
                    const copy = Store.normalizeQuiz({
                        ...JSON.parse(JSON.stringify(q)),
                        id: Store.generateId("fb"),
                        title: `${q.title} (Kopie)`.slice(0, 120),
                        isPublic: false
                    });
                    const saved = await this.saveQuizDirect(copy, true);
                    if (saved) this.showToast("Fastbuzz dupliziert!");
                });
            });
            container.querySelectorAll(".fb-card-exp-json").forEach(btn => {
                btn.addEventListener("click", () => {
                    const q = this.quizzes.find(x => x.id === btn.dataset.id);
                    if (q) Store.exportQuizAsJSON(q);
                });
            });
            container.querySelectorAll(".fb-card-exp-csv").forEach(btn => {
                btn.addEventListener("click", () => {
                    const q = this.quizzes.find(x => x.id === btn.dataset.id);
                    if (q) Store.exportQuizAsCSV(q);
                });
            });
            container.querySelectorAll(".fb-card-del").forEach(btn => {
                btn.addEventListener("click", async () => {
                    const q = this.quizzes.find(x => x.id === btn.dataset.id);
                    if (!q) return;
                    const ok = await this.confirmAction("Fastbuzz löschen?", `Möchtest du "${q.title}" unwiderruflich löschen?`);
                    if (!ok) return;
                    try {
                        if (this.isLoggedIn) {
                            await Store.deleteCloudQuiz(q.id);
                        } else {
                            Store.deleteLocalQuiz(q.id);
                        }
                        this.showToast("Fastbuzz gelöscht.");
                        await this.loadLibrary();
                    } catch (e) {
                        this.showToast(e.message, true);
                    }
                });
            });
        }

        renderCatalog(container) {
            const esc = Store.escapeHtml;
            const I = window.FastbuzzIcons;
            const cats = ["Alle", ...Store.CATEGORIES];

            container.innerHTML = `
                <div class="fb-catalog-wrap">
                    <div class="fb-catalog-controls">
                        <div class="fb-search-box">
                            <span class="fb-search-ic" aria-hidden="true">${I.svg("search", 16)}</span>
                            <input type="search" id="fb-catalog-search" class="form-input fb-search-input" placeholder="Katalog durchsuchen (Titel, Thema, Tags, Autor)…" value="${esc(this.catalogQuery)}">
                        </div>
                        <select id="fb-catalog-sort" class="form-input fb-sort-select" aria-label="Sortierung">
                            <option value="newest" ${this.catalogSort === "newest" ? "selected" : ""}>Neueste zuerst</option>
                            <option value="popular" ${this.catalogSort === "popular" ? "selected" : ""}>Meistgespielt</option>
                            <option value="cloned" ${this.catalogSort === "cloned" ? "selected" : ""}>Meistkopiert</option>
                        </select>
                    </div>

                    <div class="fb-cat-pills" role="tablist" aria-label="Kategorien">
                        ${cats.map(cat => `
                            <button type="button" class="fb-cat-pill ${this.catalogCategory === cat ? "active" : ""}" data-cat="${esc(cat)}">${esc(cat)}</button>
                        `).join("")}
                    </div>

                    ${this.catalogLoading ? `
                        <div class="fb-stage-loading"><div class="fb-spinner"></div><p>Lade öffentlichen Katalog…</p></div>
                    ` : (this.catalogQuizzes.length === 0 ? `
                        <div class="fb-empty-card">
                            <div class="fb-empty-icon">${I.svg("globe", 36)}</div>
                            <h3>Keine öffentlichen Fastbuzzes gefunden</h3>
                            <p class="fb-muted">Passe deine Suche an oder veröffentliche als Erste/r ein eigenes Quiz aus deinem Konto!</p>
                        </div>
                    ` : `
                        <div class="fb-quiz-grid">
                            ${this.catalogQuizzes.map(q => `
                                <article class="fb-quiz-card">
                                    <div class="fb-quiz-card-top">
                                        <span class="fb-cat-badge">${esc(q.category)}</span>
                                        <span class="fb-author-badge">von ${esc(q.authorName || "Community")}</span>
                                    </div>
                                    <div class="fb-quiz-card-body">
                                        <h3 class="fb-quiz-card-title">${esc(q.title)}</h3>
                                        <p class="fb-quiz-card-desc">${esc(q.description || "Keine Beschreibung")}</p>
                                    </div>
                                    <div class="fb-quiz-card-stats">
                                        <span class="fb-inline-ic">${I.svg("layers", 14)} ${q.questionCount} Fragen</span>
                                        <span class="fb-inline-ic">${I.svg("play", 13)} ${q.playCount}</span>
                                        <span class="fb-inline-ic">${I.svg("copy", 13)} ${q.cloneCount}</span>
                                    </div>
                                    <div class="fb-quiz-card-footer">
                                        <div class="fb-card-primary-row">
                                            <button type="button" class="btn-primary fb-btn-ic fb-cat-host" data-id="${esc(q.id)}">${I.svg("play", 15)} <span>Hosten</span></button>
                                            <button type="button" class="btn-secondary fb-btn-ic fb-cat-clone" data-id="${esc(q.id)}">${I.svg("download", 15)} <span>Kopieren</span></button>
                                            <button type="button" class="fb-icon-tool fb-cat-preview" data-id="${esc(q.id)}" title="Vorschau" aria-label="Vorschau">${I.svg("eye", 16)}</button>
                                        </div>
                                    </div>
                                </article>
                            `).join("")}
                        </div>
                    `)}
                </div>
            `;

            const searchEl = document.getElementById("fb-catalog-search");
            searchEl?.addEventListener("input", (e) => {
                this.catalogQuery = e.target.value;
                clearTimeout(this.catalogSearchTimer);
                this.catalogSearchTimer = setTimeout(() => this.loadCatalog(), 250);
            });
            document.getElementById("fb-catalog-sort")?.addEventListener("change", (e) => {
                this.catalogSort = e.target.value;
                this.loadCatalog();
            });
            container.querySelectorAll(".fb-cat-pill").forEach(btn => {
                btn.addEventListener("click", () => {
                    this.catalogCategory = btn.getAttribute("data-cat");
                    this.loadCatalog();
                });
            });

            container.querySelectorAll(".fb-cat-preview").forEach(btn => {
                btn.addEventListener("click", () => this.openCatalogPreview(btn.dataset.id));
            });
            container.querySelectorAll(".fb-cat-host").forEach(btn => {
                btn.addEventListener("click", async () => {
                    try {
                        const quiz = await Store.fetchQuizById(btn.dataset.id);
                        this.openHostSettings(quiz);
                    } catch (e) {
                        this.showToast(e.message, true);
                    }
                });
            });
            container.querySelectorAll(".fb-cat-clone").forEach(btn => {
                btn.addEventListener("click", () => this.cloneAndEdit(btn.dataset.id));
            });
        }

        async openCatalogPreview(id) {
            const dlg = document.getElementById("fastbuzz-preview-dialog");
            const body = document.getElementById("fb-preview-body");
            if (!dlg || !body) return;
            body.innerHTML = `<div class="fb-stage-loading"><div class="fb-spinner"></div><p>Lade Vorschau…</p></div>`;
            dlg.showModal();

            try {
                const quiz = await Store.fetchQuizById(id);
                const esc = Store.escapeHtml;
                const I = window.FastbuzzIcons;
                let showAnswers = false;

                const renderPreviewContent = () => {
                    body.innerHTML = `
                        <div class="fb-preview-head">
                            <div>
                                <div class="fb-quiz-card-top">
                                    <span class="fb-cat-badge">${esc(quiz.category)}</span>
                                    <span class="fb-author-badge">von ${esc(quiz.authorName)}</span>
                                </div>
                                <h2 id="fb-preview-title" style="margin: 0.4rem 0;">${esc(quiz.title)}</h2>
                                <p class="fb-muted">${esc(quiz.description || "")}</p>
                            </div>
                            <label class="fb-toggle-inline">
                                <input type="checkbox" id="fb-preview-show-ans" ${showAnswers ? "checked" : ""}>
                                <span>Lösungen einblenden</span>
                            </label>
                        </div>

                        <div class="fb-preview-q-list">
                            ${quiz.questions.map((q, idx) => `
                                <div class="fb-preview-q-item">
                                    <div class="fb-preview-q-title"><strong>${idx + 1}.</strong> ${esc(q.text)} <span class="fb-muted">(${q.timeLimit}s)</span></div>
                                    <div class="fb-preview-opts">
                                        ${q.options.map((o, oIdx) => {
                                            const meta = Store.getOptionMeta(oIdx, q.type);
                                            return `
                                                <span class="fb-preview-opt fb-inline-ic ${showAnswers && o.isCorrect ? "correct" : ""}">
                                                    <strong class="fb-preview-key">${q.type === "truefalse" ? (oIdx === 0 ? I.svg("check", 12) : I.svg("x", 12)) : meta.key}</strong>
                                                    <span>${esc(o.text)}</span>
                                                </span>
                                            `;
                                        }).join("")}
                                    </div>
                                </div>
                            `).join("")}
                        </div>

                        <div class="fb-preview-footer">
                            <button type="button" class="btn-secondary fb-btn-ic" id="fb-prev-clone-btn">${I.svg("download", 16)} <span>In meinen Space kopieren</span></button>
                            <button type="button" class="btn-primary fb-btn-ic" id="fb-prev-host-btn">${I.svg("play", 16)} <span>Direkt hosten</span></button>
                        </div>
                    `;

                    document.getElementById("fb-preview-show-ans")?.addEventListener("change", (e) => {
                        showAnswers = e.target.checked;
                        renderPreviewContent();
                    });
                    document.getElementById("fb-prev-host-btn")?.addEventListener("click", () => {
                        dlg.close();
                        this.openHostSettings(quiz);
                    });
                    document.getElementById("fb-prev-clone-btn")?.addEventListener("click", () => {
                        dlg.close();
                        this.cloneAndEdit(quiz.id);
                    });
                };
                renderPreviewContent();
            } catch (e) {
                body.innerHTML = `<p class="fb-alert-error">${Store.escapeHtml(e.message)}</p>`;
            }
        }

        async cloneAndEdit(id) {
            if (this.hasReachedQuizLimit()) {
                this.showQuizLimitToast();
                return;
            }
            try {
                const res = await Store.cloneCatalogQuiz(id);
                await this.loadLibrary();
                this.editingQuiz = Store.normalizeQuiz(JSON.parse(JSON.stringify(res.quiz)));
                this.editingIsNew = false;
                this.activeQuestionIdx = 0;
                this.selectedQuestionIndices.clear();
                this.setView("editor");
                this.showToast(
                    res.mode === "cloud"
                        ? "In dein Konto kopiert! Du kannst das Fastbuzz jetzt anpassen."
                        : "In deinen lokalen Space kopiert! Du kannst es jetzt anpassen."
                );
            } catch (e) {
                this.showToast(e.message, true);
            }
        }

        openHostSettings(quiz) {
            const err = Store.validateQuizForSaveOrPlay(quiz);
            if (err) {
                this.showToast(err, true);
                return;
            }
            this.pendingHostQuiz = quiz;
            const titleEl = document.getElementById("fb-settings-quiz-name");
            if (titleEl) titleEl.textContent = quiz.title;
            const dlg = document.getElementById("fastbuzz-host-settings-dialog");
            dlg?.showModal();
        }

        // --- EDITOR ---
        renderEditor(container) {
            if (!this.editingQuiz) {
                this.setView("library");
                return;
            }
            const quiz = this.editingQuiz;
            if (!this.isLoggedIn) {
                quiz.isPublic = false;
            }
            if (this.activeQuestionIdx >= quiz.questions.length) {
                this.activeQuestionIdx = Math.max(0, quiz.questions.length - 1);
            }
            const q = quiz.questions[this.activeQuestionIdx];
            const esc = Store.escapeHtml;
            const I = window.FastbuzzIcons;

            container.innerHTML = `
                <div class="fb-editor-wrap">
                    <div class="fb-editor-topbar">
                        <button type="button" class="btn-secondary fb-btn-ic" id="fb-ed-back-btn">${I.svg("arrow-left", 16)} <span>Zurück</span></button>
                        <div class="fb-editor-topbar-right">
                            <button type="button" class="fb-icon-tool" id="fb-ed-exp-json" title="Als JSON exportieren" aria-label="Als JSON exportieren">${I.svg("file-json", 16)}</button>
                            <button type="button" class="fb-icon-tool" id="fb-ed-exp-csv" title="Als CSV exportieren" aria-label="Als CSV exportieren">${I.svg("file-spreadsheet", 16)}</button>
                            <button type="button" class="btn-secondary fb-btn-ic" id="fb-ed-save-btn">${I.svg("save", 16)} <span>Speichern</span></button>
                            <button type="button" class="btn-primary fb-btn-ic" id="fb-ed-play-btn">${I.svg("play", 16)} <span>Hosten</span></button>
                        </div>
                    </div>

                    <details class="fb-ed-details" ${this.editingIsNew ? "open" : ""}>
                        <summary class="fb-ed-details-summary">
                            <span class="fb-inline-ic">${I.svg("edit", 16)} <strong>Quiz-Einstellungen:</strong> <span class="fb-ed-summary-title">${esc(quiz.title)}</span></span>
                            <span class="fb-ed-chevron" aria-hidden="true">${I.svg("chevron-down", 18)}</span>
                        </summary>
                        <div class="fb-editor-meta-card">
                            <div class="fb-ed-meta-grid">
                                <div>
                                    <label for="fb-ed-title">Titel</label>
                                    <input type="text" id="fb-ed-title" class="form-input" maxlength="120" value="${esc(quiz.title)}">
                                </div>
                                <div>
                                    <label for="fb-ed-category">Kategorie</label>
                                    <select id="fb-ed-category" class="form-input">
                                        ${Store.CATEGORIES.map(c => `<option value="${esc(c)}" ${quiz.category === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
                                    </select>
                                </div>
                                <div>
                                    <label for="fb-ed-tags">Tags (kommagetrennt)</label>
                                    <input type="text" id="fb-ed-tags" class="form-input" placeholder="z.B. Klasse 8, Physik" value="${esc((quiz.tags || []).join(", "))}">
                                </div>
                                <div class="fb-ed-vis-box">
                                    <label>Sichtbarkeit</label>
                                    ${this.isLoggedIn ? `
                                        <div class="fb-vis-switch-row">
                                            <button type="button" class="fb-vis-choice fb-btn-ic ${!quiz.isPublic ? "active" : ""}" id="fb-ed-vis-private">${I.svg("lock", 14)} <span>Privat</span></button>
                                            <button type="button" class="fb-vis-choice fb-btn-ic ${quiz.isPublic ? "active" : ""}" id="fb-ed-vis-public">${I.svg("globe", 14)} <span>Öffentlich</span></button>
                                        </div>
                                    ` : `
                                        <div class="fb-vis-guest-note fb-inline-ic">
                                            ${I.svg("lock", 14)} <span>Lokal — <a href="#" onclick="openLoginModal(); return false;">Anmelden</a> zum Teilen</span>
                                        </div>
                                    `}
                                </div>
                            </div>
                            <div class="fb-ed-meta-subgrid">
                                <div style="flex: 2; min-inline-size: 200px;">
                                    <label for="fb-ed-desc">Beschreibung</label>
                                    <input type="text" id="fb-ed-desc" class="form-input" maxlength="500" placeholder="Worum geht es in diesem Fastbuzz?" value="${esc(quiz.description)}">
                                </div>
                                ${(this.isLoggedIn && quiz.isPublic) ? `
                                    <div style="flex: 1; min-inline-size: 160px;">
                                        <label for="fb-ed-author">Anzeigename im Katalog</label>
                                        <input type="text" id="fb-ed-author" class="form-input" maxlength="40" placeholder="z.B. Herr Müller" value="${esc(quiz.authorName || "Community")}">
                                    </div>
                                ` : ""}
                            </div>
                        </div>
                    </details>

                    <div class="fb-editor-split">
                        <aside class="fb-editor-sidebar">
                            <div class="fb-ed-q-list" id="fb-ed-q-list">
                                ${quiz.questions.map((item, idx) => `
                                    <div class="fb-ed-q-item ${idx === this.activeQuestionIdx ? "active" : ""}" data-q-idx="${idx}">
                                        ${quiz.questions.length > 1 ? `
                                            <label class="fb-ed-q-check-wrap" title="Frage ${idx + 1} für Sammeländerung auswählen">
                                                <input type="checkbox" class="fb-ed-q-select" data-q-select="${idx}" ${this.selectedQuestionIndices.has(idx) ? "checked" : ""} aria-label="Frage ${idx + 1} auswählen">
                                            </label>
                                        ` : ""}
                                        <div class="fb-ed-q-num">${idx + 1}</div>
                                        <div class="fb-ed-q-snippet">${esc(item.text || "(Neue Frage)")}</div>
                                        <span class="fb-ed-q-time-pill" title="Zeitlimit">${item.timeLimit || 20}s</span>
                                        <div class="fb-ed-q-item-btns">
                                            <button type="button" data-q-up="${idx}" title="Nach oben" aria-label="Frage nach oben" ${idx === 0 ? "disabled" : ""}>${I.svg("arrow-up", 13)}</button>
                                            <button type="button" data-q-down="${idx}" title="Nach unten" aria-label="Frage nach unten" ${idx === quiz.questions.length - 1 ? "disabled" : ""}>${I.svg("arrow-down", 13)}</button>
                                            <button type="button" data-q-dup="${idx}" title="Duplizieren" aria-label="Frage duplizieren">${I.svg("copy", 13)}</button>
                                            <button type="button" data-q-del="${idx}" title="Löschen" aria-label="Frage löschen" ${quiz.questions.length <= 1 ? "disabled" : ""}>${I.svg("x", 13)}</button>
                                        </div>
                                    </div>
                                `).join("")}
                            </div>
                            <div class="fb-ed-add-q-bar">
                                <button type="button" class="btn-primary fb-btn-ic" id="fb-ed-add-single" style="inline-size: 100%; justify-content: center;">${I.svg("plus", 16)} <span>Frage</span></button>
                                <div class="fb-ed-add-types">
                                    <button type="button" class="btn-secondary" id="fb-ed-add-tf">Wahr/Falsch</button>
                                    <button type="button" class="btn-secondary" id="fb-ed-add-multi">Mehrfach</button>
                                    <button type="button" class="btn-secondary" id="fb-ed-add-poll">Umfrage</button>
                                </div>
                            </div>
                            ${quiz.questions.length > 1 ? `
                                <div class="fb-ed-bulk-box">
                                    <div class="fb-ed-bulk-head">
                                        <span class="fb-inline-ic">${I.svg("clock", 14)} <strong>Timer-Vorlage</strong></span>
                                        <div class="fb-ed-bulk-sel-btns">
                                            <button type="button" class="fb-link-btn" id="fb-ed-sel-all">Alle</button>
                                            <span>·</span>
                                            <button type="button" class="fb-link-btn" id="fb-ed-sel-none">Keine</button>
                                        </div>
                                    </div>
                                    <div class="fb-ed-bulk-row">
                                        <select id="fb-ed-bulk-time" class="form-input" aria-label="Zeitlimit für mehrere oder alle Fragen">
                                            ${Store.TIME_LIMITS.map(sec => `<option value="${sec}" ${q.timeLimit === sec ? "selected" : ""}>${sec} Sek.</option>`).join("")}
                                        </select>
                                        <button type="button" class="btn-secondary fb-btn-ic" id="fb-ed-apply-bulk-time">
                                            ${this.selectedQuestionIndices.size > 0
                                                ? `<span>Für ${this.selectedQuestionIndices.size} gewählte</span>`
                                                : `<span>Für alle (${quiz.questions.length})</span>`
                                            }
                                        </button>
                                    </div>
                                </div>
                            ` : ""}
                        </aside>

                        <div class="fb-editor-main">
                            <div class="fb-ed-q-settings">
                                <div>
                                    <label for="fb-q-type">Fragetyp</label>
                                    <select id="fb-q-type" class="form-input">
                                        ${Store.QUESTION_TYPES.map(t => `<option value="${t.value}" ${q.type === t.value ? "selected" : ""}>${esc(t.label)}</option>`).join("")}
                                    </select>
                                </div>
                                <div>
                                    <label for="fb-q-time">Zeitlimit</label>
                                    <div class="fb-ed-time-inline">
                                        <select id="fb-q-time" class="form-input">
                                            ${Store.TIME_LIMITS.map(sec => `<option value="${sec}" ${q.timeLimit === sec ? "selected" : ""}>${sec} Sekunden</option>`).join("")}
                                        </select>
                                        ${quiz.questions.length > 1 ? `<button type="button" class="btn-secondary fb-ed-time-all-btn" id="fb-q-time-apply-all" title="Dieses Zeitlimit für alle ${quiz.questions.length} Fragen übernehmen">Auf alle</button>` : ""}
                                    </div>
                                </div>
                                <div>
                                    <label for="fb-q-points">Punkte</label>
                                    <select id="fb-q-points" class="form-input" ${q.type === "poll" ? "disabled" : ""}>
                                        ${Store.POINT_MODES.map(p => `<option value="${p.value}" ${q.points === p.value ? "selected" : ""}>${esc(p.label)}</option>`).join("")}
                                    </select>
                                </div>
                            </div>

                            <div class="fb-ed-q-prompt">
                                <label for="fb-q-text">Frage ${this.activeQuestionIdx + 1}</label>
                                <textarea id="fb-q-text" class="form-input fb-q-textarea" maxlength="400" rows="2" placeholder="Gib hier deine Frage ein…">${esc(q.text)}</textarea>
                            </div>

                            <div class="fb-ed-image-row">
                                <input type="url" id="fb-q-img-url" class="form-input" placeholder="Optionale Bild-URL (https://...)" value="${q.image && !q.image.startsWith("data:") ? esc(q.image) : ""}">
                                <label class="btn-secondary fb-btn-ic fb-upload-label">
                                    ${I.svg("image", 16)} <span>Bild wählen</span>
                                    <input type="file" id="fb-q-img-file" accept="image/*" style="display: none;">
                                </label>
                                ${q.image ? `<button type="button" class="btn-secondary fb-btn-ic fb-danger-btn" id="fb-q-img-remove">${I.svg("trash", 15)} <span>Entfernen</span></button>` : ""}
                            </div>
                            ${q.image ? `<div class="fb-ed-img-preview"><img src="${esc(q.image)}" alt="Vorschau"></div>` : ""}

                            <div class="fb-ed-options-header">
                                <span>Antwortmöglichkeiten ${q.type === "poll" ? "(Umfrage — alle gültig)" : "(Richtige markieren)"}</span>
                                ${q.type !== "truefalse" ? `
                                    <div class="fb-ed-opt-count-btns">
                                        ${q.options.length < 4 ? `<button type="button" class="btn-secondary fb-btn-ic" id="fb-ed-add-opt">${I.svg("plus", 14)} <span>Option</span></button>` : ""}
                                        ${q.options.length > 2 ? `<button type="button" class="btn-secondary fb-btn-ic" id="fb-ed-rem-opt">${I.svg("minus", 14)} <span>Option</span></button>` : ""}
                                    </div>
                                ` : ""}
                            </div>

                            <div class="fb-ed-options-grid ${q.options.length <= 2 ? "fb-options-two" : ""}">
                                ${q.options.map((opt, oIdx) => {
                                    const meta = Store.getOptionMeta(oIdx, q.type);
                                    const isCorrectMarked = q.type !== "poll" && opt.isCorrect;
                                    return `
                                        <div class="fb-ed-option-card ${meta.colorClass} ${isCorrectMarked ? "fb-ed-option-correct" : ""}">
                                            ${I.renderOptionBadge(oIdx, q.type, 16)}
                                            <input type="text" class="fb-ed-opt-input" data-opt-text="${oIdx}" maxlength="160" placeholder="${q.type === "truefalse" ? meta.label : `Antwort ${meta.key}`}" value="${esc(opt.text)}">
                                            ${q.type !== "poll" ? `
                                                <label class="fb-ed-correct-toggle" title="Als richtig markieren">
                                                    <input type="${q.type === "multi" ? "checkbox" : "radio"}" name="fb-ed-correct-radio" data-opt-correct="${oIdx}" ${opt.isCorrect ? "checked" : ""}>
                                                    <span class="fb-ed-check-pill" aria-hidden="true">${I.svg("check", 15)}</span>
                                                </label>
                                            ` : ""}
                                        </div>
                                    `;
                                }).join("")}
                            </div>

                            <div class="fb-ed-explanation">
                                <label for="fb-q-expl">Optionale Erklärung (wird nach der Auflösung angezeigt)</label>
                                <input type="text" id="fb-q-expl" class="form-input" maxlength="500" placeholder="Kurze Begründung oder Merksatz…" value="${esc(q.explanation || "")}">
                            </div>
                        </div>
                    </div>
                </div>
            `;

            this.bindEditorEvents();
        }

        bindEditorEvents() {
            const quiz = this.editingQuiz;
            const q = quiz.questions[this.activeQuestionIdx];

            document.getElementById("fb-ed-back-btn")?.addEventListener("click", async () => {
                this.editingQuiz = null;
                this.selectedQuestionIndices.clear();
                await this.loadLibrary();
                this.setView("library");
            });

            document.getElementById("fb-ed-title")?.addEventListener("input", (e) => {
                quiz.title = e.target.value;
                const sumTitle = document.querySelector(".fb-ed-summary-title");
                if (sumTitle) sumTitle.textContent = quiz.title || "Unbenannt";
            });
            document.getElementById("fb-ed-desc")?.addEventListener("input", (e) => { quiz.description = e.target.value; });
            document.getElementById("fb-ed-category")?.addEventListener("change", (e) => { quiz.category = e.target.value; });
            document.getElementById("fb-ed-tags")?.addEventListener("input", (e) => {
                quiz.tags = e.target.value.split(",").map(s => s.trim()).filter(Boolean).slice(0, 8);
            });
            document.getElementById("fb-ed-author")?.addEventListener("input", (e) => { quiz.authorName = e.target.value; });

            document.getElementById("fb-ed-vis-private")?.addEventListener("click", () => {
                quiz.isPublic = false;
                this.renderBody();
            });
            document.getElementById("fb-ed-vis-public")?.addEventListener("click", () => {
                if (!this.isLoggedIn) {
                    this.showToast("Bitte melde dich an, um Fastbuzzes im öffentlichen Katalog zu teilen.", true);
                    return;
                }
                quiz.isPublic = true;
                this.renderBody();
            });

            // Question list controls
            document.querySelectorAll("[data-q-idx]").forEach(el => {
                el.addEventListener("click", (e) => {
                    if (e.target.closest("button") || e.target.closest("label") || e.target.closest("input")) return;
                    this.activeQuestionIdx = Number(el.getAttribute("data-q-idx"));
                    this.renderBody();
                });
            });
            document.querySelectorAll("[data-q-select]").forEach(chk => {
                chk.addEventListener("change", () => {
                    const idx = Number(chk.getAttribute("data-q-select"));
                    if (chk.checked) this.selectedQuestionIndices.add(idx);
                    else this.selectedQuestionIndices.delete(idx);
                    const applyBtn = document.getElementById("fb-ed-apply-bulk-time");
                    if (applyBtn) {
                        const cnt = this.selectedQuestionIndices.size;
                        applyBtn.innerHTML = cnt > 0
                            ? `<span>Für ${cnt} gewählte</span>`
                            : `<span>Für alle (${quiz.questions.length})</span>`;
                    }
                });
            });
            document.getElementById("fb-ed-sel-all")?.addEventListener("click", () => {
                this.selectedQuestionIndices = new Set(quiz.questions.map((_, i) => i));
                this.renderBody();
            });
            document.getElementById("fb-ed-sel-none")?.addEventListener("click", () => {
                this.selectedQuestionIndices.clear();
                this.renderBody();
            });
            document.getElementById("fb-ed-apply-bulk-time")?.addEventListener("click", () => {
                const bulkSelect = document.getElementById("fb-ed-bulk-time");
                const sec = Number(bulkSelect?.value || q.timeLimit || 20);
                const targets = this.selectedQuestionIndices.size > 0
                    ? Array.from(this.selectedQuestionIndices).filter(i => quiz.questions[i])
                    : quiz.questions.map((_, i) => i);
                targets.forEach(i => { quiz.questions[i].timeLimit = sec; });
                this.renderBody();
                this.showToast(`Zeitlimit (${sec} Sek.) für ${targets.length} Frage${targets.length === 1 ? "" : "n"} übernommen.`);
            });
            document.querySelectorAll("[data-q-up]").forEach(btn => {
                btn.addEventListener("click", () => {
                    const idx = Number(btn.getAttribute("data-q-up"));
                    if (idx <= 0) return;
                    [quiz.questions[idx - 1], quiz.questions[idx]] = [quiz.questions[idx], quiz.questions[idx - 1]];
                    this.activeQuestionIdx = idx - 1;
                    this.selectedQuestionIndices.clear();
                    this.renderBody();
                });
            });
            document.querySelectorAll("[data-q-down]").forEach(btn => {
                btn.addEventListener("click", () => {
                    const idx = Number(btn.getAttribute("data-q-down"));
                    if (idx >= quiz.questions.length - 1) return;
                    [quiz.questions[idx + 1], quiz.questions[idx]] = [quiz.questions[idx], quiz.questions[idx + 1]];
                    this.activeQuestionIdx = idx + 1;
                    this.selectedQuestionIndices.clear();
                    this.renderBody();
                });
            });
            document.querySelectorAll("[data-q-dup]").forEach(btn => {
                btn.addEventListener("click", () => {
                    const idx = Number(btn.getAttribute("data-q-dup"));
                    const copy = Store.normalizeQuestion(JSON.parse(JSON.stringify(quiz.questions[idx])), quiz.questions.length);
                    copy.id = Store.generateId("q");
                    quiz.questions.splice(idx + 1, 0, copy);
                    this.activeQuestionIdx = idx + 1;
                    this.selectedQuestionIndices.clear();
                    this.renderBody();
                });
            });
            document.querySelectorAll("[data-q-del]").forEach(btn => {
                btn.addEventListener("click", () => {
                    if (quiz.questions.length <= 1) return;
                    const idx = Number(btn.getAttribute("data-q-del"));
                    quiz.questions.splice(idx, 1);
                    this.activeQuestionIdx = Math.max(0, Math.min(this.activeQuestionIdx, quiz.questions.length - 1));
                    this.selectedQuestionIndices.clear();
                    this.renderBody();
                });
            });

            const addQuestionType = (type) => {
                if (quiz.questions.length >= 100) {
                    this.showToast("Maximal 100 Fragen möglich.", true);
                    return;
                }
                quiz.questions.push(Store.createEmptyQuestion(type));
                this.activeQuestionIdx = quiz.questions.length - 1;
                this.renderBody();
            };
            document.getElementById("fb-ed-add-single")?.addEventListener("click", () => addQuestionType("single"));
            document.getElementById("fb-ed-add-tf")?.addEventListener("click", () => addQuestionType("truefalse"));
            document.getElementById("fb-ed-add-multi")?.addEventListener("click", () => addQuestionType("multi"));
            document.getElementById("fb-ed-add-poll")?.addEventListener("click", () => addQuestionType("poll"));

            // Active Question controls
            document.getElementById("fb-q-type")?.addEventListener("change", (e) => {
                const newType = e.target.value;
                q.type = newType;
                if (newType === "truefalse") {
                    q.options = [
                        { text: "Wahr", isCorrect: true },
                        { text: "Falsch", isCorrect: false }
                    ];
                } else {
                    while (q.options.length < 4) {
                        q.options.push({ text: "", isCorrect: false });
                    }
                    if (newType === "poll") {
                        q.points = "none";
                        q.options.forEach(o => { o.isCorrect = false; });
                    } else if (!q.options.some(o => o.isCorrect)) {
                        q.options[0].isCorrect = true;
                    }
                }
                this.renderBody();
            });

            document.getElementById("fb-q-time")?.addEventListener("change", (e) => {
                q.timeLimit = Number(e.target.value);
                const pill = document.querySelector(`[data-q-idx="${this.activeQuestionIdx}"] .fb-ed-q-time-pill`);
                if (pill) pill.textContent = `${q.timeLimit}s`;
            });
            document.getElementById("fb-q-time-apply-all")?.addEventListener("click", () => {
                const sec = Number(document.getElementById("fb-q-time")?.value || q.timeLimit || 20);
                quiz.questions.forEach(item => { item.timeLimit = sec; });
                this.renderBody();
                this.showToast(`Zeitlimit (${sec} Sek.) auf alle ${quiz.questions.length} Fragen angewendet.`);
            });
            document.getElementById("fb-q-points")?.addEventListener("change", (e) => { q.points = e.target.value; });
            document.getElementById("fb-q-text")?.addEventListener("input", (e) => {
                q.text = e.target.value;
                const snippet = document.querySelector(`[data-q-idx="${this.activeQuestionIdx}"] .fb-ed-q-snippet`);
                if (snippet) snippet.textContent = q.text || "(Neue Frage)";
            });
            document.getElementById("fb-q-expl")?.addEventListener("input", (e) => { q.explanation = e.target.value; });

            document.getElementById("fb-q-img-url")?.addEventListener("change", (e) => {
                q.image = Store.sanitizeImageUrl(e.target.value);
                this.renderBody();
            });
            document.getElementById("fb-q-img-file")?.addEventListener("change", async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                    q.image = await Store.compressImageFile(file);
                    this.renderBody();
                } catch (err) {
                    this.showToast(err.message, true);
                }
            });
            document.getElementById("fb-q-img-remove")?.addEventListener("click", () => {
                q.image = "";
                this.renderBody();
            });

            document.getElementById("fb-ed-add-opt")?.addEventListener("click", () => {
                if (q.options.length < 4) {
                    q.options.push({ text: "", isCorrect: false });
                    this.renderBody();
                }
            });
            document.getElementById("fb-ed-rem-opt")?.addEventListener("click", () => {
                if (q.options.length > 2) {
                    q.options.pop();
                    if (q.type !== "poll" && !q.options.some(o => o.isCorrect)) {
                        q.options[0].isCorrect = true;
                    }
                    this.renderBody();
                }
            });

            document.querySelectorAll("[data-opt-text]").forEach(inp => {
                inp.addEventListener("input", () => {
                    const idx = Number(inp.getAttribute("data-opt-text"));
                    if (q.options[idx]) q.options[idx].text = inp.value;
                });
            });

            document.querySelectorAll("[data-opt-correct]").forEach(chk => {
                chk.addEventListener("change", () => {
                    const idx = Number(chk.getAttribute("data-opt-correct"));
                    if (q.type === "multi") {
                        q.options[idx].isCorrect = chk.checked;
                    } else {
                        q.options.forEach((o, i) => { o.isCorrect = i === idx; });
                    }
                    document.querySelectorAll(".fb-ed-option-card").forEach((card, cardIdx) => {
                        card.classList.toggle("fb-ed-option-correct", Boolean(q.options[cardIdx]?.isCorrect));
                    });
                });
            });

            document.getElementById("fb-ed-exp-json")?.addEventListener("click", () => Store.exportQuizAsJSON(quiz));
            document.getElementById("fb-ed-exp-csv")?.addEventListener("click", () => Store.exportQuizAsCSV(quiz));

            document.getElementById("fb-ed-save-btn")?.addEventListener("click", async () => {
                const err = Store.validateQuizForSaveOrPlay(quiz);
                if (err) {
                    this.showToast(err, true);
                    return;
                }
                const saved = await this.saveQuizDirect(quiz, this.editingIsNew);
                if (saved) {
                    this.editingQuiz = saved;
                    this.editingIsNew = false;
                    this.showToast("Fastbuzz gespeichert!");
                }
            });

            document.getElementById("fb-ed-play-btn")?.addEventListener("click", async () => {
                const err = Store.validateQuizForSaveOrPlay(quiz);
                if (err) {
                    this.showToast(err, true);
                    return;
                }
                const saved = await this.saveQuizDirect(quiz, this.editingIsNew);
                if (saved) {
                    this.editingQuiz = saved;
                    this.editingIsNew = false;
                    this.openHostSettings(saved);
                }
            });
        }

        async saveQuizDirect(quiz, isNew = false) {
            this.syncAuthFromGlobal();
            if (!this.isLoggedIn) {
                quiz.isPublic = false;
            }
            if (isNew && this.hasReachedQuizLimit()) {
                this.showQuizLimitToast();
                return null;
            }
            try {
                let saved;
                if (this.isLoggedIn) {
                    saved = await Store.saveCloudQuiz(quiz, isNew);
                } else {
                    saved = Store.saveLocalQuiz(quiz);
                }
                await this.loadLibrary();
                return saved;
            } catch (e) {
                this.showToast(e.message, true);
                return null;
            }
        }

        openImportDialog() {
            const dlg = document.getElementById("fastbuzz-import-dialog");
            if (!dlg) return;
            const textArea = document.getElementById("fb-import-paste");
            if (textArea) textArea.value = "";
            dlg.showModal();
        }

        async handleImportFile(file) {
            try {
                const text = await file.text();
                await this.importFromText(text, file.name);
            } catch (e) {
                this.showToast(e.message || "Import fehlgeschlagen.", true);
            }
        }

        async importFromText(text, filename = "import.json") {
            if (this.hasReachedQuizLimit()) {
                this.showQuizLimitToast();
                return;
            }
            const imported = Store.parseImportedText(text, filename);
            let count = 0;
            for (const item of imported) {
                if (this.hasReachedQuizLimit()) {
                    this.showQuizLimitToast();
                    break;
                }
                const saved = await this.saveQuizDirect(item, true);
                if (saved) count++;
            }
            if (count > 0) {
                this.showToast(`${count} Fastbuzz(es) erfolgreich importiert!`);
                document.getElementById("fastbuzz-import-dialog")?.close();
                if (this.view !== "library") this.setView("library");
            }
        }
    }

    function extractFastbuzzPinFromUrl() {
        try {
            const searchParams = new URLSearchParams(window.location.search || "");
            let raw = searchParams.get("fastbuzz") || searchParams.get("pin") || searchParams.get("code") || searchParams.get("fb") || "";
            if (!raw && window.location.hash) {
                const h = window.location.hash.replace(/^#\/?\??/, "");
                const hashParams = new URLSearchParams(h);
                raw = hashParams.get("fastbuzz") || hashParams.get("pin") || hashParams.get("code") || hashParams.get("fb") || "";
            }
            const clean = String(raw).replace(/\D/g, "");
            return /^\d{6}$/.test(clean) ? clean : "";
        } catch {
            return "";
        }
    }

    const app = new FastbuzzApp();
    window.fastbuzzApp = app;

    const handleDeepLink = () => {
        const pin = extractFastbuzzPinFromUrl();
        if (!pin) return;
        const fastbuzzSectionActive = document.getElementById("fastbuzz-section")?.classList.contains("active");
        if (!fastbuzzSectionActive || app.view !== "player" || app.playerCtrl?.pin !== pin) {
            app.openJoinWithPin(pin);
        }
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", handleDeepLink);
    } else {
        setTimeout(handleDeepLink, 0);
    }
    window.addEventListener("hashchange", handleDeepLink);
    window.addEventListener("pageshow", handleDeepLink);
})();

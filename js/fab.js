// js/fab.js — Einheitliches Mobile-First Floating Action Button (FAB) System
// Steuert den kontextsensitiven „+“-Button unten rechts für alle unterstützten Tools.
(function (root) {
    'use strict';

    let currentMode = 'launchpad';
    let menuOpen = false;

    const PLUS_SVG = '<svg viewBox="0 0 24 24" width="24" height="24" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>';

    function getRoot() {
        return document.getElementById('ltb-fab-root');
    }

    function getFastbuzzViewState() {
        const fbApp = root.fastbuzzApp;
        if (!fbApp) return 'none';
        if (fbApp.view === 'library') return 'library';
        if (fbApp.view === 'editor') return 'editor';
        if (document.body.classList.contains('fastbuzz-fullscreen')) return 'none';
        return 'none';
    }

    function getConfigForMode(mode) {
        if (document.body.classList.contains('zuordnung-share-mode')) return null;

        switch (mode) {
            case 'zuordnungen': {
                const subMode = root.zuordnungenTool?.getFabMode?.() || 'overview';
                if (subMode === 'detail') {
                    return {
                        label: 'Neuer Eintrag',
                        onClick: () => root.zuordnungenTool?.openAddItemModal?.()
                    };
                }
                return {
                    label: 'Neue Liste',
                    onClick: () => root.zuordnungenTool?.openCreateModal?.()
                };
            }
            case 'mindmap':
                return {
                    label: 'Neuer Knoten',
                    onClick: () => {
                        if (typeof root.createNewNodeCenter === 'function') root.createNewNodeCenter();
                    }
                };
            case 'kanban':
                return {
                    label: 'Neue Karte',
                    onClick: () => {
                        if (typeof root.addKanbanCard === 'function') root.addKanbanCard();
                    }
                };
            case 'flashcards':
                return {
                    label: 'Neue Karte',
                    onClick: () => {
                        if (typeof root.toggleFlashcardMode === 'function') root.toggleFlashcardMode('edit');
                        setTimeout(() => {
                            const inp = document.getElementById('fc-input-term');
                            if (inp) {
                                inp.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                inp.focus();
                            }
                        }, 60);
                    }
                };
            case 'fastbuzz': {
                const view = getFastbuzzViewState();
                if (view === 'library') {
                    return {
                        label: 'Neues Quiz',
                        onClick: () => {
                            document.getElementById('fb-btn-new-quiz')?.click();
                        }
                    };
                }
                if (view === 'editor') {
                    return {
                        label: 'Frage hinzufügen',
                        items: [
                            { label: 'Quiz-Frage', onClick: () => document.getElementById('fb-ed-add-single')?.click() },
                            { label: 'Wahr / Falsch', onClick: () => document.getElementById('fb-ed-add-tf')?.click() },
                            { label: 'Mehrfachauswahl', onClick: () => document.getElementById('fb-ed-add-multi')?.click() },
                            { label: 'Umfrage', onClick: () => document.getElementById('fb-ed-add-poll')?.click() }
                        ]
                    };
                }
                return null;
            }
            case 'digiboard':
                return {
                    label: 'Widget hinzufügen',
                    items: [
                        { label: 'Zufallsname', onClick: () => root.digiboardApp?.manager?.addWidget('random-name') },
                        { label: 'Würfel', onClick: () => root.digiboardApp?.manager?.addWidget('dice') },
                        { label: 'Zeichnen', onClick: () => root.digiboardApp?.manager?.addWidget('drawing') },
                        { label: 'Text', onClick: () => root.digiboardApp?.manager?.addWidget('text') },
                        { label: 'Symbol', onClick: () => root.digiboardApp?.manager?.addWidget('symbol') },
                        { label: 'Ampel', onClick: () => root.digiboardApp?.manager?.addWidget('traffic-light') },
                        { label: 'Timer', onClick: () => root.digiboardApp?.manager?.addWidget('timer') },
                        { label: 'Uhr', onClick: () => root.digiboardApp?.manager?.addWidget('clock') }
                    ]
                };
            case 'wheel':
                return {
                    label: 'Hinzufügen',
                    items: [
                        {
                            label: 'Eintrag hinzufügen',
                            onClick: () => {
                                root.wheelTool?.setMobileTab?.('entries');
                                root.wheelTool?.setDesktopTab?.('entries');
                                setTimeout(() => {
                                    const ta = document.getElementById('wheel-entries-textarea');
                                    if (ta) {
                                        ta.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                        ta.focus();
                                    }
                                }, 60);
                            }
                        },
                        {
                            label: 'Neues Drehrad',
                            onClick: () => root.wheelTool?.createNewWheel?.()
                        }
                    ]
                };
            case 'shortener':
                return {
                    label: 'Neuer Kurzlink',
                    onClick: () => {
                        const inp = document.getElementById('shortener-target-input');
                        if (inp) {
                            inp.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            inp.focus();
                        }
                    }
                };
            default:
                return null;
        }
    }

    function closeMenu() {
        menuOpen = false;
        const rootEl = getRoot();
        if (!rootEl) return;
        const menu = rootEl.querySelector('.ltb-fab-menu');
        const btn = rootEl.querySelector('.ltb-fab');
        if (menu) menu.classList.remove('open');
        if (btn) {
            btn.classList.remove('open');
            btn.setAttribute('aria-expanded', 'false');
        }
    }

    function render() {
        const rootEl = getRoot();
        if (!rootEl) return;
        const cfg = getConfigForMode(currentMode);

        if (!cfg) {
            menuOpen = false;
            rootEl.innerHTML = '';
            rootEl.style.display = 'none';
            return;
        }

        rootEl.style.display = 'flex';
        rootEl.innerHTML = '';

        if (Array.isArray(cfg.items) && cfg.items.length > 0) {
            const menu = document.createElement('div');
            menu.className = 'ltb-fab-menu' + (menuOpen ? ' open' : '');
            menu.setAttribute('role', 'menu');

            cfg.items.forEach(item => {
                const actionBtn = document.createElement('button');
                actionBtn.type = 'button';
                actionBtn.className = 'ltb-fab-action';
                actionBtn.setAttribute('role', 'menuitem');
                actionBtn.textContent = item.label;
                actionBtn.addEventListener('click', () => {
                    closeMenu();
                    if (typeof item.onClick === 'function') item.onClick();
                });
                menu.appendChild(actionBtn);
            });
            rootEl.appendChild(menu);

            const mainBtn = document.createElement('button');
            mainBtn.type = 'button';
            mainBtn.className = 'ltb-fab' + (menuOpen ? ' open' : '');
            mainBtn.setAttribute('aria-label', cfg.label);
            mainBtn.setAttribute('aria-haspopup', 'menu');
            mainBtn.setAttribute('aria-expanded', String(menuOpen));
            mainBtn.title = cfg.label;
            mainBtn.innerHTML = PLUS_SVG;
            mainBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                menuOpen = !menuOpen;
                menu.classList.toggle('open', menuOpen);
                mainBtn.classList.toggle('open', menuOpen);
                mainBtn.setAttribute('aria-expanded', String(menuOpen));
            });
            rootEl.appendChild(mainBtn);
        } else {
            const mainBtn = document.createElement('button');
            mainBtn.type = 'button';
            mainBtn.className = 'ltb-fab';
            mainBtn.setAttribute('aria-label', cfg.label);
            mainBtn.title = cfg.label;
            mainBtn.innerHTML = PLUS_SVG;
            mainBtn.addEventListener('click', () => {
                if (typeof cfg.onClick === 'function') cfg.onClick();
            });
            rootEl.appendChild(mainBtn);
        }
    }

    function updateForMode(mode) {
        currentMode = mode || 'launchpad';
        menuOpen = false;
        render();
    }

    function refresh() {
        render();
    }

    if (typeof document !== 'undefined') {
        document.addEventListener('click', (e) => {
            if (!menuOpen) return;
            const rootEl = getRoot();
            if (rootEl && !rootEl.contains(e.target)) {
                closeMenu();
            }
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && menuOpen) {
                closeMenu();
            }
        });
    }

    root.LTBFab = {
        updateForMode,
        refresh,
        closeMenu
    };
})(typeof globalThis !== 'undefined' ? globalThis : window);

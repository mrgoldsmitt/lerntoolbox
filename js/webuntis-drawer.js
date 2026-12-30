// js/webuntis-drawer.js
// Reproduces WebUntis Toolbox's responsive sidebar & mobile/tablet edge-swipe drawer
// across all Lerntoolbox themes.

(function () {
    'use strict';

    const DRAWER_MEDIA_QUERY = '(max-width: 1023.98px)';
    const EDGE_ZONE_PX = 36;
    const STRICT_EDGE_PX = 16;
    const LOCK_DISTANCE_PX = 8;
    const DIRECTION_RATIO = 1.15;
    const OPEN_THRESHOLD = 0.35;
    const CLOSE_THRESHOLD = 0.65;
    const FLICK_VELOCITY = 0.35; // px/ms
    const SNAP_DURATION_MS = 280;
    const SNAP_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

    let isDrawerOpen = false;
    let snapping = false;
    let expectedOpen = null;
    let snapTimer = null;
    let snapCleanup = null;
    let lastDragEndTime = 0;
    let wasOpen = false;
    let initialized = false;

    const drag = {
        active: false,
        isDragging: false,
        caughtMidSnap: false,
        touchId: null,
        mode: 'open',
        startX: 0,
        startY: 0,
        lastX: 0,
        lastTime: 0,
        velocityX: 0,
        hasVelocitySample: false,
        sidebarWidth: 280,
        initialProgress: 0,
        currentProgress: 0
    };

    function getElements() {
        return {
            sidebar: document.getElementById('sidebar'),
            overlay: document.getElementById('wut-sidebar-overlay'),
            mainEl: document.querySelector('.main-content'),
            toggleBtn: document.getElementById('sidebar-toggle-btn')
        };
    }

    function isActive() {
        return !document.body.classList.contains('fastbuzz-fullscreen');
    }

    function isDrawerMode() {
        if (typeof window.matchMedia !== 'function') return false;
        return window.matchMedia(DRAWER_MEDIA_QUERY).matches;
    }

    function prefersReducedMotion() {
        if (typeof window.matchMedia !== 'function') return false;
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    function toElement(target) {
        if (!target) return null;
        if (typeof Element !== 'undefined' && target instanceof Element) return target;
        return target.parentElement || null;
    }

    function hasScrolledHorizontalAncestor(target) {
        let el = toElement(target);
        while (el && el !== document.body && el !== document.documentElement) {
            if (el.scrollWidth > el.clientWidth + 2 && el.scrollLeft > 0) {
                const overflowX = window.getComputedStyle(el).overflowX;
                if (overflowX === 'auto' || overflowX === 'scroll') {
                    return true;
                }
            }
            el = el.parentElement;
        }
        return false;
    }

    function isBlockedByOpenOverlay(target) {
        if (document.querySelector('dialog[open]')) return true;

        const openModal = Array.from(document.querySelectorAll('.modal-overlay')).some(
            (el) => window.getComputedStyle(el).display !== 'none'
        );
        if (openModal) return true;

        const openContextMenu = Array.from(document.querySelectorAll('.context-menu, .burger-dropdown')).some(
            (el) => window.getComputedStyle(el).display !== 'none'
        );
        if (openContextMenu) return true;

        const { sidebar } = getElements();
        const el = toElement(target);
        if (el && !(sidebar && sidebar.contains(el))) {
            if (el.closest('[role="dialog"], [aria-modal="true"], .modal-overlay, input[type="range"], .signature-pad-container, #excuse-signature, [data-no-drawer-swipe="true"]')) {
                return true;
            }
        }
        return false;
    }

    function clearSnapTimer() {
        if (snapTimer !== null) {
            window.clearTimeout(snapTimer);
            snapTimer = null;
        }
        if (snapCleanup) {
            snapCleanup();
            snapCleanup = null;
        }
    }

    function resetDrawerStyles() {
        clearSnapTimer();
        snapping = false;
        expectedOpen = null;

        const { sidebar, overlay } = getElements();
        if (sidebar) {
            sidebar.classList.remove('is-dragging', 'is-snapping');
            sidebar.style.transition = '';
            sidebar.style.transform = '';
            sidebar.style.pointerEvents = '';
        }

        if (overlay) {
            overlay.classList.remove('is-dragging', 'is-snapping');
            overlay.style.transition = '';
            overlay.style.opacity = '';
            overlay.style.visibility = '';
            overlay.style.pointerEvents = '';
            overlay.style.removeProperty('--drawer-backdrop');
        }
    }

    function applyDragProgress(progress, sidebarWidth) {
        const p = Math.max(0, Math.min(1, progress));
        const translateX = (p - 1) * sidebarWidth;

        const { sidebar, overlay } = getElements();
        if (sidebar) {
            sidebar.style.transform = `translate3d(${translateX.toFixed(1)}px, 0, 0)`;
        }

        if (overlay) {
            overlay.style.setProperty('--drawer-backdrop', p.toFixed(4));
            overlay.style.opacity = p.toFixed(4);
        }
    }

    function updateAccessibilityState() {
        const { sidebar, overlay, mainEl, toggleBtn } = getElements();
        if (!sidebar) return;

        if (!isActive()) {
            sidebar.removeAttribute('role');
            sidebar.removeAttribute('aria-modal');
            if (mainEl) mainEl.inert = false;
            if (toggleBtn) {
                toggleBtn.removeAttribute('aria-expanded');
                toggleBtn.title = 'Seitenleiste umschalten';
                toggleBtn.setAttribute('aria-label', 'Seitenleiste umschalten');
            }
            return;
        }

        const drawerMode = isDrawerMode();
        if (drawerMode) {
            sidebar.classList.toggle('open', isDrawerOpen);
            if (overlay) overlay.classList.toggle('open', isDrawerOpen);

            if (isDrawerOpen) {
                sidebar.setAttribute('role', 'dialog');
                sidebar.setAttribute('aria-modal', 'true');
            } else {
                sidebar.removeAttribute('role');
                sidebar.removeAttribute('aria-modal');
            }

            if (mainEl) {
                mainEl.inert = isDrawerOpen;
            }

            if (toggleBtn) {
                toggleBtn.setAttribute('aria-expanded', String(isDrawerOpen));
                const label = isDrawerOpen ? 'Seitenleiste einklappen' : 'Seitenleiste ausklappen';
                toggleBtn.title = label;
                toggleBtn.setAttribute('aria-label', label);
            }

            if (wasOpen && !isDrawerOpen && document.activeElement && sidebar.contains(document.activeElement)) {
                toggleBtn?.focus?.();
            }
        } else {
            sidebar.classList.remove('open');
            if (overlay) overlay.classList.remove('open');
            sidebar.removeAttribute('role');
            sidebar.removeAttribute('aria-modal');
            if (mainEl) mainEl.inert = false;

            const isExpanded = !document.body.classList.contains('sidebar-collapsed');
            if (toggleBtn) {
                toggleBtn.setAttribute('aria-expanded', String(isExpanded));
                const label = isExpanded ? 'Seitenleiste einklappen' : 'Seitenleiste ausklappen';
                toggleBtn.title = label;
                toggleBtn.setAttribute('aria-label', label);
            }
        }

        wasOpen = isDrawerOpen;
    }

    function setDrawerOpen(nextOpen, { keepSnap = false } = {}) {
        const target = Boolean(nextOpen);
        isDrawerOpen = target;

        if (!keepSnap && !drag.active && !(snapping && expectedOpen === target)) {
            resetDrawerStyles();
        }
        updateAccessibilityState();
    }

    function open() {
        if (!isActive()) return;
        if (isDrawerMode()) {
            setDrawerOpen(true);
        } else {
            document.body.classList.remove('sidebar-collapsed');
            updateAccessibilityState();
        }
    }

    function close() {
        if (!isActive()) return;
        if (isDrawerMode()) {
            setDrawerOpen(false);
        } else {
            document.body.classList.add('sidebar-collapsed');
            updateAccessibilityState();
        }
    }

    function toggle() {
        if (!isActive()) return;
        if (isDrawerMode()) {
            setDrawerOpen(!isDrawerOpen);
        } else {
            document.body.classList.toggle('sidebar-collapsed');
            updateAccessibilityState();
        }
    }

    function syncLayout(options = {}) {
        const preserveOpen = Boolean(options && options.preserveOpen);
        drag.active = false;
        drag.isDragging = false;
        drag.caughtMidSnap = false;
        drag.touchId = null;
        resetDrawerStyles();

        if (!isActive()) {
            deactivate();
            return;
        }

        if (isDrawerMode() && !preserveOpen) {
            isDrawerOpen = false;
        }
        updateAccessibilityState();
    }

    function deactivate() {
        drag.active = false;
        drag.isDragging = false;
        drag.caughtMidSnap = false;
        drag.touchId = null;
        isDrawerOpen = false;
        wasOpen = false;
        resetDrawerStyles();

        const { sidebar, overlay, mainEl, toggleBtn } = getElements();
        if (sidebar) {
            sidebar.classList.remove('open');
            sidebar.removeAttribute('role');
            sidebar.removeAttribute('aria-modal');
        }
        if (overlay) {
            overlay.classList.remove('open');
        }
        if (mainEl) {
            mainEl.inert = false;
        }
        if (toggleBtn) {
            toggleBtn.removeAttribute('aria-expanded');
            toggleBtn.title = 'Seitenleiste umschalten';
            toggleBtn.setAttribute('aria-label', 'Seitenleiste umschalten');
        }
    }

    function startSnapAnimation(targetOpen, sidebarWidth) {
        const { sidebar, overlay } = getElements();
        if (!sidebar || !overlay) {
            resetDrawerStyles();
            setDrawerOpen(targetOpen);
            return;
        }

        sidebar.classList.remove('is-dragging');
        overlay.classList.remove('is-dragging');

        if (prefersReducedMotion()) {
            resetDrawerStyles();
            setDrawerOpen(targetOpen);
            return;
        }

        clearSnapTimer();
        sidebar.classList.add('is-snapping');
        overlay.classList.add('is-snapping');

        snapping = true;
        expectedOpen = targetOpen;

        sidebar.style.transition = `transform ${SNAP_DURATION_MS}ms ${SNAP_EASING}`;
        sidebar.style.transform = targetOpen
            ? 'translate3d(0px, 0, 0)'
            : `translate3d(${-sidebarWidth}px, 0, 0)`;

        overlay.style.transition = `opacity ${SNAP_DURATION_MS}ms ${SNAP_EASING}`;
        overlay.style.visibility = 'visible';
        overlay.style.opacity = targetOpen ? '1' : '0';
        overlay.style.setProperty('--drawer-backdrop', targetOpen ? '1' : '0');

        if (!targetOpen) {
            overlay.style.pointerEvents = 'none';
        }

        const finishSnap = () => {
            resetDrawerStyles();
        };

        const onTransitionEnd = (ev) => {
            if (ev.target === sidebar && ev.propertyName === 'transform') {
                finishSnap();
            }
        };

        sidebar.addEventListener('transitionend', onTransitionEnd);
        snapCleanup = () => {
            sidebar.removeEventListener('transitionend', onTransitionEnd);
        };
        snapTimer = window.setTimeout(finishSnap, SNAP_DURATION_MS + 60);

        setDrawerOpen(targetOpen, { keepSnap: true });
    }

    function handleTouchStart(e) {
        if (!isActive() || !isDrawerMode()) return;
        if (!e.touches || e.touches.length !== 1) return;

        const { sidebar, overlay } = getElements();
        if (!sidebar || !overlay) return;

        const touch = e.touches[0];
        const sidebarWidth =
            sidebar.offsetWidth || Math.min(320, Math.round(window.innerWidth * 0.85));
        const rectLeft = sidebar.getBoundingClientRect().left;
        const visualProgress = Math.max(0, Math.min(1, 1 + rectLeft / sidebarWidth));

        let mode = 'open';
        let caughtMidSnap = false;

        if (isDrawerOpen || snapping) {
            const targetInsideDrawer =
                sidebar.contains(e.target) ||
                overlay.contains(e.target) ||
                (snapping && touch.clientX <= sidebarWidth + 40);
            if (!targetInsideDrawer) return;

            if (snapping) {
                caughtMidSnap = true;
                clearSnapTimer();
                snapping = false;
                expectedOpen = null;
                sidebar.classList.remove('is-snapping');
                overlay.classList.remove('is-snapping');
                sidebar.style.transition = 'none';
                overlay.style.transition = 'none';
                applyDragProgress(visualProgress, sidebarWidth);
            }

            mode = visualProgress > 0.5 ? 'close' : 'open';
        } else {
            const el = toElement(e.target);
            const inInteractiveCanvas = Boolean(el && el.closest('#mindmap-container, #digiboard-container'));
            const maxEdgeX = inInteractiveCanvas ? 20 : EDGE_ZONE_PX;

            if (touch.clientX > maxEdgeX) return;
            if (isBlockedByOpenOverlay(e.target)) return;
            if (touch.clientX > STRICT_EDGE_PX && hasScrolledHorizontalAncestor(e.target)) return;

            mode = 'open';
        }

        drag.active = true;
        drag.isDragging = false;
        drag.caughtMidSnap = caughtMidSnap;
        drag.touchId = touch.identifier;
        drag.mode = mode;
        drag.startX = touch.clientX;
        drag.startY = touch.clientY;
        drag.lastX = touch.clientX;
        drag.lastTime = performance.now();
        drag.velocityX = 0;
        drag.hasVelocitySample = false;
        drag.sidebarWidth = sidebarWidth;
        drag.initialProgress = isDrawerOpen || caughtMidSnap ? visualProgress : 0;
        drag.currentProgress = drag.initialProgress;
    }

    function finishDrag(e, isCancelled) {
        if (!drag.active) return;

        if (e && (e.type === 'touchend' || e.type === 'touchcancel')) {
            const changed = e.changedTouches
                ? Array.from(e.changedTouches).find((t) => t.identifier === drag.touchId)
                : null;
            if (!changed) return;
        }

        const wasDragging = drag.isDragging;
        const caughtMidSnap = drag.caughtMidSnap;
        const mode = drag.mode;
        const lastTime = drag.lastTime;
        const velocityX = drag.velocityX;
        const sidebarWidth = drag.sidebarWidth;
        const currentProgress = drag.currentProgress;

        drag.active = false;
        drag.isDragging = false;
        drag.caughtMidSnap = false;
        drag.touchId = null;

        if (!wasDragging) {
            if (caughtMidSnap) {
                startSnapAnimation(isDrawerOpen, sidebarWidth);
            }
            return;
        }

        lastDragEndTime = performance.now();

        const effectiveVelocityX = performance.now() - lastTime > 120 ? 0 : velocityX;

        let targetOpen;
        if (isCancelled) {
            targetOpen = isDrawerOpen;
        } else if (effectiveVelocityX > FLICK_VELOCITY && currentProgress > 0.08) {
            targetOpen = true;
        } else if (effectiveVelocityX < -FLICK_VELOCITY && currentProgress < 0.92) {
            targetOpen = false;
        } else if (mode === 'open') {
            targetOpen = currentProgress >= OPEN_THRESHOLD;
        } else {
            targetOpen = currentProgress > CLOSE_THRESHOLD;
        }

        const alreadyAtTarget =
            (targetOpen && currentProgress >= 0.999) ||
            (!targetOpen && currentProgress <= 0.001);

        if (alreadyAtTarget) {
            if (targetOpen === isDrawerOpen) {
                resetDrawerStyles();
            } else {
                snapping = false;
                expectedOpen = null;
                setDrawerOpen(targetOpen);
            }
            return;
        }

        startSnapAnimation(targetOpen, sidebarWidth);
    }

    function handleTouchMove(e) {
        if (!drag.active) return;

        if (e.touches.length > 1) {
            finishDrag(e, true);
            return;
        }

        const touch = Array.from(e.touches).find((t) => t.identifier === drag.touchId);
        if (!touch) return;

        const dx = touch.clientX - drag.startX;
        const dy = touch.clientY - drag.startY;

        if (!drag.isDragging) {
            if (Math.hypot(dx, dy) < LOCK_DISTANCE_PX) return;

            if (Math.abs(dx) < Math.abs(dy) * DIRECTION_RATIO) {
                drag.active = false;
                drag.touchId = null;
                if (drag.caughtMidSnap) {
                    drag.caughtMidSnap = false;
                    startSnapAnimation(isDrawerOpen, drag.sidebarWidth);
                }
                return;
            }

            if (drag.initialProgress === 0 && dx <= 0) {
                drag.active = false;
                drag.touchId = null;
                return;
            }
            if (drag.initialProgress === 1 && dx >= 0) {
                drag.active = false;
                drag.touchId = null;
                return;
            }

            drag.isDragging = true;

            const activeEl = document.activeElement;
            if (
                activeEl &&
                (activeEl.tagName === 'INPUT' ||
                    activeEl.tagName === 'TEXTAREA' ||
                    activeEl.tagName === 'SELECT')
            ) {
                activeEl.blur?.();
            }

            const { sidebar, overlay } = getElements();
            if (sidebar) {
                sidebar.classList.remove('is-snapping');
                sidebar.classList.add('is-dragging');
                sidebar.style.transition = 'none';
                sidebar.style.pointerEvents = 'auto';
            }
            if (overlay) {
                overlay.classList.remove('is-snapping');
                overlay.classList.add('is-dragging');
                overlay.style.transition = 'none';
                overlay.style.visibility = 'visible';
                overlay.style.pointerEvents = 'auto';
            }
        }

        if (e.cancelable) {
            e.preventDefault();
        }

        const now = performance.now();
        const dt = now - drag.lastTime;
        if (dt > 0) {
            const instantV = (touch.clientX - drag.lastX) / dt;
            drag.velocityX = drag.hasVelocitySample
                ? drag.velocityX * 0.4 + instantV * 0.6
                : instantV;
            drag.hasVelocitySample = true;
            drag.lastX = touch.clientX;
            drag.lastTime = now;
        }

        const progress = Math.max(0, Math.min(1, drag.initialProgress + dx / drag.sidebarWidth));
        drag.currentProgress = progress;
        applyDragProgress(progress, drag.sidebarWidth);
    }

    function handleCaptureClick(e) {
        if (performance.now() - lastDragEndTime < 100) {
            e.preventDefault();
            e.stopPropagation();
        }
    }

    function handleKeyDown(e) {
        if (!isActive() || !isDrawerMode() || !isDrawerOpen) return;
        if (e.key !== 'Escape') return;
        if (document.querySelector('dialog[open]')) return;
        if (isBlockedByOpenOverlay(null)) return;

        e.preventDefault();
        const { toggleBtn } = getElements();
        setDrawerOpen(false);
        toggleBtn?.focus?.();
    }

    function init() {
        if (initialized) return;
        initialized = true;

        const { overlay } = getElements();
        if (overlay) {
            overlay.addEventListener('click', () => {
                if (isActive() && isDrawerMode()) {
                    setDrawerOpen(false);
                }
            });
        }

        if (typeof window.matchMedia === 'function') {
            const mediaQuery = window.matchMedia(DRAWER_MEDIA_QUERY);
            const handleMediaChange = () => {
                if (isActive()) {
                    syncLayout();
                }
            };
            if (typeof mediaQuery.addEventListener === 'function') {
                mediaQuery.addEventListener('change', handleMediaChange);
            } else if (typeof mediaQuery.addListener === 'function') {
                mediaQuery.addListener(handleMediaChange);
            }
        }

        document.addEventListener('keydown', handleKeyDown);
        window.addEventListener('touchstart', handleTouchStart, { passive: true });
        window.addEventListener('touchmove', handleTouchMove, { passive: false });
        window.addEventListener('touchend', (e) => finishDrag(e, false), { passive: true });
        window.addEventListener('touchcancel', (e) => finishDrag(e, true), { passive: true });
        window.addEventListener('click', handleCaptureClick, { capture: true });

        if (isActive()) {
            syncLayout();
        }
    }

    window.WebUntisDrawer = {
        isActive,
        isDrawerMode,
        open,
        close,
        toggle,
        syncLayout,
        deactivate
    };

    window.closeWebUntisDrawer = function () {
        close();
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();

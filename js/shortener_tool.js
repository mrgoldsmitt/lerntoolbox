// js/shortener_tool.js
// Exklusiver Link-Kürzer für mrgoldsmitt.work/<suffix>

(function () {
    'use strict';

    const SHORT_ORIGIN = 'https://mrgoldsmitt.work';
    const RANDOM_CHARSET = 'abcdefghjkmnpqrstuvwxyz23456789';

    let links = [];
    let isLoading = false;
    let hasLoadedOnce = false;
    let editingLinkId = null;

    function isAuthorized() {
        return typeof currentUser !== 'undefined'
            && currentUser !== null
            && currentUser.canUseShortener === true;
    }

    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function normalizeSlugInput(raw) {
        let s = String(raw ?? '').trim();
        s = s.replace(/^https?:\/\/(www\.)?mrgoldsmitt\.work\/?/i, '');
        s = s.replace(/^(www\.)?mrgoldsmitt\.work\/?/i, '');
        s = s.replace(/^\/+|\/+$/g, '');
        return s;
    }

    function generateClientSlug(length = 4) {
        const bytes = new Uint8Array(length);
        if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
            window.crypto.getRandomValues(bytes);
        } else {
            for (let i = 0; i < length; i++) {
                bytes[i] = Math.floor(Math.random() * 256);
            }
        }
        let out = '';
        for (let i = 0; i < length; i++) {
            out += RANDOM_CHARSET[bytes[i] % RANDOM_CHARSET.length];
        }
        return out;
    }

    function showBanner(type, message) {
        const errEl = document.getElementById('shortener-error');
        const okEl = document.getElementById('shortener-success');
        if (errEl) errEl.style.display = 'none';
        if (okEl) okEl.style.display = 'none';

        if (!message) return;

        if (type === 'error' && errEl) {
            errEl.textContent = message;
            errEl.style.display = 'block';
        } else if (type === 'success' && okEl) {
            okEl.textContent = message;
            okEl.style.display = 'block';
        }
    }

    function updateVisibility(allowed) {
        document.querySelectorAll('.shortener-auth-only').forEach((el) => {
            if (allowed) {
                el.style.display = el.dataset.shortenerDisplay || 'flex';
            } else {
                el.style.display = 'none';
            }
        });
    }

    function updatePreview() {
        const slugInput = document.getElementById('shortener-slug-input');
        const previewEl = document.getElementById('shortener-preview-url');
        if (!previewEl) return;

        const cleaned = normalizeSlugInput(slugInput ? slugInput.value : '');
        if (cleaned) {
            previewEl.textContent = `${SHORT_ORIGIN}/${cleaned}`;
            previewEl.classList.remove('is-auto');
        } else {
            previewEl.textContent = `${SHORT_ORIGIN}/qw1d (automatisch)`;
            previewEl.classList.add('is-auto');
        }
    }

    function fillRandomSlug() {
        const slugInput = document.getElementById('shortener-slug-input');
        if (!slugInput) return;
        slugInput.value = generateClientSlug(4);
        updatePreview();
        slugInput.focus();
    }

    function renderCreatedResult(link) {
        const box = document.getElementById('shortener-result-box');
        const anchor = document.getElementById('shortener-result-url');
        const copyBtn = document.getElementById('shortener-result-copy-btn');
        const qrBtn = document.getElementById('shortener-result-qr-btn');
        if (!box || !anchor) return;

        if (!link) {
            box.style.display = 'none';
            return;
        }

        anchor.href = link.shortUrl;
        anchor.textContent = link.shortUrl;
        if (copyBtn) copyBtn.onclick = () => copyShortUrl(link.shortUrl, copyBtn);
        if (qrBtn) qrBtn.onclick = () => openInQrCode(link.shortUrl);
        box.style.display = 'flex';
    }

    function formatDate(isoStr) {
        if (!isoStr) return '–';
        const d = new Date(isoStr);
        if (Number.isNaN(d.getTime())) return '–';
        return d.toLocaleDateString('de-DE', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric'
        });
    }

    function renderLinksList() {
        const listEl = document.getElementById('shortener-links-list');
        const statsEl = document.getElementById('shortener-stats');
        const searchEl = document.getElementById('shortener-search-input');
        if (!listEl) return;

        if (!isAuthorized()) {
            listEl.innerHTML = '';
            if (statsEl) statsEl.textContent = '';
            return;
        }

        const totalClicks = links.reduce((sum, item) => sum + (Number(item.clickCount) || 0), 0);
        if (statsEl) {
            statsEl.textContent = `${links.length} ${links.length === 1 ? 'Link' : 'Links'} · ${totalClicks} ${totalClicks === 1 ? 'Klick' : 'Klicks'}`;
        }

        if (isLoading && !hasLoadedOnce) {
            listEl.innerHTML = '<div class="shortener-empty">Lade gekürzte Links...</div>';
            return;
        }

        const query = (searchEl ? searchEl.value : '').trim().toLowerCase();
        const filtered = query
            ? links.filter((item) =>
                item.slug.toLowerCase().includes(query)
                || item.targetUrl.toLowerCase().includes(query)
                || (item.title || '').toLowerCase().includes(query)
            )
            : links;

        if (filtered.length === 0) {
            listEl.innerHTML = query
                ? '<div class="shortener-empty">Keine passenden Links gefunden.</div>'
                : '<div class="shortener-empty">Noch keine Kurzlinks erstellt. Erstelle oben deinen ersten <code>mrgoldsmitt.work</code>-Link.</div>';
            return;
        }

        listEl.innerHTML = filtered.map((item) => {
            const safeId = escapeHtml(item.id);
            const safeSlug = escapeHtml(item.slug);
            const safeShortUrl = escapeHtml(item.shortUrl);
            const safeTarget = escapeHtml(item.targetUrl);
            const safeTitle = escapeHtml(item.title || '');
            const clicks = Number(item.clickCount) || 0;
            const statusClass = item.isActive ? 'is-active' : 'is-paused';
            const statusText = item.isActive ? 'Aktiv' : 'Pausiert';
            const toggleLabel = item.isActive ? 'Pausieren' : 'Aktivieren';

            return `
                <article class="shortener-link-item ${item.isActive ? '' : 'is-inactive'}" data-id="${safeId}">
                    <div class="shortener-link-main">
                        <div class="shortener-link-top">
                            <a class="shortener-short-link" href="${safeShortUrl}" target="_blank" rel="noopener noreferrer">
                                mrgoldsmitt.work/<strong>${safeSlug}</strong>
                            </a>
                            <span class="shortener-status-badge ${statusClass}">${statusText}</span>
                            ${safeTitle ? `<span class="shortener-title-pill">${safeTitle}</span>` : ''}
                        </div>
                        <div class="shortener-target-url" title="${safeTarget}">
                            → <a href="${safeTarget}" target="_blank" rel="noopener noreferrer">${safeTarget}</a>
                        </div>
                        <div class="shortener-meta">
                            <span>${clicks} ${clicks === 1 ? 'Klick' : 'Klicks'}</span>
                            <span>Erstellt: ${formatDate(item.createdAt)}</span>
                            ${item.lastClickedAt ? `<span>Zuletzt geklickt: ${formatDate(item.lastClickedAt)}</span>` : ''}
                        </div>
                    </div>
                    <div class="shortener-item-actions">
                        <button type="button" class="btn-secondary shortener-btn-sm" data-action="copy" data-id="${safeId}" title="Kurzlink kopieren">Kopieren</button>
                        <button type="button" class="btn-secondary shortener-btn-sm" data-action="qr" data-id="${safeId}" title="Als QR-Code öffnen">QR-Code</button>
                        <button type="button" class="btn-secondary shortener-btn-sm" data-action="edit" data-id="${safeId}" title="Bearbeiten">Bearbeiten</button>
                        <button type="button" class="btn-secondary shortener-btn-sm" data-action="toggle" data-id="${safeId}" title="${toggleLabel}">${toggleLabel}</button>
                        <button type="button" class="btn-secondary shortener-btn-sm shortener-btn-danger" data-action="delete" data-id="${safeId}" title="Löschen">Löschen</button>
                    </div>
                </article>
            `;
        }).join('');
    }

    async function loadLinks(force = false) {
        if (!isAuthorized()) return;
        if (isLoading && !force) return;

        isLoading = true;
        renderLinksList();

        const { ok, data } = await fetchAPI('/api/shortlinks');
        isLoading = false;

        if (ok && Array.isArray(data?.links)) {
            links = data.links;
            hasLoadedOnce = true;
            renderLinksList();
        } else {
            showBanner('error', data?.error || 'Kurzlinks konnten nicht geladen werden.');
            renderLinksList();
        }
    }

    async function handleCreateSubmit(event) {
        if (event) event.preventDefault();
        if (!isAuthorized()) return;

        const targetInput = document.getElementById('shortener-target-input');
        const slugInput = document.getElementById('shortener-slug-input');
        const titleInput = document.getElementById('shortener-title-input');
        const submitBtn = document.getElementById('shortener-submit-btn');

        const targetUrl = targetInput ? targetInput.value.trim() : '';
        const slug = slugInput ? normalizeSlugInput(slugInput.value) : '';
        const title = titleInput ? titleInput.value.trim() : '';

        showBanner(null, '');

        if (!targetUrl) {
            showBanner('error', 'Bitte gib eine Ziel-URL ein.');
            if (targetInput) targetInput.focus();
            return;
        }

        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = 'Wird erstellt...';
        }

        const { ok, data } = await fetchAPI('/api/shortlinks', {
            method: 'POST',
            body: JSON.stringify({ targetUrl, slug, title })
        });

        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Kurzlink erstellen';
        }

        if (!ok || !data?.link) {
            showBanner('error', data?.error || 'Kurzlink konnte nicht erstellt werden.');
            return;
        }

        links = [data.link, ...links];
        hasLoadedOnce = true;
        renderLinksList();
        renderCreatedResult(data.link);
        showBanner('success', `Kurzlink ${data.link.shortUrl} wurde erstellt.`);

        if (targetInput) targetInput.value = '';
        if (slugInput) slugInput.value = '';
        if (titleInput) titleInput.value = '';
        updatePreview();
    }

    async function copyShortUrl(url, btnEl) {
        try {
            await navigator.clipboard.writeText(url);
        } catch {
            const ta = document.createElement('textarea');
            ta.value = url;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
        }

        if (btnEl) {
            const original = btnEl.textContent;
            btnEl.textContent = '✓ Kopiert';
            setTimeout(() => {
                btnEl.textContent = original;
            }, 1800);
        }
    }

    function openInQrCode(url) {
        const qrInput = document.getElementById('qrcode-input');
        if (qrInput) {
            qrInput.value = url;
        }
        if (typeof setMode === 'function') {
            setMode('qrcode');
        }
        if (typeof generateQRCode === 'function') {
            generateQRCode();
        }
    }

    function openEditModal(linkId) {
        const link = links.find((item) => item.id === linkId);
        if (!link) return;
        editingLinkId = linkId;

        const modal = document.getElementById('shortener-edit-modal');
        const errEl = document.getElementById('shortener-edit-error');
        const slugEl = document.getElementById('shortener-edit-slug');
        const targetEl = document.getElementById('shortener-edit-target');
        const titleEl = document.getElementById('shortener-edit-title');
        const activeEl = document.getElementById('shortener-edit-active');

        if (errEl) errEl.style.display = 'none';
        if (slugEl) slugEl.value = link.slug;
        if (targetEl) targetEl.value = link.targetUrl;
        if (titleEl) titleEl.value = link.title || '';
        if (activeEl) activeEl.checked = Boolean(link.isActive);
        if (modal) modal.style.display = 'flex';
    }

    function closeEditModal() {
        editingLinkId = null;
        const modal = document.getElementById('shortener-edit-modal');
        if (modal) modal.style.display = 'none';
    }

    async function saveEditModal() {
        if (!editingLinkId || !isAuthorized()) return;
        const errEl = document.getElementById('shortener-edit-error');
        const slugEl = document.getElementById('shortener-edit-slug');
        const targetEl = document.getElementById('shortener-edit-target');
        const titleEl = document.getElementById('shortener-edit-title');
        const activeEl = document.getElementById('shortener-edit-active');
        const saveBtn = document.getElementById('shortener-edit-save-btn');

        if (errEl) errEl.style.display = 'none';
        if (saveBtn) saveBtn.disabled = true;

        const { ok, data } = await fetchAPI(`/api/shortlinks/${encodeURIComponent(editingLinkId)}`, {
            method: 'PUT',
            body: JSON.stringify({
                slug: normalizeSlugInput(slugEl ? slugEl.value : ''),
                targetUrl: targetEl ? targetEl.value.trim() : '',
                title: titleEl ? titleEl.value.trim() : '',
                isActive: activeEl ? activeEl.checked : true
            })
        });

        if (saveBtn) saveBtn.disabled = false;

        if (!ok || !data?.link) {
            if (errEl) {
                errEl.textContent = data?.error || 'Änderungen konnten nicht gespeichert werden.';
                errEl.style.display = 'block';
            }
            return;
        }

        links = links.map((item) => (item.id === data.link.id ? data.link : item));
        closeEditModal();
        renderLinksList();
        showBanner('success', `Kurzlink ${data.link.shortUrl} aktualisiert.`);
    }

    async function toggleLinkActive(linkId) {
        const link = links.find((item) => item.id === linkId);
        if (!link || !isAuthorized()) return;

        const { ok, data } = await fetchAPI(`/api/shortlinks/${encodeURIComponent(linkId)}`, {
            method: 'PUT',
            body: JSON.stringify({ isActive: !link.isActive })
        });

        if (!ok || !data?.link) {
            showBanner('error', data?.error || 'Status konnte nicht geändert werden.');
            return;
        }

        links = links.map((item) => (item.id === data.link.id ? data.link : item));
        renderLinksList();
    }

    async function deleteLink(linkId) {
        const link = links.find((item) => item.id === linkId);
        if (!link || !isAuthorized()) return;
        if (!confirm(`Kurzlink „${link.shortUrl}“ wirklich unwiderruflich löschen?`)) return;

        const { ok, data } = await fetchAPI(`/api/shortlinks/${encodeURIComponent(linkId)}`, {
            method: 'DELETE'
        });

        if (!ok) {
            showBanner('error', data?.error || 'Kurzlink konnte nicht gelöscht werden.');
            return;
        }

        links = links.filter((item) => item.id !== linkId);
        renderLinksList();
        showBanner('success', `Kurzlink ${link.shortUrl} wurde gelöscht.`);
    }

    function onListClick(event) {
        const btn = event.target.closest('button[data-action]');
        if (!btn) return;
        const action = btn.dataset.action;
        const id = btn.dataset.id;
        const link = links.find((item) => item.id === id);
        if (!link) return;

        if (action === 'copy') {
            copyShortUrl(link.shortUrl, btn);
        } else if (action === 'qr') {
            openInQrCode(link.shortUrl);
        } else if (action === 'edit') {
            openEditModal(id);
        } else if (action === 'toggle') {
            toggleLinkActive(id);
        } else if (action === 'delete') {
            deleteLink(id);
        }
    }

    function onAuthChanged(allowed) {
        const isAllowed = Boolean(allowed && isAuthorized());
        updateVisibility(isAllowed);

        if (!isAllowed) {
            links = [];
            hasLoadedOnce = false;
            isLoading = false;
            closeEditModal();
            renderCreatedResult(null);
            showBanner(null, '');
            renderLinksList();

            if (typeof currentMode !== 'undefined' && currentMode === 'shortener' && typeof setMode === 'function') {
                setMode('launchpad', true);
            }
            return;
        }

        if (typeof currentMode !== 'undefined' && currentMode === 'shortener') {
            loadLinks(true);
        }
    }

    function onActivate() {
        if (!isAuthorized()) {
            if (typeof setMode === 'function') {
                setMode('launchpad', true);
            }
            return;
        }
        updatePreview();
        loadLinks(!hasLoadedOnce);
    }

    document.addEventListener('DOMContentLoaded', () => {
        updateVisibility(isAuthorized());
        updatePreview();

        const form = document.getElementById('shortener-create-form');
        if (form) form.addEventListener('submit', handleCreateSubmit);

        const slugInput = document.getElementById('shortener-slug-input');
        if (slugInput) slugInput.addEventListener('input', updatePreview);

        const searchInput = document.getElementById('shortener-search-input');
        if (searchInput) searchInput.addEventListener('input', renderLinksList);

        const listEl = document.getElementById('shortener-links-list');
        if (listEl) listEl.addEventListener('click', onListClick);
    });

    window.shortenerTool = {
        isAuthorized,
        onAuthChanged,
        onActivate,
        loadLinks,
        fillRandomSlug,
        closeEditModal,
        saveEditModal
    };
})();

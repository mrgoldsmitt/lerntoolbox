// js/cloud-sync.js

let currentUser = null;

async function fetchAPI(endpoint, options = {}) {
    try {
        const response = await fetch(endpoint, {
            ...options,
            headers: {
                'Content-Type': 'application/json',
                ...options.headers
            }
        });
        const data = await response.json();
        return { ok: response.ok, status: response.status, data };
    } catch (e) {
        return { ok: false, data: { error: 'Verbindungsfehler zur Cloud.' } };
    }
}

// Auth Logik
async function checkAuthStatus() {
    const { ok, data } = await fetchAPI('/api/auth/me');
    if (ok && data.user) {
        currentUser = data.user;
        if (currentUser.theme && typeof applyTheme === 'function') {
            applyTheme(currentUser.theme);
            localStorage.setItem('osi_theme', currentUser.theme);
        }
        if (window.LTBCrypto && typeof window.LTBCrypto.restoreSession === 'function') {
            try {
                const res = await window.LTBCrypto.restoreSession(currentUser.id);
                updateE2eeUI();
                if (res && res.status === 'locked' && !document.body.classList.contains('zuordnung-share-mode')) {
                    showE2eeUnlockBanner(true);
                } else {
                    showE2eeUnlockBanner(false);
                }
            } catch (err) {
                console.warn('E2EE restore error:', err);
            }
        }
        updateAuthUI(true);
    } else {
        currentUser = null;
        if (window.LTBCrypto && typeof window.LTBCrypto.clearOnLogout === 'function') {
            await window.LTBCrypto.clearOnLogout();
        }
        showE2eeUnlockBanner(false);
        updateE2eeUI();
        updateAuthUI(false);
    }
}

function showE2eeUnlockBanner(show) {
    const el = document.getElementById('e2ee-locked-banner');
    if (el) el.style.display = show ? 'flex' : 'none';
}

function openE2eeUnlockModal() {
    const modal = document.getElementById('e2ee-unlock-modal');
    if (!modal) return;
    const err = document.getElementById('e2ee-unlock-error');
    if (err) err.style.display = 'none';
    const pw = document.getElementById('e2ee-unlock-password');
    if (pw) pw.value = '';
    const rec = document.getElementById('e2ee-unlock-recovery');
    if (rec) rec.value = '';
    modal.style.display = 'flex';
}

function closeE2eeUnlockModal() {
    const modal = document.getElementById('e2ee-unlock-modal');
    if (modal) modal.style.display = 'none';
}

async function submitE2eeUnlock() {
    if (!currentUser || !window.LTBCrypto) return;
    const pw = document.getElementById('e2ee-unlock-password')?.value || '';
    const rec = document.getElementById('e2ee-unlock-recovery')?.value?.trim() || '';
    const errEl = document.getElementById('e2ee-unlock-error');
    if (errEl) errEl.style.display = 'none';

    try {
        if (rec) {
            await window.LTBCrypto.unlockWithRecoveryCode(currentUser.id, rec);
        } else if (pw) {
            await window.LTBCrypto.unlockWithPassword(currentUser.id, pw);
        } else {
            if (errEl) {
                errEl.textContent = 'Bitte gib dein Passwort oder deinen Recovery-Code ein.';
                errEl.style.display = 'block';
            }
            return;
        }
        closeE2eeUnlockModal();
        showE2eeUnlockBanner(false);
        updateE2eeUI();
        await fetchAllCloudProjects(true);
        if (window.wheelTool && typeof window.wheelTool.onAuthChanged === 'function') {
            window.wheelTool.onAuthChanged(true);
        }
        if (window.fastbuzzApp && typeof window.fastbuzzApp.onAuthChanged === 'function') {
            window.fastbuzzApp.onAuthChanged(true, currentUser);
        }
        if (window.zuordnungenTool && typeof window.zuordnungenTool.onAuthChanged === 'function') {
            window.zuordnungenTool.onAuthChanged(true, currentUser);
        }
    } catch (e) {
        if (errEl) {
            errEl.textContent = e.message || 'Tresor konnte nicht entsperrt werden. Bitte Passwort oder Recovery-Code prüfen.';
            errEl.style.display = 'block';
        }
    }
}

function updateE2eeUI() {
    const badge = document.getElementById('account-e2ee-status');
    const mcpCb = document.getElementById('account-e2ee-mcp-compat');
    const recoveryBox = document.getElementById('account-e2ee-recovery-box');
    const recoveryVal = document.getElementById('account-e2ee-recovery-value');
    if (mcpCb && window.LTBCrypto) {
        mcpCb.checked = window.LTBCrypto.isKanbanMcpCompatEnabled();
    }
    if (!badge || !window.LTBCrypto) return;

    const status = window.LTBCrypto.getStatus();
    if (status === 'unlocked') {
        badge.textContent = '🔒 Aktiv & entsperrt (AES-256-GCM)';
        badge.style.color = '#10b981';
    } else if (status === 'locked') {
        badge.textContent = '🔐 Eingerichtet (Tresor gesperrt)';
        badge.style.color = '#f59e0b';
    } else if (status === 'unconfigured') {
        badge.textContent = '⚠️ Noch nicht eingerichtet (bei nächster Anmeldung aktiv)';
        badge.style.color = '#f59e0b';
    } else {
        badge.textContent = 'Nicht angemeldet';
        badge.style.color = 'var(--text-muted)';
    }

    if (recoveryBox && recoveryVal && window.LTBCrypto.isUnlocked()) {
        // Keep visible if user just generated one during this session
    }
}

function toggleKanbanMcpCompat(checked) {
    if (!window.LTBCrypto) return;
    window.LTBCrypto.setKanbanMcpCompat(Boolean(checked));
}

async function regenerateE2eeRecoveryCodeUI() {
    const errEl = document.getElementById('account-error');
    const succEl = document.getElementById('account-success');
    const box = document.getElementById('account-e2ee-recovery-box');
    const val = document.getElementById('account-e2ee-recovery-value');
    if (errEl) errEl.style.display = 'none';
    if (succEl) succEl.style.display = 'none';

    const pw = prompt('Bitte gib zur Bestätigung dein aktuelles Passwort ein:');
    if (!pw) return;

    try {
        const newCode = await window.LTBCrypto.regenerateRecoveryCode(pw);
        if (box && val) {
            val.value = newCode;
            box.style.display = 'block';
        }
        if (succEl) {
            succEl.textContent = 'Neuer Recovery-Code erstellt. Bitte speichere ihn sicher ab!';
            succEl.style.display = 'block';
        }
    } catch (e) {
        if (errEl) {
            errEl.textContent = e.message || 'Recovery-Code konnte nicht erneuert werden.';
            errEl.style.display = 'block';
        }
    }
}

function copyE2eeRecoveryCode() {
    const input = document.getElementById('account-e2ee-recovery-value');
    if (!input || !input.value) return;
    navigator.clipboard.writeText(input.value).then(() => {
        const btn = document.getElementById('copy-e2ee-recovery-btn');
        if (btn) {
            const orig = btn.textContent;
            btn.textContent = 'Kopiert!';
            setTimeout(() => { btn.textContent = orig; }, 2000);
        }
    }).catch(() => {});
}

async function migrateLegacyCloudProjects() {
    const errEl = document.getElementById('account-error');
    const succEl = document.getElementById('account-success');
    if (errEl) errEl.style.display = 'none';
    if (succEl) succEl.style.display = 'none';

    if (!currentUser || !window.LTBCrypto || !window.LTBCrypto.isUnlocked()) {
        if (errEl) {
            errEl.textContent = 'Bitte entsperre zuerst deinen E2EE-Tresor.';
            errEl.style.display = 'block';
        }
        return;
    }

    const masterKey = window.LTBCrypto.getMasterKey();
    const mcpPlain = window.LTBCrypto.isKanbanMcpCompatEnabled();
    const { ok, data } = await fetchAPI('/api/projects');
    if (!ok || !Array.isArray(data.projects)) {
        if (errEl) {
            errEl.textContent = 'Projekte konnten nicht geladen werden.';
            errEl.style.display = 'block';
        }
        return;
    }

    let migrated = 0;
    for (const p of data.projects) {
        if (p.tool_name === 'kanban' && mcpPlain) continue;
        const fullRes = await fetchAPI(`/api/projects/${encodeURIComponent(p.id)}`);
        if (!fullRes.ok || !fullRes.data.project) continue;
        const proj = fullRes.data.project;
        const nameEncrypted = window.LTBCrypto.isEncryptedString(proj.project_name);
        const dataEncrypted = window.LTBCrypto.isEncryptedEnvelope(proj.data_json);
        if (nameEncrypted && dataEncrypted) continue;

        const nextName = nameEncrypted ? proj.project_name : await window.LTBCrypto.encryptString(masterKey, proj.project_name);
        let plainObj = proj.data_json;
        if (typeof plainObj === 'string' && !dataEncrypted) {
            try { plainObj = JSON.parse(plainObj); } catch (_) {}
        }
        const nextData = dataEncrypted
            ? proj.data_json
            : JSON.stringify(await window.LTBCrypto.encryptJson(masterKey, plainObj));

        const putRes = await fetchAPI(`/api/projects/${encodeURIComponent(p.id)}`, {
            method: 'PUT',
            body: JSON.stringify({ project_name: nextName, data_json: nextData })
        });
        if (putRes.ok) migrated++;
    }

    if (succEl) {
        succEl.textContent = migrated > 0
            ? `${migrated} bestehende Cloud-Projekt(e) wurden Ende-zu-Ende verschlüsselt.`
            : 'Alle deine Cloud-Projekte sind bereits Ende-zu-Ende verschlüsselt.';
        succEl.style.display = 'block';
    }
    await fetchAllCloudProjects(false);
}

function updateAuthUI(isLoggedIn) {
    const container = document.getElementById('auth-badge-container');
    const sidebarContainer = document.getElementById('sidebar-auth-container');

    if (isLoggedIn) {
        const headerHTML = `
            <div style="display: flex; align-items: center; gap: 0.5rem;">
                <span style="font-size: 0.8rem; color: var(--text-main);">${currentUser.email}</span>
                <div class="burger-menu-container" style="position: relative;">
                    <button class="btn-secondary" onclick="toggleBurgerMenu('account-dropdown-menu')" style="font-size: 0.75rem; padding: 0.3rem 0.5rem;" title="Account">
                        Account ▾
                    </button>
                    <div id="account-dropdown-menu" class="burger-dropdown" style="display: none;">
                        <button class="menu-item" onclick="openAccountModal()" style="font-size: 0.8rem;">Account verwalten</button>
                        <div style="height: 1px; background: var(--card-border); margin: 0.25rem 0;"></div>
                        <button class="menu-item" onclick="logout()" style="font-size: 0.8rem;">Abmelden</button>
                    </div>
                </div>
            </div>
        `;
        if (container) container.innerHTML = headerHTML;

        // Sidebar auth for mobile
        if (sidebarContainer) {
            sidebarContainer.innerHTML = `
                <div style="display: flex; flex-direction: column; gap: 0.4rem; padding: 0.5rem 0.6rem; background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 0.5rem;">
                    <span style="font-size: 0.75rem; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${currentUser.email}</span>
                    <div style="display: flex; gap: 0.4rem;">
                        <button class="btn-secondary" onclick="openAccountModal()" style="font-size: 0.7rem; padding: 0.25rem 0.5rem; flex: 1;">Account</button>
                        <button class="btn-secondary" onclick="logout()" style="font-size: 0.7rem; padding: 0.25rem 0.5rem; flex: 1;">Abmelden</button>
                    </div>
                </div>
            `;
            sidebarContainer.style.display = 'block';
        }

        document.querySelectorAll('.cloud-auth-required').forEach(el => el.style.display = 'flex');
    } else {
        if (container) {
            container.innerHTML = `
                <button class="btn-secondary" onclick="openLoginModal()" style="font-size: 0.8rem; padding: 0.3rem 0.6rem; margin-right: 0.5rem;">Anmelden</button>
            `;
        }

        // Sidebar auth for mobile
        if (sidebarContainer) {
            sidebarContainer.innerHTML = `
                <button class="btn-secondary" onclick="openLoginModal()" style="font-size: 0.75rem; padding: 0.3rem 0.5rem; width: 100%;">Anmelden</button>
            `;
            sidebarContainer.style.display = 'block';
        }

        document.querySelectorAll('.cloud-auth-required').forEach(el => el.style.display = 'none');
    }
}

// Modals
function openLoginModal() {
    document.getElementById('login-modal').style.display = 'flex';
    document.getElementById('login-error').style.display = 'none';
}
function closeLoginModal() {
    document.getElementById('login-modal').style.display = 'none';
}
function openRegisterModal() {
    closeLoginModal();
    document.getElementById('register-modal').style.display = 'flex';
    document.getElementById('register-error').style.display = 'none';
}
function closeRegisterModal() {
    document.getElementById('register-modal').style.display = 'none';
}
function openCloudLoadModal() {
    document.getElementById('cloud-load-modal').style.display = 'flex';
}
function closeCloudLoadModal() {
    document.getElementById('cloud-load-modal').style.display = 'none';
}

function openResetPasswordModal() {
    closeLoginModal();
    closeAccountModal();
    document.getElementById('reset-password-modal').style.display = 'flex';
    document.getElementById('reset-password-error').style.display = 'none';
    document.getElementById('reset-password-success').style.display = 'none';
}
function closeResetPasswordModal() {
    document.getElementById('reset-password-modal').style.display = 'none';
}

function openAccountModal() {
    document.getElementById('account-modal').style.display = 'flex';
    document.getElementById('account-error').style.display = 'none';
    document.getElementById('account-success').style.display = 'none';
    document.getElementById('account-email').value = currentUser ? currentUser.email : '';
    // close burger menu
    const menu = document.getElementById('account-dropdown-menu');
    if (menu) menu.style.display = 'none';
    updateE2eeUI();
    loadApiTokens();
}
function closeAccountModal() {
    document.getElementById('account-modal').style.display = 'none';
    const newForm = document.getElementById('new-token-form');
    if (newForm) newForm.style.display = 'none';
    const displayBox = document.getElementById('new-token-display');
    if (displayBox) displayBox.style.display = 'none';
}

function toggleNewTokenForm() {
    const form = document.getElementById('new-token-form');
    if (!form) return;
    form.style.display = form.style.display === 'none' ? 'block' : 'none';
    if (form.style.display === 'block') {
        const input = document.getElementById('new-token-name');
        if (input) {
            input.value = 'Antigravity MCP';
            input.focus();
        }
    }
}

async function loadApiTokens() {
    const listEl = document.getElementById('api-tokens-list');
    if (!listEl) return;
    listEl.innerHTML = '<div style="color: var(--text-muted); font-size: 0.75rem;">Lade Tokens...</div>';

    const { ok, data } = await fetchAPI('/api/auth/tokens');
    if (!ok || !data.tokens) {
        listEl.innerHTML = '<div style="color: var(--text-muted); font-size: 0.75rem;">Keine Tokens gefunden oder Fehler beim Laden.</div>';
        return;
    }

    if (data.tokens.length === 0) {
        listEl.innerHTML = '<div style="color: var(--text-muted); font-size: 0.75rem;">Noch keine API-Tokens angelegt.</div>';
        return;
    }

    let html = '<div style="display: flex; flex-direction: column; gap: 0.4rem;">';
    data.tokens.forEach(tok => {
        const createdDate = new Date(tok.created_at).toLocaleDateString('de-DE');
        const lastUsed = tok.last_used_at ? new Date(tok.last_used_at).toLocaleDateString('de-DE') : 'Nie verwendet';
        html += `
            <div style="display: flex; justify-content: space-between; align-items: center; background: var(--card-bg); border: 1px solid var(--card-border); padding: 0.35rem 0.5rem; border-radius: 4px;">
                <div style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-right: 0.5rem;">
                    <div style="font-weight: 500; color: var(--text-main); font-size: 0.8rem;">${tok.name}</div>
                    <div style="font-size: 0.65rem; color: var(--text-muted);">Erstellt: ${createdDate} | Genutzt: ${lastUsed}</div>
                </div>
                <button class="btn-secondary" style="font-size: 0.7rem; padding: 0.2rem 0.4rem; color: #ef4444;" onclick="deleteApiToken('${tok.id}')" title="Token widerrufen">Löschen</button>
            </div>
        `;
    });
    html += '</div>';
    listEl.innerHTML = html;
}

async function submitCreateToken() {
    const nameInput = document.getElementById('new-token-name');
    const name = nameInput ? nameInput.value.trim() : 'Antigravity MCP';
    const errEl = document.getElementById('account-error');

    const { ok, data } = await fetchAPI('/api/auth/tokens', {
        method: 'POST',
        body: JSON.stringify({ name: name || 'API Token' })
    });

    if (ok && data.token) {
        const displayBox = document.getElementById('new-token-display');
        const valueInput = document.getElementById('created-token-value');
        if (displayBox && valueInput) {
            valueInput.value = data.token;
            displayBox.style.display = 'block';
        }
        const form = document.getElementById('new-token-form');
        if (form) form.style.display = 'none';
        loadApiTokens();
    } else {
        if (errEl) {
            errEl.innerText = data.error || 'Fehler beim Erstellen des Tokens.';
            errEl.style.display = 'block';
        }
    }
}

function copyCreatedToken() {
    const valueInput = document.getElementById('created-token-value');
    if (!valueInput) return;
    navigator.clipboard.writeText(valueInput.value).then(() => {
        const btn = document.getElementById('copy-token-btn');
        if (btn) {
            const original = btn.innerText;
            btn.innerText = 'Kopiert!';
            setTimeout(() => { btn.innerText = original; }, 2000);
        }
    });
}

async function deleteApiToken(tokenId) {
    if (!confirm('Möchtest du diesen API-Token wirklich unwiderruflich löschen? Verknüpfte KI-Agenten wie Antigravity können danach nicht mehr zugreifen.')) {
        return;
    }
    const { ok } = await fetchAPI(`/api/auth/tokens?id=${encodeURIComponent(tokenId)}`, {
        method: 'DELETE'
    });
    if (ok) {
        loadApiTokens();
    }
}

let pendingVerificationEmail = '';

function isValidEmailClient(raw) {
    const email = String(raw || '').trim().toLowerCase();
    if (!email || email.length > 254) return false;
    const atIdx = email.indexOf('@');
    if (atIdx <= 0 || atIdx > 64) return false;
    const local = email.slice(0, atIdx);
    const domain = email.slice(atIdx + 1);
    if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
    const tld = domain.split('.').pop() || '';
    if (tld.length < 2) return false;
    return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(email);
}

// Submit forms
async function submitLogin() {
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const errEl = document.getElementById('login-error');
    const infoEl = document.getElementById('login-info');
    const resendWrap = document.getElementById('login-resend-wrap');

    errEl.style.display = 'none';
    if (infoEl) infoEl.style.display = 'none';
    if (resendWrap) resendWrap.style.display = 'none';

    const { ok, data } = await fetchAPI('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
    });

    if (ok) {
        pendingVerificationEmail = '';
        closeLoginModal();
        const meRes = await fetchAPI('/api/auth/me');
        if (meRes.ok && meRes.data.user && window.LTBCrypto) {
            try {
                const e2eeRes = await window.LTBCrypto.initForLogin(meRes.data.user.id, password);
                if (e2eeRes && e2eeRes.created && e2eeRes.recoveryCode) {
                    const box = document.getElementById('account-e2ee-recovery-box');
                    const val = document.getElementById('account-e2ee-recovery-value');
                    if (box && val) {
                        val.value = e2eeRes.recoveryCode;
                        box.style.display = 'block';
                    }
                    setTimeout(() => {
                        if (!document.body.classList.contains('zuordnung-share-mode')) {
                            alert(
                                '🔒 Ende-zu-Ende-Verschlüsselung aktiviert!\n\n' +
                                'Dein persönlicher Recovery-Code (bitte sicher aufbewahren, z. B. für Passwort-Reset):\n\n' +
                                e2eeRes.recoveryCode +
                                '\n\nDu findest ihn in dieser Sitzung auch unter „Account verwalten“.'
                            );
                        }
                    }, 200);
                }
            } catch (e) {
                console.warn('E2EE init on login failed:', e);
            }
        }
        await checkAuthStatus();
    } else {
        errEl.innerText = data.error || 'Fehler beim Anmelden.';
        errEl.style.display = 'block';
        if (data.needsVerification && resendWrap) {
            pendingVerificationEmail = data.email || email;
            resendWrap.style.display = 'block';
        }
    }
}

async function resendVerificationEmail() {
    const email = pendingVerificationEmail || document.getElementById('login-email')?.value?.trim() || '';
    const errEl = document.getElementById('login-error');
    const infoEl = document.getElementById('login-info');
    const btn = document.getElementById('login-resend-btn');
    if (!email) return;

    if (btn) btn.disabled = true;
    const { ok, data } = await fetchAPI('/api/auth/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email })
    });
    if (btn) btn.disabled = false;

    if (ok) {
        if (errEl) errEl.style.display = 'none';
        if (infoEl) {
            infoEl.innerText = data.message || 'Bestätigungs-E-Mail wurde erneut gesendet.';
            infoEl.style.display = 'block';
        }
    } else if (errEl) {
        errEl.innerText = data.error || 'E-Mail konnte nicht erneut gesendet werden.';
        errEl.style.display = 'block';
    }
}

async function submitRegister() {
    const email = document.getElementById('register-email').value.trim();
    const password = document.getElementById('register-password').value;
    const birth_date = document.getElementById('register-dob').value;
    const errEl = document.getElementById('register-error');
    const succEl = document.getElementById('register-success');
    const submitBtn = document.getElementById('register-submit-btn');

    errEl.style.display = 'none';
    if (succEl) succEl.style.display = 'none';

    if (!isValidEmailClient(email)) {
        errEl.innerText = 'Bitte gib eine gültige E-Mail-Adresse ein.';
        errEl.style.display = 'block';
        return;
    }
    if (!password || password.length < 6 || !birth_date) {
        errEl.innerText = 'Bitte E-Mail, Passwort (min. 6 Zeichen) und Geburtsdatum angeben.';
        errEl.style.display = 'block';
        return;
    }

    if (submitBtn) submitBtn.disabled = true;
    const { ok, data } = await fetchAPI('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, password, birth_date })
    });
    if (submitBtn) submitBtn.disabled = false;

    if (ok) {
        if (data.verificationRequired && succEl) {
            pendingVerificationEmail = email;
            succEl.innerText = 'Fast geschafft! Wir haben dir einen Bestätigungslink an ' + email + ' gesendet. Bitte bestätige deine E-Mail-Adresse, bevor du dich anmeldest.';
            succEl.style.display = 'block';
            document.getElementById('register-password').value = '';
        } else {
            closeRegisterModal();
            alert('Erfolgreich registriert. Du kannst dich jetzt anmelden.');
            openLoginModal();
        }
    } else {
        errEl.innerText = data.error || 'Fehler bei der Registrierung.';
        errEl.style.display = 'block';
    }
}

async function logout() {
    if (window.LTBCrypto && typeof window.LTBCrypto.clearOnLogout === 'function') {
        await window.LTBCrypto.clearOnLogout();
    }
    await fetchAPI('/api/auth/logout', { method: 'POST' });
    await checkAuthStatus();
}

async function submitResetPassword() {
    const email = document.getElementById('reset-email').value;
    const birth_date = document.getElementById('reset-dob').value;
    const new_password = document.getElementById('reset-new-password').value;
    const recovery_code = document.getElementById('reset-recovery-code')?.value?.trim() || '';
    const errEl = document.getElementById('reset-password-error');
    const succEl = document.getElementById('reset-password-success');
    
    errEl.style.display = 'none';
    succEl.style.display = 'none';
    
    const { ok, data } = await fetchAPI('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ email, birth_date, new_password })
    });
    
    if (ok) {
        let extraMsg = '';
        if (recovery_code && window.LTBCrypto) {
            // Log in transiently so /api/auth/e2ee can re-wrap the master key with the new password
            const loginRes = await fetchAPI('/api/auth/login', {
                method: 'POST',
                body: JSON.stringify({ email, password: new_password })
            });
            if (loginRes.ok) {
                try {
                    await window.LTBCrypto.rewrapAfterPasswordReset(recovery_code, new_password);
                    extraMsg = ' Dein E2EE-Tresor wurde mit dem neuen Passwort verknüpft.';
                } catch (e) {
                    extraMsg = ' Hinweis: Recovery-Code passte nicht zum E2EE-Tresor.';
                }
                await fetchAPI('/api/auth/logout', { method: 'POST' });
            }
        }
        succEl.innerText = 'Dein Passwort wurde erfolgreich zurückgesetzt. Du kannst dich nun anmelden.' + extraMsg;
        succEl.style.display = 'block';
        setTimeout(() => {
            closeResetPasswordModal();
            openLoginModal();
        }, 2500);
    } else {
        errEl.innerText = data.error || 'Fehler beim Zurücksetzen.';
        errEl.style.display = 'block';
    }
}

async function submitChangeEmail() {
    const email = document.getElementById('account-email').value;
    const errEl = document.getElementById('account-error');
    const succEl = document.getElementById('account-success');
    
    errEl.style.display = 'none';
    succEl.style.display = 'none';
    
    const { ok, data } = await fetchAPI('/api/auth/me', {
        method: 'PUT',
        body: JSON.stringify({ email })
    });
    
    if (ok) {
        succEl.innerText = 'E-Mail erfolgreich geändert.';
        succEl.style.display = 'block';
        await checkAuthStatus();
    } else {
        errEl.innerText = data.error || 'Fehler beim Ändern der E-Mail.';
        errEl.style.display = 'block';
    }
}

// Cloud Sync logic
let currentProjects = {};

function clearToolState(toolName) {
    if (toolName === 'mindmap' && typeof resetMindmapState === 'function') {
        resetMindmapState();
        if (typeof centerViewport === 'function') centerViewport();
    } else if (toolName === 'kanban' && typeof kanbanState !== 'undefined') {
        kanbanState.columns = [
            { id: 'col1', title: 'Aufgaben', cardIds: [] },
            { id: 'col2', title: 'In Bearbeitung', cardIds: [] },
            { id: 'col3', title: 'Erledigt', cardIds: [] }
        ];
        kanbanState.cards = {};
        if (typeof renderKanban === 'function') renderKanban();
        if (typeof saveAppState === 'function') saveAppState();
    } else if (toolName === 'flashcards' && typeof flashcards !== 'undefined') {
        flashcards.length = 0;
        if (typeof renderFlashcardList === 'function') renderFlashcardList();
        if (typeof saveAppState === 'function') saveAppState();
    } else if (toolName === 'entschuldigungen') {
        document.querySelectorAll('#entschuldigung-generator input, #entschuldigung-generator textarea').forEach(el => {
            if (el.type === 'checkbox') el.checked = false;
            else el.value = '';
        });
        if (typeof checkAbsenceDuration === 'function') checkAbsenceDuration();
    }
}

async function fetchAllCloudProjects(loadActiveProject = false) {
    const { ok, data } = await fetchAPI('/api/projects');
    if (!ok) return;

    const projects = data.projects || [];
    currentProjects = {};
    
    // Group by tool
    ['mindmap', 'kanban', 'flashcards', 'entschuldigungen'].forEach(tool => {
        const toolProjects = projects.filter(p => p.tool_name === tool);
        currentProjects[tool] = toolProjects;
        
        const selectEl = document.getElementById(`cloud-dropdown-${tool}`);
        if (!selectEl) return;
        
        const currentVal = selectEl.value;
        
        // Keep first option
        selectEl.innerHTML = `<option value="">-- Cloud-Projekte --</option>`;
        
        toolProjects.forEach(p => {
            const opt = document.createElement('option');
            opt.value = p.id;
            const dateStr = new Date(p.updated_at).toLocaleString('de-DE');
            opt.innerText = `${p.project_name} (${dateStr})`;
            selectEl.appendChild(opt);
        });

        // Decrypt project names asynchronously when E2EE vault is unlocked
        if (window.LTBCrypto && window.LTBCrypto.isUnlocked()) {
            const masterKey = window.LTBCrypto.getMasterKey();
            toolProjects.forEach(async (p, idx) => {
                if (window.LTBCrypto.isEncryptedString(p.project_name)) {
                    try {
                        const plainName = await window.LTBCrypto.decryptString(masterKey, p.project_name);
                        p.project_name_plain = plainName;
                        const opt = selectEl.options[idx + 1];
                        if (opt && opt.value === p.id) {
                            const dateStr = new Date(p.updated_at).toLocaleString('de-DE');
                            opt.innerText = `🔒 ${plainName} (${dateStr})`;
                        }
                    } catch (_) {}
                }
            });
        }

        // Restore last selected project from localStorage
        const lastProjectId = localStorage.getItem(`cloud_last_project_${tool}`);
        const targetId = currentVal || lastProjectId;
        if (targetId && toolProjects.some(p => p.id === targetId)) {
            selectEl.value = targetId;
            // Only load data if explicitly requested (e.g. login or initial page restore)
            if (loadActiveProject) {
                loadProjectData(targetId, tool);
            }
        } else {
            selectEl.value = "";
            if (loadActiveProject) {
                clearToolState(tool);
            }
        }
    });
}

// Automatically fetch projects when auth updates
const originalUpdateAuthUI = updateAuthUI;
updateAuthUI = function(isLoggedIn) {
    originalUpdateAuthUI(isLoggedIn);
    if (isLoggedIn) {
        fetchAllCloudProjects(true);
    }
    if (window.fastbuzzApp && typeof window.fastbuzzApp.onAuthChanged === 'function') {
        window.fastbuzzApp.onAuthChanged(isLoggedIn, currentUser);
    }
    if (window.shortenerTool && typeof window.shortenerTool.onAuthChanged === 'function') {
        window.shortenerTool.onAuthChanged(Boolean(isLoggedIn && currentUser && currentUser.canUseShortener));
    }
    if (window.wheelTool && typeof window.wheelTool.onAuthChanged === 'function') {
        window.wheelTool.onAuthChanged(Boolean(isLoggedIn));
    }
    if (window.zuordnungenTool && typeof window.zuordnungenTool.onAuthChanged === 'function') {
        window.zuordnungenTool.onAuthChanged(Boolean(isLoggedIn), currentUser);
    }
};

async function handleCloudProjectSelect(toolName, projectId) {
    if (!projectId) {
        localStorage.removeItem(`cloud_last_project_${toolName}`);
        clearToolState(toolName);
        return;
    }
    localStorage.setItem(`cloud_last_project_${toolName}`, projectId);
    await loadProjectData(projectId, toolName);
}

async function saveToCloud(toolName, forceNew = false) {
    if (!currentUser) {
        if (typeof saveAppState === 'function') saveAppState();
        alert('Projekt wurde lokal im Browser gesichert. Bitte melde dich an, um es dauerhaft in der Cloud zu speichern.');
        return;
    }
    
    const selectEl = document.getElementById(`cloud-dropdown-${toolName}`);
    const selectedProjectId = selectEl ? selectEl.value : '';
    
    let isNew = forceNew || !selectedProjectId;
    let projectName = null;
    
    if (isNew) {
        projectName = prompt(`Wie soll das neue ${toolName}-Projekt heißen?`);
        if (!projectName) return;
    }
    
    let plainPayload = null;
    if (toolName === 'mindmap') {
        plainPayload = { xml: serializeMindmapToXML() };
    } else if (toolName === 'kanban') {
        plainPayload = { xml: generateKanbanXML() };
    } else if (toolName === 'flashcards') {
        plainPayload = { xml: generateFlashcardsXML() };
    } else if (toolName === 'entschuldigungen') {
        const data = getExcuseData();
        data.signature = null;
        plainPayload = data;
    }

    const useE2ee = Boolean(
        window.LTBCrypto
        && window.LTBCrypto.isUnlocked()
        && !(toolName === 'kanban' && window.LTBCrypto.isKanbanMcpCompatEnabled())
    );
    const masterKey = useE2ee ? window.LTBCrypto.getMasterKey() : null;
    const dataJson = useE2ee
        ? JSON.stringify(await window.LTBCrypto.encryptJson(masterKey, plainPayload))
        : JSON.stringify(plainPayload);

    let url = '/api/projects';
    let method = 'POST';
    let bodyObj = { tool_name: toolName, data_json: dataJson };
    
    if (!isNew) {
        url = `/api/projects/${selectedProjectId}`;
        method = 'PUT';
    } else {
        bodyObj.project_name = useE2ee
            ? await window.LTBCrypto.encryptString(masterKey, projectName)
            : projectName;
    }
    
    const { ok, data } = await fetchAPI(url, {
        method: method,
        body: JSON.stringify(bodyObj)
    });
    
    if (ok) {
        const activeId = (isNew && data.id) ? data.id : selectedProjectId;
        if (activeId) {
            localStorage.setItem(`cloud_last_project_${toolName}`, activeId);
        }
        if (selectEl && activeId) {
            selectEl.value = activeId;
        }
        if (typeof saveAppState === 'function') {
            saveAppState();
        }
        // Refresh dropdown without reloading/clearing the canvas state!
        await fetchAllCloudProjects(false);
        if (selectEl && activeId) {
            selectEl.value = activeId;
        }
        alert('Erfolgreich in der Cloud gespeichert!');
    } else {
        alert('Fehler beim Speichern: ' + (data.error || 'Unbekannt'));
    }
}

async function renameCloudProject(toolName) {
    if (!currentUser) {
        alert('Bitte melde dich an, um Projekte umzubenennen.');
        return;
    }
    const projectSelect = document.getElementById(`cloud-dropdown-${toolName}`);
    const projectId = projectSelect.value;
    if (!projectId) {
        alert('Bitte wähle zuerst ein Projekt aus, das du umbenennen möchtest.');
        return;
    }
    
    const newName = prompt('Wie soll das Projekt heißen?', projectSelect.options[projectSelect.selectedIndex].text);
    if (!newName || newName.trim() === '') return;
    
    try {
        const useE2ee = Boolean(
            window.LTBCrypto
            && window.LTBCrypto.isUnlocked()
            && !(toolName === 'kanban' && window.LTBCrypto.isKanbanMcpCompatEnabled())
        );
        const projectNamePayload = useE2ee
            ? await window.LTBCrypto.encryptString(window.LTBCrypto.getMasterKey(), newName.trim())
            : newName.trim();
        const { data, ok } = await fetchAPI(`/api/projects/${projectId}`, {
            method: 'PUT',
            body: JSON.stringify({ project_name: projectNamePayload })
        });
        
        if (!ok) {
            alert('Fehler beim Umbenennen: ' + (data.error || 'Unbekannter Fehler'));
            return;
        }
        
        await fetchAllCloudProjects(false);
    } catch (e) {
        console.error(e);
        alert('Ein Fehler ist aufgetreten.');
    }
}

async function deleteCloudProject(toolName) {
    if (!currentUser) {
        alert('Bitte melde dich an, um Projekte zu löschen.');
        return;
    }
    const projectSelect = document.getElementById(`cloud-dropdown-${toolName}`);
    const projectId = projectSelect.value;
    if (!projectId) {
        alert('Bitte wähle zuerst ein Projekt aus, das du löschen möchtest.');
        return;
    }
    
    if (!confirm(`Bist du sicher, dass du "${projectSelect.options[projectSelect.selectedIndex].text}" unwiderruflich löschen möchtest?`)) {
        return;
    }
    
    try {
        const { data, ok } = await fetchAPI(`/api/projects/${projectId}`, {
            method: 'DELETE'
        });
        
        if (!ok) {
            alert('Fehler beim Löschen: ' + (data.error || 'Unbekannter Fehler'));
            return;
        }
        
        clearToolState(toolName);
        localStorage.removeItem(`cloud_last_project_${toolName}`);
        
        await fetchAllCloudProjects(false);
    } catch (e) {
        console.error(e);
        alert('Ein Fehler ist aufgetreten.');
    }
}

async function loadProjectData(projectId, toolName) {
    const { ok, data } = await fetchAPI(`/api/projects/${projectId}`);
    if (!ok) {
        alert('Fehler beim Laden des Projekts.');
        return;
    }
    
    let parsedData;
    try {
        if (window.LTBCrypto && window.LTBCrypto.isEncryptedEnvelope(data.project.data_json)) {
            parsedData = await window.LTBCrypto.decryptJson(window.LTBCrypto.getMasterKey(), data.project.data_json);
        } else {
            parsedData = JSON.parse(data.project.data_json);
        }
    } catch (err) {
        alert('Dieses Projekt ist verschlüsselt. Bitte entsperre zuerst deinen E2EE-Tresor.');
        return;
    }
    
    if (toolName === 'mindmap') {
        resetMindmapState();
        parseXML(parsedData.xml);
        fitToScreen();
    } else if (toolName === 'kanban') {
        parseKanbanXML(parsedData.xml);
        renderKanban();
        saveAppState();
    } else if (toolName === 'flashcards') {
        parseFlashcardsXML(parsedData.xml);
        renderFlashcardList();
        saveAppState();
    } else if (toolName === 'entschuldigungen') {
        loadExcuseDataToUI(parsedData);
    }
}

function loadExcuseDataToUI(data) {
    if(data.name) document.getElementById('excuse-name').value = data.name;
    if(data.dob) document.getElementById('excuse-dob').value = data.dob;
    if(data.class) document.getElementById('excuse-class').value = data.class;
    if(data.teacher) document.getElementById('excuse-teacher').value = data.teacher;
    if(data.adult !== undefined) document.getElementById('excuse-adult').checked = data.adult;
    if(data.attest !== undefined) document.getElementById('excuse-attest').checked = data.attest;
    if(data.attestDate) document.getElementById('excuse-attest-date').value = data.attestDate;
    if(data.missedFrom) document.getElementById('excuse-missed-from').value = data.missedFrom;
    if(data.missedTo) document.getElementById('excuse-missed-to').value = data.missedTo;
    if(data.hours) document.getElementById('excuse-hours').value = data.hours;
    if(data.minutes) document.getElementById('excuse-minutes').value = data.minutes;
    if(data.reason) document.getElementById('excuse-reason').value = data.reason;
    if(data.today) document.getElementById('excuse-today').value = data.today;
    
    toggleAttestDate();
    checkAbsenceDuration();
    clearSignature();
}

// Start auth check when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    checkAuthStatus();

    const params = new URLSearchParams(window.location.search);
    const verified = params.get('verified');
    if (verified) {
        params.delete('verified');
        const nextUrl = window.location.pathname + (params.toString() ? `?${params.toString()}` : '') + window.location.hash;
        window.history.replaceState({}, '', nextUrl);

        if (typeof openLoginModal === 'function') openLoginModal();
        const errEl = document.getElementById('login-error');
        const infoEl = document.getElementById('login-info');
        if (verified === '1' && infoEl) {
            infoEl.innerText = 'Deine E-Mail-Adresse wurde bestätigt! Du kannst dich jetzt anmelden.';
            infoEl.style.display = 'block';
        } else if (errEl) {
            errEl.innerText = verified === 'expired'
                ? 'Der Bestätigungslink ist abgelaufen. Bitte fordere nach der Anmeldung einen neuen Link an.'
                : 'Der Bestätigungslink ist ungültig.';
            errEl.style.display = 'block';
        }
    }
});

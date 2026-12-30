// js/e2ee.js — Plattformweite Zero-Knowledge Ende-zu-Ende-Verschlüsselung (Web Crypto API)
// Nutzt AES-256-GCM für Daten und PBKDF2-SHA256 (210.000 Iterationen) für Master-Key-Wrapping.
(function (root) {
    'use strict';

    const PBKDF2_ITERATIONS = 210000;
    const IDB_NAME = 'lerntoolbox_e2ee_vault';
    const IDB_STORE = 'keys';
    const MCP_COMPAT_KEY = 'ltb_kanban_mcp_unencrypted';
    const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

    const textEncoder = new TextEncoder();
    const textDecoder = new TextDecoder();

    function getSubtle() {
        const c = (typeof globalThis !== 'undefined' && globalThis.crypto) || (typeof window !== 'undefined' && window.crypto);
        if (!c || !c.subtle) {
            throw new Error('Web Crypto API ist in diesem Browser/Kontext nicht verfügbar (HTTPS erforderlich).');
        }
        return c.subtle;
    }

    function getRandomBytes(length) {
        const arr = new Uint8Array(length);
        const c = (typeof globalThis !== 'undefined' && globalThis.crypto) || (typeof window !== 'undefined' && window.crypto);
        c.getRandomValues(arr);
        return arr;
    }

    function bytesToBase64Url(bytes) {
        const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        let bin = '';
        for (let i = 0; i < u8.length; i++) {
            bin += String.fromCharCode(u8[i]);
        }
        const b64 = (typeof btoa === 'function')
            ? btoa(bin)
            : Buffer.from(u8).toString('base64');
        return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    function base64UrlToBytes(str) {
        const clean = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
        const padLen = (4 - (clean.length % 4)) % 4;
        const padded = clean + '='.repeat(padLen);
        if (typeof atob === 'function') {
            const bin = atob(padded);
            const out = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) {
                out[i] = bin.charCodeAt(i);
            }
            return out;
        }
        return new Uint8Array(Buffer.from(padded, 'base64'));
    }

    async function sha256Hex(input) {
        const subtle = getSubtle();
        const data = textEncoder.encode(String(input ?? ''));
        const hash = await subtle.digest('SHA-256', data);
        return Array.from(new Uint8Array(hash))
            .map(b => b.toString(16).padStart(2, '0'))
            .join('');
    }

    function generateRecoveryCode() {
        const bytes = getRandomBytes(16);
        let raw = '';
        for (let i = 0; i < 16; i++) {
            raw += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
        }
        return `LTB-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
    }

    function normalizeRecoveryCode(code) {
        return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    }

    async function deriveKeyFromSecret(secret, saltBytes, iterations = PBKDF2_ITERATIONS) {
        const subtle = getSubtle();
        const keyMaterial = await subtle.importKey(
            'raw',
            textEncoder.encode(String(secret ?? '')),
            'PBKDF2',
            false,
            ['deriveKey']
        );
        return subtle.deriveKey(
            {
                name: 'PBKDF2',
                salt: saltBytes,
                iterations,
                hash: 'SHA-256'
            },
            keyMaterial,
            { name: 'AES-GCM', length: 256 },
            false,
            ['encrypt', 'decrypt']
        );
    }

    async function generateAesKey(extractable = true) {
        return getSubtle().generateKey(
            { name: 'AES-GCM', length: 256 },
            extractable,
            ['encrypt', 'decrypt']
        );
    }

    async function exportRawKey(key) {
        const raw = await getSubtle().exportKey('raw', key);
        return new Uint8Array(raw);
    }

    async function importRawKey(rawBytes, extractable = false) {
        const u8 = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
        return getSubtle().importKey(
            'raw',
            u8,
            { name: 'AES-GCM', length: 256 },
            extractable,
            ['encrypt', 'decrypt']
        );
    }

    function isEncryptedEnvelope(val) {
        if (!val) return false;
        let obj = val;
        if (typeof val === 'string') {
            if (!val.trim().startsWith('{') || !val.includes('"__e2ee__"')) return false;
            try { obj = JSON.parse(val); } catch { return false; }
        }
        return Boolean(
            obj &&
            typeof obj === 'object' &&
            !Array.isArray(obj) &&
            obj.__e2ee__ === 1 &&
            obj.alg === 'AES-256-GCM' &&
            typeof obj.iv === 'string' &&
            typeof obj.ct === 'string'
        );
    }

    function isEncryptedString(val) {
        return typeof val === 'string' && val.startsWith('e2ee:v1:');
    }

    async function encryptBytes(key, plaintextBytes) {
        const subtle = getSubtle();
        const iv = getRandomBytes(12);
        const ct = await subtle.encrypt(
            { name: 'AES-GCM', iv },
            key,
            plaintextBytes
        );
        return {
            iv: bytesToBase64Url(iv),
            ct: bytesToBase64Url(new Uint8Array(ct))
        };
    }

    async function decryptBytes(key, ivB64u, ctB64u) {
        const subtle = getSubtle();
        const iv = base64UrlToBytes(ivB64u);
        const ct = base64UrlToBytes(ctB64u);
        const pt = await subtle.decrypt(
            { name: 'AES-GCM', iv },
            key,
            ct
        );
        return new Uint8Array(pt);
    }

    async function encryptJson(key, obj) {
        if (!key) throw new Error('Verschlüsselungsschlüssel nicht verfügbar.');
        const pt = textEncoder.encode(JSON.stringify(obj));
        const { iv, ct } = await encryptBytes(key, pt);
        return {
            __e2ee__: 1,
            alg: 'AES-256-GCM',
            iv,
            ct
        };
    }

    async function decryptJson(key, envelopeOrPlain) {
        if (envelopeOrPlain == null) return null;
        if (!isEncryptedEnvelope(envelopeOrPlain)) {
            if (typeof envelopeOrPlain === 'string') {
                try { return JSON.parse(envelopeOrPlain); } catch { return envelopeOrPlain; }
            }
            return envelopeOrPlain;
        }
        if (!key) {
            throw new Error('Tresor ist gesperrt. Bitte zuerst mit Passwort oder Recovery-Code entsperren.');
        }
        const envObj = typeof envelopeOrPlain === 'string' ? JSON.parse(envelopeOrPlain) : envelopeOrPlain;
        const ptBytes = await decryptBytes(key, envObj.iv, envObj.ct);
        return JSON.parse(textDecoder.decode(ptBytes));
    }

    async function encryptString(key, str) {
        if (!key) throw new Error('Verschlüsselungsschlüssel nicht verfügbar.');
        const pt = textEncoder.encode(String(str ?? ''));
        const { iv, ct } = await encryptBytes(key, pt);
        return `e2ee:v1:${iv}:${ct}`;
    }

    async function decryptString(key, val) {
        if (typeof val !== 'string') return val == null ? '' : String(val);
        if (!isEncryptedString(val)) return val;
        if (!key) return '🔒 Verschlüsselt';
        const parts = val.split(':');
        if (parts.length !== 4) return val;
        const ptBytes = await decryptBytes(key, parts[2], parts[3]);
        return textDecoder.decode(ptBytes);
    }

    async function wrapRawBytes(kek, rawKeyBytes) {
        const { iv, ct } = await encryptBytes(kek, rawKeyBytes);
        return `v1:${iv}:${ct}`;
    }

    async function unwrapRawBytes(kek, wrappedStr) {
        if (typeof wrappedStr !== 'string' || !wrappedStr.startsWith('v1:')) {
            throw new Error('Ungültiges Schlüssel-Format.');
        }
        const parts = wrappedStr.split(':');
        if (parts.length !== 3) {
            throw new Error('Ungültiges Schlüssel-Format.');
        }
        return decryptBytes(kek, parts[1], parts[2]);
    }

    // IndexedDB Keystore (stores non-extractable CryptoKey per userId)
    function openVaultDb() {
        return new Promise((resolve, reject) => {
            if (typeof indexedDB === 'undefined') {
                reject(new Error('IndexedDB not available'));
                return;
            }
            const req = indexedDB.open(IDB_NAME, 1);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(IDB_STORE)) {
                    db.createObjectStore(IDB_STORE);
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
        });
    }

    async function storeMasterKeyIdb(userId, nonExtractableKey) {
        if (!userId) return;
        try {
            const db = await openVaultDb();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(IDB_STORE, 'readwrite');
                tx.objectStore(IDB_STORE).put(nonExtractableKey, String(userId));
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
            db.close();
        } catch (_) {
            // Private mode / blocked IndexedDB -> memory fallback remains active
        }
    }

    async function loadMasterKeyIdb(userId) {
        if (!userId) return null;
        try {
            const db = await openVaultDb();
            const key = await new Promise((resolve, reject) => {
                const tx = db.transaction(IDB_STORE, 'readonly');
                const req = tx.objectStore(IDB_STORE).get(String(userId));
                req.onsuccess = () => resolve(req.result || null);
                req.onerror = () => reject(req.error);
            });
            db.close();
            return key || null;
        } catch (_) {
            return null;
        }
    }

    async function clearVaultIdb() {
        try {
            const db = await openVaultDb();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(IDB_STORE, 'readwrite');
                tx.objectStore(IDB_STORE).clear();
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
            db.close();
        } catch (_) {
            // ignore
        }
    }

    // Active runtime state
    const state = {
        userId: null,
        status: 'locked', // 'unlocked' | 'locked' | 'unconfigured' | 'guest'
        masterKey: null,  // non-extractable CryptoKey
        pendingRecoveryCode: null,
        lastMeta: null,
        listeners: new Set()
    };

    function notifyListeners() {
        const snapshot = {
            userId: state.userId,
            status: state.status,
            unlocked: Boolean(state.masterKey),
            hasPendingRecoveryCode: Boolean(state.pendingRecoveryCode)
        };
        state.listeners.forEach(fn => {
            try { fn(snapshot); } catch (_) {}
        });
    }

    async function apiJson(url, options = {}) {
        const res = await fetch(url, {
            ...options,
            headers: {
                'Content-Type': 'application/json',
                ...(options.headers || {})
            }
        });
        const data = await res.json().catch(() => ({}));
        return { ok: res.ok, status: res.status, data };
    }

    async function createAndUploadVault(userId, password) {
        const saltBytes = getRandomBytes(16);
        const masterExtractable = await generateAesKey(true);
        const rawMaster = await exportRawKey(masterExtractable);
        const pwKek = await deriveKeyFromSecret(password, saltBytes);
        const wrappedKey = await wrapRawBytes(pwKek, rawMaster);

        const recoveryCode = generateRecoveryCode();
        const recKek = await deriveKeyFromSecret(normalizeRecoveryCode(recoveryCode), saltBytes);
        const recoveryWrappedKey = await wrapRawBytes(recKek, rawMaster);

        const saltB64u = bytesToBase64Url(saltBytes);
        const { ok, data } = await apiJson('/api/auth/e2ee', {
            method: 'PUT',
            body: JSON.stringify({
                salt: saltB64u,
                wrapped_key: wrappedKey,
                recovery_wrapped_key: recoveryWrappedKey,
                version: 1
            })
        });
        if (!ok) {
            throw new Error(data.error || 'E2EE-Schlüssel konnten nicht gespeichert werden.');
        }

        const nonExtractable = await importRawKey(rawMaster, false);
        rawMaster.fill(0);

        state.userId = userId;
        state.masterKey = nonExtractable;
        state.status = 'unlocked';
        state.pendingRecoveryCode = recoveryCode;
        state.lastMeta = { salt: saltB64u, wrapped_key: wrappedKey, recovery_wrapped_key: recoveryWrappedKey, version: 1 };
        await storeMasterKeyIdb(userId, nonExtractable);
        notifyListeners();
        return { status: 'unlocked', created: true, recoveryCode };
    }

    async function initForLogin(userId, password) {
        if (!userId || !password) return { status: 'locked' };
        const { ok, data } = await apiJson('/api/auth/e2ee');
        if (!ok) {
            return { status: 'locked', error: data.error || 'Fehler beim Laden der E2EE-Schlüssel.' };
        }
        if (!data.configured) {
            return createAndUploadVault(userId, password);
        }
        state.lastMeta = data;
        return unlockWithPassword(userId, password, data);
    }

    async function restoreSession(userId) {
        if (!userId) {
            state.userId = null;
            state.masterKey = null;
            state.status = 'guest';
            notifyListeners();
            return { status: 'guest' };
        }
        state.userId = userId;

        if (state.masterKey && state.status === 'unlocked') {
            return { status: 'unlocked' };
        }

        const storedKey = await loadMasterKeyIdb(userId);
        if (storedKey) {
            state.masterKey = storedKey;
            state.status = 'unlocked';
            notifyListeners();
            return { status: 'unlocked' };
        }

        const { ok, data } = await apiJson('/api/auth/e2ee');
        if (!ok) {
            state.status = 'locked';
            notifyListeners();
            return { status: 'locked' };
        }
        if (!data.configured) {
            state.status = 'unconfigured';
            state.lastMeta = null;
            notifyListeners();
            return { status: 'unconfigured' };
        }
        state.lastMeta = data;
        state.status = 'locked';
        notifyListeners();
        return { status: 'locked', configured: true };
    }

    async function unlockWithPassword(userId, password, prefetchedMeta = null) {
        const meta = prefetchedMeta || (await apiJson('/api/auth/e2ee')).data;
        if (!meta || !meta.configured) {
            return createAndUploadVault(userId, password);
        }
        const saltBytes = base64UrlToBytes(meta.salt);
        const pwKek = await deriveKeyFromSecret(password, saltBytes);
        const rawMaster = await unwrapRawBytes(pwKek, meta.wrapped_key);
        const nonExtractable = await importRawKey(rawMaster, false);
        rawMaster.fill(0);

        state.userId = userId;
        state.masterKey = nonExtractable;
        state.status = 'unlocked';
        state.lastMeta = meta;
        await storeMasterKeyIdb(userId, nonExtractable);
        notifyListeners();
        return { status: 'unlocked', created: false };
    }

    async function unlockWithRecoveryCode(userId, recoveryCode) {
        const { ok, data: meta } = await apiJson('/api/auth/e2ee');
        if (!ok || !meta || !meta.configured || !meta.recovery_wrapped_key) {
            throw new Error('Kein Recovery-Code für diesen Account hinterlegt.');
        }
        const saltBytes = base64UrlToBytes(meta.salt);
        const recKek = await deriveKeyFromSecret(normalizeRecoveryCode(recoveryCode), saltBytes);
        const rawMaster = await unwrapRawBytes(recKek, meta.recovery_wrapped_key);
        const nonExtractable = await importRawKey(rawMaster, false);
        rawMaster.fill(0);

        state.userId = userId;
        state.masterKey = nonExtractable;
        state.status = 'unlocked';
        state.lastMeta = meta;
        await storeMasterKeyIdb(userId, nonExtractable);
        notifyListeners();
        return { status: 'unlocked' };
    }

    async function regenerateRecoveryCode(password) {
        if (!password) throw new Error('Bitte Passwort zur Bestätigung eingeben.');
        const { ok, data: meta } = await apiJson('/api/auth/e2ee');
        if (!ok || !meta || !meta.configured) {
            throw new Error('E2EE-Tresor ist noch nicht eingerichtet.');
        }
        const saltBytes = base64UrlToBytes(meta.salt);
        const pwKek = await deriveKeyFromSecret(password, saltBytes);
        const rawMaster = await unwrapRawBytes(pwKek, meta.wrapped_key);

        const newRecoveryCode = generateRecoveryCode();
        const recKek = await deriveKeyFromSecret(normalizeRecoveryCode(newRecoveryCode), saltBytes);
        const recoveryWrappedKey = await wrapRawBytes(recKek, rawMaster);
        rawMaster.fill(0);

        const putRes = await apiJson('/api/auth/e2ee', {
            method: 'PUT',
            body: JSON.stringify({
                salt: meta.salt,
                wrapped_key: meta.wrapped_key,
                recovery_wrapped_key: recoveryWrappedKey,
                version: meta.version || 1
            })
        });
        if (!putRes.ok) {
            throw new Error(putRes.data.error || 'Neuer Recovery-Code konnte nicht gespeichert werden.');
        }
        state.pendingRecoveryCode = newRecoveryCode;
        state.lastMeta = { ...meta, recovery_wrapped_key: recoveryWrappedKey };
        notifyListeners();
        return newRecoveryCode;
    }

    async function rewrapAfterPasswordReset(recoveryCode, newPassword) {
        const { ok, data: meta } = await apiJson('/api/auth/e2ee');
        if (!ok || !meta || !meta.configured || !meta.recovery_wrapped_key) {
            throw new Error('Kein bestehender Recovery-Tresor gefunden.');
        }
        const oldSalt = base64UrlToBytes(meta.salt);
        const oldRecKek = await deriveKeyFromSecret(normalizeRecoveryCode(recoveryCode), oldSalt);
        const rawMaster = await unwrapRawBytes(oldRecKek, meta.recovery_wrapped_key);

        const newSalt = getRandomBytes(16);
        const newPwKek = await deriveKeyFromSecret(newPassword, newSalt);
        const newWrapped = await wrapRawBytes(newPwKek, rawMaster);

        const newRecKek = await deriveKeyFromSecret(normalizeRecoveryCode(recoveryCode), newSalt);
        const newRecWrapped = await wrapRawBytes(newRecKek, rawMaster);
        rawMaster.fill(0);

        const putRes = await apiJson('/api/auth/e2ee', {
            method: 'PUT',
            body: JSON.stringify({
                salt: bytesToBase64Url(newSalt),
                wrapped_key: newWrapped,
                recovery_wrapped_key: newRecWrapped,
                version: meta.version || 1
            })
        });
        if (!putRes.ok) {
            throw new Error(putRes.data.error || 'Tresor konnte nicht mit neuem Passwort verknüpft werden.');
        }
        return true;
    }

    async function wrapListKey(rawListKeyBytes) {
        if (!state.masterKey) {
            throw new Error('Tresor ist gesperrt. Bitte melde dich an oder entsperre deinen Tresor.');
        }
        return wrapRawBytes(state.masterKey, rawListKeyBytes);
    }

    async function unwrapListKey(wrappedStr) {
        if (!state.masterKey) {
            throw new Error('Tresor ist gesperrt.');
        }
        return unwrapRawBytes(state.masterKey, wrappedStr);
    }

    async function clearOnLogout() {
        state.userId = null;
        state.masterKey = null;
        state.status = 'guest';
        state.pendingRecoveryCode = null;
        state.lastMeta = null;
        await clearVaultIdb();
        notifyListeners();
    }

    function isKanbanMcpCompatEnabled() {
        try {
            return localStorage.getItem(MCP_COMPAT_KEY) === '1';
        } catch (_) {
            return false;
        }
    }

    function setKanbanMcpCompat(enabled) {
        try {
            if (enabled) localStorage.setItem(MCP_COMPAT_KEY, '1');
            else localStorage.removeItem(MCP_COMPAT_KEY);
        } catch (_) {}
    }

    function getMasterKey() {
        return state.masterKey;
    }

    function isUnlocked() {
        return Boolean(state.masterKey && state.status === 'unlocked');
    }

    function getStatus() {
        return state.status;
    }

    function consumePendingRecoveryCode() {
        const code = state.pendingRecoveryCode;
        state.pendingRecoveryCode = null;
        notifyListeners();
        return code;
    }

    function onStatusChange(fn) {
        if (typeof fn === 'function') state.listeners.add(fn);
        return () => state.listeners.delete(fn);
    }

    const LTBCrypto = {
        PBKDF2_ITERATIONS,
        bytesToBase64Url,
        base64UrlToBytes,
        sha256Hex,
        generateRecoveryCode,
        normalizeRecoveryCode,
        deriveKeyFromSecret,
        generateAesKey,
        exportRawKey,
        importRawKey,
        isEncryptedEnvelope,
        isEncryptedString,
        encryptJson,
        decryptJson,
        encryptString,
        decryptString,
        wrapRawBytes,
        unwrapRawBytes,
        initForLogin,
        restoreSession,
        unlockWithPassword,
        unlockWithRecoveryCode,
        regenerateRecoveryCode,
        rewrapAfterPasswordReset,
        wrapListKey,
        unwrapListKey,
        clearOnLogout,
        getMasterKey,
        isUnlocked,
        getStatus,
        consumePendingRecoveryCode,
        onStatusChange,
        isKanbanMcpCompatEnabled,
        setKanbanMcpCompat
    };

    root.LTBCrypto = LTBCrypto;
})(typeof globalThis !== 'undefined' ? globalThis : window);

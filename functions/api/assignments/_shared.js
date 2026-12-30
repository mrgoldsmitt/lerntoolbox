// Shared helpers for E2EE Zuordnungslisten (assignment_lists / assignment_entries)

export function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store'
        }
    });
}

export function bytesToBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
        bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function generateShareToken() {
    const bytes = new Uint8Array(16); // 128-bit unguessable token
    crypto.getRandomValues(bytes);
    return bytesToBase64Url(bytes);
}

export async function sha256Hex(input) {
    const data = new TextEncoder().encode(String(input ?? ''));
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
}

export function isValidEnvelopeString(val) {
    if (typeof val !== 'string' || val.length < 30 || val.length > 1024 * 1024) return false;
    try {
        const parsed = JSON.parse(val);
        return Boolean(
            parsed &&
            typeof parsed === 'object' &&
            !Array.isArray(parsed) &&
            parsed.__e2ee__ === 1 &&
            parsed.alg === 'AES-256-GCM' &&
            typeof parsed.iv === 'string' &&
            parsed.iv.length >= 12 &&
            typeof parsed.ct === 'string' &&
            parsed.ct.length >= 12
        );
    } catch {
        return false;
    }
}

export function normalizeItemLimits(raw) {
    let obj = raw;
    if (typeof raw === 'string') {
        try { obj = JSON.parse(raw); } catch { return {}; }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    const clean = {};
    let count = 0;
    for (const [k, v] of Object.entries(obj)) {
        if (count >= 500) break;
        const key = String(k || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
        if (!key) continue;
        const num = Math.max(0, Math.min(9999, parseInt(v, 10) || 0));
        clean[key] = num;
        count++;
    }
    return clean;
}

export function normalizeEmailHashes(raw) {
    let arr = raw;
    if (typeof raw === 'string') {
        try { arr = JSON.parse(raw); } catch { return []; }
    }
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    const out = [];
    for (const item of arr) {
        const h = String(item || '').trim().toLowerCase();
        if (/^[a-f0-9]{64}$/.test(h) && !seen.has(h)) {
            seen.add(h);
            out.push(h);
            if (out.length >= 500) break;
        }
    }
    return out;
}

export function normalizeAccessMode(val) {
    return val === 'public' ? 'public' : 'authenticated';
}

export function normalizeVisibility(val) {
    if (val === 'full_name' || val === 'count_only') return val;
    return 'first_name';
}

export function normalizeDueDate(val) {
    if (!val) return null;
    const s = String(val).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    return s;
}

export function isAssignmentExpired(dueDate) {
    if (!dueDate) return false;
    const match = String(dueDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return false;
    const endOfDayUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59, 999);
    return Date.now() > endOfDayUtc;
}

export function parseJsonSafe(raw, fallback) {
    if (raw == null) return fallback;
    if (typeof raw !== 'string') return raw;
    try {
        return JSON.parse(raw);
    } catch {
        return fallback;
    }
}

export function sanitizeItemId(val) {
    return String(val || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

export async function getUserEmailById(env, userId) {
    if (!userId) return '';
    const { results } = await env.DB.prepare('SELECT email FROM users WHERE id = ?')
        .bind(userId)
        .all();
    return results && results[0] ? String(results[0].email || '').trim().toLowerCase() : '';
}

export async function resolveShareActor(request, env, userId) {
    if (userId) {
        return {
            actorKey: `user:${userId}`,
            userId,
            isGuest: false
        };
    }
    const rawGuestToken = String(request.headers.get('X-Assignment-Guest-Token') || '').trim();
    if (rawGuestToken && rawGuestToken.length >= 16 && rawGuestToken.length <= 256) {
        const hash = await sha256Hex(rawGuestToken);
        return {
            actorKey: `guest:${hash}`,
            userId: null,
            isGuest: true
        };
    }
    return {
        actorKey: null,
        userId: null,
        isGuest: true
    };
}

export async function checkAuthenticatedEmailAllowlist(env, row, userId) {
    if (!row || !userId) return false;
    if (row.owner_user_id === userId) return true;
    if (Number(row.restrict_to_emails) !== 1) return true;

    const allowedHashes = normalizeEmailHashes(row.allowed_email_hashes_json);
    if (allowedHashes.length === 0) return false;

    const email = await getUserEmailById(env, userId);
    if (!email) return false;

    const emailHash = await sha256Hex(email);
    return allowedHashes.includes(emailHash);
}

export async function buildShareResponse(env, row, actor, currentUserId) {
    const isOwner = Boolean(currentUserId && row.owner_user_id === currentUserId);
    const visibility = normalizeVisibility(row.public_visibility);
    const hideOthers = visibility === 'count_only' && !isOwner;

    const { results: entryRows } = await env.DB.prepare(
        'SELECT id, item_id, actor_key, encrypted_entry, created_at FROM assignment_entries WHERE list_id = ? ORDER BY created_at ASC'
    ).bind(row.id).all();

    const itemCounts = {};
    const myItemIds = [];
    const entriesOut = [];

    for (const er of (entryRows || [])) {
        const itemId = String(er.item_id);
        itemCounts[itemId] = (itemCounts[itemId] || 0) + 1;
        const isMe = Boolean(actor && actor.actorKey && er.actor_key === actor.actorKey);
        if (isMe && !myItemIds.includes(itemId)) {
            myItemIds.push(itemId);
        }
        if (hideOthers && !isMe) {
            continue;
        }
        entriesOut.push({
            id: er.id,
            item_id: itemId,
            encrypted_entry: er.encrypted_entry,
            is_me: isMe,
            created_at: er.created_at
        });
    }

    const itemLimits = normalizeItemLimits(row.item_limits_json);

    return {
        authenticated: Boolean(currentUserId),
        is_owner: isOwner,
        access_mode: normalizeAccessMode(row.access_mode),
        requiresAuth: row.access_mode === 'authenticated',
        public_visibility: visibility,
        max_per_person: Math.max(0, Number(row.max_per_person) || 0),
        allow_self_unassign: Number(row.allow_self_unassign) !== 0,
        locked: Number(row.locked) === 1,
        due_date: row.due_date || null,
        is_expired: isAssignmentExpired(row.due_date),
        restrict_to_emails: Number(row.restrict_to_emails) === 1,
        encrypted_payload: row.encrypted_payload,
        item_limits: itemLimits,
        item_counts: itemCounts,
        my_item_ids: myItemIds,
        entries: entriesOut,
        updated_at: row.updated_at || null
    };
}

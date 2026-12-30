// mcp-server/tests/shortlinks.test.js
import test from 'node:test';
import assert from 'node:assert';
import {
    normalizeSlug,
    validateSlug,
    validateTargetUrl,
    generateRandomSlug,
    isShortenerAllowedEmail
} from '../../functions/api/shortlinks/_shared.js';
import { onRequestGet as authMeGet } from '../../functions/api/auth/me.js';
import { onRequestGet as listShortlinks, onRequestPost as createShortlink } from '../../functions/api/shortlinks/index.js';
import { onRequestPut as updateShortlink, onRequestDelete as deleteShortlink } from '../../functions/api/shortlinks/[id].js';
import redirectWorker from '../../../../MrGoldsmitt/Landingpage/worker.js';

function createShortlinkMockEnv({ users = [], sessions = [], shortLinks = [] } = {}) {
    const state = {
        users: [...users],
        sessions: [...sessions],
        short_links: [...shortLinks]
    };

    const env = {
        DB: {
            prepare(sql) {
                return {
                    bind(...args) {
                        return {
                            async first() {
                                if (sql.includes('SELECT id, target_url, is_active FROM short_links WHERE LOWER(slug) = LOWER(?)')) {
                                    const target = String(args[0] || '').toLowerCase();
                                    return state.short_links.find(l => l.slug.toLowerCase() === target) || null;
                                }
                                return null;
                            },
                            async all() {
                                if (sql.includes('SELECT user_id, expires_at FROM sessions WHERE id = ?')) {
                                    return { results: state.sessions.filter(s => s.id === args[0]) };
                                }
                                if (sql.includes('SELECT email, theme FROM users WHERE id = ?')) {
                                    return { results: state.users.filter(u => u.id === args[0]).map(u => ({ email: u.email, theme: u.theme || 'light' })) };
                                }
                                if (sql.includes('SELECT id, email, email_verified FROM users WHERE id = ?')) {
                                    return { results: state.users.filter(u => u.id === args[0]) };
                                }
                                if (sql.includes('FROM short_links') && sql.includes('WHERE user_id = ?')) {
                                    const rows = state.short_links
                                        .filter(l => l.user_id === args[0])
                                        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
                                    return { results: rows };
                                }
                                if (sql.includes('SELECT id FROM short_links WHERE LOWER(slug) = LOWER(?) AND id != ?')) {
                                    const slugLower = String(args[0] || '').toLowerCase();
                                    const excludeId = args[1];
                                    return {
                                        results: state.short_links.filter(l => l.slug.toLowerCase() === slugLower && l.id !== excludeId)
                                    };
                                }
                                if (sql.includes('SELECT id FROM short_links WHERE LOWER(slug) = LOWER(?)')) {
                                    const slugLower = String(args[0] || '').toLowerCase();
                                    return {
                                        results: state.short_links.filter(l => l.slug.toLowerCase() === slugLower)
                                    };
                                }
                                if (sql.includes('FROM short_links') && sql.includes('WHERE id = ? AND user_id = ?')) {
                                    return {
                                        results: state.short_links.filter(l => l.id === args[0] && l.user_id === args[1])
                                    };
                                }
                                return { results: [] };
                            },
                            async run() {
                                if (sql.startsWith('INSERT INTO short_links')) {
                                    const [id, user_id, slug, target_url, title, created_at, updated_at] = args;
                                    state.short_links.push({
                                        id,
                                        user_id,
                                        slug,
                                        target_url,
                                        title,
                                        is_active: 1,
                                        click_count: 0,
                                        last_clicked_at: null,
                                        created_at,
                                        updated_at
                                    });
                                    return { meta: { changes: 1 } };
                                }
                                if (sql.startsWith('UPDATE short_links') && sql.includes('click_count = click_count + 1')) {
                                    const [lastClickedAt, id] = args;
                                    const item = state.short_links.find(l => l.id === id);
                                    if (item) {
                                        item.click_count += 1;
                                        item.last_clicked_at = lastClickedAt;
                                    }
                                    return { meta: { changes: item ? 1 : 0 } };
                                }
                                if (sql.startsWith('UPDATE short_links')) {
                                    const [slug, target_url, title, is_active, updated_at, id, user_id] = args;
                                    const item = state.short_links.find(l => l.id === id && l.user_id === user_id);
                                    if (!item) return { meta: { changes: 0 } };
                                    item.slug = slug;
                                    item.target_url = target_url;
                                    item.title = title;
                                    item.is_active = is_active;
                                    item.updated_at = updated_at;
                                    return { meta: { changes: 1 } };
                                }
                                if (sql.startsWith('DELETE FROM short_links WHERE id = ? AND user_id = ?')) {
                                    const before = state.short_links.length;
                                    state.short_links = state.short_links.filter(l => !(l.id === args[0] && l.user_id === args[1]));
                                    return { meta: { changes: before - state.short_links.length } };
                                }
                                return { meta: { changes: 0 } };
                            }
                        };
                    }
                };
            }
        },
        ASSETS: {
            async fetch(request) {
                return new Response(`ASSET:${new URL(request.url).pathname}`, { status: 200 });
            }
        },
        _state: state
    };

    return env;
}

function makeAuthedRequest(url, sessionId, options = {}) {
    const headers = new Headers(options.headers || {});
    if (sessionId) {
        headers.set('Cookie', `lerntoolbox_session=${sessionId}`);
    }
    return new Request(url, { ...options, headers });
}

test('shortlink slug & URL validation handles normalization, reserved slugs, and invalid URLs', () => {
    assert.strictEqual(normalizeSlug('https://mrgoldsmitt.work/qw1d/'), 'qw1d');
    assert.strictEqual(normalizeSlug('mrgoldsmitt.work/Mathe-1'), 'Mathe-1');

    assert.strictEqual(validateSlug('qw1d').slug, 'qw1d');
    assert.ok(validateSlug('api').error);
    assert.ok(validateSlug('index.html').error);
    assert.ok(validateSlug('a/b').error);
    assert.ok(validateSlug('-bad').error);

    assert.strictEqual(validateTargetUrl('beispiel.de/kurs').url, 'https://beispiel.de/kurs');
    assert.ok(validateTargetUrl('javascript:alert(1)').error);
    assert.ok(validateTargetUrl('https://mrgoldsmitt.work/qw1d', 'qw1d').error);

    const rnd = generateRandomSlug(4);
    assert.match(rnd, /^[a-z0-9]{4}$/);

    assert.strictEqual(isShortenerAllowedEmail('S_Schmidt@Outlook.DE'), true);
    assert.strictEqual(isShortenerAllowedEmail('other@outlook.de'), false);
});

test('/api/auth/me sets canUseShortener=true only for s_schmidt@outlook.de', async () => {
    const future = new Date(Date.now() + 86400_000).toISOString();
    const env = createShortlinkMockEnv({
        users: [
            { id: 'u1', email: 's_schmidt@outlook.de', email_verified: 1 },
            { id: 'u2', email: 'kollege@schule.de', email_verified: 1 }
        ],
        sessions: [
            { id: 'sess-owner', user_id: 'u1', expires_at: future },
            { id: 'sess-other', user_id: 'u2', expires_at: future }
        ]
    });

    const resOwner = await authMeGet({ request: makeAuthedRequest('https://lerntoolbox.mrgoldsmitt.work/api/auth/me', 'sess-owner'), env });
    assert.strictEqual(resOwner.status, 200);
    const dataOwner = await resOwner.json();
    assert.strictEqual(dataOwner.user.canUseShortener, true);

    const resOther = await authMeGet({ request: makeAuthedRequest('https://lerntoolbox.mrgoldsmitt.work/api/auth/me', 'sess-other'), env });
    assert.strictEqual(resOther.status, 200);
    const dataOther = await resOther.json();
    assert.strictEqual(dataOther.user.canUseShortener, false);
});

test('shortlinks API restricts access strictly to s_schmidt@outlook.de and supports full CRUD', async () => {
    const future = new Date(Date.now() + 86400_000).toISOString();
    const env = createShortlinkMockEnv({
        users: [
            { id: 'u-owner', email: 's_schmidt@outlook.de', email_verified: 1 },
            { id: 'u-other', email: 'fremd@schule.de', email_verified: 1 }
        ],
        sessions: [
            { id: 'sess-owner', user_id: 'u-owner', expires_at: future },
            { id: 'sess-other', user_id: 'u-other', expires_at: future }
        ]
    });

    // Unauthenticated -> 401
    const unauth = await listShortlinks({ request: makeAuthedRequest('https://lerntoolbox.mrgoldsmitt.work/api/shortlinks', null), env });
    assert.strictEqual(unauth.status, 401);

    // Other authenticated user -> 403
    const otherGet = await listShortlinks({ request: makeAuthedRequest('https://lerntoolbox.mrgoldsmitt.work/api/shortlinks', 'sess-other'), env });
    assert.strictEqual(otherGet.status, 403);
    const otherPost = await createShortlink({
        request: makeAuthedRequest('https://lerntoolbox.mrgoldsmitt.work/api/shortlinks', 'sess-other', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ targetUrl: 'https://example.org', slug: 'test1' })
        }),
        env
    });
    assert.strictEqual(otherPost.status, 403);

    // Owner creates link with custom slug qw1d
    const createCustom = await createShortlink({
        request: makeAuthedRequest('https://lerntoolbox.mrgoldsmitt.work/api/shortlinks', 'sess-owner', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ targetUrl: 'https://lerntoolbox.mrgoldsmitt.work/?fastbuzz=123456', slug: 'qw1d', title: 'Fastbuzz Demo' })
        }),
        env
    });
    assert.strictEqual(createCustom.status, 201);
    const customData = await createCustom.json();
    assert.strictEqual(customData.link.shortUrl, 'https://mrgoldsmitt.work/qw1d');

    // Duplicate case-insensitive slug rejected with 409
    const dupRes = await createShortlink({
        request: makeAuthedRequest('https://lerntoolbox.mrgoldsmitt.work/api/shortlinks', 'sess-owner', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ targetUrl: 'https://example.com', slug: 'QW1D' })
        }),
        env
    });
    assert.strictEqual(dupRes.status, 409);

    // Owner creates link with auto-generated 4-char slug
    const createAuto = await createShortlink({
        request: makeAuthedRequest('https://lerntoolbox.mrgoldsmitt.work/api/shortlinks', 'sess-owner', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ targetUrl: 'example.com/blatt' })
        }),
        env
    });
    assert.strictEqual(createAuto.status, 201);
    const autoData = await createAuto.json();
    assert.match(autoData.link.slug, /^[a-z0-9]{4}$/);
    assert.strictEqual(autoData.link.targetUrl, 'https://example.com/blatt');

    // Owner updates link
    const updateRes = await updateShortlink({
        request: makeAuthedRequest(`https://lerntoolbox.mrgoldsmitt.work/api/shortlinks/${customData.link.id}`, 'sess-owner', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: 'Aktualisiert', isActive: false })
        }),
        env,
        params: { id: customData.link.id }
    });
    assert.strictEqual(updateRes.status, 200);
    const updatedData = await updateRes.json();
    assert.strictEqual(updatedData.link.title, 'Aktualisiert');
    assert.strictEqual(updatedData.link.isActive, false);

    // Owner deletes auto link
    const delRes = await deleteShortlink({
        request: makeAuthedRequest(`https://lerntoolbox.mrgoldsmitt.work/api/shortlinks/${autoData.link.id}`, 'sess-owner', {
            method: 'DELETE'
        }),
        env,
        params: { id: autoData.link.id }
    });
    assert.strictEqual(delRes.status, 200);
    assert.strictEqual(env._state.short_links.length, 1);
});

test('mrgoldsmitt.work redirect worker performs 302 redirect, counts GET clicks, and falls back to ASSETS', async () => {
    const env = createShortlinkMockEnv({
        shortLinks: [
            {
                id: 'lnk-1',
                user_id: 'u-owner',
                slug: 'qw1d',
                target_url: 'https://lerntoolbox.mrgoldsmitt.work/?fastbuzz=654321',
                title: 'Quiz',
                is_active: 1,
                click_count: 0,
                last_clicked_at: null,
                created_at: '2026-12-08T16:00:00.000Z',
                updated_at: '2026-12-08T16:00:00.000Z'
            },
            {
                id: 'lnk-paused',
                user_id: 'u-owner',
                slug: 'paused1',
                target_url: 'https://example.com',
                title: 'Paused',
                is_active: 0,
                click_count: 0,
                last_clicked_at: null,
                created_at: '2026-12-08T16:00:00.000Z',
                updated_at: '2026-12-08T16:00:00.000Z'
            }
        ]
    });

    const pending = [];
    const ctx = { waitUntil(p) { pending.push(p); } };

    // Case-insensitive match + GET click count
    const res = await redirectWorker.fetch(new Request('https://mrgoldsmitt.work/QW1D'), env, ctx);
    assert.strictEqual(res.status, 302);
    assert.strictEqual(res.headers.get('Location'), 'https://lerntoolbox.mrgoldsmitt.work/?fastbuzz=654321');
    await Promise.all(pending);
    assert.strictEqual(env._state.short_links[0].click_count, 1);

    // HEAD does not increment click_count
    const headRes = await redirectWorker.fetch(new Request('https://mrgoldsmitt.work/qw1d', { method: 'HEAD' }), env, ctx);
    assert.strictEqual(headRes.status, 302);
    assert.strictEqual(env._state.short_links[0].click_count, 1);

    // Paused link falls back to ASSETS
    const pausedRes = await redirectWorker.fetch(new Request('https://mrgoldsmitt.work/paused1'), env, ctx);
    assert.strictEqual(pausedRes.status, 200);
    assert.strictEqual(await pausedRes.text(), 'ASSET:/paused1');

    // Root path falls back to ASSETS
    const rootRes = await redirectWorker.fetch(new Request('https://mrgoldsmitt.work/'), env, ctx);
    assert.strictEqual(rootRes.status, 200);
    assert.strictEqual(await rootRes.text(), 'ASSET:/');
});

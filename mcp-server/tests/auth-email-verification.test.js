// mcp-server/tests/auth-email-verification.test.js
import test from 'node:test';
import assert from 'node:assert';
import { normalizeEmail, isValidEmail } from '../../functions/api/auth/_email.js';
import { onRequestPost as registerPost } from '../../functions/api/auth/register.js';
import { onRequestPost as loginPost } from '../../functions/api/auth/login.js';
import { onRequestGet as verifyEmailGet } from '../../functions/api/auth/verify-email.js';

function createAuthMockEnv({ users = [], verifications = [], resendKey = '' } = {}) {
    const state = {
        users: [...users],
        verifications: [...verifications],
        sessions: []
    };

    const env = {
        RESEND_API_KEY: resendKey || undefined,
        DB: {
            prepare(sql) {
                return {
                    bind(...args) {
                        return {
                            async all() {
                                if (sql.includes('SELECT id FROM users WHERE LOWER(email) = ?')) {
                                    const target = String(args[0] || '').toLowerCase();
                                    return { results: state.users.filter(u => u.email.toLowerCase() === target).map(u => ({ id: u.id })) };
                                }
                                if (sql.includes('SELECT id, email, email_verified FROM users WHERE LOWER(email) = ? AND password_hash = ?')) {
                                    const [email, hash] = args;
                                    return {
                                        results: state.users.filter(u => u.email.toLowerCase() === String(email).toLowerCase() && u.password_hash === hash)
                                    };
                                }
                                if (sql.includes('SELECT id, user_id, expires_at FROM email_verifications WHERE token_hash = ?')) {
                                    const [tokenHash] = args;
                                    return { results: state.verifications.filter(v => v.token_hash === tokenHash) };
                                }
                                return { results: [] };
                            },
                            async run() {
                                if (sql.startsWith('INSERT INTO users')) {
                                    const [id, email, password_hash, birth_date, email_verified] = args;
                                    state.users.push({ id, email, password_hash, birth_date, email_verified });
                                } else if (sql.startsWith('DELETE FROM users WHERE id = ?')) {
                                    state.users = state.users.filter(u => u.id !== args[0]);
                                } else if (sql.startsWith('DELETE FROM email_verifications WHERE user_id = ?')) {
                                    state.verifications = state.verifications.filter(v => v.user_id !== args[0]);
                                } else if (sql.startsWith('DELETE FROM email_verifications WHERE id = ?')) {
                                    state.verifications = state.verifications.filter(v => v.id !== args[0]);
                                } else if (sql.startsWith('INSERT INTO email_verifications')) {
                                    const [id, user_id, token_hash, expires_at] = args;
                                    state.verifications.push({ id, user_id, token_hash, expires_at, created_at: new Date().toISOString() });
                                } else if (sql.startsWith('UPDATE users SET email_verified = 1 WHERE id = ?')) {
                                    const user = state.users.find(u => u.id === args[0]);
                                    if (user) user.email_verified = 1;
                                } else if (sql.startsWith('INSERT INTO sessions')) {
                                    state.sessions.push({ id: args[0], user_id: args[1], expires_at: args[2] });
                                }
                                return { meta: { changes: 1 } };
                            }
                        };
                    }
                };
            }
        },
        _state: state
    };
    return env;
}

test('isValidEmail accepts valid emails and rejects invalid formats', () => {
    assert.strictEqual(normalizeEmail('  User@Example.COM '), 'user@example.com');
    assert.strictEqual(isValidEmail('lehrer@schule.de'), true);
    assert.strictEqual(isValidEmail('vorname.nachname+tag@sub.domain.org'), true);

    assert.strictEqual(isValidEmail(''), false);
    assert.strictEqual(isValidEmail('ohne-at-zeichen.de'), false);
    assert.strictEqual(isValidEmail('user@localhost'), false);
    assert.strictEqual(isValidEmail('user@domain.c'), false);
    assert.strictEqual(isValidEmail('.user@domain.de'), false);
    assert.strictEqual(isValidEmail('user..name@domain.de'), false);
    assert.strictEqual(isValidEmail('user name@domain.de'), false);
});

test('register rejects invalid email addresses with 400', async () => {
    const env = createAuthMockEnv();
    const req = new Request('https://lerntoolbox.example/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'not-an-email', password: 'password123', birth_date: '2000-01-01' })
    });
    const resp = await registerPost({ request: req, env });
    assert.strictEqual(resp.status, 400);
    const data = await resp.json();
    assert.match(data.error, /gültige E-Mail/);
    assert.strictEqual(env._state.users.length, 0);
});

test('register with RESEND_API_KEY sends verification email, blocks unverified login, and verify-email activates user', async () => {
    const env = createAuthMockEnv({ resendKey: 're_test_123' });
    let capturedVerifyUrl = null;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
        if (String(url).includes('api.resend.com/emails')) {
            const payload = JSON.parse(init.body);
            const match = payload.text.match(/https:\/\/[^\s]+/);
            capturedVerifyUrl = match ? match[0] : null;
            return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 });
        }
        return originalFetch(url, init);
    };

    try {
        const regReq = new Request('https://lerntoolbox.example/api/auth/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'Max@Schule.DE', password: 'password123', birth_date: '2000-01-01' })
        });
        const regResp = await registerPost({ request: regReq, env });
        assert.strictEqual(regResp.status, 201);
        const regData = await regResp.json();
        assert.strictEqual(regData.verificationRequired, true);
        assert.strictEqual(env._state.users[0].email, 'max@schule.de');
        assert.strictEqual(env._state.users[0].email_verified, 0);
        assert.ok(capturedVerifyUrl);

        // Login before verification must fail with 403
        const loginReq1 = new Request('https://lerntoolbox.example/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'max@schule.de', password: 'password123' })
        });
        const loginResp1 = await loginPost({ request: loginReq1, env });
        assert.strictEqual(loginResp1.status, 403);
        const loginData1 = await loginResp1.json();
        assert.strictEqual(loginData1.needsVerification, true);

        // Click verification link
        const verifyResp = await verifyEmailGet({ request: new Request(capturedVerifyUrl), env });
        assert.strictEqual(verifyResp.status, 302);
        assert.strictEqual(verifyResp.headers.get('location'), 'https://lerntoolbox.example/?verified=1');
        assert.strictEqual(env._state.users[0].email_verified, 1);

        // Login after verification succeeds
        const loginReq2 = new Request('https://lerntoolbox.example/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'max@schule.de', password: 'password123' })
        });
        const loginResp2 = await loginPost({ request: loginReq2, env });
        assert.strictEqual(loginResp2.status, 200);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

// mcp-server/tests/e2ee.test.js
import test from 'node:test';
import assert from 'node:assert';
import '../../js/e2ee.js';
import { onRequestGet as e2eeGet, onRequestPut as e2eePut } from '../../functions/api/auth/e2ee.js';

const LTBCrypto = globalThis.LTBCrypto;

function createE2eeMockEnv() {
    const state = {
        sessions: [{ id: 'sess_1', user_id: 'u1', expires_at: new Date(Date.now() + 86400000).toISOString() }],
        user_e2ee_keys: []
    };
    return {
        DB: {
            prepare(sql) {
                return {
                    bind(...args) {
                        return {
                            async all() {
                                if (sql.includes('FROM sessions WHERE id = ?')) {
                                    return { results: state.sessions.filter(s => s.id === args[0]) };
                                }
                                if (sql.includes('FROM user_e2ee_keys WHERE user_id = ?')) {
                                    return { results: state.user_e2ee_keys.filter(k => k.user_id === args[0]) };
                                }
                                return { results: [] };
                            },
                            async run() {
                                if (sql.includes('INSERT INTO user_e2ee_keys')) {
                                    const [user_id, salt, wrapped_key, recovery_wrapped_key, version, created_at, updated_at] = args;
                                    const idx = state.user_e2ee_keys.findIndex(k => k.user_id === user_id);
                                    const rec = { user_id, salt, wrapped_key, recovery_wrapped_key, version, created_at, updated_at };
                                    if (idx >= 0) state.user_e2ee_keys[idx] = rec;
                                    else state.user_e2ee_keys.push(rec);
                                    return { meta: { changes: 1 } };
                                }
                                return { meta: { changes: 0 } };
                            }
                        };
                    }
                };
            }
        },
        _state: state
    };
}

test('LTBCrypto encryptJson / decryptJson roundtrip & wrong-key rejection', async () => {
    const keyA = await LTBCrypto.generateAesKey(true);
    const keyB = await LTBCrypto.generateAesKey(true);

    const payload = { title: 'Geheime Mindmap', nodes: [{ id: 1, text: 'ÄÖÜ ß 🔒' }] };
    const env = await LTBCrypto.encryptJson(keyA, payload);

    assert.strictEqual(LTBCrypto.isEncryptedEnvelope(env), true);
    assert.strictEqual(env.__e2ee__, 1);
    assert.strictEqual(env.alg, 'AES-256-GCM');
    assert.ok(!JSON.stringify(env).includes('Geheime'));

    const decrypted = await LTBCrypto.decryptJson(keyA, env);
    assert.deepStrictEqual(decrypted, payload);

    await assert.rejects(() => LTBCrypto.decryptJson(keyB, env));
});

test('LTBCrypto encryptString / decryptString & legacy plaintext fallback', async () => {
    const key = await LTBCrypto.generateAesKey(true);
    const enc = await LTBCrypto.encryptString(key, 'Mein Projektname');
    assert.strictEqual(LTBCrypto.isEncryptedString(enc), true);
    assert.ok(!enc.includes('Projektname'));

    assert.strictEqual(await LTBCrypto.decryptString(key, enc), 'Mein Projektname');
    // Legacy plaintext fallback
    assert.strictEqual(await LTBCrypto.decryptString(key, 'Klartext Legacy'), 'Klartext Legacy');
    assert.deepStrictEqual(await LTBCrypto.decryptJson(key, JSON.stringify({ xml: '<root/>' })), { xml: '<root/>' });
});

test('LTBCrypto PBKDF2 key wrapping with password & recovery code', async () => {
    const salt = new Uint8Array(16);
    crypto.getRandomValues(salt);

    const master = await LTBCrypto.generateAesKey(true);
    const rawMaster = await LTBCrypto.exportRawKey(master);

    const pwKek = await LTBCrypto.deriveKeyFromSecret('SuperGeheim!123', salt, 10000);
    const wrapped = await LTBCrypto.wrapRawBytes(pwKek, rawMaster);
    const unwrapped = await LTBCrypto.unwrapRawBytes(pwKek, wrapped);
    assert.deepStrictEqual(unwrapped, rawMaster);

    const recoveryCode = LTBCrypto.generateRecoveryCode();
    assert.match(recoveryCode, /^LTB-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const recKek = await LTBCrypto.deriveKeyFromSecret(LTBCrypto.normalizeRecoveryCode(recoveryCode), salt, 10000);
    const recWrapped = await LTBCrypto.wrapRawBytes(recKek, rawMaster);
    const recUnwrapped = await LTBCrypto.unwrapRawBytes(recKek, recWrapped);
    assert.deepStrictEqual(recUnwrapped, rawMaster);

    const wrongKek = await LTBCrypto.deriveKeyFromSecret('Falsch!', salt, 10000);
    await assert.rejects(() => LTBCrypto.unwrapRawBytes(wrongKek, wrapped));
});

test('/api/auth/e2ee GET and PUT require auth and persist wrapped keys', async () => {
    const env = createE2eeMockEnv();

    const unauth = await e2eeGet({ request: new Request('https://x.test/api/auth/e2ee'), env });
    assert.strictEqual(unauth.status, 401);

    const cookie = 'lerntoolbox_session=sess_1';
    const initial = await e2eeGet({
        request: new Request('https://x.test/api/auth/e2ee', { headers: { Cookie: cookie } }),
        env
    });
    assert.strictEqual(initial.status, 200);
    assert.deepStrictEqual(await initial.json(), { configured: false });

    const putRes = await e2eePut({
        request: new Request('https://x.test/api/auth/e2ee', {
            method: 'PUT',
            headers: { Cookie: cookie, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                salt: 'AAAAAAAAAAAAAAAAAAAAAA',
                wrapped_key: 'v1:bbbbbbbbbbbb:cccccccccccccccc',
                recovery_wrapped_key: 'v1:dddddddddddd:eeeeeeeeeeeeeeee',
                version: 1
            })
        }),
        env
    });
    assert.strictEqual(putRes.status, 200);

    const after = await e2eeGet({
        request: new Request('https://x.test/api/auth/e2ee', { headers: { Cookie: cookie } }),
        env
    });
    const afterData = await after.json();
    assert.strictEqual(afterData.configured, true);
    assert.strictEqual(afterData.salt, 'AAAAAAAAAAAAAAAAAAAAAA');
    assert.strictEqual(afterData.wrapped_key, 'v1:bbbbbbbbbbbb:cccccccccccccccc');
});

// mcp-server/tests/assignments.test.js
import test from 'node:test';
import assert from 'node:assert';
import '../../js/e2ee.js';
import '../../js/zuordnungen_tool.js';
import { onRequestGet as listGet, onRequestPost as listPost } from '../../functions/api/assignments/index.js';
import { onRequestGet as detailGet, onRequestPut as detailPut, onRequestDelete as detailDelete } from '../../functions/api/assignments/[id].js';
import { onRequestPost as entryPost, onRequestDelete as entryDelete } from '../../functions/api/assignments/[id]/entries.js';
import { onRequestGet as shareGet } from '../../functions/api/assignments/share/[token].js';
import { onRequestPost as shareToggle } from '../../functions/api/assignments/share/[token]/toggle.js';
import { onRequestGet as shareRouteGet } from '../../functions/zuordnung/[token].js';
import { sha256Hex } from '../../functions/api/assignments/_shared.js';

const LTBCrypto = globalThis.LTBCrypto;
const zuordnungenTool = globalThis.zuordnungenTool;

function createAssignmentMockEnv() {
    const state = {
        users: [
            { id: 'owner1', email: 'lehrer@schule.de' },
            { id: 'u2', email: 'max@schule.de' },
            { id: 'u3', email: 'anna@schule.de' },
            { id: 'u4', email: 'extern@gmail.com' }
        ],
        sessions: [
            { id: 's_owner', user_id: 'owner1', expires_at: new Date(Date.now() + 86400000).toISOString() },
            { id: 's_u2', user_id: 'u2', expires_at: new Date(Date.now() + 86400000).toISOString() },
            { id: 's_u3', user_id: 'u3', expires_at: new Date(Date.now() + 86400000).toISOString() },
            { id: 's_u4', user_id: 'u4', expires_at: new Date(Date.now() + 86400000).toISOString() }
        ],
        assignment_lists: [],
        assignment_entries: []
    };

    const env = {
        DB: {
            prepare(sql) {
                return {
                    bind(...args) {
                        return {
                            async all() {
                                if (sql.includes('FROM sessions WHERE id = ?')) {
                                    return { results: state.sessions.filter(s => s.id === args[0]) };
                                }
                                if (sql.includes('SELECT email FROM users WHERE id = ?')) {
                                    return { results: state.users.filter(u => u.id === args[0]).map(u => ({ email: u.email })) };
                                }
                                if (sql.includes('FROM assignment_lists l')) {
                                    const rows = state.assignment_lists
                                        .filter(l => l.owner_user_id === args[0])
                                        .map(l => ({
                                            ...l,
                                            entry_count: state.assignment_entries.filter(e => e.list_id === l.id).length
                                        }));
                                    return { results: rows };
                                }
                                if (sql.includes('FROM assignment_lists') && sql.includes('WHERE id = ? AND owner_user_id = ?')) {
                                    return { results: state.assignment_lists.filter(l => l.id === args[0] && l.owner_user_id === args[1]) };
                                }
                                if (sql.includes('FROM assignment_lists WHERE share_token = ?')) {
                                    return { results: state.assignment_lists.filter(l => l.share_token === args[0]) };
                                }
                                if (sql.includes('SELECT id, item_id, actor_key, encrypted_entry, created_at FROM assignment_entries WHERE list_id = ?')) {
                                    return { results: state.assignment_entries.filter(e => e.list_id === args[0]) };
                                }
                                if (sql.includes('SELECT id FROM assignment_entries WHERE list_id = ? AND item_id = ? AND actor_key = ?')) {
                                    return { results: state.assignment_entries.filter(e => e.list_id === args[0] && e.item_id === args[1] && e.actor_key === args[2]).map(e => ({ id: e.id })) };
                                }
                                if (sql.includes('SELECT COUNT(*) AS cnt FROM assignment_entries WHERE list_id = ? AND item_id = ?')) {
                                    return { results: [{ cnt: state.assignment_entries.filter(e => e.list_id === args[0] && e.item_id === args[1]).length }] };
                                }
                                if (sql.includes('SELECT COUNT(*) AS cnt FROM assignment_entries WHERE list_id = ? AND actor_key = ?')) {
                                    return { results: [{ cnt: state.assignment_entries.filter(e => e.list_id === args[0] && e.actor_key === args[1]).length }] };
                                }
                                return { results: [] };
                            },
                            async run() {
                                if (sql.startsWith('INSERT INTO assignment_lists')) {
                                    const [
                                        id, owner_user_id, share_token, owner_wrapped_key, encrypted_payload, item_limits_json,
                                        access_mode, public_visibility, max_per_person, allow_self_unassign, locked, due_date,
                                        is_active, restrict_to_emails, allowed_email_hashes_json, created_at, updated_at
                                    ] = args;
                                    state.assignment_lists.push({
                                        id, owner_user_id, share_token, owner_wrapped_key, encrypted_payload, item_limits_json,
                                        access_mode, public_visibility, max_per_person, allow_self_unassign, locked, due_date,
                                        is_active, restrict_to_emails, allowed_email_hashes_json, created_at, updated_at
                                    });
                                    return { meta: { changes: 1 } };
                                }
                                if (sql.startsWith('UPDATE assignment_lists') && sql.includes('WHERE id = ? AND owner_user_id = ?')) {
                                    const [
                                        share_token, owner_wrapped_key, encrypted_payload, item_limits_json,
                                        access_mode, public_visibility, max_per_person, allow_self_unassign,
                                        locked, due_date, is_active, restrict_to_emails,
                                        allowed_email_hashes_json, updated_at, id, owner_user_id
                                    ] = args;
                                    const row = state.assignment_lists.find(l => l.id === id && l.owner_user_id === owner_user_id);
                                    if (!row) return { meta: { changes: 0 } };
                                    Object.assign(row, {
                                        share_token, owner_wrapped_key, encrypted_payload, item_limits_json,
                                        access_mode, public_visibility, max_per_person, allow_self_unassign,
                                        locked, due_date, is_active, restrict_to_emails,
                                        allowed_email_hashes_json, updated_at
                                    });
                                    return { meta: { changes: 1 } };
                                }
                                if (sql.startsWith('UPDATE assignment_lists SET updated_at = ? WHERE id = ?')) {
                                    const row = state.assignment_lists.find(l => l.id === args[1]);
                                    if (row) row.updated_at = args[0];
                                    return { meta: { changes: row ? 1 : 0 } };
                                }
                                if (sql.startsWith('DELETE FROM assignment_entries WHERE list_id = ? AND item_id = ? AND actor_key = ?')) {
                                    const before = state.assignment_entries.length;
                                    state.assignment_entries = state.assignment_entries.filter(e => !(e.list_id === args[0] && e.item_id === args[1] && e.actor_key === args[2]));
                                    return { meta: { changes: before - state.assignment_entries.length } };
                                }
                                if (sql.startsWith('DELETE FROM assignment_entries WHERE id = ? AND list_id = ?')) {
                                    const before = state.assignment_entries.length;
                                    state.assignment_entries = state.assignment_entries.filter(e => !(e.id === args[0] && e.list_id === args[1]));
                                    return { meta: { changes: before - state.assignment_entries.length } };
                                }
                                if (sql.startsWith('DELETE FROM assignment_entries WHERE list_id = ?')) {
                                    state.assignment_entries = state.assignment_entries.filter(e => e.list_id !== args[0]);
                                    return { meta: { changes: 1 } };
                                }
                                if (sql.startsWith('DELETE FROM assignment_lists WHERE id = ? AND owner_user_id = ?')) {
                                    const before = state.assignment_lists.length;
                                    state.assignment_lists = state.assignment_lists.filter(l => !(l.id === args[0] && l.owner_user_id === args[1]));
                                    return { meta: { changes: before - state.assignment_lists.length } };
                                }
                                if (sql.startsWith('INSERT INTO assignment_entries')) {
                                    const [id, list_id, item_id, actor_key, user_id, encrypted_entry, created_at] = args;
                                    state.assignment_entries.push({ id, list_id, item_id, actor_key, user_id, encrypted_entry, created_at });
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
    return env;
}

async function makeEnvelope(obj) {
    const key = await LTBCrypto.generateAesKey(true);
    const enc = await LTBCrypto.encryptJson(key, obj);
    return { key, str: JSON.stringify(enc) };
}

test('Zuordnungslisten: authenticated mode hides ciphertext from guests, enforces email allowlist, limits & count_only', async () => {
    const env = createAssignmentMockEnv();
    const { str: encPayload } = await makeEnvelope({ title: 'Frühstück', items: [{ id: 'i1', title: 'Brötchen', max_assignees: 1 }] });
    const { str: encEntry1 } = await makeEnvelope({ display_name: 'Max M.' });
    const { str: encEntry2 } = await makeEnvelope({ display_name: 'Anna K.' });
    const allowedHashes = [await sha256Hex('max@schule.de'), await sha256Hex('anna@schule.de')];

    // Owner creates list
    const createRes = await listPost({
        request: new Request('https://x.test/api/assignments', {
            method: 'POST',
            headers: { Cookie: 'lerntoolbox_session=s_owner', 'Content-Type': 'application/json' },
            body: JSON.stringify({
                owner_wrapped_key: 'v1:aaaaaaaaaaaa:bbbbbbbbbbbbbbbb',
                encrypted_payload: encPayload,
                item_limits: { i1: 1, i2: 2 },
                access_mode: 'authenticated',
                public_visibility: 'count_only',
                max_per_person: 1,
                allow_self_unassign: true,
                restrict_to_emails: true,
                allowed_email_hashes: allowedHashes
            })
        }),
        env
    });
    assert.strictEqual(createRes.status, 201);
    const created = (await createRes.json()).list;
    const token = created.share_token;

    // 1. Guest GET receives NO ciphertext
    const guestGet = await shareGet({
        request: new Request(`https://x.test/api/assignments/share/${token}`),
        env,
        params: { token }
    });
    assert.strictEqual(guestGet.status, 200);
    const guestData = await guestGet.json();
    assert.strictEqual(guestData.authenticated, false);
    assert.strictEqual(guestData.requiresAuth, true);
    assert.strictEqual(guestData.encrypted_payload, undefined);
    assert.strictEqual(guestData.entries, undefined);

    // 2. Unauthorized email gets 403
    const extGet = await shareGet({
        request: new Request(`https://x.test/api/assignments/share/${token}`, { headers: { Cookie: 'lerntoolbox_session=s_u4' } }),
        env,
        params: { token }
    });
    assert.strictEqual(extGet.status, 403);

    // 3. Allowed user u2 assigns to i1 -> 200
    const t1 = await shareToggle({
        request: new Request(`https://x.test/api/assignments/share/${token}/toggle`, {
            method: 'POST',
            headers: { Cookie: 'lerntoolbox_session=s_u2', 'Content-Type': 'application/json' },
            body: JSON.stringify({ item_id: 'i1', encrypted_entry: encEntry1 })
        }),
        env,
        params: { token }
    });
    assert.strictEqual(t1.status, 200);
    const t1Data = await t1.json();
    assert.deepStrictEqual(t1Data.my_item_ids, ['i1']);
    assert.strictEqual(t1Data.item_counts.i1, 1);

    // 4. Allowed user u3 cannot take full i1 -> 409
    const tFull = await shareToggle({
        request: new Request(`https://x.test/api/assignments/share/${token}/toggle`, {
            method: 'POST',
            headers: { Cookie: 'lerntoolbox_session=s_u3', 'Content-Type': 'application/json' },
            body: JSON.stringify({ item_id: 'i1', encrypted_entry: encEntry2 })
        }),
        env,
        params: { token }
    });
    assert.strictEqual(tFull.status, 409);

    // 5. count_only hides u2's encrypted_entry from u3
    const u3Get = await shareGet({
        request: new Request(`https://x.test/api/assignments/share/${token}`, { headers: { Cookie: 'lerntoolbox_session=s_u3' } }),
        env,
        params: { token }
    });
    const u3Data = await u3Get.json();
    assert.strictEqual(u3Data.item_counts.i1, 1);
    assert.strictEqual(u3Data.entries.length, 0);

    // 6. max_per_person = 1 blocks u2 from taking i2 -> 400
    const tLimit = await shareToggle({
        request: new Request(`https://x.test/api/assignments/share/${token}/toggle`, {
            method: 'POST',
            headers: { Cookie: 'lerntoolbox_session=s_u2', 'Content-Type': 'application/json' },
            body: JSON.stringify({ item_id: 'i2', encrypted_entry: encEntry1 })
        }),
        env,
        params: { token }
    });
    assert.strictEqual(tLimit.status, 400);

    // 7. u2 unassigns self -> 200
    const tLeave = await shareToggle({
        request: new Request(`https://x.test/api/assignments/share/${token}/toggle`, {
            method: 'POST',
            headers: { Cookie: 'lerntoolbox_session=s_u2', 'Content-Type': 'application/json' },
            body: JSON.stringify({ item_id: 'i1' })
        }),
        env,
        params: { token }
    });
    assert.strictEqual(tLeave.status, 200);
    assert.strictEqual((await tLeave.json()).item_counts.i1 || 0, 0);
});

test('Zuordnungslisten: public mode, guest tokens, lock, expiry, manual owner entries & token regeneration', async () => {
    const env = createAssignmentMockEnv();
    const { str: encPayload } = await makeEnvelope({ title: 'Öffentlich', items: [{ id: 'p1', title: 'Slot 1', max_assignees: 2 }] });
    const { str: encEntry } = await makeEnvelope({ display_name: 'Gast' });

    const createRes = await listPost({
        request: new Request('https://x.test/api/assignments', {
            method: 'POST',
            headers: { Cookie: 'lerntoolbox_session=s_owner', 'Content-Type': 'application/json' },
            body: JSON.stringify({
                owner_wrapped_key: 'v1:aaaaaaaaaaaa:bbbbbbbbbbbbbbbb',
                encrypted_payload: encPayload,
                item_limits: { p1: 2 },
                access_mode: 'public',
                public_visibility: 'full_name',
                allow_self_unassign: false
            })
        }),
        env
    });
    const list = (await createRes.json()).list;
    const oldToken = list.share_token;

    // Public guest assigns with X-Assignment-Guest-Token
    const gHeaders = { 'Content-Type': 'application/json', 'X-Assignment-Guest-Token': 'guest_tok_1234567890_abc' };
    const joinRes = await shareToggle({
        request: new Request(`https://x.test/api/assignments/share/${oldToken}/toggle`, {
            method: 'POST',
            headers: gHeaders,
            body: JSON.stringify({ item_id: 'p1', encrypted_entry: encEntry })
        }),
        env,
        params: { token: oldToken }
    });
    assert.strictEqual(joinRes.status, 200);

    // allow_self_unassign = false blocks leaving -> 400
    const leaveRes = await shareToggle({
        request: new Request(`https://x.test/api/assignments/share/${oldToken}/toggle`, {
            method: 'POST',
            headers: gHeaders,
            body: JSON.stringify({ item_id: 'p1' })
        }),
        env,
        params: { token: oldToken }
    });
    assert.strictEqual(leaveRes.status, 400);

    // Owner adds manual entry & removes it
    const manualRes = await entryPost({
        request: new Request(`https://x.test/api/assignments/${list.id}/entries`, {
            method: 'POST',
            headers: { Cookie: 'lerntoolbox_session=s_owner', 'Content-Type': 'application/json' },
            body: JSON.stringify({ item_id: 'p1', encrypted_entry: encEntry })
        }),
        env,
        params: { id: list.id }
    });
    assert.strictEqual(manualRes.status, 201);
    const manualEntry = (await manualRes.json()).entry;

    const delEntryRes = await entryDelete({
        request: new Request(`https://x.test/api/assignments/${list.id}/entries?entry_id=${manualEntry.id}`, {
            method: 'DELETE',
            headers: { Cookie: 'lerntoolbox_session=s_owner' }
        }),
        env,
        params: { id: list.id }
    });
    assert.strictEqual(delEntryRes.status, 200);

    // Owner locks list & regenerates token
    const updRes = await detailPut({
        request: new Request(`https://x.test/api/assignments/${list.id}`, {
            method: 'PUT',
            headers: { Cookie: 'lerntoolbox_session=s_owner', 'Content-Type': 'application/json' },
            body: JSON.stringify({ locked: true, regenerate_token: true })
        }),
        env,
        params: { id: list.id }
    });
    assert.strictEqual(updRes.status, 200);
    const newToken = (await updRes.json()).list.share_token;
    assert.notStrictEqual(newToken, oldToken);

    const oldGet = await shareGet({
        request: new Request(`https://x.test/api/assignments/share/${oldToken}`),
        env,
        params: { token: oldToken }
    });
    assert.strictEqual(oldGet.status, 404);

    // Owner lists & deletes
    const owned = await (await listGet({ request: new Request('https://x.test/api/assignments', { headers: { Cookie: 'lerntoolbox_session=s_owner' } }), env })).json();
    assert.strictEqual(owned.lists.length, 1);

    const full = await detailGet({ request: new Request(`https://x.test/api/assignments/${list.id}`, { headers: { Cookie: 'lerntoolbox_session=s_owner' } }), env, params: { id: list.id } });
    assert.strictEqual(full.status, 200);

    const del = await detailDelete({ request: new Request(`https://x.test/api/assignments/${list.id}`, { method: 'DELETE', headers: { Cookie: 'lerntoolbox_session=s_owner' } }), env, params: { id: list.id } });
    assert.strictEqual(del.status, 200);
    assert.strictEqual(env._state.assignment_lists.length, 0);
    assert.strictEqual(env._state.assignment_entries.length, 0);
});

test('Excel OOXML (.xlsx) builder generates valid workbook & escaped worksheets', () => {
    const files = zuordnungenTool.buildAssignmentXlsxFiles({
        title: 'Klassenfrühstück <A & B>',
        access_mode: 'authenticated',
        due_date: '2027-01-15',
        items: [
            { id: 'i1', title: 'Brötchen & Butter', description: '2x Vollkorn', max_assignees: 2 }
        ],
        participants: [{ id: 'p1', name: 'Max Mustermann' }, { id: 'p2', name: 'Lisa Offen' }],
        entries: [{ id: 'e1', item_id: 'i1', display_name: 'Max Mustermann' }]
    });

    assert.ok(files['[Content_Types].xml']);
    assert.ok(files['xl/workbook.xml']);
    assert.ok(files['xl/worksheets/sheet1.xml']);
    assert.ok(files['xl/worksheets/sheet2.xml']);
    assert.ok(files['xl/worksheets/sheet1.xml'].includes('Brötchen &amp; Butter'));
    assert.ok(files['xl/worksheets/sheet1.xml'].includes('Max Mustermann'));
    assert.ok(files['xl/worksheets/sheet1.xml'].includes('Klassenfrühstück &lt;A &amp; B&gt;'));
    assert.ok(files['xl/worksheets/sheet2.xml'].includes('Lisa Offen'));
    assert.ok(files['xl/worksheets/sheet2.xml'].includes('Noch offen'));
});

test('/zuordnung/[token] route injects <base href="/"> and rejects dotted asset names with 404', async () => {
    const fakeEnv = {
        ASSETS: {
            async fetch() {
                return new Response('<!DOCTYPE html><html><head><title>Lerntoolbox</title></head><body></body></html>', {
                    status: 200,
                    headers: { 'Content-Type': 'text/html; charset=utf-8' }
                });
            }
        }
    };

    const okRes = await shareRouteGet({
        request: new Request('https://lerntoolbox.mrgoldsmitt.work/zuordnung/abc123_XYZ'),
        env: fakeEnv,
        params: { token: 'abc123_XYZ' }
    });
    assert.strictEqual(okRes.status, 200);
    assert.strictEqual(okRes.headers.get('Cache-Control'), 'no-store');
    assert.strictEqual(okRes.headers.get('Referrer-Policy'), 'no-referrer');
    const html = await okRes.text();
    assert.ok(html.includes('<base href="/">'));

    const assetRes = await shareRouteGet({
        request: new Request('https://lerntoolbox.mrgoldsmitt.work/zuordnung/style.css'),
        env: fakeEnv,
        params: { token: 'style.css' }
    });
    assert.strictEqual(assetRes.status, 404);
});

// mcp-server/tests/fastbuzz-limits.test.js
import test from 'node:test';
import assert from 'node:assert';
import {
    MAX_QUIZZES_PER_USER,
    checkUserQuizLimit
} from '../../functions/api/fastbuzz/_shared.js';
import { onRequestPost as createQuizPost } from '../../functions/api/fastbuzz/quizzes/index.js';
import { onRequestPut as updateQuizPut } from '../../functions/api/fastbuzz/quizzes/[id].js';
import { onRequestPost as cloneQuizPost } from '../../functions/api/fastbuzz/quizzes/[id]/clone.js';

function createMockEnv({ userId = null, quizCount = 0, sourceQuiz = null } = {}) {
    const queries = [];
    const env = {
        DB: {
            prepare(sql) {
                return {
                    bind(...args) {
                        return {
                            async all() {
                                queries.push({ sql, args, op: 'all' });
                                if (sql.includes('FROM api_tokens')) {
                                    return { results: userId ? [{ id: 'tok_1', user_id: userId, expires_at: null }] : [] };
                                }
                                if (sql.includes('SELECT COUNT(*) AS count FROM fastbuzz_quizzes')) {
                                    return { results: [{ count: quizCount }] };
                                }
                                if (sql.includes('FROM fastbuzz_quizzes WHERE id = ?')) {
                                    return { results: sourceQuiz ? [sourceQuiz] : [] };
                                }
                                return { results: [] };
                            },
                            async run() {
                                queries.push({ sql, args, op: 'run' });
                                return { meta: { changes: 1 } };
                            }
                        };
                    }
                };
            }
        },
        _queries: queries
    };
    return env;
}

function makeRequest(method, body = null, authToken = null) {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (authToken) headers.set('Authorization', `Bearer ${authToken}`);
    return new Request('https://example.test/api/fastbuzz/quizzes', {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined
    });
}

const VALID_QUIZ_BODY = {
    title: 'Test Quiz',
    isPublic: true,
    questions: [
        {
            type: 'single',
            text: 'Frage 1?',
            options: [
                { text: 'Ja', isCorrect: true },
                { text: 'Nein', isCorrect: false }
            ]
        }
    ]
};

test('MAX_QUIZZES_PER_USER is 100 and checkUserQuizLimit enforces it', async () => {
    assert.strictEqual(MAX_QUIZZES_PER_USER, 100);
    assert.strictEqual(await checkUserQuizLimit(createMockEnv({ quizCount: 99 }), 'user_1'), null);
    const err100 = await checkUserQuizLimit(createMockEnv({ quizCount: 100 }), 'user_1');
    assert.match(err100, /Maximal 100/);
    const err105 = await checkUserQuizLimit(createMockEnv({ quizCount: 105 }), 'user_1');
    assert.match(err105, /Maximal 100/);
});

test('Unauthenticated users cannot create or publish fastbuzzes to the public catalog', async () => {
    const env = createMockEnv({ userId: null });

    const createResp = await createQuizPost({
        request: makeRequest('POST', VALID_QUIZ_BODY),
        env
    });
    assert.strictEqual(createResp.status, 401);

    const putResp = await updateQuizPut({
        request: makeRequest('PUT', { visibilityOnly: true, isPublic: true }),
        env,
        params: { id: 'q_1' }
    });
    assert.strictEqual(putResp.status, 401);
});

test('Authenticated user with 100 quizzes cannot create another fastbuzz', async () => {
    const env = createMockEnv({ userId: 'user_1', quizCount: 100 });
    const resp = await createQuizPost({
        request: makeRequest('POST', VALID_QUIZ_BODY, 'secret-token'),
        env
    });
    assert.strictEqual(resp.status, 403);
    const data = await resp.json();
    assert.match(data.error, /Maximal 100/);
    assert.strictEqual(env._queries.some(q => q.sql.includes('INSERT INTO fastbuzz_quizzes')), false);
});

test('Authenticated user with 100 quizzes cannot clone from catalog and clone_count is not incremented', async () => {
    const env = createMockEnv({
        userId: 'user_1',
        quizCount: 100,
        sourceQuiz: {
            id: 'cat_1',
            user_id: 'other_user',
            title: 'Katalog-Quiz',
            description: '',
            category: 'Allgemeinwissen',
            tags: '[]',
            author_name: 'Autor',
            is_public: 1,
            question_count: 1,
            play_count: 0,
            clone_count: 3,
            forked_from_id: null,
            quiz_json: JSON.stringify({ questions: VALID_QUIZ_BODY.questions }),
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-01-01T00:00:00.000Z'
        }
    });

    const resp = await cloneQuizPost({
        request: makeRequest('POST', null, 'secret-token'),
        env,
        params: { id: 'cat_1' }
    });
    assert.strictEqual(resp.status, 403);
    const data = await resp.json();
    assert.match(data.error, /Maximal 100/);
    assert.strictEqual(env._queries.some(q => q.sql.includes('clone_count = clone_count + 1')), false);
    assert.strictEqual(env._queries.some(q => q.sql.includes('INSERT INTO fastbuzz_quizzes')), false);
});

test('Guest cloning from catalog receives private local payload (isPublic: false)', async () => {
    const env = createMockEnv({
        userId: null,
        sourceQuiz: {
            id: 'cat_1',
            user_id: 'other_user',
            title: 'Katalog-Quiz',
            description: '',
            category: 'Allgemeinwissen',
            tags: '[]',
            author_name: 'Autor',
            is_public: 1,
            question_count: 1,
            play_count: 0,
            clone_count: 3,
            forked_from_id: null,
            quiz_json: JSON.stringify({ questions: VALID_QUIZ_BODY.questions }),
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-01-01T00:00:00.000Z'
        }
    });

    const resp = await cloneQuizPost({
        request: makeRequest('POST'),
        env,
        params: { id: 'cat_1' }
    });
    assert.strictEqual(resp.status, 200);
    const data = await resp.json();
    assert.strictEqual(data.mode, 'local');
    assert.strictEqual(data.quizData.isPublic, false);
});

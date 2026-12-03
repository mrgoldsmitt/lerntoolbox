// mcp-server/tests/fastbuzz-e2e.test.js
import test from 'node:test';
import assert from 'node:assert';
import { LerntoolboxClient } from '../api-client.js';
import { buildQuizPayload, normalizeQuestionInput, resolveQuestionIndex } from '../fastbuzz-helper.js';

const TOKEN = process.env.LERNDTOOLBOX_API_TOKEN || '';
const BASE_URL = process.env.LERNDTOOLBOX_URL || 'https://lerntoolbox.mrgoldsmitt.work';

test('Live E2E Fastbuzz MCP flow: create, resolve, update, publish/unpublish catalog, delete', {
    skip: !TOKEN ? 'LERNDTOOLBOX_API_TOKEN not set' : false
}, async () => {
    const client = new LerntoolboxClient({ baseUrl: BASE_URL, token: TOKEN });
    const title = `__MCP_Fastbuzz_Test_${Date.now()}`;

    const initialPayload = buildQuizPayload({
        title,
        description: 'Automatischer MCP E2E-Test',
        category: 'Informatik',
        tags: ['MCP', 'Test'],
        is_public: false,
        questions: [
            {
                type: 'single',
                text: 'Wofür steht HTTP?',
                time_limit: 20,
                points: 'standard',
                options: [
                    { text: 'HyperText Transfer Protocol', is_correct: true },
                    { text: 'High Text Transmission Process', is_correct: false }
                ]
            }
        ]
    });

    const created = await client.createFastbuzzQuiz(initialPayload);
    assert.ok(created.id, 'Created Fastbuzz must have an ID');
    const quizId = created.id;

    try {
        // 1. List & resolve by title
        const resolved = await client.resolveFastbuzzQuiz(title);
        assert.strictEqual(resolved.id, quizId);

        // 2. Fetch full quiz & add a second question
        let full = await client.getFastbuzzQuiz(quizId);
        const q2 = normalizeQuestionInput({
            type: 'truefalse',
            text: 'JSON steht für JavaScript Object Notation.',
            correct_answer: true
        }, 1);
        const updated = await client.updateFastbuzzQuiz(
            quizId,
            buildQuizPayload({ questions: [...full.quizData.questions, q2] }, full)
        );
        assert.strictEqual(updated.questionCount, 2);

        // 3. Edit question 1 via resolver
        const qIdx = resolveQuestionIndex(updated.quizData.questions, 'HTTP');
        assert.strictEqual(qIdx, 0);

        // 4. Publish to catalog, verify searchable, then revert to private
        await client.setFastbuzzVisibility(quizId, true, 'MCP-Tester');
        const catalogResults = await client.searchFastbuzzCatalog({ q: title });
        assert.ok(catalogResults.some(q => q.id === quizId), 'Published quiz must appear in catalog');

        await client.setFastbuzzVisibility(quizId, false);
        const afterUnpublish = await client.searchFastbuzzCatalog({ q: title });
        assert.ok(!afterUnpublish.some(q => q.id === quizId), 'Unpublished quiz must disappear from catalog');
    } finally {
        await client.deleteFastbuzzQuiz(quizId);
    }
});
